// PR — "log coverage from a link". Fetch a coverage URL and work out which
// publication ran it, who wrote it, under what headline and on what date, so
// the AM logs a piece of coverage without retyping it. Then look for the
// client's still-open editorial-log entries on the same outlet so they merge
// instead of duplicating. Extraction only — the route does the create/merge,
// reusing the existing resolveOutlet/resolveContact path.
//
// Four sources, cheapest and most authoritative first:
//
//   1. JSON-LD. The publisher's own NewsArticle block, written for Google News
//      and social cards and therefore served to everyone. Typed fields, no
//      guessing, no model call.
//   2. wp-json. A large share of the design press runs WordPress, which exposes
//      /wp-json/wp/v2/posts for every post. Used when the page carries no
//      usable JSON-LD.
//   3. og: and <meta> regexes. The original path, kept as a floor.
//   4. A model, for whatever is still blank.
//
// Before this, (4) ran on every extraction and (1) was three loose regexes
// against the raw HTML, one of which matched the publisher's Organization node
// before it reached the article and returned the company name as the headline.
//
// WHAT NONE OF THESE RETURN: the article body. JSON-LD articleBody and
// wp-json content.rendered both carry the full text on many sites, including
// ones showing a wall on screen. A coverage log records that a piece ran, who
// wrote it, and what the publisher's own standfirst says it said; reading the
// piece is what the link is for. One rule for free and paywalled alike, so
// nothing reintroduces the question later by relaxing a flag.

const db = require('../db');
const { callClaude } = require('./claude');
const { fetchRenderedHtml } = require('../utils/fetchHtml');
const { assertPublicHttpUrl } = require('../utils/urlSafety');
const { pickArticle, pickArticleFromBlocks } = require('../utils/articleJsonLd');

// Statuses that count as "still open" (not yet published / closed) — these are
// the entries we offer to merge a fresh piece of coverage into.
const OPEN_STATUSES = ['pitched', 'pending', 'no_response', 'confirmed', 'interview_prep', 'new'];

function decodeEntities(s) {
  return String(s || '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&(?:hellip);/g, '…')
    .replace(/&(?:mdash);/g, '—').replace(/&(?:ndash);/g, '–')
    // Curly quotes stay curly. A headline in a client report should read as
    // the publication set it, and the numeric forms (&#8216;) already decode
    // to the real character, so flattening the named ones produced two
    // different headlines depending on which entity the CMS happened to emit.
    .replace(/&lsquo;/g, '‘').replace(/&rsquo;/g, '’')
    .replace(/&ldquo;/g, '“').replace(/&rdquo;/g, '”')
    .replace(/&amp;/g, '&');
}

function htmlToText(html) {
  return decodeEntities(
    String(html || '')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  ).replace(/\s+/g, ' ').trim();
}

// Every <meta> on the page as a flat map of name/property to content, plus
// the <title> under a key no meta tag can use. Attribute order varies between
// CMSes (content first is common on Drupal and on hand-written templates), so
// the name and the content are read independently rather than in one pattern.
function metaMap(html) {
  const out = {};
  const src = String(html || '');
  const tags = src.match(/<meta\s[^>]*>/gi) || [];
  for (const tag of tags) {
    const key = (tag.match(/(?:name|property|itemprop)\s*=\s*["']([^"']+)["']/i) || [])[1];
    const val = (tag.match(/content\s*=\s*["']([^"']*)["']/i) || [])[1];
    if (!key || val === undefined) continue;
    const k = key.trim().toLowerCase();
    // First one wins: a page repeating og:title means the second is usually a
    // section or template default.
    if (out[k] === undefined) out[k] = decodeEntities(val.trim());
  }
  const t = src.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (t && t[1].trim()) out[TITLE_TAG] = decodeEntities(t[1].trim());
  return out;
}

// A key no <meta> can claim, so the document title can share the map.
const TITLE_TAG = '<title>';

// Which keys answer which field, best first. The one place this precedence
// lives: the server reading a page it fetched and the extension reading the
// page in front of the user both come through fieldsFromMetaMap().
const META_KEYS = {
  publication: ['og:site_name', 'application-name'],
  journalist: ['author', 'article:author'],
  title: ['og:title', TITLE_TAG],
  standfirst: ['og:description', 'description'],
  heroImage: ['og:image:secure_url', 'og:image', 'twitter:image'],
  date: ['article:published_time', 'article:modified_time', 'date', 'pubdate', 'publish-date'],
};

/**
 * The floor, from a meta map. Every field here is also in JSON-LD on a page
 * that has it, so this only carries pages that ship none.
 *
 * An empty content attribute reads as absent, because templates that always
 * print og:description print it empty on pages with no excerpt, and a later
 * key or source should still get its turn.
 */
function fieldsFromMetaMap(map) {
  const m = map || {};
  const pickKey = (keys) => {
    for (const k of keys) {
      const v = m[k];
      if (typeof v === 'string' && v.trim()) return v.trim();
    }
    return '';
  };
  const date = pickKey(META_KEYS.date);
  return {
    publication: pickKey(META_KEYS.publication),
    journalist: pickKey(META_KEYS.journalist),
    title: pickKey(META_KEYS.title),
    standfirst: pickKey(META_KEYS.standfirst),
    heroImage: pickKey(META_KEYS.heroImage),
    date: date ? date.slice(0, 10) : '',
  };
}

function parseMeta(html) {
  return fieldsFromMetaMap(metaMap(html));
}

/**
 * The last path segment of a URL, which is a WordPress post's slug.
 *
 * Handles both permalink shapes the design press uses: /2026/11/18/the-slug/
 * and the bare /the-slug/. A trailing slash, a .html suffix and a query string
 * are all stripped.
 */
function slugFromUrl(url) {
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean);
    if (!parts.length) return '';
    const last = parts[parts.length - 1].replace(/\.(html?|php)$/i, '');
    // A numeric last segment is a paginated page (/story/2), not a slug.
    if (/^\d+$/.test(last) && parts.length > 1) return parts[parts.length - 2];
    return last;
  } catch (e) {
    return '';
  }
}

