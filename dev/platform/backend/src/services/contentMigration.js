// What happens to the pages that already exist.
//
// Phase 0 of October's content engine, and it runs before a single new page is
// written. It will shrink the plan, which is the point: some of the thousand
// already exist in worse form, and the old posts hold the figures the new ones
// need to be worth citing.
//
// The decision needs two facts about every URL and Corbel only had one.
// content_audits already said which pages are THIN. Nothing said which are
// quietly EARNING, because Search Console was pulled for reporting and never
// stored per page. Those are different questions and only one of them should
// govern a delete.
//
// The two classic ways a migration goes wrong, both of which this is shaped to
// prevent: removing pages that were bringing traffic nobody was looking at,
// and redirecting everything to the homepage, which Google treats as a soft
// 404 and which throws away whatever the old page had.

const pool = require('../db');
const google = require('../connectors/google');
const { decrypt } = require('../utils/encryption');

// Above this a page is EARNING and nothing may be done to it without a human
// saying so. Deliberately low: a page with 20 impressions a quarter is doing
// more than a page with none, and the cost of leaving it alone is one URL.
const EARNING_IMPRESSIONS = 15;
const EARNING_CLICKS = 1;

// At or below this a page is THIN. content_audits scores 1 to 5, where 1 is
// barely content.
const THIN_AT_OR_BELOW = 2;

const ACTIONS = ['keep', 'rewrite', 'merge', 'redirect', 'gone'];

/**
 * Pull page-level Search Console data and store it.
 *
 * fetchSearchAnalytics already takes dimensions and a row limit, so this is a
 * parameter change rather than a new API path. 5,000 rows covers a site of this
 * size; a bigger one would need paging, and the row count is returned so a
 * truncated pull is visible rather than being read as "that is the whole site".
 */
async function snapshotPages(clientId, { days = 90, rowLimit = 5000 } = {}) {
  const { rows: conn } = await pool.query(
    `SELECT credentials, config FROM connectors
      WHERE client_id = $1 AND connector_type = 'google_search_console' AND status = 'active'
      LIMIT 1`,
    [clientId]
  );
  if (!conn.length) {
    const e = new Error('No active Search Console connection for this client. '
      + 'Connect it under the client’s Connectors before planning a migration — without it '
      + 'there is no way to tell which pages are earning, and a delete would be a guess.');
    e.status = 400;
    throw e;
  }

  const credentials = decrypt(conn[0].credentials);
  const config = conn[0].config || {};
  const end = new Date();
  const start = new Date(end.getTime() - days * 864e5);
  const iso = d => d.toISOString().slice(0, 10);

  const res = await google.fetchSearchAnalytics(credentials, {
    siteUrl: config.site_url || config.siteUrl,
    startDate: iso(start),
    endDate: iso(end),
    dimensions: ['page'],
    rowLimit,
    authMode: config.auth_mode,
  });

  const rows = res?.rows || res || [];
  let stored = 0;
  for (const r of rows) {
    const url = Array.isArray(r.keys) ? r.keys[0] : r.page;
    if (!url) continue;
    await pool.query(
      `INSERT INTO gsc_page_stats (client_id, page_url, clicks, impressions, ctr, position, start_date, end_date)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (client_id, page_url, start_date, end_date) DO UPDATE
         SET clicks = $3, impressions = $4, ctr = $5, position = $6, fetched_at = NOW()`,
      [clientId, url, r.clicks || 0, r.impressions || 0, r.ctr || null, r.position || null,
       iso(start), iso(end)]
    );
    stored += 1;
  }
  return {
    stored,
    window_days: days,
    // Truncation says the site is bigger than the pull, which changes what the
    // plan below is allowed to claim about pages it never saw.
    truncated: rows.length >= rowLimit,
  };
}

/**
 * Decide what happens to each existing URL.
 *
 * Returns the plan without writing it. The plan is a recommendation somebody
 * reads, and a migration that applied itself the moment it was computed would
 * be the most expensive possible way to be wrong.
 */
