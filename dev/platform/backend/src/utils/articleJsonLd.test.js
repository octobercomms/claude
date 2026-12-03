// Fixture tests for articleJsonLd.js. No test framework in this project, so
// this runs with plain `node src/utils/articleJsonLd.test.js` and exits
// non-zero on the first failure. Pure module, no network.
//
// The fixtures are hand-written to the shapes the real design and trade press
// emits, not copied from any publication: a Yoast @graph, a plain NewsArticle,
// a @type array, a co-byline, a paywalled piece, and the broken markup that
// made the previous regex approach return the publisher's company name as the
// headline.

const assert = require('assert');
const {
  extractJsonLdBlocks,
  flattenNodes,
  pickArticleNode,
  pickArticle,
  personName,
  imageUrl,
  accessFrom,
  isoDate,
} = require('./articleJsonLd');

let passed = 0;
function check(name, cond) {
  assert.ok(cond, `FAILED: ${name}`);
  passed++;
}
function eq(name, got, want) {
  assert.strictEqual(got, want, `FAILED: ${name}\n  got:  ${JSON.stringify(got)}\n  want: ${JSON.stringify(want)}`);
  passed++;
}

const wrap = (obj) => `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify(obj)}</script></head><body><p>Page</p></body></html>`;

// ── 1. A plain NewsArticle, the simplest real shape ─────────────────────────
const plain = wrap({
  '@context': 'https://schema.org',
  '@type': 'NewsArticle',
  headline: 'Timber frame scheme completes in Shoreditch',
  description: 'The practice has finished a six-storey block using a CLT structure.',
  datePublished: '2026-11-18T09:30:00+00:00',
  author: { '@type': 'Person', name: 'Rowan Hale' },
  publisher: { '@type': 'Organization', name: 'Building Review Weekly' },
  image: 'https://example.test/hero.jpg',
  articleSection: 'Projects',
});

let a = pickArticle(plain);
eq('headline comes from the article node', a.title, 'Timber frame scheme completes in Shoreditch');
eq('the byline is the person, not the publisher', a.journalist, 'Rowan Hale');
eq('the outlet is the publisher', a.publication, 'Building Review Weekly');
eq('the standfirst is the description', a.standfirst, 'The practice has finished a six-storey block using a CLT structure.');
eq('the date is reduced to a day', a.date, '2026-11-18');
eq('the hero image is carried', a.heroImage, 'https://example.test/hero.jpg');
eq('the section is carried', a.section, 'Projects');
eq('access is unknown when the publisher says nothing', a.access, 'unknown');

// ── 2. The Yoast @graph, which a large share of the design press runs ───────
// The article node here has no publisher name of its own: it points at a
// sibling Organization by @id. Reading only the article node loses the outlet.
const yoast = wrap({
  '@context': 'https://schema.org',
  '@graph': [
    { '@type': 'WebSite', '@id': 'https://example.test/#website', name: 'Should not win' },
    { '@type': 'Organization', '@id': 'https://example.test/#org', name: 'Interiors Monthly' },
    { '@type': 'BreadcrumbList', itemListElement: [] },
    {
      '@type': 'WebPage',
      '@id': 'https://example.test/story/#webpage',
      name: 'Also should not win',
    },
    {
      '@type': 'Article',
      headline: 'Ten questions for a contract furniture buyer',
      description: 'What specifiers ask before a sample ever leaves the showroom.',
      datePublished: '2026-10-02T07:00:00Z',
      author: { '@id': 'https://example.test/#author', '@type': 'Person', name: 'Mira Okonjo' },
      publisher: { '@id': 'https://example.test/#org' },
      mainEntityOfPage: { '@id': 'https://example.test/story/' },
    },
  ],
});

a = pickArticle(yoast);
eq('the @graph is walked, not just the top-level node', a.title, 'Ten questions for a contract furniture buyer');
eq('an Article beats the WebSite and WebPage nodes', a.journalist, 'Mira Okonjo');
eq('a publisher given only by @id falls back to the Organization node', a.publication, 'Interiors Monthly');
eq('the canonical URL comes off mainEntityOfPage', a.canonicalUrl, 'https://example.test/story/');

