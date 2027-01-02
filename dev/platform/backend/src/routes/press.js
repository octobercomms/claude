// Press-release outreach routes. Mounted under /api/press. Re-uses
// outreach_contacts + outreach_campaigns + outreach_sends so the
// journalist sends and follow-ups appear in the existing sending
// machinery (inbox replies, unsubscribe handling, dashboard counts).

const express = require('express');
const pool = require('../db');
const { authenticate } = require('../middleware/auth');
const { loadVisibleClientIds, requireClientAccess, assertClientAccess } = require('../middleware/clientAccess');
const pressRelease = require('../services/pressRelease');
const outreachSender = require('../services/outreachSender');
const users = require('../services/users');

const router = express.Router();
router.use(authenticate);
router.use(loadVisibleClientIds);
router.use(requireClientAccess({ paramNames: ['clientId'] }));

// Press release UUIDs resolve to a client; refuse cross-tenant access.
router.param('id', async (req, res, next, id) => {
  try {
    if (req.path.startsWith('/releases/')) {
      const { rows } = await pool.query('SELECT client_id FROM outreach_press_releases WHERE id = $1', [id]);
      if (rows.length && !users.canAccessClient(req.visibleClientIds, rows[0].client_id)) {
        return res.status(403).json({ error: 'Not authorised for this client' });
      }
    }
    next();
  } catch (err) { next(err); }
});

// Audience UUIDs resolve to a client through their campaign. The :id guard above
// only covers /releases/ paths, so without this an audience id would be an
// unguarded cross-tenant handle.
router.param('segId', async (req, res, next, id) => {
  try {
    const { rows } = await pool.query(
      `SELECT c.client_id FROM outreach_campaign_segments s
         JOIN outreach_campaigns c ON c.id = s.campaign_id
        WHERE s.id = $1`,
      [id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Audience not found' });
    if (!users.canAccessClient(req.visibleClientIds, rows[0].client_id)) {
      return res.status(403).json({ error: 'Not authorised for this client' });
    }
    req.segmentClientId = rows[0].client_id;
    next();
  } catch (err) { next(err); }
});

// Fetch a downloadfor.press URL (or any public press page) and return
// the parsed shape. Doesn't persist — the AM previews first, then
// clicks Save to write a row.

// Contacts excluded from sends for a client, or held back from one release.
// Used by the audience pickers (so an excluded journalist is never offered)
// and at queue time (so their sends are never created). The dispatch gate in
// scheduler.js re-checks both independently; that is the authoritative stop,
// because it also catches an exclusion added after the queue was built.
/** Ids to hold back from a release: the client's permanent exclusions plus this release's own. */
async function excludedIdsForRelease(release) {
  const out = new Set((release.excluded_contacts || []).map(String));
  if (release.client_id) {
    const { rows } = await pool.query(
      'SELECT contact_id FROM outreach_contact_clients WHERE client_id = $1 AND excluded_at IS NOT NULL',
      [release.client_id]
    );
    for (const r of rows) out.add(String(r.contact_id));
  }
  return out;
}

router.post('/parse', async (req, res) => {
  const { url } = req.body || {};
  if (!url) return res.status(400).json({ error: 'url required' });
  try {
    const parsed = await pressRelease.fetchAndParse(url);
    res.json(parsed);
  } catch (err) {
    console.error('[press] parse failed:', err.message);
    res.status(502).json({ error: err.message });
  }
});

// Create both a press_release row AND its backing campaign in one shot.
// The campaign is what the AM sees in the Campaigns tab; the
// press_release row holds the parsed content. Status defaults to
// 'draft' so the release appears in the list but isn't sent yet.
router.post('/clients/:clientId/releases', async (req, res) => {
  const { source_url, title, dateline, body_html, images, contact_block, boilerplate, embargo_at, fetched_at } = req.body || {};
  if (!title || !body_html) return res.status(400).json({ error: 'title and body_html required' });
  const dbClient = await pool.connect();
  try {
    await dbClient.query('BEGIN');
    const { rows: campaignRows } = await dbClient.query(
      `INSERT INTO outreach_campaigns (client_id, name, kind, status, audience_description)
       VALUES ($1, $2, 'press_release', 'draft', $3) RETURNING *`,
      [req.params.clientId, `Press: ${title}`.slice(0, 250), 'Press release distribution']
    );
    const campaign = campaignRows[0];

    const { rows } = await dbClient.query(
      `INSERT INTO outreach_press_releases
         (client_id, title, body, summary, source_url, dateline, body_html, images, contact_block, boilerplate, embargo_at, fetched_at, campaign_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING *`,
      [
        req.params.clientId, title,
        body_html.replace(/<[^>]+>/g, ' '),
        (body_html.replace(/<[^>]+>/g, ' ').slice(0, 280)),
        source_url || null, dateline || null, body_html,
        JSON.stringify(images || []),
        contact_block || null, boilerplate || null,
        embargo_at || null, fetched_at || new Date().toISOString(),
        campaign.id,
      ]
    );

    // Standard four-step sequence (release + 3 follow-ups). Sequence
    // body uses sentinels — the sender substitutes Claude's cached
    // pitch / follow-up at send time, keyed by recipient.
    const offsets = [0, 5, 10, 16];
    for (let i = 0; i < offsets.length; i++) {
      await dbClient.query(
        `INSERT INTO outreach_sequences (campaign_id, step_number, subject, body, delay_days)
         VALUES ($1, $2, $3, $4, $5)`,
        [campaign.id, i + 1,
         i === 0 ? title : `Follow-up ${i}: ${title}`.slice(0, 250),
         i === 0 ? '__press_release__' : `__press_followup_${i}__`,
         offsets[i]]
      );
    }
    await dbClient.query('COMMIT');
    // Seed intelligent, distinct subject lines from the release BEFORE returning,
    // so the campaign lands fully built (subjects ready). Tolerant — a failure
    // just leaves the title defaults; the campaign is already saved.
    try { await pressRelease.applyGeneratedSubjects(rows[0].id); }
    catch (e) { console.warn('[press] subject seed failed:', e.message); }
    res.status(201).json({ ...rows[0], campaign_id: campaign.id });
  } catch (err) {
    await dbClient.query('ROLLBACK');
    res.status(500).json({ error: err.message });
  } finally {
    dbClient.release();
  }
});

// Re-fetch + re-parse a release from its source URL, updating the stored body,
// boilerplate, images and dateline in place. Lets an existing campaign pick up
// parser improvements (e.g. the mobile/desktop de-duplication) without losing
// its audience, subjects or edits.
router.post('/releases/:id/refetch', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM outreach_press_releases WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Press release not found' });
    const release = rows[0];
    assertClientAccess(req, release.client_id);
    if (!release.source_url) return res.status(400).json({ error: 'This release has no source URL to re-fetch.' });
    const parsed = await pressRelease.fetchAndParse(release.source_url);
    await pool.query(
      `UPDATE outreach_press_releases
          SET body_html = $1, body = $2, summary = $3, boilerplate = $4, images = $5,
              dateline = COALESCE($6, dateline), contact_block = COALESCE($7, contact_block), fetched_at = NOW()
        WHERE id = $8`,
      [parsed.body_html, (parsed.body_html || '').replace(/<[^>]+>/g, ' '),
       (parsed.summary || '').slice(0, 280), parsed.boilerplate || null,
       JSON.stringify(parsed.images || []), parsed.dateline || null,
       parsed.contact_block || null, req.params.id]
    );
    res.json({ ok: true, images: parsed.images?.length || 0 });
  } catch (err) {
    console.error('[press] refetch failed:', err.message);
    res.status(502).json({ error: err.message });
  }
});

