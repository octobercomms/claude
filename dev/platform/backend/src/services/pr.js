/**
 * PR module service — CSV import, outlet/contact resolution, relationship
 * analytics and outlet deduplication, native to the platform (Postgres).
 */
const db = require('../db');
const crypto = require('crypto');
let claude;
try { claude = require('./claude'); } catch (e) { claude = null; }

// Statuses shown on a client's public coverage portal — Published + the
// positive pipeline only. Internal notes/declines are never exposed.
const CLIENT_VISIBLE_STATUS = {
  published: 'Published', download: 'Published', confirmed: 'Confirmed',
  interview_prep: 'In progress', pitched: 'Pitched',
};

// How `access` reads on a client's own coverage report.
//
// Not the internal word. "Paywalled" on a client's report reads as an asterisk
// on a win, and the inference is backwards: in design and architecture PR the
// walled titles are the ones worth having. What the client needs to know is
// what happens when they click, so the label describes that and nothing else.
// Nothing is said for a free piece, and nothing for one the publisher made no
// declaration about, because a label that fires on the common case stops
// carrying information.
//
// This sits next to CLIENT_VISIBLE_STATUS because it is the same mechanism:
// one internal value, one client-facing word, translated in one place so the
// portal page and the PDF cannot disagree.
const CLIENT_VISIBLE_ACCESS = { paywalled: 'Subscribers only' };

const STATUS_LABELS = {
  pitched: 'Pitched', pending: 'Pending', no_response: 'No Response',
  confirmed: 'Confirmed', interview_prep: 'Interview Prep', download: 'Download',
  published: 'Published', declined: 'Declined', new: 'New', dismissed: 'Dismissed',
};
const STATUS_FROM_CSV = {
  pitched: 'pitched', pending: 'pending', noresponse: 'no_response', confirmed: 'confirmed',
  interviewprep: 'interview_prep', download: 'download', published: 'published', declined: 'declined',
};
const PUBLISHED = ['published', 'download'];

function statusLabel(s) { return STATUS_LABELS[s] || s; }

/** Relationship strength 0–100 from published volume + recency. */
function relationshipStrength(published, lastFeaturedTs, now = Date.now()) {
  published = Math.max(0, parseInt(published, 10) || 0);
  let score = Math.min(70, published * 10);
  if (published > 0 && lastFeaturedTs) {
    const months = (now - lastFeaturedTs) / (30 * 86400000);
    if (months <= 6) score += 30;
    else if (months <= 12) score += 18;
    else if (months <= 24) score += 8;
  }
  score = Math.min(100, Math.round(score));
  const label = score >= 80 ? 'Strong' : score >= 50 ? 'Good' : score >= 20 ? 'Warm' : score > 0 ? 'Cool' : 'New';
  return { score, label };
}

function hitRate(published, pitched, declined) {
  const denom = (+published || 0) + (+pitched || 0) + (+declined || 0);
  return denom > 0 ? (+published || 0) / denom : null;
}

function isGoneQuiet(published, lastFeaturedTs, now = Date.now()) {
  if (!published || !lastFeaturedTs) return false;
  return (now - lastFeaturedTs) > 12 * 30 * 86400000;
}

// ── CSV parsing (handles quoted fields, embedded commas/newlines, "" escapes) ──
function parseCsv(text) {
  const rows = [];
  let row = [], field = '', inQuotes = false;
  text = text.replace(/^﻿/, ''); // strip BOM
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

/** Notion exports relations as "Label (https://…)". Return the label or the URL. */
// Notion CSV exports of relation columns look like
//   "Linda Clayton (https://app.notion.com/p/Linda-Clayton-…?pvs=21)"
// and sometimes — when the same field had multiple values in Notion — like
//   "Chiara Mattavelli (https://app.notion.com/p/…?pvs=21), Chiara Mattaveli"
// (the second entry being an alternate spelling, with no Notion ref of its own).
//
// We want the *first* clean name only, regardless of what trails after the
// closing paren. The original `^…$` regex required the close paren to be at the
// end of the string, so the second-shape input slipped through untouched and got
// stored as the journalist's full first/last name. Now we strip everything from
// the first " (https://" onward, then return that prefix.
function stripNotionRef(value, wantUrl = false) {
  value = String(value || '').trim();
  if (!value) return '';
  const m = /^(.*?)\s*\((https?:\/\/[^)]+)\)/.exec(value);
  if (m) return wantUrl ? m[2].trim() : m[1].trim();
  if (wantUrl) return /^https?:\/\//.test(value) ? value : '';
  return value;
}

