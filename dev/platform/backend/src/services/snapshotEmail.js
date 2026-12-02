// Sending a Growth Snapshot to the prospect who asked for it.
//
// Three things the request asked for, and one it did not.
//
// ASKED FOR: an AI-written email based on the snapshot, a choice of who it
// comes from, and a review step before anything leaves.
//
// NOT ASKED FOR, and deliberately so: a heavily branded template. This is one
// person emailing one person about a report they requested an hour ago, and
// emailService.js already carries the scar — `sendProposal` has a comment
// saying the first real proposal sent through this platform landed in spam,
// and that the cause was a pill-shaped call-to-action reading as a marketing
// send to both the recipient and their filter. A snapshot email to a brand new
// lead is the worst possible place to repeat that. So the HTML here is the
// same restrained shape as sendProposal: the October logo, the text, a plain
// link, no buttons, no columns, no hero image. It looks like a person wrote it
// because a person is about to.
//
// WHO IT COMES FROM is a display name and a reply-to, never a new From
// address. The transport sends as one verified identity; letting the browser
// nominate an arbitrary From would both fail SES identity checks and turn this
// route into a spoofing tool. `From: "Daniel Nelson" <the verified address>`
// with `Reply-To: daniel@…` is what actually reaches an inbox, and the reply
// still lands with the right person.

const pool = require('../db');
const claude = require('./claude');
const emailService = require('./emailService');
const { getSetting } = require('../utils/settings');

// Shown when nothing is configured, so the feature works on first use rather
// than presenting an empty dropdown.
const FALLBACK_SENDER = { name: 'October Communications', email: null };

/**
 * Who a snapshot can be sent as.
 *
 * PIPELINE_SENDERS is a JSON array of { name, email }. The email is the
 * reply-to, not the From — see the header. A malformed setting returns the
 * fallback rather than throwing, because a broken dropdown should not be the
 * thing that stops a lead being answered.
 *
 * @returns {Promise<Array<{id: string, name: string, email: string|null}>>}
 */
async function sendingAddress() {
  return emailService.pipelineFromAddress();
}

async function listSenders() {
  const raw = await getSetting('PIPELINE_SENDERS');
  let parsed = null;
  if (raw) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
  }

  let list = Array.isArray(parsed)
    ? parsed
        .map(s => ({
          name: String(s?.name || '').trim(),
          email: s?.email ? String(s.email).trim() : null,
        }))
        .filter(s => s.name)
    : [];

  if (!list.length) {
    // Derive one sender from the address proposals already go out as, so the
    // dropdown is never empty on a fresh install.
    const from = await getSetting('PIPELINE_FROM');
    const name = parseDisplayName(from) || FALLBACK_SENDER.name;
    list = [{ name, email: parseAddress(from) }];
  }

  // Stable ids the browser can send back. Derived from the name rather than an
  // array index, so reordering the setting does not silently repoint a draft.
  return list.map(s => ({ id: slug(s.name), name: s.name, email: s.email }));
}

/** `"Daniel Nelson" <dn@x.com>` -> `Daniel Nelson`. */
function parseDisplayName(value) {
  const m = /^\s*"?([^"<]+?)"?\s*</.exec(String(value || ''));
  return m ? m[1].trim() : null;
}

/** `"Daniel Nelson" <dn@x.com>` -> `dn@x.com`; a bare address passes through. */
function parseAddress(value) {
  const s = String(value || '').trim();
  const m = /<([^>]+)>/.exec(s);
  if (m) return m[1].trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : null;
}

function slug(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'sender';
}

/**
 * Resolve a sender id the browser sent, refusing anything not on the list.
 *
 * This is the security boundary. The route must never pass a name or address
 * through from the request body: the whole point of an allowlist is that the
 * caller picks from it rather than supplying its own.
 *
 * @param {string} id
 * @returns {Promise<{id: string, name: string, email: string|null}>}
 */
