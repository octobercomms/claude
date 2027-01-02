/**
 * Guard — retainer burn tells the truth.
 *
 * This feature exists to answer one question: which clients are being
 * over-serviced. Every way it can lie is quiet, which is why each of these is
 * pinned rather than eyeballed:
 *
 *   a running timer counted as time, so burn jumps when somebody presses start;
 *   the newest retainer applied to an old month, so a rise makes history look
 *     comfortable;
 *   GBP, USD and EUR added together, producing a number that looks like an
 *     answer and is not;
 *   over-burn clamped at 100%, hiding the only rows worth acting on;
 *   a client with no retainer filtered out, which is the actual leak;
 *   two timers at once, double-counting an hour;
 *   a duration taken from the browser's clock.
 *
 *   node tests/time-tracking.test.js
 */

const Module = require('module');
const fs = require('fs');
const path = require('path');

let failures = 0;
const ok = (cond, label, extra = '') => {
  if (cond) console.log('  ok  ', label, extra ? `(${extra})` : '');
  else { console.log('  FAIL', label, extra); failures += 1; }
};

/* ─── A fake database that answers the two queries burn() asks ──────────── */

// Rows the tests set up, and the SQL burn() runs against them. Rather than
// re-implementing the LATERAL joins in JavaScript — which would test my
// re-implementation, not the query — this records the SQL and returns rows
// shaped the way Postgres would, with the retainer selection done here from
// the same window the query states.
let clients = [];
let retainers = [];
let timeEntries = [];
const seen = [];

