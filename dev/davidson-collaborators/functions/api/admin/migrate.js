import { json, badRequest, forbidden, guard } from '../../../lib/http.js';
import { nowIso } from '../../../lib/ids.js';
import { adminOk } from '../../../lib/auth.js';
import { SCHEMA_NAME, SCHEMA_SQL } from '../../../lib/schema.js';

// Applies a migration. With no body it applies the schema bundled with this
// deployment, so the first run is one curl and nothing has to be uploaded;
// post SQL as the body to run anything else. It exists because creating the
// database and running wrangler against it need Cloudflare API permissions
// this project's deploy token may not carry, while the Worker already holds a
// D1 binding and needs nothing extra.
//
// Guarded twice: the admin bearer token, and ALLOW_MIGRATIONS=1. Clear the
// variable once the schema is in and the endpoint is inert.
export const onRequestPost = guard(async ({ request, env }) => {
  if (!(await adminOk(request, env))) return forbidden();
  if (env.ALLOW_MIGRATIONS !== '1') {
    return forbidden('Migrations are switched off. Set ALLOW_MIGRATIONS=1 to run one.');
  }

  const url = new URL(request.url);
  const posted = (await request.text()).trim();
  const sql = posted || SCHEMA_SQL;
  const name = (url.searchParams.get('name') || (posted ? '' : SCHEMA_NAME)).trim().slice(0, 80);

  if (!name) return badRequest('Name the migration, e.g. ?name=0001_init.');
  if (!sql || sql.length > 256 * 1024) return badRequest('Send the SQL as the request body.');

  await env.DB
    .prepare(`CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)`)
    .run();

  const already = await env.DB.prepare(`SELECT name FROM schema_migrations WHERE name = ?`).bind(name).first();
  if (already && url.searchParams.get('force') !== '1') {
    return json({ ok: true, outcome: 'already_applied', name });
  }

  // Split on semicolons that end a line. Good enough for schema files, which
  // is all this runs; it is not a general SQL parser and does not pretend to be.
  const statements = sql
    .split(/;\s*(?:\n|$)/)
    .map(s => s.replace(/^\s*--.*$/gm, '').trim())
    .filter(Boolean);

  const applied = [];
  for (const statement of statements) {
    try {
      await env.DB.prepare(statement).run();
      applied.push(statement.slice(0, 60).replace(/\s+/g, ' '));
    } catch (err) {
      return json(
        {
          ok: false,
          error: { code: 'sql_failed', message: String(err).slice(0, 300) },
          failed_on: statement.slice(0, 200),
          applied,
        },
        { status: 500 }
      );
    }
  }

  await env.DB
    .prepare(`INSERT OR REPLACE INTO schema_migrations (name, applied_at) VALUES (?, ?)`)
    .bind(name, nowIso())
    .run();

  return json({
    ok: true,
    outcome: 'applied',
    name,
    source: posted ? 'request_body' : 'bundled',
    statements: applied.length,
  });
});
