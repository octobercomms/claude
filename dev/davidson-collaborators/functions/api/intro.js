import { json, badRequest, notFound, tooMany, readJson, guard, notConfigured } from '../../lib/http.js';
import { newId, nowIso } from '../../lib/ids.js';
import { logEvent, recentCount, subjectKey } from '../../lib/db.js';
import { clean, cleanMultiline, emailKey, LIMITS } from '../../lib/validate.js';
import { verifyTurnstile } from '../../lib/turnstile.js';
import { sendMail, introEmail, mailConfigured } from '../../lib/email.js';
import { currentPerson } from '../../lib/auth.js';

// Relayed contact. Neither side ever sees the other's address: the message
// goes out from the prize's sender with reply-to set to whoever wrote it, so
// a reply is the recipient's own decision.
export const onRequestPost = guard(async ({ request, env }) => {
  const body = await readJson(request);
  if (!body) return badRequest('Send JSON.');

  const kind = body.kind === 'invite' ? 'invite' : 'introduction';
  const toId = clean(body.to, 40);
  const message = cleanMultiline(body.message, LIMITS.message);
  if (!toId) return badRequest('Who is this for?');
  if (message.length < 20) return badRequest('Write a line or two about what you are after.');

  const sender = await currentPerson(request, env.DB);
  const fromName = sender ? sender.name : clean(body.from_name, LIMITS.name);
  const fromEmail = sender ? sender.email : clean(body.from_email, 254);
  const fromKey = sender ? sender.email_key : emailKey(body.from_email);
  if (!fromName || !fromKey) return badRequest('Tell us your name and email so they can reply.');

  if (!sender) {
    const check = await verifyTurnstile(env, body.turnstile, request.headers.get('cf-connecting-ip') || '');
    if (!check.ok) return badRequest('That did not pass the spam check. Reload and try again.');
  }

  // Ten relayed messages a day from one address. A casting board does not need
  // more than that, and a bulk mailer needs a great deal more.
  const senderKey = await subjectKey(fromKey);
  if ((await recentCount(env.DB, 'intro_sent', senderKey, 86400)) >= 10) return tooMany();

  if (!mailConfigured(env)) return notConfigured('Email');

  const target = await env.DB
    .prepare(`SELECT id, name, email FROM people WHERE id = ? AND deleted_at IS NULL AND published = 1 AND moderation = 'ok'`)
    .bind(toId)
    .first();
  if (!target) return notFound('No such card.');

  let teamName = '';
  if (body.team_id) {
    const team = await env.DB
      .prepare(`SELECT name FROM teams WHERE id = ? AND deleted_at IS NULL`)
      .bind(clean(body.team_id, 40))
      .first();
    teamName = team ? team.name : '';
  }

  const mail = introEmail({ toName: target.name, fromName, teamName, message, kind });
  const sent = await sendMail(env, { to: target.email, toName: target.name, replyTo: fromEmail, ...mail });

  await env.DB
    .prepare(
      `INSERT INTO intros (id, kind, from_person_id, from_name, from_email_key, to_person_id, team_id, message, state, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      newId('i'),
      kind,
      sender ? sender.id : null,
      fromName,
      fromKey,
      target.id,
      body.team_id ? clean(body.team_id, 40) : null,
      message,
      sent.ok ? 'sent' : 'failed',
      nowIso()
    )
    .run();

  await logEvent(env.DB, 'intro_sent', senderKey, { to: target.id, kind, outcome: sent.ok ? 'sent' : sent.reason });

  if (!sent.ok) return badRequest('The message could not be sent. Try again shortly.');
  return json({ ok: true, outcome: 'sent' });
});
