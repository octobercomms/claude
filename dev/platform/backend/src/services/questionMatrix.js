// Questions people actually ask, multiplied by the sectors a client serves.
//
// The entity set that makes this programmatic rather than a doorway farm.
// Every row is real on both axes: Google recorded the question, and the sector
// is a market the client works in. "Architecture PR in Manchester" is neither —
// it is a search string somebody hopes people type.
//
// The test each row has to pass is not only "does this page answer the search".
// A page can pass that and still be one of six near-identical pages. The second
// half is "would someone who read two of these feel they learned different
// things", and that is what `sector_sensitive` decides: a question whose answer
// does not change by sector is written once, not six times.
//
// Written revenue-weighted. Cost and symptom questions first, because somebody
// searching "why has my practice stopped getting enquiries" is a lead rather
// than a reader, and the broad informational set is mostly students, other
// agencies and the curious. If the first hundred produce nothing, the lesson
// cost a hundred pages instead of a thousand.

const pool = require('../db');
const claude = require('./claude');
const dataForSEO = require('../connectors/dataforseo');

// Lower sorts first. This is the whole ordering policy, in one place.
const PRIORITY = {
  cost: 1,
  symptom: 2,
  comparison: 3,
  channel: 4,
  landscape: 5,
  general: 6,
};

// Which page type each question kind becomes. The shapes already exist in
// pageTypes.js; this is the mapping, not a second taxonomy.
const PAGE_TYPE = {
  cost: 'cost',
  symptom: 'guide',
  comparison: 'comparison',
  channel: 'guide',
  landscape: 'guide',
  general: 'guide',
};

/**
 * Pull the questions.
 *
 * One SERP gives a handful of PAA entries, so a real set comes from seeding
 * several related queries and taking the union. The seeds are the client's own
 * language — "marketing for architects", "pr for architects" — not invented
 * keyword variants, because a seed nobody searches returns no PAA block at all.
 *
 * Failures are per-seed. One seed that errors must not lose the questions the
 * others found, because a harvest is paid for per SERP call.
 */
async function harvest(seeds, { locationCode = 2826 } = {}) {
  const found = new Set();
  const failed = [];
  for (const seed of seeds) {
    try {
      for (const q of await dataForSEO.fetchPeopleAlsoAsk(seed, { locationCode })) {
        found.add(q.replace(/\s+/g, ' ').trim());
      }
    } catch (err) {
      failed.push({ seed, message: err.message });
    }
  }
  return { questions: [...found], failed, seeds: seeds.length };
}

/**
 * Does this question's answer genuinely change by sector?
 *
 * The judgement that keeps the set honest, so it is made once per question and
 * stored, not re-decided per expansion. "Where do architects advertise" and
 * "where do furniture brands advertise" are different answers. "What are the
 * five main marketing strategies" is the same answer whoever asks, and writing
 * it six times is the thin set this whole design exists to avoid.
 */
async function classify(clientId, questions, sectors) {
  if (!questions.length) return [];
  const out = await claude.callClaude({
    feature: 'content_draft',
    clientId,
    max_tokens: 2000,
    system: 'You classify search questions for a content plan. British English. Return JSON only.',
    user: `A marketing agency serves these sectors: ${sectors.join(', ')}.

For each question below decide:
- "kind": cost | symptom | comparison | channel | landscape | general
- "sector_sensitive": true only if the real answer genuinely differs by sector.

Be strict about sector_sensitive. "Where do they advertise" differs by sector:
architects reach clients through trade press and planning networks, furniture
brands through retailers and trade shows. "What are the five main marketing
strategies" does not differ at all, and writing it once per sector produces six
near-identical pages, which is the thing we are avoiding.

QUESTIONS:
${questions.map((q, i) => `${i + 1}. ${q}`).join('\n')}

Return JSON: {"questions":[{"question":"...","kind":"...","sector_sensitive":true|false}]}`,
  });
  const m = String(out).match(/\{[\s\S]*\}/);
  let parsed = {};
  try { parsed = m ? JSON.parse(m[0]) : {}; } catch { parsed = {}; }
  const byText = new Map((parsed.questions || []).map(q => [String(q.question || '').trim().toLowerCase(), q]));
  // Fall back per question rather than failing the batch: an unclassified
  // question becomes a universal general page, which is the safe shape.
  return questions.map(q => {
    const hit = byText.get(q.trim().toLowerCase()) || {};
    return {
      question: q,
      kind: PRIORITY[hit.kind] ? hit.kind : 'general',
      sector_sensitive: hit.sector_sensitive === true,
    };
  });
}

