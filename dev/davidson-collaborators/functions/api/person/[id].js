import { cachedJson, notFound, guard } from '../../../lib/http.js';
import { publicPerson } from '../../../lib/db.js';

export const onRequestGet = guard(async ({ params, env }) => {
  const row = await env.DB.prepare(
    `SELECT * FROM people WHERE id = ? AND deleted_at IS NULL AND published = 1 AND moderation = 'ok'`
  )
    .bind(String(params.id || '').slice(0, 40))
    .first();
  if (!row) return notFound('No such card.');
  return cachedJson({ ok: true, person: publicPerson(row) }, 60);
});
