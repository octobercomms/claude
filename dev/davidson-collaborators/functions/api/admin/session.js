import { json, badRequest, forbidden, tooMany, readJson, guard } from '../../../lib/http.js';
import { isAdmin, startAdminSession, adminCookie, clearedAdminCookie, endAdminSession, adminOk } from '../../../lib/auth.js';
import { logEvent, recentCount, subjectKey } from '../../../lib/db.js';

// Signing in to the admin screen. The shared token is posted once and traded
// for an HttpOnly cookie, so from then on nothing a script on the page can
// read is worth stealing. Twelve hours, then sign in again.
export const onRequestPost = guard(async ({ request, env }) => {
  if (!env.ADMIN_TOKEN) return forbidden('No admin token is configured on this deployment.');

  const body = await readJson(request);
  if (!body || typeof body.token !== 'string') return badRequest('Send the admin token.');

  // A shared secret posted from a public page is guessable in principle, so
  // the attempts are counted. Ten failures an hour from one address is far
  // more than an administrator needs and far less than a guesser does.
  // Hashed, so the audit trail counts attempts without holding an address.
  const ipKey = await subjectKey(request.headers.get('cf-connecting-ip') || 'unknown');
  if ((await recentCount(env.DB, 'admin_login_failed', ipKey, 3600)) >= 10) return tooMany();

  // Reuse the constant-time compare rather than writing a second one.
  const pretend = new Request(request.url, { headers: { authorization: `Bearer ${body.token}` } });
  if (!isAdmin(pretend, env)) {
    await logEvent(env.DB, 'admin_login_failed', ipKey, {});
    return forbidden('That is not the admin token.');
  }

  const secret = await startAdminSession(env.DB);
  await logEvent(env.DB, 'admin_login', ipKey, {});
  return json({ ok: true }, { headers: { 'set-cookie': adminCookie(secret) } });
});

// Is this browser signed in? The screen asks before showing anything.
export const onRequestGet = guard(async ({ request, env }) =>
  json({ ok: true, signed_in: await adminOk(request, env), configured: Boolean(env.ADMIN_TOKEN) })
);

export const onRequestDelete = guard(async ({ request, env }) => {
  await endAdminSession(env.DB, request);
  return json({ ok: true }, { headers: { 'set-cookie': clearedAdminCookie() } });
});
