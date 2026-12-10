// Opportunity Radar — page sources.
//
// Eight of the launch sources publish no feed, RIBA's four among them, so they
// are read as HTML. The job is to extract a stable region and the candidate
// links inside it.
//
// Hard rule 3 from the brief: hash the configured region, not the page. A
// cookie banner, a nav rebuild or a rotating "related stories" block must not
// read as a new open call. Everything below exists to make that true:
//
//   - the chrome is removed before anything is read
//   - the region is <main> when the site has one, and parser_config.selector
//     when the site needs telling
//   - the text is whitespace-collapsed before hashing, so a reflow is not a change
//
// Deadlines live on detail pages, not on listings. A listing gives a title and
// a link; the date and the eligibility line are one click in. So a NEW item
// gets its detail page fetched once, bounded per run, and after that the stored
// record is what is read. Without that the deadline is null on almost every
// page source, and a radar that cannot tell you when something closes cannot
// chase it.

const cheerio = require('cheerio');
const http = require('../http');

// Elements that are never the content and are the usual cause of a false
// "something changed": navigation, cookie bars, carousels of other articles.
const CHROME = [
  'script', 'style', 'noscript', 'svg', 'iframe', 'form',
  'nav', 'header', 'footer', 'aside',
  '[role="navigation"]', '[role="banner"]', '[role="contentinfo"]',
  '[aria-hidden="true"]',
  '#cookie', '.cookie', '[class*="cookie" i]', '[id*="cookie" i]',
  '[class*="consent" i]', '[class*="newsletter" i]', '[class*="related" i]',
  '[class*="carousel" i]', '[class*="social" i]', '[class*="skip-link" i]',
];

function stripChrome($) {
  for (const sel of CHROME) {
    try { $(sel).remove(); } catch { /* an invalid selector must not kill a poll */ }
  }
}

// The region to read: an explicit selector, else <main>, else the body.
function regionOf($, selector) {
  if (selector) {
    const picked = $(selector);
    if (picked.length) return picked;
    // A selector that stops matching is a silent failure: the source would
    // quietly fall back to the whole body and every poll would look changed.
    // Signal it instead.
    return null;
  }
  const main = $('main').first();
  if (main.length) return main;
  const role = $('[role="main"]').first();
  if (role.length) return role;
  return $('body');
}