async function resolveSender(id) {
  const senders = await listSenders();
  const found = senders.find(s => s.id === String(id || '').trim());
  if (!found) {
    const e = new Error(
      `"${id}" is not a configured sender. Senders are set in Settings under `
      + 'Pipeline senders; pick one of: ' + senders.map(s => s.id).join(', ') + '.'
    );
    e.status = 400;
    throw e;
  }
  return found;
}

// What the model may describe, and the rules it is held to. The snapshot is a
// report somebody will read minutes later, so a figure in the email that is
// not in the report is worse than a vague email.
const SYSTEM = `You write the covering email for a Growth Snapshot that October
Communications has prepared for a prospect who asked for one.

You are writing as one person to one person. They submitted their website for a
snapshot and are expecting it. They have not had a call yet.

RULES, in order of importance:

1. Every number, score, ranking and claim must appear in the snapshot JSON you
   are given. Do not round, average, extrapolate or invent. If the snapshot has
   no figure for something, write the sentence without a figure rather than
   reaching for one.
2. Name the single most useful thing in the report and say why it matters to
   this business. One specific is worth more than three generalities.
3. No marketing voice. No "excited to share", no "unlock", no "deep dive", no
   "in today's landscape". No exclamation marks. British English.
4. Do not use em dashes. Commas, periods and semicolons only.
5. Short. Four or five sentences in the body, two or three paragraphs. They are
   about to read the full report; this email's job is to get it opened.
6. Say the report is attached as a PDF. Do not promise a link, a call, a
   discount or anything else October has not offered.
7. No sign-off line and no greeting: the platform adds "Hello <name>," at the
   top and the sender's name at the bottom. Write only the middle.

Return JSON, nothing else:
{"subject": "...", "body": "..."}

The subject is under 60 characters, specific to their business, and reads like
a person typed it. Not a headline, not title case.`;

/**
 * Draft the covering email from the snapshot the prospect is about to read.
 *
 * Reads the stored draft rather than the rendered PDF: it is the same content
 * the PDF is built from, and parsing a PDF back into prose to describe it would
 * pay twice and lose the structure.
 *
 * @param {string} leadId
 * @returns {Promise<{subject: string, body: string, drafted_at: string}>}
 */
async function draft(leadId) {
  const { rows } = await pool.query(
    `SELECT id, company_name, contact_name, url, draft, referral_source
       FROM snapshot_leads WHERE id = $1`,
    [leadId]
  );
  if (!rows.length) {
    const e = new Error('Lead not found');
    e.status = 404;
    throw e;
  }
  const lead = rows[0];
  const d = lead.draft || {};
  if (!d.summary && !Array.isArray(d.sections)) {
    const e = new Error(
      'This lead has no drafted snapshot yet, so there is nothing to write about. '
      + 'Gather and draft the snapshot first.'
    );
    e.status = 400;
    throw e;
  }

  const user = JSON.stringify(
    {
      company: lead.company_name || null,
      website: lead.url || null,
      contact_first_name: firstName(lead.contact_name),
      how_they_found_us: lead.referral_source || null,
      snapshot: {
        headline_opportunity: d.headline_opportunity || null,
        scores: d.scores || null,
        score_notes: d.score_notes || null,
        summary: d.summary || null,
        sections: (Array.isArray(d.sections) ? d.sections : []).map(s => ({
          title: s?.title || null,
          body: s?.body || null,
        })),
      },
    },
    null,
    1
  );

  const raw = await claude.callClaude({
    max_tokens: 900,
    system: SYSTEM,
    user,
    feature: 'snapshot_email_draft',
  });

  const parsed = parseJson(raw);
  const subject = String(parsed?.subject || '').trim();
  const body = String(parsed?.body || '').trim();
  if (!subject || !body) {
    const e = new Error('The draft came back without a subject or body. Try again.');
    e.status = 502;
    throw e;
  }

  const out = { subject, body, drafted_at: new Date().toISOString() };
  await pool.query(
    `UPDATE snapshot_leads SET email_draft = $2 WHERE id = $1`,
    [leadId, JSON.stringify(out)]
  );
  return out;
}

