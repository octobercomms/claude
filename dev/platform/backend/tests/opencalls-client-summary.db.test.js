/**
 * The per-client read-out that gives Open Calls its other doors.
 *
 * The number has to be clearable. A count that includes opportunities whose
 * deadline has passed can never be worked down to zero, so it stops being read
 * within a week and the read-out is worse than no read-out.
 *
 *   node tests/opencalls-client-summary.db.test.js
 */
'use strict';
const assert = require('assert');

const pool = require('../src/db');
const { runForOrganisation } = require('../src/tenantScope');

const OCTOBER = '0c70be40-0000-4000-8000-000000000001';

let pass = 0, fail = 0;
const ok = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message.split('\n')[0]}`); fail++; }
};

// The real thing, not a copy of it. An earlier version of this test held its
// own transcription of the SQL, which passes for exactly as long as nobody
// edits one of the two; the query now lives in the service and both use it.
const summary = require('../src/services/opencalls/summary');

(async () => {
  await runForOrganisation(OCTOBER, async () => {
    const client = (await pool.query(
      `INSERT INTO clients (name, slug, active, organisation_id)
       VALUES ('Summary Co','summary-co',TRUE,$1)
       ON CONFLICT (slug) DO UPDATE SET active = TRUE RETURNING id`, [OCTOBER])).rows[0].id;
    const source = (await pool.query(
      `INSERT INTO opp_sources (name, issuing_body, url, parser_type, organisation_id)
       VALUES ('Summary Source','Summary Body','https://example.test/feed','rss',$1)
       ON CONFLICT DO NOTHING RETURNING id`, [OCTOBER])).rows[0]?.id
      || (await pool.query(`SELECT id FROM opp_sources WHERE url = 'https://example.test/feed'`)).rows[0].id;

    const mk = async (title, type, deadlineDays, status) => {
      const o = (await pool.query(
        `INSERT INTO opportunities (source_id, external_ref, title, type, deadline, organisation_id)
         VALUES ($1,$2,$3,$4, ${deadlineDays === null ? 'NULL' : `CURRENT_DATE + ${deadlineDays}`}, $5)
         RETURNING id`, [source, `summary-${title}`, title, type, OCTOBER])).rows[0].id;
      await pool.query(
        // No organisation_id: opp_matches is scoped through its parent rather
        // than carrying its own tenant column.
        `INSERT INTO opp_matches (opportunity_id, client_id, match_score, status)
         VALUES ($1,$2,0.80,$3)`, [o, client, status]);
      return o;
    };

    const made = [];
    made.push(await mk('Open, 10 days out', 'award', 10, 'new'));
    made.push(await mk('Open, 40 days out', 'award', 40, 'new'));
    made.push(await mk('Reviewed, not decided', 'award', 25, 'reviewed'));
    made.push(await mk('No deadline at all', 'award', null, 'new'));
    made.push(await mk('Already being entered', 'award', 5, 'entering'));
    made.push(await mk('Entered, result pending', 'award', -5, 'awaiting_outcome'));
    made.push(await mk('Deadline long gone', 'award', -30, 'new'));
    made.push(await mk('Just noise', 'noise', 3, 'new'));

    const read = async () => (await summary.byClient())[client] || {};

    console.log('\nThe per-client read-out');

    await ok('counts what is still waiting on a decision', async () => {
      // 10 days, 40 days, reviewed, and the one with no deadline. Four.
      assert.strictEqual((await read()).waiting, 4);
    });

    await ok('a passed deadline is not waiting, so the number can reach zero', async () => {
      const row = await read();
      assert.ok(row.waiting < 5,
        'an undecided opportunity whose deadline has gone is being counted as waiting, which makes the read-out un-clearable');
    });

    await ok('an opportunity with no deadline still counts', async () => {
      // These are the ones most likely to be lost, which is why the list screen
      // sorts them first. Dropping them from the count would hide them again.
      const { rows } = await pool.query(
        `SELECT COUNT(*)::int AS n FROM opp_matches m JOIN opportunities o ON o.id = m.opportunity_id
          WHERE m.client_id = $1 AND o.deadline IS NULL AND COALESCE(m.status,'new') = 'new'`, [client]);
      assert.strictEqual(rows[0].n, 1, 'fixture wrong');
      assert.strictEqual((await read()).waiting, 4);
    });

    await ok('in-flight and result-pending are counted apart from waiting', async () => {
      const row = await read();
      assert.strictEqual(row.entering, 1);
      assert.strictEqual(row.awaiting_outcome, 1);
    });

    await ok('noise never reaches a client read-out', async () => {
      const { rows } = await pool.query(
        `SELECT COUNT(*)::int AS n FROM opp_matches m JOIN opportunities o ON o.id = m.opportunity_id
          WHERE m.client_id = $1 AND o.type = 'noise'`, [client]);
      assert.strictEqual(rows[0].n, 1, 'fixture wrong: no noise row to exclude');
      assert.strictEqual((await read()).waiting, 4,
        'a noise item was counted, so the read-out would show work that is not work');
    });

    await ok('the next deadline is the nearest UNDECIDED one', async () => {
      const row = await read();
      const days = Math.round((new Date(row.next_deadline) - new Date(new Date().toDateString())) / 86400000);
      assert.strictEqual(days, 10,
        `expected the 10-day award, got ${days} days out — if this is 5 the query is pointing at one already being entered`);
    });

    await ok('deciding everything empties the read-out rather than hiding it', async () => {
      await pool.query(`UPDATE opp_matches SET status = 'declined' WHERE client_id = $1`, [client]);
      const row = await read();
      assert.strictEqual(row.waiting, 0);
      assert.strictEqual(row.next_deadline, null,
        'with nothing undecided there is no next deadline to point at');
    });

    await pool.query('DELETE FROM opp_matches WHERE client_id = $1', [client]);
    await pool.query('DELETE FROM opportunities WHERE id = ANY($1)', [made]);
    await pool.query('DELETE FROM clients WHERE id = $1', [client]);
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  await pool.end();
  process.exit(fail ? 1 : 0);
})();
