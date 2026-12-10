import { json, badRequest, tooMany, readJson, guard, notConfigured } from '../../lib/http.js';
import { newId, nowIso } from '../../lib/ids.js';
import { logEvent, currentCycle, recentCount, privatePerson, subjectKey } from '../../lib/db.js';
import { cardFields, emailKey } from '../../lib/validate.js';
import { verifyTurnstile } from '../../lib/turnstile.js';
import { sendMail, loginEmail, mailConfigured, notifyAdmin, newCardAlert } from '../../lib/email.js';
import { issueLoginToken } from '../../lib/auth.js';

// Signup is also the register-your-interest step and the route to the brief,
// so it has to work on the first attempt for someone who has never heard of
// us. Four fields, card published immediately, brief link in the email.
export const onRequestPost = guard(async ({ request, env }) => {
  const body = await readJson(request);
  if (!body) return badRequest('Send JSON.');

  const email = emailKey(body.email);
  if (!email) return badRequest('That email address does not look right.', { errors: { email: 'Check this.' } });

  const fields = cardFields(body);
  if (!fields.ok) return badRequest('Some fields need fixing.', { errors: fields.errors });

  const ip = request.headers.get('cf-connecting-ip') || '';
  const check = await verifyTurnstile(env, body.turnstile, ip);
  if (!check.ok) return badRequest('That did not pass the spam check. Reload and try again.');

  if (!mailConfigured(env)) return notConfigured('Email');

  // Five link emails an hour to one address is already generous.
  const mailKey = await subjectKey(email);
  if ((await recentCount(env.DB, 'login_link_sent', mailKey, 3600)) >= 5) return tooMany();

  const existing = await env.DB.prepare(`SELECT * FROM people WHERE email_key = ?`).bind(email).first();

  // An address that is already on the board does not create a second card and
  // is not told it exists: that would make the board an email checker. It gets
  // a sign-in link, which is the useful thing anyway.
  if (existing) {
    if (existing.deleted_at) {
      return json({ ok: true, outcome: 'check_email' });
    }
    const secret = await issueLoginToken(env.DB, existing.id, email);
    const url = `${new URL(request.url).origin}/api/auth/${secret}`;
    const message = loginEmail({ name: existing.name, url, isNew: false });
    const sent = await sendMail(env, { to: existing.email, toName: existing.name, ...message });
    await logEvent(env.DB, 'login_link_sent', mailKey, { outcome: sent.ok ? 'sent' : sent.reason, existing: true });
    return json({ ok: true, outcome: 'check_email' });
  }

  const cycle = await currentCycle(env.DB);
  const id = newId('p');
  const at = nowIso();
  const v = fields.value;

  await env.DB.prepare(
    `INSERT INTO people
       (id, name, email, email_key, discipline_group, role, region, hours, bio, tags, links,
        published, moderation, status, cycle, confirmed_at, consent_marketing, consent_source,
        created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ok', 'available', ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      v.name,
      String(body.email).trim().slice(0, 254),
      email,
      v.discipline_group,
      v.role || '',
      v.region,
      v.hours || '',
      v.bio || '',
      JSON.stringify(v.tags || []),
      JSON.stringify(v.links || []),
      v.published === 0 ? 0 : 1,
      cycle,
      at,
      v.consent_marketing ? 1 : 0,
      // Evidence of what the tick actually said, kept for the life of the record.
      v.consent_marketing ? 'board signup form, prize and future-edition emails checkbox' : '',
      at,
      at
    )
    .run();

  const secret = await issueLoginToken(env.DB, id, email);
  const url = `${new URL(request.url).origin}/api/auth/${secret}`;
  const message = loginEmail({ name: v.name, url, isNew: true });
  const sent = await sendMail(env, { to: String(body.email).trim(), toName: v.name, ...message });

  await logEvent(env.DB, 'signup', id, { group: v.discipline_group, region: v.region, published: v.published !== 0 });
  // The card is live already, so the people who administer the board hear
  // about it now rather than the next time somebody opens the admin screen.
  // A failed alert is logged and changes nothing for the person signing up.
  const alert = await notifyAdmin(
    env,
    env.DB,
    newCardAlert({ name: v.name, group: v.discipline_group, region: v.region, origin: new URL(request.url).origin })
  );
  if (alert.reason !== 'not_configured') {
    await logEvent(env.DB, 'admin_alerted', id, { about: 'new_card', outcome: alert.ok ? 'sent' : alert.reason });
  }
  await logEvent(env.DB, 'login_link_sent', mailKey, { outcome: sent.ok ? 'sent' : sent.reason, existing: false });
  if (v.consent_marketing) {
    await logEvent(env.DB, 'consent_given', id, { purpose: 'marketing', source: 'signup form' });
  }

  const row = await env.DB.prepare(`SELECT * FROM people WHERE id = ?`).bind(id).first();
  return json({ ok: true, outcome: 'created', person: privatePerson(row) }, { status: 201 });
});
