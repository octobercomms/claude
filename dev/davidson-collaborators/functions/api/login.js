import { json, badRequest, tooMany, readJson, guard, notConfigured } from '../../lib/http.js';
import { logEvent, recentCount, subjectKey } from '../../lib/db.js';
import { emailKey } from '../../lib/validate.js';
import { verifyTurnstile } from '../../lib/turnstile.js';
import { sendMail, loginEmail, mailConfigured } from '../../lib/email.js';
import { issueLoginToken } from '../../lib/auth.js';

// Always answers the same way, whether or not the address is on the board.
// Anything else turns this endpoint into a way of asking who has signed up.
export const onRequestPost = guard(async ({ request, env }) => {
  const body = await readJson(request);
  if (!body) return badRequest('Send JSON.');

  const email = emailKey(body.email);
  if (!email) return badRequest('That email address does not look right.');

  const ip = request.headers.get('cf-connecting-ip') || '';
  const check = await verifyTurnstile(env, body.turnstile, ip);
  if (!check.ok) return badRequest('That did not pass the spam check. Reload and try again.');

  if (!mailConfigured(env)) return notConfigured('Email');
  const mailKey = await subjectKey(email);
  if ((await recentCount(env.DB, 'login_link_sent', mailKey, 3600)) >= 5) return tooMany();

  const person = await env.DB
    .prepare(`SELECT id, name, email FROM people WHERE email_key = ? AND deleted_at IS NULL`)
    .bind(email)
    .first();

  if (person) {
    const secret = await issueLoginToken(env.DB, person.id, email);
    const url = `${new URL(request.url).origin}/api/auth/${secret}`;
    const message = loginEmail({ name: person.name, url, isNew: false });
    const sent = await sendMail(env, { to: person.email, toName: person.name, ...message });
    await logEvent(env.DB, 'login_link_sent', mailKey, { outcome: sent.ok ? 'sent' : sent.reason });
  } else {
    await logEvent(env.DB, 'login_link_sent', mailKey, { outcome: 'no_account' });
  }

  return json({ ok: true, outcome: 'check_email' });
});
