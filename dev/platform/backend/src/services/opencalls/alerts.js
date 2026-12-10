// Opportunity Radar — the immediate alert, the chase, and the missed log.
//
// Hard rule 6: a reminder cannot send twice. Every send writes a row to
// opp_alerts, which is unique on (match_id, reminder_stage, recipient), and the
// insert happens in the same step as the send. A cron that fires twice, or a
// restart mid-run, re-reads and finds the row rather than sending again.
//
// Hard rule 7: a client with no owner_email gets no alerts. Not a broadcast to
// a shared address instead, which is how an alert becomes somebody else's
// problem; the digest names the client so the gap is visible and fixable.

const pool = require('../../db');
const emailService = require('../emailService');
const match = require('./match');

// 30, 14 and 3 days, as the brief asks.
const STAGES = [30, 14, 3];

function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Which reminder is due at `daysLeft`?
//
// The smallest stage that is still >= daysLeft. At 20 days that is the 30-day
// reminder; at 5 days it is the 14-day one; at 2 days the 3-day one; at 40 days
// none is due yet.
//
// Doing it the obvious way instead — fire every stage whose threshold is >=
// daysLeft — sends three emails at once for a match marked "entering" five days
// before the deadline. Stages that were never reached do not fire later: there
// is no sense in a "30 days to go" email about something closing on Friday.
function dueStage(daysLeft) {
  if (daysLeft == null || daysLeft < 0) return null;
  const candidates = STAGES.filter(s => s >= daysLeft);
  if (!candidates.length) return null;
  return Math.min(...candidates);
}

function stageKey(stage) { return `d${stage}`; }

function daysUntil(deadline, now = new Date()) {
  if (!deadline) return null;
  const d = deadline instanceof Date ? deadline : new Date(deadline);
  if (isNaN(d)) return null;
  const a = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const b = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((a - b) / 86400000);
}

function money(fee, currency) {
  if (fee == null) return 'not stated';
  if (Number(fee) === 0) return 'free';
  // Quoted in whatever the body states. Never converted.
  return `${currency ? `${currency} ` : ''}${Number(fee).toLocaleString('en-GB')}`;
}

async function sharedRecipients() {
  const s = await match.settings();
  const configured = Array.isArray(s.shared_recipients) ? s.shared_recipients : [];
  if (configured.length) return configured.filter(Boolean);
  return process.env.ALERT_EMAIL ? [process.env.ALERT_EMAIL] : [];
}

// Record a send. Returns false when this exact (match, stage, recipient) has
// already gone out, which is what makes the whole thing idempotent.
async function claim(matchId, stage, recipient) {
  const { rows } = await pool.query(
    `INSERT INTO opp_alerts (match_id, reminder_stage, recipient)
     VALUES ($1,$2,$3)
     ON CONFLICT (match_id, reminder_stage, recipient) DO NOTHING
     RETURNING id`,
    [matchId, stage, recipient]
  );
  return rows.length > 0;
}

// ---------------------------------------------------------------------------
// Email bodies
// ---------------------------------------------------------------------------

function row(label, value) {
  return `<tr><td style="padding:4px 10px 4px 0;font-size:12px;color:#666;vertical-align:top;white-space:nowrap;">${escapeHtml(label)}</td><td style="padding:4px 0;font-size:13px;color:#1a1a1a;">${value}</td></tr>`;
}

