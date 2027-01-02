/**
 * The public token lookups return rows, against a real Postgres with FORCE
 * ROW LEVEL SECURITY on and no tenant set.
 *
 * The structural guard (public-route-tenancy.test.js) proves each public router
 * names a tenant-scoping helper. That is not the same as the helper working:
 * the proposals lookup named one and still failed, because it selected a column
 * proposals has never had, and because the escape in migration 276 reaches
 * proposals through nothing.
 *
 * IMPORTANT: connect as a NON-SUPERUSER that owns the tables. A superuser
 * bypasses FORCE even as owner, so the first probe of this bug ran as postgres,
 * reported the coverage route working, and was worthless. The same run as a
 * plain owner reproduced it immediately.
 *
 *   DB_HOST=127.0.0.1 DB_PORT=5432 DB_NAME=... DB_USER=<non-superuser owner> \
 *     node tests/public-route-tenancy.db.test.js
 */
process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY
  || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-local-run';
process.env.PLATFORM_URL = process.env.PLATFORM_URL || 'https://platform.example.test';

const db = require('../src/db');
const { runForToken, runForOrganisationToken, runForOrganisation } = require('../src/tenantScope');

let failures = 0;
const ok = (cond, label) => {
  if (cond) console.log('  ok  ', label);
  else { console.log('  FAIL', label); failures += 1; }
};

const SUFFIX = 'prt-probe';
const ORG = '0c70be40-0000-4000-8000-0000000fae01';
const CLIENT = '0c70be40-0000-4000-8000-0000000fae02';

async function seed() {
  // organisations carries no policy, so it seeds directly. clients and
  // pr_client_settings do, and `SET row_security = off` is REFUSED for a
  // non-superuser owner under FORCE (Postgres names NO FORCE as the remedy),
  // so they are seeded inside the tenant whose WITH CHECK they enforce. That
  // is also how the app itself writes them.
  await db.query(
    `INSERT INTO organisations (id, name, slug) VALUES ($1, 'Public route probe', $2)
       ON CONFLICT (id) DO NOTHING`, [ORG, `org-${SUFFIX}`]);
  await runForOrganisation(ORG, async () => {
    await db.query(
      `INSERT INTO clients (id, organisation_id, name, slug) VALUES ($1, $2, 'Probe client', $3)
         ON CONFLICT (id) DO NOTHING`, [CLIENT, ORG, `client-${SUFFIX}`]);
    await db.query(
      `INSERT INTO pr_client_settings (client_id, portal_token) VALUES ($1, $2)
         ON CONFLICT (client_id) DO UPDATE SET portal_token = EXCLUDED.portal_token`,
      [CLIENT, `portal-${SUFFIX}`]);
  });
}

async function cleanup() {
  await runForOrganisation(ORG, async () => {
    await db.query('DELETE FROM pr_client_settings WHERE client_id = $1', [CLIENT]);
    await db.query('DELETE FROM clients WHERE id = $1', [CLIENT]);
  });
  await db.query('DELETE FROM organisations WHERE id = $1', [ORG]);
}

(async () => {
  try {
    await seed();

    // 0. The premise. If this fails as a plain SELECT the environment is not
    //    reproducing production and nothing below means anything.
    const direct = await db.query(
      'SELECT client_id FROM pr_client_settings WHERE portal_token = $1', [`portal-${SUFFIX}`]);
    ok(direct.rows.length === 0,
      'without a tenant, a plain read of the token row returns nothing (the bug\'s mechanism). ' +
      `Got ${direct.rows.length} row(s) — if this is 1, you are connected as a superuser and ` +
      'this suite cannot detect the fault it exists to catch.');

    // 1. The coverage portal token resolves through the escape.
    let resolvedClient = null;
    const found = await runForToken(
      'SELECT client_id FROM pr_client_settings WHERE portal_token = $1',
      `portal-${SUFFIX}`,
      async () => {
        const r = await db.query('SELECT name FROM clients WHERE id = $1', [CLIENT]);
        resolvedClient = r.rows[0] ? r.rows[0].name : null;
      });
    ok(found === true, 'the coverage portal token resolves to a tenant');
    ok(resolvedClient === 'Probe client',
      `inside that tenant the client row is readable (got ${JSON.stringify(resolvedClient)})`);

    // 2. An unknown token is an ordinary 404, not an error.
    const unknown = await runForToken(
      'SELECT client_id FROM pr_client_settings WHERE portal_token = $1',
      'no-such-token-at-all', async () => {});
    ok(unknown === false, 'an unknown token resolves to false, so the route answers 404');

    // 3. The organisation-keyed resolver reads organisation_id without error.
    //    Asserted on shape rather than a seeded proposal: proposals requires a
    //    lead, and this suite should not need half the funnel to prove the
    //    column name is right.
    let threw = null;
    try {
      await runForOrganisationToken(
        'SELECT organisation_id FROM proposals WHERE token = $1', 'no-such-proposal', async () => {});
    } catch (err) { threw = err.message; }
    ok(threw === null,
      `the proposals lookup runs without a schema error (got ${JSON.stringify(threw)}). ` +
      'A "column does not exist" here is the bug that 404\'d every public proposal link.');
  } catch (err) {
    console.log('  FAIL unexpected error:', err.message);
    failures += 1;
  } finally {
    await cleanup().catch(() => {});
    console.log(`\n${failures} failure(s)`);
    process.exit(failures ? 1 : 0);
  }
})();
