import { forbidden, guard } from '../../../lib/http.js';
import { adminOk } from '../../../lib/auth.js';
import { logEvent, parseJson } from '../../../lib/db.js';

// CSV of the live records. Caro runs the entries, so this is the handover
// format rather than a dashboard nobody will open twice.
function csvCell(value) {
  const s = value === null || value === undefined ? '' : String(value);
  // A leading =, +, - or @ makes a spreadsheet treat the cell as a formula.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export const onRequestGet = guard(async ({ request, env }) => {
  if (!(await adminOk(request, env))) return forbidden();

  const url = new URL(request.url);
  const marketingOnly = url.searchParams.get('consent') === 'marketing';

  const where = ['deleted_at IS NULL'];
  if (marketingOnly) where.push('consent_marketing = 1');

  const rows = await env.DB
    .prepare(
      `SELECT id, name, email, discipline_group, role, region, hours, bio, tags, links,
              published, moderation, status, cycle, consent_marketing, consent_source,
              confirmed_at, created_at, updated_at
         FROM people WHERE ${where.join(' AND ')} ORDER BY created_at`
    )
    .all();

  const columns = [
    'id', 'name', 'email', 'discipline_group', 'role', 'region', 'hours', 'bio', 'tags', 'links',
    'published', 'moderation', 'status', 'cycle', 'consent_marketing', 'consent_source',
    'confirmed_at', 'created_at', 'updated_at',
  ];

  const lines = [columns.join(',')];
  for (const row of rows.results || []) {
    lines.push(
      columns
        .map(c => {
          if (c === 'tags') return csvCell(parseJson(row.tags, []).join('; '));
          if (c === 'links') return csvCell(parseJson(row.links, []).map(l => l.url).join('; '));
          return csvCell(row[c]);
        })
        .join(',')
    );
  }

  await logEvent(env.DB, 'export', 'admin', { rows: (rows.results || []).length, marketingOnly });

  const stamp = new Date().toISOString().slice(0, 10);
  return new Response('﻿' + lines.join('\r\n'), {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="collaborators-${marketingOnly ? 'marketing-' : ''}${stamp}.csv"`,
      'cache-control': 'no-store',
    },
  });
});
