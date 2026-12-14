// Journalist Discovery Scout — Claude as the account exec's talent-finder.
// On a schedule (and on demand) it researches the open web for NEW journalists
// who cover a client's sector/beats and aren't in the media DB yet, and drops
// each into a review queue (pr_journalist_suggestions) with provenance. A human
// approves every one before it becomes a real media contact. The web_search
// runs at Anthropic's end, so it sidesteps our egress limits — same proven
// pattern as the prospecting scout (services/prospecting/research.js) and the
// media-DB researcher (pressMediaResearch).
//
// Complements pressMediaResearch, which keeps EXISTING journalists current
// (moves / gone-quiet / archive). This one finds people the list is missing.

const Anthropic = require('@anthropic-ai/sdk');
const pool = require('../db');
const aiModels = require('./aiModels');
const { recordClaudeCost, claudeCostFromUsage, cacheNote } = require('./costLog');
const budget = require('./budget');
const pr = require('./pr');

const FALLBACK_MODEL = 'claude-sonnet-4-6';

async function model() {
  try {
    const chosen = await aiModels.resolveModel('media_db_research');
    if (aiModels.MODELS[chosen]?.provider === 'anthropic') return chosen;
  } catch { /* fall through */ }
  return FALLBACK_MODEL;
}

// Build the search brief for a client: who they are + what beats already cover
// them, so the scout looks for more of the right kind of journalist.
async function buildContext(clientId, { story = '' } = {}) {
  const { rows: crows } = await pool.query(
    'SELECT id, name, briefing_field, monthly_focus FROM clients WHERE id = $1',
    [clientId]
  );
  if (!crows.length) return null;
  const client = crows[0];

  // Beats/tags of the journalists already on this client's list. `beats` is
  // JSONB and `tags` is text[], so pull each with its own accessor and union.
  const { rows: beatRows } = await pool.query(
    `SELECT DISTINCT b AS beat FROM (
        SELECT jsonb_array_elements_text(COALESCE(c.beats, '[]'::jsonb)) AS b
          FROM outreach_contacts c
          JOIN outreach_contact_clients m ON m.contact_id = c.id
         WHERE m.client_id = $1 AND c.kind = 'media'
        UNION
        SELECT unnest(COALESCE(c.tags, ARRAY[]::text[])) AS b
          FROM outreach_contacts c
          JOIN outreach_contact_clients m ON m.contact_id = c.id
         WHERE m.client_id = $1 AND c.kind = 'media'
      ) t
      WHERE b IS NOT NULL AND btrim(b) <> ''
      LIMIT 40`,
    [clientId]
  );
  const beats = beatRows.map(r => (r.beat || '').trim()).filter(Boolean);

  // Recent coverage story titles + the outlets that ran them — real signal for
  // "what gets this client covered".
  const { rows: covRows } = await pool.query(
    `SELECT l.story_title, o.name AS outlet
       FROM pr_editorial_log l
       LEFT JOIN pr_outlets o ON o.id = l.outlet_id
      WHERE l.client_id = $1 AND l.story_title IS NOT NULL AND l.story_title <> ''
      ORDER BY COALESCE(l.issue_date, l.request_date, l.created_at) DESC
      LIMIT 12`,
    [clientId]
  );
  const coverage = covRows.map(r => `${r.story_title}${r.outlet ? ` (${r.outlet})` : ''}`);
  const outlets = [...new Set(covRows.map(r => (r.outlet || '').trim()).filter(Boolean))];

  // A story, when one is given, changes what this search is FOR. Without it
  // the scout widens an existing list: the prompt asks for more journalists on
  // the beats already covered. That is the right job for a standing client
  // sweep and the wrong one for a specific project, and it is circular where
  // it matters most — a client with no Gulf architecture press will never be
  // sent looking for Gulf architecture press, because there is none on the
  // list to be adjacent to.
  return { client, beats, coverage, outlets, story: String(story || '').trim() };
}

