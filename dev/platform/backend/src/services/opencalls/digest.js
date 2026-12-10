// Opportunity Radar — the Monday digest and the quarterly review.
//
// The digest is the artefact that goes into client account meetings, and it is
// what Carolyn asked for without naming it: certainty that nothing is passing
// the agency by. So it reports three things, in this order:
//
//   1. What is open, sorted by deadline, with the status against each.
//   2. Where the radar cannot see — clients with no profile or no owner, and
//      sources that failed or came back a shell. A digest that only lists finds
//      is indistinguishable from a digest produced by a broken poller, and the
//      whole point of the module is that silence stops being reassuring.
//   3. What was missed since the last digest.
//
// The quarterly review exists to put a number on what monitoring is worth:
// entered, won, declined and missed, per client.

const pool = require('../../db');
const emailService = require('../emailService');
const match = require('./match');
const alerts = require('./alerts');

const esc = alerts.escapeHtml;

// Where OMI lives, for the one link that lets somebody act on this email. The
// same seam as services/tender/digest.js.
function appUrl() {
  return (process.env.PLATFORM_URL || 'https://platform.octobercomms.com').replace(/\/+$/, '');
}

function th(label) {
  return `<th style="text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:#666;padding:6px 10px 6px 0;border-bottom:1px solid #ddd;white-space:nowrap;">${esc(label)}</th>`;
}

function td(html, { muted = false } = {}) {
  return `<td style="font-size:13px;padding:7px 10px 7px 0;border-bottom:1px solid #f0f0f0;color:${muted ? '#777' : '#1a1a1a'};vertical-align:top;">${html}</td>`;
}

function statusChip(status) {
  const colours = {
    new: ['#eef4ff', '#13417f'],
    reviewed: ['#f2f2f2', '#444'],
    entering: ['#fff4e0', '#8a5300'],
    entered: ['#e8f6ec', '#1c6b35'],
    declined: ['#f2f2f2', '#777'],
    missed: ['#fdeaea', '#9b1c1c'],
    awaiting_outcome: ['#fff4e0', '#8a5300'],
    closed_before_seen: ['#f2f2f2', '#777'],
  };
  const [bg, fg] = colours[status] || ['#f2f2f2', '#444'];
  return `<span style="display:inline-block;font-size:11px;padding:2px 7px;border-radius:3px;background:${bg};color:${fg};">${esc(status)}</span>`;
}

