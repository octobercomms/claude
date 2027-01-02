/**
 * Retainer burn, against a real Postgres.
 *
 * tests/time-tracking.test.js covers the arithmetic and the refusals with a
 * stubbed database, and that is enough for most of it. It is NOT enough for
 * the retainer window, and finding out why is the reason this file exists.
 *
 * That suite's fixture picked the applicable retainer in JavaScript, mirroring
 * the window the SQL states. So when the window was mutated out of the query —
 * `AND cr.effective_from <= $2 AND (effective_to IS NULL OR effective_to >=
 * $1)` replaced with `AND TRUE`, which makes every month use the newest
 * retainer and a price rise retrospectively excuse an overrun — every check
 * still passed. The fixture was answering the question instead of the query.
 *
 * A LATERAL join cannot be executed by a stub, so this runs it. It builds its
 * own minimal schema rather than using the shared development database,
 * because the real `clients` table carries NOT NULL columns this has no
 * business knowing about, and because a test that writes time entries into the
 * database somebody is working in is a test nobody will run twice.
 *
 *   DB_HOST=/tmp DB_PORT=55439 DB_USER=postgres DB_NAME=omi_time_test \
 *     node tests/time-tracking.db.test.js
 *
 * tests/run-db-tests.sh gives it a scratch database and drops it afterwards.
 */

const pool = require('../src/db');
const time = require('../src/services/timeTracking');

let failures = 0;
const ok = (cond, label, extra = '') => {
  if (cond) console.log('  ok  ', label, extra ? `(${extra})` : '');
  else { console.log('  FAIL', label, extra); failures += 1; }
};

// Only what the service touches. `clients` here is three columns; the product's
// has ten and several NOT NULLs, which is exactly why this wants its own
// database rather than the shared one.
const SCHEMA = `
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE OR REPLACE FUNCTION update_updated_at_column() RETURNS TRIGGER AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

DROP TABLE IF EXISTS time_entries, client_retainers, clients, users, organisations CASCADE;

-- Enough of the tenancy tables for migration 283 to apply. The suite builds
-- its own schema, so anything 283 references has to exist here too.
CREATE TABLE organisations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name VARCHAR(160) NOT NULL,
  slug VARCHAR(80) NOT NULL UNIQUE
);
INSERT INTO organisations (name, slug) VALUES ('October Communications', 'october');

CREATE TABLE clients (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name VARCHAR(255) NOT NULL,
  active BOOLEAN NOT NULL DEFAULT true,
  organisation_id UUID REFERENCES organisations(id)
);
CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  username VARCHAR(64) NOT NULL UNIQUE
);
`;

