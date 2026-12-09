import { guard } from '../../../lib/http.js';
import { consumeToken, startSession, sessionCookie } from '../../../lib/auth.js';
import { logEvent } from '../../../lib/db.js';

// Clicking the magic link lands here. It redirects rather than returning JSON
// so the address bar ends up on the board, not on an API path.
export const onRequestGet = guard(async ({ params, request, env }) => {
  const origin = new URL(request.url).origin;
  const claim = await consumeToken(env.DB, String(params.token || ''), 'login');

  if (!claim || !claim.person_id) {
    return Response.redirect(`${origin}/#/signin?expired=1`, 302);
  }

  const person = await env.DB
    .prepare(`SELECT id FROM people WHERE id = ? AND deleted_at IS NULL`)
    .bind(claim.person_id)
    .first();
  if (!person) return Response.redirect(`${origin}/#/signin?expired=1`, 302);

  const secret = await startSession(env.DB, person.id);
  await logEvent(env.DB, 'signed_in', person.id, {});

  return new Response(null, {
    status: 302,
    headers: {
      location: `${origin}/#/mycard`,
      'set-cookie': sessionCookie(secret),
      'cache-control': 'no-store',
    },
  });
});