// Searching for ONE story, not for a client in general.
//
// The existing list goes in only as an exclusion. Feeding it in as "find more
// like these" is what makes the client sweep entrench the book it already
// has, and on a project that is exactly backwards: the names worth finding
// are in the territories and specialisms the list is missing.
function buildStoryPrompt(ctx, maxResults) {
  const { client, beats, outlets, story } = ctx;
  return `You are a PR account executive building a media list for ONE specific story. Using web search, find REAL, currently-active journalists, editors or contributors who would cover THIS story — including people in markets and specialisms this client has never worked with.

THE STORY:
${story.slice(0, 4000)}

PITCHING ON BEHALF OF: ${client.name}

ALREADY ON THE LIST — do NOT return these people or duplicate them: ${outlets.length ? outlets.join(', ') : '(no outlets recorded)'}
BEATS ALREADY COVERED — useful context, but do NOT limit yourself to them: ${beats.length ? beats.slice(0, 25).join(', ') : '(none recorded)'}

What matters here:
- Fit to THIS story, not to the client's usual coverage. A journalist who has never written about this client but owns this subject is exactly what is wanted.
- Go where the list is thin. If the story implies a market, a language or a region the beats above do not cover, search there on purpose.
- Named critics and section editors at the titles that actually set the agenda for this subject, not only trade press.

Rules:
- Only REAL journalists you can verify on the open web via a recent byline. Never invent a person, outlet, or email.
- Prefer people writing NOW (a byline in roughly the last 12 months). Skip anyone who looks retired or off the beat.
- Do NOT propose generic "editorial@" inboxes as people. If you can't find a real personal email, leave email null — never guess one.
- Each must have ONE specific, true reason they fit THIS story: a recent relevant article they wrote, with its outlet.
- Provenance is required: "source_url" must be a real page you actually read (ideally the byline/article).
- Spread across outlets, tiers and territories rather than clustering at one title.

Return up to ${maxResults} journalists — get as close to that number as you honestly can. Output ONLY a JSON array (in a \`\`\`json code block):
[
  {
    "name": "journalist full name",
    "outlet": "the outlet they write for now",
    "beat": "what they cover, in a few words",
    "email": "personal work email, or null if you could not verify one",
    "why": "one sentence: the specific recent article that makes them right for THIS story",
    "source_url": "the page you read"
  }
]`;
}

function buildPrompt(ctx, maxResults) {
  const { client, beats, coverage, outlets, story } = ctx;
  if (story) return buildStoryPrompt(ctx, maxResults);
  return `You are a PR account executive building a media list for a client. Using web search, find REAL, currently-active journalists, editors or contributors who would plausibly cover this client — people who are NOT already on the list below.

CLIENT: ${client.name}
WHAT THEY DO: ${client.briefing_field || client.monthly_focus || '(no briefing — infer from the beats/coverage below)'}

BEATS ALREADY COVERED (find MORE journalists on these and adjacent beats): ${beats.length ? beats.join(', ') : '(none recorded)'}
OUTLETS THAT HAVE COVERED THEM: ${outlets.length ? outlets.join(', ') : '(none recorded)'}
RECENT COVERAGE (the kind of story that lands): ${coverage.length ? coverage.slice(0, 8).join('; ') : '(none recorded)'}

Rules:
- Only REAL journalists you can verify on the open web via a recent byline. Never invent a person, outlet, or email.
- Prefer people writing NOW (a byline in roughly the last 12 months). Skip anyone who looks retired or off the beat.
- Do NOT propose generic "editorial@" inboxes as people. If you can't find a real personal email, leave email null — never guess one.
- Each must have ONE specific, true reason they fit: a recent relevant article they wrote (with its outlet).
- Provenance is required: "source_url" must be a real page you actually read (ideally the byline/article).
- Cast a WIDE net: aim for as many genuinely-relevant new names as you can, spread across MANY outlets and tiers (national, trade, regional, specialist, newsletters) — not a handful at one publication. Search several angles (each beat, each adjacent beat, each key outlet's masthead, "who covers X" round-ups) to surface volume.

Return up to ${maxResults} journalists — get as close to that number as you honestly can. Output ONLY a JSON array (in a \`\`\`json code block):
[
  {
    "name": "journalist full name",
    "outlet": "the outlet they write for now",
    "beat": "their beat in a few words (e.g. 'interiors & design')",
    "email": "a real, found personal email or null (never guessed)",
    "why": "one specific true reason — a recent relevant article and its outlet",
    "source_url": "the page you actually read"
  }
]
No commentary outside the JSON block. If you genuinely find nobody suitable and new, return [].`;
}

