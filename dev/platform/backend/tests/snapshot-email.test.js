/**
 * Guard — a snapshot email goes to the right person, as a real sender, with
 * the report actually attached.
 *
 * The first real public Growth Snapshot submission arrived on 2 Dec 2026 and
 * there was no way to send it: the thirteen routes under /api/leads cover
 * gather, refine, images and PDF and none of them emails anything. This suite
 * guards the send path that closes that, and in particular the two properties
 * that are security rather than polish:
 *
 *   The sender is chosen from a list, never supplied. If the browser could
 *   name its own From address, this route would be a spoofing tool and SES
 *   would reject the identity anyway.
 *
 *   The From address is the verified identity whatever sender is picked. Only
 *   the display name and Reply-To change. Getting this wrong is not a visible
 *   bug — the mail simply stops being delivered, or is delivered as somebody
 *   who did not send it.
 *
 * Plus the four refusals that stop a half-formed email reaching a prospect who
 * is, by definition, brand new.
 *
 *   node tests/snapshot-email.test.js
 */

const Module = require('module');

let failures = 0;
const ok = (cond, label, extra = '') => {
  if (cond) { console.log('  ok  ', label, extra ? `(${extra})` : ''); } else { console.log('  FAIL', label, extra); failures += 1; }
};

// ── Stubs ───────────────────────────────────────────────────────────────────
// A lead row the tests mutate, a settings table, and a transporter that
// records what it was asked to send instead of sending it.
const lead = {
  id: 'lead-1',
  company_name: 'Falcon Enamelware',
  contact_name: 'Jo Smith',
  email: 'jo@falcon.example',
  url: 'https://falcon.example',
  referral_source: 'ADF',
  status: 'drafted',
  draft: {
    headline_opportunity: 'Product pages rank for nothing above position 40.',
    scores: { search: 38, ai: 12, social: 55, pr: 20 },
    summary: ['Only 3 of 41 product pages carry a unique description.'],
    sections: [{ title: 'Search', body: 'Thin product copy.' }],
  },
};

let settings = {};
const sent = [];
let claudeReply = JSON.stringify({
  subject: 'Your Falcon Enamelware snapshot',
  body: 'A line about the report.\n\nA second paragraph.',
});

