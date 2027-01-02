/**
 * Who may correct or delete a logged hour.
 *
 * Until 1 Jan 2027 reading and writing were scoped differently in the same
 * file. GET /entries forces the user id server-side for anyone but an admin,
 * with a comment saying so. PATCH and DELETE took a bare id and checked
 * nothing, so any authenticated person who knew an entry's id could rewrite or
 * delete a colleague's hours, including ones already invoiced. Row-level
 * security held the line at the tenant boundary and was never meant to hold it
 * between users of one agency.
 *
 * Found by ux-critic while reading the Time section for an unrelated design
 * task, which is worth recording: nothing about the screens looks wrong, and
 * no test failed.
 *
 *   node tests/time-entry-ownership.db.test.js
 */
'use strict';
const assert = require('assert');

const pool = require('../src/db');
const time = require('../src/services/timeTracking');
const { runForOrganisation } = require('../src/tenantScope');

const OCTOBER = '0c70be40-0000-4000-8000-000000000001';

let pass = 0, fail = 0;
const ok = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message.split('\n')[0]}`); fail++; }
};

(async () => {
  await runForOrganisation(OCTOBER, async () => {
    const mk = async (username, role) => {
      const { rows } = await pool.query(
        `INSERT INTO users (username, password_hash, role, organisation_id)
         VALUES ($1, 'x', $2, $3)
         ON CONFLICT (username) DO UPDATE SET role = EXCLUDED.role
         RETURNING id, username, role`, [username, role, OCTOBER]);
      return rows[0];
    };
    const alice = await mk('own-alice', 'viewer');
    const bob   = await mk('own-bob', 'viewer');
    const boss  = await mk('own-boss', 'admin');

    const { rows: cl } = await pool.query(
      `INSERT INTO clients (name, slug, organisation_id)
       VALUES ('Ownership Test Co', 'ownership-test-co', $1)
       ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name RETURNING id`, [OCTOBER]);
    const clientId = cl[0].id;

    const entryFor = async (user) => {
      const { rows } = await pool.query(
        `INSERT INTO time_entries (client_id, user_id, minutes, entry_date, note, source)
         VALUES ($1, $2, 60, CURRENT_DATE, 'original', 'manual') RETURNING id`,
        [clientId, user.id]);
      return rows[0].id;
    };

    console.log('\nCorrecting an entry');

    await ok("a colleague cannot rewrite someone else's hours", async () => {
      const id = await entryFor(alice);
      await assert.rejects(
        () => time.updateEntry(id, { minutes: 999, note: 'taken' }, bob),
        (e) => e.status === 404,
        'Bob should get a 404, not a rewritten entry');
      const { rows } = await pool.query('SELECT minutes, note FROM time_entries WHERE id = $1', [id]);
      assert.strictEqual(rows[0].minutes, 60, 'the duration was changed');
      assert.strictEqual(rows[0].note, 'original', 'the note was changed');
    });

    await ok('the owner can correct their own', async () => {
      const id = await entryFor(alice);
      const out = await time.updateEntry(id, { minutes: 90 }, alice);
      assert.strictEqual(out.minutes, 90);
    });

    await ok("an admin can correct anyone's, which burn depends on", async () => {
      const id = await entryFor(alice);
      const out = await time.updateEntry(id, { minutes: 30 }, boss);
      assert.strictEqual(out.minutes, 30);
    });

    console.log('\nDeleting an entry');

    await ok("a colleague cannot delete someone else's hours", async () => {
      const id = await entryFor(alice);
      await assert.rejects(() => time.deleteEntry(id, bob), (e) => e.status === 404);
      const { rowCount } = await pool.query('SELECT 1 FROM time_entries WHERE id = $1', [id]);
      assert.strictEqual(rowCount, 1, 'the entry was deleted');
    });

    await ok('the owner can delete their own', async () => {
      const id = await entryFor(alice);
      await time.deleteEntry(id, alice);
      const { rowCount } = await pool.query('SELECT 1 FROM time_entries WHERE id = $1', [id]);
      assert.strictEqual(rowCount, 0);
    });

    await ok("an admin can delete anyone's", async () => {
      const id = await entryFor(alice);
      await time.deleteEntry(id, boss);
      const { rowCount } = await pool.query('SELECT 1 FROM time_entries WHERE id = $1', [id]);
      assert.strictEqual(rowCount, 0);
    });

    console.log('\nThe caller is not optional');

    await ok('a call with no actor throws rather than writing', async () => {
      const id = await entryFor(alice);
      await assert.rejects(() => time.updateEntry(id, { minutes: 5 }), /needs the caller/);
      await assert.rejects(() => time.deleteEntry(id), /needs the caller/);
      const { rows } = await pool.query('SELECT minutes FROM time_entries WHERE id = $1', [id]);
      assert.strictEqual(rows[0].minutes, 60, 'a call with no actor changed the entry');
    });

    await ok('a missing entry is a 404 for the owner too, not a crash', async () => {
      const ghost = '00000000-0000-4000-8000-0000000000ff';
      await assert.rejects(() => time.updateEntry(ghost, { minutes: 5 }, alice), (e) => e.status === 404);
      await assert.rejects(() => time.deleteEntry(ghost, alice), (e) => e.status === 404);
    });

    await pool.query('DELETE FROM time_entries WHERE client_id = $1', [clientId]);
    await pool.query('DELETE FROM clients WHERE id = $1', [clientId]);
    await pool.query('DELETE FROM users WHERE username IN ($1,$2,$3)',
      ['own-alice', 'own-bob', 'own-boss']);
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  await pool.end();
  process.exit(fail ? 1 : 0);
})();
