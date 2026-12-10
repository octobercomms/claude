// Opportunity Radar — classification and field extraction.
//
// Turns a stored item into the four fields that decide whether anyone acts:
// what kind of thing it is, when it closes, who may enter, and what it costs.
//
// Hard rule 1 from the brief: a missing field is null, never a guess. A wrong
// deadline is worse than no deadline, because a wrong one gets trusted and the
// chase fires against it. Anything unparseable sets needs_manual_check and the
// opportunity still shows up, flagged, rather than being dropped or filled in.
//
// Cost control: this runs only on rows with extracted_at IS NULL, and ingest
// nulls that column when an item's content changes. A source whose listing has
// not changed never reaches here at all, because ingest short-circuits on the
// region hash.

const pool = require('../../db');
const claude = require('../claude');

const TYPES = ['open_call', 'award_entry', 'exhibition_submission', 'noise'];

// Keyword fallback, used for a source whose Content-Signal refuses AI input and
// when the model's answer cannot be read. Deliberately crude: it decides the
// type only, flags for manual check, and never produces a date.
const KEYWORDS = [
  [/\b(open call|call for (entries|submissions|proposals|papers)|submissions? (are )?(now )?open|apply now|request for proposals)\b/i, 'open_call'],
  [/\b(awards? (entry|entries|now open|deadline)|enter the|shortlist|nominations? (are )?open|how to enter)\b/i, 'award_entry'],
  [/\b(exhibit|exhibition|showcase|pavilion|biennale|festival) (call|submission|entries|open)\b/i, 'exhibition_submission'],
];

function keywordType(text) {
  const t = String(text || '');
  for (const [re, type] of KEYWORDS) if (re.test(t)) return type;
  return 'noise';
}

function parseJson(text) {
  if (!text) return null;
  const fence = text.match(/```json\s*([\s\S]*?)```/i);
  const cand = fence ? fence[1] : text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  try { return JSON.parse(String(cand).trim()); } catch { return null; }
}