function collapse(text, max = 200000) {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function absolute(href, base) {
  try { return new URL(href, base).toString(); } catch { return null; }
}

// The title of a card link. An anchor that wraps a whole card concatenates
// everything inside it, which on RIBA's awards page produced titles like
// "Awards | Award Winners UK Awards Awarding the best in creative and
// solut…". A heading inside the anchor is the actual title, so prefer it, and
// fall back through the accessible name before resorting to all the text.
function titleOf($, $a) {
  const heading = $a.find('h1, h2, h3, h4, h5').first();
  if (heading.length) {
    const t = collapse(heading.text(), 300);
    if (t) return t;
  }
  const aria = collapse($a.attr('aria-label') || '', 300);
  if (aria) return aria;
  const attr = collapse($a.attr('title') || '', 300);
  if (attr) return attr;
  // Direct text nodes only, before falling back to everything.
  const own = collapse($a.contents().filter((_, n) => n.type === 'text').text(), 300);
  if (own.length >= 15) return own;
  return collapse($a.text(), 300);
}

// Pull candidate items out of a region. A candidate is a link whose text reads
// like a thing rather than a label: long enough to be a title, and matching
// link_pattern when the source sets one.
function candidates($, region, source) {
  const cfg = source.parser_config || {};
  const minText = cfg.min_link_text || 15;
  let pattern = null;
  if (cfg.link_pattern) {
    try { pattern = new RegExp(cfg.link_pattern, 'i'); } catch { pattern = null; }
  }

  const seen = new Set();
  const items = [];
  region.find('a[href]').each((_, a) => {
    const $a = $(a);
    const href = $a.attr('href') || '';
    if (!href || href.startsWith('#') || /^(mailto|tel|javascript):/i.test(href)) return;
    const url = absolute(href, source.url);
    if (!url || !/^https?:/i.test(url)) return;

    // Same host as the source, unless the source says otherwise. An award
    // body's own calls live on its own domain, and without this the World
    // Architecture Festival's footer put youtu.be and flickr.com links into the
    // candidate list and then sent the detail fetcher after them.
    if (!cfg.allow_offsite) {
      try {
        if (new URL(url).host.toLowerCase() !== new URL(source.url).host.toLowerCase()) return;
      } catch { return; }
    }

    if (pattern && !pattern.test(url)) return;

    const title = titleOf($, $a);
    if (title.length < minText) return;
    // Strip the fragment so /x and /x#main are one item.
    const ref = url.split('#')[0];
    if (seen.has(ref)) return;
    seen.add(ref);
    items.push({ external_ref: ref.slice(0, 500), title, url: ref, summary: null, published_at: null });
  });
  return items;
}

// Get a page's HTML, rendering it first where the source needs it.
//
// Three of the launch sources (London Design Festival, the Design Museum and
// the World Architecture Festival) serve an HTML shell and build the listing in
// the browser: LDF's <main> held 1,576 characters and produced zero candidate
// links on 10 December 2026. For those, parser_config.render sends the fetch
// through utils/fetchHtml, the seam the site audit and competitor scrapers
// already use: plain axios first, and a renderer only when the response looks
// like a shell. It never throws and reports which path served it.
//
// Rendering a page we are allowed to fetch is not the same as defeating a
// refusal. These three welcome us in robots.txt and simply need JavaScript.
// RIBA Journal, which blocks bot user agents outright, is not on this path and
// stays inactive instead (hard rule 5).
async function getHtml(source, url, cfg) {
  const gapMs = source.robots_crawl_delay ? source.robots_crawl_delay * 1000 : undefined;
  if (!cfg.render) {
    const res = await http.get(url, { acceptHtml: true, gapMs, userAgent: cfg.user_agent || undefined });
    return { html: String(res.data || ''), via: 'axios' };
  }
  const { fetchRenderedHtml } = require('../../../utils/fetchHtml');
  return http.throttled(url, gapMs, async () => {
    const res = await fetchRenderedHtml(url, { userAgent: cfg.user_agent || undefined, timeout: 25000 });
    if (!res || !res.html) {
      const why = res && (res.fallbackSkipped || res.fallbackError) ? ` (${res.fallbackSkipped || res.fallbackError})` : '';
      throw new Error(`render returned no HTML${why}`);
    }
    return { html: res.html, via: res.via, skipped: res.fallbackSkipped || null };
  });
}

// Fetch and parse a listing page.
// Returns { items, regionText, note } — note is set when the region could not
// be found or the page came back a shell, so the caller can report it rather
// than treat it as "no news". A source that finds nothing has to look
// different from a source where nothing is happening.
async function fetch(source, { log = () => {} } = {}) {
  const cfg = source.parser_config || {};
  const got = await getHtml(source, source.url, cfg);

  const $ = cheerio.load(got.html);
  stripChrome($);
  const region = regionOf($, cfg.selector);
  if (!region) {
    return { items: [], regionText: '', note: `selector "${cfg.selector}" matched nothing` };
  }

  const items = candidates($, region, source);
  const regionText = collapse(region.text());

  // A listing with no candidates is nearly always a shell or a changed layout,
  // not a quiet week. Say which, so last_status carries it to the screen.
  let note = null;
  // A source configured to render that got served by plain axios is running
  // blind: the renderer is not reachable, and the listing it needs is in the
  // JavaScript. That has to be loud even when a few candidates were found, or
  // three of the twelve sources quietly under-report for good.
  if (cfg.render && got.via === 'axios') {
    note = `render requested but served by plain fetch${got.skipped ? ` (${got.skipped})` : ''} — this listing is built in the browser, so expect to miss items`;
  }
  if (!items.length) {
    note = regionText.length < 2000
      ? `no candidate links and only ${regionText.length} chars of region text — looks like a JS shell${cfg.render ? ` (render via ${got.via}${got.skipped ? `, ${got.skipped}` : ''})` : '; try parser_config.render'}`
      : 'no candidate links although the region has text — link_pattern or min_link_text may be wrong';
  }

  log(`[opp] ${source.name}: ${items.length} candidate links, ${regionText.length} chars of region text (via ${got.via})`);
  return { items, regionText, note, via: got.via };
}

// Fetch one detail page and return its readable text. Used once per new item.
async function fetchDetail(url, source, { max = 8000 } = {}) {
  const cfg = (source && source.parser_config) || {};
  const got = await getHtml(source || {}, url, cfg);
  const $ = cheerio.load(got.html);
  stripChrome($);
  const region = regionOf($, cfg.detail_selector) || $('body');
  return collapse(region.text(), max);
}

module.exports = { fetch, fetchDetail, getHtml, stripChrome, regionOf, collapse, candidates, titleOf, CHROME };
