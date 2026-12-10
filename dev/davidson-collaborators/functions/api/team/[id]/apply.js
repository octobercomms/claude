import { json, badRequest, notFound, tooMany, readJson, guard, notConfigured } from '../../../../lib/http.js';
import { newId, nowIso } from '../../../../lib/ids.js';
import { logEvent, recentCount, subjectKey } from '../../../../lib/db.js';
import { clean, cleanMultiline, emailKey, LIMITS } from '../../../../lib/validate.js';
import { verifyTurnstile } from '../../../../lib/turnstile.js';
import { sendMail, introEmail, mailConfigured } from '../../../../lib/email.js';
import { currentPerson } from '../../../../lib/auth.js';
import { loadTeam } from '../../../../lib/teams.js';

// Asking to join a team. The same relay as /api/intro, but addressed by team
// rather than by person: a team card never names its lead's id, and it should
// not have to. The lead's address is never exposed, and reply-to carries the
// applicant's, so answering is the lead's own decision.
export const onRequestPost = guard(async ({ params, request, env }) => {
  const body = await readJson(request);
  if (!body) return badRequest('Send JSON.');

  const message = cleanMultiline(body.message, LIMITS.message);
  if (message.length < 20) return badRequest('Write a line or two about what you would bring.');

  const sender = await currentPerson(request, env.DB);
  const fromName = sender ? sender.name : clean(body.from_name, LIMITS.name);
  const fromEmail = sender ? sender.email : clean(body.from_email, 254);
  const fromKey = sender ? sender.email_key : emailKey(body.from_email);
  if (!fromName || !fromKey) return badRequest('Tell us your name and email so they can reply.');

  if (!sender) {
    const check = await verifyTurnstile(env, body.turnstile, request.headers.get('cf-connecting-ip') || '');
    if (!check.ok) return badRequest('That did not pass the spam check. Reload and try again.');
  }

  const senderKey = await subjectKey(fromKey);
  if ((await recentCount(env.DB, 'intro_sent', senderKey, 86400)) >= 10) return tooMany();
  if (!mailConfigured(env)) return notConfigured('Email');

  const loaded = await loadTeam(env.DB, clean(params.id, 40));
  if (!loaded) return notFound('No such team.');

  const lead = await env.DB
    .prepare(`SELECT id, name, email FROM people WHERE id = ? AND deleted_at IS NULL`)
    .bind(loaded.team.lead_person_id)
    .first();
  // A team whose lead has erased their card has nobody to write to. Say that
  // rather than accepting a message that goes nowhere.
  if (!lead || !lead.email) return notFound('This team cannot be contacted at the moment.');

  const mail = introEmail({
    toName: lead.name,
    fromName,
    teamName: loaded.team.name,
    message,
    kind: 'application',
  });
  const sent = await sendMail(env, { to: lead.email, toName: lead.name, replyTo: fromEmail, ...mail });

  await env.DB
    .prepare(
      `INSERT INTO intros (id, kind, from_person_id, from_name, from_email_key, to_person_id, team_id, message, state, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      newId('i'), 'application', sender ? sender.id : null, fromName, fromKey,
      lead.id, loaded.team.id, message, sent.ok ? 'sent' : 'failed', nowIso()
    )
    .run();

  await logEvent(env.DB, 'intro_sent', senderKey, { team: loaded.team.id, outcome: sent.ok ? 'sent' : sent.reason });

  if (!sent.ok) return json({ ok: false, error: { code: 'not_sent', message: 'That could not be sent. Try again shortly.' } }, { status: 502 });
  return json({ ok: true, sent: true });
});