// A date is only usable if it is a real calendar date in a plausible window.
// "2026-13-40" parses in JavaScript as something; a deadline 40 years out is a
// misread year. Both come back null rather than wrong.
function cleanDate(value, { now = new Date() } = {}) {
  if (!value) return null;
  const s = String(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (isNaN(dt)) return null;
  // Round-trip check catches 2026-02-30, which Date happily rolls into March.
  if (dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  const years = (dt.getTime() - now.getTime()) / (365.25 * 24 * 3600 * 1000);
  if (years > 5 || years < -5) return null;
  return s;
}

function cleanFee(value) {
  if (value == null) return null;
  const n = typeof value === 'number' ? value : parseFloat(String(value).replace(/[^0-9.]/g, ''));
  if (!isFinite(n) || n < 0 || n > 1000000) return null;
  return n;
}

function cleanCurrency(value) {
  const s = String(value || '').trim().toUpperCase();
  return /^[A-Z]{3}$/.test(s) ? s : null;
}

function system(todayIso) {
  return `You read announcements from architecture and design bodies and decide whether each one is an opportunity a practice could enter, then pull out the facts an account team needs.

Today is ${todayIso}. Resolve relative dates ("closes next Friday", "entries close in March") against that, and if you cannot resolve one to an exact calendar date, return null.

Classify into exactly one type:
- "open_call": an invitation to submit something — a call for entries, proposals, papers, or participation in a showcase or programme.
- "award_entry": an awards programme whose entry window is open or announced.
- "exhibition_submission": a call to exhibit, or to submit work for an exhibition, pavilion or festival.
- "noise": everything else. Most items are noise: news, a winners announcement, an appointment, a building completion, a product launch, an obituary, an opinion piece, a ticket listing, a page of navigation text. An announcement that someone HAS WON something is noise, not an award_entry. A past exhibition is noise.

Rules you must follow:
- Extract only what the text says. Never infer a deadline from a year in a title, from an event date, or from a publication date.
- deadline is the last date to submit or enter. An event's own start date is NOT a deadline.
- entry_fee is a number and currency is its ISO code exactly as the text quotes it (GBP, EUR, USD). Never convert between currencies. If the text says free, the fee is 0. If it does not say, both are null.
- eligibility is who may enter, quoted or closely paraphrased from the text, at most 400 characters. Null if the text does not say.
- title should be the opportunity's own name, cleaned up. Listing pages often concatenate navigation into the link text; strip that.
- Every field you are not sure about is null. A null is correct and useful. A guess is not.

Respond with ONLY this JSON object and nothing else:
{"type":"open_call|award_entry|exhibition_submission|noise","title":string|null,"issuing_body":string|null,"opened_at":"YYYY-MM-DD"|null,"deadline":"YYYY-MM-DD"|null,"eligibility":string|null,"entry_fee":number|null,"currency":string|null,"confident":true|false}`;
}

function userBlock(opp, source) {
  return [
    `Source: ${source?.name || 'unknown'} (${opp.issuing_body || source?.issuing_body || 'unknown body'})`,
    `URL: ${opp.url || '(none)'}`,
    `Link text: ${opp.title || '(none)'}`,
    '',
    'Content:',
    (opp.raw_content || '(only the link text above is available)').slice(0, 6000),
  ].join('\n');
}

// Extract one opportunity. Does not write to the database.
async function extractOne(opp, source, { now = new Date() } = {}) {
  const todayIso = now.toISOString().slice(0, 10);

  // A source whose Content-Signal refuses AI input is polled and alerted on by
  // keyword, with no model call. See robots.js for how that is read.
  if (source && source.allow_ai_extract === false) {
    return {
      type: keywordType(`${opp.title || ''} ${opp.raw_content || ''}`),
      title: opp.title || null,
      issuing_body: opp.issuing_body || source.issuing_body || null,
      opened_at: null, deadline: null, eligibility: null, entry_fee: null, currency: null,
      needs_manual_check: true,
      via: 'keyword (source refuses AI input)',
    };
  }

  const text = await claude.callClaude({
    max_tokens: 700,
    system: system(todayIso),
    user: userBlock(opp, source),
    feature: 'opportunity_extract',
  });

  const obj = parseJson(text);
  if (!obj) {
    // The model answered something unusable. Fall back to keywords and flag it,
    // rather than marking the row extracted with empty fields, which would stop
    // it ever being looked at again.
    return {
      type: keywordType(`${opp.title || ''} ${opp.raw_content || ''}`),
      title: opp.title || null,
      issuing_body: opp.issuing_body || null,
      opened_at: null, deadline: null, eligibility: null, entry_fee: null, currency: null,
      needs_manual_check: true,
      via: 'keyword (unreadable model response)',
    };
  }

  const type = TYPES.includes(obj.type) ? obj.type : 'noise';
  const deadline = cleanDate(obj.deadline, { now });
  const openedAt = cleanDate(obj.opened_at, { now });
  const fee = cleanFee(obj.entry_fee);

  // Something worth acting on with no readable deadline needs a human to look.
  // Noise does not: nobody chases noise, so flagging it would be a queue of
  // things nobody should read.
  const actionable = type !== 'noise';
  const needsCheck = actionable && (!deadline || obj.confident === false);

  return {
    type,
    title: (obj.title && String(obj.title).trim().slice(0, 300)) || opp.title || null,
    issuing_body: (obj.issuing_body && String(obj.issuing_body).trim().slice(0, 200)) || opp.issuing_body || null,
    opened_at: openedAt,
    deadline,
    eligibility: obj.eligibility ? String(obj.eligibility).trim().slice(0, 400) : null,
    entry_fee: fee,
    // A fee with no currency is not a fee anyone can act on, and a currency is
    // never assumed from the body's country.
    currency: fee != null ? cleanCurrency(obj.currency) : null,
    needs_manual_check: needsCheck,
    via: 'claude',
  };
}

async function saveExtraction(oppId, x) {
  await pool.query(
    `UPDATE opportunities SET
       type = $2, title = COALESCE($3, title), issuing_body = COALESCE($4, issuing_body),
       opened_at = COALESCE($5::date, opened_at), deadline = $6::date, eligibility_text = $7,
       entry_fee = $8, currency = $9, needs_manual_check = $10,
       extracted_at = NOW(), updated_at = NOW()
     WHERE id = $1`,
    [oppId, x.type, x.title, x.issuing_body, x.opened_at, x.deadline,
     x.eligibility, x.entry_fee, x.currency, x.needs_manual_check]
  );
}

// Extract everything not yet extracted. Bounded per run so a backlog cannot
// turn into one enormous bill; the queue clears over a run or two.
async function extractPending({ limit = 60, log = () => {}, now = new Date() } = {}) {
  const { rows } = await pool.query(
    `SELECT o.*, s.name AS source_name, s.allow_ai_extract, s.issuing_body AS source_body
       FROM opportunities o
       JOIN opp_sources s ON s.id = o.source_id
      WHERE o.extracted_at IS NULL
      ORDER BY o.first_seen DESC
      LIMIT $1`,
    [limit]
  );
  if (!rows.length) return { extracted: 0, actionable: 0 };

  let extracted = 0;
  let actionable = 0;
  for (const row of rows) {
    const source = { name: row.source_name, issuing_body: row.source_body, allow_ai_extract: row.allow_ai_extract };
    try {
      const x = await extractOne(row, source, { now });
      await saveExtraction(row.id, x);
      extracted++;
      if (x.type !== 'noise') actionable++;
    } catch (e) {
      log(`[opp] extract failed for ${row.id}: ${e.message}`);
    }
  }
  log(`[opp] extracted ${extracted}/${rows.length}, ${actionable} actionable`);
  return { extracted, actionable };
}

async function pendingCount() {
  const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM opportunities WHERE extracted_at IS NULL');
  return rows[0].n;
}

module.exports = { extractOne, extractPending, saveExtraction, pendingCount, cleanDate, cleanFee, cleanCurrency, keywordType, parseJson, TYPES };
