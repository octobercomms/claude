// Opportunity Radar — the poll.
//
// For each active source: read robots, fetch, hash the region, and upsert one
// opportunity per candidate item. Runs daily on cron and on demand via
// POST /api/opportunities/poll.
//
// The shape is deliberately the Tender Agent's (services/tender/ingest.js),
// because that module already learned these lessons for procurement portals.
// Read it before changing this. The differences that matter:
//
//   - A source-level region hash short-circuits the whole source. If no title
//     on a listing has changed, nothing new has been published, so the run
//     stops before it enumerates items or spends a penny on extraction.
//   - Candidate items come from links, so noise is expected. It is classified
//     as noise rather than filtered by guesswork at this stage.
//   - A listing title is provisional. Card anchors concatenate everything
//     inside them (RIBA's awards page yields "Awards | Award Winners UK Awards
//     Awarding the best in creative and…"), so the extractor replaces the title
//     from the item's own content. Nothing downstream should trust the title
//     until extracted_at is set.

const crypto = require('crypto');
const pool = require('../../db');
const robots = require('./robots');
const rssParser = require('./parse/rss');
const pageParser = require('./parse/page');

const PARSERS = { rss: rssParser, page: pageParser };

function hash(text) {
  return crypto.createHash('sha256').update(String(text || '')).digest('hex');
}

// What a change means for one item: the title plus whatever body we hold. A
// reflow or a tracking parameter must not count, so the text is normalised by
// the parsers before it gets here.
function itemHash(item, detail) {
  return hash(`${(item.title || '').trim()}\n${(detail || item.summary || '').trim()}`);
}

async function saveRobots(source, verdict) {
  await pool.query(
    `UPDATE opp_sources SET
       robots_checked_at = NOW(), robots_allowed = $2, robots_crawl_delay = $3,
       content_signal = $4, updated_at = NOW()
     WHERE id = $1`,
    [source.id, verdict.allowed, verdict.crawlDelayMs ? Math.round(verdict.crawlDelayMs / 1000) : null, verdict.contentSignal]
  );
}

async function setStatus(source, status, regionHash) {
  await pool.query(
    `UPDATE opp_sources SET last_checked = NOW(), last_status = $2,
       last_hash = COALESCE($3, last_hash), updated_at = NOW()
     WHERE id = $1`,
    [source.id, String(status).slice(0, 300), regionHash || null]
  );
}

