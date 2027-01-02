// Opportunity Radar — API.
//
// Org-level, so agency staff only: this is about which clients should enter
// what, which is agency judgement and not something a client-role login should
// read about other clients. Same posture as the Tender Agent's routes.
//
// POST /poll exists so an external scheduler can drive the job if Daniel
// prefers that to Corbel's own cron. The logic stays in one place either way, so
// nothing is lost by choosing one and nothing is duplicated.

const express = require('express');
const pool = require('../db');
const { authenticate, agencyOnly } = require('../middleware/auth');
const radar = require('../services/opencalls');
const ingest = require('../services/opencalls/ingest');
const classify = require('../services/opencalls/classify');
const match = require('../services/opencalls/match');
const alerts = require('../services/opencalls/alerts');
const digest = require('../services/opencalls/digest');
const summary = require('../services/opencalls/summary');

const router = express.Router();
router.use(authenticate);
router.use(agencyOnly);

const STATUSES = ['new', 'reviewed', 'entering', 'entered', 'declined', 'missed', 'awaiting_outcome', 'closed_before_seen', 'not_pursued'];
// What a person may set on an opportunity as a whole. Deliberately short: a
// commitment is per client, because that is what the chase hangs off and what
// names who is doing the work. Marking a whole opportunity "entering" would
// switch on nothing and record nobody, which is this module's own failure mode
// reproduced inside its UI.
const OPPORTUNITY_STATUSES = ['new', 'reviewed', 'declined'];
const OUTCOMES = ['won', 'shortlisted', 'lost'];

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------