function parseDate(value) {
  value = String(value || '').trim();
  if (!value) return null;
  const t = new Date(value);
  return isNaN(t) ? null : t.toISOString().slice(0, 10);
}

async function resolveOutlet(name) {
  name = String(name || '').trim();
  if (!name) return null;
  const found = await db.query('SELECT id FROM pr_outlets WHERE lower(name) = lower($1) LIMIT 1', [name]);
  if (found.rows.length) return found.rows[0].id;
  const status = /do not use/i.test(name) ? 'do_not_use' : 'active';
  const ins = await db.query(
    'INSERT INTO pr_outlets (name, canonical_name, status) VALUES ($1, $1, $2) RETURNING id',
    [name, status]
  );
  return ins.rows[0].id;
}

async function resolveContact(name, outletId) {
  name = String(name || '').trim();
  if (!name) return null;
  const sp = name.split(/\s+/);
  const first = sp[0] || '';
  const last = sp.slice(1).join(' ');
  const found = await db.query(
    `SELECT id FROM outreach_contacts
     WHERE lower(first_name) = lower($1) AND lower(last_name) = lower($2)
       AND kind = 'media' LIMIT 1`,
    [first, last]
  );
  if (found.rows.length) return found.rows[0].id;
  const ins = await db.query(
    `INSERT INTO outreach_contacts (first_name, last_name, name, outlet_id, kind)
     VALUES ($1, $2, $3, $4, 'media') RETURNING id`,
    [first, last, name, outletId || null]
  );
  return ins.rows[0].id;
}

/**
 * Import an editorial-log CSV for a client. Columns (Notion export):
 * Story Title, Client, Country, Interview Date, Issue Date, Link to story,
 * Notes / Outcome, Pitch / Request, Press Contact, Publication name,
 * Request Date, Status.
 */
async function importEditorialCsv(clientId, csvText) {
  const rows = parseCsv(csvText);
  if (!rows.length) return { imported: 0 };
  const headers = rows[0].map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const col = (key) => { const i = headers.indexOf(key); return i === -1 ? null : i; };
  const idx = {
    title: col('storytitle'), country: col('country'), interview: col('interviewdate'),
    issue: col('issuedate'), link: col('linktostory'), notes: col('notesoutcome'),
    pitch: col('pitchrequest'), contact: col('presscontact'), publication: col('publicationname'),
    request: col('requestdate'), status: col('status'),
  };
  const get = (r, k) => (idx[k] === null || idx[k] == null ? '' : String(r[idx[k]] || '').trim());

  let imported = 0;
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const title = stripNotionRef(get(r, 'title'));
    const publication = stripNotionRef(get(r, 'publication'));
    const contact = stripNotionRef(get(r, 'contact'));
    if (!title && !publication && !contact) continue;

    const outletId = publication ? await resolveOutlet(publication) : null;
    const contactId = contact ? await resolveContact(contact, outletId) : null;
    const statusKey = get(r, 'status').toLowerCase().replace(/[^a-z]/g, '');
    const status = STATUS_FROM_CSV[statusKey] || 'pitched';

    await db.query(
      `INSERT INTO pr_editorial_log
         (client_id, story_title, contact_id, outlet_id, country, status, pitch_request,
          request_date, interview_date, issue_date, story_url, notes_outcome, source)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'csv-import')`,
      [
        clientId, title, contactId, outletId, get(r, 'country'), status, get(r, 'pitch'),
        parseDate(get(r, 'request')), parseDate(get(r, 'interview')), parseDate(get(r, 'issue')),
        stripNotionRef(get(r, 'link'), true) || get(r, 'link'), get(r, 'notes'),
      ]
    );
    imported++;
  }
  return { imported };
}

/**
 * Import a combined editorial-log CSV that spans many clients — routes each row
 * to the matching platform client by the CSV's "Client" column (case-insensitive
 * name match against the clients table). Rows whose client can't be matched are
 * skipped and reported (never auto-create clients). Returns
 * { imported, skipped, unmatched: [names] }.
 */
