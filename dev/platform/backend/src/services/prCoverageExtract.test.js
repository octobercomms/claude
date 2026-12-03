// Fixture tests for the pure parts of prCoverageExtract.js: the slug reader
// that addresses a WordPress site's REST API, and the og:/<meta> floor that
// carries pages shipping no JSON-LD. No framework, no network, no DB:
// `node src/services/prCoverageExtract.test.js`.
//
// extractFromUrl() itself is not covered here because it fetches. Its two
// structured sources are covered by src/utils/articleJsonLd.test.js and by
// the shapes below. extractFromCapture() takes no network at all, so the
// extension's whole server-side path is covered here.

const assert = require('assert');
const { slugFromUrl, parseMeta, metaMap, extractFromCapture } = require('./prCoverageExtract');

let passed = 0;
function eq(name, got, want) {
  assert.strictEqual(got, want, `FAILED: ${name}\n  got:  ${JSON.stringify(got)}\n  want: ${JSON.stringify(want)}`);
  passed++;
}

// ── The slug, which is how a WordPress site is asked for one post ───────────
eq('a dated permalink', slugFromUrl('https://example.test/2026/11/18/timber-frame-shoreditch/'), 'timber-frame-shoreditch');
eq('a bare permalink', slugFromUrl('https://example.test/timber-frame-shoreditch'), 'timber-frame-shoreditch');
eq('a query string is not part of the slug', slugFromUrl('https://example.test/the-slug/?utm_source=newsletter'), 'the-slug');
eq('a .html suffix is dropped', slugFromUrl('https://example.test/news/item.html'), 'item');
// /story/the-slug/2 is page two of one article, so the slug is the segment
// before the number. Reading "2" as the slug returns somebody else's post.
eq('a paginated article keeps the real slug', slugFromUrl('https://example.test/story/the-slug/2'), 'the-slug');
eq('a numeric-only path is still returned when it is all there is', slugFromUrl('https://example.test/12345'), '12345');
eq('a homepage has no slug', slugFromUrl('https://example.test/'), '');
eq('rubbish does not throw', slugFromUrl('not a url'), '');
eq('empty does not throw', slugFromUrl(''), '');

// ── The og:/<meta> floor ────────────────────────────────────────────────────
const page = `<!doctype html><html><head>
<meta property="og:site_name" content="Interiors Monthly" />
<meta property="og:title" content="Ten questions for a contract buyer" />
<meta property="og:description" content="What specifiers ask before a sample leaves the showroom." />
<meta property="og:image" content="https://example.test/hero.jpg" />
<meta name="author" content="Mira Okonjo" />
<meta property="article:published_time" content="2026-10-02T07:00:00Z" />
<title>Ten questions &#8212; Interiors Monthly</title>
</head><body></body></html>`;

const m = parseMeta(page);
eq('og:site_name is the outlet', m.publication, 'Interiors Monthly');
eq('og:title is the headline', m.title, 'Ten questions for a contract buyer');
eq('og:description is the standfirst', m.standfirst, 'What specifiers ask before a sample leaves the showroom.');
eq('og:image is the hero', m.heroImage, 'https://example.test/hero.jpg');
eq('the author meta is the byline', m.journalist, 'Mira Okonjo');
eq('the published time reduces to a day', m.date, '2026-10-02');

