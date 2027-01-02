const nodemailer = require('nodemailer');
const path = require('path');
const fs = require('fs');
const organisationIdentity = require('./organisationIdentity');
const { senderEmail, alertRecipient } = require('../utils/mailConfig');

const LOGO_GIF_PATH = path.join(__dirname, '../assets/october-logo.gif');
const LOGO_CID = 'october-logo@octobercomms';

// Does this look like a transient SMTP failure worth retrying, vs a permanent
// one (bad auth, invalid recipient) where retrying just wastes time? The
// incident that prompted this saw an SMTP "Connection timeout" briefly hide a
// breakage; a couple of backed-off retries ride over those blips. PR #421.
function isTransientSmtpError(err) {
  const code = err && err.code;
  if (['ETIMEDOUT', 'ECONNRESET', 'ECONNECTION', 'ESOCKET', 'EDNS', 'ECONNREFUSED', 'EAI_AGAIN'].includes(code)) return true;
  const responseCode = err && err.responseCode;
  if (responseCode && responseCode >= 400 && responseCode < 500) return true; // 4xx = temporary
  const msg = ((err && err.message) || '').toLowerCase();
  return /timeout|timed out|connection|temporar|try again|greylist|rate limit/.test(msg);
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// Send with up to 4 attempts and exponential backoff (1s, 2s, 4s) on transient
// failures. Permanent failures throw immediately. PR #421 follow-up.
async function sendMailWithRetry(transporter, message, attempts = 4) {
  let lastErr;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await transporter.sendMail(message);
    } catch (err) {
      lastErr = err;
      if (attempt === attempts || !isTransientSmtpError(err)) throw err;
      const delay = 1000 * Math.pow(2, attempt - 1);
      console.warn(`[email] sendMail attempt ${attempt}/${attempts} failed (${err.message}); retrying in ${delay}ms`);
      await sleep(delay);
    }
  }
  throw lastErr;
}

// Async since the transport is built from the asking tenant's own
// credentials. Every caller awaits it; a tenant with none gets the throw from
// mailTransport() rather than a send on the platform's account.
async function getTransporter() {
  const { mailTransport } = require('../routes/settings');
  const transporter = await mailTransport();
  // Wrap sendMail so every caller gets transient-failure retry for free.
  return { sendMail: (message) => sendMailWithRetry(transporter, message) };
}

// HTML-escape user-supplied values (public Snapshot submissions) before they
// go into an alert email body.
function escapeForTemplate(str) {
  return String(str == null ? '' : str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// The From header on outbound mail: this tenant's own sending address, under
// the name their tenant record holds.
//
// The address used to be the platform's authenticated account whatever this
// returned, because Gmail rewrites From back to the authenticated account
// unless the address is a verified alias on it, and SES rejects an unverified
// one outright. So a display name alone was October's mail wearing a
// licensee's name. The credentials are per tenant now, which is what actually
// makes the address theirs.
async function senderAddress() {
  const address = await senderEmail();
  const org = await organisationIdentity.identity();
  const name = org && (org.legal_name || org.name);
  return name ? `"${String(name).replace(/"/g, '')}" <${address}>` : address;
}

function logoAttachment() {
  return {
    filename: 'october-logo.gif',
    path: LOGO_GIF_PATH,
    cid: LOGO_CID,
    contentDisposition: 'inline',
  };
}

async function sendMonthlyReport({ to, clientName, period, summaryHtml, pdfPath, metrics, sections }) {
  const subject = `${clientName} Monthly Report — ${period}`;
  const legalFooter = await organisationIdentity.footerText();
  const html = sections && sections.length
    ? buildFullReportEmailHtml({ clientName, period, sections, periodLabel: period, legalFooter })
    : buildMonthlyEmailHtml({ clientName, period, summaryHtml, metrics, legalFooter });

  const attachments = [logoAttachment()];
  if (pdfPath) {
    attachments.push({
      filename: `${clientName.replace(/\s+/g, '-')}-Monthly-Report-${period}.pdf`,
      path: pdfPath,
      contentType: 'application/pdf',
    });
  }

  return (await getTransporter()).sendMail({
    from: await senderAddress(),
    to: Array.isArray(to) ? to.join(', ') : to,
    subject,
    html,
    attachments,
  });
}

async function sendWeeklyReport({ to, clientName, weekLabel, summaryText, metrics, pdfPath, sections }) {
  const subject = `${clientName} Weekly Snapshot — w/c ${weekLabel}`;
  const legalFooter = await organisationIdentity.footerText();
  const html = sections && sections.length
    ? buildFullReportEmailHtml({ clientName, period: `w/c ${weekLabel}`, sections, periodLabel: `Weekly Snapshot — w/c ${weekLabel}`, legalFooter })
    : buildWeeklyEmailHtml({ clientName, weekLabel, summaryText, metrics, legalFooter });

  const attachments = [logoAttachment()];
  if (pdfPath) {
    attachments.push({
      filename: `${clientName.replace(/\s+/g, '-')}-Weekly-Snapshot-${weekLabel}.pdf`,
      path: pdfPath,
      contentType: 'application/pdf',
    });
  }

  return (await getTransporter()).sendMail({
    from: await senderAddress(),
    to: Array.isArray(to) ? to.join(', ') : to,
    subject,
    html,
    attachments,
  });
}

async function sendMetaTokenAlert({ clientName, connectorType, reauthoriseUrl }) {
  const subject = `Action required: Meta token expired — ${clientName}`;
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
      <h2 style="color: #d32f2f;">Meta Token Expired</h2>
      <p>The Meta ${connectorType === 'instagram_insights' ? 'Instagram' : 'Ads'} token for <strong>${clientName}</strong> has expired.</p>
      <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
        <tr>
          <td style="padding: 8px; border: 1px solid #ddd;"><strong>Client</strong></td>
          <td style="padding: 8px; border: 1px solid #ddd;">${clientName}</td>
        </tr>
        <tr>
          <td style="padding: 8px; border: 1px solid #ddd;"><strong>Connector</strong></td>
          <td style="padding: 8px; border: 1px solid #ddd;">${connectorType}</td>
        </tr>
        <tr>
          <td style="padding: 8px; border: 1px solid #ddd;"><strong>Time</strong></td>
          <td style="padding: 8px; border: 1px solid #ddd;">${new Date().toUTCString()}</td>
        </tr>
      </table>
      <p>
        <a href="${reauthoriseUrl}" style="display: inline-block; background: #1877F2; color: white; padding: 12px 24px; text-decoration: none; border-radius: 4px; font-weight: bold;">
          Reauthorise Meta Connection
        </a>
      </p>
      <p style="color: #666; font-size: 12px;">Corbel</p>
    </div>
  `;

  return (await getTransporter()).sendMail({
    from: await senderAddress(),
    to: alertTo,
    subject,
    html,
  });
}

function escapeHtml(str) {
  return String(str ?? '').replace(/[<>&'"]/g, c =>
    ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&#39;', '"': '&quot;' }[c]));
}

// Mirrors pdfService.renderResolvedSection — same section types, same data
// shapes, but with email-safe inline-styled HTML (tables instead of flexbox,
// no @page rules). The email then shows the same content the PDF does.
// Escaped multi-paragraph body for a human note. Upright, where the model's
// insight above it is italic, so the client can tell a person wrote it.
// Returns '' when there is nothing to say, so callers concatenate it freely.
function renderEmailNote(text) {
  const paragraphs = String(text || '').split('\n').filter(p => p.trim());
  if (!paragraphs.length) return '';
  const body = paragraphs
    .map(p => `<p style="margin:0 0 8px;font-size:13px;color:#2b2b2b;line-height:1.6;">${escapeHtml(p)}</p>`)
    .join('');
  return `<div style="margin:12px 0 0;padding:10px 12px;background:#fffdf5;border-left:3px solid #E7CD41;">${body}</div>`;
}

function renderEmailSection(s) {
  if (!s) return '';
  // Hidden by whoever reviewed the report before it went out.
  if (s.hidden) return '';
  const title = s.title ? `<div style="font-size:14px;font-weight:700;color:#000;margin:0 0 6px;">${escapeHtml(s.title)}</div>` : '';
  const insight = s.insight
    ? `<div style="font-size:12px;color:#555;font-style:italic;line-height:1.5;margin:0 0 10px;padding:6px 10px;border-left:3px solid #E7CD41;background:#fffdf5;">${escapeHtml(s.insight)}</div>`
    : '';
  // A human remark goes after the thing it explains, matching the PDF. The
  // two renderers are fed the same sections array and have to agree, or the
  // email body and its attachment say different things.
  const note = renderEmailNote(s.note);
  const wrap = (inner) => `<div style="margin:0 0 22px;">${title}${insight}${inner}${note}</div>`;

  switch (s.type) {
    case 'note': {
      // Added by a reviewer rather than resolved from data.
      const body = renderEmailNote(s.text);
      if (!body && !(s.title || '').trim()) return '';
      return `<div style="margin:0 0 22px;">${title}${body}</div>`;
    }
    case 'narrative': {
      const paragraphs = (s.text || '').split('\n').filter(p => p.trim())
        .map(p => `<p style="margin:0 0 10px;font-size:13px;color:#333;line-height:1.7;">${escapeHtml(p)}</p>`).join('');
      return wrap(paragraphs);
    }
    case 'metrics_grid': {
      if (s.layout === 'table' && s.rows?.length) {
        return wrap(buildMetricsTableEmail(s.metricLabels || [], s.rows, s.compare));
      }
      const cells = s.cells || [];
      if (!cells.length) return '';
      // Chunk at 4 per row — same as PDF; in email we use a table for layout
      const PER_ROW = 4;
      const rows = [];
      for (let i = 0; i < cells.length; i += PER_ROW) rows.push(cells.slice(i, i + PER_ROW));
      const rowsHtml = rows.map(row => {
        const padCount = PER_ROW - row.length;
        const tds = row.map(c => {
          const deltaColour = c.deltaDirection === 'up' ? '#2e7d32' : c.deltaDirection === 'down' ? '#c62828' : '#808080';
          const arrow = c.deltaDirection === 'up' ? '↑' : c.deltaDirection === 'down' ? '↓' : '';
          const deltaHtml = c.delta
            ? `<div style="font-size:11px;color:${deltaColour};font-weight:600;margin-top:4px;">${arrow} ${escapeHtml(c.delta)}</div>`
            : '';
          const prevHtml = c.previous
            ? `<div style="font-size:10px;color:#808080;margin-top:2px;">vs ${escapeHtml(c.previous)}</div>`
            : '';
          return `
          <td width="${Math.floor(100 / PER_ROW)}%" style="padding:10px 12px;border:1px solid #000;vertical-align:top;">
            <div style="font-size:18px;font-weight:700;color:#000;line-height:1.2;">${escapeHtml(c.value)}</div>
            <div style="font-size:9px;color:#808080;text-transform:uppercase;letter-spacing:0.5px;margin-top:4px;">${escapeHtml(c.label)}</div>
            ${deltaHtml}${prevHtml}
          </td>`;
        }).join('');
        const padding = padCount > 0
          ? Array(padCount).fill(`<td style="border:1px solid #000;background:#fafafa;"></td>`).join('')
          : '';
        return `<tr>${tds}${padding}</tr>`;
      }).join('');
      return wrap(`<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin-bottom:6px;">${rowsHtml}</table>`);
    }
    case 'tables': {
      if (!s.tables || !s.tables.length) return '';
      return wrap(s.tables.map(t => buildTableEmail(t)).join(''));
    }
    case 'bar_chart': {
      if (!s.chart) return '';
      return wrap(buildChartEmail(s.chart));
    }
    case 'position_distribution': {
      const rankings = (s.rankings || []).filter(k => k.current_position);
      if (!rankings.length) return '';
      return wrap(buildPositionDistributionEmail(rankings));
    }
    case 'error':
      return wrap(`<div style="background:#fff8e1;border:1px solid #e0c000;padding:10px 12px;font-size:12px;color:#5d4000;">${escapeHtml(s.message || 'Section failed to render.')}</div>`);
    default:
      return '';
  }
}