async function importEditorialCsvAllClients(csvText) {
  const rows = parseCsv(csvText);
  if (rows.length < 2) return { imported: 0, skipped: 0, unmatched: [] };
  const headers = rows[0].map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const col = (key) => { const i = headers.indexOf(key); return i === -1 ? null : i; };
  const idx = {
    title: col('storytitle'), client: col('client'), country: col('country'),
    interview: col('interviewdate'), issue: col('issuedate'), link: col('linktostory'),
    notes: col('notesoutcome'), pitch: col('pitchrequest'), contact: col('presscontact'),
    publication: col('publicationname'), request: col('requestdate'), status: col('status'),
  };
  const get = (r, k) => (idx[k] === null || idx[k] == null ? '' : String(r[idx[k]] || '').trim());

  // client name (lowercased) -> id
  const { rows: clients } = await db.query('SELECT id, name FROM clients');
  const clientMap = new Map(clients.map((c) => [String(c.name || '').trim().toLowerCase(), c.id]));

  let imported = 0, skipped = 0;
  const unmatched = new Set();

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const clientName = stripNotionRef(get(r, 'client'));
    const title = stripNotionRef(get(r, 'title'));
    const publication = stripNotionRef(get(r, 'publication'));
    const contact = stripNotionRef(get(r, 'contact'));
    if (!clientName && !title && !publication && !contact) continue;

    const clientId = clientName ? clientMap.get(clientName.toLowerCase()) : null;
    if (!clientId) { if (clientName) unmatched.add(clientName); skipped++; continue; }

    const outletId = publication ? await resolveOutlet(publication) : null;
    const contactId = contact ? await resolveContact(contact, outletId) : null;
    const statusKey = get(r, 'status').toLowerCase().replace(/[^a-z]/g, '');
    const status = STATUS_FROM_CSV[statusKey] || 'pitched';

    await db.query(
      `INSERT INTO pr_editorial_log
         (client_id, story_title, contact_id, outlet_id, country, status, pitch_request,
          request_date, interview_date, issue_date, story_url, notes_outcome, source)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'csv-import')`,
      [
        clientId, title, contactId, outletId, get(r, 'country'), status, get(r, 'pitch'),
        parseDate(get(r, 'request')), parseDate(get(r, 'interview')), parseDate(get(r, 'issue')),
        stripNotionRef(get(r, 'link'), true) || get(r, 'link'), get(r, 'notes'),
      ]
    );
    imported++;
  }
  return { imported, skipped, unmatched: [...unmatched] };
}

// ── Outlet deduplication ────────────────────────────────────────────────────
// Generic TLDs only. Country codes (uk, nl, us, de, fr, ie, etc.) are NOT in
// this set because regional editions of the same brand are legitimately
// different publications — Vogue vs Vogue.nl, Metro vs Metro.us, Independent
// vs Independent.ie are NOT duplicates. Keep the country segment as part of
// the dedup key so they cluster separately. Generic TLDs (.com / .net / .org
// / .io) still strip so "Dezeen" and "Dezeen.com" continue to merge.
const TLDS = new Set(['com', 'net', 'org', 'io', 'info', 'online', 'news', 'mag']);

function foldDiacritics(s) { return s.normalize('NFD').replace(/[̀-ͯ]/g, ''); }

/** Reduce a publication name to a canonical match key (lowercase alnum). */
function normaliseOutlet(name) {
  let s = String(name || '').trim().toLowerCase();
  if (!s) return '';
  s = s.replace(/\bdo not use\b/g, '').trim();
  s = foldDiacritics(s).replace(/&/g, ' and ');
  const looksUrl = /^(https?:\/\/|www\.)/.test(s) || /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}(\/|$)/.test(s);
  if (looksUrl) {
    s = s.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/?].*$/, '');
    return s.split(/[^a-z0-9]+/).filter(Boolean).filter((p) => !TLDS.has(p)).join('');
  }
  const parts = s.split(/[^a-z0-9]+/).filter(Boolean);
  if (parts[0] === 'the') parts.shift();
  return parts.join('');
}

function isDoNotUse(name) { return /do not use/i.test(String(name || '')); }

