// Opportunity Radar — feed sources.
//
// Four of the thirteen launch sources publish a feed, confirmed by fetching
// them on 10 December 2026: Architects' Journal (/feed, WordPress),
// Architecture Foundation (/news.rss), Dezeen (/feed/, 50 items) and
// Architecture Today (/feed/). Scraping is the fallback, not the default, so a
// source gets parser_type 'rss' whenever a feed exists.
//
// The XML parsing itself is services/rssIngest.parseFeed, which already handles
// RSS and Atom and namespace prefixes for the PR media desk. This module is the
// normaliser on top of it: same parser, different output shape.

const cheerio = require('cheerio');
const http = require('../http');
const { parseFeed } = require('../../rssIngest');

// Feed bodies arrive as HTML inside XML. Strip to text for the extractor, and
// keep it bounded: a Dezeen item body can be the whole article.
function htmlToText(html, max = 4000) {
  if (!html) return null;
  const $ = cheerio.load(`<div>${html}</div>`);
  $('script, style').remove();
  const text = $.root().text().replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, max) : null;
}

// Returns { items: [...], regionText } for a feed source.
//   items: { external_ref, title, url, summary, published_at }
// regionText is the concatenated titles, which is what the source-level hash is
// taken over: if no title has changed, nothing new has been published and the
// run can stop before it enumerates anything.
async function fetch(source, { log = () => {} } = {}) {
  const cfg = source.parser_config || {};
  const res = await http.get(source.url, {
    gapMs: source.robots_crawl_delay ? source.robots_crawl_delay * 1000 : undefined,
    userAgent: cfg.user_agent || undefined,
  });

  const raw = parseFeed(res.data);
  const items = [];
  for (const it of raw) {
    // A feed item with neither a guid nor a URL cannot be de-duplicated, so it
    // is dropped rather than inserted as a new record on every poll.
    const ref = it.guid || it.url;
    if (!ref) continue;
    items.push({
      external_ref: String(ref).slice(0, 500),
      title: it.title,
      url: it.url || null,
      summary: htmlToText(it.description),
      published_at: it.published_at ? new Date(it.published_at) : null,
    });
  }

  log(`[opp] ${source.name}: ${items.length} feed items`);
  return {
    items,
    regionText: items.map(i => i.title || '').join('\n'),
  };
}

module.exports = { fetch, htmlToText };
