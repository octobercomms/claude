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
const { alertRecipient } = require('../../utils/mailConfig');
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
  const fallback = await alertRecipient();
  return fallback ? [fallback] : [];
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

// Where Corbel lives, so the alert can be acted on. Without this the email asks
// for a decision and gives no way to record one, which is how an alert becomes
// another unread message.
function appUrl() {
  return (process.env.PLATFORM_URL || 'https://platform.octobercomms.com').replace(/\/+$/, '');
}

function row(label, value) {
  return `<tr><td style="padding:4px 10px 4px 0;font-size:12px;color:#666;vertical-align:top;white-space:nowrap;">${escapeHtml(label)}</td><td style="padding:4px 0;font-size:13px;color:#1a1a1a;">${value}</td></tr>`;
}

function alertHtml(m, { stage = 'new' } = {}) {
  const days = daysUntil(m.deadline);
  const when = m.deadline
    ? `${escapeHtml(String(m.deadline).slice(0, 10))}${days != null ? ` <strong>(${days} day${days === 1 ? '' : 's'} away)</strong>` : ''}`
    : '<strong>not stated</strong> — someone needs to check the page';

  const lead = stage === 'new'
    ? `Corbel matched a new opportunity to <strong>${escapeHtml(m.client_name)}</strong>.`
    : `<strong>${escapeHtml(m.client_name)}</strong> is marked as entering this, and it closes in ${days} day${days === 1 ? '' : 's'}.`;

  return `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;max-width:640px;">
  <p style="font-size:14px;color:#1a1a1a;margin:0 0 14px;">${lead}</p>
  <h2 style="font-size:17px;margin:0 0 4px;color:#000;">${escapeHtml(m.title || 'Untitled opportunity')}</h2>
  <p style="font-size:13px;color:#666;margin:0 0 14px;">${escapeHtml(m.issuing_body || 'Unknown body')}</p>
  <table cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 16px;">
    ${row('Deadline', when)}
    ${row('Type', escapeHtml(String(m.type || '').replace(/_/g, ' ')))}
    ${row('Entry fee', escapeHtml(money(m.entry_fee, m.currency)))}
  </table>
  <div style="margin:0 0 16px;padding:11px 13px;background:#f3f6fb;border-radius:3px;">
    <p style="font-size:11px;color:#667;margin:0 0 4px;text-transform:uppercase;letter-spacing:0.4px;">Corbel's read${m.match_score != null ? ` · ${escapeHtml(String(m.match_score))}` : ''}</p>
    <p style="font-size:13px;color:#1a1a1a;margin:0;">${escapeHtml(m.match_reason || 'no reason recorded')}</p>
  </div>
  ${m.eligibility_text ? `<p style="font-size:12px;color:#444;margin:0 0 16px;padding:10px 12px;background:#f7f7f7;border-left:3px solid #ddd;"><strong>Eligibility as published:</strong> ${escapeHtml(m.eligibility_text)}</p>` : ''}
  ${m.url ? `<p style="margin:0 0 18px;"><a href="${escapeHtml(m.url)}" style="font-size:13px;color:#0b5cad;">${escapeHtml(m.url)}</a></p>` : ''}
  ${m.needs_manual_check ? '<p style="font-size:12px;color:#8a5300;margin:0 0 14px;">Corbel could not read a deadline from this page with confidence. Check it before relying on the date above.</p>' : ''}
  <p style="margin:0 0 6px;"><a href="${escapeHtml(appUrl())}/open-calls${m.opportunity_id ? `/radar?call=${escapeHtml(String(m.opportunity_id))}` : ''}" style="font-size:13px;color:#0b5cad;">Decide this in Corbel</a></p>
  <p style="font-size:11px;color:#999;margin:14px 0 0;">Opportunity Radar, Corbel. Mark it entering, entered or declined there to control the reminders.</p>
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

// Mark what has closed, and keep the three cases apart.
//
// A deadline that passed while we were sitting on it is a miss, and the point
// of the module is to be able to put a number on those. A deadline that had
// already passed when the item first appeared is not a miss by anyone; counting
// it as one would inflate the number that is supposed to justify the work.
//
// And a deadline that passed on something marked "entering" is not a miss at
// all: somebody committed to it and most likely entered it. Sweeping those into
// "missed" would report a successful quarter as a catalogue of failures, which
// poisons the one number this module is judged on. They are held at
// `awaiting_outcome` instead, which is a question for a person ("did we enter
// it, and what happened?") rather than a verdict.
async function runMissedSweep({ log = () => {} } = {}) {
  // The threshold in force, because what counts as a miss depends on it. See
  // the long note on the match-level sweep below.
  const settings = await match.settings();
  const threshold = Number(settings.match_threshold) || 0.6;

  // An opportunity is a miss only if a client actually qualified for it. A RIBA
  // call that passed with every client scored under the line was never a
  // candidate, so it is `not_pursued` and the missed count stays a count of
  // real failures. Same reasoning as the match-level query; same one condition.
  const missed = await pool.query(
    `UPDATE opportunities o SET status = 'missed', updated_at = NOW()
      WHERE o.deadline IS NOT NULL AND o.deadline < CURRENT_DATE
        AND o.type IS NOT NULL AND o.type <> 'noise'
        AND o.status IN ('new', 'reviewed')
        AND o.first_seen::date <= o.deadline
        AND EXISTS (
          SELECT 1 FROM opp_matches m
           WHERE m.opportunity_id = o.id
             AND m.match_score IS NOT NULL AND m.match_score >= $1
        )
      RETURNING o.id, o.title, o.deadline`,
    [threshold]
  );

  const oppNotPursued = await pool.query(
    `UPDATE opportunities o SET status = 'not_pursued', updated_at = NOW()
      WHERE o.deadline IS NOT NULL AND o.deadline < CURRENT_DATE
        AND o.type IS NOT NULL AND o.type <> 'noise'
        AND o.status IN ('new', 'reviewed')
        AND NOT EXISTS (
          SELECT 1 FROM opp_matches m
           WHERE m.opportunity_id = o.id
             AND m.match_score IS NOT NULL AND m.match_score >= $1
        )
      RETURNING o.id`,
    [threshold]
  );

  // Anything a person committed to. Opportunity-level first, so the matches
  // below can follow it.
  const committed = await pool.query(
    `UPDATE opportunities SET status = 'awaiting_outcome', updated_at = NOW()
      WHERE deadline IS NOT NULL AND deadline < CURRENT_DATE
        AND type IS NOT NULL AND type <> 'noise'
        AND status = 'entering'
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

  // Per-client matches are judged on their own deadline, not on the
  // opportunity's status. One client can be entered while another was never
  // decided, and the undecided one is the miss. Keying this off the
  // opportunity's own word instead left exactly that case stranded at 'new'
  // forever, where nothing counts it and nobody sees it.
  //
  // A decision a person recorded always stands: declined and entered keep what
  // they say.
  //
  // THE SCORE CONDITION IS THE WHOLE POINT OF THIS QUERY.
  //
  // match.js stores every scored pair, below-threshold ones included, and says
  // why: the model call has already happened, so the row is nearly free, and
  // keeping it means lowering the threshold later surfaces near-misses that
  // were already judged. Right. But without `m.match_score >= threshold` here,
  // a passed deadline turned every one of those rows into `missed` — including
  // the client the engine itself scored at 0.1, never alerted on, and never put
  // in front of a person. With fifteen clients on the books, one RIBA deadline
  // manufactured fourteen fictional failures.
  //
  // That number is the one this module is judged on. It is printed in red on
  // Clients & owners, listed under "Missed last week" in the Monday digest, put
  // in that email's subject line, and totalled in the quarterly review. A
  // missed-deadline log that cries wolf is worse than no log at all, because it
  // is the artefact that proves the module's worth and it would be the first
  // thing anyone learned to skip.
  //
  // So below the line gets its own word. `not_pursued` is not a miss and not a
  // decision: Corbel scored it, judged it was not for this client, and said
  // nothing to anybody. It is visible behind "Near misses" for threshold
  // tuning, counted apart in the quarterly review, and absent from the digest.
  // Hard rule 8 is why this exists at all; this is its third case, after
  // closed_before_seen and awaiting_outcome.
  const matchesMissed = await pool.query(
    `UPDATE opp_matches m SET status = 'missed', updated_at = NOW()
       FROM opportunities o
      WHERE o.id = m.opportunity_id
        AND o.deadline IS NOT NULL AND o.deadline < CURRENT_DATE
        AND o.type IS NOT NULL AND o.type <> 'noise'
        AND o.first_seen::date <= o.deadline
        AND m.status IN ('new', 'reviewed')
        AND m.match_score IS NOT NULL AND m.match_score >= $1
      RETURNING m.id`,
    [threshold]
  );

  // Scored, below the line, never surfaced. A null score is a pair the model
  // call failed on, so it is swept here too rather than counted as a failure by
  // the agency: nobody saw it either.
  const notPursued = await pool.query(
    `UPDATE opp_matches m SET status = 'not_pursued', updated_at = NOW()
       FROM opportunities o
      WHERE o.id = m.opportunity_id
        AND o.deadline IS NOT NULL AND o.deadline < CURRENT_DATE
        AND o.type IS NOT NULL AND o.type <> 'noise'
        AND m.status IN ('new', 'reviewed')
        AND (m.match_score IS NULL OR m.match_score < $1)
      RETURNING m.id`,
    [threshold]
  );

  const matchesAwaiting = await pool.query(
    `UPDATE opp_matches SET status = 'awaiting_outcome', updated_at = NOW()
      WHERE status = 'entering'
        AND opportunity_id IN (
          SELECT id FROM opportunities WHERE deadline IS NOT NULL AND deadline < CURRENT_DATE
        )
      RETURNING id`
  );

  log(`[opp] missed sweep: ${missed.rowCount} opportunities missed, ${matchesMissed.rowCount} client matches missed, ${oppNotPursued.rowCount} opportunities and ${notPursued.rowCount} client matches were below the line and never surfaced, ${matchesAwaiting.rowCount} entered and awaiting an outcome, ${closedBefore.rowCount} were already closed when first seen`);
  return {
    not_pursued: notPursued.rowCount,
    opportunities_not_pursued: oppNotPursued.rowCount,
    missed: missed.rowCount,
    matchesMissed: matchesMissed.rowCount,
    awaitingOutcome: committed.rowCount,
    matchesAwaitingOutcome: matchesAwaiting.rowCount,
    closedBeforeSeen: closedBefore.rowCount,
    items: missed.rows,
  };
}

module.exports = {
  sendNewAlerts, runChase, runMissedSweep,
  dueStage, daysUntil, stageKey, alertHtml, subjectFor, money, claim, sharedRecipients,
  escapeHtml, STAGES, MATCH_SELECT,
};