const queries = [];
const stubs = {
  '../db': {
    query: async (sql, params) => {
      queries.push({ sql, params });
      if (/FROM snapshot_leads/.test(sql)) {
        return { rows: [lead], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    },
  },
  './claude': { callClaude: async () => claudeReply },
  '../utils/settings': { getSetting: async (k) => settings[k] ?? null },
  './emailService': {
    // The real sender is exercised separately below; here it only records.
    sendSnapshotToLead: async (args) => { sent.push(args); return { messageId: 'mid-1' }; },
  },
};

const load = Module._load;
Module._load = function (req, ...rest) {
  if (Object.prototype.hasOwnProperty.call(stubs, req)) return stubs[req];
  return load.call(this, req, ...rest);
};

const snapshotEmail = require('../src/services/snapshotEmail');

// ── The sender list ─────────────────────────────────────────────────────────
(async () => {
  settings = {};
  let senders = await snapshotEmail.listSenders();
  ok(senders.length === 1, 'with nothing configured the list is not empty', `${senders.length} sender`);
  ok(senders[0].name === 'October Communications', 'and falls back to a usable name', senders[0].name);

  settings = { PIPELINE_FROM: '"Daniel Nelson" <dn@octobercomms.com>' };
  senders = await snapshotEmail.listSenders();
  ok(senders[0].name === 'Daniel Nelson' && senders[0].email === 'dn@octobercomms.com',
    'an existing PIPELINE_FROM becomes the default sender', `${senders[0].name} / ${senders[0].email}`);

  settings = {
    PIPELINE_SENDERS: JSON.stringify([
      { name: 'Daniel Nelson', email: 'dn@octobercomms.com' },
      { name: 'Caro Fisher', email: 'caro@octobercomms.com' },
    ]),
  };
  senders = await snapshotEmail.listSenders();
  ok(senders.length === 2, 'a configured list is used', senders.map(s => s.id).join(', '));
  ok(senders[0].id === 'daniel-nelson',
    'ids come from the name, so reordering the setting cannot repoint a draft', senders[0].id);

  settings = { PIPELINE_SENDERS: '{not json' };
  senders = await snapshotEmail.listSenders();
  ok(senders.length === 1, 'a malformed setting degrades rather than throwing', `${senders.length} sender`);

  // ── The spoofing boundary ─────────────────────────────────────────────────
  settings = {
    PIPELINE_SENDERS: JSON.stringify([{ name: 'Daniel Nelson', email: 'dn@octobercomms.com' }]),
  };
  let err = null;
  try { await snapshotEmail.resolveSender('someone-else'); } catch (e) { err = e; }
  ok(err && err.status === 400, 'a sender that is not on the list is refused', err && err.message.slice(0, 48));

  err = null;
  try {
    await snapshotEmail.send('lead-1', {
      sender_id: 'mallory', subject: 'Hi', body: 'Hi', pdf: Buffer.from('%PDF-1.4 x'),
    });
  } catch (e) { err = e; }
  ok(err && err.status === 400, 'and a send naming one sends nothing', `${sent.length} sent`);
  ok(sent.length === 0, 'the transport was never reached');

  // ── The refusals ──────────────────────────────────────────────────────────
  const attempt = async (patch, args) => {
    const saved = { ...lead };
    Object.assign(lead, patch);
    let e2 = null;
    try { await snapshotEmail.send('lead-1', { sender_id: 'daniel-nelson', ...args }); } catch (e) { e2 = e; }
    Object.assign(lead, saved);
    return e2;
  };

  err = await attempt({ email: null }, { subject: 'S', body: 'B', pdf: Buffer.from('x') });
  ok(err && /email address first/i.test(err.message), 'no recipient email: refused', err && err.message.slice(0, 40));

  err = await attempt({}, { subject: '', body: 'B', pdf: Buffer.from('x') });
  ok(err && /subject and a body/i.test(err.message), 'no subject: refused');

  err = await attempt({}, { subject: 'S', body: '   ', pdf: Buffer.from('x') });
  ok(err && /subject and a body/i.test(err.message), 'blank body: refused');

  // An email that promises an attachment which is not there is worse than no
  // email, so a failed PDF build stops the send rather than degrading it.
  err = await attempt({}, { subject: 'S', body: 'B', pdf: Buffer.alloc(0) });
  ok(err && /PDF could not be built/i.test(err.message), 'empty PDF: refused, nothing sent', `${sent.length} sent`);
  ok(sent.length === 0, 'still nothing sent after four refusals');

  // ── The happy path ────────────────────────────────────────────────────────
  const res = await snapshotEmail.send('lead-1', {
    sender_id: 'daniel-nelson', subject: 'Your snapshot', body: 'One.\n\nTwo.',
    pdf: Buffer.from('%PDF-1.4 real'),
  });
  ok(sent.length === 1, 'a complete send reaches the transport once', `${sent.length}`);
  ok(sent[0].to === 'jo@falcon.example', 'to the lead address', sent[0].to);
  ok(sent[0].senderName === 'Daniel Nelson', 'as the chosen sender', sent[0].senderName);
  ok(sent[0].replyTo === 'dn@octobercomms.com', 'with their address as reply-to', sent[0].replyTo);
  ok(sent[0].greetingName === 'Jo', 'greeting uses their first name only', String(sent[0].greetingName));
  // Without a BCC there is no copy of the real message anywhere: SES retains
  // nothing and Corbel stores only the subject and body.
  ok(sent[0].bcc === 'dn@octobercomms.com', 'the sender is BCCd their own copy', String(sent[0].bcc));
  ok(Buffer.isBuffer(sent[0].pdf) && sent[0].pdf.length > 0, 'with the PDF attached', `${sent[0].pdf.length} bytes`);
  ok(res.sent_to === 'jo@falcon.example', 'and reports where it went', res.sent_to);

  // The status move is what takes the lead out of the "needs sending" state.
  const upd = queries.filter(q => /UPDATE snapshot_leads/.test(q.sql)).pop();
  ok(upd && /sent_at = NOW\(\)/.test(upd.sql), 'sent_at is stamped');
  ok(upd && /THEN 'sent'/.test(upd.sql), 'and the status moves to sent');
  ok(upd && /status IN \('new', 'gathered', 'drafted'\)/.test(upd.sql),
    'but only from an earlier state, so a won lead is not dragged backwards');

  // ── Drafting ──────────────────────────────────────────────────────────────
  claudeReply = 'Here you go:\n```json\n{"subject":"S","body":"B"}\n```';
  const d = await snapshotEmail.draft('lead-1');
  ok(d.subject === 'S' && d.body === 'B', 'a fenced JSON reply is still parsed', `${d.subject}/${d.body}`);

  claudeReply = 'no json at all';
  err = null;
  try { await snapshotEmail.draft('lead-1'); } catch (e) { err = e; }
  ok(err && err.status === 502, 'an unparseable reply is an error, not an empty email', err && err.message.slice(0, 40));

  claudeReply = JSON.stringify({ subject: 'S', body: 'B' });
  const saved = lead.draft;
  lead.draft = {};
  err = null;
  try { await snapshotEmail.draft('lead-1'); } catch (e) { err = e; }
  ok(err && err.status === 400, 'drafting a lead with no snapshot is refused', err && err.message.slice(0, 40));
  lead.draft = saved;

  // The prompt is the only thing standing between a drafted email and an
  // invented statistic, so assert the rule is actually in it.
  const sys = snapshotEmail._internals.SYSTEM;
  ok(/must appear in the snapshot/i.test(sys), 'the prompt forbids figures absent from the snapshot');
  ok(/Do not round, average, extrapolate or invent/i.test(sys), 'and forbids deriving new ones');
  ok(/em dashes/i.test(sys), 'and carries the house style rule on em dashes');

  // ── The From header, which is the part that silently breaks delivery ─────
  // Exercised against the real emailService, with only the transport stubbed.
  Module._load = load;
  for (const k of Object.keys(require.cache)) {
    if (/emailService|routes[/\\]settings/.test(k)) delete require.cache[k];
  }
  const captured = [];
  const settingsRoute = require('../src/routes/settings');
  const realBuild = settingsRoute.buildTransporter;
  settingsRoute.buildTransporter = () => ({ sendMail: async (m) => { captured.push(m); return { messageId: 'x' }; } });
  process.env.PIPELINE_FROM = '"October Communications" <hello@octobercomms.com>';
  const realEmail = require('../src/services/emailService');
  await realEmail.sendSnapshotToLead({
    to: 'jo@falcon.example', greetingName: 'Jo', senderName: 'Caro Fisher',
    replyTo: 'caro@octobercomms.com', bcc: 'caro@octobercomms.com',
    subject: 'S', body: 'One.\n\nTwo.',
    pdf: Buffer.from('%PDF-1.4'), company: 'Falcon Enamelware',
  });
  settingsRoute.buildTransporter = realBuild;

  const m = captured[0] || {};
  ok(/^"Caro Fisher" </.test(String(m.from)), 'the From display name is the chosen sender', String(m.from));
  ok(/<hello@octobercomms\.com>$/.test(String(m.from)),
    'but the From ADDRESS stays the verified identity', String(m.from));
  ok(m.replyTo === 'caro@octobercomms.com', 'and the reply goes to them', String(m.replyTo));
  ok(m.bcc === 'caro@octobercomms.com', 'and she is BCCd the real message', String(m.bcc));
  ok(!/caro@octobercomms\.com/.test(String(m.from)),
    'the BCC does not leak into the From, which would spoof her address', String(m.from));
  // The screen must be able to name the address it sends from: it is the
  // verified identity rather than the person picked, and nothing said so.
  const addr = await realEmail.pipelineFromAddress();
  ok(addr === 'hello@octobercomms.com', 'and the sending address is reportable', String(addr));
  ok(!/btn|border-radius:\s*\d+px;?\s*(background|padding)/i.test(String(m.html)),
    'the body carries no pill-shaped call to action, which is what put the first proposal in spam');
  ok((m.attachments || []).some(a => a.contentType === 'application/pdf'), 'the PDF is attached');
  ok(/Growth Snapshot for Falcon Enamelware\.pdf$/.test((m.attachments || []).find(a => a.contentType === 'application/pdf')?.filename || ''),
    'under a filename naming their company',
    (m.attachments || []).find(a => a.contentType === 'application/pdf')?.filename);
  ok(String(m.text).startsWith('Hello Jo,'), 'and a plain-text alternative exists', String(m.text).slice(0, 12));

  console.log(failures ? `\n${failures} failed` : `\nall checks passed`);
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error('threw:', e); process.exit(1); });