router.get('/sources', async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, name, issuing_body, url, parser_type, parser_config, check_frequency,
              active, inactive_reason, last_checked, last_status,
              robots_allowed, robots_crawl_delay, content_signal, allow_ai_extract,
              (SELECT COUNT(*)::int FROM opportunities o WHERE o.source_id = opp_sources.id) AS stored
         FROM opp_sources ORDER BY active DESC, name`
    );
    res.json({ sources: rows });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// A source is a URL plus a parsing rule plus a frequency, so adding a body is
// config and not a deploy.
router.post('/sources', async (req, res) => {
  const { name, issuing_body, url, parser_type = 'rss', parser_config = {}, check_frequency = 'daily' } = req.body || {};
  if (!name || !url || !issuing_body) return res.status(400).json({ error: 'name, issuing_body and url are required' });
  if (!['rss', 'page'].includes(parser_type)) return res.status(400).json({ error: "parser_type must be 'rss' or 'page'" });
  try {
    const { rows } = await pool.query(
      `INSERT INTO opp_sources (name, issuing_body, url, parser_type, parser_config, check_frequency)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6) RETURNING *`,
      [name, issuing_body, url, parser_type, JSON.stringify(parser_config), check_frequency]
    );
    res.status(201).json({ source: rows[0] });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.patch('/sources/:id', async (req, res) => {
  const allowed = ['name', 'issuing_body', 'url', 'parser_type', 'parser_config', 'check_frequency', 'active', 'inactive_reason', 'allow_ai_extract'];

  // Switching a source off without saying why creates exactly the silence this
  // module exists to remove. digest.sourceTrouble() reports an inactive source
  // only when inactive_reason is set, so a null reason means the body goes
  // quiet and the Monday digest cannot mention it until last_checked ages past
  // 48 hours. Enforced here and not only in the UI, because the reason is what
  // makes the gap visible and any caller can create one.
  const body = req.body || {};
  if (body.active === false && !String(body.inactive_reason || '').trim()) {
    return res.status(400).json({
      error: 'switching a source off needs an inactive_reason, so the weekly digest can report the gap',
    });
  }
  const sets = [];
  const vals = [req.params.id];
  for (const key of allowed) {
    if (!(key in (req.body || {}))) continue;
    vals.push(key === 'parser_config' ? JSON.stringify(req.body[key]) : req.body[key]);
    sets.push(`${key} = $${vals.length}${key === 'parser_config' ? '::jsonb' : ''}`);
  }
  if (!sets.length) return res.status(400).json({ error: 'nothing to update' });
  try {
    const { rows } = await pool.query(
      `UPDATE opp_sources SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1 RETURNING *`, vals
    );
    if (!rows.length) return res.status(404).json({ error: 'source not found' });
    res.json({ source: rows[0] });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ---------------------------------------------------------------------------
// Opportunities and matches
// ---------------------------------------------------------------------------

// The working list. Filters by client, status and deadline window, which is
// what the screen needs and nothing more.
router.get('/', async (req, res) => {
  const { client_id, status, type, within_days, include_noise, min_score } = req.query || {};
  const vals = [];
  const where = ['1=1'];
  const cap = Math.min(Math.max(parseInt(req.query.limit, 10) || 400, 1), 2000);

  if (!include_noise) where.push("(o.type IS NULL OR o.type <> 'noise')");
  if (client_id) { vals.push(client_id); where.push(`m.client_id = $${vals.length}`); }
  if (status) { vals.push(status); where.push(`COALESCE(m.status, o.status) = $${vals.length}`); }
  if (type) { vals.push(type); where.push(`o.type = $${vals.length}`); }
  if (within_days) { vals.push(String(parseInt(within_days, 10) || 30)); where.push(`o.deadline IS NOT NULL AND o.deadline <= CURRENT_DATE + ($${vals.length} || ' days')::interval`); }
  if (min_score) { vals.push(Number(min_score)); where.push(`m.match_score >= $${vals.length}`); }

  try {
    const { rows } = await pool.query(
      `SELECT o.id, o.title, o.type, o.issuing_body, o.url, o.deadline, o.opened_at,
              o.entry_fee, o.currency, o.eligibility_text, o.status AS opportunity_status,
              o.needs_manual_check, o.first_seen, o.extracted_at,
              s.name AS source_name,
              m.id AS match_id, m.client_id, m.match_score, m.match_reason, m.status AS match_status,
              m.outcome, c.name AS client_name
         FROM opportunities o
         JOIN opp_sources s ON s.id = o.source_id
         LEFT JOIN opp_matches m ON m.opportunity_id = o.id
         LEFT JOIN clients c ON c.id = m.client_id
        WHERE ${where.join(' AND ')}
        ORDER BY o.deadline ASC NULLS FIRST, m.match_score DESC NULLS LAST, o.first_seen DESC
        LIMIT $${vals.length + 1}`,
      [...vals, cap + 1]
    );
    // An item with no readable deadline sorts first, not last. Those are the
    // ones most likely to be lost, which is the whole reason the flag exists,
    // and burying them at the bottom of a truncated list is how they get lost
    // again. The caller is also told when the list was cut, because a silently
    // truncated list reads as "that is everything".
    const hasMore = rows.length > cap;
    res.json({ opportunities: hasMore ? rows.slice(0, cap) : rows, has_more: hasMore, limit: cap });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// One opportunity with the source text and every client's reasoning beside it.
router.get('/:id', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT o.*, s.name AS source_name, s.url AS source_url, s.content_signal
         FROM opportunities o JOIN opp_sources s ON s.id = o.source_id WHERE o.id = $1`,
      [req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'opportunity not found' });
    const { rows: matches } = await pool.query(
      `SELECT m.*, c.name AS client_name, p.owner_name, p.owner_email
         FROM opp_matches m
         JOIN clients c ON c.id = m.client_id
         LEFT JOIN opp_client_profiles p ON p.client_id = m.client_id
        WHERE m.opportunity_id = $1
        ORDER BY m.match_score DESC NULLS LAST`,
      [req.params.id]
    );
    const { rows: sent } = await pool.query(
      `SELECT a.reminder_stage, a.recipient, a.sent_at
         FROM opp_alerts a JOIN opp_matches m ON m.id = a.match_id
        WHERE m.opportunity_id = $1 ORDER BY a.sent_at DESC`,
      [req.params.id]
    );
    res.json({ opportunity: rows[0], matches, alerts: sent });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// The status that drives the chase.