async function plan(clientId) {
  const { rows: stats } = await pool.query(
    `SELECT DISTINCT ON (page_url) page_url, clicks, impressions, position
       FROM gsc_page_stats WHERE client_id = $1
      ORDER BY page_url, end_date DESC`,
    [clientId]
  );
  if (!stats.length) {
    const e = new Error('No Search Console page data stored yet. Run the snapshot first.');
    e.status = 400;
    throw e;
  }

  const { rows: audits } = await pool.query(
    `SELECT DISTINCT ON (url) url, thin_content_score, priority
       FROM content_audits WHERE client_id = $1
      ORDER BY url, created_at DESC`,
    [clientId]
  );
  const auditBy = new Map(audits.map(a => [normalise(a.url), a]));

  const decisions = [];
  for (const s of stats) {
    const audit = auditBy.get(normalise(s.page_url));
    const earning = (s.clicks || 0) >= EARNING_CLICKS || (s.impressions || 0) >= EARNING_IMPRESSIONS;
    const thin = audit && audit.thin_content_score != null && audit.thin_content_score <= THIN_AT_OR_BELOW;

    let action;
    let reason;
    if (earning && !thin) {
      action = 'keep';
      reason = `Earning (${s.clicks} clicks, ${s.impressions} impressions) and not thin. Leave it alone.`;
    } else if (earning && thin) {
      // The valuable case. Keeping the URL inherits its age and links instead
      // of starting a new one from zero, so this is a rewrite in place rather
      // than a new page and a redirect.
      action = 'rewrite';
      reason = `Earning (${s.clicks} clicks, ${s.impressions} impressions) but thin `
        + `(score ${audit.thin_content_score}/5). Rewrite at this URL — keeping it inherits its age and links.`;
    } else if (!earning && audit) {
      action = 'redirect';
      reason = 'No measurable traffic in the window. Redirect to the nearest new page '
        + 'rather than the homepage, which Google treats as a soft 404.';
    } else {
      // No audit means nobody has looked at it. Not a delete candidate yet.
      action = 'keep';
      reason = 'No traffic, and not audited. Audit it before deciding — a delete on this little '
        + 'information is a guess.';
    }

    decisions.push({
      from_url: s.page_url,
      action,
      reason,
      clicks: s.clicks || 0,
      impressions: s.impressions || 0,
      thin_score: audit?.thin_content_score ?? null,
      audited: !!audit,
    });
  }

  // Earners first: those are the ones where a wrong call costs something.
  decisions.sort((a, b) => (b.clicks - a.clicks) || (b.impressions - a.impressions));

  return {
    decisions,
    summary: ACTIONS.reduce((acc, a) => {
      acc[a] = decisions.filter(d => d.action === a).length;
      return acc;
    }, {}),
    unaudited: decisions.filter(d => !d.audited).length,
    thresholds: { EARNING_CLICKS, EARNING_IMPRESSIONS, THIN_AT_OR_BELOW },
  };
}

// Trailing slashes and protocols differ between what GSC reports and what an
// audit was run against. Without this the join silently misses and every page
// looks unaudited.
function normalise(url) {
  return String(url || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '')
    .toLowerCase();
}

/** Save a plan, so decisions survive and can be edited before anything moves. */
async function saveDecisions(clientId, decisions) {
  let saved = 0;
  for (const d of decisions) {
    if (!ACTIONS.includes(d.action)) continue;
    await pool.query(
      `INSERT INTO content_redirects (client_id, from_url, to_url, action, reason, clicks, impressions, thin_score)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (client_id, from_url) DO UPDATE
         SET to_url = $3, action = $4, reason = $5, clicks = $6, impressions = $7, thin_score = $8`,
      [clientId, d.from_url, d.to_url || null, d.action, d.reason || null,
       d.clicks || 0, d.impressions || 0, d.thin_score ?? null]
    );
    saved += 1;
  }
  return { saved };
}

/**
 * The redirect list, for whoever puts it into the site.
 *
 * Only rows that actually move. A `keep` in a redirect file is a redirect from
 * a page to itself, which is a loop.
 */
async function redirectList(clientId) {
  const { rows } = await pool.query(
    `SELECT from_url, to_url, action FROM content_redirects
      WHERE client_id = $1 AND action IN ('redirect', 'merge') AND to_url IS NOT NULL
      ORDER BY from_url`,
    [clientId]
  );
  const { rows: gone } = await pool.query(
    `SELECT from_url FROM content_redirects WHERE client_id = $1 AND action = 'gone' ORDER BY from_url`,
    [clientId]
  );
  return {
    redirects: rows.map(r => ({ from: r.from_url, to: r.to_url, status: 301 })),
    // 410 rather than 404: it tells a crawler the page is deliberately gone and
    // stops it being retried for months.
    gone: gone.map(r => ({ from: r.from_url, status: 410 })),
  };
}

module.exports = {
  snapshotPages, plan, saveDecisions, redirectList,
  _internals: { normalise, EARNING_CLICKS, EARNING_IMPRESSIONS, THIN_AT_OR_BELOW, ACTIONS },
};
