// What October actually knows, injected into every generated page.
//
// The information-gain layer. A thousand pages answering the questions every
// agency answers, in the way every agency answers them, is a thousand pages
// nobody cites. The same thousand with real fee bands, real timelines and a
// defensible opinion in them is a different asset.
//
// Thirty facts written once, not a thousand answers written separately. Same
// shape as the illustration style brief: stored, rendered into every brief,
// never re-derived per page, so two articles a week apart agree with each
// other about what a thing costs.

const pool = require('../db');

const KINDS = ['fee', 'timeline', 'outcome', 'opinion', 'objection', 'caveat', 'fact'];

const LABEL = {
  fee: 'What it costs',
  timeline: 'How long it takes',
  outcome: 'What it produced',
  opinion: 'Our view',
  objection: 'What clients push back on',
  caveat: 'Where this does not apply',
  fact: 'Fact',
};

/**
 * The facts that apply to one page.
 *
 * Sector-specific facts and universal ones together. A page about architects
 * gets the architect fee band and the universal timelines, not the furniture
 * brand's numbers — mixing them is how a page ends up quoting a figure from a
 * market it is not about.
 */
async function forSector(clientId, sector = null) {
  const { rows } = await pool.query(
    `SELECT kind, fact, year, sector
       FROM content_knowledge
      WHERE client_id = $1 AND active = true
        AND (sector IS NULL OR sector = $2)
      ORDER BY sector NULLS LAST, kind, created_at`,
    [clientId, sector]
  );
  return rows;
}

/**
 * Render them for a prompt.
 *
 * Grouped by kind so the model can tell a price from an opinion, and each
 * figure carries its year so the page can say "as of 2026" rather than
 * stating a stale number as though it were permanent.
 */
function renderForPrompt(rows) {
  if (!rows?.length) return '';
  const byKind = new Map();
  for (const r of rows) {
    if (!byKind.has(r.kind)) byKind.set(r.kind, []);
    byKind.get(r.kind).push(r);
  }
  const blocks = [];
  for (const [kind, items] of byKind) {
    blocks.push(`${LABEL[kind] || kind}:\n` + items
      .map(i => `- ${i.fact}${i.year ? ` (as at ${i.year})` : ''}`)
      .join('\n'));
  }
  return `WHAT WE ACTUALLY KNOW. These are ours, from running the accounts, and they are
the reason this page is worth reading instead of the ten others answering the
same question.

${blocks.join('\n\n')}

Rules for using them:
- Use the ones that bear on this question. Ignore the rest; a page that recites
  all of them reads like a brochure.
- Quote figures exactly as written, with the year. Never round one, never
  average two, never produce a figure that is not in this list.
- Where you want a number you have not been given, say what you have seen in
  words instead of inventing a figure.
- State the opinions plainly. Hedging them back into "it depends" is the thing
  this list exists to stop.`;
}

/** Everything for a client, for the editor. */
async function list(clientId) {
  const { rows } = await pool.query(
    `SELECT * FROM content_knowledge WHERE client_id = $1 ORDER BY sector NULLS FIRST, kind, created_at`,
    [clientId]
  );
  return rows;
}

async function upsert(clientId, { id = null, sector = null, kind = 'fact', fact, year = null, active = true }) {
  const clean = String(fact || '').trim();
  if (!clean) { const e = new Error('A fact is required.'); e.status = 400; throw e; }
  const k = KINDS.includes(kind) ? kind : 'fact';
  if (id) {
    const { rows } = await pool.query(
      `UPDATE content_knowledge
          SET sector = $2, kind = $3, fact = $4, year = $5, active = $6, updated_at = NOW()
        WHERE id = $1 AND client_id = $7 RETURNING *`,
      [id, sector || null, k, clean, year || null, !!active, clientId]
    );
    return rows[0] || null;
  }
  const { rows } = await pool.query(
    `INSERT INTO content_knowledge (client_id, sector, kind, fact, year, active)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [clientId, sector || null, k, clean, year || null, !!active]
  );
  return rows[0];
}

async function remove(clientId, id) {
  await pool.query('DELETE FROM content_knowledge WHERE id = $1 AND client_id = $2', [id, clientId]);
}

/**
 * Facts carrying a year older than this one.
 *
 * Surfaced rather than expired automatically: a fee band from last year is
 * often still right, and silently dropping it would strip the figures out of
 * every page without anyone noticing. Someone has to look.
 */
async function stale(clientId, now = new Date()) {
  const { rows } = await pool.query(
    `SELECT * FROM content_knowledge
      WHERE client_id = $1 AND active = true AND year IS NOT NULL AND year < $2
      ORDER BY year`,
    [clientId, now.getFullYear()]
  );
  return rows;
}

module.exports = { forSector, renderForPrompt, list, upsert, remove, stale, KINDS, LABEL };