function levenshtein(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    let cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

function similar(a, b) {
  if (a === b) return 1;
  const len = Math.max(a.length, b.length);
  if (!len) return 0;
  if (a.includes(b) || b.includes(a)) return Math.min(a.length, b.length) / len;
  if (len > 40) return 0;
  return 1 - levenshtein(a, b) / len;
}

/** Cluster duplicate outlets from [{id,name}]. Returns clusters (>=2 members). */
function buildOutletClusters(records, threshold = 0.86) {
  const byKey = new Map();
  for (const r of records) {
    const key = normaliseOutlet(r.name);
    if (!key) continue;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push({ ...r, _key: key });
  }
  const keys = [...byKey.keys()];
  const parent = new Map(keys.map((k) => [k, k]));
  const find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
  const union = (a, b) => { parent.set(find(a), find(b)); };

  const blocks = new Map();
  for (const k of keys) { const b = k[0] || ''; if (!blocks.has(b)) blocks.set(b, []); blocks.get(b).push(k); }
  for (const bucket of blocks.values()) {
    for (let i = 0; i < bucket.length; i++) {
      for (let j = i + 1; j < bucket.length; j++) {
        if (similar(bucket[i], bucket[j]) >= threshold) union(bucket[i], bucket[j]);
      }
    }
  }
  const groups = new Map();
  for (const k of keys) { const root = find(k); if (!groups.has(root)) groups.set(root, []); for (const rec of byKey.get(k)) groups.get(root).push(rec); }

  const clusters = [];
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const distinct = new Set(members.map((m) => m._key)).size;
    clusters.push({
      method: distinct === 1 ? 'exact' : 'fuzzy',
      confidence: distinct === 1 ? 0.99 : 0.8,
      members: members.map((m) => ({ id: m.id, name: m.name })),
    });
  }
  return clusters;
}

/** Scan all live outlets for duplicate clusters. Drops any cluster that
 * contains a dismissed pair so the AM doesn't see the same false-positive
 * suggestion every scan. Dismissals are recorded via dismissOutletPair when
 * the AM hits "Not duplicates" on a cluster.
 */
async function scanOutletDuplicates() {
  const { rows } = await db.query("SELECT id, name FROM pr_outlets WHERE status <> 'merged'");
  const clusters = buildOutletClusters(rows);
  const dismissals = await db.query('SELECT outlet_a, outlet_b FROM pr_outlet_dedup_dismissals');
  if (!dismissals.rows.length) return clusters;
  // Build a fast pair-key set ("a:b" with a < b) and drop any cluster that
  // contains a dismissed pair. Conservative — once "not duplicates" was
  // claimed for any pair in the cluster, we re-suggest nothing from it
  // until the AM clears the dismissal.
  const dismissed = new Set(dismissals.rows.map((r) => `${r.outlet_a}:${r.outlet_b}`));
  return clusters.filter((c) => {
    const ids = c.members.map((m) => m.id);
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const [a, b] = ids[i] < ids[j] ? [ids[i], ids[j]] : [ids[j], ids[i]];
        if (dismissed.has(`${a}:${b}`)) return false;
      }
    }
    return true;
  });
}

/** Record that every pair of outletIds passed in is NOT a duplicate, so future
 * scans skip the cluster. Inserts each pair in canonical (lower, higher) order
 * to satisfy the unique constraint; ON CONFLICT DO NOTHING makes it idempotent.
 */
async function dismissOutletCluster(outletIds, userId) {
  const ids = (outletIds || []).filter(Boolean);
  if (ids.length < 2) return 0;
  let added = 0;
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const [a, b] = ids[i] < ids[j] ? [ids[i], ids[j]] : [ids[j], ids[i]];
      const r = await db.query(
        `INSERT INTO pr_outlet_dedup_dismissals (outlet_a, outlet_b, dismissed_by)
         VALUES ($1, $2, $3) ON CONFLICT (outlet_a, outlet_b) DO NOTHING`,
        [a, b, userId || null]
      );
      added += r.rowCount || 0;
    }
  }
  return added;
}

/** Ask Claude to confirm/split fuzzy clusters. Returns [{canonical, members[], confidence}] or null. */
async function adjudicateOutletClusters(clusters) {
  if (!claude || !claude.callClaude || !clusters.length) return null;
  const blocks = clusters.map((c, i) => `Group ${i + 1}: ${c.map((m) => m.name).join(' | ')}`).join('\n');
  const system = 'You clean a publications database. Decide which names are the SAME outlet. TREAT AS SAME: case/punctuation, URL vs name (Dezeen / Dezeen.com), trailing "DO NOT USE", typos. KEEP SEPARATE: regional editions (Elle Decor Spain vs Italia vs India) and distinct titles (Interior Design vs Interior Designer). Respond with a JSON array only.';
  const user = `Candidate groups:\n${blocks}\n\nReturn a JSON array of confirmed duplicate sets: [{"canonical":"Clean Name","members":["a","b"],"confidence":0.0-1.0}]. Only sets with 2+ genuinely-same members.`;
  try {
    const text = await claude.callClaude({ max_tokens: 2000, system, user });
    const m = text.match(/\[[\s\S]*\]/);
    return m ? JSON.parse(m[0]) : null;
  } catch (e) { return null; }
}