function alertHtml(m, { stage = 'new' } = {}) {
  const days = daysUntil(m.deadline);
  const when = m.deadline
    ? `${escapeHtml(String(m.deadline).slice(0, 10))}${days != null ? ` <strong>(${days} day${days === 1 ? '' : 's'} away)</strong>` : ''}`
    : '<strong>not stated</strong> — someone needs to check the page';

  const lead = stage === 'new'
    ? `OMI matched a new opportunity to <strong>${escapeHtml(m.client_name)}</strong>.`
    : `<strong>${escapeHtml(m.client_name)}</strong> is marked as entering this, and it closes in ${days} day${days === 1 ? '' : 's'}.`;

  return `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;max-width:640px;">
  <p style="font-size:14px;color:#1a1a1a;margin:0 0 14px;">${lead}</p>
  <h2 style="font-size:17px;margin:0 0 4px;color:#000;">${escapeHtml(m.title || 'Untitled opportunity')}</h2>
  <p style="font-size:13px;color:#666;margin:0 0 14px;">${escapeHtml(m.issuing_body || 'Unknown body')}</p>
  <table cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 16px;">
    ${row('Deadline', when)}
    ${row('Type', escapeHtml(String(m.type || '').replace(/_/g, ' ')))}
    ${row('Entry fee', escapeHtml(money(m.entry_fee, m.currency)))}
    ${row('Why ' + escapeHtml(m.client_name), escapeHtml(m.match_reason || 'no reason recorded'))}
    ${row('Match score', m.match_score != null ? escapeHtml(String(m.match_score)) : 'not scored')}
  </table>
  ${m.eligibility_text ? `<p style="font-size:12px;color:#444;margin:0 0 16px;padding:10px 12px;background:#f7f7f7;border-left:3px solid #ddd;"><strong>Eligibility as published:</strong> ${escapeHtml(m.eligibility_text)}</p>` : ''}
  ${m.url ? `<p style="margin:0 0 18px;"><a href="${escapeHtml(m.url)}" style="font-size:13px;color:#0b5cad;">${escapeHtml(m.url)}</a></p>` : ''}
  ${m.needs_manual_check ? '<p style="font-size:12px;color:#8a5300;margin:0 0 14px;">OMI could not read a deadline from this page with confidence. Check it before relying on the date above.</p>' : ''}
  <p style="font-size:11px;color:#999;margin:18px 0 0;">Opportunity Radar, October Marketing Intelligence. Mark this entering, entered or declined in OMI to control the reminders.</p>
</div>`;
}

function subjectFor(m, stage) {
  const body = m.issuing_body || 'Opportunity';
  const title = (m.title || 'opportunity').slice(0, 70);
  const date = m.deadline ? String(m.deadline).slice(0, 10) : 'no deadline stated';
  if (stage === 'new') return `${body}: ${title} — closes ${date}`;
  const days = daysUntil(m.deadline);
  return `${days} days left: ${title} for ${m.client_name} (${body})`;
}

// ---------------------------------------------------------------------------
// The three jobs
// ---------------------------------------------------------------------------

const MATCH_SELECT = `
  SELECT m.id, m.match_score, m.match_reason, m.status, m.client_id,
         c.name AS client_name,
         p.owner_email, p.owner_name,
         o.id AS opportunity_id, o.title, o.issuing_body, o.url, o.type,
         o.deadline, o.entry_fee, o.currency, o.eligibility_text, o.needs_manual_check
    FROM opp_matches m
    JOIN clients c ON c.id = m.client_id
    JOIN opportunities o ON o.id = m.opportunity_id
    LEFT JOIN opp_client_profiles p ON p.client_id = m.client_id`;

// Immediate alert on a new match at or above the threshold.
async function sendNewAlerts({ limit = 50, log = () => {} } = {}) {
  const settings = await match.settings();
  const threshold = Number(settings.match_threshold) || 0.6;
  const shared = await sharedRecipients();

  const { rows } = await pool.query(
    `${MATCH_SELECT}
      WHERE m.status = 'new'
        AND m.match_score >= $1
        AND (o.deadline IS NULL OR o.deadline >= CURRENT_DATE)
        AND NOT EXISTS (SELECT 1 FROM opp_alerts a WHERE a.match_id = m.id AND a.reminder_stage = 'new')
      ORDER BY o.deadline NULLS LAST
      LIMIT $2`,
    [threshold, limit]
  );

  let sent = 0;
  let skippedNoOwner = 0;
  for (const m of rows) {
    if (!m.owner_email) {
      // Deliberately not sent to the shared address instead: see hard rule 7.
      skippedNoOwner++;
      continue;
    }
    const html = alertHtml(m, { stage: 'new' });
    const subject = subjectFor(m, 'new');
    for (const to of [m.owner_email, ...shared]) {
      if (!await claim(m.id, 'new', to)) continue;
      try {
        await emailService.sendOpportunityEmail({ to, subject, html });
        sent++;
      } catch (e) {
        // The claim row stays, so this will not be retried into a double send.
        // A failed send is a logged gap rather than a silent one.
        log(`[opp] alert to ${to} failed for match ${m.id}: ${e.message}`);
      }
    }
  }
  if (skippedNoOwner) log(`[opp] ${skippedNoOwner} matches had no owner_email and were not alerted`);
  log(`[opp] sent ${sent} new-match alerts`);
  return { sent, candidates: rows.length, skippedNoOwner };
}