/**
 * Expand classified questions into rows.
 *
 * A sector-sensitive question becomes one row per sector. One that is not
 * becomes a single row with no sector. That asymmetry is the whole point: it
 * is what stops 100 questions becoming 600 pages when only 60 of them deserve
 * to be multiplied.
 */
function expand(classified, sectors) {
  const rows = [];
  for (const q of classified) {
    if (q.sector_sensitive) {
      for (const sector of sectors) {
        rows.push({
          question: q.question,
          sector,
          kind: q.kind,
          page_type: PAGE_TYPE[q.kind] || 'guide',
          priority: PRIORITY[q.kind] || 6,
        });
      }
    } else {
      rows.push({
        question: q.question,
        sector: null,
        kind: q.kind,
        page_type: PAGE_TYPE[q.kind] || 'guide',
        priority: PRIORITY[q.kind] || 6,
      });
    }
  }
  // Revenue-weighted, then stable by question so two runs agree.
  rows.sort((a, b) => a.priority - b.priority
    || String(a.question).localeCompare(String(b.question))
    || String(a.sector || '').localeCompare(String(b.sector || '')));
  return rows;
}

/** The title a row becomes, before the writer sees it. */
function titleFor(row) {
  const q = String(row.question || '').trim().replace(/\s+/g, ' ');
  if (!row.sector) return q;
  // Only when the question does not already name a sector, or the title reads
  // "Where do architects advertise? (architects)".
  const low = q.toLowerCase();
  const s = String(row.sector).toLowerCase();
  const stem = s.replace(/s$/, '');
  if (low.includes(stem)) return q;
  return `${q.replace(/\?$/, '')} (${row.sector})`;
}

/**
 * Write the rows into the topic queue the autopilot already drains.
 *
 * Deliberately the same table rather than a parallel one. The autopilot, the
 * run log and the Organic screens all read content_topic_clusters, and a second
 * queue would mean two things to keep in sync and a screen that shows half the
 * work.
 */
async function enqueue(clientId, rows, { mapName = 'Question matrix' } = {}) {
  if (!rows.length) return { map_id: null, added: 0, skipped: 0 };

  const { rows: mapRows } = await pool.query(
    `INSERT INTO content_topic_maps (client_id, name, seed) VALUES ($1, $2, $3) RETURNING *`,
    [clientId, mapName.slice(0, 160), 'people also ask']
  );
  const map = mapRows[0];

  // What is already queued or written, so re-running the harvest adds the new
  // questions rather than duplicating the set. Without this, a second run in a
  // month writes every page again.
  const { rows: existing } = await pool.query(
    `SELECT lower(label) AS label FROM content_topic_clusters WHERE client_id = $1`, [clientId]
  );
  const seen = new Set(existing.map(r => r.label));

  let added = 0;
  let skipped = 0;
  let position = 0;
  for (const row of rows) {
    const label = titleFor(row);
    if (seen.has(label.toLowerCase())) { skipped += 1; continue; }
    seen.add(label.toLowerCase());
    await pool.query(
      `INSERT INTO content_topic_clusters
         (map_id, client_id, label, core_question, primary_keyword, secondary, intent,
          rationale, position, page_type, sector)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [map.id, clientId, label, row.question, row.question, JSON.stringify([]),
       row.kind === 'cost' || row.kind === 'comparison' ? 'commercial' : 'informational',
       `${row.kind}${row.sector ? ` · ${row.sector}` : ' · all sectors'}`,
       position++, row.page_type, row.sector]
    );
    added += 1;
  }
  return { map_id: map.id, added, skipped };
}

module.exports = {
  harvest, classify, expand, enqueue, titleFor,
  PRIORITY, PAGE_TYPE,
};