function buildTableEmail({ heading, headers = [], rows = [], highlightFirst = false }) {
  if (!rows.length) return '';
  const head = headers.length
    ? `<thead><tr>${headers.map(h => `<th style="background:#d9d9d9;font-size:11px;text-align:left;font-weight:700;padding:6px 8px;border:1px solid #000;">${escapeHtml(h)}</th>`).join('')}</tr></thead>`
    : '';
  const body = rows.map((row, i) => {
    const bg = highlightFirst && i === 0 ? 'background:#fff2cc;font-weight:700;' : (i % 2 === 1 ? 'background:#f7f7f7;' : '');
    return `<tr style="${bg}">${row.map(c => `<td style="padding:5px 8px;border:1px solid #000;font-size:12px;color:#1a1a1a;${bg}">${c == null ? '' : escapeHtml(c)}</td>`).join('')}</tr>`;
  }).join('');
  const headingHtml = heading ? `<div style="font-size:11px;font-weight:700;margin:12px 0 5px;color:#000;">${escapeHtml(heading)}</div>` : '';
  return `${headingHtml}<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin-bottom:12px;">${head}<tbody>${body}</tbody></table>`;
}

function buildMetricsTableEmail(metricLabels, rows, compare) {
  const cellHtml = (v) => {
    if (v == null) return '<td style="padding:5px 8px;border:0.5px solid #eee;text-align:right;font-size:12px;">—</td>';
    if (typeof v === 'string' || typeof v === 'number') return `<td style="padding:5px 8px;border:0.5px solid #eee;text-align:right;font-size:12px;">${escapeHtml(v)}</td>`;
    const deltaColour = v.deltaDirection === 'up' ? '#2e7d32' : v.deltaDirection === 'down' ? '#c62828' : '#808080';
    const arrow = v.deltaDirection === 'up' ? '↑' : v.deltaDirection === 'down' ? '↓' : '';
    const deltaHtml = v.delta ? `<span style="color:${deltaColour};font-weight:600;">${arrow} ${escapeHtml(v.delta)}</span>` : '';
    const prevHtml = v.previous
      ? `<div style="font-size:10px;color:#808080;margin-top:2px;">vs ${escapeHtml(v.previous)} ${deltaHtml}</div>`
      : '';
    return `<td style="padding:5px 8px;border:0.5px solid #eee;text-align:right;font-size:12px;"><div>${escapeHtml(v.current)}</div>${prevHtml}</td>`;
  };
  const head = `<thead><tr><th style="background:#f3f3f3;font-weight:700;padding:6px 8px;border:0.5px solid #ccc;font-size:11px;text-align:left;"></th>${metricLabels.map(l => `<th style="background:#f3f3f3;font-weight:700;padding:6px 8px;border:0.5px solid #ccc;font-size:11px;text-align:right;">${escapeHtml(l)}</th>`).join('')}</tr></thead>`;
  const body = rows.map((r, i) => `<tr style="${i % 2 === 1 ? 'background:#f7f7f7;' : ''}">
    <td style="padding:5px 8px;border:0.5px solid #eee;font-weight:700;font-size:12px;">${escapeHtml(r.source)}</td>
    ${(r.values || []).map(cellHtml).join('')}
  </tr>`).join('');
  return `<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin-bottom:12px;">${head}<tbody>${body}</tbody></table>`;
}

// Inline SVG horizontal bar chart — same renderer as the PDF. Modern email
// clients (Gmail web/iOS/Android, Apple Mail, Outlook.com) render inline SVG.
// Outlook desktop (Word engine) does not — those readers see alt text only.
function buildChartEmail(chart) {
  if (chart.type !== 'hbar' || !chart.data?.length) return '';
  const total = chart.data.reduce((s, d) => s + (d.value || 0), 0);
  const max = Math.max(...chart.data.map(d => d.value || 0));
  if (max <= 0) return '';
  const width = 560;
  const rowHeight = 22;
  const labelWidth = 160;
  const valueWidth = 130;
  const barAreaWidth = width - labelWidth - valueWidth - 8;
  const height = chart.data.length * rowHeight + 8;
  const valueX = labelWidth + barAreaWidth + 6;
  const bars = chart.data.map((d, i) => {
    const y = i * rowHeight + 4;
    const bw = (d.value / max) * barAreaWidth;
    const pct = total > 0 ? ((d.value / total) * 100).toFixed(1) : '0.0';
    return `
      <text x="0" y="${y + 13}" font-size="10" fill="#1a1a1a">${escapeHtml(d.label)}</text>
      <rect x="${labelWidth}" y="${y + 3}" width="${bw}" height="${rowHeight - 8}" fill="#E7CD41" />
      <text x="${valueX}" y="${y + 13}" font-size="10" fill="#1a1a1a">${d.value.toLocaleString()} (${pct}%)</text>`;
  }).join('');

  // Text-only fallback in a hidden table for clients that strip SVG. We use
  // mso-hide:all so Outlook ignores the SVG and shows the table instead.
  const fallbackRows = chart.data.map(d => {
    const pct = total > 0 ? ((d.value / total) * 100).toFixed(1) : '0.0';
    return `<tr><td style="padding:4px 8px;border:1px solid #000;font-size:11px;">${escapeHtml(d.label)}</td><td style="padding:4px 8px;border:1px solid #000;font-size:11px;text-align:right;">${d.value.toLocaleString()} (${pct}%)</td></tr>`;
  }).join('');

  return `
    <!--[if !mso]><!-->
    <div style="margin:0 0 6px;">
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" style="max-width:${width}px;display:block;">
        ${bars}
      </svg>
    </div>
    <!--<![endif]-->
    <!--[if mso]>
    <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin-bottom:6px;">${fallbackRows}</table>
    <![endif]-->`;
}

function buildPositionDistributionEmail(rankings) {
  const buckets = [
    { label: 'Top 3', min: 1, max: 3 },
    { label: '4 — 10', min: 4, max: 10 },
    { label: '11 — 20', min: 11, max: 20 },
    { label: '21 — 50', min: 21, max: 50 },
    { label: '51 — 100', min: 51, max: 100 },
    { label: '100+', min: 101, max: Infinity },
  ];
  const counts = buckets.map(b => rankings.filter(k => {
    const p = parseInt(k.current_position);
    return p >= b.min && p <= b.max;
  }).length);
  const cells = buckets.map((b, i) => `
    <td width="${Math.floor(100 / buckets.length)}%" style="padding:8px 6px;border:1px solid #000;text-align:center;">
      <div style="font-size:18px;font-weight:700;color:#000;line-height:1.2;">${counts[i]}</div>
      <div style="font-size:9px;color:#808080;text-transform:uppercase;letter-spacing:0.5px;margin-top:3px;">${b.label}</div>
    </td>`).join('');
  return `
    <div style="font-size:11px;font-weight:700;margin:0 0 6px;color:#000;">Positions in Search Results</div>
    <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin-bottom:12px;">
      <tr>${cells}</tr>
    </table>`;
}

