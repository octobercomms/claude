// Internal links between generated pages.
//
// Orphan pages do not rank. A thousand pages that link to nothing and are
// linked from nothing are a thousand pages Google crawls once and forgets, and
// this is the part most programmatic builds leave out — Byword's own feature
// page never mentions it.
//
// The link graph is not a finishing touch applied afterwards. It is built from
// the queue itself, because the queue already knows the two things that define
// a neighbour: a page's sector and its question type. A cost page for
// architects belongs beside the other architect pages and beside the other cost
// pages, and it belongs under both hubs.
//
// Three links out, no more. A block of twenty is a link farm in the footer of
// every page, and the dilution makes each one worth less than the three would
// have been.

const pool = require('../db');

const MAX_LINKS = 3;

/**
 * Siblings for one queued row.
 *
 * Chosen rather than random: the nearest neighbours are the ones a reader
 * would actually want next, and the ones that make the cluster read as a
 * subject rather than a pile.
 *
 * Order of preference:
 *   1. same sector, same question type   — the closest relative
 *   2. same sector, any type             — the hub a reader is browsing
 *   3. same type, any sector             — useful where sector is irrelevant
 *
 * Only pages that have been written. Linking to a queued row produces a link
 * to a page that does not exist yet, which is a 404 on the client's site and
 * the kind of thing nobody notices for months.
 */
async function siblingsFor(clientId, topic, { limit = MAX_LINKS } = {}) {
  const { rows } = await pool.query(
    `SELECT c.label, c.sector, c.page_type, d.slug, d.title
       FROM content_topic_clusters c
       JOIN content_drafts d ON d.id = c.content_draft_id
      WHERE c.client_id = $1
        AND c.id <> $2
        AND c.content_draft_id IS NOT NULL
        AND d.slug IS NOT NULL
      ORDER BY
        (c.sector IS NOT DISTINCT FROM $3 AND c.page_type = $4) DESC,
        (c.sector IS NOT DISTINCT FROM $3) DESC,
        (c.page_type = $4) DESC,
        c.position
      LIMIT $5`,
    [clientId, topic.id, topic.sector || null, topic.page_type || 'guide', limit]
  );
  return rows;
}

/**
 * The links, as markdown, for the writer's brief.
 *
 * Given to the generator rather than appended to the finished page, so the
 * links sit inside sentences that mean something instead of in a "related
 * posts" block nobody reads and Google discounts.
 */
function renderForPrompt(siblings, hubPath = '/answers') {
  if (!siblings?.length) return '';
  const lines = siblings.map(s => `- [${s.title || s.label}](${hubPath}/${s.slug})`);
  return `LINK TO THESE, in the body, inside sentences that earn them:
${lines.join('\n')}

And link once to the hub for this subject: [see all](${hubPath}).

Do not add a "related articles" list. A link in a sentence a reader is already
following is worth more than a block at the bottom, and ${MAX_LINKS} is the
limit — twenty would be a link farm in the footer of every page.`;
}

/**
 * Pages with nothing pointing at them.
 *
 * The number that says whether the graph is actually working. A set where this
 * climbs is a set being crawled and forgotten, and nothing else on the screen
 * would show it.
 */
async function orphans(clientId) {
  const { rows } = await pool.query(
    `SELECT d.id, d.title, d.slug, c.sector, c.page_type
       FROM content_drafts d
       JOIN content_topic_clusters c ON c.content_draft_id = d.id
      WHERE d.client_id = $1
        AND d.slug IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM content_drafts o
           WHERE o.client_id = $1
             AND o.id <> d.id
             AND o.body_markdown LIKE '%/' || d.slug || ')%'
        )
      ORDER BY d.created_at DESC
      LIMIT 200`,
    [clientId]
  );
  return rows;
}

module.exports = { siblingsFor, renderForPrompt, orphans, MAX_LINKS };