function deadlineCell(deadline) {
  if (!deadline) return '<span style="color:#8a5300;">not stated</span>';
  const days = alerts.daysUntil(deadline);
  const iso = String(deadline).slice(0, 10);
  if (days == null) return esc(iso);
  // 14 and 3, the same thresholds the chase fires on. Three different numbers
  // for one idea (7 here, 14 in the status summary, 30/14/3 in the chase) is
  // how a screen and an email end up disagreeing about what is urgent.
  const urgent = days <= 14;
  return `${esc(iso)}<br><span style="font-size:11px;color:${urgent ? '#9b1c1c' : '#777'};">${days} day${days === 1 ? '' : 's'}</span>`;
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

// Everything open with a match at or above the threshold, soonest first.
async function openItems(threshold) {
  const { rows } = await pool.query(
    `SELECT o.id, o.title, o.issuing_body, o.url, o.type, o.deadline, o.entry_fee,
            o.currency, o.needs_manual_check,
            c.name AS client_name, m.status, m.match_score, m.match_reason,
            p.owner_name, p.owner_email
       FROM opp_matches m
       JOIN opportunities o ON o.id = m.opportunity_id
       JOIN clients c ON c.id = m.client_id
       LEFT JOIN opp_client_profiles p ON p.client_id = m.client_id
      WHERE m.match_score >= $1
        AND m.status NOT IN ('declined', 'missed', 'not_pursued')
        AND (o.deadline IS NULL OR o.deadline >= CURRENT_DATE)
        AND o.type <> 'noise'
      ORDER BY o.deadline ASC NULLS FIRST, m.match_score DESC`,
    [threshold]
  );
  return rows;
}

async function missedSince(days = 7) {
  const { rows } = await pool.query(
    `SELECT o.title, o.issuing_body, o.deadline, c.name AS client_name
       FROM opp_matches m
       JOIN opportunities o ON o.id = m.opportunity_id
       JOIN clients c ON c.id = m.client_id
      WHERE m.status = 'missed'
        AND o.deadline >= CURRENT_DATE - ($1 || ' days')::interval
      ORDER BY o.deadline DESC`,
    [String(days)]
  );
  return rows;
}

// Sources that are not reporting properly. This is the blind-spot list.
async function sourceTrouble() {
  const { rows } = await pool.query(
    `SELECT name, last_status, last_checked, active, inactive_reason
       FROM opp_sources
      WHERE (active = false AND inactive_reason IS NOT NULL)
         OR last_status IS NULL
         OR last_status NOT LIKE 'ok:%'
         OR last_checked < NOW() - INTERVAL '48 hours'
      ORDER BY active DESC, name`
  );
  return rows;
}

// ---------------------------------------------------------------------------
// The weekly digest
// ---------------------------------------------------------------------------

function digestHtml({ open, missed, gaps, trouble, threshold, dateLabel }) {
  const openRows = open.length
    ? open.map(r => `<tr>
        ${td(`<strong>${esc(r.title || 'Untitled')}</strong><br><span style="font-size:11px;color:#777;">${esc(r.issuing_body || '')}${r.url ? ` · <a href="${esc(r.url)}" style="color:#0b5cad;">open</a>` : ''}</span>${r.needs_manual_check ? '<br><span style="font-size:11px;color:#8a5300;">deadline unread, check the page</span>' : ''}`)}
        ${td(deadlineCell(r.deadline))}
        ${td(esc(r.client_name))}
        ${td(statusChip(r.status))}
        ${td(esc(r.match_reason || ''), { muted: true })}
        ${td(esc(alerts.money(r.entry_fee, r.currency)), { muted: true })}
      </tr>`).join('')
    : `<tr>${td('<em style="color:#777;">Nothing open above the threshold.</em>')}<td colspan="5"></td></tr>`;

  const missedBlock = missed.length
    ? `<h3 style="font-size:13px;margin:26px 0 8px;color:#9b1c1c;">Missed this week (${missed.length})</h3>
       <table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;">
         <tbody>${missed.map(r => `<tr>${td(esc(r.title || 'Untitled'))}${td(esc(r.client_name))}${td(esc(String(r.deadline).slice(0, 10)), { muted: true })}</tr>`).join('')}</tbody>
       </table>`
    : '';

  const gapsBlock = gaps.length
    ? `<h3 style="font-size:13px;margin:26px 0 8px;color:#8a5300;">Clients the radar is not covering (${gaps.length})</h3>
       <ul style="font-size:12px;color:#444;margin:0;padding-left:18px;">
         ${gaps.map(g => `<li>${esc(g.name)} — ${g.no_profile ? 'no profile, so nothing is matched against them' : 'profile has no owner, so no alerts are sent'}</li>`).join('')}
       </ul>`
    : '';

  const troubleBlock = trouble.length
    ? `<h3 style="font-size:13px;margin:26px 0 8px;color:#8a5300;">Sources not reporting cleanly (${trouble.length})</h3>
       <table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;">
         <tbody>${trouble.map(s => `<tr>${td(esc(s.name))}${td(esc((s.active ? (s.last_status || 'never polled') : `off: ${s.inactive_reason}`)).slice(0, 220), { muted: true })}</tr>`).join('')}</tbody>
       </table>`
    : '';

  return `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;max-width:860px;">
  <h1 style="font-size:19px;margin:0 0 2px;color:#000;">Opportunity Radar</h1>
  <p style="font-size:12px;color:#777;margin:0 0 20px;">${esc(dateLabel)} · ${open.length} open above ${esc(String(threshold))}</p>
  <table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;">
    <thead><tr>${th('Opportunity')}${th('Deadline')}${th('Client')}${th('Status')}${th('Why them')}${th('Fee')}</tr></thead>
    <tbody>${openRows}</tbody>
  </table>
  ${missedBlock}
  ${gapsBlock}
  ${troubleBlock}
  <p style="font-size:12px;margin:24px 0 0;"><a href="${esc(appUrl())}/open-calls" style="color:#0b5cad;">Open calls in OMI</a></p>
  <p style="font-size:11px;color:#999;margin:8px 0 0;">Opportunity Radar, October Marketing Intelligence. Anything marked "entering" is chased at 30, 14 and 3 days before its deadline.</p>
</div>`;
}

async function runDigest({ log = () => {}, to = null } = {}) {
  const settings = await match.settings();
  const threshold = Number(settings.match_threshold) || 0.6;

  const [open, missed, gaps, trouble] = await Promise.all([
    openItems(threshold),
    missedSince(7),
    match.coverageGaps(),
    sourceTrouble(),
  ]);

  const dateLabel = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const html = digestHtml({ open, missed, gaps, trouble, threshold, dateLabel });

  // Owners of anything in the digest, plus the shared address. A digest with
  // nothing in it still goes out: "nothing open this week" is the information,
  // and a digest that stops arriving when there is no news is exactly the
  // silence this module exists to remove.
  const recipients = new Set(await alerts.sharedRecipients());
  for (const r of open) if (r.owner_email) recipients.add(r.owner_email);
  if (to) { recipients.clear(); for (const t of [].concat(to)) recipients.add(t); }

  if (!recipients.size) {
    log('[opp] digest built but there is nowhere to send it: set ALERT_EMAIL or opp_settings.shared_recipients');
    return { sent: 0, open: open.length, missed: missed.length, gaps: gaps.length, trouble: trouble.length, html };
  }

  const subject = `Opportunity Radar: ${open.length} open${missed.length ? `, ${missed.length} missed` : ''} — ${dateLabel}`;
  let sent = 0;
  for (const addr of recipients) {
    try {
      await emailService.sendOpportunityEmail({ to: addr, subject, html });
      sent++;
    } catch (e) {
      log(`[opp] digest to ${addr} failed: ${e.message}`);
    }
  }
  log(`[opp] digest sent to ${sent} recipients: ${open.length} open, ${missed.length} missed, ${gaps.length} uncovered clients, ${trouble.length} unhappy sources`);
  return { sent, open: open.length, missed: missed.length, gaps: gaps.length, trouble: trouble.length, html };
}

// ---------------------------------------------------------------------------
// Quarterly review — what the monitoring was worth
// ---------------------------------------------------------------------------

async function quarterlyReview({ months = 3 } = {}) {
  const { rows } = await pool.query(
    `SELECT c.id AS client_id, c.name AS client_name,
            COUNT(*) FILTER (WHERE m.status = 'entered')                        AS entered,
            COUNT(*) FILTER (WHERE m.outcome = 'won')                           AS won,
            COUNT(*) FILTER (WHERE m.outcome = 'shortlisted')                   AS shortlisted,
            COUNT(*) FILTER (WHERE m.status = 'declined')                       AS declined,
            COUNT(*) FILTER (WHERE m.status = 'missed')                         AS missed,
            -- Committed to, deadline passed, result not recorded. Counting
            -- these as entered would overstate the work and counting them as
            -- missed would understate it; they are the prompt to go and ask.
            COUNT(*) FILTER (WHERE m.status = 'awaiting_outcome')               AS awaiting_outcome,
            -- Scored, below the line, never put in front of anybody. Apart
            -- from missed on purpose: counting these as failures by the agency
            -- makes the missed column meaningless, which is the one column
            -- this module is judged on.
            COUNT(*) FILTER (WHERE m.status = 'not_pursued')                     AS not_pursued,
            COALESCE(SUM(o.entry_fee) FILTER (WHERE m.status = 'entered'), 0)   AS fees,
            -- Fees are only meaningful per currency, so a client entering in
            -- two currencies reports both rather than a summed nonsense.
            COALESCE(string_agg(DISTINCT o.currency, '/') FILTER (WHERE m.status = 'entered' AND o.entry_fee > 0), '') AS currencies
       FROM opp_matches m
       JOIN opportunities o ON o.id = m.opportunity_id
       JOIN clients c ON c.id = m.client_id
      WHERE m.updated_at >= NOW() - ($1 || ' months')::interval
      GROUP BY c.id, c.name
      ORDER BY c.name`,
    [String(months)]
  );
  return rows.map(r => ({
    client_id: r.client_id, client_name: r.client_name,
    entered: Number(r.entered), won: Number(r.won), shortlisted: Number(r.shortlisted),
    declined: Number(r.declined), missed: Number(r.missed),
    awaiting_outcome: Number(r.awaiting_outcome), not_pursued: Number(r.not_pursued),
    fees: Number(r.fees), currencies: r.currencies || null,
  }));
}

module.exports = { runDigest, digestHtml, quarterlyReview, openItems, missedSince, sourceTrouble };