/**
 * Ask a WordPress site for the post directly.
 *
 * Returns the same shape as the JSON-LD path, or null when the site is not
 * WordPress, has the REST API disabled, or does not know the slug. Never
 * throws: this is one of several sources and a dead one costs the others
 * nothing.
 */
async function fromWpJson(url) {
  const slug = slugFromUrl(url);
  if (!slug) return null;
  let endpoint;
  try {
    const u = new URL(url);
    endpoint = `${u.origin}/wp-json/wp/v2/posts?slug=${encodeURIComponent(slug)}&_embed=1`;
  } catch (e) { return null; }

  try {
    await assertPublicHttpUrl(endpoint); // SSRF guard, same as the page fetch
    const r = await fetchRenderedHtml(endpoint, {
      timeout: 8000,
      headers: { Accept: 'application/json' },
    });
    if (!r.html || r.status >= 400) return null;
    const parsed = JSON.parse(r.html);
    const post = Array.isArray(parsed) ? parsed[0] : parsed;
    if (!post || typeof post !== 'object' || !post.id) return null;

    const embedded = post._embedded || {};
    const author = (embedded.author || [])[0] || {};
    const media = (embedded['wp:featuredmedia'] || [])[0] || {};
    const terms = (embedded['wp:term'] || [])[0] || [];

    return {
      publication: '', // wp-json does not name the site; og:site_name does
      journalist: decodeEntities(author.name || ''),
      title: decodeEntities((post.title || {}).rendered || ''),
      // The excerpt is the publisher's own summary, the same text their theme
      // prints on the index page. content.rendered is deliberately not read.
      standfirst: htmlToText((post.excerpt || {}).rendered || '').slice(0, 600),
      date: String(post.date_gmt || post.date || '').slice(0, 10),
      heroImage: media.source_url || '',
      section: decodeEntities((terms[0] || {}).name || ''),
      access: 'free', // the REST API served it to an anonymous caller
      canonicalUrl: post.link || '',
      via: 'wp-json',
    };
  } catch (e) {
    return null;
  }
}

const EXTRACT_SYSTEM = `You extract structured facts about an online press article from its text. Respond with ONLY a JSON object: {"publication": "the outlet/site name", "journalist": "the author's full name, or empty", "title": "the article headline", "date": "publish date YYYY-MM-DD or empty"}. Use empty strings for anything you can't determine. Do not guess a journalist if none is credited.`;

