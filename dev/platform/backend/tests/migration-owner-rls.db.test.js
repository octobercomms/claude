// Migrations must be able to write their own backfills.
//
// This suite exists because of a production failure on 2 January 2027 that
// every other test in this repository was structurally incapable of catching.
//
// deploy.sh creates the app role as the OWNER of every table and not a
// superuser. Migration 275 sets FORCE ROW LEVEL SECURITY, and FORCE is exactly
// the flag that stops an owner bypassing its own policies. The policies read
// app.organisation_id, which migrations/run.js never set. So from 275 onward an
// UPDATE inside a migration matched NOTHING — no error, no warning, a report of
// zero rows changed, indistinguishable from a backfill with nothing to do.
// Migration 278 applied cleanly and left outreach_contacts.organisation_id
// entirely NULL; 279 then died on "contains null values", with the deploy
// half-applied and the backend never restarted.
//
// Why nothing caught it: the whole .db harness connects as `postgres`, a
// superuser, and a superuser bypasses FORCE. Every test, local run and CI job
// ran in the one environment where the bug cannot appear. This suite therefore
// creates its own non-superuser owner role and checks the mechanism directly,
// rather than trusting the harness it runs in.
//
// Run:
//   DB_HOST=127.0.0.1 DB_PORT=5432 DB_USER=postgres DB_PASSWORD=postgres \
//   DB_NAME=omi_test node tests/migration-owner-rls.db.test.js

process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY
  || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`  PASS  ${name}`); passed++; }
  catch (err) { console.log(`  FAIL  ${name}\n        ${err.message}`); failed++; }
}

const cfg = {
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || undefined,
  database: process.env.DB_NAME,
};

(async () => {
  const su = new Client(cfg);
  await su.connect();

  // A table shaped like the ones 275 forces, owned by a role that is neither
  // a superuser nor holds BYPASSRLS — which is what the box has.
  await su.query(`DROP TABLE IF EXISTS mig_owner_probe`);
  // DROP OWNED BY first: a previous run leaves the role owning grants, and
  // DROP ROLE then fails with "cannot be dropped because some objects depend
  // on it". Wrapped because the role may not exist at all on a first run.
  try { await su.query(`DROP OWNED BY mig_probe_owner CASCADE`); } catch { /* no such role yet */ }
  await su.query(`DROP ROLE IF EXISTS mig_probe_owner`);
  await su.query(`CREATE ROLE mig_probe_owner LOGIN PASSWORD 'mig_probe_owner'`);
  await su.query(`GRANT USAGE, CREATE ON SCHEMA public TO mig_probe_owner`);
  await su.query(`CREATE TABLE mig_owner_probe (id int PRIMARY KEY, organisation_id uuid)`);
  await su.query(`INSERT INTO mig_owner_probe VALUES (1, '0c70be40-0000-4000-8000-000000000001'), (2, NULL)`);
  await su.query(`ALTER TABLE mig_owner_probe OWNER TO mig_probe_owner`);
  await su.query(`ALTER TABLE mig_owner_probe ENABLE ROW LEVEL SECURITY`);
  await su.query(`ALTER TABLE mig_owner_probe FORCE ROW LEVEL SECURITY`);
  await su.query(`CREATE POLICY tenant_isolation ON mig_owner_probe FOR ALL
                  USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid)`);

  const asOwner = new Client({ ...cfg, user: 'mig_probe_owner', password: 'mig_probe_owner' });
  await asOwner.connect();

  await check('1. the bug is real: a FORCEd owner with no tenant sees nothing', async () => {
    const { rows } = await asOwner.query('SELECT count(*)::int AS n FROM mig_owner_probe');
    assert.strictEqual(rows[0].n, 0,
      'the owner can see its rows without a tenant set, so this database does not reproduce the production configuration and the rest of this suite proves nothing');
  });

  await check("2. and its UPDATE silently changes nothing, which is the whole problem", async () => {
    const res = await asOwner.query(
      `UPDATE mig_owner_probe SET organisation_id = '0c70be40-0000-4000-8000-000000000002' WHERE organisation_id IS NULL`);
    assert.strictEqual(res.rowCount, 0,
      'expected a backfill to match 0 rows under FORCE; it matched ' + res.rowCount);
  });

  await check('3. SET row_security = off is not a way out', async () => {
    await assert.rejects(
      async () => { await asOwner.query('SET row_security = off'); await asOwner.query('SELECT count(*) FROM mig_owner_probe'); },
      /row.?security|policy/i,
      'row_security = off was expected to error for a non-bypassing role');
  });

  await check('4. lifting FORCE is, and it is reversible', async () => {
    await asOwner.query('ALTER TABLE mig_owner_probe NO FORCE ROW LEVEL SECURITY');
    const { rows } = await asOwner.query('SELECT count(*)::int AS n FROM mig_owner_probe');
    assert.strictEqual(rows[0].n, 2, 'the owner still cannot see its rows with FORCE lifted');
    const res = await asOwner.query(
      `UPDATE mig_owner_probe SET organisation_id = '0c70be40-0000-4000-8000-000000000002' WHERE organisation_id IS NULL`);
    assert.strictEqual(res.rowCount, 1, 'the backfill still did not write with FORCE lifted');
    await asOwner.query('ALTER TABLE mig_owner_probe FORCE ROW LEVEL SECURITY');
    const { rows: back } = await su.query(
      `SELECT relforcerowsecurity FROM pg_class WHERE relname = 'mig_owner_probe'`);
    assert.strictEqual(back[0].relforcerowsecurity, true, 'FORCE was not restored');
  });

  // The runner has to do that itself, or every future backfill repeats 278.
  await check('5. run.js lifts FORCE around each migration and restores it', async () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'migrations', 'run.js'), 'utf8');
    assert.ok(/relforcerowsecurity/.test(src),
      'run.js does not look up which tables are forced, so a backfill after 275 will match nothing');
    assert.ok(/NO FORCE ROW LEVEL SECURITY/.test(src), 'run.js never lifts FORCE');
    assert.ok(/\bFORCE ROW LEVEL SECURITY/.test(src.replace(/NO FORCE ROW LEVEL SECURITY/g, '')),
      'run.js lifts FORCE without restoring it');
    // Order matters: lift, run the migration, restore.
    const lift = src.indexOf('NO FORCE ROW LEVEL SECURITY');
    const run = src.indexOf('await client.query(sql)');
    const restore = src.lastIndexOf('FORCE ROW LEVEL SECURITY');
    assert.ok(lift < run && run < restore,
      'run.js does not lift FORCE before the migration and restore it after');
  });

  await check('6. and the restore is inside the transaction, so a failure cannot leave a table open', async () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'migrations', 'run.js'), 'utf8');
    const begin = src.indexOf("await client.query('BEGIN')");
    const lift = src.indexOf('NO FORCE ROW LEVEL SECURITY');
    const commit = src.indexOf("await client.query('COMMIT')");
    assert.ok(begin > -1 && begin < lift && lift < commit,
      'FORCE is lifted outside the migration transaction, so a failed migration would leave it lifted');
  });

  await asOwner.end();
  await su.query(`DROP TABLE IF EXISTS mig_owner_probe`);
  try { await su.query(`DROP OWNED BY mig_probe_owner CASCADE`); } catch { /* already gone */ }
  await su.query(`DROP ROLE IF EXISTS mig_probe_owner`);
  await su.end();

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
