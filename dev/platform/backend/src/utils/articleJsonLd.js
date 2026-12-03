// Read a published article's own structured description out of its page.
//
// Publishers emit a <script type="application/ld+json"> NewsArticle block so
// Google News, social cards and aggregators get the headline, date, byline and
// hero image without guessing. It is served to everyone, paywalled or not,
// because its whole purpose is to be read by machines that are not logged in.
// That makes it the right source for a coverage log: authoritative, stable
// across redesigns, and the same fields a client report needs.
//
// WHAT THIS DELIBERATELY DOES NOT RETURN: the article body. Some publishers
// put `articleBody` in this block, or the full text in a Next.js payload,
// while showing a wall on screen. Lifting it is a paywall bypass wearing a
// JSON hat, and a coverage log gains nothing from it: the log records that a
// piece ran, who wrote it and what it said in the publisher's own standfirst.
// Reading the piece is what the link is for. `pickArticle()` therefore drops
// articleBody whether or not the publisher served it, free titles included,
// so no caller can reintroduce the question by accident.

/** Tolerant JSON.parse: returns null instead of throwing. */
function parseJson(raw) {
  try {
    return JSON.parse(raw);
  } catch (e) {
    return null;
  }
}

/**
 * Every <script type="application/ld+json"> payload on the page, parsed.
 *
 * A page normally carries several: Organization, WebSite, BreadcrumbList and
 * the article itself. Reading only the first is how an extractor ends up with
 * the publisher's company name as the headline.
 *
 * @param {string} html
 * @return {Array<object>} parsed payloads, bad ones skipped
 */
function extractJsonLdBlocks(html) {
  const out = [];
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(String(html || ''))) !== null) {
    // CDATA wrappers and stray HTML comments appear in the wild, mostly from
    // older CMS templates that treat JSON-LD like inline script.
    // CDATA and comment wrappers both appear with a leading `//`, because the
    // templates that emit them were written for inline <script> where the
    // marker has to be commented out to stay valid JavaScript.
    const body = m[1]
      .replace(/^\s*(?:\/\/|\/\*)?\s*<!\[CDATA\[/, '')
      .replace(/\]\]>\s*(?:\*\/|\/\/)?\s*$/, '')
      .replace(/^\s*(?:\/\/)?\s*<!--/, '')
      .replace(/-->\s*$/, '')
      .trim();
    if (!body) continue;
    const parsed = parseJson(body);
    if (parsed) out.push(parsed);
  }
  return out;
}

/**
 * Flatten blocks into a list of candidate nodes.
 *
 * Schema.org allows a block to be an object, an array of objects, or an object
 * whose `@graph` holds the real nodes. Yoast, which a large share of the design
 * press runs, always uses `@graph`.
 *
 * @param {Array<object>} blocks
 * @return {Array<object>}
 */
function flattenNodes(blocks) {
  const out = [];
  const push = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(push); return; }
    out.push(node);
    if (Array.isArray(node['@graph'])) node['@graph'].forEach(push);
  };
  (blocks || []).forEach(push);
  return out;
}

// Ordered by how specific the type is, so a page carrying both NewsArticle and
// a generic WebPage yields the article.
const ARTICLE_TYPES = [
  'NewsArticle',
  'ReportageNewsArticle',
  'AnalysisNewsArticle',
  'BackgroundNewsArticle',
  'OpinionNewsArticle',
  'ReviewNewsArticle',
  'Article',
  'BlogPosting',
  'Report',
];

/** `@type` as a lowercase array: it is a string on most pages, a list on some. */
function typesOf(node) {
  const t = node && node['@type'];
  if (!t) return [];
  return (Array.isArray(t) ? t : [t]).map((x) => String(x || '').toLowerCase());
}

/**
 * The best article node on the page, or null.
 *
 * @param {Array<object>} nodes
 * @return {object|null}
 */
function pickArticleNode(nodes) {
  for (const wanted of ARTICLE_TYPES) {
    const lower = wanted.toLowerCase();
    const hit = (nodes || []).find((n) => typesOf(n).includes(lower));
    if (hit) return hit;
  }
  return null;
}