/** The four identifying fields. Anything blank is worth asking a model for. */
function needsModel(fields) {
  return !fields.publication || !fields.journalist || !fields.title || !fields.date;
}

async function extractFromUrl(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!/^https?:\/\//i.test(url)) { const e = new Error('Enter a full http(s) URL.'); e.status = 400; throw e; }
  // SSRF guard. Its refusals ("private IP", "internal host") are hard and must
  // stay hard: those are a reason not to fetch, not a reason to try harder.
  // A failed DNS lookup is different. It means we could not reach the name at
  // all, which from the AM's side is the same as being blocked, and the raw
  // message ("DNS lookup failed for www.example.com") told him nothing he
  // could act on.
  try {
    await assertPublicHttpUrl(url);
  } catch (e) {
    if (!/^DNS lookup failed/i.test(e.message || '')) { e.status = e.status || 400; throw e; }
    const err = new Error(
      'Could not reach that publication from here. ' +
      'It may be blocking us rather than paywalling it. The browser extension captures from your own session, or you can fill the fields in by hand.'
    );
    err.status = 422;
    throw err;
  }

  // A fetch that cannot complete at all (DNS, TLS, a connection cut) throws
  // rather than returning a status, and the raw message surfaced to the AM as
  // "DNS lookup failed for www.example.com", which says nothing about what to
  // do next. Both outcomes are the same thing from where he is standing: we
  // could not read the page, and the extension can.
  let r;
  try {
    r = await fetchRenderedHtml(url, { timeout: 15000 });
  } catch (e) {
    r = { html: '', status: 0, error: e.message };
  }
  if (!r.html || r.status >= 400) {
    const e = new Error(
      `Couldn't read that page${r.status ? ` (status ${r.status})` : ''}. ` +
      'The publication may be blocking us rather than paywalling it. The browser extension captures from your own session, or you can fill the fields in by hand.'
    );
    e.status = 422;
    throw e;
  }

  const ld = pickArticle(r.html) || {};
  const meta = parseMeta(r.html);

  // Only ask WordPress when the publisher's own block came up short. On a site
  // that ships good JSON-LD this request never happens.
  let wp = null;
  if (!ld.title || !ld.date) wp = await fromWpJson(url);

  const pick = (...vals) => {
    for (const v of vals) if (v && String(v).trim()) return String(v).trim();
    return '';
  };

  let fields = {
    publication: pick(ld.publication, meta.publication, (wp || {}).publication),
    journalist: pick(ld.journalist, (wp || {}).journalist, meta.journalist),
    title: pick(ld.title, (wp || {}).title, meta.title),
    date: pick(ld.date, (wp || {}).date, meta.date).slice(0, 10),
    standfirst: pick(ld.standfirst, (wp || {}).standfirst, meta.standfirst),
    heroImage: pick(ld.heroImage, (wp || {}).heroImage, meta.heroImage),
    section: pick(ld.section, (wp || {}).section),
    access: pick(ld.access, (wp || {}).access) || 'unknown',
  };

  // The model is the last resort, not the first. A page with a NewsArticle
  // block answers every field above, so most extractions now cost nothing.
  let usedModel = false;
  if (needsModel(fields)) {
    const text = htmlToText(r.html).slice(0, 6000);
    try {
      const raw = await callClaude({
        system: EXTRACT_SYSTEM,
        user: `URL: ${url}\nKnown so far: ${JSON.stringify({
          publication: fields.publication, journalist: fields.journalist,
          title: fields.title, date: fields.date,
        })}\n\nArticle text:\n"""\n${text}\n"""`,
        max_tokens: 400,
        feature: 'pr_coverage_extract',
      });
      const match = String(raw || '').match(/\{[\s\S]*\}/);
      if (match) {
        const ai = JSON.parse(match[0]);
        usedModel = true;
        // Structured data wins where present; the model only fills blanks.
        fields = {
          ...fields,
          publication: pick(fields.publication, ai.publication),
          journalist: pick(fields.journalist, ai.journalist),
          title: pick(fields.title, ai.title),
          date: pick(fields.date, ai.date).slice(0, 10),
        };
      }
    } catch (e) { /* structured-only fallback */ }
  }

  return {
    url,
    ...fields,
    canonicalUrl: pick(ld.canonicalUrl, (wp || {}).canonicalUrl, url),
    // How the record was built, so the log can say what it is standing on and
    // a wrong field is traceable to the source that produced it.
    capture: {
      via: wp ? 'wp-json' : (ld.title ? 'json-ld' : 'meta-tags'),
      fetchedVia: r.via || '',
      usedModel,
      modelFields,
      jsonLdTypes: ld.types || [],
      at: new Date().toISOString(),
    },
  };
}