// Full-report email body — header, every resolved section, footer. Used when
// the report path supplies `sections`; falls back to the legacy summary-only
// builders if not.
function buildFullReportEmailHtml({ clientName, period, periodLabel, sections, legalFooter = '' }) {
  const sectionsHtml = sections.map(renderEmailSection).filter(Boolean).join('');
  return `<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f0f0f0;font-family:Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f0f0f0;">
  <tr>
    <td style="padding:24px 12px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:white;max-width:680px;margin:0 auto;">

        <tr>
          <td style="padding:28px 32px 0;">
            <table width="100%" cellpadding="0" cellspacing="0">
              <tr>
                <td style="vertical-align:bottom;width:120px;">
                  <img src="cid:${LOGO_CID}" height="55" alt="October" style="display:block;">
                </td>
                <td style="vertical-align:bottom;text-align:right;">
                  <div style="font-size:15px;font-weight:700;color:#000;">Report for ${escapeHtml(clientName)}</div>
                  <div style="font-size:13px;color:#808080;margin-top:2px;">${escapeHtml(periodLabel || period)}</div>
                </td>
              </tr>
            </table>
            <div style="border-top:1px solid #000;margin:12px 0 18px;"></div>
          </td>
        </tr>

        <tr>
          <td style="padding:0 32px 8px;">
            ${sectionsHtml}
          </td>
        </tr>

        <tr>
          <td style="padding:0 32px 20px;">
            <div style="border-top:1px solid #e0e0e0;padding-top:14px;font-size:12px;color:#808080;">
              The full report is also attached as a PDF.
            </div>
          </td>
        </tr>

        ${legalFooter ? `<tr>
          <td style="padding:14px 32px;border-top:1px solid #e0e0e0;">
            <div style="font-size:10px;color:#808080;">${escapeForTemplate(legalFooter)}</div>
          </td>
        </tr>` : ''}

      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

function buildMonthlyEmailHtml({ clientName, period, summaryHtml, metrics = [], legalFooter = '' }) {
  const metricRows = metrics.slice(0, 8).map((m, i) => `
    <tr style="${i === 0 ? 'background:#fff2cc;' : i % 2 === 1 ? 'background:#f7f7f7;' : ''}">
      <td style="padding:6px 10px;border:1px solid #000;font-size:13px;color:#666;">${escapeHtml(m.label)}</td>
      <td style="padding:6px 10px;border:1px solid #000;font-size:${i === 0 ? '16px' : '13px'};font-weight:${i === 0 ? '700' : '400'};text-align:right;">${escapeHtml(m.value)}</td>
    </tr>`).join('');

  return `<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f0f0f0;font-family:Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f0f0f0;">
  <tr>
    <td style="padding:24px 12px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:white;">

        <!-- Header: logo left, client right -->
        <tr>
          <td style="padding:28px 32px 0;">
            <table width="100%" cellpadding="0" cellspacing="0">
              <tr>
                <td style="vertical-align:bottom;width:120px;">
                  <img src="cid:${LOGO_CID}" height="55" alt="October" style="display:block;">
                </td>
                <td style="vertical-align:bottom;text-align:right;">
                  <div style="font-size:15px;font-weight:700;color:#000;">Report for ${escapeHtml(clientName)}</div>
                  <div style="font-size:13px;color:#808080;margin-top:2px;">${escapeHtml(period)}</div>
                </td>
              </tr>
            </table>
            <div style="border-top:1px solid #000;margin:12px 0 0;"></div>
          </td>
        </tr>

        <!-- Summary -->
        <tr>
          <td style="padding:20px 32px 16px;">
            <div style="font-size:13px;font-weight:700;color:#000;margin-bottom:10px;text-transform:uppercase;letter-spacing:0.5px;">Executive Summary</div>
            <div style="font-size:13px;color:#333;line-height:1.7;">${summaryHtml}</div>
          </td>
        </tr>

        <!-- Metrics table -->
        ${metrics.length ? `
        <tr>
          <td style="padding:0 32px 20px;">
            <div style="font-size:13px;font-weight:700;color:#000;margin-bottom:8px;text-transform:uppercase;letter-spacing:0.5px;">Key Metrics</div>
            <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
              <tr>
                <th style="padding:6px 10px;border:1px solid #000;background:#d9d9d9;font-size:11px;text-align:left;font-weight:700;">Metric</th>
                <th style="padding:6px 10px;border:1px solid #000;background:#d9d9d9;font-size:11px;text-align:right;font-weight:700;">Value</th>
              </tr>
              ${metricRows}
            </table>
          </td>
        </tr>` : ''}

        <!-- PDF note -->
        <tr>
          <td style="padding:0 32px 20px;">
            <div style="border-top:1px solid #e0e0e0;padding-top:14px;font-size:12px;color:#808080;">
              The full report is attached as a PDF.
            </div>
          </td>
        </tr>

        <!-- Footer -->
        ${legalFooter ? `<tr>
          <td style="padding:14px 32px;border-top:1px solid #e0e0e0;">
            <div style="font-size:10px;color:#808080;">${escapeForTemplate(legalFooter)}</div>
          </td>
        </tr>` : ''}

      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

function buildWeeklyEmailHtml({ clientName, weekLabel, summaryText, metrics = [], legalFooter = '' }) {
  const metricRows = metrics.slice(0, 8).map((m, i) => `
    <tr style="${i === 0 ? 'background:#fff2cc;' : i % 2 === 1 ? 'background:#f7f7f7;' : ''}">
      <td style="padding:6px 10px;border:1px solid #000;font-size:13px;color:#333;">${escapeHtml(m.label)}</td>
      <td style="padding:6px 10px;border:1px solid #000;font-size:${i === 0 ? '16px' : '13px'};font-weight:${i === 0 ? '700' : '400'};text-align:right;">${escapeHtml(m.value)}</td>
    </tr>`).join('');

  return `<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f0f0f0;font-family:Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f0f0f0;">
  <tr>
    <td style="padding:24px 12px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:white;">

        <!-- Header -->
        <tr>
          <td style="padding:28px 32px 0;">
            <table width="100%" cellpadding="0" cellspacing="0">
              <tr>
                <td style="vertical-align:bottom;width:120px;">
                  <img src="cid:${LOGO_CID}" height="55" alt="October" style="display:block;">
                </td>
                <td style="vertical-align:bottom;text-align:right;">
                  <div style="font-size:15px;font-weight:700;color:#000;">${escapeHtml(clientName)} — Weekly Snapshot</div>
                  <div style="font-size:13px;color:#808080;margin-top:2px;">w/c ${escapeHtml(weekLabel)}</div>
                </td>
              </tr>
            </table>
            <div style="border-top:1px solid #000;margin:12px 0 0;"></div>
          </td>
        </tr>

        <!-- Summary -->
        <tr>
          <td style="padding:20px 32px ${metrics.length ? '16px' : '20px'};">
            <div style="font-size:13px;color:#333;line-height:1.7;">${summaryText.split('\n').filter(p => p.trim()).map(p => `<p style="margin:0 0 10px;">${p}</p>`).join('')}</div>
          </td>
        </tr>

        <!-- Metrics -->
        ${metrics.length ? `
        <tr>
          <td style="padding:0 32px 24px;">
            <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
              <tr>
                <th style="padding:6px 10px;border:1px solid #000;background:#d9d9d9;font-size:11px;text-align:left;font-weight:700;">Metric</th>
                <th style="padding:6px 10px;border:1px solid #000;background:#d9d9d9;font-size:11px;text-align:right;font-weight:700;">This Week</th>
              </tr>
              ${metricRows}
            </table>
          </td>
        </tr>` : ''}

        <!-- Footer -->
        ${legalFooter ? `<tr>
          <td style="padding:14px 32px;border-top:1px solid #e0e0e0;">
            <div style="font-size:10px;color:#808080;">${escapeForTemplate(legalFooter)}</div>
          </td>
        </tr>` : ''}

      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

async function sendConnectorHealthAlert(issues) {
  const alertTo = await alertRecipient();
  if (!alertTo) return;

  const rows = issues.map(i => `
    <tr>
      <td style="padding: 8px 12px; border-bottom: 1px solid #f0f0f0;">${i.clientName}</td>
      <td style="padding: 8px 12px; border-bottom: 1px solid #f0f0f0;">${i.connectorType}</td>
      <td style="padding: 8px 12px; border-bottom: 1px solid #f0f0f0; color: #c62828; font-weight: 600;">${i.status}</td>
      <td style="padding: 8px 12px; border-bottom: 1px solid #f0f0f0; color: #666; font-size: 12px;">${i.errorMessage || '—'}</td>
    </tr>`).join('');

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 700px; margin: 0 auto; padding: 20px;">
      <h2 style="color: #1a1a1a;">Connector Health Alert</h2>
      <p style="color: #666;">${issues.length} connector${issues.length !== 1 ? 's' : ''} need attention.</p>
      <table style="width: 100%; border-collapse: collapse; margin-top: 16px;">
        <thead>
          <tr style="background: #f5f5f5;">
            <th style="text-align: left; padding: 8px 12px; font-size: 12px; color: #666; text-transform: uppercase;">Client</th>
            <th style="text-align: left; padding: 8px 12px; font-size: 12px; color: #666; text-transform: uppercase;">Connector</th>
            <th style="text-align: left; padding: 8px 12px; font-size: 12px; color: #666; text-transform: uppercase;">Status</th>
            <th style="text-align: left; padding: 8px 12px; font-size: 12px; color: #666; text-transform: uppercase;">Error</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
      <p style="margin-top: 24px; color: #666; font-size: 13px;">
        Log in to the platform to reauthorise any expired connectors.
      </p>
      <p style="color: #aaa; font-size: 11px; margin-top: 32px;">Corbel — daily health check</p>
    </div>`;

  return (await getTransporter()).sendMail({
    from: await senderAddress(),
    to: alertTo,
    subject: `Platform alert: ${issues.length} connector${issues.length !== 1 ? 's' : ''} need attention`,
    html,
  });
}

// Tender Agent digest — the HTML is composed by services/tender/digest.js; this
// just delivers it to the address configured in the Tenders settings.
// Opportunity Radar: the immediate alert, the Monday digest and the 30/14/3
// day reminders all come through here. The module builds its own HTML because
// every one of those three has a different job; this is the transport only.
async function sendOpportunityEmail({ to, subject, html }) {
  if (!to) return;
  return sendMailWithRetry(await getTransporter(), {
    from: await senderAddress(),
    to,
    subject,
    html,
  });
}

async function sendTenderDigest({ to, subject, html }) {
  if (!to) return;
  return sendMailWithRetry(await getTransporter(), {
    from: await senderAddress(),
    to,
    subject,
    html,
  });
}

// Security audit alert. Sent by the daily cron ONLY when there's a new,
// actionable finding (a real failure or a high/critical warning) — or an
// all-clear when previously-flagged issues are resolved. Steady-state
// hardening warnings (the known defence-in-depth items) never trigger this, so
// it stays signal, not noise. See services/securityAudit.js for the diff logic.
async function sendSecurityAlert({ findings = [], risk, resolved = false }) {
  const alertTo = await alertRecipient();
  if (!alertTo) return;
  const platformUrl = process.env.PLATFORM_URL || 'https://platform.octobercomms.com';
  const securityUrl = `${platformUrl}/settings/security`;
  const sevColour = { critical: '#b3261e', high: '#d1581e', medium: '#9a6b00', low: '#888' };

  if (resolved) {
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 640px; margin: 0 auto; padding: 20px;">
        <h2 style="color: #1a7f37;">Security audit: all clear</h2>
        <p style="color: #444;">The issues flagged on a previous run have been resolved. The automated checklist is back to clean / hardening-only.</p>
        <p style="margin-top: 20px;"><a href="${securityUrl}" style="color: #1a1a1a;">View the security dashboard →</a></p>
        <p style="color: #aaa; font-size: 11px; margin-top: 32px;">Corbel — security audit</p>
      </div>`;
    return (await getTransporter()).sendMail({ from: await senderAddress(), to: alertTo, subject: 'Security audit: all clear', html });
  }

  const rows = findings.map(f => `
    <tr>
      <td style="padding: 8px 12px; border-bottom: 1px solid #f0f0f0; font-weight: 600; white-space: nowrap;">${f.id} · ${f.area}</td>
      <td style="padding: 8px 12px; border-bottom: 1px solid #f0f0f0;">
        <strong>${f.title}</strong>
        <span style="color: ${sevColour[f.severity] || '#888'}; font-size: 11px; font-weight: 700; text-transform: uppercase;"> · ${f.severity}</span>
        <div style="color: #666; font-size: 13px; margin-top: 3px;">${f.detail || ''}</div>
        ${f.recommendation ? `<div style="color: #444; font-size: 13px; margin-top: 3px;"><em>Fix:</em> ${f.recommendation}</div>` : ''}
      </td>
    </tr>`).join('');

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 700px; margin: 0 auto; padding: 20px;">
      <h2 style="color: #1a1a1a;">Security audit: ${findings.length} item${findings.length === 1 ? '' : 's'} to resolve</h2>
      <p style="color: #666;">The nightly security checklist flagged ${findings.length === 1 ? 'a new actionable issue' : 'new actionable issues'} (overall status: <strong>${risk}</strong>).</p>
      <table style="width: 100%; border-collapse: collapse; margin-top: 16px;"><tbody>${rows}</tbody></table>
      <p style="margin-top: 24px;"><a href="${securityUrl}" style="color: #1a1a1a; font-weight: 600;">Open the security dashboard →</a> — each item has a “Copy fix prompt” button to hand off to Claude Code.</p>
      <p style="color: #aaa; font-size: 11px; margin-top: 32px;">Corbel — security audit. You only get this when there's a new, actionable issue.</p>
    </div>`;

  return (await getTransporter()).sendMail({
    from: await senderAddress(),
    to: alertTo,
    subject: `Security audit: ${findings.length} item${findings.length === 1 ? '' : 's'} to resolve`,
    html,
  });
}

// Video Studio — the auto-edited master finished. Notifies the team with the
// QA score and links to open it in the Studio (where they're signed in) or
// download it directly. Sent fire-and-forget when a project reaches 'done'.
async function sendVideoReady({ to, clientName, projectName, score, studioUrl, downloadUrl, driveUrl }) {
  if (!to || !to.length) return;
  const scoreLine = score != null
    ? `<p style="color:#444;">QA grade: <strong style="color:${score >= 85 ? '#1a7f37' : '#9a6b00'}">${score}/100</strong></p>` : '';
  const driveLine = driveUrl
    ? `<p style="color:#444;">📁 Delivered to Google Drive: <a href="${driveUrl}">open in Drive</a></p>` : '';
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
      <h2 style="color:#1a1a1a;">Your video is ready 🎬</h2>
      <p style="color:#444;"><strong>${projectName}</strong> for <strong>${clientName}</strong> has finished auto-editing.</p>
      ${scoreLine}
      ${driveLine}
      <p style="margin-top:20px;">
        <a href="${studioUrl}" style="display:inline-block;background:#1a1a1a;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:600;">Open in Video Studio →</a>
      </p>
      <p style="color:#666;font-size:13px;margin-top:14px;">Or download directly: <a href="${downloadUrl}">${downloadUrl}</a> (you'll need to be signed in).</p>
      <p style="color:#999;font-size:12px;margin-top:14px;">Heads up: the file is auto-removed from the server after 7 days — download or grab it from your delivery destination before then.</p>
      <p style="color:#aaa;font-size:11px;margin-top:32px;">Corbel — Video Studio</p>
    </div>`;
  return (await getTransporter()).sendMail({
    from: await senderAddress(),
    to: to.join(', '),
    subject: `Video ready: ${projectName} (${clientName})`,
    html,
  });
}

// Alert #1 — someone ran a public Growth Snapshot (URL submitted, no email yet).
// A genuinely useful lead even without the email: worth looking them up on
// Instagram and following. Goes to the October inbox, not a client.
async function sendSnapshotLeadAlert({ company, url, igHandle }) {
  const ig = igHandle ? `<p>Instagram: <strong>${escapeForTemplate(igHandle)}</strong></p>` : '';
  return (await getTransporter()).sendMail({
    from: await senderAddress(),
    to: alertTo,
    subject: `New Growth Snapshot lead: ${company || url}`,
    text: `${company || url} just ran a Growth Snapshot.\nWebsite: ${url}\n${igHandle ? 'Instagram: ' + igHandle + '\n' : ''}No email entered yet — a good one to look up on Instagram and follow.\nOpen the Studio to curate + follow up.\n${new Date().toUTCString()}`,
    html: `<p><strong>${escapeForTemplate(company || url)}</strong> just ran a Growth Snapshot on their site.</p>
      <p>Website: <a href="${escapeForTemplate(url)}">${escapeForTemplate(url)}</a></p>
      ${ig}
      <p style="color:#b26b00">No email entered yet — a good one to look up on Instagram and follow.</p>
      <p style="color:#888">${new Date().toUTCString()}</p>`,
  });
}

// Alert #2 — a public Snapshot visitor entered their email to unlock the full
// report. The warm lead: curate the PDF in the Studio and book the call.
async function sendSnapshotEmailRequest({ company, url, email, name = null, referral = null }) {
  return (await getTransporter()).sendMail({
    from: await senderAddress(),
    to: alertTo,
    subject: `Full report requested: ${company || url} (${email})`,
    text: `${company || url} entered their email to unlock the full Growth Snapshot.\nEmail: ${email}\nWebsite: ${url}\nOpen the Studio to curate + send the PDF and book the call.\n${new Date().toUTCString()}`,
    html: `<p><strong>${escapeForTemplate(company || url)}</strong> entered their email to unlock the full Growth Snapshot.</p>
      <p>Email: <strong>${escapeForTemplate(email)}</strong>${name ? ` (${escapeForTemplate(name)})` : ''}</p>
      ${referral ? `<p>Heard about us via: <strong>${escapeForTemplate(referral)}</strong></p>` : ''}
      <p>Website: <a href="${escapeForTemplate(url)}">${escapeForTemplate(url)}</a></p>
      <p style="color:#1a7a3c">Warm lead — curate the PDF in the Studio and book the call.</p>
      <p style="color:#888">${new Date().toUTCString()}</p>`,
  });
}

async function sendWaitlistSignup(email) {
  return (await getTransporter()).sendMail({
    from: await senderAddress(),
    to: 'octobercomms@gmail.com',
    subject: `New waitlist signup: ${email}`,
    text: `${email} joined the Corbel waitlist on ${new Date().toUTCString()}.`,
    html: `<p><strong>${email}</strong> joined the Corbel waitlist.</p><p style="color:#888">${new Date().toUTCString()}</p>`,
  });
}

// Internal Strategist briefing email. Sent every Monday 07:00 by the
// scheduler after the new briefing is generated, so the AM walks into
// a punchlist instead of having to log in. Body is the markdown
// rendered with marked; recommendations are surfaced as a checkbox-
// looking list at the very top so the AM can scan what to do.
async function sendStrategistBriefing({ to, clientName, period, markdown, recommendations = [], reportUrl }) {
  if (!to || (Array.isArray(to) && !to.length)) return null;
  const { marked } = require('marked');
  const bodyHtml = marked.parse(markdown || '');
  const recsHtml = recommendations.length
    ? `<div style="border:1pt solid #E7CD41;background:#fffbe6;padding:14px 16px;border-radius:6px;margin:0 0 18px;">
         <div style="font-size:11px;font-weight:700;color:#666;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:8px;">Actions for the week</div>
         <ol style="margin:0;padding-left:22px;">${recommendations.map(r => `<li style="margin-bottom:6px;">${escapeForTemplate(r)}</li>`).join('')}</ol>
         ${reportUrl ? `<div style="margin-top:10px;font-size:12px;"><a href="${reportUrl}" style="color:#1a56db;">Open the briefing to tick these off →</a></div>` : ''}
       </div>`
    : '';
  const html = `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#111;line-height:1.5;max-width:720px;margin:0 auto;padding:20px;">
    <div style="border-bottom:1pt solid #000;padding-bottom:10px;margin-bottom:18px;">
      <div style="font-size:11px;color:#888;text-transform:uppercase;letter-spacing:1.5px;">Internal · For the AM</div>
      <div style="font-size:18px;font-weight:700;margin-top:4px;">${escapeForTemplate(clientName)} — Strategist briefing</div>
      <div style="font-size:12px;color:#888;margin-top:2px;">${escapeForTemplate(period || '')}</div>
    </div>
    ${recsHtml}
    ${bodyHtml}
  </body></html>`;
  return (await getTransporter()).sendMail({
    from: await senderAddress(),
    to: Array.isArray(to) ? to.join(', ') : to,
    subject: `${clientName} — Strategist briefing (${period})`,
    html,
    attachments: [logoAttachment()],
  });
}

// Daily roll-up of yesterday's autopilot publishes. One email per
// invocation listing every client's results so the AM can scan
// successes + failures in one place instead of scrolling each plan.
async function sendAutopilotDigest({ to, dateLabel, perClient }) {
  if (!to?.length) return;
  const totalPosted = perClient.reduce((n, c) => n + c.posted.length, 0);
  const totalFailed = perClient.reduce((n, c) => n + c.failed.length, 0);
  if (totalPosted + totalFailed === 0) return; // nothing to say

  const blocks = perClient.map(c => {
    const okRows = c.posted.map(p => `
      <tr>
        <td style="padding:6px 12px;font-size:12px;color:#666;text-transform:capitalize">${p.platform}</td>
        <td style="padding:6px 12px;font-size:12px">${p.title || '(untitled plan)'}</td>
        <td style="padding:6px 12px;font-size:12px">${p.posted_url ? `<a href="${p.posted_url}">view →</a>` : '—'}</td>
      </tr>`).join('');
    const failRows = c.failed.map(p => `
      <tr>
        <td style="padding:6px 12px;font-size:12px;color:#666;text-transform:capitalize">${p.platform}</td>
        <td style="padding:6px 12px;font-size:12px">${p.title || '(untitled plan)'}</td>
        <td style="padding:6px 12px;font-size:12px;color:#c62828">${p.error_message || 'failed'}</td>
      </tr>`).join('');
    return `
      <h3 style="margin:24px 0 8px;color:#1a1a1a">${c.clientName}</h3>
      ${c.posted.length ? `<table style="width:100%;border-collapse:collapse">${okRows}</table>` : ''}
      ${c.failed.length ? `<div style="margin-top:8px;font-size:11px;color:#c62828;font-weight:700">Failed</div>
         <table style="width:100%;border-collapse:collapse">${failRows}</table>` : ''}`;
  }).join('');

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:700px;margin:0 auto;padding:20px">
      <h2 style="margin:0">Autopilot — ${dateLabel}</h2>
      <p style="color:#666;font-size:13px">${totalPosted} posted${totalFailed ? `, ${totalFailed} failed` : ''}.</p>
      ${blocks}
      <p style="color:#aaa;font-size:11px;margin-top:32px">Corbel — social autopilot digest</p>
    </div>`;
  return (await getTransporter()).sendMail({
    from: await senderAddress(),
    to,
    subject: `Autopilot ${dateLabel} — ${totalPosted} posted${totalFailed ? `, ${totalFailed} failed` : ''}`,
    html,
  });
}

// Daily error-tracker digest. Aggregated by fingerprint so a hot bug
// firing thousands of times shows as one row, with a count and the
// most recent example. Designed to be skimmed in under 30 seconds.
// Trim a stack to its first few lines for the digest. The innermost frames
// are the ones that identify the fault; the rest is framework noise that
// would make the email unscannable.
function digestTrace(label, text, maxLines) {
  const lines = String(text || '')
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean)
    .slice(0, maxLines);
  if (!lines.length) return '';
  return `<div style="margin-top:6px">
    <div style="font-size:10px;font-weight:700;letter-spacing:.04em;color:#999;text-transform:uppercase">${escapeHtmlLocal(label)}</div>
    <pre style="margin:2px 0 0;padding:6px 8px;background:#fafafa;border-left:2px solid #e0e0e0;font-size:11px;line-height:1.45;color:#555;white-space:pre-wrap;word-break:break-word;font-family:ui-monospace,Menlo,Consolas,monospace">${escapeHtmlLocal(lines.join('\n'))}</pre>
  </div>`;
}

async function sendErrorDigest({ to, hours, summary }) {
  if (!to?.length) return;
  if (!summary?.groups?.length) return; // nothing to say, stay silent
  const total = summary.total || 0;
  const rows = summary.groups.map(g => `
    <tr>
      <td style="padding:6px 10px;font-size:12px;border-bottom:1px solid #eee;text-align:right;color:#666;">${g.count}</td>
      <td style="padding:6px 10px;font-size:12px;border-bottom:1px solid #eee;color:#888;text-transform:uppercase;">${escapeHtmlLocal(g.source)}</td>
      <td style="padding:6px 10px;font-size:12px;border-bottom:1px solid #eee;">
        <div style="font-weight:600;color:#1a1a1a;">${escapeHtmlLocal((g.message || '').slice(0, 200))}</div>
        ${g.last_context?.route ? `<div style="font-size:11px;color:#888;margin-top:2px;">${escapeHtmlLocal(g.last_context.route)}</div>` : ''}
        ${g.last_context?.url ? `<div style="font-size:11px;color:#888;margin-top:2px;">${escapeHtmlLocal(g.last_context.url)}</div>` : ''}
        ${digestTrace('Component stack', g.last_context?.component_stack, 6)}
        ${digestTrace('Stack', g.stack, 4)}
      </td>
      <td style="padding:6px 10px;font-size:11px;color:#888;border-bottom:1px solid #eee;white-space:nowrap;">${new Date(g.last_seen).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' })}</td>
    </tr>`).join('');
  const html = `
    <div style="font-family:Arial,sans-serif;max-width:780px;margin:0 auto;padding:20px">
      <h2 style="margin:0">Errors — last ${hours}h</h2>
      <p style="color:#666;font-size:13px">${total} occurrences across ${summary.groups.length} distinct fingerprints.</p>
      <table style="width:100%;border-collapse:collapse;margin-top:8px">
        <thead><tr style="background:#f5f5f5">
          <th style="text-align:right;padding:6px 10px;font-size:11px;color:#666;text-transform:uppercase">Count</th>
          <th style="text-align:left;padding:6px 10px;font-size:11px;color:#666;text-transform:uppercase">Source</th>
          <th style="text-align:left;padding:6px 10px;font-size:11px;color:#666;text-transform:uppercase">Message</th>
          <th style="text-align:left;padding:6px 10px;font-size:11px;color:#666;text-transform:uppercase">Last seen</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <p style="color:#aaa;font-size:11px;margin-top:32px">Corbel — error digest</p>
    </div>`;
  return (await getTransporter()).sendMail({
    from: await senderAddress(),
    to,
    subject: `Errors — ${total} in last ${hours}h (${summary.groups.length} groups)`,
    html,
  });
}

// AI/API spend alert — sent by the daily budget cron when yesterday's spend or
// month-to-date spend crosses a threshold. `reasons` is the human list of what
// tripped it; `features` is the top spenders for context.
async function sendSpendAlert({ to, reasons, yesterday, monthToDate, monthCap, features }) {
  if (!to?.length) return;
  const rows = (features || []).map(f => `
    <tr>
      <td style="padding:6px 10px;font-size:12px;border-bottom:1px solid #eee;color:#888;text-transform:uppercase;">${escapeHtmlLocal(f.provider)}</td>
      <td style="padding:6px 10px;font-size:12px;border-bottom:1px solid #eee;font-weight:600;color:#1a1a1a;">${escapeHtmlLocal(f.feature)}</td>
      <td style="padding:6px 10px;font-size:12px;border-bottom:1px solid #eee;text-align:right;color:#666;">${f.calls}</td>
      <td style="padding:6px 10px;font-size:12px;border-bottom:1px solid #eee;text-align:right;font-weight:600;">$${Number(f.cost_usd).toFixed(2)}</td>
    </tr>`).join('');
  const capLine = monthCap
    ? `<p style="color:#666;font-size:13px;margin:2px 0;">Month-to-date: <strong>$${monthToDate.toFixed(2)}</strong> of the $${monthCap.toFixed(2)} hard cap (${Math.round((monthToDate / monthCap) * 100)}%).</p>`
    : `<p style="color:#666;font-size:13px;margin:2px 0;">Month-to-date: <strong>$${monthToDate.toFixed(2)}</strong>.</p>`;
  const html = `
    <div style="font-family:Arial,sans-serif;max-width:780px;margin:0 auto;padding:20px">
      <h2 style="margin:0">AI spend alert</h2>
      <ul style="color:#b45309;font-size:13px;padding-left:18px;">${(reasons || []).map(r => `<li>${escapeHtmlLocal(r)}</li>`).join('')}</ul>
      <p style="color:#666;font-size:13px;margin:2px 0;">Yesterday: <strong>$${yesterday.toFixed(2)}</strong>.</p>
      ${capLine}
      <p style="color:#666;font-size:13px;margin-top:14px;">Top spenders (last 7 days):</p>
      <table style="width:100%;border-collapse:collapse;margin-top:4px">
        <thead><tr style="background:#f5f5f5">
          <th style="text-align:left;padding:6px 10px;font-size:11px;color:#666;text-transform:uppercase">Provider</th>
          <th style="text-align:left;padding:6px 10px;font-size:11px;color:#666;text-transform:uppercase">Feature</th>
          <th style="text-align:right;padding:6px 10px;font-size:11px;color:#666;text-transform:uppercase">Calls</th>
          <th style="text-align:right;padding:6px 10px;font-size:11px;color:#666;text-transform:uppercase">Spend</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <p style="color:#888;font-size:12px;margin-top:16px">Turn a feature down in <strong>Settings → AI models</strong> (e.g. Opus → Sonnet/Haiku), or set a hard cap with the <code>AI_MONTHLY_HARD_CAP_USD</code> env var to pause AI when a monthly budget is hit.</p>
      <p style="color:#aaa;font-size:11px;margin-top:24px">Corbel — spend alert</p>
    </div>`;
  return (await getTransporter()).sendMail({
    from: await senderAddress(),
    to,
    subject: `AI spend alert — $${yesterday.toFixed(2)} yesterday, $${monthToDate.toFixed(2)} MTD`,
    html,
  });
}

function escapeHtmlLocal(str) {
  return String(str ?? '').replace(/[<>&'"]/g, c =>
    ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&#39;', '"': '&quot;' }[c]));
}

// Generic PR coverage email (weekly/monthly reports + "you've been featured").
async function sendPrEmail({ to, subject, html }) {
  return (await getTransporter()).sendMail({
    from: await senderAddress(),
    to: Array.isArray(to) ? to.join(', ') : to,
    subject,
    html,
    attachments: [logoAttachment()],
  });
}

// Daily digest of new IG outreach prospects discovered by the autopilot.
// One weekly email covering every client's new Instagram prospects.
//
// This used to be sendIgDiscoveryDigest: one email per client, per search,
// every morning. With several active searches that is several emails a day
// about a handful of profiles, and a DM nobody was going to send before the
// weekend anyway. Discovery still runs daily; this reports it once a week.
async function sendIgWeeklyDigest({ clients, days = 7 }) {
  const alertTo = await alertRecipient();
  if (!alertTo) return;
  const groups = (clients || []).filter(c => c.prospects && c.prospects.length);
  if (!groups.length) return;

  const total = groups.reduce((n, c) => n + c.prospects.length, 0);

  const section = (c) => {
    const rows = c.prospects.map(p => `
      <tr>
        <td style="padding:8px;border:1px solid #ddd;"><strong>@${p.username}</strong>${p.display_name && p.display_name !== p.username ? ` — ${p.display_name}` : ''}<br>
          <span style="color:#666;font-size:12px;">${(p.bio || '').slice(0, 160)}</span></td>
        <td style="padding:8px;border:1px solid #ddd;white-space:nowrap;font-size:12px;">${p.status || 'new'}</td>
        <td style="padding:8px;border:1px solid #ddd;white-space:nowrap;">
          <a href="https://www.instagram.com/${p.username}/">Profile</a> ·
          <a href="https://ig.me/m/${p.username}">Open DM</a></td>
      </tr>`).join('');
    return `
      <h3 style="margin:24px 0 4px">${c.clientName} <span style="font-weight:400;color:#666;font-size:14px;">· ${c.prospects.length}</span></h3>
      <table style="width:100%;border-collapse:collapse;">${rows}</table>`;
  };

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:680px;margin:0 auto;padding:20px;">
      <h2>New Instagram prospects — last ${days} days</h2>
      <p>${total} new public profile${total === 1 ? '' : 's'} across ${groups.length} client${groups.length === 1 ? '' : 's'}. Review in Corbel → Social → Discover. Send by hand, keep it personalised.</p>
      ${groups.map(section).join('')}
      <p style="color:#666;font-size:12px;margin-top:24px;">Corbel · discovery only, you send the DMs. Weekly.</p>
    </div>`;

  return (await getTransporter()).sendMail({
    from: await senderAddress(),
    to: alertTo,
    subject: `${total} new IG prospect${total === 1 ? '' : 's'} across ${groups.length} client${groups.length === 1 ? '' : 's'}`,
    html,
  });
}

// A report is generated and waiting for somebody to read it.
//
// Goes to the reviewer, never to the client. The whole point is that this is
// the one email in the chain the client does not get, so the subject says so
// plainly rather than looking like the report itself arriving.
// Where the review nudge sends the reviewer: the report itself.
//
// This used to point at /clients/:id/dashboard/reports, which is the schedule
// configuration screen, where the only action on a report row was Delete. The
// email said "read it, add anything it is missing, and send it" and landed
// somewhere you could do none of those three. Exported so that stays true:
// the link is the only thing making the hold-for-review flow reachable.
function reportReviewUrl(clientId, reportId) {
  const base = (process.env.PUBLIC_URL || process.env.APP_URL || 'https://platform.octobercomms.com').replace(/\/$/, '');
  return `${base}/clients/${clientId}/reports/${reportId}`;
}

async function sendReportReview({ to, clientName, clientId, reportId, reportType, period }) {
  if (!to) return;
  // Links into the app, not to /api/reports/:id/html — that route requires a
  // signed, expiring token, and more to the point the reviewer needs to ACT,
  // not just read. This lands them on the report itself, where they can read
  // it, add what it is missing, and send it.
  const preview = reportReviewUrl(clientId, reportId);

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;padding:20px;">
      <h2 style="margin-bottom:4px;">${clientName} — ${reportType} report ready to review</h2>
      <p style="color:#666;margin-top:0;">${period}</p>
      <p>This report has been generated and <strong>has not been sent to the client</strong>.
         Read it, add anything it is missing, then send it from the Reports page.</p>
      <p style="margin:24px 0;">
        <a href="${preview}" style="background:#111;color:#fff;padding:10px 18px;border-radius:4px;text-decoration:none;">Open the report</a>
      </p>
      <p style="color:#666;font-size:12px;">
        Nothing goes to ${clientName} until you send it. This client is set to hold reports for
        review; turn that off in their settings if you would rather they went straight out.
      </p>
    </div>`;

  return (await getTransporter()).sendMail({
    from: await senderAddress(),
    to,
    subject: `Review: ${clientName} ${reportType} report (not yet sent)`,
    html,
  });
}

// Press interest alert — the 24/7 watcher spotted a journalist showing real
// interest in a press campaign (repeat opens / a click). One email to the AM so
// they can strike while it's warm. Sent at most once per journalist per campaign.
async function sendPressInterestAlert({ clientName, contactName, outlet, score, reason }) {
  const alertTo = await alertRecipient();
  if (!alertTo) return;
  const html = `
    <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:20px;">
      <h2 style="margin:0 0 6px;color:#1a1a1a;">A journalist is warming up 🔥</h2>
      <p style="color:#444;margin:0 0 14px;"><strong>${escapeForTemplate(contactName)}</strong>${outlet ? ` at ${escapeForTemplate(outlet)}` : ''} is showing real interest in the <strong>${escapeForTemplate(clientName)}</strong> press campaign — ${escapeForTemplate(reason || 'high engagement')}.</p>
      <p style="color:#666;font-size:13px;margin:0 0 4px;">They've been flagged <strong>warm</strong> and surfaced on ${escapeForTemplate(clientName)}'s coverage dashboard. A quick, personal follow-up now converts interest into coverage.</p>
      <p style="color:#aaa;font-size:11px;margin-top:28px;">Corbel — press interest watch. Sent once per journalist per campaign.</p>
    </div>`;
  return (await getTransporter()).sendMail({
    from: await senderAddress(),
    to: alertTo,
    subject: `🔥 Warm journalist: ${contactName} — ${clientName}`,
    html,
  });
}

// Daily warm-journalist digest. One email covering everyone who went warm
// since the last, replacing one-email-each. The per-journalist version buried
// a real inbox under hundreds of alerts on a large release; see migration 187.
async function sendWarmJournalistDigest({ items }) {
  const alertTo = await alertRecipient();
  if (!alertTo || !Array.isArray(items) || !items.length) return;
  const rows = items.map((it) => `
    <tr>
      <td style="padding:6px 10px 6px 0;border-bottom:1px solid #eee;">
        <strong>${escapeForTemplate(it.name)}</strong>${it.outlet ? `<span style="color:#888;"> · ${escapeForTemplate(it.outlet)}</span>` : ''}
      </td>
      <td style="padding:6px 10px 6px 0;border-bottom:1px solid #eee;color:#666;font-size:13px;">${escapeForTemplate(it.client)}</td>
      <td style="padding:6px 0;border-bottom:1px solid #eee;color:#666;font-size:13px;">${escapeForTemplate(it.reason)}</td>
    </tr>`).join('');
  const html = `
    <div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto;padding:20px;">
      <h2 style="margin:0 0 6px;color:#1a1a1a;">${items.length} journalist${items.length === 1 ? '' : 's'} warming up 🔥</h2>
      <p style="color:#666;font-size:13px;margin:0 0 14px;">Flagged since the last digest. They are on the coverage dashboard too.</p>
      <table style="width:100%;border-collapse:collapse;font-size:14px;">${rows}</table>
      <p style="color:#aaa;font-size:11px;margin-top:24px;">
        Corbel — press interest watch, daily digest.
        Change or switch off under Settings → Connections → Email.
      </p>
    </div>`;
  return (await getTransporter()).sendMail({
    from: await senderAddress(),
    to: alertTo,
    subject: `🔥 ${items.length} warm journalist${items.length === 1 ? '' : 's'}`,
    html,
  });
}

// Reel "swipe file" result — the transcript plus a Claude idea card, mailed back
// to whoever pasted the URL.
async function sendSwipeIdea({ to, clientName, url, platform, title, transcript, card }) {
  if (!to) return;
  const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const cardHtml = card ? `
    <div style="background:#f6f6f4;border-radius:10px;padding:16px;margin:12px 0;">
      ${card.hook ? `<p style="margin:0 0 8px;"><strong>Hook:</strong> ${esc(card.hook)}</p>` : ''}
      ${card.summary ? `<p style="margin:0 0 8px;"><strong>Summary:</strong> ${esc(card.summary)}</p>` : ''}
      ${card.why_it_works ? `<p style="margin:0 0 8px;"><strong>Why it works:</strong> ${esc(card.why_it_works)}</p>` : ''}
      ${card.format ? `<p style="margin:0 0 8px;"><strong>Format:</strong> ${esc(card.format)}</p>` : ''}
      ${Array.isArray(card.angles) && card.angles.length ? `<p style="margin:8px 0 4px;"><strong>Angles to steal:</strong></p><ul style="margin:0 0 8px;padding-left:18px;">${card.angles.map(a => `<li>${esc(a)}</li>`).join('')}</ul>` : ''}
      ${Array.isArray(card.tags) && card.tags.length ? `<p style="margin:0;color:#666;font-size:12px;">${card.tags.map(esc).join(' · ')}</p>` : ''}
    </div>` : '<p style="color:#666;">(Idea card unavailable — transcript below.)</p>';
  const html = `
    <div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto;padding:20px;">
      <h2 style="margin:0 0 4px;">Reel idea${title ? `: ${esc(title)}` : ''}</h2>
      <p style="margin:0 0 12px;color:#666;font-size:13px;">${esc(platform || '')} · <a href="${esc(url)}">${esc(url)}</a>${clientName ? ` · ${esc(clientName)}` : ''}</p>
      ${cardHtml}
      <details style="margin-top:12px;"><summary style="cursor:pointer;font-weight:bold;">Full transcript</summary>
      <p style="white-space:pre-wrap;color:#333;font-size:14px;line-height:1.5;">${esc(transcript)}</p></details>
      <p style="color:#999;font-size:12px;margin-top:16px;">Corbel · saved to your swipe file in Corbel → Social → Swipe file.</p>
    </div>`;
  return (await getTransporter()).sendMail({
    from: await senderAddress(),
    to: Array.isArray(to) ? to.join(', ') : to,
    subject: `Reel idea${title ? ` — ${title}` : ''}`,
    html,
  });
}

// Invite a client to set their password and access their read-only dashboard.
async function sendClientInvite({ to, clientName, link }) {
  const who = clientName ? `the ${clientName}` : 'your';
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;line-height:1.6;color:#111;max-width:520px">
    <p>Hi,</p>
    <p>You've been given access to ${who} marketing dashboard — a live, read-only view of everything being done across your paid, earned, social, SEO and analytics.</p>
    <p>Set your password to log in:</p>
    <p><a href="${link}" style="background:#111;color:#fff;padding:11px 20px;border-radius:6px;text-decoration:none;display:inline-block;font-weight:700">Set your password</a></p>
    <p style="color:#666;font-size:12px">Or paste this link into your browser:<br/>${link}<br/><br/>This link expires in 7 days. If you weren't expecting this, you can ignore it.</p>
  </div>`;
  return (await getTransporter()).sendMail({ from: await senderAddress(), to, subject: `${clientName ? clientName + ' — ' : ''}your marketing dashboard access`, html });
}

// AI Visibility alerts digest — one email to the AM when the weekly check finds
// a share-of-voice drop or a competitor overtaking a client in AI answers.
// `groups` = [{ clientId, clientName, alerts: [{ kind, severity, title, detail }] }].
async function sendVisibilityAlerts(groups = []) {
  const alertTo = await alertRecipient();
  if (!alertTo || !groups.length) return;
  const platformUrl = process.env.PLATFORM_URL || 'https://platform.octobercomms.com';
  const sevColour = { high: '#c62828', medium: '#9a6b00' };
  const total = groups.reduce((n, g) => n + g.alerts.length, 0);

  const blocks = groups.map(g => {
    const items = g.alerts.map(a => `
      <li style="margin: 6px 0;">
        <strong>${a.title}</strong>
        <span style="color: ${sevColour[a.severity] || '#888'}; font-size: 11px; font-weight: 700; text-transform: uppercase;"> · ${a.severity}</span>
        ${a.detail ? `<div style="color: #666; font-size: 13px; margin-top: 2px;">${a.detail}</div>` : ''}
      </li>`).join('');
    return `
      <div style="margin-top: 18px;">
        <a href="${platformUrl}/clients/${g.clientId}/seo/ai-visibility" style="color: #1a1a1a; font-weight: 700; text-decoration: none;">${g.clientName || 'Client'} →</a>
        <ul style="margin: 6px 0 0; padding-left: 18px;">${items}</ul>
      </div>`;
  }).join('');

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 700px; margin: 0 auto; padding: 20px;">
      <h2 style="color: #1a1a1a;">AI visibility: ${total} alert${total === 1 ? '' : 's'} this week</h2>
      <p style="color: #666;">Across ${groups.length} client${groups.length === 1 ? '' : 's'}, the weekly AI-answer check found movement worth a look.</p>
      ${blocks}
      <p style="color: #aaa; font-size: 11px; margin-top: 32px;">Corbel — AI visibility watch. You only get this when share of voice drops or a competitor overtakes a client.</p>
    </div>`;

  return (await getTransporter()).sendMail({
    from: await senderAddress(),
    to: alertTo,
    subject: `AI visibility: ${total} alert${total === 1 ? '' : 's'} across ${groups.length} client${groups.length === 1 ? '' : 's'}`,
    html,
  });
}

// Weekly media-desk digest — what the standing account exec queued this week.
// One skimmable email; only sent when there's something to act on.
async function sendMediaDeskDigest({ to, counts, quietSample = [], moveSample = [] }) {
  if (!to?.length || !counts?.total) return;
  const platformUrl = process.env.PLATFORM_URL || 'https://platform.octobercomms.com';
  const hub = `${platformUrl}/settings/tasks`;

  const row = (emoji, label, n, detail) => n > 0 ? `
    <tr>
      <td style="padding:8px 12px;font-size:20px;width:34px">${emoji}</td>
      <td style="padding:8px 12px;font-size:22px;font-weight:700;color:#1a1a1a;width:48px">${n}</td>
      <td style="padding:8px 12px;font-size:13px;color:#333">${label}${detail ? `<div style="color:#888;font-size:12px;margin-top:2px">${detail}</div>` : ''}</td>
    </tr>` : '';

  const suggDetail = counts.newSuggestions
    ? `${counts.newRss} from feeds · ${counts.newScout} from web search`
    : '';
  const quietDetail = quietSample.length ? quietSample.slice(0, 6).join(', ') : '';
  const moveDetail = moveSample.length
    ? moveSample.map((m) => `${m.name} (${m.from || '—'} → ${m.to || '—'})`).join('; ')
    : '';
  const emailDetail = [counts.bounced ? `${counts.bounced} bounced` : '', counts.guessed ? `${counts.guessed} unconfirmed` : ''].filter(Boolean).join(' · ');

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 680px; margin: 0 auto; padding: 20px;">
      <h2 style="color:#1a1a1a;margin:0 0 4px">Media desk — ${counts.total} thing${counts.total === 1 ? '' : 's'} to review</h2>
      <p style="color:#666;font-size:13px;margin:0 0 16px">Your journalist database kept itself clean and current this week. Here's what's waiting for a quick decision.</p>
      <table style="width:100%;border-collapse:collapse;border:1px solid #eee;border-radius:8px;overflow:hidden">
        ${row('🔭', 'New journalists to review', counts.newSuggestions, suggDetail)}
        ${row('🔀', 'Possible outlet moves', counts.moves, moveDetail)}
        ${row('👥', 'Duplicate records to merge', counts.dupeClusters, '')}
        ${row('📉', 'Gone quiet (no byline in 6 months)', counts.goneQuiet, quietDetail)}
        ${row('✉️', 'Email addresses to fix', counts.bounced + counts.guessed, emailDetail)}
      </table>
      <p style="margin:20px 0">
        <a href="${hub}" style="background:#1a1a1a;color:#fff;text-decoration:none;padding:10px 20px;border-radius:6px;font-size:14px;font-weight:600">Review in Corbel →</a>
      </p>
      <p style="color:#aaa;font-size:11px;margin-top:28px">Corbel — media desk digest. You only get this when there's something to review; nothing is added, merged, or archived without your say-so.</p>
    </div>`;

  return (await getTransporter()).sendMail({
    from: await senderAddress(),
    to,
    subject: `Media desk — ${counts.total} to review (${counts.newSuggestions} new, ${counts.goneQuiet} quiet, ${counts.dupeClusters + counts.moves} to tidy)`,
    html,
  });
}

// TLS certificate expiry alert. Sent by the daily cron ONLY when a watched
// domain's served cert is within the alert window or the host is unreachable —
// so it's silent in steady state and loud before an expiry can take a site
// down. `problems` = [{ host, ok, daysLeft?, validTo?, error? }].
async function sendCertExpiryAlert({ problems = [], alertDays = 14 }) {
  const alertTo = await alertRecipient();
  if (!alertTo || !problems.length) return;

  const rows = problems.map(p => {
    const expired = p.ok && typeof p.daysLeft === 'number' && p.daysLeft < 0;
    const state = !p.ok
      ? `<span style="color:#c62828;font-weight:600;">unreachable</span>`
      : expired
        ? `<span style="color:#c62828;font-weight:700;">EXPIRED ${Math.abs(p.daysLeft)}d ago</span>`
        : `<span style="color:${p.daysLeft <= 7 ? '#c62828' : '#9a6b00'};font-weight:600;">${p.daysLeft} day${p.daysLeft === 1 ? '' : 's'} left</span>`;
    const detail = p.ok
      ? `expires ${p.validTo instanceof Date ? p.validTo.toUTCString() : p.validTo}`
      : (p.error || '—');
    return `
      <tr>
        <td style="padding: 8px 12px; border-bottom: 1px solid #f0f0f0; font-weight: 600;">${p.host}</td>
        <td style="padding: 8px 12px; border-bottom: 1px solid #f0f0f0;">${state}</td>
        <td style="padding: 8px 12px; border-bottom: 1px solid #f0f0f0; color: #666; font-size: 12px;">${detail}</td>
      </tr>`;
  }).join('');

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 700px; margin: 0 auto; padding: 20px;">
      <h2 style="color: #1a1a1a;">TLS certificate alert</h2>
      <p style="color: #666;">${problems.length} watched domain${problems.length === 1 ? '' : 's'} ${problems.length === 1 ? 'needs' : 'need'} attention — a certificate is expiring within ${alertDays} days or the host is unreachable.</p>
      <table style="width: 100%; border-collapse: collapse; margin-top: 16px;">
        <thead>
          <tr style="background: #f5f5f5;">
            <th style="text-align: left; padding: 8px 12px; font-size: 12px; color: #666; text-transform: uppercase;">Domain</th>
            <th style="text-align: left; padding: 8px 12px; font-size: 12px; color: #666; text-transform: uppercase;">Status</th>
            <th style="text-align: left; padding: 8px 12px; font-size: 12px; color: #666; text-transform: uppercase;">Detail</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
      <p style="margin-top: 24px; color: #666; font-size: 13px;">
        On the server: <code>certbot renew</code> then <code>systemctl reload nginx</code>. If renewal fails, check
        <code>systemctl list-timers '*certbot*'</code> and <code>/var/log/letsencrypt/letsencrypt.log</code>.
      </p>
      <p style="color: #aaa; font-size: 11px; margin-top: 32px;">Corbel — daily TLS watch. You only get this when a cert is close to expiry or a host is down.</p>
    </div>`;

  return (await getTransporter()).sendMail({
    from: await senderAddress(),
    to: alertTo,
    subject: `TLS alert: ${problems.length} certificate${problems.length === 1 ? '' : 's'} need attention`,
    html,
  });
}


// ── Sales pipeline (docs/corbel/sales-pipeline.md) ─────────────────────────────
const pipeEsc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Who a prospect sees a proposal or a nudge come from.
//
// These used to be env vars, so changing them meant a deploy. They are
// settings now (Settings -> Connections -> Email), read through getSetting,
// which falls back to the environment so anything already set keeps working.
//
// IMPORTANT, and the reason the UI says so too: putting an address here does
// not by itself authorise it. On Gmail the SMTP session authenticates as
// GMAIL_USER, and Gmail REWRITES the From header back to that account unless
// the address is a verified "Send mail as" alias on it, so a change made here
// alone is silently undone. On SES the address or its domain must be verified
// or the send is rejected outright. Either way the fix is at the provider; this
// field only says which authorised address to use.
const { getSetting } = require('../utils/settings');
const pipelineFrom = async () => (await getSetting('PIPELINE_FROM')) || await senderAddress();
// The bare address a pipeline email leaves from, with any display name
// stripped. Exported because the Snapshot send screen has to be able to tell
// you which address it is: it is the verified sending identity, not the person
// you picked, and before this nothing in the UI said so.
const pipelineFromAddress = async () => {
  const raw = String((await pipelineFrom()) || '');
  const m = /<([^>]+)>/.exec(raw);
  return (m ? m[1] : raw).trim() || null;
};
const pipelineReplyTo = async () => (await getSetting('PIPELINE_REPLY_TO')) || undefined;
// Async like pipelineReplyTo above, and with no hardcoded last resort: a
// tenant that has set no alert address should not have theirs fall back to
// ours. sendPipelineAlert below skips the send when this is null.
const pipelineAlertTo = async () =>
  (await getSetting('PIPELINE_ALERT_EMAIL')) || (await alertRecipient()) || null;

// The proposal itself — a short personal note and one link. The page is the
// proposal; the email only has to get it opened.
async function sendProposal({ to, subject, note, link, signoff = 'Daniel' }) {
  const paras = String(note || '').split(/\n{2,}/).map(p => `<p>${pipeEsc(p).replace(/\n/g, '<br/>')}</p>`).join('');
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;line-height:1.6;color:#111;max-width:560px">
    ${paras}
    <!-- A plain link, not a button. This email is one person writing to one
         person about a conversation they just had; a pill-shaped call to
         action is the shape of a marketing send, and both the recipient and
         their spam filter read it that way. The first real proposal sent
         through here landed in spam. -->
    <p><a href="${pipeEsc(link)}" style="color:#111">${pipeEsc(link)}</a></p>
    <p>${pipeEsc(signoff)}</p>
  </div>`;
  const text = `${note}\n\nYour proposal: ${link}\n\n${signoff}`;
  return (await getTransporter()).sendMail({
    from: await pipelineFrom(), replyTo: await pipelineReplyTo(), to, subject, html, text,
  });
}

// Stage 2 — the single automated nudge to someone who unlocked their report
// but hasn't booked. Written to read like a person, because it's from one.
async function sendReportNudge({ to, name, company, bookUrl, finding }) {
  const hi = name ? `Hi ${String(name).split(/\s+/)[0]},` : 'Hi,';
  const line = finding
    ? `One thing from the snapshot stood out: ${String(finding).replace(/\*\*/g, '')}`
    : `A couple of things in the snapshot are worth talking through.`;
  const text = `${hi}\n\nThanks for running the October snapshot on ${company || 'your site'}. ${line}\n\nIf it's useful, I'll walk you through the full report on a 20-minute call and tell you what I'd do first. No pitch deck.\n\n${bookUrl}\n\nDaniel`;
  const html = text.split(/\n{2,}/).map(p => p === bookUrl
    ? `<p><a href="${pipeEsc(bookUrl)}">Pick a time that suits</a></p>`
    : `<p>${pipeEsc(p)}</p>`).join('');
  return (await getTransporter()).sendMail({
    from: await pipelineFrom(), replyTo: await pipelineReplyTo(), to,
    subject: `Your ${company || 'October'} snapshot`,
    html: `<div style="font-family:Arial,Helvetica,sans-serif;line-height:1.6;color:#111;max-width:560px">${html}</div>`,
    text,
  });
}

// The Growth Snapshot going out to the prospect who asked for it, PDF attached.
//
// Shaped like sendProposal above, and for the same reason: that function's
// comment records that the first real proposal sent through this platform
// landed in spam, and that the cause was a pill-shaped call to action reading
// as a marketing send. A snapshot email is the first thing a brand new lead
// ever receives from October, so it is the worst place to spend that goodwill
// on a template. Hence the logo and nothing else — no hero, no columns, no
// button, no tracking pixel. One person writing to one person.
//
// `From` stays the verified pipeline identity and the chosen person becomes the
// display name and the Reply-To. Sending as an arbitrary address would fail
// SES identity checks and would make this route useful for spoofing; a reply
// still reaches the right person this way.
async function sendSnapshotToLead({
  to, greetingName, senderName, replyTo, subject, body, pdf, company, bcc,
}) {
  const hello = greetingName ? `Hello ${greetingName},` : 'Hello,';
  const paras = String(body || '')
    .split(/\n{2,}/)
    .map(p => `<p style="margin:0 0 14px">${pipeEsc(p).replace(/\n/g, '<br/>')}</p>`)
    .join('');

  const html = `<div style="font-family:Arial,Helvetica,sans-serif;line-height:1.6;color:#111;max-width:560px">
    <p style="margin:0 0 18px"><img src="cid:${LOGO_CID}" alt="October Communications" height="20" style="height:20px;border:0" /></p>
    <p style="margin:0 0 14px">${pipeEsc(hello)}</p>
    ${paras}
    <p style="margin:0">${pipeEsc(senderName)}</p>
  </div>`;

  const text = `${hello}\n\n${body}\n\n${senderName}`;

  const safeCompany = String(company || 'your business')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const from = (await pipelineFrom()) || await senderAddress();
  // Replace the display name on the configured From, keeping its address.
  const addr = /<([^>]+)>/.exec(String(from));
  const fromHeader = addr
    ? `"${String(senderName).replace(/"/g, '')}" <${addr[1]}>`
    : `"${String(senderName).replace(/"/g, '')}" <${String(from).trim()}>`;

  return (await getTransporter()).sendMail({
    from: fromHeader,
    replyTo: replyTo || (await pipelineReplyTo()),
    to,
    // The sender's own copy. SES keeps nothing, and Gmail only files a send
    // when it is the same account, so without this there is no record of the
    // actual message outside the subject and body Corbel stores.
    ...(bcc ? { bcc } : {}),
    subject,
    html,
    text,
    attachments: [
      logoAttachment(),
      {
        filename: `October Communications Growth Snapshot for ${safeCompany}.pdf`,
        content: pdf,
        contentType: 'application/pdf',
      },
    ],
  });
}

// Internal alert to Daniel. Every pipeline alert hands a human the moment plus
// the context to act on it; nothing is ever sent to the prospect from here.
async function sendPipelineAlert({ subject, headline, lines = [], suggestion, link }) {
  const items = lines.map(l => `<li style="margin:4px 0">${pipeEsc(l)}</li>`).join('');
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;line-height:1.55;color:#111;max-width:600px">
    <h2 style="font-size:18px;margin:0 0 10px">${pipeEsc(headline)}</h2>
    ${items ? `<ul style="padding-left:18px;margin:0 0 14px">${items}</ul>` : ''}
    ${suggestion ? `<div style="border-left:3px solid #e7cd41;padding:6px 12px;background:#faf8ec;margin:0 0 14px"><div style="font-size:11px;font-weight:700;color:#6f5e10;text-transform:uppercase;letter-spacing:.06em">Suggested next move</div><div style="margin-top:4px;white-space:pre-wrap">${pipeEsc(suggestion)}</div></div>` : ''}
    ${link ? `<p><a href="${pipeEsc(link)}" style="color:#111;font-weight:700">Open in Corbel →</a></p>` : ''}
  </div>`;
  const text = `${headline}\n\n${lines.map(l => '- ' + l).join('\n')}${suggestion ? `\n\nSuggested next move:\n${suggestion}` : ''}${link ? `\n\n${link}` : ''}`;
  const to = await pipelineAlertTo();
  if (!to) return;
  return (await getTransporter()).sendMail({ from: await senderAddress(), to, subject, html, text });
}

async function sendAccountsDigest({ summary }) {
  const alertTo = await alertRecipient();
  if (!alertTo) return;
  const to = String(alertTo).split(/[,\n]/).map(s => s.trim()).filter(Boolean);
  if (!to.length) return;

  const platformUrl = process.env.PLATFORM_URL || 'https://platform.octobercomms.com';
  const recon = summary.reconciliation || {};
  const inv = summary.invoices || {};
  const dls = summary.deadlines || [];

  const deadlineRows = dls.map(d => {
    const colour = d.daysUntil <= 7 ? '#dc3545' : d.daysUntil <= 30 ? '#e8a317' : '#198754';
    return `<tr><td style="padding:4px 8px">${d.type}</td><td style="padding:4px 8px">${d.label}</td><td style="padding:4px 8px">${d.dueDate}</td><td style="padding:4px 8px;color:${colour};font-weight:600">${d.daysUntil}d</td></tr>`;
  }).join('');

  const missingRows = (inv.missingList || []).slice(0, 10).map(m =>
    `<tr><td style="padding:4px 8px">${m.payee || '—'}</td><td style="padding:4px 8px;text-align:right">${m.currency || 'GBP'} ${Number(m.amount || 0).toFixed(2)}</td><td style="padding:4px 8px">${m.date || '—'}</td></tr>`
  ).join('');

  const html = `<div style="font-family:Arial,Helvetica,sans-serif;line-height:1.6;color:#111;max-width:620px">
    <h2 style="margin:0 0 16px;font-size:18px">Accounts Weekly Digest</h2>
    <p style="margin:0 0 8px;color:#555">${summary.period?.start || ''} to ${summary.period?.end || ''}</p>

    <h3 style="margin:20px 0 8px;font-size:15px">Reconciliation</h3>
    <table style="border-collapse:collapse;font-size:14px">
      <tr><td style="padding:4px 8px;color:#555">Confirmed this week</td><td style="padding:4px 8px;font-weight:600">${recon.confirmedThisWeek || 0}</td></tr>
      <tr><td style="padding:4px 8px;color:#555">Pending review</td><td style="padding:4px 8px;font-weight:600">${recon.pending || 0}</td></tr>
      <tr><td style="padding:4px 8px;color:#555">Written to Xero</td><td style="padding:4px 8px;font-weight:600">${recon.totalWritten || 0}</td></tr>
      <tr><td style="padding:4px 8px;color:#555">Total in queue</td><td style="padding:4px 8px;font-weight:600">${recon.totalInQueue || 0}</td></tr>
    </table>

    <h3 style="margin:20px 0 8px;font-size:15px">Invoices</h3>
    <table style="border-collapse:collapse;font-size:14px">
      <tr><td style="padding:4px 8px;color:#555">Missing</td><td style="padding:4px 8px;font-weight:600;color:${inv.missing > 0 ? '#dc3545' : '#111'}">${inv.missing || 0}</td></tr>
      <tr><td style="padding:4px 8px;color:#555">Matched</td><td style="padding:4px 8px;font-weight:600">${inv.matched || 0}</td></tr>
      <tr><td style="padding:4px 8px;color:#555">Attached to Xero</td><td style="padding:4px 8px;font-weight:600">${inv.attached || 0}</td></tr>
    </table>

    ${missingRows ? `<h3 style="margin:20px 0 8px;font-size:15px">Missing Invoices (top 10)</h3>
    <table style="border-collapse:collapse;font-size:14px;width:100%">
      <tr style="background:#f5f5f5"><th style="padding:4px 8px;text-align:left">Payee</th><th style="padding:4px 8px;text-align:right">Amount</th><th style="padding:4px 8px;text-align:left">Date</th></tr>
      ${missingRows}
    </table>` : ''}

    ${deadlineRows ? `<h3 style="margin:20px 0 8px;font-size:15px">Upcoming Deadlines</h3>
    <table style="border-collapse:collapse;font-size:14px;width:100%">
      <tr style="background:#f5f5f5"><th style="padding:4px 8px;text-align:left">Type</th><th style="padding:4px 8px;text-align:left">Period</th><th style="padding:4px 8px;text-align:left">Due</th><th style="padding:4px 8px;text-align:left">Days</th></tr>
      ${deadlineRows}
    </table>` : ''}

    <p style="margin:24px 0 0;font-size:13px;color:#888"><a href="${platformUrl}/accounts" style="color:#555">Open Accounts</a></p>
  </div>`;

  return (await getTransporter()).sendMail({
    from: await senderAddress(),
    to,
    subject: `Accounts Digest: ${summary.period?.start || ''} to ${summary.period?.end || ''}`,
    html,
  });
}

module.exports = {
  // Exported because the Accounts digest and the deadline reminder compose
  // their own messages and need the same From header. They each used to build
  // it by hand from process.env and hardcode "October Communications", which
  // named the wrong agency on a licensee's own reminder.
  senderAddress,
  // Exposed so the report-edit guard can render the same sections array
  // through both renderers and assert they agree. The PDF side
  // (pdfService.buildTemplateReportHtml) is already exported; without this one
  // a field added to the PDF and forgotten in the email would only show up in
  // a client's inbox.
  buildFullReportEmailHtml,
  reportReviewUrl,
  sendWarmJournalistDigest, sendMonthlyReport, sendWeeklyReport, sendMetaTokenAlert, sendConnectorHealthAlert, sendWaitlistSignup, sendSnapshotLeadAlert, sendSnapshotEmailRequest, sendStrategistBriefing, sendAutopilotDigest, sendErrorDigest, sendSpendAlert, sendPrEmail, sendSecurityAlert, sendVideoReady, sendIgWeeklyDigest, sendReportReview, sendSwipeIdea, sendClientInvite, sendVisibilityAlerts, sendCertExpiryAlert, sendTenderDigest, sendOpportunityEmail, sendPressInterestAlert, sendMediaDeskDigest, sendProposal, sendReportNudge, sendPipelineAlert, sendAccountsDigest, sendSnapshotToLead, pipelineFromAddress };