async function main() {
  await pool.query(SCHEMA);
  // The real migration, read from disk, so the constraints under test are the
  // ones that will exist on the box and not a copy that can drift.
  const fs = require('fs');
  const path = require('path');
  // 268 creates the table; 283 adds kind and moves the tenant column onto it.
  // Both are read from disk rather than copied, which is the whole point of
  // this suite: a copy drifts, and the constraints are what is under test.
  for (const m of ['268_time_tracking.sql', '283_time_entries_internal.sql']) {
    await pool.query(fs.readFileSync(path.join(__dirname, '..', 'migrations', m), 'utf8'));
  }

  // Every tenant-scoped INSERT takes organisation_id from the column default,
  // which reads app.organisation_id. In production requestContext sets that per
  // request; this suite has no request, so it is set on the database itself and
  // every pooled connection picks it up. Without it the service's own inserts
  // fail the NOT NULL, which is the constraint working, not a defect.
  const { rows: orgs } = await pool.query(`SELECT id FROM organisations WHERE slug = 'october'`);
  const { rows: dbs } = await pool.query('SELECT current_database() AS db');
  await pool.query(`ALTER DATABASE "${dbs[0].db}" SET app.organisation_id = '${orgs[0].id}'`);
  await pool.query(`SET app.organisation_id = '${orgs[0].id}'`);

  const { rows: cs } = await pool.query(
    `INSERT INTO clients (name) VALUES ('Falcon'), ('Atlanta'), ('Unpriced Ltd') RETURNING id, name`
  );
  const id = (n) => cs.find(c => c.name === n).id;
  const { rows: us } = await pool.query(`INSERT INTO users (username) VALUES ('dan') RETURNING id`);
  const dan = us[0].id;

  const entry = (client, date, minutes) => pool.query(
    `INSERT INTO time_entries (client_id, kind, user_id, minutes, entry_date, source, organisation_id)
     VALUES ($1, 'client', $2, $3, $4, 'manual', (SELECT id FROM organisations WHERE slug = 'october'))`,
    [id(client), dan, minutes, date]
  );

  /* ── The retainer window, executed ─────────────────────────────────────── */
  // 10h until the end of November, 40h from December. The stubbed suite could
  // not tell these apart once the SQL window was removed.
  await time.setRetainer(id('Falcon'), { hours_per_month: 10, fee_amount: 2000, currency: 'GBP', effective_from: '2026-01-01' });
  await time.setRetainer(id('Falcon'), { hours_per_month: 40, fee_amount: 8000, currency: 'GBP', effective_from: '2026-12-01' });

  await entry('Falcon', '2026-11-10', 12 * 60);
  await entry('Falcon', '2026-12-10', 12 * 60);

  const nov = await time.burn({ month: '2026-11' });
  const novFalcon = nov.clients.find(c => c.client_name === 'Falcon');
  ok(novFalcon.retainer.hours === 10,
    'November reads November\'s retainer out of the database', `${novFalcon.retainer.hours}h`);
  ok(novFalcon.percent_used === 120,
    'so a 120% overrun survives December\'s rise', `${novFalcon.percent_used}%`);
  ok(novFalcon.hours_logged === 12, 'and only November\'s hours count', `${novFalcon.hours_logged}h`);

  const dec = await time.burn({ month: '2026-12' });
  const decFalcon = dec.clients.find(c => c.client_name === 'Falcon');
  ok(decFalcon.retainer.hours === 40, 'December reads the new one', `${decFalcon.retainer.hours}h`);
  ok(decFalcon.percent_used === 30, 'and the same 12 hours is 30% of it', `${decFalcon.percent_used}%`);

  /* ── setRetainer closed the old row rather than overwriting it ─────────── */
  const hist = await time.retainerHistory(id('Falcon'));
  ok(hist.length === 2, 'both retainers are kept, so the change is auditable', `${hist.length} rows`);
  const old = hist.find(h => Number(h.hours_per_month) === 10);
  ok(String(old.effective_to) === '2026-11-30' || old.effective_to?.toISOString?.().slice(0, 10) === '2026-11-30',
    'the outgoing one is closed the day before the new one starts',
    old.effective_to?.toISOString?.().slice(0, 10) || String(old.effective_to));

  /* ── One current retainer per client, enforced by the index ────────────── */
  let threw = null;
  try {
    await pool.query(
      `INSERT INTO client_retainers (client_id, hours_per_month, currency, effective_from)
       VALUES ($1, 99, 'GBP', '2026-12-01')`,
      [id('Falcon')]
    );
  } catch (e) { threw = e; }
  ok(threw && threw.code === '23505',
    'a second open-ended retainer is refused by the database', threw && threw.constraint);

  /* ── A running timer is not time, executed ─────────────────────────────── */
  await time.start(dan, { client_id: id('Atlanta') });
  await time.setRetainer(id('Atlanta'), { hours_per_month: 20, currency: 'USD', effective_from: '2026-01-01' });
  const withTimer = await time.burn({ month: new Date().toISOString().slice(0, 7) });
  const atl = withTimer.clients.find(c => c.client_name === 'Atlanta');
  ok(atl.hours_logged === 0, 'a timer mid-run contributes nothing', `${atl.hours_logged}h`);

  threw = null;
  try { await time.start(dan, { client_id: id('Falcon') }); } catch (e) { threw = e; }
  ok(threw && threw.status === 409, 'and a second timer is refused');

  // Two running timers must be impossible even if that check is bypassed.
  threw = null;
  try {
    await pool.query(
      `INSERT INTO time_entries (client_id, user_id, started_at, entry_date, source)
       VALUES ($1, $2, NOW(), CURRENT_DATE, 'timer')`,
      [id('Falcon'), dan]
    );
  } catch (e) { threw = e; }
  ok(threw && threw.code === '23505',
    'the database refuses a second running timer', threw && threw.constraint);

  const stopped = await time.stop(dan, {});
  ok(stopped.entry.minutes >= 1, 'stopping writes a duration from the server clock', `${stopped.entry.minutes}m`);
  ok(stopped.entry.ended_at != null, 'and closes the entry');

  const after = await time.burn({ month: new Date().toISOString().slice(0, 7) });
  ok(after.clients.find(c => c.client_name === 'Atlanta').hours_logged > 0,
    'after which it does count');

  /* ── A half-written entry cannot exist ─────────────────────────────────── */
  threw = null;
  try {
    // No minutes, no started_at: neither running nor closed.
    await pool.query(
      `INSERT INTO time_entries (client_id, user_id, entry_date, source)
       VALUES ($1, $2, CURRENT_DATE, 'manual')`,
      [id('Falcon'), dan]
    );
  } catch (e) { threw = e; }
  ok(threw && threw.code === '23514', 'an entry that is neither running nor closed is refused', threw && threw.code);

  /* ── Currencies stay apart, executed ──────────────────────────────────── */
  await entry('Atlanta', '2026-12-05', 60);
  await entry('Unpriced Ltd', '2026-12-05', 300);
  const mixed = await time.burn({ month: '2026-12' });
  ok(mixed.totals_by_currency.length === 2, 'GBP and USD are two totals', mixed.totals_by_currency.map(t => t.currency).join(', '));
  ok(mixed.totals_by_currency.every(t => t.clients === 1), 'each holding one client');
  ok(mixed.unpriced_hours === 5, 'and the unpriced client is counted on its own', `${mixed.unpriced_hours}h`);
  const up = mixed.clients.find(c => c.client_name === 'Unpriced Ltd');
  ok(up.retainer === null && up.unpriced === true, 'flagged, not hidden');

  /* ── An inactive client drops out ─────────────────────────────────────── */
  await pool.query('UPDATE clients SET active = false WHERE name = $1', ['Unpriced Ltd']);
  const activeOnly = await time.burn({ month: '2026-12' });
  ok(!activeOnly.clients.some(c => c.client_name === 'Unpriced Ltd'),
    'an archived client is not in the burn table', `${activeOnly.clients.length} clients`);

  console.log(failures ? `\n${failures} failed` : '\nall checks passed');
  await pool.end();
  process.exit(failures ? 1 : 0);
}

main().catch(async (e) => {
  console.error('threw:', e.message);
  try { await pool.end(); } catch { /* already closed */ }
  process.exit(1);
});
