import { json, forbidden, badRequest, readJson, guard } from '../../../lib/http.js';
import { nowIso } from '../../../lib/ids.js';
import { adminOk } from '../../../lib/auth.js';
import { logEvent, parseJson } from '../../../lib/db.js';
import { clean } from '../../../lib/validate.js';

// The moderation queue. Shows everything, held and hidden cards included,
// which is the whole point of it.
export const onRequestGet = guard(async ({ request, env }) => {
  if (!(await adminOk(request, env))) return forbidden();

  const url = new URL(request.url);
  const state = url.searchParams.get('state') || 'all';
  const page = Math.max(1, Number(url.searchParams.get('page') || 1) || 1);
  const size = 100;

  const where = ['deleted_at IS NULL'];
  if (state === 'held') where.push(`moderation = 'held'`);
  if (state === 'blocked') where.push(`moderation = 'blocked'`);
  if (state === 'hidden') where.push(`published = 0`);

  const rows = await env.DB
    .prepare(
      `SELECT id, name, email, discipline_group, role, region, bio, tags, links, published,
              moderation, status, cycle, consent_marketing, created_at, updated_at
         FROM people WHERE ${where.join(' AND ')}
        ORDER BY created_at DESC LIMIT ? OFFSET ?`
    )
    .bind(size + 1, (page - 1) * size)
    .all();

  const list = rows.results || [];
  return json({
    ok: true,
    page,
    hasMore: list.length > size,
    people: list.slice(0, size).map(r => ({
      ...r,
      tags: parseJson(r.tags, []),
      links: parseJson(r.links, []),
      published: Boolean(r.published),
      consent_marketing: Boolean(r.consent_marketing),
    })),
  });
});

// Moderate one card. Blocking takes it off the board without destroying it,
// which matters if the decision is later disputed.
export const onRequestPost = guard(async ({ request, env }) => {
  if (!(await adminOk(request, env))) return forbidden();

  const body = await readJson(request);
  if (!body) return badRequest('Send JSON.');

  const id = clean(body.id, 40);
  const action = clean(body.action, 20);
  const reason = clean(body.reason, 200);
  if (!id) return badRequest('Which card?');

  const allowed = { ok: 'ok', hold: 'held', block: 'blocked' };
  if (action === 'delete') {
    const at = nowIso();
    await env.DB.batch([
      env.DB
        .prepare(
          `UPDATE people SET name = 'Removed', email = '', email_key = ?, role = '', region = '',
                             bio = '', tags = '[]', links = '[]', published = 0, status = 'dormant',
                             consent_marketing = 0, deleted_at = ?, updated_at = ? WHERE id = ?`
        )
        .bind(`deleted:${id}`, at, at, id),
      env.DB.prepare(`DELETE FROM sessions WHERE person_id = ?`).bind(id),
      env.DB.prepare(`DELETE FROM auth_tokens WHERE person_id = ?`).bind(id),
    ]);
    await logEvent(env.DB, 'card_deleted', id, { by: 'admin', reason });
    return json({ ok: true, outcome: 'deleted' });
  }

  if (!allowed[action]) return badRequest('Action must be ok, hold, block or delete.');

  await env.DB
    .prepare(`UPDATE people SET moderation = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`)
    .bind(allowed[action], nowIso(), id)
    .run();

  await logEvent(env.DB, 'moderated', id, { action: allowed[action], reason });
  return json({ ok: true, outcome: allowed[action] });
});
