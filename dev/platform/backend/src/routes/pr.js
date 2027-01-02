/**
 * PR module — native to the platform (Postgres). Per-client editorial log,
 * journalist analytics and CSV import. Runs without the WordPress plugin.
 */
const express = require('express');
const router = express.Router();
const multer = require('multer');
const db = require('../db');
const pr = require('../services/pr');
const prReports = require('../services/prReports');
const prMonitor = require('../services/prMonitor');
const prThanks = require('../services/prThanks');
const prPress = require('../services/prPress');
const pressRelease = require('../services/pressRelease');
const prEnrich = require('../services/prEnrich');
const pressBrief = require('../services/pressBrief');
const humanity = require('../services/humanity');
const pangram = require('../services/pangram');
const budget = require('../services/budget');
const prTarget = require('../services/prTarget');
const pitchMatch = require('../services/pitchMatch');
const prArchive = require('../services/prArchive');
const { getSetting } = require('../utils/settings');
const prEngage = require('../services/prEngage');
const prLinkCheck = require('../services/prLinkCheck');
const journalistScout = require('../services/journalistScout');
const rssDiscover = require('../services/rssDiscover');
const rssIngest = require('../services/rssIngest');
const rssMine = require('../services/rssMine');
const contactDedup = require('../services/contactDedup');
const beatLearner = require('../services/beatLearner');
const journalistMatch = require('../services/journalistMatch');
const outletResolve = require('../services/outletResolve');
const mediaAssistant = require('../services/mediaAssistant');
const overviewReport = require('../services/overviewReport');
const earnedOverviewReport = require('../services/earnedOverviewReport');
const prCoverageExtract = require('../services/prCoverageExtract');
const { authenticate } = require('../middleware/auth');
const { loadVisibleClientIds, requireClientAccess, requireAdmin, assertClientAccess } = require('../middleware/clientAccess');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });

router.use(authenticate);
router.use(loadVisibleClientIds);
router.use(requireClientAccess({ paramNames: ['clientId'] }));

const STATUSES = Object.keys(pr.STATUS_LABELS);

// Resolve an editorial-log entry's client and enforce access for /editorial-log/:id routes.
router.param('id', async (req, res, next, id) => {
  try {
    const { rows } = await db.query('SELECT client_id FROM pr_editorial_log WHERE id = $1', [id]);
    if (!rows.length) return res.status(404).json({ error: 'Entry not found' });
    try { assertClientAccess(req, rows[0].client_id); } catch (e) { return res.status(e.status || 403).json({ error: e.message }); }
    next();
  } catch (err) { next(err); }
});

// Resolve a journalist suggestion's client and enforce access for
// /journalist-suggestions/:suggestionId routes (distinct param name so it
// doesn't collide with the editorial-log :id handler above).
router.param('suggestionId', async (req, res, next, id) => {
  try {
    const { rows } = await db.query('SELECT * FROM pr_journalist_suggestions WHERE id = $1', [id]);
    if (!rows.length) return res.status(404).json({ error: 'Suggestion not found' });
    try { assertClientAccess(req, rows[0].client_id); } catch (e) { return res.status(e.status || 403).json({ error: e.message }); }
    req.suggestion = rows[0];
    next();
  } catch (err) { next(err); }
});

// Resolve a press release's client and enforce access for /press-releases/:prId routes.
router.param('prId', async (req, res, next, id) => {
  try {
    const { rows } = await db.query('SELECT client_id FROM pr_press_releases WHERE id = $1', [id]);
    if (!rows.length) return res.status(404).json({ error: 'Press release not found' });
    try { assertClientAccess(req, rows[0].client_id); } catch (e) { return res.status(e.status || 403).json({ error: e.message }); }
    next();
  } catch (err) { next(err); }
});