/** Tolerate a model that wraps JSON in prose or a fence. */
function parseJson(raw) {
  const s = String(raw || '');
  try {
    return JSON.parse(s);
  } catch {
    const m = s.match(/\{[\s\S]*\}/);
    if (!m) return null;
    try {
      return JSON.parse(m[0]);
    } catch {
      return null;
    }
  }
}

function firstName(full) {
  const s = String(full || '').trim();
  return s ? s.split(/\s+/)[0] : null;
}

/**
 * Save an edited draft without sending, so a review survives a reload.
 *
 * @param {string} leadId
 * @param {{subject: string, body: string}} edit
 */
async function saveDraft(leadId, { subject, body } = {}) {
  const out = {
    subject: String(subject || '').trim(),
    body: String(body || '').trim(),
    drafted_at: new Date().toISOString(),
    edited: true,
  };
  const { rowCount } = await pool.query(
    `UPDATE snapshot_leads SET email_draft = $2 WHERE id = $1`,
    [leadId, JSON.stringify(out)]
  );
  if (!rowCount) {
    const e = new Error('Lead not found');
    e.status = 404;
    throw e;
  }
  return out;
}

/**
 * Send the snapshot, with the PDF attached.
 *
 * The subject and body come from the request because the point of the review
 * step is that what was on screen is what goes out. The sender does not: it is
 * an id resolved against the configured list.
 *
 * @param {string} leadId
 * @param {{sender_id: string, subject: string, body: string, pdf: Buffer}} args
 */
async function send(leadId, { sender_id, subject, body, pdf } = {}) {
  const { rows } = await pool.query(
    `SELECT id, company_name, contact_name, email, status FROM snapshot_leads WHERE id = $1`,
    [leadId]
  );
  if (!rows.length) {
    const e = new Error('Lead not found');
    e.status = 404;
    throw e;
  }
  const lead = rows[0];

  if (!lead.email) {
    const e = new Error('Add their email address first — there is nowhere to send this.');
    e.status = 400;
    throw e;
  }
  const subj = String(subject || '').trim();
  const text = String(body || '').trim();
  if (!subj || !text) {
    const e = new Error('The email needs a subject and a body before it can go.');
    e.status = 400;
    throw e;
  }
  if (!Buffer.isBuffer(pdf) || !pdf.length) {
    // The PDF is the deliverable. An email promising an attachment that is not
    // there is worse than not sending, so this refuses rather than degrading.
    const e = new Error('The snapshot PDF could not be built, so nothing was sent.');
    e.status = 502;
    throw e;
  }

  const sender = await resolveSender(sender_id);

  const sent = await emailService.sendSnapshotToLead({
    to: lead.email,
    greetingName: firstName(lead.contact_name),
    senderName: sender.name,
    replyTo: sender.email || undefined,
    // The sender gets a copy of what actually went, attachment included. On
    // SES nothing else retains one, so without this the only record is the
    // subject and body stored below.
    bcc: sender.email || undefined,
    subject: subj,
    body: text,
    pdf,
    company: lead.company_name || 'your business',
  });

  await pool.query(
    `UPDATE snapshot_leads
        SET sent_at = NOW(),
            email_sent_as = $2,
            email_draft = COALESCE(email_draft, '{}'::jsonb) || $3::jsonb,
            status = CASE WHEN status IN ('new', 'gathered', 'drafted') THEN 'sent' ELSE status END
      WHERE id = $1`,
    [
      leadId,
      sender.email ? `${sender.name} <${sender.email}>` : sender.name,
      JSON.stringify({ subject: subj, body: text, sent_at: new Date().toISOString() }),
    ]
  );

  return { sent_to: lead.email, sent_as: sender.name, message_id: sent?.messageId || null };
}

module.exports = {
  listSenders,
  sendingAddress,
  resolveSender,
  draft,
  saveDraft,
  send,
  _internals: { parseDisplayName, parseAddress, slug, parseJson, firstName, SYSTEM },
};