/** First non-empty trimmed string from a list of candidates. */
function firstString(...vals) {
  for (const v of vals) {
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return '';
}

/**
 * A person's name from the several shapes `author` takes.
 *
 * Seen in the wild: a bare string, {name}, [{name}], and an array mixing a
 * Person with the publishing Organization. Co-bylines join with "and" because
 * that is how a coverage report reads them out.
 */
function personName(value) {
  if (!value) return '';
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) {
    const names = value.map(personName).filter(Boolean);
    if (!names.length) return '';
    if (names.length === 1) return names[0];
    return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  }
  if (typeof value === 'object') return firstString(value.name, value['@name']);
  return '';
}

/** An image URL from a string, an ImageObject, or a list of either. */
function imageUrl(value) {
  if (!value) return '';
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) {
    for (const v of value) {
      const u = imageUrl(v);
      if (u) return u;
    }
    return '';
  }
  if (typeof value === 'object') return firstString(value.url, value.contentUrl, value['@id']);
  return '';
}

/**
 * Whether the publisher says the piece is readable without paying.
 *
 * Google asks for `isAccessibleForFree: false` on paywalled articles so it can
 * index them under a different rule, which makes this the publisher's own
 * declaration rather than our guess. It arrives as a boolean on some sites and
 * as the string "False" on others.
 *
 * @return {'free'|'paywalled'|'unknown'}
 */
function accessFrom(node) {
  if (!node) return 'unknown';
  const raw = node.isAccessibleForFree;
  if (raw === undefined || raw === null || raw === '') return 'unknown';
  if (typeof raw === 'boolean') return raw ? 'free' : 'paywalled';
  const s = String(raw).trim().toLowerCase();
  if (s === 'false' || s === 'no' || s === '0') return 'paywalled';
  if (s === 'true' || s === 'yes' || s === '1') return 'free';
  return 'unknown';
}

/** YYYY-MM-DD from an ISO timestamp, or '' if it is not a date we can trust. */
function isoDate(value) {
  const s = firstString(value);
  if (!s) return '';
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return m[0];
  const t = Date.parse(s);
  if (!Number.isFinite(t)) return '';
  return new Date(t).toISOString().slice(0, 10);
}

/**
 * The whole job: HTML in, the publisher's own description of the piece out.
 *
 * @param {string} html
 * @return {object|null} null when the page carries no article node.
 *   { publication, journalist, title, standfirst, date, heroImage, section,
 *     access, canonicalUrl, types }
 */
function pickArticle(html) {
  return pickArticleFromNodes(flattenNodes(extractJsonLdBlocks(html)));
}

/**
 * The same job from already-parsed blocks.
 *
 * The browser extension reads the ld+json blocks off a page it is already
 * logged into and posts them, rather than posting the page, so the article
 * text never leaves the tab. It arrives here as parsed objects, which is the
 * only difference: one set of precedence rules serves both routes, so a fix to
 * the byline shapes cannot land on one and miss the other.
 *
 * @param {Array<object>} blocks
 * @return {object|null}
 */
function pickArticleFromBlocks(blocks) {
  return pickArticleFromNodes(flattenNodes(blocks));
}

function pickArticleFromNodes(nodes) {
  if (!nodes || !nodes.length) return null;
  const node = pickArticleNode(nodes);
  if (!node) return null;

  // The publisher is usually on the article node, but Yoast often leaves it on
  // a sibling Organization and points at it by @id.
  const org = nodes.find((n) => typesOf(n).includes('organization'));
  const publisher = firstString(
    node.publisher && node.publisher.name,
    node.sourceOrganization && node.sourceOrganization.name,
    org && org.name
  );

  return {
    publication: publisher,
    journalist: personName(node.author) || personName(node.creator),
    title: firstString(node.headline, node.name, node.alternativeHeadline),
    // The publisher's own public summary. This is what a social card shows and
    // what a coverage report quotes, and it is written to be reproduced.
    standfirst: firstString(node.description, node.abstract),
    date: isoDate(node.datePublished) || isoDate(node.dateCreated) || isoDate(node.dateModified),
    heroImage: imageUrl(node.image) || imageUrl(node.thumbnailUrl),
    section: firstString(node.articleSection, Array.isArray(node.keywords) ? node.keywords[0] : node.keywords),
    access: accessFrom(node),
    canonicalUrl: firstString(node.mainEntityOfPage && node.mainEntityOfPage['@id'], node.url, node['@id']),
    types: typesOf(node),
  };
}

module.exports = {
  extractJsonLdBlocks,
  pickArticleFromBlocks,
  flattenNodes,
  pickArticleNode,
  pickArticle,
  personName,
  imageUrl,
  accessFrom,
  isoDate,
  ARTICLE_TYPES,
};
