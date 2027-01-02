// Internal and new-business time.
//
// The assertion that matters most is the third: an internal entry must be
// VISIBLE. time_entries was scoped through `client_id IN (SELECT id FROM
// clients)`, so dropping NOT NULL without moving the policy would have hidden
// every internal hour from its own author.

const assert = require('node:assert');
const { test } = require('node:test');
const pool = require('../src/db');
const time = require('../src/services/timeTracking');

let userId, clientId;

async function seed() {
  const { rows: u } = await pool.query(
    `INSERT INTO users (username, password_hash, role) VALUES ('time-internal-user', 'x', 'viewer')
     ON CONFLICT (username) DO UPDATE SET role = 'viewer' RETURNING id`);
  userId = u[0].id;
  const { rows: c } = await pool.query(
    `INSERT INTO clients (name, slug, active) VALUES ('Internal Test Client', 'internal-test-client', TRUE)
     ON CONFLICT (slug) DO UPDATE SET active = TRUE RETURNING id`);
  clientId = c[0].id;
  await pool.query('DELETE FROM time_entries WHERE user_id = $1', [userId]);
}

test('setup', seed);

test('a client hour still needs a client', async () => {
  await assert.rejects(() => time.logManual(userId, { kind: 'client', hours: 1 }),
    /Pick a client/);
});

test('internal time is logged with no client', async () => {
  const row = await time.logManual(userId, { kind: 'internal', hours: 2, note: 'Sprint planning' });
  assert.strictEqual(row.client_id, null);
  assert.strictEqual(row.kind, 'internal');
  assert.strictEqual(row.minutes, 120);
});

// NOTE, and do not delete this: the assertion below CANNOT prove the policy
// claim. This harness connects as `postgres`, a superuser, which bypasses RLS
// even on a FORCE'd table, so it passes whichever policy is installed. Swapping
// migration 283's policy back to the client_id form leaves all of this green.
//
// The claim was proved by hand as a plain role instead, and the result is in
// docs/corbel/agent-guide.md. Summary: as `app_rls`, under the old
// `client_id IN (SELECT id FROM clients)` policy, an internal entry cannot even
// be INSERTED — "new row violates row-level security policy" — and an existing
// one reads as 0 rows. Under the organisation_id policy it inserts and returns.
//
// What this assertion does still earn: it catches the inner JOIN in entries(),
// which loses the row for an entirely different reason.
test('and it is visible afterwards, which the old policy would not have allowed', async () => {
  const list = await time.entries({ user_id: userId });
  const internal = list.filter(e => e.kind === 'internal');
  assert.ok(internal.length >= 1, `internal entry vanished: got ${JSON.stringify(list.map(e => e.kind))}`);
  assert.strictEqual(internal[0].client_name, null, 'no client name, and that is fine');
});

test('internal time with a client attached is refused, not silently fixed', async () => {
  await assert.rejects(() => time.logManual(userId, { kind: 'internal', client_id: clientId, hours: 1 }),
    /not logged against a client/);
});

test('an unknown kind is refused', async () => {
  await assert.rejects(() => time.logManual(userId, { kind: 'holiday', hours: 1 }), /internal or new business/);
});

test('a running internal timer is still found', async () => {
  await pool.query('DELETE FROM time_entries WHERE user_id = $1 AND minutes IS NULL', [userId]);
  const started = await time.start(userId, { kind: 'new_business', note: 'Pitch deck' });
  assert.strictEqual(started.client_id, null);
  assert.strictEqual(started.kind, 'new_business');
  const live = await time.running(userId);
  assert.ok(live, 'running() lost the entry — check the join is LEFT');
  assert.strictEqual(live.id, started.id);
  assert.strictEqual(time.entryLabel(live), 'New business');
  await pool.query('DELETE FROM time_entries WHERE id = $1', [started.id]);
});

test('internal hours never count against a retainer', async () => {
  await pool.query('DELETE FROM time_entries WHERE user_id = $1', [userId]);
  await time.logManual(userId, { kind: 'client', client_id: clientId, hours: 3 });
  await time.logManual(userId, { kind: 'internal', hours: 5 });
  const report = await time.burn({});
  const row = report.clients.find(c => c.client_id === clientId);
  assert.ok(row, 'client missing from burn');
  assert.strictEqual(row.hours_logged, 3, `internal hours leaked into burn: ${row.hours_logged}`);
});

test('an entry can be moved from a client to internal', async () => {
  await pool.query('DELETE FROM time_entries WHERE user_id = $1', [userId]);
  const row = await time.logManual(userId, { kind: 'client', client_id: clientId, hours: 1 });
  const moved = await time.updateEntry(row.id, { kind: 'internal' }, { id: userId, role: 'viewer' });
  assert.strictEqual(moved.kind, 'internal');
  assert.strictEqual(moved.client_id, null, 'the client must be cleared, or the check constraint rejects it');
});

test('correcting someone else\u2019s entry is still refused', async () => {
  await pool.query('DELETE FROM time_entries WHERE user_id = $1', [userId]);
  const row = await time.logManual(userId, { kind: 'internal', hours: 1 });
  const { rows: other } = await pool.query(
    `INSERT INTO users (username, password_hash, role) VALUES ('time-internal-other', 'x', 'viewer')
     ON CONFLICT (username) DO UPDATE SET role = 'viewer' RETURNING id`);
  await assert.rejects(
    () => time.updateEntry(row.id, { kind: 'new_business' }, { id: other[0].id, role: 'viewer' }),
    /not found/, 'the ownership guard moved to $7 and must still hold');
});

test('the panel offers the non-client kinds', async () => {
  const panel = await time.recentForPanel(userId);
  const keys = panel.kinds.map(k => k.key).sort();
  assert.deepStrictEqual(keys, ['internal', 'new_business']);
  assert.ok(!panel.recent.some(r => r.client_id === null), 'the recent list is clients only');
});

test.after(async () => {
  await pool.query('DELETE FROM time_entries WHERE user_id = $1', [userId]).catch(() => {});
  await pool.end();
});