// Entities have to be decoded or a headline reaches the client report reading
// "Ten questions &#8212; Interiors Monthly".
const entity = `<html><head><title>The &amp; sign and the &#8216;slow&#8217; brief</title></head></html>`;
const decoded = parseMeta(entity).title;
// Curly quotes stay curly, whether the CMS emitted the numeric or the named
// form, so one headline does not reach the client report two ways.
eq('numeric curly quotes decode to the real character', decoded.includes('\u2018slow\u2019'), true);
eq('&amp; decodes', decoded.includes('The & sign'), true);
eq('and no raw entity survives', /&(amp|lsquo|rsquo|#\d+);/.test(decoded), false);
eq('the named curly form decodes the same way',
  parseMeta('<html><head><title>a &lsquo;b&rsquo; c</title></head></html>').title, 'a \u2018b\u2019 c');

// A page with nothing: every field empty, no exception, so the AM gets a blank
// form to fill rather than an error.
const bare = parseMeta('<html><body>nothing here</body></html>');
eq('no outlet', bare.publication, '');
eq('no headline', bare.title, '');
eq('no date', bare.date, '');
eq('no hero', bare.heroImage, '');

// An empty og:description is common on templates that always print the tag.
// It must read as absent so a later source fills it.
eq('an empty description is empty', parseMeta('<html><head><meta property="og:description" content="" /></head></html>').standfirst, '');

// ── Attribute order, which varies by CMS ────────────────────────────────────
// Drupal and hand-written templates emit content before the name. The old
// patterns required name-then-content and silently returned nothing on those
// pages, which then went to the model.
const reversed = `<html><head>
<meta content="Reversed Weekly" property="og:site_name">
<meta content="A headline written backwards" property="og:title">
</head></html>`;
eq('content before property is still read', parseMeta(reversed).publication, 'Reversed Weekly');
eq('and so is the headline', parseMeta(reversed).title, 'A headline written backwards');

// A repeated tag: the first wins, because the second is usually a section
// default printed lower down the template.
eq('the first of a repeated tag wins',
  parseMeta('<html><head><meta property="og:title" content="The piece"><meta property="og:title" content="Section"></head></html>').title,
  'The piece');

eq('the map keys are lowercased', metaMap('<meta property="OG:Site_Name" content="X">')['og:site_name'], 'X');

// ── The extension's path: blocks and a meta map, never a page ───────────────
// The content script posts the page's ld+json blocks with the body keys
// already stripped, its meta tags, and the URL. Same precedence as a fetch.
let c = extractFromCapture({
  url: 'https://example.test/story/',
  jsonLd: [{
    '@type': 'NewsArticle',
    headline: 'Captured from the tab',
    description: 'The publisher\'s own standfirst.',
    datePublished: '2026-11-04T08:00:00Z',
    author: { name: 'Rowan Hale' },
    publisher: { name: 'Subscription Title' },
    isAccessibleForFree: false,
    image: 'https://example.test/hero.jpg',
  }],
  meta: { 'og:site_name': 'Should lose to the publisher node' },
});
eq('the headline comes off the block', c.title, 'Captured from the tab');
eq('the byline too', c.journalist, 'Rowan Hale');
eq('JSON-LD beats the meta map on the outlet', c.publication, 'Subscription Title');
eq('a walled piece is tagged from the publisher declaration', c.access, 'paywalled');
eq('the date reduces to a day', c.date, '2026-11-04');
eq('the capture records the route', c.capture.via, 'extension-json-ld');
eq('and that no model was involved', c.capture.usedModel, false);

// A page with no JSON-LD: the meta map carries it, and the capture says so.
c = extractFromCapture({
  url: 'https://example.test/other/',
  jsonLd: [],
  meta: { 'og:site_name': 'Meta Only Weekly', 'og:title': 'From the tags', author: 'Mira Okonjo' },
});
eq('the meta map carries a page with no block', c.title, 'From the tags');
eq('and the outlet', c.publication, 'Meta Only Weekly');
eq('access is unknown, never assumed free', c.access, 'unknown');
eq('and the route is named', c.capture.via, 'extension-meta-tags');

// A block that arrived as a string, which is what a simpler content script
// would post. Accepted rather than dropped.
eq('a stringified block is parsed',
  extractFromCapture({ url: 'https://example.test/x', jsonLd: [JSON.stringify({ '@type': 'NewsArticle', headline: 'As a string' })] }).title,
  'As a string');
// And one that is not JSON at all does not take the capture down with it.
eq('a broken block is skipped',
  extractFromCapture({ url: 'https://example.test/x', jsonLd: ['{not json', { '@type': 'NewsArticle', headline: 'Survived' }] }).title,
  'Survived');

// The body rule holds on this route too. The content script strips it, and if
// a modified extension sent it anyway the picker would still not return it.
const withBody = extractFromCapture({
  url: 'https://example.test/x',
  jsonLd: [{ '@type': 'NewsArticle', headline: 'Has a body', articleBody: 'THE WHOLE ARTICLE TEXT.', isAccessibleForFree: true }],
});
eq('a body sent by a client is not returned', JSON.stringify(withBody).includes('THE WHOLE ARTICLE TEXT'), false);
eq('and the free piece is still tagged free', withBody.access, 'free');

// No URL is a 400, not a row with an empty link.
let threw = '';
try { extractFromCapture({ jsonLd: [] }); } catch (e) { threw = `${e.status}`; }
eq('a capture with no URL is refused', threw, '400');

console.log(`\n${passed} checks passed`);