// Resolve a press release by its backing campaign id — used by the
// Campaigns tab when the AM clicks a press_release campaign.
router.get('/campaigns/:id/release', async (req, res) => {
  try {
    // Include the step-1 subject so the campaign detail UI can render it
    // in an editable input. Defaults to release.title at creation time.
    const { rows } = await pool.query(
      `SELECT pr.*, cl.press_signature, (
         SELECT subject FROM outreach_sequences
          WHERE campaign_id = pr.campaign_id AND step_number = 1
        ) AS subject
         FROM outreach_press_releases pr
         JOIN outreach_campaigns c ON c.id = pr.campaign_id
         JOIN clients cl ON cl.id = pr.client_id
        WHERE pr.campaign_id = $1`,
      [req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Press release not found for this campaign' });
    if (!users.canAccessClient(req.visibleClientIds, rows[0].client_id)) {
      return res.status(403).json({ error: 'Not authorised for this client' });
    }
    // Include every step (subject + timing) so the UI can render + edit all four.
    const { rows: steps } = await pool.query(
      'SELECT step_number, subject, delay_days FROM outreach_sequences WHERE campaign_id = $1 ORDER BY step_number',
      [req.params.id]
    );
    res.json({ ...rows[0], steps });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Run the media-database research sweep on demand (the weekly cron does this
// automatically). Keeps the journalist DB fresh — moves applied, quiet contacts
// flagged for archiving.
router.post('/media/sweep', async (req, res) => {
  try {
    const out = await require('../services/pressMediaResearch').sweep({
      limit: Math.min(parseInt(req.body?.limit, 10) || 15, 40),
      log: (m) => console.log('[press]', m),
    });
    res.json(out);
  } catch (err) { res.status(502).json({ error: err.message }); }
});

// One-paste autopilot — Claude reads the story + client brief and picks the
// AUDIENCE SEGMENTS (tags) that fit, so the list scales to hundreds/thousands.
// Returns the suggested tags; the UI resolves them to real recipients.
router.post('/releases/:id/autopilot', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT client_id FROM outreach_press_releases WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Press release not found' });
    assertClientAccess(req, rows[0].client_id);
    const out = await require('../services/pressAutopilot').suggestTags({ releaseId: req.params.id });
    res.json(out);
  } catch (err) {
    console.error('[press] autopilot failed:', err.message);
    res.status(502).json({ error: err.message });
  }
});

// All audience tags in the media library, with journalist counts — the chips the
// AM clicks to build a list. Global (kind media/industry, contactable).
router.get('/tags', async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT t AS tag, COUNT(*)::int AS count
         FROM outreach_contacts c CROSS JOIN LATERAL UNNEST(c.tags) t
        WHERE c.kind = 'media' AND c.email IS NOT NULL AND c.email <> ''
          AND (c.status IS NULL OR c.status <> 'do_not_contact') AND c.bounced_at IS NULL
        GROUP BY t ORDER BY count DESC, t ASC LIMIT 300`
    );
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Resolve selected tags → the recipients (ANY-of / overlap). Returns the total,
// every matching contact id (for send), and a sample for display.
router.get('/audience', async (req, res) => {
  const tags = String(req.query.tags || '').split(',').map(t => t.trim()).filter(Boolean);
  if (!tags.length) return res.json({ total: 0, ids: [], sample: [], excluded: 0 });
  // Optional: apply this release's country exclusions, so the number the picker
  // shows is the number that will send. The dispatch gate enforces them either
  // way; without a release id we cannot know them, and the response says so
  // rather than implying the list is filtered.
  const releaseId = String(req.query.release_id || '').trim() || null;
  let countryRules = { countries: [], policy: 'send' };
  if (releaseId) {
    const { rows: rr } = await pool.query(
      'SELECT excluded_countries, unknown_country_policy FROM outreach_press_releases WHERE id = $1',
      [releaseId]
    );
    if (rr.length) {
      countryRules = {
        countries: rr[0].excluded_countries || [],
        policy: rr[0].unknown_country_policy || 'send',
      };
    }
  }
  // client_id is optional so the endpoint keeps working for callers that don't
  // pass it, but without it we cannot know the client's permanent exclusions,
  // so the response says so rather than implying the list is filtered.
  const clientId = String(req.query.client_id || '').trim() || null;
  try {
    const countrySql = require('../services/contactCountry')
      .excludedByCountrySql('c', '$3::text[]', '$4::text');
    const { rows } = await pool.query(
      `SELECT id, name, email, company, contact_type, tags, country, country_source
         FROM outreach_contacts c
        WHERE c.kind = 'media' AND c.email IS NOT NULL AND c.email <> ''
          AND (c.status IS NULL OR c.status <> 'do_not_contact') AND c.bounced_at IS NULL
          AND c.tags && $1::text[]
          AND ($2::uuid IS NULL OR NOT EXISTS (
                SELECT 1 FROM outreach_contact_clients occ
                 WHERE occ.contact_id = c.id AND occ.client_id = $2::uuid
                   AND occ.excluded_at IS NOT NULL))
          AND NOT ${countrySql}
        ORDER BY c.name LIMIT 20000`,
      [tags, clientId, countryRules.countries, countryRules.policy]
    );
    // How many the country rules removed, and how many of those were held back
    // only because their country is unknown — the number that tells the operator
    // whether 'hold unknowns' is costing them real reach.
    let countryExcluded = 0; let unknownHeld = 0;
    if (countryRules.countries.length) {
      const { rows: ce } = await pool.query(
        `SELECT COUNT(*)::int AS n,
                COUNT(*) FILTER (WHERE c.country IS NULL)::int AS unknown
           FROM outreach_contacts c
          WHERE c.kind = 'media' AND c.email IS NOT NULL AND c.email <> ''
            AND (c.status IS NULL OR c.status <> 'do_not_contact') AND c.bounced_at IS NULL
            AND c.tags && $1::text[]
            AND ${require('../services/contactCountry').excludedByCountrySql('c', '$2::text[]', '$3::text')}`,
        [tags, countryRules.countries, countryRules.policy]
      );
      countryExcluded = ce[0]?.n || 0;
      unknownHeld = ce[0]?.unknown || 0;
    }
    // How many the exclusion list removed, so the UI can say "12 held back"
    // rather than silently showing a shorter list.
    let excluded = 0;
    if (clientId) {
      const { rows: ex } = await pool.query(
        `SELECT COUNT(*)::int AS n FROM outreach_contacts c
           JOIN outreach_contact_clients occ ON occ.contact_id = c.id AND occ.client_id = $2::uuid
          WHERE c.kind = 'media' AND c.email IS NOT NULL AND c.email <> ''
            AND (c.status IS NULL OR c.status <> 'do_not_contact') AND c.bounced_at IS NULL
            AND c.tags && $1::text[] AND occ.excluded_at IS NOT NULL`,
        [tags, clientId]
      );
      excluded = ex[0]?.n || 0;
    }
    res.json({
      total: rows.length, ids: rows.map(r => r.id), sample: rows.slice(0, 200),
      excluded, exclusions_applied: !!clientId,
      country_excluded: countryExcluded,
      country_unknown_held: unknownHeld,
      country_rules_applied: !!releaseId,
      excluded_countries: countryRules.countries,
      unknown_country_policy: countryRules.policy,
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Paste-and-sort import — Claude extracts contacts from whatever's pasted,
// dedupes/merges into the media library, and attaches them to this client (and
// the campaign, if given). Returns a summary the UI can show + undo from.
router.post('/clients/:clientId/import-smart', async (req, res) => {
  const text = (req.body?.text || '').trim();
  if (!text) return res.status(400).json({ error: 'Paste some names to sort.' });
  try {
    const out = await require('../services/pressImport').smartImport({
      text, clientId: req.params.clientId, campaignId: req.body?.campaign_id || null,
    });
    res.json(out);
  } catch (err) {
    console.error('[press] smart import failed:', err.message);
    // 422 is the importer saying "I read it and there were no contacts in it",
    // which is the operator's problem to fix (wrong file, no email column), not
    // an upstream failure. Anything else is ours.
    res.status(err.status === 422 ? 422 : 502).json({ error: err.message });
  }
});

// Global journalist search — draw the audience from the WHOLE media library, not
// just contacts already attached to this client (Daniel's #15). Filters: free
// text (name/outlet/email), tag, beat, location, outlet. Excludes suppressed /
// bounced / emailless. The send route auto-attaches whoever is picked.
router.get('/journalists', async (req, res) => {
  const { search, tag, beat, outlet, location, country } = req.query;
  const where = [
    `oc.kind = 'media'`,
    `oc.email IS NOT NULL AND oc.email <> ''`,
    `(oc.status IS NULL OR oc.status <> 'do_not_contact')`,
    `oc.bounced_at IS NULL`,
  ];
  const params = [];
  const like = (v) => { params.push(`%${v}%`); return `$${params.length}`; };
  if (search) { const p = like(search); where.push(`(oc.name ILIKE ${p} OR oc.email ILIKE ${p} OR oc.company ILIKE ${p})`); }
  if (tag) { params.push(tag); where.push(`$${params.length} = ANY(oc.tags)`); }
  if (beat) { where.push(`oc.contact_type ILIKE ${like(beat)}`); }
  if (location) { where.push(`oc.location ILIKE ${like(location)}`); }
  if (outlet) { where.push(`oc.company ILIKE ${like(outlet)}`); }
  // Country is an exact match on the normalised value, not a LIKE: the whole
  // point of the column is that "UK" and "United Kingdom" are one value, so a
  // fuzzy match would reintroduce the ambiguity it exists to remove. '__unknown'
  // asks for the contacts with no country, which is how the operator finds the
  // gap a country filter cannot cover.
  if (country) {
    if (country === '__unknown') where.push('oc.country IS NULL');
    else { params.push(country); where.push(`oc.country = $${params.length}`); }
  }
  try {
    const { rows } = await pool.query(
      `SELECT oc.id, oc.name, oc.email, oc.company, oc.contact_type, oc.title, oc.location,
              oc.tags, oc.country, oc.country_source
         FROM outreach_contacts oc
        WHERE ${where.join(' AND ')}
        ORDER BY oc.name LIMIT 300`,
      params
    );
    res.json({ items: rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/clients/:clientId/releases', async (req, res) => {
  try {
    // List with each campaign's live status (active/paused) and a lightweight
    // stat roll-up (first-email sent/total, distinct opens & clicks), so the
    // campaigns list can show a pause chip and click-to-expand stats without a
    // second round-trip per row. Follow-up steps are excluded from sent/total
    // so the numbers reflect the actual send-out, not the scheduled queue.
    const { rows } = await pool.query(
      `SELECT pr.*,
              c.status AS campaign_status,
              COALESCE(st.sent, 0)         AS stat_sent,
              COALESCE(st.first_total, 0)  AS stat_first_total,
              COALESCE(st.pending, 0)      AS stat_pending,
              COALESCE(st.failed, 0)       AS stat_failed,
              COALESCE(st.opened, 0)       AS stat_opened,
              COALESCE(st.clicked, 0)      AS stat_clicked
         FROM outreach_press_releases pr
         LEFT JOIN outreach_campaigns c ON c.id = pr.campaign_id
         LEFT JOIN LATERAL (
           SELECT
             COUNT(*) FILTER (WHERE s.status = 'sent' AND COALESCE(seq.step_number,1) <= 1)::int                       AS sent,
             COUNT(*) FILTER (WHERE COALESCE(seq.step_number,1) <= 1)::int                                             AS first_total,
             COUNT(*) FILTER (WHERE s.status IN ('pending','sending') AND COALESCE(seq.step_number,1) <= 1)::int       AS pending,
             COUNT(*) FILTER (WHERE s.status = 'failed' AND COALESCE(seq.step_number,1) <= 1)::int                     AS failed,
             COUNT(DISTINCT s.contact_id) FILTER (WHERE s.opened_at IS NOT NULL)::int                                  AS opened,
             (SELECT COUNT(DISTINCT s2.contact_id) FROM outreach_clicks cl
                JOIN outreach_sends s2 ON s2.id = cl.send_id
               WHERE s2.campaign_id = pr.campaign_id)::int                                                             AS clicked
           FROM outreach_sends s
           LEFT JOIN outreach_sequences seq ON seq.id = s.sequence_id
          WHERE s.campaign_id = pr.campaign_id
         ) st ON TRUE
        WHERE pr.client_id = $1
        ORDER BY pr.created_at DESC
        LIMIT 50`,
      [req.params.clientId]
    );
    // Estimated time to finish the first-email send-out, from the paced cron
    // cadence (scheduler.js sends OUTREACH_BATCH emails every OUTREACH_INTERVAL
    // minutes across the whole platform). It's an upper-bound estimate — other
    // active campaigns share the same batch — so the UI shows it as "~". Only
    // meaningful while the campaign is actively draining.
    const OUTREACH_BATCH = 100, OUTREACH_INTERVAL_MIN = 3; // keep in sync with scheduler.js
    const perMinute = OUTREACH_BATCH / OUTREACH_INTERVAL_MIN; // ~33/min = 2,000/hr
    const enriched = rows.map(r => ({
      ...r,
      stat_eta_seconds: (r.campaign_status === 'active' && r.stat_pending > 0)
        ? Math.round((r.stat_pending / perMinute) * 60)
        : null,
    }));
    res.json(enriched);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/releases/:id', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM outreach_press_releases WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    res.json(rows[0]);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Delete a press campaign entirely — the release, its backing campaign, the
// sequence, every queued/sent record, the cached per-recipient emails and its
// interest alerts. Cancels nothing to "unsend" (sent mail is sent) but removes
// all pending sends so nothing further goes out.
router.delete('/releases/:id', async (req, res) => {
  const dbClient = await pool.connect();
  try {
    const { rows } = await dbClient.query('SELECT client_id, campaign_id FROM outreach_press_releases WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Press release not found' });
    assertClientAccess(req, rows[0].client_id);
    const campaignId = rows[0].campaign_id;
    await dbClient.query('BEGIN');
    if (campaignId) {
      await dbClient.query('DELETE FROM outreach_sends WHERE campaign_id = $1', [campaignId]);
      await dbClient.query('DELETE FROM outreach_campaign_contacts WHERE campaign_id = $1', [campaignId]);
      await dbClient.query('DELETE FROM outreach_sequences WHERE campaign_id = $1', [campaignId]);
      await dbClient.query('DELETE FROM press_interest_alerts WHERE campaign_id = $1', [campaignId]).catch(() => {});
    }
    await dbClient.query('DELETE FROM press_release_emails WHERE press_release_id = $1', [req.params.id]);
    await dbClient.query('DELETE FROM outreach_press_releases WHERE id = $1', [req.params.id]);
    if (campaignId) await dbClient.query('DELETE FROM outreach_campaigns WHERE id = $1', [campaignId]);
    await dbClient.query('COMMIT');
    res.status(204).end();
  } catch (err) {
    await dbClient.query('ROLLBACK').catch(() => {});
    res.status(err.status || 500).json({ error: err.message });
  } finally { dbClient.release(); }
});

// (Re)generate 4 intelligent, distinct subject lines from the release and set
// them on the sequence steps — the "bait" for the initial send + follow-ups.
router.post('/releases/:id/subjects', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT client_id FROM outreach_press_releases WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Press release not found' });
    assertClientAccess(req, rows[0].client_id);
    const subjects = await pressRelease.applyGeneratedSubjects(req.params.id);
    const { rows: steps } = await pool.query(
      'SELECT step_number, subject, delay_days FROM outreach_sequences WHERE campaign_id = (SELECT campaign_id FROM outreach_press_releases WHERE id = $1) ORDER BY step_number',
      [req.params.id]
    );
    res.json({ subjects, steps });
  } catch (err) {
    console.error('[press] subject generation failed:', err.message);
    res.status(502).json({ error: err.message });
  }
});

// "One email to all" — write the whole campaign's email(s) with a SINGLE AI
// call instead of one per recipient. Generates one shared pitch (and, by
// default, one shared set of follow-ups), stores them as the author-mode
// bodies, and flips followups_ai=false so the send path reuses them for
// everyone with NO further per-recipient AI cost. This is the fix for a big
// blast: 10k recipients cost ~$0.03 total instead of ~$350. Safe to call on a
// campaign that's mid-send (paused or not) — subsequent sends immediately use
// the shared bodies; recipients already sent keep what they got.
router.post('/releases/:id/shared-pitch', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM outreach_press_releases WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Press release not found' });
    const release = rows[0];
    assertClientAccess(req, release.client_id);

    const withFollowUps = req.body?.with_followups !== false; // default true
    const sender = { name: 'Daniel Nelson', first_name: 'Daniel', company: 'October Communications' };
    const body = await pressRelease.generateSharedPitch({ release, brandBriefing: release.briefing_field, sender });
    let followUps = [];
    if (withFollowUps) {
      try { followUps = await pressRelease.generateSharedFollowUps({ release, brandBriefing: release.briefing_field, sender }); }
      catch (e) { console.error('[press] shared follow-ups failed (pitch kept):', e.message); }
    }
    const leanFollowUps = (Array.isArray(followUps) ? followUps : []).slice(0, 10).map(c => ({
      subject: typeof c?.subject === 'string' ? c.subject.slice(0, 300) : null,
      body: typeof c?.body === 'string' ? c.body.slice(0, 20000) : '',
    }));

    await pool.query(
      `UPDATE outreach_press_releases
          SET custom_release_body = $1,
              custom_followups = $2::jsonb,
              followups_ai = FALSE
        WHERE id = $3`,
      [body.slice(0, 40000), JSON.stringify(leanFollowUps), req.params.id]
    );
    res.json({ custom_release_body: body, custom_followups: leanFollowUps, followups_ai: false });
  } catch (err) {
    console.error('[press] shared pitch generation failed:', err.message);
    res.status(502).json({ error: err.message });
  }
});

// Per-client "what counts as warm" threshold (the slider). GET returns the
// effective config (defaults merged); PUT saves an override.
router.get('/clients/:clientId/warm-config', async (req, res) => {
  try {
    const pressInterest = require('../services/pressInterest');
    const cfg = await pressInterest.config(req.params.clientId);
    res.json(cfg);
  } catch (err) { res.status(500).json({ error: err.message }); }
});
// 0 is a real value here, not a missing one: it means opens never warm anyone
// on their own, which is the default and the only setting that survives Apple
// Mail Privacy Protection pre-fetching every tracking pixel. The old
// Math.max(1, …) made it unreachable, so touching the control at all silently
// moved the client off it with no way back.
function readWarmConfig(b) {
  const cfg = {};
  if (b.min_opens != null && b.min_opens !== '') {
    const n = parseInt(b.min_opens, 10);
    if (!Number.isFinite(n) || n < 0) { const e = new Error('Opens must be 0 or more.'); e.status = 400; throw e; }
    cfg.min_opens = Math.min(n, 1000);
  }
  if (typeof b.any_click === 'boolean') cfg.any_click = b.any_click;
  return cfg;
}

// What a rule would do to the history, before committing to it. The whole point
// of the change: the AM sees "4 warm would become 61" rather than finding out
// after saving.
router.post('/clients/:clientId/warm-config/preview', async (req, res) => {
  try {
    const pressInterest = require('../services/pressInterest');
    res.json(await pressInterest.preview(req.params.clientId, readWarmConfig(req.body || {})));
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

router.put('/clients/:clientId/warm-config', async (req, res) => {
  try {
    const cfg = readWarmConfig(req.body || {});
    await pool.query('UPDATE clients SET press_warm_config = $1 WHERE id = $2', [JSON.stringify(cfg), req.params.clientId]);
    // Re-score everything already recorded against the new rule. Without this
    // the setting only ever applied to opens and clicks that had not happened
    // yet, so changing it appeared to do nothing at all.
    const pressInterest = require('../services/pressInterest');
    const changed = await pressInterest.recompute(req.params.clientId);
    res.json({ ...cfg, ...changed });
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

// Per-client press signature/footer — the block appended to every pitch and
// follow-up so the emails read as personal mail the AM signs off. GET returns
// the current value; PUT saves it (empty string clears it).
router.get('/clients/:clientId/press-signature', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT press_signature FROM clients WHERE id = $1', [req.params.clientId]);
    res.json({ signature: rows[0]?.press_signature || '' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});
router.put('/clients/:clientId/press-signature', async (req, res) => {
  const sig = typeof req.body?.signature === 'string' ? req.body.signature.slice(0, 2000) : '';
  try {
    await pool.query('UPDATE clients SET press_signature = $1 WHERE id = $2', [sig || null, req.params.clientId]);
    res.json({ signature: sig });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Suppression lists for a client's press outreach: who has unsubscribed (per
// this client) and who is globally do-not-contact ("spam"/opted out everywhere).
router.get('/clients/:clientId/suppression', async (req, res) => {
  try {
    const { rows: unsub } = await pool.query(
      `SELECT oc.id, oc.name, oc.email, oc.company, occ.unsubscribed_at
         FROM outreach_contact_clients occ JOIN outreach_contacts oc ON oc.id = occ.contact_id
        WHERE occ.client_id = $1 AND occ.unsubscribed_at IS NOT NULL
        ORDER BY occ.unsubscribed_at DESC LIMIT 500`,
      [req.params.clientId]
    );
    // Scope to THIS client's contacts (via the client relationship) so the
    // panel shows only Indiewalls' suppressed contacts, not every client's.
    const { rows: dnc } = await pool.query(
      `SELECT oc.id, oc.name, oc.email, oc.company FROM outreach_contacts oc
         JOIN outreach_contact_clients occ ON occ.contact_id = oc.id AND occ.client_id = $1
        WHERE oc.status = 'do_not_contact' OR oc.bounced_at IS NOT NULL
        ORDER BY oc.name LIMIT 500`,
      [req.params.clientId]
    );
    res.json({ unsubscribed: unsub, do_not_contact: dnc });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Campaign-scoped suppression — only this campaign's own recipients who
// unsubscribed or are do-not-contact/bounced. Unlike the client-wide list
// above, this answers "who in THIS send won't/didn't receive it", which is
// what the results view wants. Scoped by the campaign's outreach_sends rows.
router.get('/releases/:id/suppression', async (req, res) => {
  try {
    const { rows: rel } = await pool.query('SELECT client_id, campaign_id FROM outreach_press_releases WHERE id = $1', [req.params.id]);
    if (!rel.length) return res.status(404).json({ error: 'Press release not found' });
    assertClientAccess(req, rel[0].client_id);
    const { client_id, campaign_id } = rel[0];
    if (!campaign_id) return res.json({ unsubscribed: [], do_not_contact: [] });
    const { rows: unsub } = await pool.query(
      `SELECT DISTINCT oc.id, oc.name, oc.email, oc.company, occ.unsubscribed_at
         FROM outreach_sends s
         JOIN outreach_contacts oc ON oc.id = s.contact_id
         JOIN outreach_contact_clients occ ON occ.contact_id = oc.id AND occ.client_id = $2
        WHERE s.campaign_id = $1 AND occ.unsubscribed_at IS NOT NULL
        ORDER BY occ.unsubscribed_at DESC LIMIT 500`,
      [campaign_id, client_id]
    );
    const { rows: dnc } = await pool.query(
      `SELECT DISTINCT oc.id, oc.name, oc.email, oc.company
         FROM outreach_sends s
         JOIN outreach_contacts oc ON oc.id = s.contact_id
        WHERE s.campaign_id = $1 AND (oc.status = 'do_not_contact' OR oc.bounced_at IS NOT NULL)
        ORDER BY oc.name LIMIT 500`,
      [campaign_id]
    );
    res.json({ unsubscribed: unsub, do_not_contact: dnc });
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

// Campaign analytics — opens/clicks per journalist (repeat-open counts, what they
// clicked, warm flag + interest score) plus rolled-up rates. The client sorts the
// table however they like. Powers the "24/7 watcher" view.

// ---------------------------------------------------------------------------
// Exclusions (migration 186)
// ---------------------------------------------------------------------------
// Two scopes. Permanent per client, for "this client talks to them directly,
// never send on their behalf". Per release, for a one-off judgement about one
// story that must not become part of the contact's standing record.

// Everyone permanently excluded for this client.
router.get('/clients/:clientId/exclusions', async (req, res) => {
  try {
    assertClientAccess(req, req.params.clientId);
    const { rows } = await pool.query(
      `SELECT oc.id, oc.name, oc.email, oc.company, occ.excluded_at, occ.excluded_reason
         FROM outreach_contact_clients occ
         JOIN outreach_contacts oc ON oc.id = occ.contact_id
        WHERE occ.client_id = $1 AND occ.excluded_at IS NOT NULL
        ORDER BY oc.name LIMIT 1000`,
      [req.params.clientId]
    );
    res.json({ excluded: rows });
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

// Exclude or restore a contact for a client, permanently.
// { contact_id, excluded: true|false, reason? }
router.put('/clients/:clientId/exclusions', async (req, res) => {
  const { contact_id, excluded, reason } = req.body || {};
  if (!contact_id) return res.status(400).json({ error: 'contact_id required' });
  try {
    assertClientAccess(req, req.params.clientId);
    if (excluded === false) {
      await pool.query(
        `UPDATE outreach_contact_clients SET excluded_at = NULL, excluded_reason = NULL
          WHERE client_id = $1 AND contact_id = $2`,
        [req.params.clientId, contact_id]
      );
      return res.json({ contact_id, excluded: false });
    }
    // Upsert, because the contact may not be a member of this client yet.
    // Excluding someone you have never sent to is a legitimate pre-emptive
    // act, and the commonest one: the client mentions the relationship before
    // the first release rather than after.
    const { rows } = await pool.query(
      `INSERT INTO outreach_contact_clients (contact_id, client_id, excluded_at, excluded_reason)
       VALUES ($2, $1, NOW(), $3)
       ON CONFLICT (contact_id, client_id)
       DO UPDATE SET excluded_at = COALESCE(outreach_contact_clients.excluded_at, NOW()),
                     excluded_reason = EXCLUDED.excluded_reason
       RETURNING excluded_at, excluded_reason`,
      [req.params.clientId, contact_id, (reason || '').trim() || null]
    );
    res.json({ contact_id, excluded: true, ...rows[0] });
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

// This release's own exclusions, plus the client's permanent ones for context,
// so the UI can show both in one list and mark which is which.
router.get('/releases/:id/exclusions', async (req, res) => {
  try {
    const { rows: rel } = await pool.query(
      'SELECT client_id, excluded_contacts FROM outreach_press_releases WHERE id = $1', [req.params.id]
    );
    if (!rel.length) return res.status(404).json({ error: 'Press release not found' });
    assertClientAccess(req, rel[0].client_id);
    const ids = rel[0].excluded_contacts || [];
    const { rows: thisRelease } = ids.length ? await pool.query(
      'SELECT id, name, email, company FROM outreach_contacts WHERE id = ANY($1::uuid[]) ORDER BY name', [ids]
    ) : { rows: [] };
    const { rows: permanent } = await pool.query(
      `SELECT oc.id, oc.name, oc.email, oc.company, occ.excluded_reason
         FROM outreach_contact_clients occ
         JOIN outreach_contacts oc ON oc.id = occ.contact_id
        WHERE occ.client_id = $1 AND occ.excluded_at IS NOT NULL
        ORDER BY oc.name LIMIT 1000`,
      [rel[0].client_id]
    );
    res.json({ this_release: thisRelease, permanent });
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

// Replace this release's exclusion list. { contact_ids: [...] }
// A whole-list PUT rather than add/remove calls, because the UI is a set of
// tick boxes over one list and sending the resulting set is the honest
// representation of what the operator just did.
router.put('/releases/:id/exclusions', async (req, res) => {
  const { contact_ids } = req.body || {};
  if (!Array.isArray(contact_ids)) return res.status(400).json({ error: 'contact_ids array required' });
  try {
    const { rows: rel } = await pool.query(
      'SELECT client_id FROM outreach_press_releases WHERE id = $1', [req.params.id]
    );
    if (!rel.length) return res.status(404).json({ error: 'Press release not found' });
    assertClientAccess(req, rel[0].client_id);
    // Keep only ids that resolve to real contacts, so a stale browser tab
    // cannot write junk uuids into the release row.
    const { rows: valid } = contact_ids.length ? await pool.query(
      'SELECT id FROM outreach_contacts WHERE id = ANY($1::uuid[])', [contact_ids]
    ) : { rows: [] };
    const ids = valid.map((r) => r.id);
    await pool.query(
      'UPDATE outreach_press_releases SET excluded_contacts = $2::uuid[] WHERE id = $1',
      [req.params.id, ids]
    );
    // Cancel anything already queued for the newly excluded. The dispatch gate
    // would catch these anyway, but cancelling now means the campaign's counts
    // are honest immediately rather than after the next cron tick.
    const { rows: relFull } = await pool.query(
      'SELECT campaign_id FROM outreach_press_releases WHERE id = $1', [req.params.id]
    );
    let cancelled = 0;
    if (relFull[0]?.campaign_id && ids.length) {
      const { rowCount } = await pool.query(
        `UPDATE outreach_sends SET status = 'cancelled'
          WHERE campaign_id = $1 AND contact_id = ANY($2::uuid[]) AND status = 'pending'`,
        [relFull[0].campaign_id, ids]
      );
      cancelled = rowCount;
    }
    res.json({ excluded_contacts: ids, cancelled_pending: cancelled });
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

const ANALYTICS_SORTS = {
  interest: 'occ.interest_score DESC NULLS LAST, opens DESC',
  opens: 'opens DESC, occ.interest_score DESC NULLS LAST',
  name: 'oc.name ASC NULLS LAST',
  publication: 'oc.company ASC NULLS LAST, oc.name ASC NULLS LAST',
  email: 'oc.email ASC NULLS LAST',
  recent: 'MAX(s.last_opened_at) DESC NULLS LAST',
};

// One page of the results table, with its clicks. Shared by the on-screen table
// and the CSV export so a column can never mean one thing on screen and another
// in the file. Clicks are fetched for the page's contacts in a second query
// rather than as a per-row subquery: that subquery is what made Results hang on
// a 10k-recipient campaign.
async function recipientPage({ release, like, orderBy, limit, offset }) {
  const params = [release.campaign_id, release.client_id];
  let whereQ = '';
  if (like) {
    params.push(like);
    whereQ = `AND (oc.name ILIKE $${params.length} OR oc.email ILIKE $${params.length} OR oc.company ILIKE $${params.length})`;
  }
  params.push(limit); const limIdx = params.length;
  params.push(offset); const offIdx = params.length;
  const { rows: pageRows } = await pool.query(
    `SELECT oc.id AS contact_id, oc.name, oc.email, oc.company,
            COALESCE(SUM(s.open_count), 0)::int AS opens,
            BOOL_OR(s.opened_at IS NOT NULL) AS opened,
            MAX(s.last_opened_at) AS last_opened_at,
            COUNT(*) FILTER (WHERE s.status = 'sent')::int AS sent_count,
            COUNT(*) FILTER (WHERE s.status = 'failed')::int AS failed_count,
            MAX(s.last_error) FILTER (WHERE s.status = 'failed') AS fail_reason,
            BOOL_OR(s.replied_at IS NOT NULL) AS replied,
            BOOL_OR(s.bounced_at IS NOT NULL) AS bounced,
            occ.warm_at, occ.warm_reason, occ.interest_score, occ.unsubscribed_at,
            (cc.stopped_at IS NOT NULL) AS followups_stopped
       FROM outreach_sends s
       JOIN outreach_contacts oc ON oc.id = s.contact_id
       LEFT JOIN outreach_contact_clients occ ON occ.contact_id = oc.id AND occ.client_id = $2
       LEFT JOIN outreach_campaign_contacts cc ON cc.campaign_id = $1 AND cc.contact_id = oc.id
      WHERE s.campaign_id = $1 ${whereQ}
      GROUP BY oc.id, oc.name, oc.email, oc.company, occ.warm_at, occ.warm_reason, occ.interest_score, occ.unsubscribed_at, cc.stopped_at
      ORDER BY ${orderBy}
      LIMIT $${limIdx} OFFSET $${offIdx}`,
    params
  );
  const ids = pageRows.map((r) => r.contact_id);
  const clickMap = {};
  if (ids.length) {
    const { rows: clk } = await pool.query(
      `SELECT s.contact_id, COUNT(*)::int AS clicks, array_agg(DISTINCT cl.url) AS clicked_urls
         FROM outreach_clicks cl JOIN outreach_sends s ON s.id = cl.send_id
        WHERE s.campaign_id = $1 AND s.contact_id = ANY($2::uuid[])
        GROUP BY s.contact_id`,
      [release.campaign_id, ids]
    );
    for (const r of clk) clickMap[r.contact_id] = r;
  }
  return pageRows.map((r) => ({
    ...r,
    clicks: clickMap[r.contact_id]?.clicks || 0,
    clicked_urls: clickMap[r.contact_id]?.clicked_urls || null,
  }));
}

// Is reply polling actually running? The poll reads one fixed inbox and returns
// a silent `skipped` when it is not configured, so an operator whose press
// reply-to points somewhere Corbel cannot read has no way to learn that unsubscribe
// replies are never picked up. This puts it on the screen where the
// consequences show up.
router.get('/releases/:id/reply-status', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT client_id FROM outreach_press_releases WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Press release not found' });
    assertClientAccess(req, rows[0].client_id);
    const state = await require('../services/outreachReplies').pollState();
    // The address journalists actually reply to. When it differs from the
    // inbox being polled, the replies are landing somewhere Corbel never looks —
    // which is the failure that looks exactly like "the feature is broken".
    const sender = await outreachSender.resolveSender(rows[0].client_id).catch(() => null);
    const replyTo = sender?.reply_to || sender?.from_email || null;
    const norm = (v) => (v ? String(v).trim().toLowerCase() : null);
    res.json({
      ...state,
      reply_to: replyTo,
      // A set, not a single value: Corbel now reads several mailboxes, and the
      // question is whether ANY of them receives this campaign's replies.
      // Comparing against one address is what let press@ go unread while the
      // banner reported polling as healthy on hello@.
      inbox_matches_reply_to: (state.addresses?.length && replyTo)
        ? state.addresses.includes(norm(replyTo))
        : null,
    });
  } catch (err) { sendErr(res, err, 'reply status'); }
});

// Unsubscribe a batch of journalists by email address, for one client.
//
// The automatic path is the one-click link and the reply poll. This is for what
// those cannot reach: a reply that landed in a mailbox Corbel has no access to, or
// someone who said it to your face. Paste the addresses, they come off the
// list. Per-client, same as every other opt-out — these are journalists, and
// one client's list is not another's.
router.post('/clients/:clientId/unsubscribe-emails', async (req, res) => {
  try {
    assertClientAccess(req, req.params.clientId);
    const raw = String(req.body?.emails || '');
    // Tolerant on purpose: pasted from Gmail this arrives as names, angle
    // brackets, commas and newlines all mixed together.
    const found = raw.match(/[^\s<>,;"']+@[^\s<>,;"']+\.[a-z]{2,}/gi) || [];
    const emails = Array.from(new Set(found.map((e) => e.toLowerCase().replace(/[.,;]+$/, ''))));
    if (!emails.length) return res.status(400).json({ error: 'No email addresses found in that.' });
    if (emails.length > 500) return res.status(400).json({ error: `That is ${emails.length} addresses — paste 500 or fewer at a time.` });

    const { rows: matched } = await pool.query(
      `SELECT id, name, email FROM outreach_contacts WHERE LOWER(email) = ANY($1::text[])`, [emails]);
    const known = new Set(matched.map((m) => m.email.toLowerCase()));
    const unknown = emails.filter((e) => !known.has(e));

    let changed = 0;
    for (const m of matched) {
      const { rows: r } = await pool.query(
        `INSERT INTO outreach_contact_clients (contact_id, client_id, unsubscribed_at)
           VALUES ($1, $2, NOW())
         ON CONFLICT (contact_id, client_id)
           DO UPDATE SET unsubscribed_at = NOW()
           -- Conditional, so a row comes back only when this call is what
           -- changed it. Pasting the same list twice reports "already", and
           -- the original opt-out date is preserved.
           WHERE outreach_contact_clients.unsubscribed_at IS NULL
         RETURNING 1`,
        [m.id, req.params.clientId]
      );
      if (r.length) changed += 1;
    }
    if (matched.length) {
      // Kill anything still queued for them on this client, so the results
      // screen stops claiming emails are on their way to someone who opted out.
      await pool.query(
        `UPDATE outreach_sends s SET status = 'cancelled'
           FROM outreach_campaigns c
          WHERE s.campaign_id = c.id AND c.client_id = $1
            AND s.contact_id = ANY($2::uuid[]) AND s.status = 'pending'`,
        [req.params.clientId, matched.map((m) => m.id)]
      );
    }
    res.json({
      submitted: emails.length,
      unsubscribed: changed,
      already: matched.length - changed,
      unknown,
    });
  } catch (err) { sendErr(res, err, 'bulk unsubscribe'); }
});

// The results table as a file, with no row cap.
//
// The export used to call /analytics with limit=100000. That route clamps to
// Math.min(1000, …) to keep the on-screen table cheap, so the browser asked for
// everything, silently got the first 1,000, and wrote a CSV that looked
// complete. On a 10,598-recipient release that is 9,598 journalists missing
// from a file somebody then reviewed as if it were the whole list.
//
// Written row by row in batches so a 20k export never holds the whole thing in
// memory at either end, the same shape as the contacts-library export.
const EXPORT_BATCH = 1000;
const EXPORT_COLUMNS = [
  ['Name',         (r) => r.name],
  ['Email',        (r) => r.email],
  ['Outlet',       (r) => r.company],
  ['Opens',        (r) => r.opens],
  ['Clicks',       (r) => r.clicks],
  ['Warm',         (r) => (r.warm_at ? 'warm' : '')],
  ['Warm reason',  (r) => r.warm_reason],
  ['Replied',      (r) => (r.replied ? 'replied' : '')],
  ['Bounced',      (r) => (r.bounced ? 'bounced' : '')],
  ['Unsubscribed', (r) => (r.unsubscribed_at ? 'unsubscribed' : '')],
  ['Failed',       (r) => (r.failed_count ? 'failed' : '')],
  ['Fail reason',  (r) => (r.failed_count ? (r.fail_reason || '') : '')],
  ['Follow-ups',   (r) => (r.followups_stopped ? 'stopped' : '')],
  ['Last opened',  (r) => r.last_opened_at],
  ['Clicked URLs', (r) => r.clicked_urls],
];

router.get('/releases/:id/export.csv', async (req, res) => {
  try {
    const { rows: relRows } = await pool.query('SELECT * FROM outreach_press_releases WHERE id = $1', [req.params.id]);
    if (!relRows.length) return res.status(404).send('Press release not found');
    const release = relRows[0];
    assertClientAccess(req, release.client_id);

    const q = (req.query.q || '').trim();
    const like = q ? `%${q.replace(/[%_\\]/g, (m) => '\\' + m)}%` : null;
    const orderBy = ANALYTICS_SORTS[req.query.sort] || ANALYTICS_SORTS.interest;
    const slug = String(release.title || 'campaign').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="press-results-${slug || 'campaign'}.csv"`);
    res.write(EXPORT_COLUMNS.map(([h]) => csvEscape(h)).join(',') + '\n');

    let offset = 0;
    let written = 0;
    for (;;) {
      const batch = await recipientPage({ release, like, orderBy, limit: EXPORT_BATCH, offset });
      for (const row of batch) {
        res.write(EXPORT_COLUMNS.map(([, get]) => csvEscape(formatCsvCell(get(row)))).join(',') + '\n');
      }
      written += batch.length;
      if (batch.length < EXPORT_BATCH) break;
      offset += EXPORT_BATCH;
    }
    console.log(`[press] exported ${written} recipients for release ${release.id}`);
    res.end();
  } catch (err) {
    console.error('[press] export failed:', err.message);
    if (res.headersSent) return res.end();
    res.status(err.status || 500).send(err.message);
  }
});

function csvEscape(v) {
  const s = v == null ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function formatCsvCell(v) {
  if (v == null) return '';
  if (Array.isArray(v)) return v.join(' | ');
  if (v instanceof Date) return v.toISOString();
  return String(v);
}

router.get('/releases/:id/analytics', async (req, res) => {
  try {
    const { rows: relRows } = await pool.query('SELECT * FROM outreach_press_releases WHERE id = $1', [req.params.id]);
    if (!relRows.length) return res.status(404).json({ error: 'Press release not found' });
    const release = relRows[0];
    assertClientAccess(req, release.client_id);
    if (!release.campaign_id) return res.json({ totals: { recipients: 0 }, recipients: [] });

    // Authoritative campaign timeline — when the campaign row was created vs.
    // when it was first flipped to 'active' (launched_at, set on first send).
    // Lets the UI show the real launch date instead of inferring it.
    const { rows: campRows } = await pool.query(
      'SELECT created_at, launched_at, status, followups_paused_at FROM outreach_campaigns WHERE id = $1', [release.campaign_id]);
    const campaignMeta = campRows[0] || {};

    // Pagination + search. A 10k-recipient campaign can't return every row with
    // per-row click subqueries — that's what made Results hang. So: totals come
    // from cheap aggregates, and the table is a searchable, paginated page.
    const q = (req.query.q || '').trim();
    const like = q ? `%${q.replace(/[%_\\]/g, m => '\\' + m)}%` : null;
    const limit = Math.min(1000, Math.max(1, parseInt(req.query.limit, 10) || 100));
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
    const orderBy = ANALYTICS_SORTS[req.query.sort] || ANALYTICS_SORTS.interest;

    // Fast totals — aggregates, no per-row work.
    const [tAgg, cAgg, wAgg, uAgg] = await Promise.all([
      pool.query(
        `SELECT COUNT(DISTINCT contact_id)::int AS recipients,
                COUNT(DISTINCT contact_id) FILTER (WHERE opened_at IS NOT NULL)::int AS opened,
                COUNT(DISTINCT contact_id) FILTER (WHERE replied_at IS NOT NULL)::int AS replied
           FROM outreach_sends WHERE campaign_id = $1`, [release.campaign_id]),
      pool.query(
        `SELECT COUNT(DISTINCT s.contact_id)::int AS clicked
           FROM outreach_clicks cl JOIN outreach_sends s ON s.id = cl.send_id
          WHERE s.campaign_id = $1`, [release.campaign_id]),
      pool.query(
        `SELECT COUNT(DISTINCT occ.contact_id)::int AS warm
           FROM outreach_contact_clients occ
          WHERE occ.client_id = $2 AND occ.warm_at IS NOT NULL
            AND occ.contact_id IN (SELECT contact_id FROM outreach_sends WHERE campaign_id = $1)`,
        [release.campaign_id, release.client_id]),
      // Opt-outs among this release's recipients. Counted the same way the
      // dispatch gate reads them (per client), so the number on screen is the
      // number of people who will never get another email on this list.
      pool.query(
        `SELECT COUNT(DISTINCT occ.contact_id)::int AS unsubscribed
           FROM outreach_contact_clients occ
          WHERE occ.client_id = $2 AND occ.unsubscribed_at IS NOT NULL
            AND occ.contact_id IN (SELECT contact_id FROM outreach_sends WHERE campaign_id = $1)`,
        [release.campaign_id, release.client_id]),
    ]);
    const recipients = tAgg.rows[0].recipients;
    const opened = tAgg.rows[0].opened, replied = tAgg.rows[0].replied;
    const clicked = cAgg.rows[0].clicked, warm = wAgg.rows[0].warm;
    const unsubscribed = uAgg.rows[0].unsubscribed;
    const pct = (n) => (recipients ? Math.round((n / recipients) * 100) : 0);

    const rows = await recipientPage({ release, like, orderBy, limit, offset });

    // Count matching the search (for "showing N of M" + load-more).
    let recipientTotal = recipients;
    if (like) {
      const { rows: rt } = await pool.query(
        `SELECT COUNT(DISTINCT s.contact_id)::int AS n
           FROM outreach_sends s JOIN outreach_contacts oc ON oc.id = s.contact_id
          WHERE s.campaign_id = $1 AND (oc.name ILIKE $2 OR oc.email ILIKE $2 OR oc.company ILIKE $2)`,
        [release.campaign_id, like]
      );
      recipientTotal = rt[0].n;
    }

    // Delivery health: how the actual send queue is doing, distinct from
    // engagement. A press campaign queues one row per (recipient × sequence
    // step) up front, so a naive "pending" count lumps the first-email blast
    // in with follow-ups that are scheduled days out and only ever sent to
    // journalists who engage. That made "still going out" read ~4× the
    // audience and baffled the AM. So we break delivery down by step: step 1
    // is the actual send-out ("going out" = pending & due now), steps > 1 are
    // follow-ups ("scheduled" = pending & dated for the future). 'sending' =
    // due right now; 'scheduled' = waiting for its send date.
    const { rows: stepRows } = await pool.query(
      `SELECT COALESCE(seq.step_number, 1) AS step_number,
          MAX(seq.delay_days)::int                                                                  AS delay_days,
          COUNT(*) FILTER (WHERE os.status = 'sent')::int                                          AS sent,
          COUNT(*) FILTER (WHERE os.status IN ('pending','sending') AND os.scheduled_at <= NOW())::int AS sending,
          COUNT(*) FILTER (WHERE os.status IN ('pending','sending') AND os.scheduled_at >  NOW())::int AS scheduled,
          COUNT(*) FILTER (WHERE os.status = 'failed')::int                                         AS failed,
          COUNT(*) FILTER (WHERE os.status = 'cancelled')::int                                      AS cancelled,
          MIN(os.scheduled_at) FILTER (WHERE os.status IN ('pending','sending'))                    AS next_scheduled_at,
          MIN(os.sent_at)                                                                           AS first_sent_at,
          MAX(os.sent_at)                                                                           AS last_sent_at
         FROM outreach_sends os
         LEFT JOIN outreach_sequences seq ON seq.id = os.sequence_id
        WHERE os.campaign_id = $1
        GROUP BY COALESCE(seq.step_number, 1)
        ORDER BY 1`,
      [release.campaign_id]
    );
    const zero = () => ({ sent: 0, sending: 0, scheduled: 0, failed: 0, cancelled: 0 });
    const first = zero();       // the first email (step 1) — the actual blast
    const followups = zero();   // every later step, rolled up
    for (const r of stepRows) {
      const bucket = Number(r.step_number) <= 1 ? first : followups;
      bucket.sent += r.sent; bucket.sending += r.sending; bucket.scheduled += r.scheduled;
      bucket.failed += r.failed; bucket.cancelled += r.cancelled;
    }
    // first-email "total" = everyone this campaign is (or was) trying to reach
    first.total = first.sent + first.sending + first.scheduled + first.failed + first.cancelled;
    followups.total = followups.sent + followups.sending + followups.scheduled + followups.failed + followups.cancelled;
    // Back-compat top-level fields (older clients read these). in_flight now
    // means "first emails still going out", NOT the whole queue.
    // Per-step rows for the UI's breakdown ("Follow-up 1: 10,689 scheduled").
    // Step 1 is the first email; the rest are follow-ups in order.
    const steps = stepRows.map(r => {
      const sent = r.sent, sending = r.sending, scheduled = r.scheduled, failed = r.failed, cancelled = r.cancelled;
      return {
        step_number: Number(r.step_number),
        is_first: Number(r.step_number) <= 1,
        delay_days: r.delay_days == null ? null : Number(r.delay_days),
        next_scheduled_at: r.next_scheduled_at,   // earliest still-to-send date for this step
        first_sent_at: r.first_sent_at,           // when this step actually started sending
        last_sent_at: r.last_sent_at,
        sent, sending, scheduled, failed, cancelled,
        total: sent + sending + scheduled + failed + cancelled,
      };
    });
    const delivery = {
      created_at: campaignMeta.created_at || null,
      launched_at: campaignMeta.launched_at || null,
      first_sent_at: (steps.find(s => s.is_first) || {}).first_sent_at || null,
      campaign_status: campaignMeta.status || null,
      followups_paused: !!campaignMeta.followups_paused_at,
      sent: first.sent,
      in_flight: first.sending + first.scheduled,
      failed: first.failed,
      cancelled: first.cancelled,
      active_sending: first.sending > 0, // something is due & draining right now
      first,
      followups,
      steps,
    };

    res.json({
      campaign_id: release.campaign_id,
      totals: {
        recipients, opened, clicked, replied, warm, unsubscribed,
        open_rate: pct(opened), click_rate: pct(clicked), reply_rate: pct(replied),
        unsub_rate: pct(unsubscribed),
      },
      delivery,
      recipients: rows,
      recipient_total: recipientTotal,
      page: { limit, offset, q, sort: req.query.sort || 'interest', returned: rows.length },
    });
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

// Phase E4b — PR-ROI leaderboard. Launched press campaigns ranked by
// referring domains earned per recipient, scoped to visibleClientIds so it
// respects tenant access.
//
// `?client_id=` narrows it to one client, which is how the Earned page asks.
// That parameter is not only a filter: the service takes an array of ids and
// returns [] for anything else, so an admin — whose visibleClientIds is null,
// the "all clients" sentinel — got an empty leaderboard from the unscoped
// call every time. Passing one id gives an admin a real answer. Without a
// client_id an admin still gets nothing; the workspace-wide roll-up has no
// screen now that Clients no longer carries it.
router.get('/attribution/leaderboard', async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit, 10) || 25, 100);
    const pressAttribution = require('../services/pressAttribution');
    const decision = pressAttribution.leaderboardScope(
      req.query.client_id, req.visibleClientIds, users.canAccessClient
    );
    if (decision.status === 403) return res.status(403).json({ error: 'Not authorised for this client' });
    const rows = await pressAttribution.leaderboard(decision.scope, { limit });
    res.json({ campaigns: rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Phase E4 — backlink attribution for this release. Referring domains that
// first appeared in the 21-day window after the campaign launched, plus how
// many came from outlets we pitched. Cross-tenant guarded by router.param.
router.get('/releases/:id/backlink-attribution', async (req, res) => {
  try {
    const data = await require('../services/pressAttribution').attributionForRelease(req.params.id);
    res.json(data);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Preview the email a specific journalist will receive — generates (or
// reuses cached) intro + follow-ups, returns the rendered HTML.
router.post('/releases/:id/preview', async (req, res) => {
  const { contact_id, force, segment_id } = req.body || {};
  if (!contact_id) return res.status(400).json({ error: 'contact_id required' });
  try {
    const { rows: contactRows } = await pool.query('SELECT * FROM outreach_contacts WHERE id = $1', [contact_id]);
    if (!contactRows.length) return res.status(404).json({ error: 'Contact not found' });

    const { rows: relRows } = await pool.query('SELECT * FROM outreach_press_releases WHERE id = $1', [req.params.id]);
    if (!relRows.length) return res.status(404).json({ error: 'Press release not found' });
    let release = relRows[0];
    assertClientAccess(req, release.client_id);

    // A preview has to show what the recipient actually gets, so the audience's
    // copy is overlaid exactly as the sender overlays it. An explicit segment_id
    // previews that audience (the wizard's "preview this audience"); otherwise
    // the contact's own audience is used, so previewing a journalist from the
    // list shows the email they will receive rather than the shared pitch.
    const segments = require('../services/pressSegments');
    const audienceCopy = segment_id
      ? await segments.copyForSegment(segment_id)
      : await segments.copyForContact(release.campaign_id, contact_id);
    release = segments.overlayRelease(release, audienceCopy);
    const audienceSubject = (step) => (audienceCopy ? audienceCopy.subjectFor(step) : null);

    // Hero image lives in release.images[0] (extracted at fetch time);
    // surface it as hero_image so buildEmailHtml can render it.
    const releaseWithHero = { ...release, hero_image: (release.images?.[0]?.src) || null };
    const sender = { name: req.user.username === 'daniel' ? 'Daniel Nelson' : req.user.username, first_name: (req.user.username || 'Daniel').split(' ')[0], company: 'October Communications' };
    const signature = await pressRelease.clientSignature(release.client_id);
    const recipientName = contactRows[0].name;
    // Follow-up subjects are owned by the sequence (steps 2-4).
    const { rows: fuStepRows } = await pool.query(
      'SELECT step_number, subject FROM outreach_sequences WHERE campaign_id = $1 AND step_number > 1 ORDER BY step_number',
      [release.campaign_id]
    );
    const fuSteps = fuStepRows.map((r) => ({
      ...r, subject: audienceSubject(Number(r.step_number)) || r.subject,
    }));

    let html, pitchOut, followUpsOut, follow_ups_html, generatedAt = null;

    if (release.followups_ai === false) {
      // Author mode — preview exactly what will send: the AM's written first
      // email + written follow-ups, no AI generated (and no AI cost on preview).
      const { fillTemplate } = require('../services/outreachSender');
      pitchOut = fillTemplate(release.custom_release_body || release.title || '', contactRows[0]);
      html = pressRelease.buildEmailHtml({
        release: releaseWithHero, pitch: pitchOut, sender, recipientName,
        embedFull: release.embed_full_release !== false,
        includeReleaseLink: release.include_release_link !== false,
        contactId: contact_id, clientId: release.client_id, signature,
      });
      const customs = Array.isArray(release.custom_followups) ? release.custom_followups : [];
      follow_ups_html = customs.map(c => pressRelease.buildFollowUpHtml({
        release: releaseWithHero, body: fillTemplate(c?.body || '', contactRows[0]), sender, recipientName,
        contactId: contact_id, clientId: release.client_id, signature,
        includeHero: release.followup_hero !== false,
        includeReleaseLink: release.include_release_link !== false,
      }));
      followUpsOut = customs.map((c, i) => ({ subject: fuSteps[i]?.subject || c?.subject || null, body: c?.body || '' }));
    } else {
      const cached = await pressRelease.getOrGenerateEmails({
        pressReleaseId: req.params.id, contactId: contact_id, force: !!force,
        withFollowUps: true,   // the preview shows the follow-ups, so generate them here
      });
      pitchOut = cached.intro;
      generatedAt = cached.generated_at;
      html = pressRelease.buildEmailHtml({
        release: releaseWithHero, pitch: cached.intro, sender, recipientName,
        embedFull: release.embed_full_release !== false,
        includeReleaseLink: release.include_release_link !== false,
        contactId: contact_id, clientId: release.client_id, signature,
      });
      const followUps = Array.isArray(cached.follow_ups) ? cached.follow_ups : [];
      follow_ups_html = followUps.map(fu => pressRelease.buildFollowUpHtml({
        release: releaseWithHero, body: fu.body, sender, recipientName,
        contactId: contact_id, clientId: release.client_id, signature,
        includeHero: release.followup_hero !== false,
        includeReleaseLink: release.include_release_link !== false,
      }));
      followUpsOut = followUps.map((fu, i) => ({ ...fu, subject: fuSteps[i]?.subject || fu.subject || null }));
    }

    res.json({
      html, pitch: pitchOut, follow_ups: followUpsOut, follow_ups_html,
      generated_at: generatedAt, contact: contactRows[0],
    });
  } catch (err) {
    console.error('[press] preview failed:', err.message);
    res.status(err.status || 502).json({ error: err.message });
  }
});

// Update editable bits of a press campaign — currently the step-1
// subject line (defaults to the release title but the AM can override)
// and the embed_full_release toggle.
router.patch('/releases/:id', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM outreach_press_releases WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Press release not found' });
    const release = rows[0];
    assertClientAccess(req, release.client_id);

    const updates = [];
    const params = [];
    if (typeof req.body?.embed_full_release === 'boolean') {
      params.push(req.body.embed_full_release);
      updates.push(`embed_full_release = $${params.length}`);
    }
    if (typeof req.body?.followup_hero === 'boolean') {
      params.push(req.body.followup_hero);
      updates.push(`followup_hero = $${params.length}`);
    }
    if (typeof req.body?.include_release_link === 'boolean') {
      params.push(req.body.include_release_link);
      updates.push(`include_release_link = $${params.length}`);
    }
    // Author-written follow-ups: a flag to turn AI follow-ups off, and the
    // per-step bodies the AM writes instead. Bodies are stored lean and capped.
    if (typeof req.body?.followups_ai === 'boolean') {
      params.push(req.body.followups_ai);
      updates.push(`followups_ai = $${params.length}`);
    }
    if (Array.isArray(req.body?.custom_followups)) {
      const lean = req.body.custom_followups.slice(0, 10).map(c => ({
        subject: typeof c?.subject === 'string' ? c.subject.slice(0, 300) : null,
        body: typeof c?.body === 'string' ? c.body.slice(0, 20000) : '',
      }));
      params.push(JSON.stringify(lean));
      updates.push(`custom_followups = $${params.length}::jsonb`);
    }
    if (typeof req.body?.custom_release_body === 'string') {
      params.push(req.body.custom_release_body.slice(0, 40000));
      updates.push(`custom_release_body = $${params.length}`);
    }
    // Persist the chosen audience so closing/reopening the campaign restores it.
    if (Array.isArray(req.body?.selected_tags)) {
      params.push(req.body.selected_tags.map(t => String(t)).slice(0, 300));
      updates.push(`selected_tags = $${params.length}::text[]`);
    }
    if (Array.isArray(req.body?.extra_contacts)) {
      // Store a lean shape — enough to rehydrate the chips without re-querying.
      const lean = req.body.extra_contacts.slice(0, 5000).map(c => ({
        id: c.id, name: c.name || null, email: c.email || null, company: c.company || null,
      })).filter(c => c.id);
      params.push(JSON.stringify(lean));
      updates.push(`extra_contacts = $${params.length}::jsonb`);
    }
    // Hand-edited embedded release HTML — the escape hatch for fixing anything
    // the scrape got wrong. Kept as-is (trusted AM content); also refreshes the
    // plain-text body used for personalisation.
    if (typeof req.body?.body_html === 'string') {
      params.push(req.body.body_html.slice(0, 200000));
      updates.push(`body_html = $${params.length}`);
      params.push(req.body.body_html.replace(/<[^>]+>/g, ' ').slice(0, 200000));
      updates.push(`body = $${params.length}`);
    }
    // The "Notes to editors" / About block lives separately (below the body).
    if (typeof req.body?.boilerplate === 'string') {
      params.push(req.body.boilerplate.slice(0, 100000) || null);
      updates.push(`boilerplate = $${params.length}`);
    }
    // Friendly campaign nickname (list display). Empty string clears it so the
    // UI falls back to the release headline.
    if (typeof req.body?.display_name === 'string') {
      const dn = req.body.display_name.trim().slice(0, 200);
      params.push(dn || null);
      updates.push(`display_name = $${params.length}`);
    }
    if (updates.length) {
      params.push(req.params.id);
      await pool.query(`UPDATE outreach_press_releases SET ${updates.join(', ')} WHERE id = $${params.length}`, params);
    }

    // Subject is on the sequence row, not the release row.
    if (typeof req.body?.subject === 'string' && req.body.subject.trim()) {
      await pool.query(
        `UPDATE outreach_sequences SET subject = $1
          WHERE campaign_id = $2 AND step_number = 1`,
        [req.body.subject.trim().slice(0, 250), release.campaign_id]
      );
    }

    // Edit ANY step's subject and/or timing. steps = [{ step_number, subject, delay_days }].
    // The release step (1) and each follow-up (2..4) are all editable now.
    if (Array.isArray(req.body?.steps)) {
      for (const s of req.body.steps) {
        const n = parseInt(s.step_number, 10);
        if (!n) continue;
        const sets = [];
        const params = [];
        if (typeof s.subject === 'string' && s.subject.trim()) { params.push(s.subject.trim().slice(0, 250)); sets.push(`subject = $${params.length}`); }
        if (s.delay_days != null && Number.isFinite(Number(s.delay_days))) { params.push(Math.max(0, Math.round(Number(s.delay_days)))); sets.push(`delay_days = $${params.length}`); }
        if (!sets.length) continue;
        params.push(release.campaign_id, n);
        await pool.query(`UPDATE outreach_sequences SET ${sets.join(', ')} WHERE campaign_id = $${params.length - 1} AND step_number = $${params.length}`, params);
      }
    }

    const { rows: out } = await pool.query(
      `SELECT r.*, (SELECT subject FROM outreach_sequences WHERE campaign_id = r.campaign_id AND step_number = 1) AS subject
         FROM outreach_press_releases r WHERE r.id = $1`,
      [req.params.id]
    );
    const { rows: steps } = await pool.query(
      'SELECT step_number, subject, delay_days FROM outreach_sequences WHERE campaign_id = $1 ORDER BY step_number',
      [release.campaign_id]
    );
    res.json({ ...out[0], steps });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// Send ONE faithful test copy of the email to an address (defaults to the
// signed-in user). Renders the real press template + a real journalist's
// personalised pitch, marks the subject [TEST], and does NOT track or enqueue.
router.post('/releases/:id/test', async (req, res) => {
  const email = (req.body?.email || '').trim();
  const stepNumber = parseInt(req.body?.step_number, 10) || 1;
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'A valid test email address is required.' });
  try {
    const { rows: relRows } = await pool.query('SELECT * FROM outreach_press_releases WHERE id = $1', [req.params.id]);
    if (!relRows.length) return res.status(404).json({ error: 'Press release not found' });
    let release = relRows[0];
    assertClientAccess(req, release.client_id);

    const segmentId = req.body?.segment_id || null;

    // Pick a journalist to personalise for: the one requested, else a member of
    // the audience being tested (so the test reads as that audience's recipient
    // would read it), else any contact attached to this client.
    let contactId = req.body?.contact_id || null;
    if (!contactId && segmentId) {
      const { rows: m } = await pool.query(
        `SELECT cc.contact_id AS id FROM outreach_campaign_contacts cc
           JOIN outreach_contacts oc ON oc.id = cc.contact_id
          WHERE cc.segment_id = $1 AND oc.email IS NOT NULL AND oc.email <> '' LIMIT 1`,
        [segmentId]
      );
      contactId = m[0]?.id || null;
    }
    if (!contactId) {
      const { rows: c } = await pool.query(
        `SELECT oc.id FROM outreach_contacts oc
           JOIN outreach_contact_clients occ ON occ.contact_id = oc.id
          WHERE occ.client_id = $1 AND oc.email IS NOT NULL LIMIT 1`,
        [release.client_id]
      );
      contactId = c[0]?.id || null;
    }
    if (!contactId) {
      return res.status(400).json({
        error: segmentId
          ? 'Put at least one journalist in this audience before testing it, so the pitch can be personalised.'
          : 'Add at least one journalist to this client before sending a test, so the pitch can be personalised.',
      });
    }
    const { rows: contactRows } = await pool.query('SELECT * FROM outreach_contacts WHERE id = $1', [contactId]);
    if (!contactRows.length) return res.status(404).json({ error: 'Contact not found' });

    // Overlay the audience's copy, so a test of an audience sends that
    // audience's email rather than the release's shared pitch.
    const segments = require('../services/pressSegments');
    const audienceCopy = segmentId
      ? await segments.copyForSegment(segmentId)
      : await segments.copyForContact(release.campaign_id, contactId);
    release = segments.overlayRelease(release, audienceCopy);

    const { rows: clientRows } = await pool.query('SELECT outreach_sending FROM clients WHERE id = $1', [release.client_id]);
    await outreachSender.sendPressTest({
      release, contact: contactRows[0], toAddress: email,
      sending: clientRows[0]?.outreach_sending || null, clientId: release.client_id, stepNumber,
      subjectOverride: audienceCopy ? audienceCopy.subjectFor(stepNumber) : null,
      audienceName: audienceCopy ? audienceCopy.name : null,
    });
    res.json({ ok: true, sent_to: email, audience: audienceCopy ? audienceCopy.name : null });
  } catch (err) {
    console.error('[press] test send failed:', err.message);
    res.status(err.status || 502).json({ error: err.message });
  }
});

// Save an AM's manual edits to a specific journalist's generated email (the
// pitch intro and/or the follow-up array), so "edit all emails" works at the
// recipient level. Overwrites the cached copy the sender reads at send time.
router.put('/releases/:id/emails/:contactId', async (req, res) => {
  try {
    const { rows: relRows } = await pool.query('SELECT client_id FROM outreach_press_releases WHERE id = $1', [req.params.id]);
    if (!relRows.length) return res.status(404).json({ error: 'Press release not found' });
    assertClientAccess(req, relRows[0].client_id);
    const sets = [];
    const params = [req.params.id, req.params.contactId];
    if (typeof req.body?.intro === 'string') { params.push(req.body.intro); sets.push(`intro = $${params.length}`); }
    if (Array.isArray(req.body?.follow_ups)) { params.push(JSON.stringify(req.body.follow_ups)); sets.push(`follow_ups = $${params.length}`); }
    if (!sets.length) return res.status(400).json({ error: 'Nothing to update.' });
    const { rowCount } = await pool.query(
      `UPDATE press_release_emails SET ${sets.join(', ')}, generated_at = NOW()
        WHERE press_release_id = $1 AND contact_id = $2`, params
    );
    if (!rowCount) return res.status(404).json({ error: 'No generated email for this journalist yet — preview it first.' });
    res.json({ ok: true });
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

// Claude sanity-check on the whole campaign before sending — audience size +
// fit, the four subject lines, the follow-up cadence — and a plain verdict on
// whether it looks like a good campaign. Read-only; costs one Opus call.
router.post('/releases/:id/review', async (req, res) => {
  try {
    const { rows: relRows } = await pool.query(
      `SELECT pr.*, c.name AS client_name, c.briefing_field
         FROM outreach_press_releases pr JOIN clients c ON c.id = pr.client_id WHERE pr.id = $1`,
      [req.params.id]
    );
    if (!relRows.length) return res.status(404).json({ error: 'Press release not found' });
    const release = relRows[0];
    assertClientAccess(req, release.client_id);

    const tags = Array.isArray(req.body?.tags) ? req.body.tags.map(String) : (release.selected_tags || []);
    const recipientCount = Number.isFinite(Number(req.body?.recipient_count)) ? Number(req.body.recipient_count) : null;
    const { rows: steps } = await pool.query(
      'SELECT step_number, subject, delay_days FROM outreach_sequences WHERE campaign_id = $1 ORDER BY step_number',
      [release.campaign_id]
    );

    // The audience is read from the campaign, not from what the client posted.
    // The posted tags are the step-1 picker, which a release built from
    // audiences never touches — trusting them told the reviewer there were zero
    // journalists on a release with three audiences and 2,180 recipients.
    const segs = await pressSegments.list(release.campaign_id);
    const unfiled = segs.length ? (await pressSegments.unassigned(release.campaign_id)).length : 0;
    const sendableOf = (x) => Math.max(0, (x.member_count || 0) - (x.suppressed_count || 0));

    let audienceBlock;
    if (segs.length) {
      const lines = segs.map((x) => {
        const bits = [`${sendableOf(x)} sendable of ${x.member_count || 0}`];
        if (x.country_excluded_count) bits.push(`${x.country_excluded_count} in an excluded country`);
        if (x.release_excluded_count) bits.push(`${x.release_excluded_count} held back by name`);
        if ((x.tags || []).length) bits.push(`tags: ${x.tags.join(', ')}`);
        if (x.sent_at) bits.push('ALREADY SENT');
        bits.push(x.intro ? 'has its own tailored intro' : 'uses the shared pitch');
        return `- ${x.name}: ${bits.join('; ')}`;
      });
      if (unfiled) lines.push(`- (${unfiled} contacts in no audience — they get the shared pitch)`);
      const total = segs.reduce((n, x) => n + sendableOf(x), 0);
      audienceBlock = `${total} journalists across ${segs.length} audience${segs.length === 1 ? '' : 's'}, each with its own copy:\n${lines.join('\n')}`;
    } else {
      audienceBlock = `${recipientCount != null ? `${recipientCount} journalists` : 'unknown size'}${tags.length ? `, from segments: ${tags.join(', ')}` : ' (no tags selected)'}`;
    }

    const story = (release.body_html || release.summary || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    // Say when we cut it. The reviewer used to read its own 1,800-character cut
    // as a truncated press release and flag the copy for it.
    const storyText = story.length > 4000
      ? `${story.slice(0, 4000)}\n[Excerpt ends here — this cut is ours, for length. The release itself continues.]`
      : story;

    const seqLabel = (x) => (x.step_number === 1 ? 'Release' : `Follow-up ${x.step_number - 1}`);
    let seq = steps.map((x) => `${seqLabel(x)} (day ${x.delay_days}): ${x.subject || '(no subject)'}`).join('\n');
    // Per-audience subject overrides. Reviewing only the shared row would judge
    // subject lines nobody receives.
    const tailored = segs.filter((x) => Object.keys(x.subjects || {}).length);
    if (tailored.length) {
      seq += `\n\nSubject lines overridden per audience (these are what actually goes out):`;
      for (const x of tailored) {
        for (const st of steps) {
          const subj = (x.subjects || {})[String(st.step_number)];
          if (subj) seq += `\n- ${x.name} · ${seqLabel(st)} (day ${st.delay_days}): ${subj}`;
        }
      }
    }

    const claude = require('../services/claude');
    const system = 'You are a senior PR account director reviewing a press campaign before it goes out. Be candid and specific — you would rather flag a real problem than rubber-stamp. British English.';
    const user = `Review this press campaign and judge whether it looks ready to send. Consider: does the audience fit the story and is it a sensible size (not so broad it looks like spam, not so tiny it won't land coverage)? Are the subject lines distinct, specific and enticing? Is the follow-up cadence reasonable?

A campaign can carry several audiences, each with its own list and its own copy. Judge the ones listed below; do not treat a release that uses audiences as having no audience. Journalists already excluded by country or held back by name are out of the sendable figures given — that is the operator's deliberate choice, not a problem to flag.

STORY HEADLINE: ${release.title}
STORY: ${storyText}
CLIENT: ${release.client_name}

AUDIENCE: ${audienceBlock}

SEQUENCE (subject line per step):
${seq || '(no steps)'}

Return ONLY JSON:
{
  "rating": "good" | "ok" | "concerns",
  "verdict": "<one or two sentences, plain English, on whether this is a good campaign to send>",
  "checks": [ { "label": "<short area, e.g. Audience fit>", "status": "good" | "warn", "note": "<= 16 words" } ]
}`;
    const text = await claude.callClaude({ max_tokens: 800, system, user, feature: 'press_audience', clientId: release.client_id });
    let out = { rating: 'ok', verdict: '', checks: [] };
    const fence = text.match(/```json\s*([\s\S]*?)```/i) || text.match(/```\s*(\{[\s\S]*?\})\s*```/);
    const body = fence ? fence[1] : text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
    try { const v = JSON.parse(body.trim()); if (v && typeof v === 'object') out = v; } catch { out.verdict = text.trim().slice(0, 400); }
    res.json(out);
  } catch (err) {
    console.error('[press] review failed:', err.message);
    res.status(502).json({ error: err.message });
  }
});

// Send the release to a list of journalists. Behind the scenes we
// create one outreach_campaign per release so the follow-ups + replies
// flow through the existing outreach_sends + scheduler pipeline.
// The effective sender identity for this client — what a release will go out
// as. The press build flow shows this up front and flags when it's defaulting
// to the platform address so the AM never sends blind. See outreachSender.
router.get('/clients/:clientId/sender', async (req, res) => {
  try {
    res.json(await outreachSender.resolveSender(req.params.clientId));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Dry run before a send: of the chosen recipients, how many already have this
// release queued/sent for this campaign (so a re-send won't touch them) and how
// many are genuinely new. Lets the UI say "108 already emailed, 1,886 new" and
// stops the AM worrying about double-sends. The actual send is idempotent
// regardless (NOT EXISTS guard below) — this just makes that visible up front.
router.post('/releases/:id/send-plan', async (req, res) => {
  const { contact_ids } = req.body || {};
  if (!Array.isArray(contact_ids) || !contact_ids.length) return res.json({ total: 0, already: 0, new: 0, held_back: 0 });
  try {
    const { rows: relRows } = await pool.query('SELECT campaign_id, client_id, excluded_contacts FROM outreach_press_releases WHERE id = $1', [req.params.id]);
    if (!relRows.length) return res.status(404).json({ error: 'Press release not found' });
    const campaignId = relRows[0].campaign_id;
    const { rows: valid } = await pool.query('SELECT id FROM outreach_contacts WHERE id = ANY($1::uuid[])', [contact_ids]);
    // Mirror /send exactly, so the confirm dialog's numbers match what the
    // send actually does. A plan that promises 400 and then queues 388 is
    // worse than no plan.
    const excluded = await excludedIdsForRelease(relRows[0]);
    const ids = valid.map((r) => r.id).filter((id) => !excluded.has(String(id)));
    const heldBack = valid.length - ids.length;
    let already = 0;
    if (campaignId && ids.length) {
      const { rows } = await pool.query(
        `SELECT COUNT(DISTINCT contact_id)::int AS n FROM outreach_sends
          WHERE campaign_id = $1 AND contact_id = ANY($2::uuid[])`,
        [campaignId, ids]
      );
      already = rows[0]?.n || 0;
    }
    const fresh = Math.max(0, ids.length - already);
    // Pre-spend estimate: personalising a pitch for each NEW recipient is the
    // dominant AI cost of a send (follow-ups are generated lazily, only for
    // opens). Surfaced so the confirm dialog can warn before a big send.
    let est = null;
    try { est = await require('../services/budget').estimatePressSendUsd(fresh); }
    catch { /* estimate is best-effort — never block the plan on it */ }
    res.json({ total: ids.length, already, new: fresh, held_back: heldBack, est_cost_usd: est ? est.est_usd : null });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// A send can be queued for later. `send_at` is an ISO timestamp from the
// operator's browser, so it carries their offset and we never have to guess a
// timezone. Returns null for "now", which the queue SQL COALESCEs to NOW().
// Anything already past (or within a minute) is a send-now: a schedule that
// quietly lands in the past would look queued and go out immediately.
const MAX_SCHEDULE_DAYS = 90;
function parseSendAt(raw) {
  if (raw == null || raw === '') return null;
  const t = new Date(raw);
  if (Number.isNaN(t.getTime())) { const e = new Error('That send time is not a valid date.'); e.status = 400; throw e; }
  const ms = t.getTime() - Date.now();
  if (ms <= 60000) return null;
  if (ms > MAX_SCHEDULE_DAYS * 86400000) {
    const e = new Error(`That is more than ${MAX_SCHEDULE_DAYS} days away — pick a nearer send time.`);
    e.status = 400; throw e;
  }
  return t.toISOString();
}

router.post('/releases/:id/send', async (req, res) => {
  const { contact_ids } = req.body || {};
  if (!Array.isArray(contact_ids) || !contact_ids.length) return res.status(400).json({ error: 'contact_ids required' });
  try {
    const { rows: relRows } = await pool.query('SELECT * FROM outreach_press_releases WHERE id = $1', [req.params.id]);
    if (!relRows.length) return res.status(404).json({ error: 'Press release not found' });
    const release = relRows[0];
    const sendAt = parseSendAt(req.body?.send_at);

    // The campaign and its sequences already exist — created at release
    // save time. Just flip it to active on the first send.
    const campaignId = release.campaign_id;
    if (!campaignId) return res.status(400).json({ error: 'Release has no campaign — re-save the release.' });
    await pool.query("UPDATE outreach_campaigns SET status = 'active', launched_at = COALESCE(launched_at, NOW()) WHERE id = $1", [campaignId]);

    // Everything below is set-based so even a 2,000-recipient list queues in
    // milliseconds. Crucially we do NOT generate the per-recipient emails here
    // — that happens lazily at dispatch time (see outreachSender's press path),
    // paced by the send cron. Generating up-front meant ~1 AI call per recipient
    // inside this request, which timed out large sends and stuck the UI on
    // "Queueing…".
    const { rows: valid } = await pool.query(
      'SELECT id FROM outreach_contacts WHERE id = ANY($1::uuid[])',
      [contact_ids]
    );
    // Hold back anyone excluded, either permanently for this client or for
    // this release only. The dispatch gate enforces this too and is the
    // authoritative stop; filtering here as well means we never create sends
    // that are only going to be cancelled, so the queued count the AM sees is
    // the number of emails that will actually go out.
    const excluded = await excludedIdsForRelease(release);
    const ids = valid.map((r) => r.id).filter((id) => !excluded.has(String(id)));
    const heldBack = valid.length - ids.length;
    if (!ids.length) {
      return res.status(400).json({
        error: heldBack
          ? `All ${heldBack} of those contacts are excluded from this release.`
          : 'None of those contacts exist.',
        held_back: heldBack,
      });
    }

    // Attach to the release's client + the campaign (idempotent) so the
    // unsubscribe + per-client lists stay consistent.
    await pool.query(
      `INSERT INTO outreach_contact_clients (contact_id, client_id)
       SELECT id, $2 FROM unnest($1::uuid[]) AS t(id) ON CONFLICT DO NOTHING`,
      [ids, release.client_id]
    );
    await pool.query(
      `INSERT INTO outreach_campaign_contacts (campaign_id, contact_id)
       SELECT $1, id FROM unnest($2::uuid[]) AS t(id) ON CONFLICT DO NOTHING`,
      [campaignId, ids]
    );

    // One pending send per (recipient × sequence step). NOT EXISTS makes a
    // re-send — or a retry after a previous attempt timed out mid-way — top up
    // only the missing rows instead of double-queueing anyone.
    // Follow-ups are dated from when the release lands, not from when the
    // operator pressed the button. Schedule for 8am and a "day 5" follow-up is
    // five days after 8am, not five days after the 11pm click.
    const { rowCount: queued } = await pool.query(
      `INSERT INTO outreach_sends (campaign_id, contact_id, sequence_id, status, scheduled_at)
       SELECT $1, c.id, s.id, 'pending',
              COALESCE($3::timestamptz, NOW()) + make_interval(days => s.delay_days)
         FROM unnest($2::uuid[]) AS c(id)
         CROSS JOIN outreach_sequences s
        WHERE s.campaign_id = $1
          AND NOT EXISTS (
            SELECT 1 FROM outreach_sends os
             WHERE os.campaign_id = $1 AND os.contact_id = c.id AND os.sequence_id = s.id
          )`,
      [campaignId, ids, sendAt]
    );

    // Step 1 sends become due immediately (delay_days 0) and are dispatched by
    // the outreach-send cron on its next tick (≤3 min), which also applies the
    // per-mailbox caps, warm-up and pacing. There is no synchronous blast here
    // by design — that's what keeps large sends paced and deliverable.
    res.json({ campaign_id: campaignId, queued, held_back: heldBack, scheduled_at: sendAt });
  } catch (err) {
    console.error('[press] send failed:', err.message);
    res.status(err.status || 502).json({ error: err.message });
  }
});


// Call back a send that has not gone out yet. Scheduling for the morning is
// only safe if you can change your mind before the morning: without this, a
// release queued at 11pm for 8am could not be stopped at all.
//
// Everything still pending is removed, for journalists who have had nothing
// from this campaign yet. Anyone already emailed keeps their follow-up
// schedule — pulling those would silently drop the sequence on people who are
// already in the middle of it. Cancelling only the future-dated rows would be
// worse than useless: it would leave the release itself to go out with its
// follow-ups stripped off.
router.post('/releases/:id/cancel-scheduled', async (req, res) => {
  try {
    const rel = await campaignForRelease(req.params.id);
    assertClientAccess(req, rel.client_id);
    // DELETE rather than status='cancelled': the queue's NOT EXISTS guard keys
    // on the row existing at all, so a cancelled row would silently block the
    // re-send that cancelling is meant to make possible.
    const { rowCount: cancelled } = await pool.query(
      `DELETE FROM outreach_sends os
        WHERE os.campaign_id = $1
          AND os.status = 'pending'
          AND NOT EXISTS (
            SELECT 1 FROM outreach_sends prior
             WHERE prior.campaign_id = os.campaign_id
               AND prior.contact_id = os.contact_id
               AND prior.status IN ('sent', 'sending', 'failed')
          )`,
      [rel.campaign_id]
    );
    const reopened = await pressSegments.reopenUnsent(rel.campaign_id);
    res.json({ cancelled, reopened });
  } catch (err) { sendErr(res, err, 'cancel scheduled send'); }
});

// What is queued but not yet gone, so the UI can say "2,180 scheduled for
// Wednesday 08:00" and offer to call it back.
router.get('/releases/:id/scheduled', async (req, res) => {
  try {
    const rel = await campaignForRelease(req.params.id);
    assertClientAccess(req, rel.client_id);
    const { rows } = await pool.query(
      `SELECT COUNT(DISTINCT os.contact_id)::int AS recipients,
              MIN(os.scheduled_at) AS send_at
         FROM outreach_sends os
         JOIN outreach_sequences seq ON seq.id = os.sequence_id
        WHERE os.campaign_id = $1 AND os.status = 'pending'
          AND os.scheduled_at > NOW() AND seq.step_number = 1`,
      [rel.campaign_id]
    );
    const r = rows[0] || {};
    res.json({ recipients: r.recipients || 0, send_at: r.send_at || null });
  } catch (err) { sendErr(res, err, 'read scheduled send'); }
});

// ── Audiences within a release ───────────────────────────────────────────────
//
// One release, several named audiences, each with its own subject lines, intro
// and follow-ups. Membership lives on outreach_campaign_contacts (primary key
// campaign_id + contact_id), so a contact cannot be in two audiences on one
// release. See services/pressSegments.js and migration 191.

const pressSegments = require('../services/pressSegments');

/** Resolve a release to its campaign, refusing if it has none yet. */
async function campaignForRelease(releaseId) {
  const { rows } = await pool.query(
    'SELECT id, campaign_id, client_id FROM outreach_press_releases WHERE id = $1',
    [releaseId]
  );
  if (!rows.length) { const e = new Error('Press release not found'); e.status = 404; throw e; }
  if (!rows[0].campaign_id) {
    const e = new Error('This release has no pitch campaign yet — create one first.');
    e.status = 400; throw e;
  }
  return rows[0];
}

function sendErr(res, err, where) {
  console.error(`[press] ${where} failed:`, err.message);
  res.status(err.status || 500).json({ error: err.message });
}

router.get('/releases/:id/segments', async (req, res) => {
  try {
    const rel = await campaignForRelease(req.params.id);
    assertClientAccess(req, rel.client_id);
    const [segments, unassigned] = await Promise.all([
      pressSegments.list(rel.campaign_id),
      pressSegments.unassigned(rel.campaign_id),
    ]);
    res.json({ segments, unassigned, campaign_id: rel.campaign_id });
  } catch (err) { sendErr(res, err, 'list audiences'); }
});

router.post('/releases/:id/segments', async (req, res) => {
  try {
    const rel = await campaignForRelease(req.params.id);
    assertClientAccess(req, rel.client_id);
    const seg = await pressSegments.create({
      campaignId: rel.campaign_id,
      name: req.body?.name,
      tags: Array.isArray(req.body?.tags) ? req.body.tags : [],
    });
    res.status(201).json(seg);
  } catch (err) { sendErr(res, err, 'create audience'); }
});

router.patch('/segments/:segId', async (req, res) => {
  try { res.json(await pressSegments.update(req.params.segId, req.body || {})); }
  catch (err) { sendErr(res, err, 'update audience'); }
});

router.post('/segments/:segId/lock', async (req, res) => {
  try { res.json(await pressSegments.setLocked(req.params.segId, req.body?.locked !== false)); }
  catch (err) { sendErr(res, err, 'lock audience'); }
});

router.delete('/segments/:segId', async (req, res) => {
  try { res.json(await pressSegments.remove(req.params.segId)); }
  catch (err) { sendErr(res, err, 'delete audience'); }
});

// The audience's sendable members, for the preview picker. Returns exactly the
// people who will be emailed, so "preview this audience" and "send this
// audience" can never disagree about who is in it.
router.get('/segments/:segId/members', async (req, res) => {
  try {
    res.json({ members: await pressSegments.members(req.params.segId, req.query?.limit) });
  } catch (err) { sendErr(res, err, 'list audience members'); }
});

// Add contacts. Anyone already in a different audience on this release comes
// back as a conflict rather than being moved: that is the dedupe, and it is the
// operator's call because it changes which pitch they receive.
router.post('/segments/:segId/members', async (req, res) => {
  try {
    res.json(await pressSegments.assign({
      segmentId: req.params.segId,
      contactIds: Array.isArray(req.body?.contact_ids) ? req.body.contact_ids : [],
    }));
  } catch (err) { sendErr(res, err, 'add audience members'); }
});

router.post('/segments/:segId/resolve', async (req, res) => {
  try {
    res.json(await pressSegments.resolve({
      segmentId: req.params.segId,
      contactIds: Array.isArray(req.body?.contact_ids) ? req.body.contact_ids : [],
      action: req.body?.action,
    }));
  } catch (err) { sendErr(res, err, 'resolve audience overlap'); }
});

router.delete('/segments/:segId/members', async (req, res) => {
  try {
    res.json(await pressSegments.unfile({
      segmentId: req.params.segId,
      contactIds: Array.isArray(req.body?.contact_ids) ? req.body.contact_ids : [],
    }));
  } catch (err) { sendErr(res, err, 'remove audience members'); }
});

// One AI draft for this audience: an intro that leans into its patch, plus a
// shared set of follow-ups. One call per audience, not one per journalist, so a
// five-audience release costs about five drafts.
router.post('/segments/:segId/shared-pitch', async (req, res) => {
  try {
    const seg = await pressSegments.get(req.params.segId);
    const state = pressSegments.editableState(seg);
    if (!state.ok) return res.status(409).json({ error: state.reason });
    const { rows } = await pool.query(
      'SELECT * FROM outreach_press_releases WHERE campaign_id = $1 LIMIT 1', [seg.campaign_id]);
    if (!rows.length) return res.status(404).json({ error: 'Press release for this audience not found' });
    const release = rows[0];
    const audience = { name: seg.name, tags: seg.tags || [] };
    const sender = { name: 'Daniel Nelson', first_name: 'Daniel', company: 'October Communications' };

    const intro = await pressRelease.generateSharedPitch({
      release, brandBriefing: release.briefing_field, sender, audience,
    });
    let followups = [];
    if (req.body?.with_followups !== false) {
      try {
        followups = await pressRelease.generateSharedFollowUps({
          release, brandBriefing: release.briefing_field, sender, audience,
        });
      } catch (e) {
        // Keep the intro — it is the expensive half and the one that must exist.
        console.error('[press] audience follow-ups failed (intro kept):', e.message);
      }
    }
    const lean = (Array.isArray(followups) ? followups : []).slice(0, 10).map((c) => ({
      subject: typeof c?.subject === 'string' ? c.subject.slice(0, 300) : null,
      body: typeof c?.body === 'string' ? c.body.slice(0, 20000) : '',
    }));
    res.json(await pressSegments.update(seg.id, { intro: intro.slice(0, 40000), followups: lean }));
  } catch (err) { sendErr(res, err, 'draft audience pitch'); }
});

// What sending this audience would do. Mirrors /releases/:id/send-plan so the
// confirm dialog's numbers match the send exactly.
router.post('/segments/:segId/send-plan', async (req, res) => {
  try {
    const seg = await pressSegments.get(req.params.segId);
    if (!seg) return res.status(404).json({ error: 'Audience not found' });
    const { rows } = await pool.query(
      'SELECT * FROM outreach_press_releases WHERE campaign_id = $1 LIMIT 1', [seg.campaign_id]);
    if (!rows.length) return res.status(404).json({ error: 'Press release for this audience not found' });
    const release = rows[0];

    const excluded = await excludedIdsForRelease(release);
    const ids = (await pressSegments.memberIds(seg.id)).filter((id) => !excluded.has(String(id)));
    const { rows: alreadyRows } = await pool.query(
      `SELECT COUNT(DISTINCT contact_id)::int AS n FROM outreach_sends
        WHERE campaign_id = $1 AND contact_id = ANY($2::uuid[])`,
      [seg.campaign_id, ids.length ? ids : [null]]
    );
    const already = ids.length ? (alreadyRows[0]?.n || 0) : 0;
    const fresh = Math.max(0, ids.length - already);
    // An audience with its own intro sends shared copy, so there is no
    // per-recipient AI cost at all. Only an untailored one pays per journalist.
    let est = null;
    if (!(seg.intro || '').trim() && release.followups_ai !== false) {
      try { est = await require('../services/budget').estimatePressSendUsd(fresh); } catch { /* best effort */ }
    }
    res.json({
      audience: seg.name, total: ids.length, already, new: fresh,
      tailored: !!(seg.intro || '').trim(),
      est_cost_usd: est ? est.est_usd : 0,
    });
  } catch (err) { sendErr(res, err, 'audience send plan'); }
});

// Queue one audience. Separate from the release-level send so audiences can go
// out in waves, and so a wrong intro on one audience cannot take the rest with
// it. Marks the audience sent, which freezes its membership and copy.
router.post('/segments/:segId/send', async (req, res) => {
  try {
    const seg = await pressSegments.get(req.params.segId);
    const state = pressSegments.editableState(seg);
    if (!state.ok) return res.status(409).json({ error: state.reason });
    const sendAt = parseSendAt(req.body?.send_at);
    const { rows } = await pool.query(
      'SELECT * FROM outreach_press_releases WHERE campaign_id = $1 LIMIT 1', [seg.campaign_id]);
    if (!rows.length) return res.status(404).json({ error: 'Press release for this audience not found' });
    const release = rows[0];

    const excluded = await excludedIdsForRelease(release);
    const all = await pressSegments.memberIds(seg.id);
    const ids = all.filter((id) => !excluded.has(String(id)));
    const heldBack = all.length - ids.length;
    if (!ids.length) {
      return res.status(400).json({
        error: heldBack
          ? `Everyone in "${seg.name}" is excluded from this release.`
          : `"${seg.name}" has nobody in it to send to.`,
        held_back: heldBack,
      });
    }

    await pool.query(
      "UPDATE outreach_campaigns SET status = 'active', launched_at = COALESCE(launched_at, NOW()) WHERE id = $1",
      [seg.campaign_id]
    );
    // Same set-based queue as the release-level send: one pending row per
    // (recipient x sequence step), NOT EXISTS so a retry tops up rather than
    // double-queueing. Sequences stay per campaign — the audience supplies the
    // copy at render time, not extra sequence rows — so no cross-product.
    const { rowCount: queued } = await pool.query(
      `INSERT INTO outreach_sends (campaign_id, contact_id, sequence_id, status, scheduled_at)
       SELECT $1, c.id, s.id, 'pending',
              COALESCE($3::timestamptz, NOW()) + make_interval(days => s.delay_days)
         FROM unnest($2::uuid[]) AS c(id)
         CROSS JOIN outreach_sequences s
        WHERE s.campaign_id = $1
          AND NOT EXISTS (
            SELECT 1 FROM outreach_sends os
             WHERE os.campaign_id = $1 AND os.contact_id = c.id AND os.sequence_id = s.id
          )`,
      [seg.campaign_id, ids, sendAt]
    );
    await pressSegments.markSent(seg.id);
    res.json({ audience: seg.name, queued, recipients: ids.length, held_back: heldBack, scheduled_at: sendAt });
  } catch (err) { sendErr(res, err, 'audience send'); }
});


// ── Countries ────────────────────────────────────────────────────────────────
//
// Country on a journalist is derived from data Corbel already holds (the outlet's
// country, the location text, the email TLD) with no model call. An unresolved
// country stays NULL, because a guess would silently send a release to someone
// the operator told it to hold back. See services/contactCountry.js.

const contactCountry = require('../services/contactCountry');

// How much of the media library has a country, broken down by country and by how
// it was derived. This is the number that decides whether a country exclusion is
// worth trusting, so it is a screen of its own rather than a footnote.
router.get('/countries', async (_req, res) => {
  try { res.json(await contactCountry.coverage()); }
  catch (err) { sendErr(res, err, 'country coverage'); }
});

// Run the derivation. Free and idempotent: re-running only fills gaps and
// upgrades a value to a better-sourced one, and never overwrites a country typed
// by a person. `dry_run` reports what it would change without writing.
router.post('/countries/backfill', async (req, res) => {
  try {
    // The media library is shared across every client, so a backfill is an
    // agency-wide write. Viewers never get it.
    if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Admins only' });
    res.json(await contactCountry.backfill({
      dryRun: req.body?.dry_run === true,
      limit: Math.min(Number(req.body?.limit) || 50000, 200000),
    }));
  } catch (err) { sendErr(res, err, 'country backfill'); }
});

// Correct one journalist's country by hand. 'manual' outranks every derivation,
// so a later backfill leaves it alone.
router.put('/contacts/:contactId/country', async (req, res) => {
  try {
    if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Admins only' });
    res.json(await contactCountry.setManual(req.params.contactId, req.body?.country));
  } catch (err) { sendErr(res, err, 'set contact country'); }
});

// A release's country exclusions, and what to do with contacts whose country is
// unknown. Enforced in the dispatch gate as well as here, so a country resolved
// between queueing and dispatch is still caught.
router.get('/releases/:id/country-exclusions', async (req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT client_id, excluded_countries, unknown_country_policy FROM outreach_press_releases WHERE id = $1',
      [req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Press release not found' });
    assertClientAccess(req, rows[0].client_id);
    res.json({
      excluded_countries: rows[0].excluded_countries || [],
      unknown_country_policy: rows[0].unknown_country_policy || 'send',
    });
  } catch (err) { sendErr(res, err, 'read country exclusions'); }
});

router.put('/releases/:id/country-exclusions', async (req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT client_id FROM outreach_press_releases WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Press release not found' });
    assertClientAccess(req, rows[0].client_id);

    const countries = Array.isArray(req.body?.excluded_countries)
      ? [...new Set(req.body.excluded_countries
          .map((c) => String(c || '').trim())
          .filter(Boolean)
          // Store the canonical spelling, so an exclusion typed as "UK" matches
          // the contacts stored as "United Kingdom".
          .map((c) => contactCountry.normaliseCountry(c) || c))]
      : [];
    const policy = req.body?.unknown_country_policy === 'hold' ? 'hold' : 'send';

    const { rows: out } = await pool.query(
      `UPDATE outreach_press_releases
          SET excluded_countries = $2::text[], unknown_country_policy = $3
        WHERE id = $1
        RETURNING excluded_countries, unknown_country_policy`,
      [req.params.id, countries, policy]
    );
    res.json(out[0]);
  } catch (err) { sendErr(res, err, 'save country exclusions'); }
});

module.exports = router;
