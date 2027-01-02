/**
 * What the quick timer panel opens with.
 *
 * One guarantee worth a suite of its own: "my recent clients" means MINE. The
 * obvious way to build this list is from entries(), which returns EVERYONE's
 * rows for an admin unless user_id is passed, so an admin's panel would have
 * offered the whole agency's recent clients as their own. That is why
 * recentForPanel takes a user id and has no parameter that could widen it.
 *
 *   node tests/time-recent-panel.db.test.js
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
    const mkUser = async (username, role) => (await pool.query(
      `INSERT INTO users (username, password_hash, role, organisation_id)
       VALUES ($1,'x',$2,$3) ON CONFLICT (username) DO UPDATE SET role = EXCLUDED.role
       RETURNING id`, [username, role, OCTOBER])).rows[0].id;
    const mkClient = async (name, slug, active = true) => (await pool.query(
      `INSERT INTO clients (name, slug, active, organisation_id) VALUES ($1,$2,$3,$4)
       ON CONFLICT (slug) DO UPDATE SET active = EXCLUDED.active RETURNING id`,
      [name, slug, active, OCTOBER])).rows[0].id;

    const me    = await mkUser('panel-me', 'admin');
    const other = await mkUser('panel-other', 'viewer');
    const mine  = await mkClient('Panel Mine', 'panel-mine');
    const theirs= await mkClient('Panel Theirs', 'panel-theirs');
    const gone  = await mkClient('Panel Archived', 'panel-archived', false);

    const log = (user, client, minutes, daysAgo) => pool.query(
      `INSERT INTO time_entries (client_id, user_id, minutes, entry_date, source)
       VALUES ($1,$2,$3, CURRENT_DATE - $4::int, 'manual')`, [client, user, minutes, daysAgo]);

    await pool.query('DELETE FROM time_entries WHERE user_id = ANY($1)', [[me, other]]);
    await log(me, mine, 60, 1);
    await log(other, theirs, 120, 0);
    await log(me, mine, 30, 0);

    console.log('\nThe panel payload');

    await ok("recent clients are the caller's, never the agency's", async () => {
      const out = await time.recentForPanel(me);
      const ids = out.recent.map(r => r.client_id);
      assert.ok(ids.includes(mine), 'my own recent client is missing');
      assert.ok(!ids.includes(theirs),
        "another person's recent client is in my list, so the scoping leaked");
    });

    await ok('a colleague gets their own list, not mine', async () => {
      const out = await time.recentForPanel(other);
      const ids = out.recent.map(r => r.client_id);
      assert.deepStrictEqual(ids, [theirs]);
    });

    await ok("today's total counts only the caller's logged time", async () => {
      const out = await time.recentForPanel(me);
      assert.strictEqual(out.today_minutes, 30,
        'expected only my own 30 minutes logged today');
      const theirTotal = await time.recentForPanel(other);
      assert.strictEqual(theirTotal.today_minutes, 120);
    });

    await ok('a running timer does not inflate the day total', async () => {
      await pool.query(
        `INSERT INTO time_entries (client_id, user_id, minutes, entry_date, started_at, source)
         VALUES ($1,$2,NULL,CURRENT_DATE,NOW(),'timer')`, [mine, me]);
      const out = await time.recentForPanel(me);
      assert.strictEqual(out.today_minutes, 30,
        'a timer still running was counted into the logged total');
      await pool.query('DELETE FROM time_entries WHERE user_id = $1 AND minutes IS NULL', [me]);
    });

    await ok('every active client is offered, archived ones are not', async () => {
      const out = await time.recentForPanel(me);
      const ids = out.clients.map(c => c.id);
      assert.ok(ids.includes(mine) && ids.includes(theirs),
        'an active client is missing from the list the panel starts from');
      assert.ok(!ids.includes(gone), 'an archived client is offered');
    });

    await ok('clients come back in name order, so the list is stable', async () => {
      const names = (await time.recentForPanel(me)).clients.map(c => c.name);
      assert.deepStrictEqual(names, [...names].sort((a, b) => a.localeCompare(b)));
    });

    await ok('a person who has logged nothing gets an empty list, not an error', async () => {
      const fresh = await mkUser('panel-fresh', 'viewer');
      const out = await time.recentForPanel(fresh);
      assert.deepStrictEqual(out.recent, []);
      assert.strictEqual(out.today_minutes, 0);
      assert.ok(out.clients.length, 'they should still be offered clients to start on');
      await pool.query('DELETE FROM users WHERE id = $1', [fresh]);
    });

    await pool.query('DELETE FROM time_entries WHERE user_id = ANY($1)', [[me, other]]);
    await pool.query('DELETE FROM clients WHERE id = ANY($1)', [[mine, theirs, gone]]);
    await pool.query('DELETE FROM users WHERE id = ANY($1)', [[me, other]]);
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  await pool.end();
  process.exit(fail ? 1 : 0);
})();
