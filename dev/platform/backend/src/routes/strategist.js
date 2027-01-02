const express = require('express');
const fs = require('fs');
const { marked } = require('marked');
const router = express.Router();
const pool = require('../db');
const { authenticate } = require('../middleware/auth');
const { loadVisibleClientIds, requireClientAccess, assertClientAccess } = require('../middleware/clientAccess');
const strategistReport = require('../services/strategistReport');
const briefing = require('../services/strategist/briefing');
const organisationIdentity = require('../services/organisationIdentity');
const briefingExport = require('../services/strategist/briefingExport');
const pdfService = require('../services/pdfService');

router.use(authenticate);
router.use(loadVisibleClientIds);
router.use(requireClientAccess({ paramNames: ['clientId'] }));

// List of Strategist reports for a client, newest first. Returns a
// lightweight summary (no markdown body) so the sidebar list paints
// fast — fetch the full report via GET /reports/:id.
router.get('/clients/:clientId/reports', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, period_start, period_end, generated_at, status, trigger,
              read_at,
              CASE WHEN markdown IS NULL THEN 0 ELSE LENGTH(markdown) END AS markdown_len,
              error_message
         FROM strategist_reports
        WHERE client_id = $1
        ORDER BY generated_at DESC
        LIMIT 50`,
      [req.params.clientId]
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Single report including the full markdown body. Verifies the caller can
// see the underlying client.
router.get('/reports/:id', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT * FROM strategist_reports WHERE id = $1`,
      [req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Report not found' });
    assertClientAccess(req, rows[0].client_id);
    res.json(rows[0]);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// Mark a report as read — used by the dashboard "unread" badge. POST so
// the GET above stays cacheable.
router.post('/reports/:id/read', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT client_id FROM strategist_reports WHERE id = $1`,
      [req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Report not found' });
    assertClientAccess(req, rows[0].client_id);
    await pool.query(
      `UPDATE strategist_reports SET read_at = COALESCE(read_at, NOW()) WHERE id = $1`,
      [req.params.id]
    );
    res.json({ ok: true });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// PDF rendering — same masthead + footer chrome as the client-facing
// reports, but body is the Strategist's markdown. Streams the file inline
// so the browser previews it; the AM can hit ⌘S to keep a copy.
router.get('/reports/:id/pdf', async (req, res) => {
  try {
    const { rows } = await pool.query(`SELECT r.*, cl.name AS client_name FROM strategist_reports r JOIN clients cl ON cl.id = r.client_id WHERE r.id = $1`, [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Report not found' });
    const report = rows[0];
    assertClientAccess(req, report.client_id);
    if (report.status !== 'completed' || !report.markdown) {
      return res.status(400).json({ error: 'Report not ready' });
    }

    const period = `${new Date(report.period_start).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })} – ${new Date(report.period_end).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`;
    const markdownHtml = marked.parse(report.markdown, { gfm: true, breaks: false });
    const html = pdfService.buildStrategistReportHtml({
      clientName: report.client_name,
      period,
      markdownHtml,
    });
    // The first line is the point of this footer and is not the tenant's to
    // set. The rest is whose briefing it is.
    const footerLines = [
      'Internal · Strategist briefing for the AM — not for client distribution.',
      ...(await organisationIdentity.footerLines({ confidential: false })).slice(1),
    ].filter(Boolean);
    const pdfPath = await pdfService.generatePDF(`strategist-${report.id}`, html, { printFooter: true, footerLines });

    const safeClient = String(report.client_name || 'client').replace(/[^a-z0-9-]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase();
    res.set('Content-Type', 'application/pdf');
    res.set('Content-Disposition', `inline; filename="strategist-${safeClient}-${report.period_end}.pdf"`);
    fs.createReadStream(pdfPath).pipe(res);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

router.delete('/reports/:id', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT client_id FROM strategist_reports WHERE id = $1`,
      [req.params.id]
    );
    if (!rows.length) return res.status(404).end();
    assertClientAccess(req, rows[0].client_id);
    await pool.query(`DELETE FROM strategist_reports WHERE id = $1`, [req.params.id]);
    res.status(204).end();
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// Kick off a new report. Synchronous so the UI can show the markdown
// once it returns — Claude usually takes 30-60s. Reasonable to wait.
router.post('/clients/:clientId/reports/generate', async (req, res) => {
  const periodDays = Math.max(1, Math.min(90, parseInt(req.body?.period_days, 10) || 7));
  try {
    const id = await strategistReport.generate({
      clientId: req.params.clientId,
      periodDays,
      trigger: 'manual',
    });
    const { rows } = await pool.query(`SELECT * FROM strategist_reports WHERE id = $1`, [id]);
    res.json(rows[0]);
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

// On-demand email — same payload as the Monday cron job. Lets the AM
// preview / re-send a briefing without waiting for the next Monday.
// Recipients resolution: explicit body.to override → client's
// strategist_recipients → STRATEGIST_RECIPIENTS env var.
router.post('/reports/:id/email', async (req, res) => {
  const { to: toOverride } = req.body || {};
  try {
    const { rows: rows1 } = await pool.query(
      `SELECT r.id, r.client_id, r.period_start, r.period_end, r.markdown,
              c.name AS client_name, c.strategist_recipients
         FROM strategist_reports r JOIN clients c ON c.id = r.client_id
        WHERE r.id = $1`,
      [req.params.id]
    );
    if (!rows1.length) return res.status(404).json({ error: 'Report not found' });
    const r = rows1[0];
    const { rows: actionRows } = await pool.query(
      `SELECT text FROM strategist_recommendations WHERE report_id = $1 ORDER BY position ASC`,
      [r.id]
    );
    const envRecipients = (process.env.STRATEGIST_RECIPIENTS || '').split(/[,\n]/).map(s => s.trim()).filter(Boolean);
    const clientRecipients = (r.strategist_recipients || '').split(/[,\n]/).map(s => s.trim()).filter(Boolean);
    const overrideRecipients = (toOverride || '').split(/[,\n]/).map(s => s.trim()).filter(Boolean);
    const to = overrideRecipients.length ? overrideRecipients : (clientRecipients.length ? clientRecipients : envRecipients);
    if (!to.length) return res.status(400).json({ error: 'No recipients configured. Add some to the Recipients box on this client, or set STRATEGIST_RECIPIENTS in the server .env.' });
    const period = r.period_start && r.period_end ? `${r.period_start} – ${r.period_end}` : '';
    const platformUrl = process.env.PLATFORM_URL || '';
    // The Strategist left Paid when it became its own tab on the client page;
    // this link did not follow it, so the manual send has been mailing clients
    // a URL that lands on Paid with no briefing on it. Matches the Monday
    // email in scheduler.js. No `report` param: nothing reads one, and the
    // panel opens the newest briefing, which is the one just sent.
    const reportUrl = platformUrl ? `${platformUrl}/clients/${r.client_id}/dashboard/strategist` : null;
    const emailService = require('../services/emailService');
    await emailService.sendStrategistBriefing({
      to, clientName: r.client_name, period,
      markdown: r.markdown || '_Briefing has no content._',
      recommendations: actionRows.map(a => a.text),
      reportUrl,
    });
    res.json({ ok: true, sent_to: to });
  } catch (err) {
    console.error('[strategist] manual email failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// ─── Recommendation checklist ────────────────────────────────────
// Each row in strategist_recommendations is one numbered item parsed
// from the briefing's Recommendations section. AM ticks them off; next
// week's briefing knows what was done.

router.get('/reports/:id/actions', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, position, text, done, done_at, done_by, notes
         FROM strategist_recommendations
        WHERE report_id = $1 ORDER BY position ASC`,
      [req.params.id]
    );
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.patch('/actions/:id', async (req, res) => {
  const { done, notes } = req.body || {};
  try {
    const { rows } = await pool.query(
      `UPDATE strategist_recommendations
          SET done = COALESCE($1, done),
              notes = COALESCE($2, notes),
              done_at = CASE
                WHEN $1 IS TRUE  AND done = false THEN NOW()
                WHEN $1 IS FALSE THEN NULL
                ELSE done_at END,
              done_by = CASE
                WHEN $1 IS TRUE  AND done = false THEN $3
                WHEN $1 IS FALSE THEN NULL
                ELSE done_by END
        WHERE id = $4
        RETURNING id, position, text, done, done_at, done_by, notes`,
      [typeof done === 'boolean' ? done : null, notes ?? null, req.user?.id || null, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Action not found' });
    res.json(rows[0]);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ─── Unified cross-PESO briefing ─────────────────────────────────────────────
// A whole-client briefing (Paid/Earned/Shared/Owned + synthesis) with one
// prioritised, pillar-tagged task list. See services/strategist/briefing.js.

router.post('/clients/:clientId/briefing/generate', async (req, res) => {
  const days = Math.max(7, Math.min(120, parseInt(req.body?.days, 10) || 30));
  try {
    const id = await briefing.generate({ clientId: req.params.clientId, days, trigger: 'manual' });
    const { rows } = await pool.query('SELECT * FROM strategist_briefings WHERE id = $1', [id]);
    res.json(rows[0]);
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

// The open queue for a client, straight from the latest completed briefing.
//
// Built for the analyst panel, which showed the queue as a second tab and so
// could not afford the two round trips of "list the briefings, then fetch the
// newest one". That tab is gone: one list with two homes had no identity in
// either, and the queue now lives only on the Strategist, where it is the
// point of the page.
//
// The route stays because it is the cheapest read of "what is open on this
// client" — one query, no synthesis, no pillar analyses — and the Monday email
// and anything else wanting that answer should use it rather than fetching a
// whole briefing. Nothing in the frontend calls it today.
router.get('/clients/:clientId/queue', async (req, res) => {
  try {
    const { rows: brows } = await pool.query(
      `SELECT id, generated_at FROM strategist_briefings
        WHERE client_id = $1 AND status = 'completed'
        ORDER BY generated_at DESC LIMIT 1`, [req.params.clientId]);
    if (!brows.length) return res.json({ briefing_id: null, generated_at: null, items: [] });

    const { rows } = await pool.query(
      `SELECT id, pillar, priority, position, text, rationale, done, first_raised_at
         FROM strategist_briefing_recommendations
        WHERE briefing_id = $1 AND done = false
        ORDER BY CASE WHEN priority = 'crucial' THEN 0 ELSE 1 END, position ASC`,
      [brows[0].id]);
    res.json({ briefing_id: brows[0].id, generated_at: brows[0].generated_at, items: rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/clients/:clientId/briefings', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, period_start, period_end, generated_at, status, trigger, read_at, error_message,
              CASE WHEN synthesis IS NULL THEN 0 ELSE LENGTH(synthesis) END AS synthesis_len
         FROM strategist_briefings WHERE client_id = $1
        ORDER BY generated_at DESC LIMIT 50`,
      [req.params.clientId]
    );
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/briefings/:id', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM strategist_briefings WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Briefing not found' });
    assertClientAccess(req, rows[0].client_id);
    const { rows: recs } = await pool.query(
      `SELECT id, pillar, priority, position, text, rationale, done, done_at, notes,
              first_raised_at, carried_from
         FROM strategist_briefing_recommendations WHERE briefing_id = $1
        ORDER BY position ASC`, [req.params.id]);
    res.json({ ...rows[0], recommendations: recs });
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

// Download a briefing as a branded document. Two audiences:
//   ?audience=internal (default) — the verbatim briefing: synthesis, per-pillar
//     analysis, task list and the data appendix. For the account lead.
//   ?audience=client — a Claude reframe as a client-facing progress report
//     (cached; ?refresh=1 regenerates). Meant to be edited before sending.
// Format is pdf or docx (Word — editable). Reuses the report export engine.
router.get('/briefings/:id/export.:format(pdf|docx)', async (req, res) => {
  const { id, format } = req.params;
  const audience = req.query.audience === 'client' ? 'client' : 'internal';
  try {
    const { rows } = await pool.query(
      `SELECT b.*, cl.name AS client_name FROM strategist_briefings b
         JOIN clients cl ON cl.id = b.client_id WHERE b.id = $1`, [id]);
    if (!rows.length) return res.status(404).json({ error: 'Briefing not found' });
    const b = rows[0];
    assertClientAccess(req, b.client_id);
    if (b.status !== 'completed') return res.status(400).json({ error: 'Briefing not ready' });

    let markdown, title;
    if (audience === 'client') {
      markdown = await briefing.clientReport(id, { force: req.query.refresh === '1' });
      title = `${b.client_name} — Marketing update`;
    } else {
      const { rows: recs } = await pool.query(
        `SELECT pillar, priority, position, text, done FROM strategist_briefing_recommendations
          WHERE briefing_id = $1 ORDER BY position ASC`, [id]);
      markdown = briefingExport.internalMarkdown({ briefing: b, recommendations: recs });
      title = `${b.client_name} — Strategist briefing`;
    }

    const chatExport = require('../services/chatExport');
    const generatedAt = b.generated_at ? new Date(b.generated_at) : new Date();
    const safe = String(b.client_name || 'client').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const filename = `${safe}-strategist-${audience}-${b.period_end || 'report'}.${format}`;

    if (format === 'pdf') {
      const buf = await chatExport.markdownToPdfBuffer(markdown, { title, clientName: b.client_name, generatedAt });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      return res.send(buf);
    }
    const buf = await chatExport.markdownToDocxBuffer(markdown, { title, clientName: b.client_name, generatedAt });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(buf);
  } catch (err) {
    console.error('[strategist] briefing export failed:', err);
    res.status(err.status || 500).json({ error: err.message });
  }
});

router.post('/briefings/:id/read', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT client_id FROM strategist_briefings WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Briefing not found' });
    assertClientAccess(req, rows[0].client_id);
    await pool.query('UPDATE strategist_briefings SET read_at = COALESCE(read_at, NOW()) WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

router.delete('/briefings/:id', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT client_id FROM strategist_briefings WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).end();
    assertClientAccess(req, rows[0].client_id);
    await pool.query('DELETE FROM strategist_briefings WHERE id = $1', [req.params.id]);
    res.status(204).end();
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

// Tick a task off the account-wide list.
router.patch('/briefing-actions/:id', async (req, res) => {
  const { done, notes } = req.body || {};
  try {
    const { rows } = await pool.query(
      `UPDATE strategist_briefing_recommendations
          SET done = COALESCE($1, done),
              notes = COALESCE($2, notes),
              done_at = CASE WHEN $1 IS TRUE AND done = false THEN NOW() WHEN $1 IS FALSE THEN NULL ELSE done_at END,
              done_by = CASE WHEN $1 IS TRUE AND done = false THEN $3 WHEN $1 IS FALSE THEN NULL ELSE done_by END
        WHERE id = $4
        RETURNING id, pillar, priority, position, text, done, done_at, notes`,
      [typeof done === 'boolean' ? done : null, notes ?? null, req.user?.id || null, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Action not found' });
    res.json(rows[0]);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Weekly-email opt-out toggle for this client.
router.put('/clients/:clientId/active', async (req, res) => {
  try {
    const active = !!req.body?.active;
    await pool.query('UPDATE clients SET strategist_active = $1 WHERE id = $2', [active, req.params.clientId]);
    res.json({ ok: true, strategist_active: active });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ─── Steer notes ─────────────────────────────────────────────────────────────
// The account lead's own thoughts that inform the next briefing. Typed here or
// promoted from a point in the ask-the-strategist chat. briefing.generate()
// reads them and weights them into every pass.

router.get('/clients/:clientId/steer', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, text, source, created_at FROM strategist_steer_notes
        WHERE client_id = $1 ORDER BY created_at DESC LIMIT 100`,
      [req.params.clientId]
    );
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/clients/:clientId/steer', async (req, res) => {
  const text = String(req.body?.text || '').trim();
  const source = req.body?.source === 'chat' ? 'chat' : 'note';
  if (!text) return res.status(400).json({ error: 'text required' });
  try {
    const { rows } = await pool.query(
      `INSERT INTO strategist_steer_notes (client_id, text, source, created_by)
       VALUES ($1, $2, $3, $4) RETURNING id, text, source, created_at`,
      [req.params.clientId, text.slice(0, 4000), source, req.user?.id || null]
    );
    res.json(rows[0]);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.delete('/steer/:id', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT client_id FROM strategist_steer_notes WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).end();
    assertClientAccess(req, rows[0].client_id);
    await pool.query('DELETE FROM strategist_steer_notes WHERE id = $1', [req.params.id]);
    res.status(204).end();
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

// GTM Brain Phase 0 — baseline snapshots of stale crucial items per client.
const baseline = require('../services/strategist/baseline');
// GTM Brain Phase 2 — outcome reader.
const outcome = require('../services/strategist/outcome');

router.get('/baselines', async (req, res) => {
  try {
    const rows = await baseline.getBaselines({ limit: Number(req.query.limit) || 52 });
    const latest = await baseline.latestSnapshot();
    res.json({ snapshots: rows, latest });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/clients/:clientId/baselines', async (req, res) => {
  try {
    const rows = await baseline.getBaselines({
      clientId: req.params.clientId,
      limit: Number(req.query.limit) || 52,
    });
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/baselines/capture', async (req, res) => {
  try {
    const result = await baseline.captureBaseline({ log: console.log });
    res.json(result);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// GTM Brain Phase 2 — outcome reader (manual trigger + per-client read).
router.post('/outcomes/read', async (req, res) => {
  try {
    const result = await outcome.runDaily({ log: console.log });
    res.json(result);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/clients/:clientId/outcomes', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT r.id, r.text, r.metric_ref, r.baseline_value, r.baseline_at,
              r.outcome_value, r.outcome_at, r.measurement_window_days,
              r.done, r.done_at, r.priority, r.pillar, r.first_raised_at
         FROM strategist_briefing_recommendations r
         JOIN strategist_briefings b ON b.id = r.briefing_id
        WHERE r.client_id = $1
          AND r.metric_ref IS NOT NULL
          AND r.qualitative = false
          AND (r.baseline_value IS NOT NULL OR r.outcome_value IS NOT NULL)
        ORDER BY r.first_raised_at DESC NULLS LAST
        LIMIT 100`,
      [req.params.clientId]
    );
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// GTM Brain Phase 3 — track record (how often recommendations move the needle).
const trackRecord = require('../services/strategist/trackRecord');

router.get('/track-record', async (req, res) => {
  try {
    const groupBy = req.query.by === 'pillar' ? 'pillar' : 'metric';
    const data = groupBy === 'pillar'
      ? await trackRecord.byPillar()
      : await trackRecord.byMetric();
    res.json(data);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/clients/:clientId/track-record', async (req, res) => {
  try {
    const clientId = req.params.clientId;
    const detail = req.query.detail === 'true';
    if (detail) {
      res.json(await trackRecord.forClient(clientId));
    } else {
      const groupBy = req.query.by === 'pillar' ? 'pillar' : 'metric';
      const data = groupBy === 'pillar'
        ? await trackRecord.byPillar({ clientId })
        : await trackRecord.byMetric({ clientId });
      res.json(data);
    }
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// GTM Brain Phase 4 — graduated autonomy (per-client action stage).
const autonomy = require('../services/strategist/autonomy');

router.get('/clients/:clientId/autonomy', async (req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT strategist_action_stage FROM clients WHERE id = $1',
      [req.params.clientId]
    );
    const stage = (rows[0] && rows[0].strategist_action_stage) || 'assist';
    const record = await autonomy.decisionRecord(req.params.clientId);
    const rates = Object.fromEntries(await autonomy.winRates({ clientId: req.params.clientId }));
    res.json({ stage, stages: autonomy.STAGES, record, win_rates: rates });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.patch('/clients/:clientId/autonomy', async (req, res) => {
  try {
    const stage = autonomy.STAGE_KEYS.includes(req.body.stage) ? req.body.stage : 'assist';
    await pool.query(
      'UPDATE clients SET strategist_action_stage = $1 WHERE id = $2',
      [stage, req.params.clientId]
    );
    res.json({ updated: 1, stage });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Record a manual review decision on a recommendation.
router.patch('/recommendations/:id/decision', async (req, res) => {
  try {
    const valid = ['accepted', 'edited', 'dismissed'];
    const decision = valid.includes(req.body.decision) ? req.body.decision : null;
    if (!decision) return res.status(400).json({ error: 'decision must be accepted, edited, or dismissed' });
    const { rows } = await pool.query(
      `UPDATE strategist_briefing_recommendations
          SET review_decision = $1,
              review_decision_at = NOW(),
              review_decision_by = $2
        WHERE id = $3
        RETURNING id, review_decision, review_decision_at`,
      [decision, req.user?.id || null, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Recommendation not found' });
    res.json(rows[0]);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/autonomy/tick', async (req, res) => {
  try {
    const result = await autonomy.runAuto({ log: console.log });
    res.json(result);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