router.patch('/matches/:id', async (req, res) => {
  const { status, outcome } = req.body || {};
  if (status && !STATUSES.includes(status)) return res.status(400).json({ error: `status must be one of ${STATUSES.join(', ')}` });
  if (outcome && !OUTCOMES.includes(outcome)) return res.status(400).json({ error: `outcome must be one of ${OUTCOMES.join(', ')}` });
  if (!status && !outcome) return res.status(400).json({ error: 'status or outcome is required' });
  try {
    const { rows } = await pool.query(
      `UPDATE opp_matches SET
         status = COALESCE($2, status),
         outcome = COALESCE($3, outcome),
         decided_at = CASE WHEN $2 IS NOT NULL AND $2 <> 'new' THEN NOW() ELSE decided_at END,
         updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [req.params.id, status || null, outcome || null]
    );
    if (!rows.length) return res.status(404).json({ error: 'match not found' });
    res.json({ match: rows[0] });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// A deadline somebody read off the page themselves.
//
// The extractor returns null rather than guessing, which is right, and it flags
// the item. But runChase requires a deadline, so without this endpoint the
// items Corbel was least sure about are the ones it mechanically guarantees to
// miss: flagged, unchaseable and silent. Setting a date by hand clears the
// flag, because a person has now read the page.
router.patch('/:id/deadline', async (req, res) => {
  const { deadline } = req.body || {};
  const shape = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
  if (deadline !== null && !shape.test(String(deadline || ''))) {
    return res.status(400).json({ error: 'deadline must be YYYY-MM-DD, or null to clear it' });
  }
  try {
    const { rows } = await pool.query(
      `UPDATE opportunities SET deadline = $2::date,
         needs_manual_check = CASE WHEN $2::date IS NULL THEN true ELSE false END,
         updated_at = NOW()
       WHERE id = $1
       RETURNING id, deadline, needs_manual_check, status`,
      [req.params.id, deadline]
    );
    if (!rows.length) return res.status(404).json({ error: 'opportunity not found' });
    res.json({ opportunity: rows[0] });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.patch('/:id/status', async (req, res) => {
  const { status } = req.body || {};
  if (!OPPORTUNITY_STATUSES.includes(status)) {
    return res.status(400).json({
      error: `status must be one of ${OPPORTUNITY_STATUSES.join(', ')}; entering, entered and the outcomes are per client, on PATCH /matches/:id`,
    });
  }
  try {
    const { rows } = await pool.query(
      'UPDATE opportunities SET status = $2, updated_at = NOW() WHERE id = $1 RETURNING id, status',
      [req.params.id, status]
    );
    if (!rows.length) return res.status(404).json({ error: 'opportunity not found' });
    res.json({ opportunity: rows[0] });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ---------------------------------------------------------------------------
// Client profiles
// ---------------------------------------------------------------------------

// Every active client, with its profile where there is one. The clients without
// a profile are the point of listing it this way: an uncovered client is the
// failure mode, so it has to be visible rather than absent.
router.get('/profiles/all', async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT c.id AS client_id, c.name AS client_name,
              p.sectors, p.project_types, p.regions, p.memberships, p.practice_size,
              p.eligible_awards, p.notes, p.owner_email, p.owner_name, p.owner_user_id,
              p.active, p.updated_at,
              (p.client_id IS NULL) AS missing
         FROM clients c
         LEFT JOIN opp_client_profiles p ON p.client_id = c.id
        WHERE c.active = true
        ORDER BY c.name`
    );
    res.json({ profiles: rows, gaps: await match.coverageGaps() });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

const ARRAYS = ['sectors', 'project_types', 'regions', 'memberships', 'eligible_awards'];

router.put('/profiles/:clientId', async (req, res) => {
  const body = req.body || {};
  const arr = k => (Array.isArray(body[k]) ? body[k].map(String).filter(Boolean) : []);
  try {
    const { rows } = await pool.query(
      `INSERT INTO opp_client_profiles
         (client_id, sectors, project_types, regions, memberships, practice_size,
          eligible_awards, notes, owner_email, owner_name, owner_user_id, active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,COALESCE($12,true))
       ON CONFLICT (client_id) DO UPDATE SET
         sectors = EXCLUDED.sectors, project_types = EXCLUDED.project_types,
         regions = EXCLUDED.regions, memberships = EXCLUDED.memberships,
         practice_size = EXCLUDED.practice_size, eligible_awards = EXCLUDED.eligible_awards,
         notes = EXCLUDED.notes, owner_email = EXCLUDED.owner_email,
         owner_name = EXCLUDED.owner_name, owner_user_id = EXCLUDED.owner_user_id,
         active = EXCLUDED.active, updated_at = NOW()
       RETURNING *`,
      [req.params.clientId, arr(ARRAYS[0]), arr(ARRAYS[1]), arr(ARRAYS[2]), arr(ARRAYS[3]),
       body.practice_size || null, arr(ARRAYS[4]), body.notes || null,
       body.owner_email || null, body.owner_name || null, body.owner_user_id || null,
       body.active]
    );
    res.json({ profile: rows[0] });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ---------------------------------------------------------------------------
// Settings, reporting and running the job
// ---------------------------------------------------------------------------

router.get('/settings/current', async (_req, res) => {
  try { res.json({ settings: await match.settings() }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.patch('/settings/current', async (req, res) => {
  const { match_threshold, shared_recipients, digest_day } = req.body || {};
  if (match_threshold != null && (Number(match_threshold) < 0 || Number(match_threshold) > 1)) {
    return res.status(400).json({ error: 'match_threshold must be between 0 and 1' });
  }
  try {
    const { rows } = await pool.query(
      `UPDATE opp_settings SET
         match_threshold = COALESCE($1, match_threshold),
         shared_recipients = COALESCE($2::jsonb, shared_recipients),
         digest_day = COALESCE($3, digest_day),
         updated_at = NOW()
       WHERE id = 1 RETURNING *`,
      [match_threshold != null ? Number(match_threshold) : null,
       shared_recipients ? JSON.stringify(shared_recipients) : null,
       digest_day || null]
    );
    res.json({ settings: rows[0] });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// The Monday read, as data.
//
// POST /digest?preview=1 returns the email's own HTML, which is the wrong thing
// for a screen twice over: its inline styles are built for Outlook, and a page
// built from it could not carry the decision controls that are the point of
// looking. One query set, two renderers.
router.get('/digest/data', async (_req, res) => {
  try {
    const settings = await match.settings();
    const threshold = Number(settings.match_threshold) || 0.6;
    const [open, missed, trouble, gaps] = await Promise.all([
      digest.openItems(threshold),
      digest.missedSince(7),
      digest.sourceTrouble(),
      match.coverageGaps(),
    ]);
    res.json({ open, missed, trouble, gaps, threshold, digest_day: settings.digest_day });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/report/quarterly', async (req, res) => {
  try { res.json({ rows: await digest.quarterlyReview({ months: parseInt(req.query.months, 10) || 3 }) }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// Run the whole daily job now.
router.post('/poll', async (req, res) => {
  try {
    const lines = [];
    const report = await radar.runDaily({ log: m => lines.push(String(m)), force: !!(req.body || {}).force });
    res.json({ report, log: lines });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Poll one source, for checking a new parser_config without waiting a day.
router.post('/sources/:id/poll', async (req, res) => {
  try {
    const lines = [];
    const report = await ingest.run({ sourceId: req.params.id, force: true, log: m => lines.push(String(m)) });
    res.json({ report, log: lines });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/extract', async (_req, res) => {
  try { res.json(await classify.extractPending({ limit: 60 })); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/match', async (_req, res) => {
  try { res.json(await match.matchPending({ limit: 120 })); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// Build and send the digest now. `preview` returns the HTML without sending,
// which is how you check it without mailing the agency.
router.post('/digest', async (req, res) => {
  try {
    const body = req.body || {};
    if (body.preview) {
      const out = await digest.runDigest({ to: [], log: () => {} });
      return res.json({ preview: true, html: out.html, open: out.open, missed: out.missed, gaps: out.gaps });
    }
    res.json(await digest.runDigest({ to: body.to || null }));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// One line per client, for the read-outs that give Open Calls its other doors.
// The query lives in the service so this route and its test cannot disagree.
router.get('/summary/by-client', async (_req, res) => {
  try {
    res.json({ clients: await summary.byClient() });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/status/summary', async (_req, res) => {
  try {
    const [{ rows: counts }, pending, gaps] = await Promise.all([
      pool.query(
        `SELECT
           COUNT(*) FILTER (WHERE type IS NOT NULL AND type <> 'noise')                                  AS actionable,
           COUNT(*) FILTER (WHERE type = 'noise')                                                        AS noise,
           COUNT(*) FILTER (WHERE extracted_at IS NULL)                                                  AS unextracted,
           COUNT(*) FILTER (WHERE needs_manual_check)                                                     AS needs_check,
           COUNT(*) FILTER (WHERE deadline IS NOT NULL AND deadline >= CURRENT_DATE
                              AND deadline <= CURRENT_DATE + INTERVAL '14 days'
                              AND type <> 'noise')                                                        AS closing_soon,
           COUNT(*) FILTER (WHERE status = 'missed')                                                      AS missed,
           COUNT(*) FILTER (WHERE status = 'awaiting_outcome')                                             AS awaiting_outcome,
           -- Below the line when the deadline passed, so never a candidate.
           -- Counted apart from missed on purpose: see migration 271.
           COUNT(*) FILTER (WHERE status = 'not_pursued')                                                   AS not_pursued
         FROM opportunities`
      ),
      classify.pendingCount(),
      match.coverageGaps(),
    ]);
    const { rows: sources } = await pool.query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE active)::int AS active,
              COUNT(*) FILTER (WHERE active AND last_status NOT LIKE 'ok:%')::int AS unhappy,
              MAX(last_checked) AS last_checked
         FROM opp_sources`
    );
    res.json({ counts: counts[0], pending_extraction: pending, uncovered_clients: gaps, sources: sources[0] });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
