import { cachedJson, badRequest, guard } from '../../lib/http.js';
import { publicPerson, currentCycle } from '../../lib/db.js';
import { isGroup } from '../../lib/validate.js';

const PAGE_SIZE = 48;
// The board page fetches the whole set once and filters in the browser, which
// is what makes the chips feel instant. One D1 query a minute serves every
// visitor, because the response is cached at the edge; the 48-card page stays
// the default for anything else that calls this.
const ALL_SIZE = 1000;

// The board listing. Cached at the edge for 60 seconds because this is the
// one query every visitor runs, and D1's daily row budget is finite.
export const onRequestGet = guard(async ({ request, env }) => {
  const url = new URL(request.url);
  const group = url.searchParams.get('group') || '';
  const region = (url.searchParams.get('region') || '').trim().slice(0, 60);
  const wantsAll = url.searchParams.get('all') === '1';
  const size = wantsAll ? ALL_SIZE : PAGE_SIZE;
  const page = wantsAll ? 1 : Math.max(1, Math.min(50, Number(url.searchParams.get('page') || 1) || 1));

  if (group && !isGroup(group)) return badRequest('Unknown discipline.');

  const where = [`deleted_at IS NULL`, `published = 1`, `moderation = 'ok'`];
  const binds = [];
  if (group) {
    where.push(`discipline_group = ?`);
    binds.push(group);
  }
  if (region) {
    where.push(`region LIKE ?`);
    binds.push(`%${region.replace(/[%_]/g, '')}%`);
  }
  const clause = where.join(' AND ');

  // Available cards first, people already on a team last but still visible:
  // the board is a record as well as a directory.
  const rows = await env.DB.prepare(
    `SELECT * FROM people WHERE ${clause}
      ORDER BY CASE status WHEN 'available' THEN 0 WHEN 'team' THEN 1 ELSE 2 END,
               CASE WHEN bio <> '' THEN 0 ELSE 1 END,
               created_at DESC
      LIMIT ? OFFSET ?`
  )
    .bind(...binds, size + 1, (page - 1) * size)
    .all();

  const list = rows.results || [];
  const hasMore = list.length > size;

  const counts = await env.DB.prepare(
    `SELECT discipline_group AS g, COUNT(*) AS n FROM people
      WHERE deleted_at IS NULL AND published = 1 AND moderation = 'ok'
      GROUP BY discipline_group`
  ).all();

  const byGroup = {};
  let total = 0;
  for (const row of counts.results || []) {
    byGroup[row.g] = Number(row.n);
    total += Number(row.n);
  }

  return cachedJson(
    {
      ok: true,
      cycle: await currentCycle(env.DB),
      page,
      pageSize: size,
      hasMore,
      total,
      counts: byGroup,
      people: list.slice(0, size).map(publicPerson),
    },
    60
  );
});