function extractArray(text) {
  if (!text) return [];
  const fence = text.match(/```json\s*([\s\S]*?)```/i) || text.match(/```\s*(\[[\s\S]*?\])\s*```/);
  const tryParse = (s) => { try { const v = JSON.parse(s); return Array.isArray(v) ? v : null; } catch { return null; } };
  if (fence) { const v = tryParse(fence[1].trim()); if (v) return v; }
  const start = text.lastIndexOf('['); const end = text.lastIndexOf(']');
  if (start !== -1 && end > start) { const v = tryParse(text.slice(start, end + 1)); if (v) return v; }
  return [];
}

function normEmail(e) { return String(e || '').toLowerCase().trim() || null; }

// ── Email guessing ───────────────────────────────────────────────────────────
// A found journalist often has no public email. Rather than leave it blank, we
// infer the address from the pattern the outlet's OTHER contacts use
// (first.last@domain, flast@domain, …). The guess is stored separately and shown
// in red as UNCONFIRMED — never treated as a verified address.
function localPatterns(name, local) {
  const parts = String(name).toLowerCase().replace(/[^a-z\s'-]/g, '').split(/\s+/).filter(Boolean);
  if (parts.length < 2) return [];
  const first = parts[0], last = parts[parts.length - 1];
  const fi = first[0], li = last[0];
  const forms = {
    'first.last': `${first}.${last}`, 'firstlast': `${first}${last}`,
    'flast': `${fi}${last}`, 'first_last': `${first}_${last}`,
    'fi.last': `${fi}.${last}`, 'first': `${first}`, 'lastfirst': `${last}${first}`,
    'last.first': `${last}.${first}`,
  };
  return Object.entries(forms).filter(([, v]) => v === local).map(([k]) => k);
}
function applyPattern(pat, domain, name) {
  const parts = String(name).toLowerCase().replace(/[^a-z\s'-]/g, '').split(/\s+/).filter(Boolean);
  if (parts.length < 2 || !domain) return null;
  const first = parts[0], last = parts[parts.length - 1];
  const fi = first[0], li = last[0];
  const forms = {
    'first.last': `${first}.${last}`, 'firstlast': `${first}${last}`,
    'flast': `${fi}${last}`, 'first_last': `${first}_${last}`,
    'fi.last': `${fi}.${last}`, 'first': `${first}`, 'lastfirst': `${last}${first}`,
    'last.first': `${last}.${first}`,
  };
  const local = forms[pat];
  return local ? `${local}@${domain}` : null;
}
async function guessEmail(name, outlet) {
  if (!name || !outlet) return null;
  const { rows } = await pool.query(
    `SELECT c.name, c.email FROM outreach_contacts c
       LEFT JOIN pr_outlets o ON o.id = c.outlet_id
      WHERE c.kind IN ('media','industry')
        AND c.email IS NOT NULL AND c.email <> '' AND c.email NOT LIKE '%@import.local'
        AND (lower(o.name) = lower($1) OR lower(c.company) = lower($1))
      LIMIT 40`,
    [outlet]
  );
  if (!rows.length) return null;
  const patTally = {}; const domTally = {};
  for (const r of rows) {
    const [local, domain] = String(r.email).toLowerCase().split('@');
    if (!local || !domain) continue;
    domTally[domain] = (domTally[domain] || 0) + 1;
    for (const p of localPatterns(r.name, local)) patTally[p] = (patTally[p] || 0) + 1;
  }
  const domain = Object.entries(domTally).sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!domain) return null;
  // Prefer the dominant recognised pattern; fall back to first.last on the
  // dominant domain (the most common corporate default).
  const pat = Object.entries(patTally).sort((a, b) => b[1] - a[1])[0]?.[0] || 'first.last';
  return applyPattern(pat, domain, name);
}

// Ask Claude for journalist candidates. Returns normalised objects (no writes).
async function findCandidates(ctx, { maxResults = 25, maxSearches = 12, log = () => {} } = {}) {
  const key = process.env.CLAUDE_API_KEY;
  if (!key) { log('journalistScout: CLAUDE_API_KEY not set'); return []; }
  const m = await model();
  const client = new Anthropic({ apiKey: key });
  let message;
  try {
    message = await client.messages.create({
      model: m,
      max_tokens: 4000,
      tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: maxSearches }],
      // cache_control turns on prompt caching for this request, which makes the
      // API cache each web_search result before the next turn of its internal
      // loop — the turns are what make this call expensive (12 searches, the
      // whole transcript re-read each time). A prompt shorter than the model's
      // minimum cacheable prefix just ignores the marker; it is never a
      // surcharge. See webSearch.js for the longer note.
      messages: [{
        role: 'user',
        content: [{ type: 'text', text: buildPrompt(ctx, maxResults), cache_control: { type: 'ephemeral' } }],
      }],
    });
  } catch (e) { log(`journalistScout research failed: ${e.message}`); return []; }
  try {
    recordClaudeCost({ model: m, response: message, feature: 'media_db_research', clientId: ctx.client.id });
    // Keep the budget cache current within its 30s window — see the same
    // note in pressMediaResearch.
    budget.noteTaskSpend('media_research', claudeCostFromUsage(m, message.usage));
    const cache = cacheNote(message.usage);
    if (cache) log(`journalistScout (${ctx.client.name}): ${cache}`);
  } catch { /* non-fatal */ }

  const text = (message.content || []).filter(b => b.type === 'text' && b.text).map(b => b.text).join('\n');
  return extractArray(text).map(it => ({
    name: (it.name || '').trim() || null,
    outlet: (it.outlet || '').trim() || null,
    beat: (it.beat || '').trim() || null,
    email: normEmail(it.email),
    why: (it.why || '').trim() || null,
    source_url: (it.source_url || '').trim() || null,
  })).filter(c => c.name);
}

// True if this candidate is already a media contact anywhere in the workspace,
// or already a live suggestion for this client — so we never surface a dupe.
async function isKnown(clientId, c) {
  if (c.email) {
    const { rows } = await pool.query(
      `SELECT 1 FROM outreach_contacts WHERE lower(email) = $1 AND kind IN ('media','industry') LIMIT 1`,
      [c.email]
    );
    if (rows.length) return true;
  }
  // Name + outlet match against the media DB.
  const { rows: byName } = await pool.query(
    `SELECT 1 FROM outreach_contacts c
       LEFT JOIN pr_outlets o ON o.id = c.outlet_id
      WHERE c.kind IN ('media','industry')
        AND lower(c.name) = lower($1)
        AND ($2 = '' OR lower(COALESCE(o.name, c.company, '')) = lower($2))
      LIMIT 1`,
    [c.name, c.outlet || '']
  );
  if (byName.length) return true;
  // Already suggested (new or added) for this client.
  const { rows: sugg } = await pool.query(
    `SELECT 1 FROM pr_journalist_suggestions
      WHERE client_id = $1 AND status IN ('new','added')
        AND ( ($2::text IS NOT NULL AND lower(email) = $2)
              OR (lower(name) = lower($3) AND lower(COALESCE(outlet,'')) = lower($4)) )
      LIMIT 1`,
    [clientId, c.email, c.name, c.outlet || '']
  );
  return sugg.length > 0;
}

// Full discovery pass for one client: find candidates, drop known/dupes, queue
// the rest as 'new' for review. Returns { found, added }.
async function scoutClient(clientId, { maxResults = 25, log = () => {} } = {}) {
  const ctx = await buildContext(clientId);
  if (!ctx) throw new Error('Client not found');

  const candidates = await findCandidates(ctx, { maxResults, log });
  let added = 0;
  for (const c of candidates) {
    if (await isKnown(clientId, c)) continue;
    // No confirmed email → try to guess one from the outlet's known pattern.
    const guessed = c.email ? null : await guessEmail(c.name, c.outlet);
    await pool.query(
      `INSERT INTO pr_journalist_suggestions
         (client_id, name, outlet, beat, email, guessed_email, why, source_url, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'new')`,
      [clientId, c.name, c.outlet, c.beat, c.email, guessed, c.why, c.source_url]
    );
    added++;
  }
  log(`journalistScout: client ${clientId} — ${candidates.length} found, ${added} queued`);
  return { found: candidates.length, added };
}

// One story, on demand, from Match.
//
// Everything expensive and correct is shared with the client sweep: the web
// search runs at Anthropic's end, provenance is required, nothing invented,
// isKnown drops anyone already a contact or already suggested, and what
// survives lands in the same review queue a human approves from. The only
// difference is the brief.
//
// It RETURNS the survivors as well as queueing them, because the caller is a
// person who just pressed a button and is owed the answer on screen — unlike
// the cron, which has nobody watching.
async function scoutForStory(clientId, { story, maxResults = 20, log = () => {} } = {}) {
  const text = String(story || '').trim();
  if (text.length < 20) {
    throw Object.assign(new Error('Give the story first — a sentence is enough.'), { status: 400 });
  }
  // A paid web search, and the global cap in callClaude never sees this path
  // because it calls the SDK directly. Same gate the cron uses.
  if (await budget.taskCapReached('media_research')) {
    return { found: 0, added: 0, candidates: [], budget_stopped: true };
  }

  const ctx = await buildContext(clientId, { story: text });
  if (!ctx) throw Object.assign(new Error('Client not found'), { status: 404 });

  const candidates = await findCandidates(ctx, { maxResults, log });
  const fresh = [];
  for (const c of candidates) {
    if (await isKnown(clientId, c)) continue;
    const guessed = c.email ? null : await guessEmail(c.name, c.outlet);
    const { rows } = await pool.query(
      `INSERT INTO pr_journalist_suggestions
         (client_id, name, outlet, beat, email, guessed_email, why, source_url, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'new') RETURNING id`,
      [clientId, c.name, c.outlet, c.beat, c.email, guessed, c.why, c.source_url]
    );
    fresh.push({ ...c, id: rows[0].id, guessed_email: guessed });
  }
  log(`journalistScout: story search for ${clientId} — ${candidates.length} found, ${fresh.length} new`);
  return { found: candidates.length, added: fresh.length, candidates: fresh, budget_stopped: false };
}

// Cron entry — scout every press-active client (has at least one press release).
// Low-frequency (weekly) because it's the paid web-search step.
async function scoutAllActive({ log = () => {} } = {}) {
  const { rows } = await pool.query(
    `SELECT DISTINCT client_id FROM outreach_press_releases WHERE client_id IS NOT NULL`
  );
  let total = 0, scouted = 0, budgetStopped = false;
  for (const r of rows) {
    // Budget gate per client, for the reason given in pressMediaResearch:
    // this path calls the Anthropic SDK directly for web_search, so the
    // global cap in callClaude never sees it. Stopping between clients
    // means the clients already scouted keep their suggestions.
    if (await budget.taskCapReached('media_research')) { budgetStopped = true; break; }
    try { const out = await scoutClient(r.client_id, { log }); total += out.added; scouted++; }
    catch (e) { log(`scoutClient ${r.client_id} failed: ${e.message}`); }
  }
  if (budgetStopped) log('journalistScout: stopped early, monthly budget for media research reached');
  return { clients: scouted, scanned: rows.length, added: total, budget_stopped: budgetStopped };
}

module.exports = { buildContext, buildPrompt, findCandidates, scoutClient, scoutForStory, scoutAllActive, extractArray, guessEmail, isKnown };