// Trigger an on-demand link-liveness check for all story URLs of a client.
// Synchronous because clients usually have ~50 entries; for huge logs we'd
// want to background it but that hasn't been the problem yet.
router.post('/clients/:clientId/check-links', async (req, res) => {
  try {
    const summary = await prLinkCheck.checkAllForClient(req.params.clientId);
    res.json(summary);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Stats for a client's PR coverage.
router.get('/clients/:clientId/stats', async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT
         COUNT(*) FILTER (WHERE status IN ('published','download')) AS published,
         COUNT(*) AS tracked,
         COUNT(DISTINCT contact_id) FILTER (WHERE contact_id IS NOT NULL) AS journalists
       FROM pr_editorial_log WHERE client_id = $1 AND status NOT IN ('new','dismissed')`,
      [req.params.clientId]
    );
    const r = rows[0] || {};
    res.json({ published: +r.published || 0, tracked: +r.tracked || 0, journalists: +r.journalists || 0 });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// What a coverage row is allowed to keep from a capture.
//
// An allow-list, not a filter, and the boundary where the rule is enforced
// rather than assumed: the extractor already drops JSON-LD articleBody and
// wp-json content.rendered, but the browser extension posts to this same route
// from a page it has full access to, so the server cannot take a client's word
// for what it sent. Anything not named here is discarded, which means a field
// added upstream later has to be added here on purpose.
//
// The log records that a piece ran, who wrote it, and what the publisher's own
// standfirst says it said. The article text is what story_url is for.
const CAPTURE_KEEP = [
  'publication', 'journalist', 'title', 'standfirst', 'date',
  'heroImage', 'section', 'access', 'canonicalUrl', 'url', 'capture',
];

// A standfirst is a summary. Anything appreciably longer is an article body
// arriving under a summary's name, so it is cut rather than trusted. Applied
// to the column and to the stored JSON alike, because a client posting to this
// route chooses what it calls things.
const STANDFIRST_MAX = 1000;

// The only three values `access` takes. 'unknown' is a real answer, not a
// missing one: it means the publisher made no declaration, and it must stay
// distinguishable from 'free' so nothing reads silence as permission.
const ACCESS_VALUES = ['free', 'paywalled', 'unknown'];
function standfirstOf(f) {
  return String((f && f.standfirst) || '').slice(0, STANDFIRST_MAX);
}

function capturedJson(f) {
  if (!f || typeof f !== 'object') return null;
  const out = {};
  for (const k of CAPTURE_KEEP) {
    const v = f[k];
    if (v === undefined || v === null || v === '') continue;
    out[k] = v;
  }
  if (out.standfirst) out.standfirst = standfirstOf(f);
  return Object.keys(out).length ? out : null;
}

// Editorial log entries for a client.
router.get('/clients/:clientId/editorial-log', async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT l.id, l.story_title, l.status, l.country, l.issue_date, l.request_date,
              l.interview_date, l.story_url, l.notes_outcome, l.pitch_request,
              l.attachment_url, l.attachment_filename,
              l.link_status, l.link_status_code, l.link_checked_at, l.link_final_url,
              l.outlet_id, l.contact_id,
              l.standfirst, l.hero_image_url, l.access, l.captured_at,
              -- The raw capture is deliberately not selected here. It is a
              -- JSON blob per row and this query returns up to 500 of them, so
              -- the list says only whether one exists; the modal fetches the
              -- one row it is opening from /editorial-log/:id/capture.
              (l.captured_json IS NOT NULL) AS has_capture,
              o.name AS outlet, TRIM(CONCAT(c.first_name,' ',c.last_name)) AS journalist
       FROM pr_editorial_log l
       LEFT JOIN pr_outlets o ON o.id = l.outlet_id
       LEFT JOIN outreach_contacts c ON c.id = l.contact_id
       WHERE l.client_id = $1 AND l.status NOT IN ('new','dismissed')
       ORDER BY COALESCE(l.issue_date, l.request_date) DESC NULLS LAST, l.created_at DESC
       LIMIT 500`,
      [req.params.clientId]
    );
    res.json({
      items: rows.map((r) => ({
        id: r.id, story_title: r.story_title, status: r.status, status_label: pr.statusLabel(r.status),
        country: r.country, issue_date: r.issue_date, request_date: r.request_date,
        interview_date: r.interview_date, story_url: r.story_url,
        notes_outcome: r.notes_outcome, pitch_request: r.pitch_request,
        attachment_url: r.attachment_url, attachment_filename: r.attachment_filename,
        link_status: r.link_status, link_status_code: r.link_status_code,
        link_checked_at: r.link_checked_at, link_final_url: r.link_final_url,
        outlet_id: r.outlet_id, contact_id: r.contact_id,
        outlet: r.outlet, journalist: (r.journalist || '').trim(),
        standfirst: r.standfirst, hero_image_url: r.hero_image_url,
        access: r.access, captured_at: r.captured_at, has_capture: r.has_capture,
      })),
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// The raw capture for one row: what the extractor read, and which source and
// fetch route produced it. Fetched by the modal on open rather than carried in
// the list, and readable only through router.param('id'), which checks the row
// belongs to a client this user can see.
//
// There is no corresponding write route. A capture is written by the extractor
// or the extension through coverage/log, which applies the allow-list; nothing
// edits a stored capture in place, because a capture is a record of what the
// page said at a point in time and an edited one is worth less than none.
// Read the piece again from its own link, and say what changed.
//
// Why this is separate from logging: a row created before captures existed,
// or one logged by hand, has a link and nothing else. This fills it in. It
// also matters for a row whose capture went wrong, which is the case the
// provenance line exists to make visible.
//
// It writes nothing. The caller is shown what is stored and what the page says
// now, and applies it with PATCH .../capture. A publisher who has since
// rewritten their standfirst, or lost their JSON-LD in a redesign, should not
// be able to overwrite a good record because somebody clicked once.
router.post('/editorial-log/:id/recapture', async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT l.story_url, l.story_title, l.standfirst, l.hero_image_url, l.access,
              l.captured_at, l.issue_date, o.name AS outlet
         FROM pr_editorial_log l
         LEFT JOIN pr_outlets o ON o.id = l.outlet_id
        WHERE l.id = $1`,
      [req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Entry not found' });
    const cur = rows[0];
    if (!cur.story_url) return res.status(400).json({ error: 'This entry has no link to read.' });

    const fields = await prCoverageExtract.extractFromUrl(cur.story_url);
    res.json({
      fields,
      current: {
        title: cur.story_title || '', publication: cur.outlet || '',
        standfirst: cur.standfirst || '', heroImage: cur.hero_image_url || '',
        access: cur.access || '', date: cur.issue_date || null,
        captured_at: cur.captured_at || null,
      },
    });
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

// Apply a capture to a row: the five capture columns and nothing else.
//
// The fields come from the caller, which is either the recapture preview above
// or the extension's capture screen, and they go through the same allow-list
// as a fresh log, so this cannot write a body however it is called. The
// identifying fields (headline, outlet, byline, date) are left to PATCH
// /editorial-log/:id, so there is one route per kind of change rather than two
// that overlap.
router.patch('/editorial-log/:id/capture', async (req, res) => {
  try {
    const f = (req.body || {}).fields || {};
    const json = capturedJson(f);
    if (!json) return res.status(400).json({ error: 'Nothing in that capture to store.' });
    const access = ACCESS_VALUES.includes(f.access) ? f.access : 'unknown';
    await db.query(
      `UPDATE pr_editorial_log
          SET standfirst = NULLIF($2,''), hero_image_url = NULLIF($3,''),
              access = $4, captured_json = $5::jsonb, captured_at = NOW()
        WHERE id = $1`,
      [req.params.id, standfirstOf(f), f.heroImage || '', access, json]
    );
    res.json({ updated: 1 });
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

router.get('/editorial-log/:id/capture', async (req, res) => {
  try {
    const { rows } = await db.query(
      'SELECT captured_json, captured_at FROM pr_editorial_log WHERE id = $1',
      [req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Entry not found' });
    res.json({ capture: rows[0].captured_json || null, captured_at: rows[0].captured_at || null });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Journalists who have covered this client, with relationship analytics.
router.get('/clients/:clientId/journalists', async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT c.id, TRIM(CONCAT(c.first_name,' ',c.last_name)) AS name, o.name AS outlet, o.tier,
              COUNT(l.id) AS total,
              COUNT(*) FILTER (WHERE l.status IN ('published','download')) AS published,
              COUNT(*) FILTER (WHERE l.status = 'pitched') AS pitched,
              COUNT(*) FILTER (WHERE l.status = 'declined') AS declined,
              MAX(CASE WHEN l.status IN ('published','download') THEN COALESCE(l.issue_date, l.request_date) END) AS last_featured,
              occ.warm_at, occ.warm_reason, occ.interest_score
       FROM outreach_contacts c
       JOIN pr_editorial_log l ON l.contact_id = c.id AND l.client_id = $1 AND l.status NOT IN ('new','dismissed')
       LEFT JOIN pr_outlets o ON o.id = c.outlet_id
       LEFT JOIN outreach_contact_clients occ ON occ.contact_id = c.id AND occ.client_id = $1
       GROUP BY c.id, o.name, o.tier, occ.warm_at, occ.warm_reason, occ.interest_score
       ORDER BY published DESC, total DESC
       LIMIT 200`,
      [req.params.clientId]
    );
    res.json({
      items: rows.map((r) => {
        const ts = r.last_featured ? new Date(r.last_featured).getTime() : null;
        const str = pr.relationshipStrength(r.published, ts);
        return {
          id: r.id, name: r.name, outlet: r.outlet, tier: r.tier || '',
          published: +r.published, pitched: +r.pitched,
          hit_rate: pr.hitRate(r.published, r.pitched, r.declined),
          last_featured: r.last_featured,
          strength: str.score, strength_label: str.label,
          gone_quiet: pr.isGoneQuiet(+r.published, ts),
          warm: !!r.warm_at, warm_reason: r.warm_reason, interest_score: r.interest_score || 0,
        };
      }),
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Warm journalists for a client — those the press interest watcher has flagged
// as showing real interest (repeat opens / a click), regardless of whether they
// already appear in the coverage log. Powers the client dashboard "showing
// interest" strip so the client sees live buzz immediately.
router.get('/clients/:clientId/warm-journalists', async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT c.id, TRIM(CONCAT(COALESCE(c.first_name,''),' ',COALESCE(c.last_name,''))) AS name,
              c.name AS full_name, o.name AS outlet, occ.warm_at, occ.warm_reason, occ.interest_score
         FROM outreach_contact_clients occ
         JOIN outreach_contacts c ON c.id = occ.contact_id
         LEFT JOIN pr_outlets o ON o.id = c.outlet_id
        WHERE occ.client_id = $1 AND occ.warm_at IS NOT NULL
        ORDER BY occ.interest_score DESC, occ.warm_at DESC
        LIMIT 100`,
      [req.params.clientId]
    );
    res.json({
      items: rows.map(r => ({
        id: r.id,
        name: (r.name || '').trim() || r.full_name || 'A journalist',
        outlet: r.outlet || null,
        warm_at: r.warm_at, warm_reason: r.warm_reason, interest_score: r.interest_score || 0,
      })),
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Import an editorial-log CSV for a single client (all rows → this client).
router.post('/clients/:clientId/import', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'CSV file required' });
    const result = await pr.importEditorialCsv(req.params.clientId, req.file.buffer.toString('utf8'));
    res.json(result);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// One-shot cleanup for journalists + outlets whose names still contain the
// raw "(notion-url)…" trail from older imports done before the stripNotionRef
// fix. Idempotent. Admin-only because it touches every row in two tables.
router.post('/repair-imported-names', requireAdmin, async (req, res) => {
  try { res.json(await pr.repairImportedNames()); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

// Import a COMBINED CSV spanning many clients — routes each row to the matching
// client by its "Client" column. Admin-only (cross-client).
router.post('/import', requireAdmin, upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'CSV file required' });
    const result = await pr.importEditorialCsvAllClients(req.file.buffer.toString('utf8'));
    res.json(result);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Create a log entry for a client.
router.post('/clients/:clientId/editorial-log', async (req, res) => {
  try {
    const b = req.body || {};
    const outletId = b.publication ? await pr.resolveOutlet(b.publication) : null;
    const contactId = b.press_contact ? await pr.resolveContact(b.press_contact, outletId) : null;
    const status = STATUSES.includes(b.status) ? b.status : 'pitched';
    const { rows } = await db.query(
      `INSERT INTO pr_editorial_log
         (client_id, story_title, contact_id, outlet_id, country, status, pitch_request,
          request_date, interview_date, issue_date, story_url, notes_outcome, source)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'manual') RETURNING id`,
      [
        req.params.clientId, b.story_title || '', contactId, outletId, b.country || '', status,
        b.pitch_request || '', pr.parseDate(b.request_date), pr.parseDate(b.interview_date),
        pr.parseDate(b.issue_date), b.story_url || '', b.notes_outcome || '',
      ]
    );
    if (status === 'published' || status === 'download') {
      prReports.sendFeaturedAlert(req.params.clientId, { outlet: b.publication || '', title: b.story_title || '', url: b.story_url || '' }).catch(() => {});
    }
    res.status(201).json({ id: rows[0].id });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Coverage from a link — step 1: fetch + AI-extract publication / journalist /
// title / date, and surface this client's still-open entries on the same outlet
// as merge candidates. Doesn't write anything.
router.post('/clients/:clientId/coverage/extract', async (req, res) => {
  try {
    const fields = await prCoverageExtract.extractFromUrl((req.body || {}).url);
    const matches = await prCoverageExtract.findOpenMatches(req.params.clientId, fields.publication);
    res.json({ fields, matches });
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

// Coverage from the browser extension — the same step 1, for a page our
// server cannot fetch.
//
// The extension does not hold a credential. It opens an Corbel tab with what it
// read in the URL fragment, and the app posts it here with the session cookie
// it already has, so there is no long-lived token to store in a browser
// profile or leak from an extension's storage, and no new way in.
//
// The body is already gone by the time it reaches this route: the content
// script deletes the body keys before it builds the fragment, and
// extractFromCapture() would not return one anyway.
router.post('/clients/:clientId/coverage/capture', async (req, res) => {
  try {
    const fields = prCoverageExtract.extractFromCapture(req.body || {});
    const matches = await prCoverageExtract.findOpenMatches(req.params.clientId, fields.publication);
    res.json({ fields, matches });
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

// Coverage from a link — step 2: log it. With merge_id, flip that open entry to
// published and fill in the URL/headline/date; otherwise create a new published
// entry. Either way fire the featured alert.
router.post('/clients/:clientId/coverage/log', async (req, res) => {
  try {
    const b = req.body || {};
    const f = b.fields || {};
    const clientId = req.params.clientId;
    const outletId = f.publication ? await pr.resolveOutlet(f.publication) : null;
    const contactId = f.journalist ? await pr.resolveContact(f.journalist, outletId) : null;

    if (b.merge_id) {
      // Merge into an existing open entry (verify it belongs to this client).
      const { rows: ex } = await db.query('SELECT id FROM pr_editorial_log WHERE id = $1 AND client_id = $2', [b.merge_id, clientId]);
      if (!ex.length) return res.status(404).json({ error: 'Entry to merge into not found' });
      await db.query(
        `UPDATE pr_editorial_log SET status = 'published',
           story_url = $2,
           story_title = COALESCE(NULLIF($3, ''), story_title),
           issue_date = COALESCE($4, issue_date),
           outlet_id = COALESCE($5, outlet_id),
           contact_id = COALESCE($6, contact_id),
           standfirst = COALESCE(NULLIF($7, ''), standfirst),
           hero_image_url = COALESCE(NULLIF($8, ''), hero_image_url),
           access = COALESCE(NULLIF($9, ''), access),
           captured_json = COALESCE($10::jsonb, captured_json),
           captured_at = CASE WHEN $10::jsonb IS NULL THEN captured_at ELSE NOW() END
         WHERE id = $1`,
        [b.merge_id, f.url || '', f.title || '', pr.parseDate(f.date), outletId, contactId,
         standfirstOf(f), f.heroImage || '', f.access || '', capturedJson(f)]
      );
      prReports.sendFeaturedAlert(clientId, { outlet: f.publication || '', title: f.title || '', url: f.url || '' }).catch(() => {});
      return res.json({ id: b.merge_id, merged: true });
    }

    const { rows } = await db.query(
      `INSERT INTO pr_editorial_log
         (client_id, story_title, contact_id, outlet_id, status, issue_date, story_url, source,
          standfirst, hero_image_url, access, captured_json, captured_at)
       VALUES ($1,$2,$3,$4,'published',$5,$6,$7,
          NULLIF($8,''), NULLIF($9,''), NULLIF($10,''), $11::jsonb,
          CASE WHEN $11::jsonb IS NULL THEN NULL ELSE NOW() END) RETURNING id`,
      [clientId, f.title || '', contactId, outletId, pr.parseDate(f.date), f.url || '',
       b.source === 'extension' ? 'extension' : 'url-import',
       standfirstOf(f), f.heroImage || '', f.access || '', capturedJson(f)]
    );
    prReports.sendFeaturedAlert(clientId, { outlet: f.publication || '', title: f.title || '', url: f.url || '' }).catch(() => {});
    res.status(201).json({ id: rows[0].id, merged: false });
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

// Update a log entry (access enforced by router.param('id')).
router.patch('/editorial-log/:id', async (req, res) => {
  try {
    const b = req.body || {};
    const prev = (await db.query('SELECT status, client_id FROM pr_editorial_log WHERE id = $1', [req.params.id])).rows[0] || {};
    const sets = [];
    const vals = [];
    let n = 1;
    const set = (col, val) => { sets.push(`${col} = $${n++}`); vals.push(val); };

    if (typeof b.story_title === 'string') set('story_title', b.story_title);
    if (typeof b.country === 'string') set('country', b.country);
    if (typeof b.status === 'string' && STATUSES.includes(b.status)) set('status', b.status);
    if (typeof b.story_url === 'string') set('story_url', b.story_url);
    if (typeof b.notes_outcome === 'string') set('notes_outcome', b.notes_outcome);
    // The three fields a capture fills are editable, because a publisher's
    // standfirst can be wrong, unflattering, or about the wrong project, and
    // this one reaches the client's own coverage report. A captured field
    // nobody can correct is worse than a blank one.
    if (typeof b.standfirst === 'string') set('standfirst', b.standfirst.slice(0, STANDFIRST_MAX));
    if (typeof b.hero_image_url === 'string') set('hero_image_url', b.hero_image_url);
    if (typeof b.access === 'string' && ACCESS_VALUES.includes(b.access)) set('access', b.access);
    if (typeof b.pitch_request === 'string') set('pitch_request', b.pitch_request);
    if ('request_date' in b) set('request_date', pr.parseDate(b.request_date));
    if ('interview_date' in b) set('interview_date', pr.parseDate(b.interview_date));
    if ('issue_date' in b) set('issue_date', pr.parseDate(b.issue_date));
    if (b.publication) set('outlet_id', await pr.resolveOutlet(b.publication));
    if (b.press_contact) {
      const outletId = b.publication ? await pr.resolveOutlet(b.publication) : null;
      set('contact_id', await pr.resolveContact(b.press_contact, outletId));
    }
    if (!sets.length) return res.json({ updated: 0 });
    vals.push(req.params.id);
    await db.query(`UPDATE pr_editorial_log SET ${sets.join(', ')} WHERE id = $${n}`, vals);

    const nowPub = ['published', 'download'].includes(b.status);
    const wasPub = ['published', 'download'].includes(prev.status);
    if (nowPub && !wasPub && prev.client_id) {
      const r = (await db.query(
        `SELECT l.story_title, l.story_url, o.name AS outlet FROM pr_editorial_log l
         LEFT JOIN pr_outlets o ON o.id = l.outlet_id WHERE l.id = $1`, [req.params.id]
      )).rows[0] || {};
      prReports.sendFeaturedAlert(prev.client_id, { outlet: r.outlet || '', title: r.story_title || '', url: r.story_url || '' }).catch(() => {});
    }
    res.json({ updated: 1 });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Delete a log entry (access enforced by router.param('id')).
router.delete('/editorial-log/:id', async (req, res) => {
  try {
    // Best-effort sweep of any attached PDF before the row goes away.
    try {
      const cur = (await db.query('SELECT attachment_url FROM pr_editorial_log WHERE id = $1', [req.params.id])).rows[0];
      if (cur && cur.attachment_url) {
        const fs = require('fs'); const path = require('path');
        const fname = String(cur.attachment_url).replace(/^.*\/coverage-attachments\//, '');
        if (fname && !fname.includes('..') && !fname.includes('/')) {
          fs.unlink(path.join(__dirname, '../../coverage-attachments', fname), () => {});
        }
      }
    } catch { /* ignore */ }
    await db.query('DELETE FROM pr_editorial_log WHERE id = $1', [req.params.id]);
    res.json({ deleted: 1 });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Attach a PDF (or any small file) to a coverage entry. Stored unguessable
// under /coverage-attachments and served publicly — the URL itself is the
// access control, matching the public-coverage portal pattern. 25MB cap.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const attachmentsDir = path.join(__dirname, '../../coverage-attachments');
try { fs.mkdirSync(attachmentsDir, { recursive: true }); } catch { /* ignore */ }

router.post('/editorial-log/:id/attachment', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'File required' });
    // Replace any existing attachment — cap at one PDF per entry to keep the
    // UI simple. Most AMs want "the cutout" or "the PDF copy", not a gallery.
    const cur = (await db.query('SELECT attachment_url FROM pr_editorial_log WHERE id = $1', [req.params.id])).rows[0];
    if (cur && cur.attachment_url) {
      const oldName = String(cur.attachment_url).replace(/^.*\/coverage-attachments\//, '');
      if (oldName && !oldName.includes('..') && !oldName.includes('/')) {
        fs.unlink(path.join(attachmentsDir, oldName), () => {});
      }
    }
    const safeName = (req.file.originalname || 'attachment.pdf')
      .replace(/[^\w.\-]+/g, '-').replace(/^-+|-+$/g, '').slice(-60) || 'attachment.pdf';
    const stored = `${crypto.randomBytes(12).toString('hex')}-${safeName}`;
    fs.writeFileSync(path.join(attachmentsDir, stored), req.file.buffer);
    // Served under /api so it rides the reliable API proxy (see index.js). The
    // filename-extraction regexes below match `/coverage-attachments/` as a
    // substring, so they keep working for this longer prefix too.
    const url = `/api/coverage-attachments/${stored}`;
    await db.query(
      'UPDATE pr_editorial_log SET attachment_url = $1, attachment_filename = $2 WHERE id = $3',
      [url, req.file.originalname || safeName, req.params.id]
    );
    res.json({ attachment_url: url, attachment_filename: req.file.originalname || safeName });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

router.delete('/editorial-log/:id/attachment', async (req, res) => {
  try {
    const cur = (await db.query('SELECT attachment_url FROM pr_editorial_log WHERE id = $1', [req.params.id])).rows[0];
    if (cur && cur.attachment_url) {
      const oldName = String(cur.attachment_url).replace(/^.*\/coverage-attachments\//, '');
      if (oldName && !oldName.includes('..') && !oldName.includes('/')) {
        fs.unlink(path.join(attachmentsDir, oldName), () => {});
      }
    }
    await db.query('UPDATE pr_editorial_log SET attachment_url = NULL, attachment_filename = NULL WHERE id = $1', [req.params.id]);
    res.json({ removed: 1 });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// ── Coverage monitor ─────────────────────────────────────────────────────────
router.param('searchId', async (req, res, next, id) => {
  try {
    const { rows } = await db.query('SELECT client_id FROM pr_coverage_searches WHERE id = $1', [id]);
    if (!rows.length) return res.status(404).json({ error: 'Search not found' });
    try { assertClientAccess(req, rows[0].client_id); } catch (e) { return res.status(e.status || 403).json({ error: e.message }); }
    next();
  } catch (err) { next(err); }
});

router.get('/clients/:clientId/searches', async (req, res) => {
  try {
    const { rows } = await db.query('SELECT * FROM pr_coverage_searches WHERE client_id = $1 ORDER BY created_at DESC', [req.params.clientId]);
    // Surface whether the Google News path can actually run — a missing Serper
    // key is the usual reason the review queue stays empty, and the UI gives
    // no other hint. Google Alerts RSS works without a key.
    res.json({ items: rows, serper_configured: !!(await getSetting('SERPER_API_KEY')) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/clients/:clientId/searches', async (req, res) => {
  try {
    const b = req.body || {};
    const sources = Array.isArray(b.sources) ? b.sources.filter((s) => ['serper', 'alerts'].includes(s)).join(',') : 'serper';
    const cadence = ['daily', 'weekly'].includes(b.cadence) ? b.cadence : 'daily';
    const { rows } = await db.query(
      `INSERT INTO pr_coverage_searches (client_id, query, sources, alerts_rss, cadence) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [req.params.clientId, String(b.query || '').trim(), sources || 'serper', String(b.alerts_rss || '').trim(), cadence]
    );
    res.status(201).json({ id: rows[0].id });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

router.delete('/searches/:searchId', async (req, res) => {
  try { await db.query('DELETE FROM pr_coverage_searches WHERE id = $1', [req.params.searchId]); res.json({ deleted: 1 }); }
  catch (err) { res.status(400).json({ error: err.message }); }
});

router.post('/searches/:searchId/run', async (req, res) => {
  try {
    const s = (await db.query('SELECT * FROM pr_coverage_searches WHERE id = $1', [req.params.searchId])).rows[0];
    const found = s ? await prMonitor.runSearch(s) : 0;
    const usesSerper = !!(s && String(s.sources || '').includes('serper'));
    res.json({ found, serper_configured: !!(await getSetting('SERPER_API_KEY')), uses_serper: usesSerper });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Auto-found coverage awaiting review (status='new').
router.get('/clients/:clientId/review-queue', async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT l.id, l.story_title, l.issue_date, l.story_url, l.source, o.name AS outlet
       FROM pr_editorial_log l LEFT JOIN pr_outlets o ON o.id = l.outlet_id
       WHERE l.client_id = $1 AND l.status = 'new'
       ORDER BY l.created_at DESC LIMIT 200`,
      [req.params.clientId]
    );
    res.json({ items: rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Bulk-triage the review queue: confirm (status='published') or dismiss a set of
// found items in one go. Unlike the single-item PATCH this does NOT fire a
// per-item "you've been featured" client alert — bulk triage would otherwise
// blast the client one email per row; confirm items individually to notify.
router.patch('/clients/:clientId/review-queue/bulk', async (req, res) => {
  try {
    const b = req.body || {};
    const status = String(b.status || '');
    if (!STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid status' });
    const ids = Array.isArray(b.ids) ? b.ids.filter(Boolean) : [];
    if (!ids.length) return res.json({ updated: 0 });
    const { rowCount } = await db.query(
      `UPDATE pr_editorial_log SET status = $1 WHERE client_id = $2 AND status = 'new' AND id = ANY($3::uuid[])`,
      [status, req.params.clientId, ids.map(String)]
    );
    res.json({ updated: rowCount });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// ── Journalist Discovery Scout ───────────────────────────────────────────────
// Find NEW journalists for a client's beats (nothing added to the media DB until
// a human approves each suggestion).

// On-demand run — researches the web and queues fresh suggestions for review.
router.post('/clients/:clientId/scout-journalists', async (req, res) => {
  try {
    const out = await journalistScout.scoutClient(req.params.clientId, {
      log: (m) => console.log('[JournalistScout]', m),
    });
    res.json(out); // { found, added }
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Workspace-wide review queue (Settings → Journalists hub): every pending
// suggestion across the clients the caller can see, tagged with its client.
router.get('/journalist-suggestions', async (req, res) => {
  try {
    const where = [`s.status = 'new'`];
    const params = [];
    if (req.visibleClientIds !== null && req.visibleClientIds !== undefined) {
      params.push(req.visibleClientIds);
      where.push(`s.client_id = ANY($${params.length}::uuid[])`);
    }
    const { rows } = await db.query(
      `SELECT s.id, s.name, s.outlet, s.beat, s.email, s.guessed_email, s.why, s.source_url, s.source, s.created_at,
              s.client_id, cl.name AS client_name
         FROM pr_journalist_suggestions s
         JOIN clients cl ON cl.id = s.client_id
        WHERE ${where.join(' AND ')}
        ORDER BY s.created_at DESC LIMIT 300`,
      params
    );
    res.json({ items: rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// The review queue: journalists the scout proposed, awaiting a decision.
router.get('/clients/:clientId/journalist-suggestions', async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT id, name, outlet, beat, email, guessed_email, why, source_url, source, created_at
         FROM pr_journalist_suggestions
        WHERE client_id = $1 AND status = 'new'
        ORDER BY created_at DESC LIMIT 200`,
      [req.params.clientId]
    );
    res.json({ items: rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Approve one suggestion → create (or reuse) the media contact, attach it to
// this client, and mark the suggestion added. Idempotent-ish: an existing media
// contact with the same email is reused rather than duplicated.
router.post('/journalist-suggestions/:suggestionId/approve', async (req, res) => {
  try {
    const s = req.suggestion;
    if (s.status === 'added') return res.json({ ok: true, contact_id: s.contact_id, already: true });

    const outletId = s.outlet ? await pr.resolveOutlet(s.outlet) : null;

    // Reuse an existing media contact by email; else create a fresh one.
    let contactId = null;
    if (s.email) {
      const { rows } = await db.query(
        `SELECT id FROM outreach_contacts WHERE lower(email) = lower($1) AND kind IN ('media','industry') LIMIT 1`,
        [s.email]
      );
      if (rows.length) contactId = rows[0].id;
    }
    if (!contactId) {
      const sp = String(s.name || '').trim().split(/\s+/);
      const first = sp[0] || '';
      const last = sp.slice(1).join(' ');
      const beats = s.beat ? JSON.stringify([s.beat]) : JSON.stringify([]);
      // No confirmed email → fall back to the guessed one, flagged 'guessed' so
      // it's never treated as verified (shown red; verify before big sends).
      const email = s.email || s.guessed_email || null;
      const vstatus = (!s.email && s.guessed_email) ? 'guessed' : 'pending';
      const { rows } = await db.query(
        `INSERT INTO outreach_contacts
           (first_name, last_name, name, email, outlet_id, kind, beats, enrichment_note, source, verification_status)
         VALUES ($1,$2,$3,$4,$5,'media',$6,$7,'scout',$8) RETURNING id`,
        [first, last, s.name, email, outletId, beats, s.why || '', vstatus]
      );
      contactId = rows[0].id;
    }

    // Attach to this client (idempotent via the composite PK).
    await db.query(
      `INSERT INTO outreach_contact_clients (contact_id, client_id)
       VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [contactId, s.client_id]
    );
    await db.query(
      `UPDATE pr_journalist_suggestions SET status = 'added', contact_id = $1, reviewed_at = NOW() WHERE id = $2`,
      [contactId, s.id]
    );
    res.json({ ok: true, contact_id: contactId });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Dismiss one suggestion → parked so the scout won't re-surface the same person.
router.post('/journalist-suggestions/:suggestionId/dismiss', async (req, res) => {
  try {
    const { rowCount } = await db.query(
      `UPDATE pr_journalist_suggestions SET status = 'dismissed', reviewed_at = NOW()
        WHERE id = $1 AND status = 'new'`,
      [req.suggestion.id]
    );
    res.json({ dismissed: rowCount });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Bulk triage: approve or dismiss a set of suggestions for this client.
router.post('/clients/:clientId/journalist-suggestions/bulk', async (req, res) => {
  try {
    const action = String(req.body?.action || '');
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter(Boolean).map(String) : [];
    if (!['approve', 'dismiss'].includes(action)) return res.status(400).json({ error: 'Invalid action' });
    if (!ids.length) return res.json({ done: 0 });

    if (action === 'dismiss') {
      const { rowCount } = await db.query(
        `UPDATE pr_journalist_suggestions SET status = 'dismissed', reviewed_at = NOW()
          WHERE client_id = $1 AND status = 'new' AND id = ANY($2::uuid[])`,
        [req.params.clientId, ids]
      );
      return res.json({ done: rowCount });
    }
    // approve: reuse the single-approve path per id so dedupe/attach logic stays
    // in one place.
    let done = 0;
    for (const id of ids) {
      const { rows: srows } = await db.query(
        `SELECT * FROM pr_journalist_suggestions WHERE id = $1 AND client_id = $2 AND status = 'new'`,
        [id, req.params.clientId]
      );
      const s = srows[0];
      if (!s) continue;
      const outletId = s.outlet ? await pr.resolveOutlet(s.outlet) : null;
      let contactId = null;
      if (s.email) {
        const { rows } = await db.query(
          `SELECT id FROM outreach_contacts WHERE lower(email) = lower($1) AND kind IN ('media','industry') LIMIT 1`,
          [s.email]
        );
        if (rows.length) contactId = rows[0].id;
      }
      if (!contactId) {
        const sp = String(s.name || '').trim().split(/\s+/);
        const email = s.email || s.guessed_email || null;
        const vstatus = (!s.email && s.guessed_email) ? 'guessed' : 'pending';
        const { rows } = await db.query(
          `INSERT INTO outreach_contacts
             (first_name, last_name, name, email, outlet_id, kind, beats, enrichment_note, source, verification_status)
           VALUES ($1,$2,$3,$4,$5,'media',$6,$7,'scout',$8) RETURNING id`,
          [sp[0] || '', sp.slice(1).join(' '), s.name, email, outletId,
           s.beat ? JSON.stringify([s.beat]) : JSON.stringify([]), s.why || '', vstatus]
        );
        contactId = rows[0].id;
      }
      await db.query(
        `INSERT INTO outreach_contact_clients (contact_id, client_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [contactId, s.client_id]
      );
      await db.query(
        `UPDATE pr_journalist_suggestions SET status = 'added', contact_id = $1, reviewed_at = NOW() WHERE id = $2`,
        [contactId, s.id]
      );
      done++;
    }
    res.json({ done });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Get (or create) the client's public coverage-portal token.
router.get('/clients/:clientId/portal', async (req, res) => {
  try {
    const token = await pr.ensureClientToken(req.params.clientId);
    res.json({ token });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Report/alert settings for a client.
router.get('/clients/:clientId/report-settings', async (req, res) => {
  try {
    const { rows } = await db.query('SELECT alert_email, report_cadence FROM pr_client_settings WHERE client_id = $1', [req.params.clientId]);
    res.json(rows[0] || { alert_email: '', report_cadence: 'off' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.patch('/clients/:clientId/report-settings', async (req, res) => {
  try {
    await pr.ensureClientToken(req.params.clientId); // guarantees a settings row
    const cadence = ['off', 'weekly', 'monthly'].includes(req.body.report_cadence) ? req.body.report_cadence : 'off';
    await db.query('UPDATE pr_client_settings SET alert_email = $1, report_cadence = $2 WHERE client_id = $3',
      [String(req.body.alert_email || '').trim(), cadence, req.params.clientId]);
    res.json({ updated: 1 });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

router.post('/clients/:clientId/send-report', async (req, res) => {
  try {
    const result = await prReports.sendClientReport(req.params.clientId, true);
    if (result.error) return res.status(400).json(result);
    res.json(result);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// ── Outlet deduplication (cross-client, admin) ───────────────────────────────
function cleanestName(members) {
  return [...members].sort((a, b) => {
    const score = (n) => (pr.isDoNotUse(n) ? 100 : 0) + (/https?:\/\/|www\.|\.[a-z]{2,4}($|\/)/i.test(n) ? 50 : 0) + n.length / 100;
    return score(a.name) - score(b.name);
  })[0]?.name || '';
}

router.get('/dedup/outlets/scan', requireAdmin, async (req, res) => {
  try {
    const clusters = await pr.scanOutletDuplicates();
    const exact = clusters.filter((c) => c.method === 'exact');
    const fuzzy = clusters.filter((c) => c.method === 'fuzzy');
    const out = exact.map((c) => ({ method: 'exact', confidence: c.confidence, suggested: cleanestName(c.members), members: c.members }));

    let aiUsed = false;
    if (fuzzy.length) {
      const nameId = new Map();
      fuzzy.forEach((c) => c.members.forEach((m) => nameId.set(m.name, m.id)));
      const groups = await pr.adjudicateOutletClusters(fuzzy.map((c) => c.members));
      if (groups && Array.isArray(groups)) {
        aiUsed = true;
        for (const g of groups) {
          const names = (g.members || []).filter((nm) => nameId.has(nm));
          if (names.length < 2) continue;
          const members = names.map((nm) => ({ id: nameId.get(nm), name: nm }));
          out.push({ method: 'ai', confidence: g.confidence || 0.8, suggested: g.canonical || cleanestName(members), members });
        }
      } else {
        fuzzy.forEach((c) => out.push({ method: 'fuzzy', confidence: c.confidence, suggested: cleanestName(c.members), members: c.members }));
      }
    }
    res.json({ clusters: out, ai: aiUsed });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/dedup/outlets/merge', requireAdmin, async (req, res) => {
  try {
    const { canonical_id, member_ids } = req.body || {};
    if (!canonical_id || !Array.isArray(member_ids) || !member_ids.length) {
      return res.status(400).json({ error: 'canonical_id and member_ids required' });
    }
    const merged = await pr.mergeOutlets(canonical_id, member_ids);
    res.json({ merged });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// "Not duplicates" — the AM saw the suggested cluster and confirmed these are
// different publications. Persist the dismissal so the next scan skips them.
router.post('/dedup/outlets/dismiss', requireAdmin, async (req, res) => {
  try {
    const ids = Array.isArray(req.body?.outlet_ids) ? req.body.outlet_ids : [];
    if (ids.length < 2) return res.status(400).json({ error: 'outlet_ids must contain at least 2 ids' });
    const added = await pr.dismissOutletCluster(ids, req.user?.id || null);
    res.json({ dismissed: added });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// ── Journalist dedupe (reuses the contact dedup engine, scoped to press) ──────
// Scan for likely-duplicate journalists, drop any cluster the AM already marked
// "not duplicates", and attach a suggested canonical for each.
router.get('/dedup/journalists/scan', requireAdmin, async (req, res) => {
  try {
    const clusters = await contactDedup.scanContactDuplicates(req.visibleClientIds ?? null, { kinds: ['media', 'industry'] });
    const { rows: dis } = await db.query('SELECT cluster_key FROM pr_contact_dedup_dismissed');
    const dismissed = new Set(dis.map((r) => r.cluster_key));
    const out = clusters
      .filter((c) => !dismissed.has(contactDedup.clusterKey(c)))
      .map((c) => ({ ...c, cluster_key: contactDedup.clusterKey(c), suggested: contactDedup.suggestCanonical(c) }));
    res.json({ clusters: out });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/dedup/journalists/merge', requireAdmin, async (req, res) => {
  try {
    const { canonical_id, member_ids } = req.body || {};
    if (!canonical_id || !Array.isArray(member_ids) || !member_ids.length) {
      return res.status(400).json({ error: 'canonical_id and member_ids required' });
    }
    const merged = await contactDedup.mergeContacts(canonical_id, member_ids);
    res.json({ merged });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// "Not duplicates" — remember this cluster so the scan/digest stops nagging.
router.post('/dedup/journalists/dismiss', requireAdmin, async (req, res) => {
  try {
    const ids = Array.isArray(req.body?.member_ids) ? req.body.member_ids.filter(Boolean).map(String) : [];
    if (ids.length < 2) return res.status(400).json({ error: 'member_ids must contain at least 2 ids' });
    const key = ids.slice().sort().join('|');
    await db.query('INSERT INTO pr_contact_dedup_dismissed (cluster_key) VALUES ($1) ON CONFLICT DO NOTHING', [key]);
    res.json({ dismissed: 1 });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Deliverability attention — journalists whose email hard-bounced (kept out of
// sends already, but the AM should replace/repair the address) or is only a
// guessed/unconfirmed guess. The maintenance an account exec does to keep the
// list actually reachable.
router.get('/needs-attention', requireAdmin, async (req, res) => {
  try {
    const [bounced, guessed] = await Promise.all([
      db.query(
        `SELECT c.id, TRIM(CONCAT(c.first_name,' ',c.last_name)) AS name, c.email, o.name AS outlet, c.bounce_reason, c.bounced_at
           FROM outreach_contacts c LEFT JOIN pr_outlets o ON o.id = c.outlet_id
          WHERE c.kind IN ('media','industry') AND c.merged_into IS NULL AND c.bounced_at IS NOT NULL
          ORDER BY c.bounced_at DESC LIMIT 200`
      ),
      db.query(
        `SELECT c.id, TRIM(CONCAT(c.first_name,' ',c.last_name)) AS name, c.email, o.name AS outlet
           FROM outreach_contacts c LEFT JOIN pr_outlets o ON o.id = c.outlet_id
          WHERE c.kind IN ('media','industry') AND c.merged_into IS NULL
            AND c.verification_status = 'guessed' AND c.bounced_at IS NULL
          ORDER BY c.updated_at DESC NULLS LAST LIMIT 200`
      ),
    ]);
    res.json({ bounced: bounced.rows, guessed: guessed.rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── Best-contacts matcher ─────────────────────────────────────────────────────
// Rank journalists for a press release / pitch by what they actually write
// about (beats + coverage topics + article-learned auto_topics + recent
// headlines), weighted by recency and prior coverage of the client.
router.post('/match-journalists', async (req, res) => {
  try {
    const text = String(req.body?.text || '').trim();
    if (text.length < 20) return res.status(400).json({ error: 'Paste the release or a description of the story (at least a sentence).' });
    const out = await journalistMatch.matchForText(text, {
      visibleClientIds: req.visibleClientIds ?? null,
      clientId: req.body?.client_id || null,
      limit: Math.min(Number(req.body?.limit) || 40, 100),
    });
    res.json(out); // { terms, items }
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Learn one journalist's topics from their attributed articles now (on-demand;
// the nightly job does this across everyone with fresh bylines).
router.post('/contacts/:contactId/learn-topics', async (req, res) => {
  try { res.json(await beatLearner.learnContact(req.params.contactId)); }
  catch (err) { res.status(400).json({ error: err.message }); }
});

// Embed a batch of journalist profiles now so semantic matching lights up
// without waiting for the nightly job (e.g. right after adding the OpenAI key).
router.post('/embeddings/backfill', requireAdmin, async (req, res) => {
  try {
    const limit = Math.min(Number(req.body?.limit) || 500, 2000);
    res.json(await require('../services/journalistEmbed').embedBatch({ limit, log: (m) => console.log('[Embed]', m) }));
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// ── Media-desk assistant (research + propose DB changes; review-first) ─────────
router.post('/assistant/message', requireAdmin, async (req, res) => {
  try {
    const message = String(req.body?.message || '').trim();
    if (!message) return res.status(400).json({ error: 'Say something to the assistant.' });
    const history = Array.isArray(req.body?.history) ? req.body.history.slice(-12) : [];
    res.json(await mediaAssistant.runMessage({ history, message }));
  } catch (err) { res.status(500).json({ error: err.message }); }
});
router.post('/assistant/apply', requireAdmin, async (req, res) => {
  try {
    const actions = Array.isArray(req.body?.actions) ? req.body.actions : [];
    res.json({ results: await mediaAssistant.applyActions(actions) });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Preview the weekly media-desk digest on demand — build the counts, and email
// it now if ALERT_EMAIL is set. Lets the AM see exactly what Monday will bring.
router.get('/digest/preview', requireAdmin, async (req, res) => {
  try { res.json(await require('../services/mediaDeskDigest').buildDigest()); }
  catch (err) { res.status(500).json({ error: err.message }); }
});
router.post('/digest/send-now', requireAdmin, async (req, res) => {
  try { res.json(await require('../services/mediaDeskDigest').runWeekly({ log: (m) => console.log('[Digest]', m) })); }
  catch (err) { res.status(400).json({ error: err.message }); }
});

// ── Journalist moves (outlet changes spotted in the feeds) ────────────────────
router.get('/contact-moves', requireAdmin, async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT mv.id, mv.contact_id, mv.article_title, mv.article_url, mv.created_at,
              TRIM(CONCAT(c.first_name,' ',c.last_name)) AS name,
              fo.name AS from_outlet, mv.to_outlet_id, to_.name AS to_outlet
         FROM pr_contact_moves mv
         JOIN outreach_contacts c ON c.id = mv.contact_id AND c.merged_into IS NULL
         LEFT JOIN pr_outlets fo ON fo.id = mv.from_outlet_id
         LEFT JOIN pr_outlets to_ ON to_.id = mv.to_outlet_id
        WHERE mv.status = 'new'
        ORDER BY mv.created_at DESC LIMIT 200`
    );
    res.json({ items: rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Approve a move → repoint the journalist onto the new outlet.
router.post('/contact-moves/:moveId/apply', requireAdmin, async (req, res) => {
  try {
    const { rows } = await db.query(`SELECT * FROM pr_contact_moves WHERE id = $1 AND status = 'new'`, [req.params.moveId]);
    if (!rows.length) return res.status(404).json({ error: 'Move not found' });
    const mv = rows[0];
    await db.query('UPDATE outreach_contacts SET outlet_id = $1, updated_at = NOW() WHERE id = $2', [mv.to_outlet_id, mv.contact_id]);
    await db.query(`UPDATE pr_contact_moves SET status = 'applied', reviewed_at = NOW() WHERE id = $1`, [mv.id]);
    res.json({ applied: 1 });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

router.post('/contact-moves/:moveId/dismiss', requireAdmin, async (req, res) => {
  try {
    const { rowCount } = await db.query(`UPDATE pr_contact_moves SET status = 'dismissed', reviewed_at = NOW() WHERE id = $1 AND status = 'new'`, [req.params.moveId]);
    res.json({ dismissed: rowCount });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// ── Profiles (global media DB; :outletId/:contactId avoid the editorial-log :id hook) ──
// Publications list (admin) — for the Settings → Publications tab. Tier + how
// much coverage each has, most-covered first.
router.get('/outlets', requireAdmin, async (req, res) => {
  try {
    // Optional ?q= server-side search. Without it, the LIMIT 2000 window
    // ordered by coverage DESC hides every outlet with zero coverage — so
    // recently-imported names that haven't been featured yet (Vogue.nl,
    // Metro.us, etc.) silently fall out of the Publications panel even when
    // you type their exact name in the client-side filter. With ?q=, ILIKE
    // runs in SQL across name / canonical_name / domain.
    const q = (req.query.q || '').toString().trim();
    const params = [];
    let where = 'o.merged_into IS NULL';
    if (q) {
      params.push(`%${q}%`);
      where += ` AND (o.name ILIKE $${params.length} OR o.canonical_name ILIKE $${params.length} OR o.domain ILIKE $${params.length})`;
    }
    // Contact count per publication — uses outreach_contacts.outlet_id, the
    // same FK the contacts library reads from. Cheap correlated subquery
    // rather than a second LEFT JOIN because it doesn't multiply the row
    // count against the coverage join.
    const { rows } = await db.query(
      `SELECT o.id, o.name, o.tier, o.domain, o.region, o.url, o.rss_url, o.rss_status,
              COUNT(l.id)::int AS coverage,
              (SELECT COUNT(*)::int FROM outreach_contacts c
                WHERE c.outlet_id = o.id AND c.merged_into IS NULL) AS contacts
       FROM pr_outlets o
       LEFT JOIN pr_editorial_log l ON l.outlet_id = o.id
       WHERE ${where}
       GROUP BY o.id
       ORDER BY coverage DESC, lower(o.name) ASC
       LIMIT 2000`,
      params
    );
    res.json({ items: rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Add a publication by hand.
//
// Until now a publication could only arrive by being mentioned in coverage or
// by a CSV import, so "the one I want to pitch isn't in here yet" had no
// answer short of inventing a piece of coverage. One POST, from the
// Publications list.
//
// The duplicate check is the point of the route, not a nicety. Every dedup
// tool on the Database tools page exists because near-identical publications
// got in; a create form with no check would feed it. A clashing name comes
// back as 409 with the existing row, so the UI can offer to open that one
// instead of quietly making a second Dezeen.
router.post('/outlets', requireAdmin, async (req, res) => {
  try {
    const b = req.body || {};
    const name = String(b.name || '').trim();
    if (!name) return res.status(400).json({ error: 'A name is required.' });
    if (name.length > 300) return res.status(400).json({ error: 'That name is too long.' });

    let url = String(b.url || '').trim();
    if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
    // Derive the domain from the URL when one was given and no domain was
    // typed, because the domain is what the dedup scan and the feed finder
    // both match on, and nobody types it twice.
    let domain = String(b.domain || '').trim().toLowerCase()
      .replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
    if (!domain && url) {
      try { domain = new URL(url).hostname.replace(/^www\./, ''); } catch { /* leave blank */ }
    }

    const clash = await db.query(
      `SELECT id, name, domain FROM pr_outlets
        WHERE merged_into IS NULL
          AND (lower(name) = lower($1) OR lower(canonical_name) = lower($1)
               OR ($2 <> '' AND lower(domain) = $2))
        LIMIT 1`,
      [name, domain]
    );
    if (clash.rowCount) {
      return res.status(409).json({ error: 'That publication is already in the database.', existing: clash.rows[0] });
    }

    const tier = ['', 'T1', 'T2', 'T3'].includes(b.tier) ? b.tier : '';
    const { rows } = await db.query(
      `INSERT INTO pr_outlets (name, canonical_name, domain, url, tier, region, notes)
       VALUES ($1, $1, $2, NULLIF($3, ''), $4, $5, $6)
       RETURNING id, name, tier, domain, region, url, rss_url, rss_status`,
      [name, domain, url, tier, String(b.region || '').trim(), String(b.notes || '').trim()]
    );
    res.status(201).json({ ...rows[0], coverage: 0, contacts: 0 });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// ── Publication feeds (RSS) ──────────────────────────────────────────────────
// (Manual url / rss_url edits go through the existing PATCH /outlets/:outletId.)

// Auto-discover the RSS feed for one publication.
router.post('/outlets/:outletId/find-rss', requireAdmin, async (req, res) => {
  try {
    const out = await rssDiscover.findForOutlet(req.params.outletId);
    res.json(out); // { rss_status, rss_url? }
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Sweep — find feeds for all publications not yet resolved (those that already
// have a website/domain on file). Batched; run repeatedly / nightly for the rest.
router.post('/outlets/find-rss/sweep', requireAdmin, async (req, res) => {
  try {
    const limit = Math.min(Number(req.body?.limit) || 200, 500);
    const out = await rssDiscover.sweep({ limit, log: (m) => console.log('[RSS]', m) });
    res.json(out); // { checked, found, none }
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Find missing WEBSITES via web search, then their feeds — for outlets with no
// url/domain on file (the real reason "find all feeds" comes back near-empty).
// Small synchronous batch for immediate feedback; the nightly job does the bulk.
router.post('/outlets/resolve-websites/sweep', requireAdmin, async (req, res) => {
  try {
    const limit = Math.min(Number(req.body?.limit) || 25, 50);
    const out = await outletResolve.sweepMissing({ limit, log: (m) => console.log('[RSS]', m) });
    res.json(out); // { checked, websites, feeds }
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Ingest one publication's feed now (on-demand). The scheduler does this daily.
router.post('/outlets/:outletId/ingest', requireAdmin, async (req, res) => {
  try {
    const out = await rssIngest.ingestOutlet(req.params.outletId, { log: (m) => console.log('[RSS]', m) });
    res.json(out); // { inserted, matched }
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Mine one publication's feed now — surface brand-new journalists from its
// unmatched bylines into the review queue (Phase 3, on-demand).
router.post('/outlets/:outletId/mine', requireAdmin, async (req, res) => {
  try {
    const out = await rssMine.mineOutlet(req.params.outletId, { log: (m) => console.log('[RSS]', m) });
    res.json(out); // { candidates, queued }
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Sweep — mine every feed for new journalists AND flag gone-quiet ones. This is
// what the nightly scheduler runs; exposed here as a manual "process feeds now".
router.post('/feeds/mine', requireAdmin, async (req, res) => {
  try {
    const log = (m) => console.log('[RSS]', m);
    const mined = await rssMine.mineAll({ log });
    const quiet = await rssMine.flagInactive({ log });
    const moves = await rssMine.detectMoves({ log });
    res.json({ ...mined, ...quiet, moves: moves.queued }); // { outlets, candidates, queued, flagged, moves }
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/outlets/:outletId', async (req, res) => {
  try {
    const o = await db.query('SELECT * FROM pr_outlets WHERE id = $1', [req.params.outletId]);
    if (!o.rows.length) return res.status(404).json({ error: 'Outlet not found' });
    const coverage = await db.query(
      `SELECT l.client_id, cl.name AS client, l.story_title, l.status, l.issue_date, l.story_url,
              TRIM(CONCAT(c.first_name,' ',c.last_name)) AS journalist
       FROM pr_editorial_log l
       LEFT JOIN clients cl ON cl.id = l.client_id
       LEFT JOIN outreach_contacts c ON c.id = l.contact_id
       WHERE l.outlet_id = $1 ORDER BY COALESCE(l.issue_date, l.request_date) DESC NULLS LAST LIMIT 200`,
      [req.params.outletId]
    );
    const journos = await db.query(
      "SELECT id, TRIM(CONCAT(first_name,' ',last_name)) AS name FROM outreach_contacts WHERE outlet_id = $1 AND kind = 'media' ORDER BY last_name LIMIT 100",
      [req.params.outletId]
    );
    res.json({ ...o.rows[0], coverage: coverage.rows, journalists: journos.rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.patch('/outlets/:outletId', async (req, res) => {
  try {
    const b = req.body || {};
    const sets = []; const vals = []; let n = 1;
    const set = (c, v) => { sets.push(`${c} = $${n++}`); vals.push(v); };
    ['summary', 'tier', 'region', 'notes', 'domain', 'url'].forEach((k) => { if (typeof b[k] === 'string') set(k, b[k]); });
    // Setting the RSS feed by hand marks it found; clearing it resets to unknown.
    if (typeof b.rss_url === 'string') {
      const v = b.rss_url.trim() || null;
      set('rss_url', v);
      set('rss_status', v ? 'found' : 'unknown');
      sets.push('rss_checked_at = NOW()');
    }
    if (typeof b.name === 'string' && b.name.trim()) {
      // Keep canonical_name in lockstep with name — they were diverging when
      // the dedup workflow merged outlets, and the AM kept seeing the old
      // canonical_name in the chip while the live name was the new one.
      set('name', b.name.trim());
      set('canonical_name', b.name.trim());
    }
    if (!sets.length) return res.json({ updated: 0 });
    vals.push(req.params.outletId);
    await db.query(`UPDATE pr_outlets SET ${sets.join(', ')} WHERE id = $${n}`, vals);
    res.json({ updated: 1 });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Delete a publication. Cascade rules on referencing tables
// (pr_editorial_log.outlet_id, outreach_contacts.outlet_id) are ON DELETE
// SET NULL, so coverage entries and journalists pointing at the publication
// keep existing — they just become outlet-less. The AM is warned about
// stranded counts in the UI before they click.
router.delete('/outlets/:outletId', requireAdmin, async (req, res) => {
  try {
    const r = await db.query('DELETE FROM pr_outlets WHERE id = $1', [req.params.outletId]);
    res.json({ deleted: r.rowCount || 0 });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Bulk delete — used by the Publications panel "Delete selected / Delete all
// matching" affordances. Cascade is ON DELETE SET NULL for both
// pr_editorial_log.outlet_id and outreach_contacts.outlet_id, so coverage
// entries and contacts pointing at the deleted outlets keep existing — they
// just become outlet-less. The UI confirmation tells the AM that.
router.post('/outlets/bulk-delete', requireAdmin, async (req, res) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter(Boolean) : [];
    if (!ids.length) return res.status(400).json({ error: 'ids required' });
    const r = await db.query('DELETE FROM pr_outlets WHERE id = ANY($1::uuid[])', [ids]);
    res.json({ deleted: r.rowCount || 0 });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

router.post('/outlets/:outletId/summary', async (req, res) => {
  try {
    const name = (await db.query('SELECT name FROM pr_outlets WHERE id = $1', [req.params.outletId])).rows[0]?.name;
    if (!name) return res.status(404).json({ error: 'Outlet not found' });
    const titles = (await db.query("SELECT story_title FROM pr_editorial_log WHERE outlet_id = $1 AND story_title <> '' LIMIT 40", [req.params.outletId])).rows.map((r) => r.story_title);
    res.json({ summary: await pr.writeOutletSummary(name, titles) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/contacts/:contactId', async (req, res) => {
  try {
    const c = await db.query('SELECT * FROM outreach_contacts WHERE id = $1', [req.params.contactId]);
    if (!c.rows.length) return res.status(404).json({ error: 'Contact not found' });
    const outlet = c.rows[0].outlet_id ? (await db.query('SELECT name FROM pr_outlets WHERE id = $1', [c.rows[0].outlet_id])).rows[0]?.name : '';
    const coverage = await db.query(
      `SELECT cl.name AS client, l.story_title, l.status, l.issue_date, l.story_url, o.name AS outlet
       FROM pr_editorial_log l
       LEFT JOIN clients cl ON cl.id = l.client_id
       LEFT JOIN pr_outlets o ON o.id = l.outlet_id
       WHERE l.contact_id = $1 ORDER BY COALESCE(l.issue_date, l.request_date) DESC NULLS LAST LIMIT 200`,
      [req.params.contactId]
    );
    // Latest articles ingested from their outlet's RSS feed (Phase 2+).
    const articles = await db.query(
      `SELECT title, url, published_at FROM pr_outlet_articles
        WHERE contact_id = $1 ORDER BY published_at DESC NULLS LAST LIMIT 15`,
      [req.params.contactId]
    );
    res.json({ ...c.rows[0], outlet, coverage: coverage.rows, latest_articles: articles.rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.patch('/contacts/:contactId', async (req, res) => {
  try {
    const b = req.body || {};
    const sets = []; const vals = []; let n = 1;
    const set = (c, v) => { sets.push(`${c} = $${n++}`); vals.push(v); };
    ['notes', 'availability_status', 'photo_url', 'location', 'bio_link', 'email'].forEach((k) => { if (typeof b[k] === 'string') set(k, b[k]); });
    // First/last name editing — strip stray Notion refs that broke earlier
    // imports, and keep the `name` column in sync so the contacts library
    // sees the corrected display string immediately.
    let firstName = null, lastName = null;
    if (typeof b.first_name === 'string') firstName = pr.stripNotionRef(b.first_name).trim();
    if (typeof b.last_name === 'string') lastName = pr.stripNotionRef(b.last_name).trim();
    if (firstName !== null) set('first_name', firstName);
    if (lastName !== null) set('last_name', lastName);
    if (firstName !== null || lastName !== null) {
      const { rows: cur } = await db.query('SELECT first_name, last_name FROM outreach_contacts WHERE id = $1', [req.params.contactId]);
      const f = firstName !== null ? firstName : (cur[0]?.first_name || '');
      const l = lastName !== null ? lastName : (cur[0]?.last_name || '');
      set('name', `${f} ${l}`.trim());
    }
    if ('available_from' in b) set('available_from', pr.parseDate(b.available_from));
    if (Array.isArray(b.beats)) set('beats', JSON.stringify(b.beats.map((t) => String(t).trim().toLowerCase()).filter(Boolean)));
    // Allow re-pointing a journalist to a different publication right from the
    // profile — passing outlet_id (or null to clear) updates the FK. The
    // library list reads outlet via the outlet_id join, so the change shows up
    // everywhere immediately.
    if ('outlet_id' in b) set('outlet_id', b.outlet_id || null);
    if (!sets.length) return res.json({ updated: 0 });
    vals.push(req.params.contactId);
    await db.query(`UPDATE outreach_contacts SET ${sets.join(', ')} WHERE id = $${n}`, vals);
    res.json({ updated: 1 });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Hard-delete a journalist. Coverage entries pointing at them are detached
// (FK ON DELETE SET NULL) — the stories stay, the byline becomes blank.
router.delete('/contacts/:contactId', requireAdmin, async (req, res) => {
  try {
    const r = await db.query('DELETE FROM outreach_contacts WHERE id = $1', [req.params.contactId]);
    res.json({ deleted: r.rowCount || 0 });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

router.post('/contacts/:contactId/suggest-beats', async (req, res) => {
  try {
    const c = (await db.query('SELECT first_name, last_name FROM outreach_contacts WHERE id = $1', [req.params.contactId])).rows[0];
    if (!c) return res.status(404).json({ error: 'Contact not found' });
    const titles = (await db.query("SELECT story_title FROM pr_editorial_log WHERE contact_id = $1 AND story_title <> '' LIMIT 40", [req.params.contactId])).rows.map((r) => r.story_title);
    res.json({ beats: await pr.suggestBeats(`${c.first_name} ${c.last_name}`.trim(), titles) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// On-demand enrichment (the long-tail / "enrich now" path) — grounds on logged
// coverage plus any extra context (e.g. pasted bylines) the caller supplies.
router.post('/contacts/:contactId/enrich', async (req, res) => {
  try { res.json(await prEnrich.enrichContact(req.params.contactId, { extraContext: String((req.body || {}).context || '') })); }
  catch (err) { res.status(400).json({ error: err.message }); }
});

// Stale-contact archive review (admin) — contacts the overnight sweep flagged.
router.get('/archive-review', requireAdmin, async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT c.id, TRIM(CONCAT(c.first_name,' ',c.last_name)) AS name, c.email, o.name AS outlet,
              c.last_byline_check,
              (SELECT MAX(COALESCE(l.issue_date, l.request_date)) FROM pr_editorial_log l WHERE l.contact_id = c.id) AS last_coverage
         FROM outreach_contacts c LEFT JOIN pr_outlets o ON o.id = c.outlet_id
        WHERE c.archive_suggested = TRUE AND c.availability_status = 'active'
        ORDER BY c.last_byline_check DESC NULLS LAST LIMIT 200`
    );
    res.json({ items: rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
});
router.post('/contacts/:contactId/archive', async (req, res) => {
  try { await db.query("UPDATE outreach_contacts SET availability_status = 'archived', archive_suggested = FALSE WHERE id = $1", [req.params.contactId]); res.json({ archived: 1 }); }
  catch (err) { res.status(400).json({ error: err.message }); }
});
router.post('/contacts/:contactId/unarchive', async (req, res) => {
  try { await db.query("UPDATE outreach_contacts SET availability_status = 'active', archive_suggested = FALSE, last_byline_check = NOW() WHERE id = $1", [req.params.contactId]); res.json({ active: 1 }); }
  catch (err) { res.status(400).json({ error: err.message }); }
});

// Engagement nudges — fresh bylines from priority journalists to warm up.
router.get('/engagement', requireAdmin, async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT e.id, e.article_url, e.article_title, e.article_date, e.created_at,
              TRIM(CONCAT(c.first_name,' ',c.last_name)) AS name, o.name AS outlet
         FROM pr_engagement e JOIN outreach_contacts c ON c.id = e.contact_id
         LEFT JOIN pr_outlets o ON o.id = c.outlet_id
        WHERE e.status = 'new' ORDER BY e.created_at DESC LIMIT 100`
    );
    res.json({ items: rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
});
router.post('/engagement/:nudgeId/draft', async (req, res) => {
  try { res.json(await prEngage.draftNote(req.params.nudgeId)); }
  catch (err) { res.status(400).json({ error: err.message }); }
});
router.post('/engagement/:nudgeId/send', async (req, res) => {
  try {
    const b = req.body || {};
    const out = await prEngage.send(req.params.nudgeId, { subject: b.subject, body: b.body });
    if (out.error) return res.status(400).json(out);
    res.json(out);
  } catch (err) { res.status(400).json({ error: err.message }); }
});
router.post('/engagement/:nudgeId/dismiss', async (req, res) => {
  try { res.json(await prEngage.dismiss(req.params.nudgeId)); }
  catch (err) { res.status(400).json({ error: err.message }); }
});

// One list from both matchers — see services/pitchMatch.js for why both run.
// Supersedes /pitch-targets and /match-journalists, which stay until the
// screen stops calling them.
router.post('/clients/:clientId/pitch-match', async (req, res) => {
  try {
    const b = req.body || {};
    const out = await pitchMatch.combined({
      clientId: req.params.clientId,
      url: b.url,
      brief: b.brief ?? b.text,
      visibleClientIds: req.visibleClientIds ?? null,
      limit: Math.min(Number(b.limit) || 40, 100),
    });
    res.json(out);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// Targeting: "who should I pitch this story to?" — paste a release URL or brief.
router.post('/clients/:clientId/pitch-targets', async (req, res) => {
  try {
    const b = req.body || {};
    const out = await prTarget.findTargets({ clientId: req.params.clientId, url: b.url, brief: b.brief });
    if (out.error) return res.status(400).json(out);
    res.json(out);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Search the open web for journalists who fit ONE story, rather than for the
// client in general. Candidates land in the same review queue the scheduled
// scout uses, so nothing unvetted becomes a contact, and they come back in
// the response because a person is waiting on the answer.
router.post('/clients/:clientId/scout-story', async (req, res) => {
  try {
    const out = await journalistScout.scoutForStory(req.params.clientId, {
      story: (req.body && (req.body.story || req.body.brief)) || '',
      maxResults: Math.min(Number(req.body?.limit) || 20, 40),
    });
    res.json(out);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// ── Media lists ──────────────────────────────────────────────────────────────
//
// The journalists picked for one story, kept. Called a media list rather than
// a saved search because Earned already has saved searches two rows away —
// pr_coverage_searches, the coverage monitor — and one section with two
// meanings for one phrase makes "re-run the saved search" ambiguous.
//
// The query is stored so a re-run reproduces the search; the members are
// stored because who you pitched must not change retroactively when the
// database learns something afterwards, and because a re-run can only say
// what is NEW against a record of what was there before.

async function mediaListForCaller(req, res) {
  const { rows } = await db.query('SELECT * FROM media_lists WHERE id = $1', [req.params.listId]);
  if (!rows.length) { res.status(404).json({ error: 'Media list not found' }); return null; }
  try { assertClientAccess(req, rows[0].client_id); }
  catch (e) { res.status(e.status || 403).json({ error: e.message }); return null; }
  return rows[0];
}

router.get('/clients/:clientId/media-lists', async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT l.id, l.name, l.release_id, l.source_url, l.source_text, l.mode,
              l.created_by, l.last_run_at, l.run_count, l.created_at,
              COUNT(m.contact_id)::int AS member_count
         FROM media_lists l
         LEFT JOIN media_list_members m ON m.list_id = l.id
        WHERE l.client_id = $1
        GROUP BY l.id
        ORDER BY COALESCE(l.last_run_at, l.created_at) DESC`,
      [req.params.clientId]
    );
    res.json({ items: rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/clients/:clientId/media-lists', async (req, res) => {
  const client = await db.connect();
  try {
    const b = req.body || {};
    const url = String(b.source_url || '').trim().slice(0, 2000);
    const text = String(b.source_text || '').trim().slice(0, 20000);
    if (!url && !text) {
      return res.status(400).json({ error: 'Nothing to save — a list needs the story it was built from' });
    }
    const members = Array.isArray(b.members) ? b.members.slice(0, 500) : [];
    // A name the operator recognises next month. The first line of the story
    // beats "Untitled list": a list of those is a list nobody opens.
    const name = (String(b.name || '').trim() || text.split('\n')[0].trim() || url).slice(0, 200);

    await client.query('BEGIN');
    const { rows } = await client.query(
      `INSERT INTO media_lists (client_id, name, release_id, source_url, source_text, mode, created_by, last_run_at, run_count)
       VALUES ($1,$2,$3,$4,$5,$6,$7,NOW(),1) RETURNING *`,
      [req.params.clientId, name, b.release_id || null, url, text, b.mode || null, req.user?.username || null]
    );
    const list = rows[0];
    for (const [i, m] of members.entries()) {
      if (!m || !m.contact_id) continue;
      await client.query(
        `INSERT INTO media_list_members (list_id, contact_id, rank, fit, reason)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT (list_id, contact_id) DO NOTHING`,
        [list.id, m.contact_id, i + 1, m.fit ?? null, m.reason || null]
      );
    }
    await client.query('COMMIT');
    res.status(201).json({ ...list, member_count: members.length });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(400).json({ error: err.message });
  } finally {
    client.release();
  }
});

// One list and who was on it, so a re-run can mark what is new.
router.get('/media-lists/:listId', async (req, res) => {
  try {
    const list = await mediaListForCaller(req, res);
    if (!list) return;
    const { rows } = await db.query(
      // Enough to render the list without running the search again. That is
      // the whole point of saving one: opening it used to refill the boxes
      // and clear the results, so "open a past search" meant "type it out
      // again and pay for it again".
      `SELECT m.contact_id, m.rank, m.fit, m.reason, m.snapshot_at,
              TRIM(CONCAT(c.first_name,' ',c.last_name)) AS name,
              c.email, c.verification_status, o.name AS outlet, o.tier
         FROM media_list_members m
         JOIN outreach_contacts c ON c.id = m.contact_id
         LEFT JOIN pr_outlets o ON o.id = c.outlet_id
        WHERE m.list_id = $1
        ORDER BY m.rank NULLS LAST`,
      [list.id]
    );
    res.json({ ...list, members: rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Re-run: record it, and replace the snapshot only when asked to. Replacing
// it by default would erase the record of who the list held when it was last
// acted on, which is the thing "what is new since last time" compares against.
router.post('/media-lists/:listId/ran', async (req, res) => {
  const client = await db.connect();
  try {
    const list = await mediaListForCaller(req, res);
    if (!list) return;
    const members = Array.isArray(req.body?.members) ? req.body.members.slice(0, 500) : null;
    await client.query('BEGIN');
    const { rows } = await client.query(
      `UPDATE media_lists SET last_run_at = NOW(), run_count = run_count + 1, mode = COALESCE($2, mode)
        WHERE id = $1 RETURNING id, last_run_at, run_count, mode`,
      [list.id, req.body?.mode || null]
    );
    if (members) {
      await client.query('DELETE FROM media_list_members WHERE list_id = $1', [list.id]);
      for (const [i, m] of members.entries()) {
        if (!m || !m.contact_id) continue;
        await client.query(
          `INSERT INTO media_list_members (list_id, contact_id, rank, fit, reason)
           VALUES ($1,$2,$3,$4,$5) ON CONFLICT (list_id, contact_id) DO NOTHING`,
          [list.id, m.contact_id, i + 1, m.fit ?? null, m.reason || null]
        );
      }
    }
    await client.query('COMMIT');
    res.json(rows[0]);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(400).json({ error: err.message });
  } finally {
    client.release();
  }
});

router.delete('/media-lists/:listId', async (req, res) => {
  try {
    const list = await mediaListForCaller(req, res);
    if (!list) return;
    await db.query('DELETE FROM media_lists WHERE id = $1', [list.id]);
    res.json({ deleted: 1 });
  } catch (err) { res.status(400).json({ error: err.message }); }
});


// ── Thank-yous (assisted) ────────────────────────────────────────────────────
// Published pieces with a known journalist email, not yet thanked or skipped.
// Only genuinely-published coverage is thank-worthy — a Download (asset sent)
// or any earlier stage isn't a placement, so it must not trigger a thank-you.
router.get('/clients/:clientId/thank-opportunities', async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT l.id, l.story_title, l.story_url, l.issue_date, o.name AS outlet,
              TRIM(CONCAT(c.first_name,' ',c.last_name)) AS journalist
       FROM pr_editorial_log l
       JOIN outreach_contacts c ON c.id = l.contact_id
       LEFT JOIN pr_outlets o ON o.id = l.outlet_id
       WHERE l.client_id = $1 AND l.status = 'published'
         AND c.email <> '' AND c.email NOT LIKE '%@import.local'
         AND NOT EXISTS (SELECT 1 FROM pr_sent_thanks s WHERE s.editorial_log_id = l.id)
         AND NOT EXISTS (SELECT 1 FROM pr_thank_feedback f WHERE f.editorial_log_id = l.id AND f.decision = 'rejected')
       ORDER BY COALESCE(l.issue_date, l.created_at) DESC LIMIT 100`,
      [req.params.clientId]
    );
    res.json({ items: rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/editorial-log/:id/thank-draft', async (req, res) => {
  try { res.json(await prThanks.draftForEntry(req.params.id)); }
  catch (err) { res.status(400).json({ error: err.message }); }
});

router.post('/editorial-log/:id/thank-send', async (req, res) => {
  try {
    const row = (await db.query(
      `SELECT l.contact_id, TRIM(CONCAT(c.first_name,' ',c.last_name)) AS name, c.email
       FROM pr_editorial_log l JOIN outreach_contacts c ON c.id = l.contact_id WHERE l.id = $1`, [req.params.id]
    )).rows[0];
    if (!row) return res.status(400).json({ error: 'No journalist linked.' });
    const to = row.email && !/@import\.local$/.test(row.email) ? row.email : '';
    const b = req.body || {};
    const result = await prThanks.deliver({
      entryId: req.params.id, contactId: row.contact_id, to, name: row.name,
      subject: b.subject, body: b.body, tone: b.tone, confidence: b.confidence,
      decision: b.edited ? 'edited' : 'approved', userId: req.user && req.user.id,
    });
    if (result.error) return res.status(400).json(result);
    res.json(result);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

router.post('/editorial-log/:id/thank-skip', async (req, res) => {
  try {
    const row = (await db.query('SELECT contact_id FROM pr_editorial_log WHERE id = $1', [req.params.id])).rows[0];
    res.json(await prThanks.skip({ entryId: req.params.id, contactId: row && row.contact_id, userId: req.user && req.user.id }));
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Auto-send trust ramp: per-client stage + the approve/edit/reject track record.
router.get('/clients/:clientId/thank-settings', async (req, res) => {
  try {
    const { rows } = await db.query('SELECT thank_stage FROM pr_client_settings WHERE client_id = $1', [req.params.clientId]);
    res.json({ thank_stage: (rows[0] && rows[0].thank_stage) || 'assist', stages: prThanks.STAGES, record: await prThanks.trackRecord(req.params.clientId) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.patch('/clients/:clientId/thank-settings', async (req, res) => {
  try {
    const stage = ['assist', 'supervised', 'auto'].includes(req.body.thank_stage) ? req.body.thank_stage : 'assist';
    await pr.ensureClientToken(req.params.clientId); // guarantees a settings row
    await db.query('UPDATE pr_client_settings SET thank_stage = $1 WHERE client_id = $2', [stage, req.params.clientId]);
    res.json({ updated: 1, thank_stage: stage });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// ── Press-release authoring + sign-off ───────────────────────────────────────
const PR_STATUSES = ['draft', 'in_review', 'approved', 'sent'];

router.get('/clients/:clientId/press-releases', async (req, res) => {
  try {
    const { rows } = await db.query(
      'SELECT id, title, brand, status, review_token, approved_at, created_at, is_example FROM pr_press_releases WHERE client_id = $1 ORDER BY created_at DESC',
      [req.params.clientId]
    );
    res.json({ items: rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/clients/:clientId/press-releases', async (req, res) => {
  try {
    const b = req.body || {};
    const { rows } = await db.query(
      `INSERT INTO pr_press_releases (client_id, title, brand, angle, key_facts)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [req.params.clientId, String(b.title || '').slice(0, 500), String(b.brand || '').slice(0, 120), b.angle || '', b.key_facts || '']
    );
    res.status(201).json(rows[0]);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

router.get('/press-releases/:prId', async (req, res) => {
  try {
    const { rows } = await db.query('SELECT * FROM pr_press_releases WHERE id = $1', [req.params.prId]);
    res.json(rows[0]);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.patch('/press-releases/:prId', async (req, res) => {
  try {
    const b = req.body || {};
    const sets = []; const vals = []; let n = 1;
    const set = (col, v) => { sets.push(`${col} = $${n++}`); vals.push(v); };
    if (typeof b.title === 'string') set('title', b.title.slice(0, 500));
    if (typeof b.brand === 'string') set('brand', b.brand.slice(0, 120));
    if (typeof b.angle === 'string') set('angle', b.angle);
    if (typeof b.key_facts === 'string') set('key_facts', b.key_facts);
    if (typeof b.body_html === 'string') set('body_html', b.body_html);
    if (b.brief_json && typeof b.brief_json === 'object') set('brief_json', JSON.stringify(b.brief_json));
    if (typeof b.url === 'string') set('url', b.url.slice(0, 1000));
    if ('embargo_at' in b) set('embargo_at', b.embargo_at || null);
    if (PR_STATUSES.includes(b.status)) set('status', b.status);
    if (!sets.length) return res.json({ updated: 0 });
    vals.push(req.params.prId);
    await db.query(`UPDATE pr_press_releases SET ${sets.join(', ')} WHERE id = $${n}`, vals);
    // Re-read the release with the same analyser the editor runs live, so the
    // stored figure is the server's own and not something a browser asserted.
    if (typeof b.body_html === 'string' || b.brief_json) {
      try {
        const cur = (await db.query('SELECT body_html, brief_json, brand FROM pr_press_releases WHERE id = $1', [req.params.prId])).rows[0];
        const reading = await humanity.analyse(cur?.body_html, cur?.brief_json, { names: [cur?.brand] });
        if (reading) {
          await db.query(
            'UPDATE pr_press_releases SET humanity_json = $1, humanity_checked_at = NOW() WHERE id = $2',
            [JSON.stringify(reading), req.params.prId]
          );
        }
      } catch (e) { console.warn('[pr] humanity re-read failed:', e.message); }
    }
    // Going to review (or beyond) needs a token for the client approval link.
    if (['in_review', 'approved', 'sent'].includes(b.status)) await prPress.ensureReviewToken(req.params.prId);
    const { rows } = await db.query('SELECT * FROM pr_press_releases WHERE id = $1', [req.params.prId]);
    res.json(rows[0]);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

router.delete('/press-releases/:prId', async (req, res) => {
  try { await db.query('DELETE FROM pr_press_releases WHERE id = $1', [req.params.prId]); res.json({ deleted: 1 }); }
  catch (err) { res.status(400).json({ error: err.message }); }
});

router.post('/press-releases/:prId/draft', async (req, res) => {
  try {
    const p = (await db.query('SELECT p.title, p.angle, p.key_facts, cl.name AS client FROM pr_press_releases p JOIN clients cl ON cl.id = p.client_id WHERE p.id = $1', [req.params.prId])).rows[0];
    const d = await prPress.draftBody({ title: p.title, client: p.client, angle: p.angle, key_facts: p.key_facts });
    if (d.error) return res.status(400).json(d);
    await db.query('UPDATE pr_press_releases SET body_html = $1 WHERE id = $2', [d.body_html, req.params.prId]);
    res.json({ body_html: d.body_html });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// The editorial standard itself, as the designed PDF. Served from the repo
// checkout the backend already runs from, so there is one copy of the file.
router.get('/editorial-standard.pdf', async (_req, res) => {
  const file = require('path').join(__dirname, '..', '..', '..', '..', '..',
    'docs', 'editorial', 'october-human-writing-standard.pdf');
  res.sendFile(file, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline; filename="october-human-writing-standard.pdf"',
    },
  }, (err) => {
    if (err && !res.headersSent) res.status(404).json({ error: 'Standard not found on this deploy.' });
  });
});

// Build the reporting checklist. Replaces drafting the prose: it returns slots
// and the questions that fill them, never sentences. One Claude call, on this
// button only, billed to the "press_writing" task budget.
router.post('/press-releases/:prId/brief', async (req, res) => {
  try {
    const p = (await db.query(
      'SELECT p.*, cl.name AS client FROM pr_press_releases p JOIN clients cl ON cl.id = p.client_id WHERE p.id = $1',
      [req.params.prId]
    )).rows[0];
    if (!p) return res.status(404).json({ error: 'Press release not found' });
    const brief = await pressBrief.build({
      clientId: p.client_id, title: p.title, brand: p.brand || p.client,
      angle: p.angle, keyFacts: p.key_facts,
    });
    await db.query('UPDATE pr_press_releases SET brief_json = $1 WHERE id = $2',
      [JSON.stringify(brief), req.params.prId]);
    res.json(brief);
  } catch (err) {
    // A task budget that has run out is not an error in the code; say so plainly.
    res.status(err.status || 400).json({ error: err.message, code: err.code || null });
  }
});

// The one semantic pass: which claims are unsupported, which moves are unmade.
// Explicit button, never on typing, and it never blocks a save.
router.post('/press-releases/:prId/check-claims', async (req, res) => {
  try {
    const p = (await db.query('SELECT * FROM pr_press_releases WHERE id = $1', [req.params.prId])).rows[0];
    if (!p) return res.status(404).json({ error: 'Press release not found' });
    res.json(await pressBrief.checkClaims({
      clientId: p.client_id, bodyHtml: p.body_html, brief: p.brief_json,
    }));
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message, code: err.code || null });
  }
});

// What the two AI buttons on this page have left to spend this month. Shown
// next to them so the cost is never a surprise.
/**
 * Run the detector over one release, on an explicit press.
 *
 * The honest reason this exists, recorded so it is not re-litigated: Corbel's own
 * checker reads the visible tells and the specificity, and a trained classifier
 * reads a learned style space. On one real release the two said 94 and 82% AI.
 * Until the bench says whether they move together, the second number is worth
 * having beside the first rather than instead of it.
 *
 * Never automatic, and never re-billed for text it has already seen.
 */
router.post('/press-releases/:prId/detect', requireAdmin, async (req, res) => {
  const { rows } = await db.query(
    'SELECT id, body_html, brand, pangram_json, pangram_checked_at FROM pr_press_releases WHERE id = $1',
    [req.params.prId]
  );
  const row = rows[0];
  if (!row) return res.status(404).json({ error: 'Release not found' });

  // Entities decoded, not just tags stripped — see humanity.toText().
  const text = await humanity.toText(row.body_html);
  if (!text) return res.status(400).json({ error: 'Nothing written yet.' });
  const fp = pangram.fingerprint(text);

  if (row.pangram_checked_at && row.pangram_json?.fingerprint === fp) {
    return res.json({
      pangram_pct: row.pangram_json.pct ?? null,
      pangram_checked_at: row.pangram_checked_at,
      cached: true,
    });
  }

  try {
    const result = await pangram.detect(text);
    // The Corbel reading is stored alongside, so the pair is captured at the
    // moment both were true rather than reconstructed later from a body that
    // has since been edited.
    const own = await humanity.analyse(row.body_html, {}, { names: [row.brand] });
    const stored = {
      ...result.raw,
      // The documented breakdown, read out so nothing downstream has to know
      // the provider's field names.
      pct: result.pct,
      pct_assisted: result.pct_assisted,
      pct_human: result.pct_human,
      headline: result.headline,
      verdict: result.verdict,
      version: result.version,
      // Segment labels with character offsets. This is what the dashboard
      // highlights, and what a fourth layer over the document would paint.
      windows: result.windows,
      segments_ai: result.segments_ai,
      segments_human: result.segments_human,
      task_id: result.task_id,
      model: result.model,
      fingerprint: fp,
      words: result.words,
      own_score: own?.human_score ?? null,
      own_density: own?.density ?? null,
    };
    await db.query(
      `UPDATE pr_press_releases
          SET pangram_pct = $1, pangram_json = $2, pangram_checked_at = NOW()
        WHERE id = $3`,
      [result.pct, JSON.stringify(stored), row.id]
    );
    // When the percentage could not be located, hand the raw response back so it
    // can be read on screen and sent on. The field names below were taken from
    // the public pricing page, not from a live response, because this was built
    // in an environment that cannot reach pangram.com. A blank number with the
    // body attached is diagnosable in a minute; a blank number alone is not.
    res.json({
      pangram_pct: result.pct,
      headline: result.headline,
      verdict: result.verdict,
      windows: result.windows.length,
      cost_usd: result.cost_usd,
      words: result.words,
      cached: false,
      ...(result.pct == null ? { unparsed: result.raw } : {}),
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message, code: err.code });
  }
});

/**
 * What the detector actually sent back, in full.
 *
 * Worth having on screen permanently rather than only when parsing fails. The
 * percentage on the panel is one field out of a response that may also carry a
 * verdict, a composition breakdown, and per-sentence scores — and a single
 * number with no provenance is exactly the kind of figure that gets trusted
 * further than it deserves.
 */
router.get('/press-releases/:prId/detector-detail', requireAdmin, async (req, res) => {
  const { rows } = await db.query(
    'SELECT pangram_json, pangram_pct, pangram_checked_at FROM pr_press_releases WHERE id = $1',
    [req.params.prId]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Release not found' });
  const stored = rows[0].pangram_json || null;
  res.json({
    pct: rows[0].pangram_pct == null ? null : Number(rows[0].pangram_pct),
    checked_at: rows[0].pangram_checked_at,
    // Named separately because it decides whether the document can be
    // highlighted segment by segment or only scored as a whole. The field is
    // `windows` on the documented API; an earlier `segments` shape came from the
    // legacy host and never carried any.
    has_segments: !!(stored?.windows?.length),
    segment_count: stored?.windows?.length || 0,
    raw: stored,
  });
});

/**
 * Prove the detector endpoint before spending anything on it.
 *
 * GET /models is free and entitlement-aware, so a 200 here confirms the base
 * URL, the key and the account in one call. This exists because the first
 * integration went to a guessed host that answered confidently and wrongly for
 * several rounds, and a free probe would have caught it in one.
 */
router.get('/detector-connection', requireAdmin, async (req, res) => {
  try {
    const r = await pangram.models();
    res.json({ ok: true, base: r.base, models: r.models });
  } catch (err) {
    res.status(err.status || 500).json({ ok: false, error: err.message, code: err.code });
  }
});

/** What a detector run on this release would cost, before anything is pressed. */
router.get('/press-releases/:prId/detect-quote', requireAdmin, async (req, res) => {
  const { rows } = await db.query('SELECT body_html FROM pr_press_releases WHERE id = $1', [req.params.prId]);
  if (!rows[0]) return res.status(404).json({ error: 'Release not found' });
  const text = await humanity.toText(rows[0].body_html);
  res.json({
    configured: await pangram.configured(),
    words: pangram.wordCount(text),
    cost_usd: pangram.estimateUsd(text),
  });
});

router.get('/press-release-budget', async (req, res) => {
  try {
    const b = await budget.getTaskBudget(pressBrief.TASK);
    if (!b) return res.json({ configured: false });
    const spent = await budget.taskSpendUsd(pressBrief.TASK, { features: b.features });
    res.json({
      configured: true, label: b.label, enabled: b.enabled,
      cap_usd: b.monthly_cap_usd, spent_usd: +spent.toFixed(2),
      remaining_usd: b.monthly_cap_usd == null ? null : +(b.monthly_cap_usd - spent).toFixed(2),
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Hand a finished release to distribution: spin up the outreach press_release
// campaign, seeded from the authored body, and link it back. Idempotent —
// returns the existing campaign if one already exists.
//
// The gate here used to be `status IN ('approved','sent')`, and the only thing
// that sets 'approved' is a client clicking approve on the public review link
// (services/prPress.approveByToken, reached from routes/prPortal). There has
// never been an agency-side approve control. Meanwhile the editor's button had
// already been re-gated on whether the reporting is done — its own comment says
// "the pitch gate used to be 'a client approved it'. It is now 'the reporting
// is done'" — and the backend was never told. So a release Daniel wrote and
// finished showed an enabled button that answered 400: the only way past it was
// to send the client a review link and wait.
//
// The reporting check is the real gate and it lives in the editor, where the
// writer can see what is missing. What has to be true here is only that there
// is something to send.
//
// The client review flow still exists and still works; it is a step you can
// take, not a lock on your own work.
router.post('/press-releases/:prId/create-campaign', async (req, res) => {
  try {
    const p = (await db.query('SELECT * FROM pr_press_releases WHERE id = $1', [req.params.prId])).rows[0];
    if (!p) return res.status(404).json({ error: 'Press release not found' });
    if (p.campaign_id) return res.json({ campaign_id: p.campaign_id, existing: true });
    if (!p.body_html) return res.status(400).json({ error: 'Draft the release body first.' });
    const created = await pressRelease.createReleaseWithCampaign(p.client_id, { title: p.title || 'Press release', body_html: p.body_html, boilerplate: p.brand || null });
    await db.query('UPDATE pr_press_releases SET campaign_id = $1 WHERE id = $2', [created.campaign_id, p.id]);
    res.status(201).json({ campaign_id: created.campaign_id });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Branded, client-facing PDF of the whole Earned (PR) Overview.
router.get('/clients/:clientId/overview-report.pdf', async (req, res) => {
  try {
    const days = Math.min(parseInt(req.query.days) || 90, 365);
    await overviewReport.sendReport(res, {
      clientId: req.params.clientId, report: earnedOverviewReport, days,
      slugPrefix: 'earned-overview', feature: 'earned_overview_report',
      emptyMsg: 'No coverage tracked yet — log some editorial coverage first, then export.',
    });
  } catch (err) {
    console.error('[earned-overview] report failed:', err);
    res.status(err.status || 500).json({ error: err.message });
  }
});

module.exports = router;
