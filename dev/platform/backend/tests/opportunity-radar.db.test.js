/**
 * Opportunity Radar — the guards that need the database.
 *
 * Four things here are only true because of a constraint or a WHERE clause, so
 * they cannot be checked by reading the code:
 *
 *   1. A listing that has not changed does not become a new opportunity, and a
 *      listing that has changed loses its old extraction instead of keeping a
 *      stale deadline.
 *   2. An alert that has already gone out cannot go out again, however many
 *      times the run restarts.
 *   3. A deadline that passed while Corbel was watching is a miss and is logged as
 *      one. A deadline that had already passed the first time Corbel saw the page
 *      is not, because the agency never had a chance at it.
 *   4. A decision a person recorded outranks a fresh opinion from the model.
 *
 * Needs a database with migration 270 applied. Point it at a scratch one:
 *   DB_HOST=localhost DB_NAME=omi_scratch DB_USER=… node tests/opportunity-radar.db.test.js
 * Everything it creates is prefixed 'oppdbtest-' and removed afterwards, so it
 * is safe to re-run. No Claude call and no email leaves this file: the model
 * seam is stubbed and the alert jobs are not the ones exercised.
 */
// Auth is covered by its own suites; here it is a signed-in staff member, so
// the routes themselves are what is under test. Intercepted at _load, which
// sees the request as written (the pattern design-routes.db.test.js uses).
const Module = require('module');
const authStub = {
  authenticate: (req, _res, next) => { req.user = { id: null, role: 'admin' }; next(); },
  agencyOnly: (_req, _res, next) => next(),
};
const load = Module._load;
Module._load = function (req, ...rest) {
  if (req.endsWith('middleware/auth')) return authStub;
  return load.call(this, req, ...rest);
};

const express = require('express');
const request = require('supertest');
const pool = require('../src/db');
const ingest = require('../src/services/opencalls/ingest');
const alerts = require('../src/services/opencalls/alerts');
const claude = require('../src/services/claude');
const match = require('../src/services/opencalls/match');

const app = express();
app.use(express.json());
app.use('/api/opportunities', require('../src/routes/opportunities'));

const TAG = 'oppdbtest-';
let failures = 0;
const ok = (cond, label, extra = '') => {
  if (cond) console.log('  ok  ', label);
  else { console.log('  FAIL', label, extra); failures += 1; }
};
const section = (name) => console.log(`\n${name}`);

async function cleanup() {
  await pool.query(`DELETE FROM opp_alerts WHERE match_id IN (
     SELECT m.id FROM opp_matches m JOIN clients c ON c.id = m.client_id WHERE c.slug LIKE $1)`, [`${TAG}%`]);
  await pool.query(`DELETE FROM opp_matches WHERE client_id IN (SELECT id FROM clients WHERE slug LIKE $1)`, [`${TAG}%`]);
  await pool.query(`DELETE FROM opp_client_profiles WHERE client_id IN (SELECT id FROM clients WHERE slug LIKE $1)`, [`${TAG}%`]);
  await pool.query(`DELETE FROM opportunities WHERE source_id IN (SELECT id FROM opp_sources WHERE name LIKE $1)`, [`${TAG}%`]);
  await pool.query('DELETE FROM opp_sources WHERE name LIKE $1', [`${TAG}%`]);
  await pool.query('DELETE FROM clients WHERE slug LIKE $1', [`${TAG}%`]);
}

const item = (ref, title) => ({ external_ref: ref, title, url: `https://example.test${ref}`, summary: null, published_at: null });

