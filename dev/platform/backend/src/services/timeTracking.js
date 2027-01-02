// Time tracking, for retainer burn.
//
// The number this exists to produce is "how much of this client's retainer has
// this month used", because that is the one that says who is being
// over-serviced. Everything here is shaped by four rules that are easy to get
// wrong quietly:
//
//   A RUNNING TIMER IS NOT TIME YET. Burn counts closed entries only. If a
//   running timer contributed, the figure would jump the moment somebody
//   pressed start and fall back when they corrected the duration.
//
//   THE RETAINER THAT APPLIES IS THE ONE EFFECTIVE OVER THAT MONTH. Not the
//   newest. A January increase must not retrospectively make November look
//   comfortable.
//
//   CURRENCIES ARE NEVER SUMMED. October bills in GBP, USD and EUR. A total
//   that adds them is worse than no total, because it looks like an answer.
//   Totals are per currency and the service refuses to produce one across.
//
//   A CLIENT WITH NO RETAINER IS A FINDING, NOT A BLANK ROW. Hours logged
//   against a client nobody set a retainer for is exactly the leak this is
//   meant to surface, so those rows come back flagged rather than filtered out.

const pool = require('../db');

// A timer nobody stopped. The column caps a single entry at 24h, so a timer
// left running over a weekend would fail the insert; it is capped and flagged
// instead, because losing the entry is worse and silently recording 24h for
// 71 hours is worse still.
const MAX_ENTRY_MINUTES = 1440;

// Above this, a stopped timer is almost certainly one somebody forgot rather
// than a genuine session, so the UI is told to ask.
const SUSPICIOUS_MINUTES = 12 * 60;

/* ─── Retainers ─────────────────────────────────────────────────────────── */

/**
 * Set a client's retainer from a date, keeping what it was before.
 *
 * Closes the current row rather than updating it: burn for a past month has to
 * keep being measured against the retainer that was actually in force, and an
 * UPDATE would erase that. The partial unique index on (client_id) WHERE
 * effective_to IS NULL is what stops two current rows existing.
 */
