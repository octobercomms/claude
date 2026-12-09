import { json, forbidden, guard } from '../../../lib/http.js';
import { adminOk } from '../../../lib/auth.js';
import { mailConfigured } from '../../../lib/email.js';
import { turnstileConfigured } from '../../../lib/turnstile.js';

// What is wired up and what is not. The point of this endpoint is that a
// half-configured deployment announces itself instead of failing quietly on
// somebody's signup.
export const onRequestGet = guard(async ({ request, env }) => {
  if (!(await adminOk(request, env))) return forbidden();

  let tables = [];
  let people = null;
  try {
    const rows = await env.DB
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`)
      .all();
    tables = (rows.results || []).map(r => r.name);
    if (tables.includes('people')) {
      const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM people WHERE deleted_at IS NULL`).first();
      people = Number(row.n);
    }
  } catch (err) {
    tables = [`error: ${String(err).slice(0, 120)}`];
  }

  return json({
    ok: true,
    database: { bound: Boolean(env.DB), tables, people },
    email: { configured: mailConfigured(env), from: env.MAIL_FROM || null },
    turnstile: {
      configured: turnstileConfigured(env),
      site_key_set: Boolean(env.TURNSTILE_SITE_KEY),
      // A secret without a site key means the page sends no token and the
      // server rejects every submission. Worth shouting about.
      half_configured: Boolean(env.TURNSTILE_SECRET_KEY) !== Boolean(env.TURNSTILE_SITE_KEY),
    },
    migrations_enabled: env.ALLOW_MIGRATIONS === '1',
    ready_for_launch:
      mailConfigured(env) && turnstileConfigured(env) && tables.includes('people') && env.ALLOW_MIGRATIONS !== '1',
  });
});
