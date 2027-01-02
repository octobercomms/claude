// What a client's own screens say about their open calls.
//
// Open Calls had exactly one door: the rail link. Nothing on a client's pages
// mentioned that four awards were sitting undecided against their name, so the
// module needing daily attention was the one you had to remember to visit.
//
// This lives in the service rather than inline in the route because the test
// and the route must not be able to disagree about it. An earlier version of
// this test held its own copy of the SQL, which passes for as long as nobody
// edits one of the two.
'use strict';

const pool = require('../../db');

/**
 * One row per client: what is waiting, what is in flight, and the nearest
 * deadline still worth acting on. Keyed by client id, because every caller is
 * decorating rows it already holds.
 *
 * Not a per-client endpoint called N times: the clients list renders 79 cards,
 * and 79 requests to decorate them is how a page gets slow enough that somebody
 * deletes the decoration.
 *
 * @returns {Promise<Object<string, {waiting: number, entering: number, awaiting_outcome: number, next_deadline: string|null}>>}
 */
async function byClient() {
  const { rows } = await pool.query(
    `SELECT m.client_id,
            -- Waiting on a person: seen, not yet decided, and still enterable.
            -- A passed deadline is not "waiting", it is missed, and counting it
            -- here would make the number un-clearable — which is how a read-out
            -- stops being read.
            COUNT(*) FILTER (
              WHERE COALESCE(m.status, 'new') IN ('new', 'reviewed')
                AND (o.deadline IS NULL OR o.deadline >= CURRENT_DATE)
            ) AS waiting,
            COUNT(*) FILTER (WHERE m.status = 'entering')         AS entering,
            COUNT(*) FILTER (WHERE m.status = 'awaiting_outcome') AS awaiting_outcome,
            -- The nearest deadline among the UNDECIDED ones. The nearest
            -- overall would keep pointing at something already entered, which
            -- tells a reader nothing to act on.
            MIN(o.deadline) FILTER (
              WHERE COALESCE(m.status, 'new') IN ('new', 'reviewed')
                AND o.deadline IS NOT NULL AND o.deadline >= CURRENT_DATE
            ) AS next_deadline
       FROM opp_matches m
       JOIN opportunities o ON o.id = m.opportunity_id
      WHERE o.type IS NOT NULL AND o.type <> 'noise'
      GROUP BY m.client_id`);

  const by = {};
  for (const r of rows) {
    by[r.client_id] = {
      waiting: Number(r.waiting),
      entering: Number(r.entering),
      awaiting_outcome: Number(r.awaiting_outcome),
      next_deadline: r.next_deadline,
    };
  }
  return by;
}

module.exports = { byClient };