// ── 3. NewsArticle wins over a generic Article on the same page ─────────────
const both = wrap([
  { '@type': 'Article', headline: 'The generic one' },
  { '@type': 'NewsArticle', headline: 'The specific one' },
]);
eq('the most specific article type wins', pickArticle(both).title, 'The specific one');

// ── 4. @type as an array ────────────────────────────────────────────────────
const typeArray = wrap({
  '@type': ['NewsArticle', 'Article'],
  headline: 'Hybrid type',
  publisher: { name: 'Trade Title' },
});
eq('a @type array is read, not stringified', pickArticle(typeArray).title, 'Hybrid type');

// ── 5. Co-bylines ───────────────────────────────────────────────────────────
eq('a single author object', personName({ name: 'Ada Reyes' }), 'Ada Reyes');
eq('a bare string author', personName('Ada Reyes'), 'Ada Reyes');
eq('two authors read as a byline',
  personName([{ name: 'Ada Reyes' }, { name: 'Tom Fairlie' }]), 'Ada Reyes and Tom Fairlie');
eq('three authors keep the serial commas',
  personName([{ name: 'A One' }, { name: 'B Two' }, { name: 'C Three' }]), 'A One, B Two and C Three');
eq('an empty author list is empty, not "undefined"', personName([]), '');

// ── 6. The image shapes ─────────────────────────────────────────────────────
eq('a string image', imageUrl('https://example.test/a.jpg'), 'https://example.test/a.jpg');
eq('an ImageObject', imageUrl({ '@type': 'ImageObject', url: 'https://example.test/b.jpg' }), 'https://example.test/b.jpg');
eq('a list of ImageObjects takes the first', imageUrl([{ url: 'https://example.test/c.jpg' }, { url: 'https://example.test/d.jpg' }]), 'https://example.test/c.jpg');
eq('a list whose first entry has no url skips it', imageUrl([{ caption: 'no url' }, { url: 'https://example.test/e.jpg' }]), 'https://example.test/e.jpg');
eq('no image is empty', imageUrl(undefined), '');

// ── 7. The paywall declaration, which is the publisher's own ────────────────
// Google asks for isAccessibleForFree on metered content so it can index it
// under a different rule. That makes it a statement of fact from the publisher
// rather than our inference, which is why the log tags itself from it.
eq('a boolean false is paywalled', accessFrom({ isAccessibleForFree: false }), 'paywalled');
eq('the string "False" is paywalled too', accessFrom({ isAccessibleForFree: 'False' }), 'paywalled');
eq('a boolean true is free', accessFrom({ isAccessibleForFree: true }), 'free');
eq('the string "true" is free', accessFrom({ isAccessibleForFree: 'true' }), 'free');
eq('absent is unknown, never assumed free', accessFrom({}), 'unknown');
eq('an unparseable value is unknown, not a guess', accessFrom({ isAccessibleForFree: 'sometimes' }), 'unknown');

const walled = wrap({
  '@type': 'NewsArticle',
  headline: 'Behind the wall',
  description: 'The public standfirst, which the publisher serves to everyone.',
  isAccessibleForFree: false,
  publisher: { name: 'Subscription Title' },
  datePublished: '2026-12-01',
});
a = pickArticle(walled);
eq('a walled piece still yields a headline', a.title, 'Behind the wall');
eq('and the standfirst the publisher publishes', a.standfirst, 'The public standfirst, which the publisher serves to everyone.');
eq('and is tagged as paywalled', a.access, 'paywalled');

// ── 8. The body is never returned, free or walled ───────────────────────────
// A publisher putting articleBody in the JSON-LD while showing a wall is
// common. Lifting it is a bypass with extra steps, and the log has no use for
// it: it records that a piece ran and what the publisher said it said.
const withBody = wrap({
  '@type': 'NewsArticle',
  headline: 'Has a body',
  articleBody: 'THE WHOLE ARTICLE TEXT WOULD SIT HERE.',
  isAccessibleForFree: false,
  publisher: { name: 'Any Title' },
});
a = pickArticle(withBody);
check('no articleBody key on the returned record', !('articleBody' in a));
check('and no field carries the body text', !JSON.stringify(a).includes('THE WHOLE ARTICLE TEXT'));