(async () => {
  await cleanup();

  const { rows: [source] } = await pool.query(
    `INSERT INTO opp_sources (name, issuing_body, url, parser_type, parser_config)
     VALUES ($1, 'Example Body', 'https://example.test/awards', 'page', '{}'::jsonb) RETURNING *`,
    [`${TAG}source`]
  );
  const { rows: [client] } = await pool.query(
    `INSERT INTO clients (name, slug) VALUES ($1, $2) RETURNING id, name`,
    [`${TAG}Studio`, `${TAG}studio`]
  );
  // A second client, so the sweep can be checked on one opportunity where one
  // client qualified and another did not. With a single client that case
  // cannot be written, which is how the defect survived the first suite.
  const { rows: [client2] } = await pool.query(
    `INSERT INTO clients (name, slug) VALUES ($1, $2) RETURNING id, name`,
    [`${TAG}Atlas`, `${TAG}atlas`]
  );

  // -------------------------------------------------------------------------
  section('one listing, many polls');
  // -------------------------------------------------------------------------

  const first = await ingest.upsertOpportunity(source, item('/a', 'Example Award 2027 entries open'), null);
  ok(first === 'inserted', 'the first sighting inserts', String(first));

  const again = await ingest.upsertOpportunity(source, item('/a', 'Example Award 2027 entries open'), null);
  ok(again === 'skipped',
    'polling the same unchanged listing tomorrow inserts nothing and costs nothing', String(again));

  const { rows: [stored] } = await pool.query(
    'SELECT * FROM opportunities WHERE source_id = $1 AND external_ref = $2', [source.id, '/a']);
  ok(stored, 'and there is exactly one row for that reference');

  // Pretend the extractor has been over it.
  await pool.query(
    `UPDATE opportunities SET type = 'award_entry', deadline = CURRENT_DATE + 40,
       eligibility_text = 'UK practices', extracted_at = NOW(), needs_manual_check = true,
       issuing_body = 'Example Body', title = 'Example Award 2027'
     WHERE id = $1`, [stored.id]);

  const changed = await ingest.upsertOpportunity(source, item('/a', 'Example Award 2027 entries CLOSED'), null);
  ok(changed === 'updated', 'a listing whose text changed is updated, not duplicated', String(changed));
  const { rows: [after] } = await pool.query('SELECT * FROM opportunities WHERE id = $1', [stored.id]);
  ok(after.extracted_at === null, 'and the old extraction is cleared, so it gets read again');
  ok(after.type === null, 'including the type, which may no longer be an open call');
  ok(after.needs_manual_check === false, 'and the manual-check flag from the previous read is reset');
  ok(after.deadline !== null,
    'the deadline is kept until the re-read replaces it, so nothing falls off the chase in between');

  let dupeRefused = false;
  try {
    await pool.query('INSERT INTO opportunities (source_id, external_ref) VALUES ($1, $2)', [source.id, '/a']);
  } catch { dupeRefused = true; }
  ok(dupeRefused, 'the database refuses a second row for the same (source, reference), whatever code tries it');

  // -------------------------------------------------------------------------
  section('an alert that has gone out cannot go out again');
  // -------------------------------------------------------------------------

  const { rows: [m] } = await pool.query(
    `INSERT INTO opp_matches (opportunity_id, client_id, match_score, match_reason, status)
     VALUES ($1, $2, 0.84, 'UK practice, civic work', 'new') RETURNING id`,
    [stored.id, client.id]
  );

  ok(await alerts.claim(m.id, 'new', 'lead@example.test') === true, 'the first send is recorded');
  ok(await alerts.claim(m.id, 'new', 'lead@example.test') === false,
    'and a restart mid-run does not send it a second time');
  ok(await alerts.claim(m.id, 'd30', 'lead@example.test') === true,
    'a different reminder stage is a different alert');
  ok(await alerts.claim(m.id, 'new', 'studio@example.test') === true,
    'and so is the same alert to a different person');
  const { rows: [{ count }] } = await pool.query('SELECT COUNT(*)::int AS count FROM opp_alerts WHERE match_id = $1', [m.id]);
  ok(count === 3, 'three alerts on the record, not four', String(count));

  // -------------------------------------------------------------------------
  section('every missed deadline is logged, and only the real ones');
  // -------------------------------------------------------------------------

  // Deadlines and first_seen are set relative to today in a second statement:
  // CURRENT_DATE - 1 is an expression, and a parameter is a value.
  const mk = async (ref, { status, type, deadlineDays, seenDaysAgo }) => {
    const { rows: [o] } = await pool.query(
      `INSERT INTO opportunities (source_id, external_ref, title, type, status, extracted_at)
       VALUES ($1,$2,$3,$4,$5,NOW()) RETURNING id`,
      [source.id, ref, `${TAG}${ref}`, type, status]
    );
    await pool.query(
      `UPDATE opportunities SET deadline = CURRENT_DATE + $2::int,
         first_seen = NOW() - ($3::int * INTERVAL '1 day') WHERE id = $1`,
      [o.id, deadlineDays, seenDaysAgo]
    );
    return o.id;
  };
  const seenInTime = await mk('/missed', { status: 'new', type: 'award_entry', deadlineDays: -1, seenDaysAgo: 20 });
  const seenTooLate = await mk('/late', { status: 'new', type: 'open_call', deadlineDays: -2, seenDaysAgo: 0 });
  const declined = await mk('/declined', { status: 'declined', type: 'award_entry', deadlineDays: -1, seenDaysAgo: 20 });
  const noise = await mk('/noise', { status: 'new', type: 'noise', deadlineDays: -1, seenDaysAgo: 20 });

  const { rows: [enteringMatch] } = await pool.query(
    `INSERT INTO opp_matches (opportunity_id, client_id, match_score, status) VALUES ($1,$2,0.7,'entering') RETURNING id`,
    [seenInTime, client.id]);
  const { rows: [declinedMatch] } = await pool.query(
    `INSERT INTO opp_matches (opportunity_id, client_id, match_score, status) VALUES ($1,$2,0.7,'declined') RETURNING id`,
    [seenTooLate, client.id]);

  await alerts.runMissedSweep();
  const statusOf = async (id) => (await pool.query('SELECT status FROM opportunities WHERE id = $1', [id])).rows[0].status;
  const matchStatusOf = async (id) => (await pool.query('SELECT status FROM opp_matches WHERE id = $1', [id])).rows[0].status;

  ok(await statusOf(seenInTime) === 'missed',
    'a deadline that passed while Corbel was watching is a miss, and the agency can see the cost of the gap');
  ok(await statusOf(seenTooLate) === 'closed_before_seen',
    'one that had already closed the first time Corbel saw the page is not counted against anybody');
  ok(await statusOf(declined) === 'declined', 'a deliberate decline is not rewritten as a miss');
  ok(await statusOf(noise) === 'new', 'and noise is not swept at all');
  ok(await matchStatusOf(enteringMatch.id) === 'awaiting_outcome',
    'a match marked entering is held for its result, not filed as a miss — otherwise every award the agency entered is reported as a failure the day after the deadline');
  ok(await matchStatusOf(declinedMatch.id) === 'declined',
    'except where a person already recorded a decision on it');

  // An opportunity somebody committed to at the opportunity level.
  const committed = await mk('/committed', { status: 'entering', type: 'award_entry', deadlineDays: -1, seenDaysAgo: 20 });
  const { rows: [undecided] } = await pool.query(
    `INSERT INTO opp_matches (opportunity_id, client_id, match_score, status) VALUES ($1,$2,0.8,'new') RETURNING id`,
    [committed, client.id]);
  await alerts.runMissedSweep();
  ok(await statusOf(committed) === 'awaiting_outcome',
    'and so is the opportunity itself');
  ok(await matchStatusOf(undecided.id) === 'missed',
    'while a client nobody decided on that same opportunity is a miss — judged on its own deadline, not on the word the opportunity ended up with, which is where this case used to strand at "new" forever');

  // ── and below the line is not a miss at all ────────────────────────────────
  //
  // The defect this pins: match.js stores every scored pair, below-threshold
  // ones included, on purpose. The sweep then marked all of them 'missed' with
  // no score condition, so one passed deadline with fifteen clients on the
  // books manufactured fourteen failures nobody had ever been shown. That
  // number is printed in red on Clients & owners, listed under "Missed last
  // week" in the digest, and in that email's subject line.
  const mixed = await mk('/mixed', { status: 'new', type: 'award_entry', deadlineDays: -1, seenDaysAgo: 20 });
  const { rows: [above] } = await pool.query(
    `INSERT INTO opp_matches (opportunity_id, client_id, match_score, status) VALUES ($1,$2,0.81,'new') RETURNING id`,
    [mixed, client.id]);
  const { rows: [below] } = await pool.query(
    `INSERT INTO opp_matches (opportunity_id, client_id, match_score, status) VALUES ($1,$2,0.12,'new') RETURNING id`,
    [mixed, client2.id]);

  // Scored for nobody: every client under the line. The opportunity itself was
  // never a candidate either.
  const nobody = await mk('/nobody', { status: 'new', type: 'open_call', deadlineDays: -1, seenDaysAgo: 20 });
  const { rows: [tiny] } = await pool.query(
    `INSERT INTO opp_matches (opportunity_id, client_id, match_score, status) VALUES ($1,$2,0.05,'new') RETURNING id`,
    [nobody, client.id]);

  // The scoring call failed, so there is no score. Nobody saw this pair either.
  const unscored = await mk('/unscored', { status: 'new', type: 'open_call', deadlineDays: -1, seenDaysAgo: 20 });
  const { rows: [nullScore] } = await pool.query(
    `INSERT INTO opp_matches (opportunity_id, client_id, match_score, status) VALUES ($1,$2,NULL,'new') RETURNING id`,
    [unscored, client.id]);

  await alerts.runMissedSweep();

  ok(await matchStatusOf(above.id) === 'missed',
    'a client scored above the threshold whose deadline passed undecided is a miss');
  ok(await matchStatusOf(below.id) === 'not_pursued',
    'but one scored below it is not: Corbel judged it, never surfaced it, never alerted on it, and calling that a failure by the agency makes the missed column meaningless');
  ok(await statusOf(mixed) === 'missed',
    'the opportunity is still a miss, because one client did qualify');
  ok(await matchStatusOf(tiny.id) === 'not_pursued' && await statusOf(nobody) === 'not_pursued',
    'an opportunity no client qualified for is not a missed opportunity either, at match level or its own');
  ok(await matchStatusOf(nullScore.id) === 'not_pursued',
    'and a pair whose scoring call failed is not charged to the agency: nobody saw it');

  const { rows: [tally] } = await pool.query(
    `SELECT COUNT(*) FILTER (WHERE m.status = 'missed')::int AS missed,
            COUNT(*) FILTER (WHERE m.status = 'not_pursued')::int AS not_pursued
       FROM opp_matches m JOIN opportunities o ON o.id = m.opportunity_id
      WHERE o.title LIKE $1`,
    [`${TAG}%`]
  );
  ok(tally.missed === 2 && tally.not_pursued === 3,
    'so the two are counted apart, which is the only reason the missed figure can be trusted',
    JSON.stringify(tally));

  // -------------------------------------------------------------------------
  section('the decisions a person can record');
  // -------------------------------------------------------------------------

  const flagged = await mk('/flagged', { status: 'new', type: 'open_call', deadlineDays: 20, seenDaysAgo: 1 });
  await pool.query('UPDATE opportunities SET deadline = NULL, needs_manual_check = true WHERE id = $1', [flagged]);

  const setDate = await request(app).patch(`/api/opportunities/${flagged}/deadline`).send({ deadline: '2027-03-31' });
  ok(setDate.status === 200, 'a deadline read off the page by a person is accepted', String(setDate.status));
  ok(String(setDate.body.opportunity.deadline).slice(0, 10) === '2027-03-31', 'and stored');
  ok(setDate.body.opportunity.needs_manual_check === false,
    'and the flag is cleared, because a person has now read the page — until this existed, a flagged item could never be chased');

  const badDate = await request(app).patch(`/api/opportunities/${flagged}/deadline`).send({ deadline: '31/03/2027' });
  ok(badDate.status === 400, 'a date in the wrong shape is refused rather than stored as null');

  const cleared = await request(app).patch(`/api/opportunities/${flagged}/deadline`).send({ deadline: null });
  ok(cleared.status === 200 && cleared.body.opportunity.deadline === null
    && cleared.body.opportunity.needs_manual_check === true,
    'clearing a deadline puts the flag back, rather than leaving the item looking read');

  const commitWhole = await request(app).patch(`/api/opportunities/${flagged}/status`).send({ status: 'entering' });
  ok(commitWhole.status === 400,
    'a commitment cannot be recorded against a whole opportunity: nothing would chase it and nobody would be named');
  ok(/matches\/:id/.test(commitWhole.body.error || ''), 'and the refusal says where it belongs');

  const dismiss = await request(app).patch(`/api/opportunities/${flagged}/status`).send({ status: 'declined' });
  ok(dismiss.status === 200 && dismiss.body.opportunity.status === 'declined',
    'but "not for anybody" can be recorded there, because that is a fact about the opportunity');

  const listed = await request(app).get('/api/opportunities?limit=1');
  ok(listed.status === 200 && listed.body.has_more === true,
    'the list says when it was cut, because a truncated list reads as "that is everything"', JSON.stringify(listed.body.has_more));

  // -------------------------------------------------------------------------
  section('a human decision outranks a fresh opinion from the model');
  // -------------------------------------------------------------------------

  await pool.query(
    `INSERT INTO opp_client_profiles (client_id, sectors, regions, owner_email, owner_name, active)
     VALUES ($1, ARRAY['civic'], ARRAY['UK'], 'lead@example.test', 'Account lead', true)
     ON CONFLICT (client_id) DO UPDATE SET active = true, owner_email = 'lead@example.test'`,
    [client.id]
  );

  const live = await mk('/live', { status: 'new', type: 'award_entry', deadlineDays: 60, seenDaysAgo: 1 });
  await pool.query(
    `UPDATE opportunities SET content_hash = 'hash-two',
       issuing_body = 'Example Body', eligibility_text = 'UK practices' WHERE id = $1`, [live]);
  const { rows: [human] } = await pool.query(
    `INSERT INTO opp_matches (opportunity_id, client_id, match_score, match_reason, scored_hash, status)
     VALUES ($1,$2,0.91,'the reason a person agreed with','hash-one','declined') RETURNING id`,
    [live, client.id]);

  // The model seam, stubbed. Nothing is spent and nothing is sent.
  const realCall = claude.callClaude;
  let calls = 0;
  claude.callClaude = async () => { calls += 1; return JSON.stringify({ score: 0.12, reason: 'the model changed its mind' }); };
  try {
    await match.matchPending({ limit: 50 });
  } finally {
    claude.callClaude = realCall;
  }

  const { rows: [kept] } = await pool.query('SELECT * FROM opp_matches WHERE id = $1', [human.id]);
  ok(Number(kept.match_score) === 0.91, 'a declined match keeps its score', String(kept.match_score));
  ok(kept.match_reason === 'the reason a person agreed with', 'and its reasoning');
  ok(kept.status === 'declined', 'and stays declined');
  ok(kept.scored_hash === 'hash-one',
    'and is not even re-scored, so a human decision does not cost a model call every night');

  // A match still marked new, on content that has changed, is re-scored.
  const moved = await mk('/moved', { status: 'new', type: 'award_entry', deadlineDays: 30, seenDaysAgo: 3 });
  const { rows: [fresh] } = await pool.query(
    `INSERT INTO opp_matches (opportunity_id, client_id, match_score, match_reason, scored_hash, status)
     VALUES ($1,$2,0.40,'scored on the old text','hash-one','new') RETURNING id`,
    [moved, client.id]);
  await pool.query(`UPDATE opportunities SET content_hash = 'hash-three' WHERE id = $1`, [moved]);
  claude.callClaude = async () => JSON.stringify({ score: 0.72, reason: 'scored on the new text' });
  try {
    await match.matchPending({ limit: 50 });
  } finally {
    claude.callClaude = realCall;
  }
  const { rows: [rescored] } = await pool.query('SELECT * FROM opp_matches WHERE id = $1', [fresh.id]);
  ok(Number(rescored.match_score) === 0.72,
    'but one still marked new is re-scored when the page changes', String(rescored.match_score));
  ok(rescored.match_reason === 'scored on the new text', 'with the new reasoning stored');

  // -------------------------------------------------------------------------
  await cleanup();
  const { rows: [{ left }] } = await pool.query(
    'SELECT COUNT(*)::int AS left FROM opp_sources WHERE name LIKE $1', [`${TAG}%`]);
  ok(left === 0, 'and the test leaves nothing behind');

  console.log(`\n${failures === 0 ? 'PASS' : 'FAIL'} — opportunity radar (database)`);
  Module._load = load;
  await pool.end();
  process.exit(failures === 0 ? 0 : 1);
})().catch(async (e) => {
  console.error('\nFAIL — threw:', e.message);
  try { await cleanup(); await pool.end(); } catch { /* best effort */ }
  process.exit(1);
});