/**
 * The same record, built from what the browser extension read off the page.
 *
 * Why this route exists: the server-side fetch fails on bot-blocking far more
 * often than on paywalls. A Cloudflare rule or a WAF returns 403 to a
 * datacentre IP, and a JS-rendered shell returns a page with no article in it,
 * on free pieces as much as walled ones. The extension reads the same JSON-LD
 * and og: tags from a tab the user is already looking at, where neither
 * applies.
 *
 * What it is sent is deliberately narrow: the page's ld+json blocks with the
 * body keys already removed in the content script, its meta tags, and the URL.
 * Not the page. The article text never leaves the tab, so this route cannot
 * store it even by mistake, and there is no HTML here to tempt a later change.
 *
 * No model call either. The extension has the page in front of a person; if a
 * field comes up blank they can see it and type it, which is cheaper and more
 * accurate than asking a model to guess from text we did not receive.
 *
 * @param {object} payload { url, jsonLd: Array<object|string>, meta: object }
 * @return {object} the same shape extractFromUrl() returns
 */
function extractFromCapture(payload) {
  const p = payload || {};
  const url = String(p.url || '').trim();
  if (!/^https?:\/\//i.test(url)) { const e = new Error('The extension sent no page URL.'); e.status = 400; throw e; }

  // Blocks arrive parsed, but a content script that posted strings is still
  // valid input, so both are accepted and bad ones skipped.
  const blocks = (Array.isArray(p.jsonLd) ? p.jsonLd : []).map((b) => {
    if (b && typeof b === 'object') return b;
    try { return JSON.parse(String(b)); } catch (e) { return null; }
  }).filter(Boolean);

  const ld = pickArticleFromBlocks(blocks) || {};
  const meta = fieldsFromMetaMap(p.meta || {});

  const pick = (...vals) => {
    for (const v of vals) if (v && String(v).trim()) return String(v).trim();
    return '';
  };

  return {
    url,
    publication: pick(ld.publication, meta.publication),
    journalist: pick(ld.journalist, meta.journalist),
    title: pick(ld.title, meta.title),
    date: pick(ld.date, meta.date).slice(0, 10),
    standfirst: pick(ld.standfirst, meta.standfirst),
    heroImage: pick(ld.heroImage, meta.heroImage),
    section: pick(ld.section),
    access: pick(ld.access) || 'unknown',
    canonicalUrl: pick(ld.canonicalUrl, url),
    capture: {
      via: ld.title ? 'extension-json-ld' : 'extension-meta-tags',
      fetchedVia: 'extension',
      usedModel: false,
      modelFields: [],
      jsonLdTypes: ld.types || [],
      at: new Date().toISOString(),
    },
  };
}

// Open editorial-log entries for this client on the same outlet — merge candidates.
async function findOpenMatches(clientId, publication) {
  const pub = String(publication || '').trim();
  if (!pub) return [];
  const { rows } = await db.query(
    `SELECT l.id, l.story_title, l.status, l.request_date, l.issue_date, l.story_url,
            o.name AS outlet, c.name AS contact
       FROM pr_editorial_log l
       LEFT JOIN pr_outlets o ON o.id = l.outlet_id
       LEFT JOIN outreach_contacts c ON c.id = l.contact_id
      WHERE l.client_id = $1
        AND l.status = ANY($2)
        AND o.name IS NOT NULL
        AND (lower(o.name) = lower($3) OR lower(o.name) LIKE '%' || lower($3) || '%' OR lower($3) LIKE '%' || lower(o.name) || '%')
      ORDER BY l.created_at DESC
      LIMIT 10`,
    [clientId, OPEN_STATUSES, pub]
  );
  return rows;
}

module.exports = {
  extractFromUrl, extractFromCapture, findOpenMatches,
  slugFromUrl, parseMeta, metaMap, fieldsFromMetaMap, OPEN_STATUSES,
};