function burnRows(start, end) {
  return clients.filter(c => c.active).map(c => {
    // Mirrors the query's window: effective_from <= end AND (effective_to IS
    // NULL OR effective_to >= start), newest effective_from first.
    const r = retainers
      .filter(x => x.client_id === c.id
        && x.effective_from <= end
        && (x.effective_to == null || x.effective_to >= start))
      .sort((a, b) => (a.effective_from < b.effective_from ? 1 : -1))[0];
    const minutes = timeEntries
      .filter(t => t.client_id === c.id && t.minutes != null
        && t.entry_date >= start && t.entry_date <= end)
      .reduce((n, t) => n + t.minutes, 0);
    return {
      id: c.id, name: c.name,
      hours_per_month: r ? r.hours_per_month : null,
      fee_amount: r ? r.fee_amount : null,
      currency: r ? r.currency : null,
      effective_from: r ? r.effective_from : null,
      minutes,
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

const stubs = {
  '../db': {
    query: async (sql, params = []) => {
      seen.push({ sql, params });
      if (/FROM clients c/.test(sql)) return { rows: burnRows(params[0], params[1]) };
      if (/FROM time_entries t\s+WHERE t\.user_id/.test(sql) || /minutes IS NULL\s+LIMIT 1/.test(sql)) {
        const live = timeEntries.find(t => t.user_id === params[0] && t.minutes == null);
        return { rows: live ? [{ ...live, client_name: 'Falcon' }] : [] };
      }
      if (/INSERT INTO time_entries/.test(sql)) {
        // Built by reading the statement's own column list, not by position.
        // This stub used to hardcode params[0..3]; adding `kind` as the second
        // column shifted user_id and minutes along and two assertions started
        // reading a user id as a duration. Parsing the columns means the next
        // column to be added costs nothing here.
        const row = { id: `e${timeEntries.length + 1}` };
        const m = sql.match(/INSERT INTO time_entries\s*\(([^)]*)\)\s*VALUES\s*\(([\s\S]*?)\)\s*RETURNING/i);
        const cols = m[1].split(',').map(c => c.trim());
        // Split the VALUES list on top-level commas only, so COALESCE(...) and
        // any other call stays in one piece.
        const vals = [];
        let depth = 0, cur = '';
        for (const ch of m[2]) {
          if (ch === '(') depth++;
          if (ch === ')') depth--;
          if (ch === ',' && depth === 0) { vals.push(cur); cur = ''; continue; }
          cur += ch;
        }
        vals.push(cur);
        cols.forEach((col, i) => {
          const expr = (vals[i] || '').trim();
          const ph = expr.match(/\$(\d+)/);
          if (ph) row[col] = params[Number(ph[1]) - 1];
          else if (/NOW\(\)/i.test(expr)) row[col] = 'srv';
          else if (/CURRENT_DATE/i.test(expr)) row[col] = 'today';
          else row[col] = expr.replace(/^'|'$/g, '');
        });
        if (row.minutes === undefined) row.minutes = null;
        timeEntries.push(row);
        return { rows: [row] };
      }
      return { rows: [], rowCount: 1 };
    },
  },
};
const load = Module._load;
Module._load = function (req, ...rest) {
  if (Object.prototype.hasOwnProperty.call(stubs, req)) return stubs[req];
  return load.call(this, req, ...rest);
};

const time = require('../src/services/timeTracking');

(async () => {
  const C = (id, name) => ({ id, name, active: true });

  /* ─── A running timer is not time yet ─────────────────────────────────── */
  clients = [C('c1', 'Falcon')];
  retainers = [{ client_id: 'c1', hours_per_month: 10, fee_amount: 2000, currency: 'GBP', effective_from: '2026-01-01', effective_to: null }];
  timeEntries = [
    { client_id: 'c1', user_id: 'u1', minutes: 120, entry_date: '2026-12-02' },
    // A timer running right now. If this counted, burn would move the instant
    // somebody pressed start.
    { client_id: 'c1', user_id: 'u1', minutes: null, entry_date: '2026-12-02', started_at: 'srv' },
  ];
  let b = await time.burn({ month: '2026-12' });
  ok(b.clients[0].hours_logged === 2, 'a running timer is not counted as hours', `${b.clients[0].hours_logged}h`);
  ok(b.clients[0].percent_used === 20, 'so burn reflects closed entries only', `${b.clients[0].percent_used}%`);
  const q = seen.find(s => /FROM clients c/.test(s.sql));
  ok(/t\.minutes IS NOT NULL/.test(q.sql), 'and the query says so, not just the fixture');

  /* ─── Over-burn is reported, not clamped ──────────────────────────────── */
  timeEntries = [{ client_id: 'c1', user_id: 'u1', minutes: 14 * 60, entry_date: '2026-12-02' }];
  b = await time.burn({ month: '2026-12' });
  ok(b.clients[0].percent_used === 140, 'a client at 140% reads 140, not 100', `${b.clients[0].percent_used}%`);
  ok(b.clients[0].over === true, 'and is flagged over');
  ok(b.clients[0].hours_remaining === -4, 'with remaining going negative rather than to zero', `${b.clients[0].hours_remaining}h`);

  /* ─── The retainer in force over that month, not the newest ───────────── */
  retainers = [
    { client_id: 'c1', hours_per_month: 10, fee_amount: 2000, currency: 'GBP', effective_from: '2026-01-01', effective_to: '2026-11-30' },
    { client_id: 'c1', hours_per_month: 40, fee_amount: 8000, currency: 'GBP', effective_from: '2026-12-01', effective_to: null },
  ];
  timeEntries = [{ client_id: 'c1', user_id: 'u1', minutes: 12 * 60, entry_date: '2026-11-10' }];
  const nov = await time.burn({ month: '2026-11' });
  ok(nov.clients[0].retainer.hours === 10,
    'November is measured against November\'s retainer, not December\'s rise', `${nov.clients[0].retainer.hours}h`);
  ok(nov.clients[0].percent_used === 120, 'so an overrun stays an overrun after a price rise', `${nov.clients[0].percent_used}%`);

  timeEntries = [{ client_id: 'c1', user_id: 'u1', minutes: 12 * 60, entry_date: '2026-12-10' }];
  const dec = await time.burn({ month: '2026-12' });
  ok(dec.clients[0].retainer.hours === 40, 'and December uses the new one', `${dec.clients[0].retainer.hours}h`);

  /* ─── Currencies are never summed ─────────────────────────────────────── */
  clients = [C('c1', 'Falcon'), C('c2', 'Atlanta'), C('c3', 'Berlin')];
  retainers = [
    { client_id: 'c1', hours_per_month: 10, fee_amount: 2000, currency: 'GBP', effective_from: '2026-01-01', effective_to: null },
    { client_id: 'c2', hours_per_month: 20, fee_amount: 4000, currency: 'USD', effective_from: '2026-01-01', effective_to: null },
    { client_id: 'c3', hours_per_month: 30, fee_amount: 6000, currency: 'EUR', effective_from: '2026-01-01', effective_to: null },
  ];
  timeEntries = [
    { client_id: 'c1', user_id: 'u1', minutes: 60, entry_date: '2026-12-01' },
    { client_id: 'c2', user_id: 'u1', minutes: 120, entry_date: '2026-12-01' },
    { client_id: 'c3', user_id: 'u1', minutes: 180, entry_date: '2026-12-01' },
  ];
  b = await time.burn({ month: '2026-12' });
  ok(b.totals_by_currency.length === 3, 'three currencies produce three totals', b.totals_by_currency.map(t => t.currency).join(', '));
  ok(!('total' in b) && !('grand_total' in b), 'and no grand total exists to be misread');
  const gbp = b.totals_by_currency.find(t => t.currency === 'GBP');
  ok(gbp.retainer_hours === 10 && gbp.hours_logged === 1,
    'each total holds only its own currency', `GBP ${gbp.hours_logged}/${gbp.retainer_hours}h`);
  ok(b.totals_by_currency.every(t => t.clients === 1), 'and counts only its own clients');

  /* ─── A client with no retainer is a finding ──────────────────────────── */
  clients = [C('c1', 'Falcon'), C('c9', 'Unpriced Ltd')];
  retainers = [{ client_id: 'c1', hours_per_month: 10, fee_amount: 2000, currency: 'GBP', effective_from: '2026-01-01', effective_to: null }];
  timeEntries = [
    { client_id: 'c1', user_id: 'u1', minutes: 60, entry_date: '2026-12-01' },
    { client_id: 'c9', user_id: 'u1', minutes: 300, entry_date: '2026-12-01' },
  ];
  b = await time.burn({ month: '2026-12' });
  const unpriced = b.clients.find(c => c.client_id === 'c9');
  ok(!!unpriced, 'a client with no retainer is still listed');
  ok(unpriced.retainer === null && unpriced.hours_logged === 5,
    'with its hours and no invented retainer', `${unpriced.hours_logged}h`);
  ok(unpriced.unpriced === true, 'and flagged as unpriced, because that is the leak');
  ok(b.unpriced_hours === 5, 'counted separately from any currency', `${b.unpriced_hours}h`);
  ok(b.totals_by_currency.find(t => t.currency === 'GBP').clients === 1,
    'and never folded into one');

  /* ─── Month boundaries ────────────────────────────────────────────────── */
  const feb = time._internals.monthRange('2024-02');
  ok(feb.end === '2024-02-29', 'a leap February ends on the 29th', feb.end);
  const dec31 = time._internals.monthRange('2026-12');
  ok(dec31.start === '2026-12-01' && dec31.end === '2026-12-31', 'December is 1st to 31st', `${dec31.start}..${dec31.end}`);
  let threw = null;
  try { time._internals.monthRange('2026-13'); } catch (e) { threw = e; }
  ok(threw && threw.status === 400, 'month 13 is refused rather than wrapping');

  /* ─── Two timers at once ──────────────────────────────────────────────── */
  timeEntries = [{ id: 'live', client_id: 'c1', user_id: 'u1', minutes: null, started_at: 'srv' }];
  threw = null;
  try { await time.start('u1', { client_id: 'c2' }); } catch (e) { threw = e; }
  ok(threw && threw.status === 409, 'a second timer is refused', threw && threw.message.slice(0, 44));
  ok(/count the same hour twice/.test(threw.message), 'and says why');

  // The database must not depend on the check above being reached.
  const mig = fs.readFileSync(path.join(__dirname, '..', 'migrations', '268_time_tracking.sql'), 'utf8');
  ok(/CREATE UNIQUE INDEX IF NOT EXISTS uq_time_entries_one_running[\s\S]*?WHERE minutes IS NULL/.test(mig),
    'and a unique index enforces it even if that code is bypassed');
  ok(/CREATE UNIQUE INDEX IF NOT EXISTS uq_client_retainers_current[\s\S]*?WHERE effective_to IS NULL/.test(mig),
    'one current retainer per client is enforced in the schema too');

  /* ─── Durations come from the server ──────────────────────────────────── */
  timeEntries = [{ id: 'live', client_id: 'c1', user_id: 'u1', minutes: null, started_at: 'srv' }];
  seen.length = 0;
  // The stub returns no rows for the elapsed calculation, so stop() falls back
  // to 1 minute; what is asserted here is where the number comes from.
  await time.stop('u1', {});
  const calc = seen.find(s => /EXTRACT\(EPOCH FROM \(NOW\(\) - started_at\)\)/.test(s.sql));
  ok(!!calc, 'the duration is computed from NOW() in the database');
  const started = seen.find(s => /INSERT INTO time_entries/.test(s.sql) && /NOW\(\)/.test(s.sql));
  timeEntries = [];
  await time.start('u2', { client_id: 'c1' });
  const ins = seen.find(s => /INSERT INTO time_entries/.test(s.sql));
  ok(/NOW\(\), CURRENT_DATE/.test(ins.sql),
    'and started_at is NOW() too, so a wrong browser clock cannot invent hours');
  ok(!ins.params.some(p => typeof p === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(String(p))),
    'no client-supplied timestamp is passed at all');

  /* ─── Manual entry ────────────────────────────────────────────────────── */
  timeEntries = [];
  const m1 = await time.logManual('u1', { client_id: 'c1', hours: 1.5 });
  ok(m1.minutes === 90, '1.5 hours is 90 minutes', `${m1.minutes}`);
  const m2 = await time.logManual('u1', { client_id: 'c1', minutes: 45 });
  ok(m2.minutes === 45, 'and 45 minutes is 45', `${m2.minutes}`);

  for (const [args, why] of [
    [{ client_id: 'c1' }, 'no duration'],
    [{ client_id: 'c1', hours: 0 }, 'zero'],
    [{ client_id: 'c1', hours: -2 }, 'negative'],
    [{ client_id: 'c1', hours: 30 }, 'more than a day'],
    [{ hours: 1 }, 'no client'],
  ]) {
    let e = null;
    try { await time.logManual('u1', args); } catch (err) { e = err; }
    ok(e && e.status === 400, `refused: ${why}`, e && e.message.slice(0, 38));
  }

  /* ─── Retainer validation ─────────────────────────────────────────────── */
  for (const [args, why] of [
    [{ hours_per_month: 0, currency: 'GBP' }, 'zero hours'],
    [{ hours_per_month: -5, currency: 'GBP' }, 'negative hours'],
    [{ hours_per_month: 10, currency: 'JPY' }, 'a currency October does not bill in'],
  ]) {
    let e = null;
    try { await time.setRetainer('c1', args); } catch (err) { e = err; }
    ok(e && e.status === 400, `retainer refused: ${why}`, e && e.message.slice(0, 40));
  }

  /* ─── The permission split ────────────────────────────────────────────── */
  const route = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'time.js'), 'utf8');
  for (const [pat, label] of [
    [/router\.get\('\/burn', requireAdmin/, 'burn is admin-only — it exposes every client\'s fee'],
    [/router\.get\('\/retainers\/:clientId', requireAdmin/, 'reading a retainer is admin-only'],
    [/router\.put\('\/retainers\/:clientId', requireAdmin/, 'setting one is admin-only'],
  ]) ok(pat.test(route), label);
  ok(/req\.user\.role === 'admin' \? \(req\.query\.user_id \|\| null\) : req\.user\.id/.test(route),
    'and a non-admin reading entries is pinned to their own, server-side');

  console.log(failures ? `\n${failures} failed` : '\nall checks passed');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error('threw:', e); process.exit(1); });