/** Merge member outlets into canonical: repoint FKs, fold aliases, tombstone members. */
async function mergeOutlets(canonicalId, memberIds) {
  memberIds = (memberIds || []).filter((mid) => mid && mid !== canonicalId);
  if (!canonicalId || !memberIds.length) return 0;
  const canon = await db.query('SELECT name, aliases FROM pr_outlets WHERE id = $1', [canonicalId]);
  if (!canon.rows.length) return 0;
  let aliases = canon.rows[0].aliases || [];
  if (!Array.isArray(aliases)) aliases = [];

  for (const mid of memberIds) {
    const m = await db.query('SELECT name, aliases FROM pr_outlets WHERE id = $1', [mid]);
    if (!m.rows.length) continue;
    await db.query('UPDATE pr_editorial_log SET outlet_id = $1 WHERE outlet_id = $2', [canonicalId, mid]);
    await db.query('UPDATE outreach_contacts SET outlet_id = $1 WHERE outlet_id = $2', [canonicalId, mid]);
    aliases.push(m.rows[0].name);
    if (Array.isArray(m.rows[0].aliases)) aliases = aliases.concat(m.rows[0].aliases);
    await db.query("UPDATE pr_outlets SET status = 'merged', merged_into = $1 WHERE id = $2", [canonicalId, mid]);
  }
  const clean = [...new Set(aliases.map((a) => String(a).trim()).filter((a) => a && a !== canon.rows[0].name))];
  await db.query('UPDATE pr_outlets SET aliases = $1 WHERE id = $2', [JSON.stringify(clean), canonicalId]);
  return memberIds.length;
}

// ── Profile AI helpers ───────────────────────────────────────────────────────
/** Suggest beat tags for a journalist from the stories they've covered. */
async function suggestBeats(name, titles) {
  if (!claude || !claude.callClaude) return [];
  const list = (titles || []).filter(Boolean).slice(0, 40).join('\n');
  if (!list) return [];
  const system = 'You categorise journalists by beat from the stories they cover. Respond with a JSON array of 3–8 short lowercase topic tags (e.g. "architecture","interiors","sustainability"). JSON array only.';
  try {
    const text = await claude.callClaude({ max_tokens: 300, system, user: `Journalist: ${name}\nStories:\n${list}\n\nReturn the beat tags as a JSON array.` });
    const m = text.match(/\[[\s\S]*\]/);
    const arr = m ? JSON.parse(m[0]) : [];
    return Array.isArray(arr) ? arr.map((t) => String(t).trim().toLowerCase()).filter(Boolean) : [];
  } catch (e) { return []; }
}

/** Write a 1–2 sentence "who they are" summary for a publication. */
async function writeOutletSummary(name, titles) {
  if (!claude || !claude.callClaude) return '';
  const list = (titles || []).filter(Boolean).slice(0, 40).join('\n');
  const system = 'You write a concise, factual 1–2 sentence description of a publication for an internal media database. British English, no marketing fluff, plain text only.';
  try {
    return (await claude.callClaude({ max_tokens: 300, system, user: `Publication: ${name}\n${list ? `Recent stories:\n${list}\n` : ''}\nWrite the 1–2 sentence description.` })).trim();
  } catch (e) { return ''; }
}

// ── Client portal ────────────────────────────────────────────────────────────
/** Get (or create) a client's public portal token. */
async function ensureClientToken(clientId) {
  const found = await db.query('SELECT portal_token FROM pr_client_settings WHERE client_id = $1', [clientId]);
  if (found.rows.length) return found.rows[0].portal_token;
  const token = crypto.randomBytes(16).toString('hex');
  await db.query('INSERT INTO pr_client_settings (client_id, portal_token) VALUES ($1, $2)', [clientId, token]);
  return token;
}

