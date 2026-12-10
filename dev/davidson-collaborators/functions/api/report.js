import { json, badRequest, notFound, tooMany, readJson, guard } from '../../lib/http.js';
import { logEvent, recentCount, subjectKey } from '../../lib/db.js';
import { clean, cleanMultiline, LIMITS } from '../../lib/validate.js';
import { verifyTurnstile } from '../../lib/turnstile.js';
import { notifyAdmin, reportAlert } from '../../lib/email.js';
import { currentPerson } from '../../lib/auth.js';

// Anyone can report a card, signed in or not, because the board is public and
// the person who notices something wrong is usually not a member. A report
// changes nothing by itself: it writes a line in the log and tells whoever
// administers the board, who then decides. Nothing is hidden automatically,
// which would hand any passer-by a way to take a card down.
export const onRequestPost = guard(async ({ request, env }) => {
  const body = await readJson(request);
  if (!body) return badRequest('Send JSON.');

  const targetId = clean(body.person_id, 40);
  const reason = cleanMultiline(body.reason, LIMITS.message);
  if (!targetId) return badRequest('Which card is this about?');
  if (reason.length < 10) return badRequest('Say in a line what is wrong with it.');

  const reporter = await currentPerson(request, env.DB);
  if (!reporter) {
    const check = await verifyTurnstile(env, body.turnstile, request.headers.get('cf-connecting-ip') || '');
    if (!check.ok) return badRequest('That did not pass the spam check. Reload and try again.');
  }

  // Five reports an hour from one person or one address. Enough for somebody
  // working through a bad morning on the board, not enough to bury the inbox.
  const who = await subjectKey(reporter ? reporter.email_key : request.headers.get('cf-connecting-ip') || '');
  if ((await recentCount(env.DB, 'card_reported', who, 3600)) >= 5) return tooMany();

  const target = await env.DB
    .prepare(`SELECT id, name FROM people WHERE id = ? AND deleted_at IS NULL`)
    .bind(targetId)
    .first();
  if (!target) return notFound('No such card.');

  // The reason is the reporter's own words about somebody else, so it goes to
  // the people who administer the board and not into the append-only log.
  await logEvent(env.DB, 'card_reported', who, { about: target.id, by: reporter ? 'member' : 'visitor' });

  const alert = await notifyAdmin(
    env,
    env.DB,
    reportAlert({ name: target.name, reason, origin: new URL(request.url).origin })
  );
  if (alert.reason !== 'not_configured') {
    await logEvent(env.DB, 'admin_alerted', target.id, { about: 'report', outcome: alert.ok ? 'sent' : alert.reason });
  }

  // The reporter is told it arrived whether or not the email went out: the
  // report is recorded either way, and a mail failure is ours to chase.
  return json({ ok: true, outcome: 'reported' });
});