async function setRetainer(clientId, { hours_per_month, fee_amount, currency, effective_from, note } = {}) {
  const hours = Number(hours_per_month);
  if (!Number.isFinite(hours) || hours <= 0) {
    const e = new Error('A retainer needs a positive number of hours a month.');
    e.status = 400;
    throw e;
  }
  const cur = String(currency || 'GBP').toUpperCase();
  if (!['GBP', 'USD', 'EUR'].includes(cur)) {
    const e = new Error(`Currency must be GBP, USD or EUR — "${currency}" is not one Corbel bills in.`);
    e.status = 400;
    throw e;
  }
  const from = effective_from || new Date().toISOString().slice(0, 10);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Close the outgoing row the day before the new one starts, so the two
    // never both cover a day.
    await client.query(
      `UPDATE client_retainers
          SET effective_to = ($2::date - INTERVAL '1 day')::date
        WHERE client_id = $1 AND effective_to IS NULL`,
      [clientId, from]
    );
    const { rows } = await client.query(
      `INSERT INTO client_retainers (client_id, hours_per_month, fee_amount, currency, effective_from, note)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [clientId, hours, fee_amount == null || fee_amount === '' ? null : Number(fee_amount), cur, from, note || null]
    );
    await client.query('COMMIT');
    return rows[0];
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Every retainer row for a client, newest first, so a change is auditable. */
async function retainerHistory(clientId) {
  const { rows } = await pool.query(
    `SELECT * FROM client_retainers WHERE client_id = $1 ORDER BY effective_from DESC`,
    [clientId]
  );
  return rows;
}

/* ─── Entries ───────────────────────────────────────────────────────────── */

/** The timer this person has running, if any. */
const KINDS = { client: null, internal: 'Internal', new_business: 'New business' };

/**
 * Settle kind against client_id, which the database also enforces as a check
 * constraint. Doing it here too means the person gets a sentence rather than a
 * constraint violation.
 */
function resolveKind(kind, clientId) {
  const k = String(kind || (clientId ? 'client' : '')).trim();
  if (!Object.prototype.hasOwnProperty.call(KINDS, k)) {
    const e = new Error('Log this against a client, or as internal or new business.');
    e.status = 400;
    throw e;
  }
  if (k === 'client' && !clientId) {
    const e = new Error('Pick a client, or log it as internal or new business.');
    e.status = 400;
    throw e;
  }
  if (k !== 'client' && clientId) {
    const e = new Error(`${KINDS[k]} time is not logged against a client.`);
    e.status = 400;
    throw e;
  }
  return k;
}

// What to call an entry on screen: the client, or what kind of hour it was.
function entryLabel(row) {
  if (!row) return '';
  return row.client_name || KINDS[row.kind] || 'Untracked';
}

async function running(userId) {
  const { rows } = await pool.query(
    `SELECT t.*, c.name AS client_name
       FROM time_entries t LEFT JOIN clients c ON c.id = t.client_id
      WHERE t.user_id = $1 AND t.minutes IS NULL
      LIMIT 1`,
    [userId]
  );
  return rows[0] || null;
}

/**
 * Start a timer.
 *
 * started_at is NOW() in the database, not a time the browser sent: a client
 * clock that is wrong, or tampered with, must not be able to invent hours.
 */
async function start(userId, { client_id, kind, note } = {}) {
  const entryKind = resolveKind(kind, client_id);
  const already = await running(userId);
  if (already) {
    const e = new Error(
      `A timer is already running on ${entryLabel(already)}. Stop that one first — `
      + 'two at once would count the same hour twice.'
    );
    e.status = 409;
    throw e;
  }
  const { rows } = await pool.query(
    `INSERT INTO time_entries (client_id, kind, user_id, started_at, entry_date, note, source)
     VALUES ($1, $2, $3, NOW(), CURRENT_DATE, $4, 'timer') RETURNING *`,
    [client_id || null, entryKind, userId, note || null]
  );
  return rows[0];
}

/**
 * Stop the running timer, taking the duration from the server clock.
 *
 * Returns `capped` and the real elapsed minutes when a timer was left running,
 * so the screen can ask for the true figure rather than quietly filing a day's
 * work as 24 hours.
 */
async function stop(userId, { note } = {}) {
  const live = await running(userId);
  if (!live) {
    const e = new Error('No timer is running.');
    e.status = 404;
    throw e;
  }
  const { rows: calc } = await pool.query(
    `SELECT GREATEST(1, ROUND(EXTRACT(EPOCH FROM (NOW() - started_at)) / 60))::int AS elapsed
       FROM time_entries WHERE id = $1`,
    [live.id]
  );
  const elapsed = calc[0]?.elapsed || 1;
  const minutes = Math.min(elapsed, MAX_ENTRY_MINUTES);

  const { rows } = await pool.query(
    `UPDATE time_entries
        SET ended_at = NOW(), minutes = $2, note = COALESCE($3, note)
      WHERE id = $1 RETURNING *`,
    [live.id, minutes, note || null]
  );
  return {
    entry: rows[0],
    elapsed_minutes: elapsed,
    capped: elapsed > MAX_ENTRY_MINUTES,
    needs_review: elapsed > SUSPICIOUS_MINUTES,
  };
}

/**
 * Log time that has already happened.
 *
 * Takes minutes or hours, because "1.5" and "90" are both how people say it.
 */
async function logManual(userId, { client_id, kind, minutes, hours, entry_date, note } = {}) {
  const entryKind = resolveKind(kind, client_id);
  let mins = null;
  if (minutes != null && minutes !== '') mins = Math.round(Number(minutes));
  else if (hours != null && hours !== '') mins = Math.round(Number(hours) * 60);

  if (!Number.isFinite(mins) || mins <= 0) {
    const e = new Error('How long did it take? Give minutes or hours above zero.');
    e.status = 400;
    throw e;
  }
  if (mins > MAX_ENTRY_MINUTES) {
    const e = new Error(
      `${(mins / 60).toFixed(1)} hours is more than a day in one entry. Split it across the days it happened.`
    );
    e.status = 400;
    throw e;
  }

  const { rows } = await pool.query(
    `INSERT INTO time_entries (client_id, kind, user_id, minutes, entry_date, note, source)
     VALUES ($1, $2, $3, $4, COALESCE($5::date, CURRENT_DATE), $6, 'manual') RETURNING *`,
    [client_id || null, entryKind, userId, mins, entry_date || null, note || null]
  );
  return rows[0];
}

// Correct an entry. Only the duration, day, note and client are editable.
//
// `actor` is required and is the caller, because reading and writing were
// scoped differently in this file until 1 Jan 2027: GET /entries forces the
// user id server-side for anyone but an admin, and has a comment saying so,
// while this and deleteEntry took a bare id. Any authenticated person who
// knew an entry's id could rewrite or delete someone else's logged hours,
// invoiced ones included. Row-level security kept that inside one tenant; it
// does not scope by user, and was never meant to.
//
// Not a parameter with a default, because a default is how the check goes
// missing again at the next call site. A non-admin is scoped to their own rows
// in the WHERE clause rather than checked beforehand, so a miss returns the
// same 404 as a genuinely absent id and nobody learns whether the entry exists.
async function updateEntry(id, { minutes, hours, entry_date, note, client_id, kind } = {}, actor) {
  if (!actor || !actor.id) {
    throw new Error('updateEntry needs the caller, to scope the write to their own entries');
  }
  let mins;
  if (minutes != null && minutes !== '') mins = Math.round(Number(minutes));
  else if (hours != null && hours !== '') mins = Math.round(Number(hours) * 60);

  if (mins !== undefined && (!Number.isFinite(mins) || mins <= 0 || mins > MAX_ENTRY_MINUTES)) {
    const e = new Error(`A corrected duration has to be between 1 minute and ${MAX_ENTRY_MINUTES / 60} hours.`);
    e.status = 400;
    throw e;
  }
  // An admin corrects anyone's, which is what the burn report needs; everyone
  // else corrects their own only.
  // $6 is the kind, so the ownership guard is $7. Getting this wrong compares
  // user_id against a kind string and silently lets anyone edit anyone's hours.
  const mine = actor.role === 'admin' ? '' : 'AND user_id = $7';
  const nextKind = kind == null ? null : resolveKind(kind, kind === 'client' ? (client_id || 'pending') : null);
  const args = [id, mins === undefined ? null : mins, entry_date || null, note ?? null, client_id || null, nextKind];
  if (mine) args.push(actor.id);
  const { rows } = await pool.query(
    `UPDATE time_entries
        SET minutes    = COALESCE($2, minutes),
            entry_date = COALESCE($3::date, entry_date),
            note       = COALESCE($4, note),
            -- kind and client_id move as a pair or not at all: the check
            -- constraint rejects a 'client' row with no client and an
            -- 'internal' row with one, so COALESCEing them separately would
            -- fail on exactly the correction people most want to make.
            client_id  = CASE WHEN $6::varchar IS NULL THEN COALESCE($5, client_id)
                              WHEN $6 = 'client'       THEN COALESCE($5, client_id)
                              ELSE NULL END,
            kind       = COALESCE($6, kind)
      WHERE id = $1 ${mine} RETURNING *`,
    args
  );
  if (!rows.length) {
    const e = new Error('Entry not found');
    e.status = 404;
    throw e;
  }
  return rows[0];
}

// Same scoping as updateEntry, and for the same reason.
async function deleteEntry(id, actor) {
  if (!actor || !actor.id) {
    throw new Error('deleteEntry needs the caller, to scope the delete to their own entries');
  }
  const mine = actor.role === 'admin' ? '' : 'AND user_id = $2';
  const args = mine ? [id, actor.id] : [id];
  const { rowCount } = await pool.query(`DELETE FROM time_entries WHERE id = $1 ${mine}`, args);
  if (!rowCount) {
    const e = new Error('Entry not found');
    e.status = 404;
    throw e;
  }
  return { deleted: true };
}

// What the quick timer panel needs, in one request: every client it could
// start on, which of them this person worked on most recently, and how much
// they have logged today.
//
// Scoped to the caller unconditionally. Deliberately NOT built from entries(),
// which returns EVERYONE's rows for an admin unless user_id is passed: "my
// recent clients" has no reading under which it means the agency's. The one
// place that distinction could go wrong is here, so it is not a parameter.
//
// today_minutes counts logged time only. A running timer has minutes NULL and
// contributes nothing until it stops, which is right: the panel shows the
// running figure separately, and adding an in-progress estimate to a ledger
// total would make the two disagree.
//
// SUM already ignores NULLs, so `minutes IS NOT NULL` is not what delivers
// that and removing it changes no result. Measured, not assumed: taking the
// clause out left all seven assertions passing. It stays because it states the
// intent at the point of the query, and the test pins the behaviour rather
// than the clause.
async function recentForPanel(userId) {
  const { rows: clients } = await pool.query(
    `SELECT id, name FROM clients WHERE active = TRUE ORDER BY name`);

  const { rows: recent } = await pool.query(
    `SELECT client_id, MAX(entry_date) AS last_at
       FROM time_entries
      WHERE user_id = $1 AND client_id IS NOT NULL
      GROUP BY client_id
      ORDER BY MAX(entry_date) DESC
      LIMIT 8`, [userId]);

  const { rows: today } = await pool.query(
    `SELECT COALESCE(SUM(minutes), 0)::int AS minutes
       FROM time_entries
      WHERE user_id = $1 AND entry_date = CURRENT_DATE AND minutes IS NOT NULL`, [userId]);

  return {
    clients,
    recent,
    today_minutes: today[0].minutes,
    // The non-client things an hour can be against, sent rather than
    // hardcoded in the panel so the vocabulary lives in one place. The recent
    // list above is clients only on purpose: "what was I last working on" is a
    // question about clients, and internal time is always one tap away below.
    kinds: Object.entries(KINDS).filter(([, label]) => label).map(([key, label]) => ({ key, label })),
  };
}

/** Entries for a month, newest day first, for the log screen. */
async function entries({ month, client_id, user_id, limit = 500 } = {}) {
  const { start: from, end: to } = monthRange(month);
  const { rows } = await pool.query(
    `SELECT t.*, c.name AS client_name, u.username
       FROM time_entries t
       LEFT JOIN clients c ON c.id = t.client_id
       LEFT JOIN users u ON u.id = t.user_id
      WHERE t.entry_date >= $1 AND t.entry_date <= $2
        AND ($3::uuid IS NULL OR t.client_id = $3)
        AND ($4::uuid IS NULL OR t.user_id = $4)
      ORDER BY t.entry_date DESC, t.created_at DESC
      LIMIT $5`,
    [from, to, client_id || null, user_id || null, limit]
  );
  return rows;
}

/* ─── Burn ──────────────────────────────────────────────────────────────── */

/**
 * First and last day of a 'YYYY-MM' month, defaulting to this one.
 *
 * @param {string} [month]
 */
function monthRange(month) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
  const now = new Date();
  const year = m ? Number(m[1]) : now.getUTCFullYear();
  const mon = m ? Number(m[2]) : now.getUTCMonth() + 1;
  if (!(mon >= 1 && mon <= 12)) {
    const e = new Error(`"${month}" is not a month. Use YYYY-MM.`);
    e.status = 400;
    throw e;
  }
  const start = `${year}-${String(mon).padStart(2, '0')}-01`;
  // Day 0 of the next month is the last day of this one, leap years included.
  const end = new Date(Date.UTC(year, mon, 0)).toISOString().slice(0, 10);
  return { start, end, label: `${year}-${String(mon).padStart(2, '0')}` };
}

/**
 * Retainer burn for every active client, for one month.
 *
 * Per client: the retainer in force over that month, the hours logged against
 * it, what is left, and how far through it is. Clients with no retainer come
 * back with `retainer: null` and their logged hours, because unbilled work on a
 * client nobody priced is the thing worth seeing.
 *
 * Totals are grouped by currency and there is no grand total. See the header.
 */
async function burn({ month } = {}) {
  const { start, end, label } = monthRange(month);

  const { rows } = await pool.query(
    `SELECT c.id, c.name,
            r.hours_per_month, r.fee_amount, r.currency, r.effective_from,
            COALESCE(logged.minutes, 0) AS minutes
       FROM clients c
       -- The retainer whose window overlaps this month, not the newest row.
       LEFT JOIN LATERAL (
         SELECT hours_per_month, fee_amount, currency, effective_from
           FROM client_retainers cr
          WHERE cr.client_id = c.id
            AND cr.effective_from <= $2::date
            AND (cr.effective_to IS NULL OR cr.effective_to >= $1::date)
          ORDER BY cr.effective_from DESC
          LIMIT 1
       ) r ON TRUE
       -- Closed entries only: minutes IS NULL is a timer still running.
       LEFT JOIN LATERAL (
         SELECT SUM(minutes)::int AS minutes
           FROM time_entries t
          WHERE t.client_id = c.id
            AND t.minutes IS NOT NULL
            AND t.entry_date >= $1::date AND t.entry_date <= $2::date
       ) logged ON TRUE
      WHERE c.active = true
      ORDER BY c.name`,
    [start, end]
  );

  const clients = rows.map(r => {
    const hoursLogged = round2((r.minutes || 0) / 60);
    const retainerHours = r.hours_per_month == null ? null : Number(r.hours_per_month);
    return {
      client_id: r.id,
      client_name: r.name,
      hours_logged: hoursLogged,
      retainer: retainerHours == null ? null : {
        hours: retainerHours,
        fee: r.fee_amount == null ? null : Number(r.fee_amount),
        currency: r.currency,
        since: r.effective_from,
      },
      hours_remaining: retainerHours == null ? null : round2(retainerHours - hoursLogged),
      // Not clamped at 100. A client at 140% is the whole point; capping it
      // would hide the only rows worth acting on.
      percent_used: retainerHours == null ? null : Math.round((hoursLogged / retainerHours) * 100),
      over: retainerHours == null ? false : hoursLogged > retainerHours,
      unpriced: retainerHours == null && hoursLogged > 0,
    };
  });

  // Per currency, never across. Clients without a retainer are counted only in
  // `unpriced_hours`, because they belong to no currency.
  const byCurrency = {};
  let unpricedHours = 0;
  for (const c of clients) {
    if (!c.retainer) { unpricedHours = round2(unpricedHours + c.hours_logged); continue; }
    const k = c.retainer.currency;
    byCurrency[k] = byCurrency[k] || { currency: k, retainer_hours: 0, hours_logged: 0, clients: 0, over: 0 };
    byCurrency[k].retainer_hours = round2(byCurrency[k].retainer_hours + c.retainer.hours);
    byCurrency[k].hours_logged = round2(byCurrency[k].hours_logged + c.hours_logged);
    byCurrency[k].clients += 1;
    if (c.over) byCurrency[k].over += 1;
  }
  for (const t of Object.values(byCurrency)) {
    t.percent_used = t.retainer_hours ? Math.round((t.hours_logged / t.retainer_hours) * 100) : null;
  }

  return {
    month: label,
    clients,
    totals_by_currency: Object.values(byCurrency).sort((a, b) => a.currency.localeCompare(b.currency)),
    unpriced_hours: unpricedHours,
  };
}

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}

module.exports = {
  KINDS, entryLabel, resolveKind,
  setRetainer, retainerHistory,
  start, stop, running, logManual, updateEntry, deleteEntry, entries,
  burn,
  recentForPanel,
  _internals: { monthRange, round2, MAX_ENTRY_MINUTES, SUSPICIOUS_MINUTES },
};