/** Public coverage for a portal token: client name + visible (no-notes) items. */
async function getCoverageByToken(token) {
  const cs = await db.query(
    `SELECT cs.client_id, cl.name FROM pr_client_settings cs
     JOIN clients cl ON cl.id = cs.client_id WHERE cs.portal_token = $1`, [token]
  );
  if (!cs.rows.length) return null;
  const keys = Object.keys(CLIENT_VISIBLE_STATUS);
  const ph = keys.map((_, i) => `$${i + 2}`).join(',');
  const rows = (await db.query(
    `SELECT l.story_title, l.status, l.country, l.issue_date, l.story_url,
            l.attachment_url, l.attachment_filename,
            l.standfirst, l.access,
            -- The hero image is deliberately not here. It is hot-linked from
            -- the publisher, and a client report that renders their CDN is a
            -- promise we cannot keep: they rotate the URL and the report
            -- quietly loses its pictures, months after it was sent, in front
            -- of whoever the client forwarded it to. The PDF render would
            -- also block on a slow third-party fetch. It goes client-facing
            -- when it is cached to our own storage, not before.
            o.name AS outlet, TRIM(CONCAT(c.first_name,' ',c.last_name)) AS journalist
     FROM pr_editorial_log l
     LEFT JOIN pr_outlets o ON o.id = l.outlet_id
     LEFT JOIN outreach_contacts c ON c.id = l.contact_id
     WHERE l.client_id = $1 AND l.status IN (${ph})
     ORDER BY (l.status IN ('published','download')) DESC, COALESCE(l.issue_date, l.request_date) DESC NULLS LAST`,
    [cs.rows[0].client_id, ...keys]
  )).rows;
  return {
    client_name: cs.rows[0].name,
    items: rows.map((r) => ({
      story_title: r.story_title,
      outlet: r.outlet, journalist: (r.journalist || '').trim(), country: r.country,
      status: r.status, status_label: CLIENT_VISIBLE_STATUS[r.status] || r.status,
      issue_date: r.issue_date, story_url: r.story_url,
      attachment_url: r.attachment_url, attachment_filename: r.attachment_filename,
      standfirst: r.standfirst || '',
      access_label: CLIENT_VISIBLE_ACCESS[r.access] || '',
      published: r.status === 'published' || r.status === 'download',
    })),
  };
}

/**
 * One-shot repair for contacts and outlets whose names still carry the trailing
 * "(notion-url)…" junk from older imports done before the stripNotionRef fix.
 * Idempotent — re-runs on already-clean rows produce zero updates. Returns the
 * number of rows touched per table.
 */
async function repairImportedNames() {
  let contacts = 0, outlets = 0;
  // Contacts — recompute first/last/name when the stripped first or last differs.
  const { rows: cs } = await db.query(
    `SELECT id, first_name, last_name, name FROM outreach_contacts
      WHERE first_name LIKE '%http%' OR last_name LIKE '%http%' OR name LIKE '%http%'`
  );
  for (const c of cs) {
    const cleanFirst = stripNotionRef(c.first_name || '').trim();
    // last_name absorbed everything after the first space in the broken case
    // (e.g. "Mattavelli (https://…?pvs=21), Chiara Mattaveli"); strip + take the
    // prefix up to any orphan trailing punctuation.
    const cleanLast = stripNotionRef(c.last_name || '').trim().replace(/[,]\s.*$/, '').trim();
    const cleanName = `${cleanFirst} ${cleanLast}`.trim();
    if (cleanFirst === c.first_name && cleanLast === c.last_name && cleanName === c.name) continue;
    await db.query(
      'UPDATE outreach_contacts SET first_name = $1, last_name = $2, name = $3 WHERE id = $4',
      [cleanFirst, cleanLast, cleanName, c.id]
    );
    contacts++;
  }
  // Outlets — same treatment on `name` + `canonical_name`.
  const { rows: os } = await db.query(
    `SELECT id, name, canonical_name FROM pr_outlets
      WHERE name LIKE '%http%' OR canonical_name LIKE '%http%'`
  );
  for (const o of os) {
    const cleanName = stripNotionRef(o.name || '').trim();
    const cleanCanon = stripNotionRef(o.canonical_name || '').trim();
    if (cleanName === o.name && cleanCanon === o.canonical_name) continue;
    await db.query(
      'UPDATE pr_outlets SET name = $1, canonical_name = $2 WHERE id = $3',
      [cleanName, cleanCanon, o.id]
    );
    outlets++;
  }
  return { contacts, outlets };
}

module.exports = {
  STATUS_LABELS, PUBLISHED, statusLabel, CLIENT_VISIBLE_STATUS, CLIENT_VISIBLE_ACCESS,
  relationshipStrength, hitRate, isGoneQuiet,
  parseCsv, stripNotionRef, parseDate,
  resolveOutlet, resolveContact, importEditorialCsv, importEditorialCsvAllClients,
  repairImportedNames,
  normaliseOutlet, isDoNotUse, buildOutletClusters, scanOutletDuplicates, dismissOutletCluster,
  adjudicateOutletClusters, mergeOutlets,
  suggestBeats, writeOutletSummary,
  ensureClientToken, getCoverageByToken,
};