// Insert, update or skip one candidate. Returns the outcome word.
async function upsertOpportunity(source, item, detail) {
  if (!item.external_ref) return 'invalid';
  const h = itemHash(item, detail);
  const body = detail || item.summary || null;

  const { rows } = await pool.query(
    'SELECT id, content_hash FROM opportunities WHERE source_id = $1 AND external_ref = $2',
    [source.id, item.external_ref]
  );

  if (!rows.length) {
    await pool.query(
      `INSERT INTO opportunities
         (source_id, external_ref, title, issuing_body, url, raw_content, content_hash, opened_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [source.id, item.external_ref, item.title || null, source.issuing_body,
       item.url || null, body, h,
       item.published_at instanceof Date && !isNaN(item.published_at) ? item.published_at : null]
    );
    return 'inserted';
  }

  if (rows[0].content_hash === h) return 'skipped';

  // The content changed, so the extraction is stale. Clearing extracted_at and
  // type sends it back through the extractor rather than leaving a deadline
  // that the body no longer says.
  await pool.query(
    `UPDATE opportunities SET
       title = $3, url = COALESCE($4, url), raw_content = $5, content_hash = $6,
       type = NULL, extracted_at = NULL, needs_manual_check = false, updated_at = NOW()
     WHERE id = $1 AND source_id = $2`,
    [rows[0].id, source.id, item.title || null, item.url || null, body, h]
  );
  return 'updated';
}

// Poll one source.
async function pollSource(source, { log = () => {}, force = false } = {}) {
  const out = { source: source.name, items: 0, inserted: 0, updated: 0, skipped: 0, invalid: 0, details: 0, error: null, unchanged: false };

  const parser = PARSERS[source.parser_type];
  if (!parser) {
    out.error = `unknown parser_type "${source.parser_type}"`;
    await setStatus(source, `error: ${out.error}`);
    return out;
  }

  // robots first, every time, with the answer written to the row. A source we
  // may not fetch is reported as such rather than failing like a broken feed.
  let verdict;
  try {
    verdict = await robots.check(source.url, { userAgent: (source.parser_config || {}).user_agent });
    await saveRobots(source, verdict);
  } catch (e) {
    verdict = { allowed: true, crawlDelayMs: null, contentSignal: null, allowAiExtract: true, note: `robots check failed: ${e.message}` };
  }

  if (!verdict.allowed) {
    out.error = `robots disallows this path (${verdict.note})`;
    await setStatus(source, `skipped: ${out.error}`);
    log(`[opp] ${source.name}: ${out.error}`);
    return out;
  }

  const effective = { ...source, robots_crawl_delay: verdict.crawlDelayMs ? verdict.crawlDelayMs / 1000 : source.robots_crawl_delay };

  let fetched;
  try {
    fetched = await parser.fetch(effective, { log });
  } catch (e) {
    out.error = e.message;
    await setStatus(source, `error: ${e.message}`);
    log(`[opp] ${source.name}: fetch failed — ${e.message}`);
    return out;
  }

  const regionHash = hash(fetched.regionText);
  out.items = fetched.items.length;

  if (!force && source.last_hash && source.last_hash === regionHash) {
    out.unchanged = true;
    await setStatus(source, `ok: unchanged (${fetched.items.length} items on page)`, regionHash);
    return out;
  }

  // Detail pages carry the deadline; listings do not. Fetch them only for items
  // we have not seen, and cap it, so one source cannot turn a daily poll into a
  // crawl. Everything already stored keeps the body it was extracted from.
  const detailCap = (source.parser_config || {}).detail_cap != null ? (source.parser_config || {}).detail_cap : 5;
  const wantsDetail = source.parser_type === 'page' && detailCap > 0 && typeof parser.fetchDetail === 'function';

  let knownRefs = new Set();
  if (wantsDetail) {
    const { rows } = await pool.query('SELECT external_ref FROM opportunities WHERE source_id = $1', [source.id]);
    knownRefs = new Set(rows.map(r => r.external_ref));
  }

  for (const item of fetched.items) {
    let detail = null;
    if (wantsDetail && out.details < detailCap && !knownRefs.has(item.external_ref) && item.url) {
      try {
        detail = await parser.fetchDetail(item.url, effective);
        out.details++;
      } catch (e) {
        log(`[opp] ${source.name}: detail fetch failed for ${item.url} — ${e.message}`);
      }
    }
    try {
      const outcome = await upsertOpportunity(source, item, detail);
      if (out[outcome] != null) out[outcome]++;
    } catch (e) {
      out.invalid++;
      log(`[opp] ${source.name}: upsert failed (${item.external_ref}) — ${e.message}`);
    }
  }

  const status = fetched.note
    ? `warning: ${fetched.note}`
    : `ok: ${out.items} items — ${out.inserted} new, ${out.updated} changed, ${out.skipped} same${out.details ? `, ${out.details} detail pages` : ''}`;
  await setStatus(source, status, regionHash);
  return out;
}

// Poll every active source, or one by id.
async function run({ sourceId = null, force = false, log = console.log } = {}) {
  const { rows: sources } = sourceId
    ? await pool.query('SELECT * FROM opp_sources WHERE id = $1', [sourceId])
    : await pool.query('SELECT * FROM opp_sources WHERE active = true ORDER BY name');

  const results = [];
  for (const source of sources) {
    log(`[opp] polling ${source.name}…`);
    try {
      results.push(await pollSource(source, { log, force }));
    } catch (e) {
      // A source must never take the run down with it.
      results.push({ source: source.name, items: 0, inserted: 0, updated: 0, skipped: 0, invalid: 0, details: 0, error: e.message, unchanged: false });
      log(`[opp] ${source.name}: ${e.message}`);
    }
  }

  const totals = results.reduce((t, r) => ({
    items: t.items + r.items, inserted: t.inserted + r.inserted,
    updated: t.updated + r.updated, skipped: t.skipped + r.skipped,
    errors: t.errors + (r.error ? 1 : 0),
  }), { items: 0, inserted: 0, updated: 0, skipped: 0, errors: 0 });

  log(`[opp] poll done: ${totals.inserted} new / ${totals.updated} changed across ${results.length} sources, ${totals.errors} errored`);
  return { ran_at: new Date().toISOString(), sources: results, totals };
}

module.exports = { run, pollSource, upsertOpportunity, hash, itemHash };