// The same for a piece the publisher serves freely: one rule, no branch, so
// nothing reintroduces the question later by relaxing a flag.
const freeWithBody = wrap({
  '@type': 'NewsArticle',
  headline: 'Free and has a body',
  articleBody: 'THE WHOLE ARTICLE TEXT WOULD SIT HERE.',
  isAccessibleForFree: true,
  publisher: { name: 'Open Title' },
});
a = pickArticle(freeWithBody);
eq('a free piece is tagged free', a.access, 'free');
check('but its body is still not stored', !JSON.stringify(a).includes('THE WHOLE ARTICLE TEXT'));

// ── 9. Several blocks, and the one that matters is not first ────────────────
// This is the case the old regex got wrong: "name" matched the Organization
// before it reached the article, so the headline read as the company name.
const multi = `<!doctype html><html><head>
<script type="application/ld+json">${JSON.stringify({ '@type': 'Organization', name: 'Design Press Ltd' })}</script>
<script type="application/ld+json">${JSON.stringify({ '@type': 'BreadcrumbList', itemListElement: [] })}</script>
<script type="application/ld+json">${JSON.stringify({ '@type': 'NewsArticle', headline: 'The actual headline', publisher: { name: 'Design Press Ltd' } })}</script>
</head><body></body></html>`;
eq('a later block is still found', pickArticle(multi).title, 'The actual headline');
eq('three blocks are all parsed', extractJsonLdBlocks(multi).length, 3);

// ── 10. Markup that would throw ─────────────────────────────────────────────
const broken = `<html><head>
<script type="application/ld+json">{ this is not json }</script>
<script type="application/ld+json">${JSON.stringify({ '@type': 'NewsArticle', headline: 'Survived the bad neighbour' })}</script>
</head></html>`;
eq('a malformed block is skipped, not fatal', pickArticle(broken).title, 'Survived the bad neighbour');
eq('and only the parseable one is returned', extractJsonLdBlocks(broken).length, 1);

const cdata = `<html><head><script type="application/ld+json">//<![CDATA[
${JSON.stringify({ '@type': 'NewsArticle', headline: 'Wrapped in CDATA' })}
]]></script></head></html>`;
check('a CDATA wrapper is unwrapped', (pickArticle(cdata) || {}).title === 'Wrapped in CDATA');

// ── 11. Pages with nothing to read ──────────────────────────────────────────
eq('a page with no JSON-LD returns null', pickArticle('<html><body>hello</body></html>'), null);
eq('a page whose only node is an Organization returns null',
  pickArticle(wrap({ '@type': 'Organization', name: 'Not an article' })), null);
eq('empty input is handled', pickArticle(''), null);
eq('undefined input is handled', pickArticle(undefined), null);

// ── 12. Dates ───────────────────────────────────────────────────────────────
eq('an ISO timestamp reduces to a day', isoDate('2026-03-04T11:22:33Z'), '2026-03-04');
eq('a bare date passes through', isoDate('2026-03-04'), '2026-03-04');
eq('an RFC date is parsed', isoDate('Wed, 04 Mar 2026 11:22:33 GMT'), '2026-03-04');
eq('nonsense is empty rather than Invalid Date', isoDate('one day last spring'), '');
eq('an empty date is empty', isoDate(''), '');

// A piece with only dateModified still dates, because a log row with no date
// sorts to the bottom of the client report and looks like a mistake.
eq('dateModified is the last resort',
  pickArticle(wrap({ '@type': 'NewsArticle', headline: 'x', dateModified: '2026-05-06T00:00:00Z' })).date,
  '2026-05-06');

// ── 13. Flattening ──────────────────────────────────────────────────────────
eq('a bare object is one node', flattenNodes([{ '@type': 'Article' }]).length, 1);
eq('an array block is spread', flattenNodes([[{ '@type': 'A' }, { '@type': 'B' }]]).length, 2);
eq('a @graph adds its children as well as itself',
  flattenNodes([{ '@graph': [{ '@type': 'A' }, { '@type': 'B' }] }]).length, 3);
eq('null is ignored', flattenNodes([null, { '@type': 'A' }]).length, 1);
eq('picking from nothing is null', pickArticleNode([]), null);

console.log(`\n${passed} checks passed`);