// Chase anything still marked entering, at 30, 14 and 3 days.
async function runChase({ log = () => {}, now = new Date() } = {}) {
  const shared = await sharedRecipients();
  const { rows } = await pool.query(
    `${MATCH_SELECT}
      WHERE m.status = 'entering'
        AND o.deadline IS NOT NULL
        AND o.deadline >= CURRENT_DATE
      ORDER BY o.deadline`
  );

  let sent = 0;
  for (const m of rows) {
    const days = daysUntil(m.deadline, now);
    const stage = dueStage(days);
    if (stage == null) continue;
    if (!m.owner_email) continue;
    const key = stageKey(stage);
    const html = alertHtml(m, { stage: key });
    const subject = subjectFor(m, key);
    for (const to of [m.owner_email, ...shared]) {
      if (!await claim(m.id, key, to)) continue;
      try {
        await emailService.sendOpportunityEmail({ to, subject, html });
        sent++;
      } catch (e) {
        log(`[opp] chase to ${to} failed for match ${m.id}: ${e.message}`);
      }
    }
  }
  log(`[opp] chase: ${sent} reminders across ${rows.length} entering matches`);
  return { sent, entering: rows.length };
}

// Mark what has closed, and keep the two cases apart.
//
// A deadline that passed while we were sitting on it is a miss, and the point
// of the module is to be able to put a number on those. A deadline that had
// already passed when the item first appeared is not a miss by anyone; counting
// it as one would inflate the number that is supposed to justify the work.
async function runMissedSweep({ log = () => {} } = {}) {
  const missed = await pool.query(
    `UPDATE opportunities SET status = 'missed', updated_at = NOW()
      WHERE deadline IS NOT NULL AND deadline < CURRENT_DATE
        AND type IS NOT NULL AND type <> 'noise'
        AND status IN ('new', 'reviewed', 'entering')
        AND first_seen::date <= deadline
      RETURNING id, title, deadline`
  );

  const closedBefore = await pool.query(
    `UPDATE opportunities SET status = 'closed_before_seen', updated_at = NOW()
      WHERE deadline IS NOT NULL AND deadline < CURRENT_DATE
        AND type IS NOT NULL AND type <> 'noise'
        AND status IN ('new', 'reviewed')
        AND first_seen::date > deadline
      RETURNING id`
  );

  // Per-client matches follow the opportunity, except where a person already
  // recorded a decision: a declined or entered match keeps what it says.
  const matchesMissed = await pool.query(
    `UPDATE opp_matches m SET status = 'missed', updated_at = NOW()
       FROM opportunities o
      WHERE o.id = m.opportunity_id
        AND o.status = 'missed'
        AND m.status IN ('new', 'reviewed', 'entering')
      RETURNING m.id`
  );

  log(`[opp] missed sweep: ${missed.rowCount} opportunities missed, ${matchesMissed.rowCount} client matches missed, ${closedBefore.rowCount} were already closed when first seen`);
  return {
    missed: missed.rowCount,
    matchesMissed: matchesMissed.rowCount,
    closedBeforeSeen: closedBefore.rowCount,
    items: missed.rows,
  };
}

module.exports = {
  sendNewAlerts, runChase, runMissedSweep,
  dueStage, daysUntil, stageKey, alertHtml, subjectFor, money, claim, sharedRecipients,
  escapeHtml, STAGES, MATCH_SELECT,
};
