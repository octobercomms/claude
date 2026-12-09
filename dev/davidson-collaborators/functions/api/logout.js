import { json, guard } from '../../lib/http.js';
import { endSession, clearedCookie } from '../../lib/auth.js';

export const onRequestPost = guard(async ({ request, env }) => {
  await endSession(request, env.DB);
  return json({ ok: true }, { headers: { 'set-cookie': clearedCookie() } });
});
