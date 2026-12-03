// Runs reader.js in a real browser against pages shaped like the ones it will
// meet, then feeds what it returns through the backend's extractFromCapture()
// so the whole chain is covered in one go: page in, log row out.
//
// A browser is the only honest way to test this file. It reads the DOM after
// the page's own JavaScript has run, which is half the reason the extension
// exists, and a shimmed `document` would be testing the shim.
//
//   node reader.browser.test.js
//
// Needs Chromium through Playwright. Skips with a message rather than failing
// when neither is installed, because this is not part of the platform's CI
// suite; the parsing it feeds is covered there without a browser
// (src/services/prCoverageExtract.test.js).

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const READER = fs.readFileSync(path.join(__dirname, 'reader.js'), 'utf8');
const EXTRACT = path.join(__dirname, '..', 'platform', 'backend', 'src', 'services', 'prCoverageExtract');

let passed = 0;
function eq(name, got, want) {
  assert.strictEqual(got, want, `FAILED: ${name}\n  got:  ${JSON.stringify(got)}\n  want: ${JSON.stringify(want)}`);
  passed++;
}
function check(name, cond) {
  assert.ok(cond, `FAILED: ${name}`);
  passed++;
}

const BODY = 'THE WHOLE ARTICLE TEXT WOULD SIT HERE.';

// A Yoast @graph with a walled article, which is the common shape in the trade
// press, plus the furniture nodes that make a real page's graph large.
const WALLED = `<!doctype html><html><head>
<title>Timber frame scheme completes in Shoreditch | Building Review Weekly</title>
<link rel="canonical" href="https://example.test/news/timber-frame-shoreditch/">
<meta property="og:site_name" content="Building Review Weekly">
<meta content="Lower-priority headline from the tags" property="og:title">
<meta property="og:image" content="https://example.test/hero.jpg">
<script type="application/ld+json">${JSON.stringify({
  '@context': 'https://schema.org',
  '@graph': [
    { '@type': 'WebSite', '@id': 'https://example.test/#website', name: 'Should not win' },
    { '@type': 'Organization', '@id': 'https://example.test/#org', name: 'Building Review Weekly' },
    { '@type': 'BreadcrumbList', itemListElement: new Array(40).fill({ '@type': 'ListItem', name: 'padding' }) },
    {
      '@type': 'NewsArticle',
      headline: 'Timber frame scheme completes in Shoreditch',
      description: 'The practice has finished a six-storey block using a CLT structure.',
      datePublished: '2026-11-18T09:30:00+00:00',
      author: { '@type': 'Person', name: 'Rowan Hale' },
      publisher: { '@id': 'https://example.test/#org' },
      image: { '@type': 'ImageObject', url: 'https://example.test/hero.jpg' },
      articleSection: 'Projects',
      isAccessibleForFree: false,
      articleBody: BODY,
    },
  ],
})}</script>
</head><body><h1>Timber frame scheme completes in Shoreditch</h1>
<div class="paywall">Subscribe to read</div></body></html>`;

// A page whose article data is written by its own JavaScript after load, and
// which ships no JSON-LD until that runs. This is the case a server-side fetch
// returns a shell for.
const RENDERED = `<!doctype html><html><head>
<title>Loading…</title></head><body>
<script>
  var s = document.createElement('script');
  s.type = 'application/ld+json';
  s.textContent = JSON.stringify({
    '@type': 'NewsArticle',
    headline: 'Written in by the page itself',
    description: 'A standfirst that only exists after hydration.',
    datePublished: '2026-10-02',
    author: 'Mira Okonjo',
    publisher: { name: 'Interiors Monthly' },
    articleBody: ${JSON.stringify(BODY)},
  });
  document.head.appendChild(s);
  var m = document.createElement('meta');
  m.setAttribute('property', 'og:site_name');
  m.setAttribute('content', 'Interiors Monthly');
  document.head.appendChild(m);
  document.title = 'Written in by the page itself';
</script>
</body></html>`;

// Nothing structured at all: no JSON-LD, no og:. All the extension can offer
// is the document title and the URL, and it should still not throw.
const BARE = '<!doctype html><html><head><title>Just a title</title></head><body><p>Words.</p></body></html>';

(async () => {
  let chromium;
  try {
    ({ chromium } = require('playwright'));
  } catch (e) {
    console.log('SKIP: playwright is not installed. The parsing this feeds is covered by src/services/prCoverageExtract.test.js.');
    return;
  }

  const { extractFromCapture } = require(EXTRACT);

  let browser;
  try {
    browser = await chromium.launch();
  } catch (e) {
    console.log(`SKIP: no Chromium available (${e.message.split('\n')[0]}).`);
    return;
  }

  const page = await browser.newPage();

  async function read(html, url) {
    await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: html }));
    await page.goto(url, { waitUntil: 'load' });
    // Exactly what executeScript({func}) does: hand over the function source
    // and run it in the page.
    return page.evaluate(`${READER}\nreadCoverage();`);
  }

  // ── 1. The walled Yoast page ───────────────────────────────────────────────
  let got = await read(WALLED, 'https://example.test/news/timber-frame-shoreditch/');
  const asJson = JSON.stringify(got);

  check('the body never leaves the tab', !asJson.includes(BODY));
  check('and no articleBody key survives', !asJson.includes('articleBody'));
  eq('the canonical link is the URL recorded', got.url, 'https://example.test/news/timber-frame-shoreditch/');
  check('the article node is sent', got.jsonLd.some((n) => n.headline === 'Timber frame scheme completes in Shoreditch'));
  check('the publisher node is sent, because the article points at it by @id',
    got.jsonLd.some((n) => n.name === 'Building Review Weekly'));
  check('the breadcrumb padding is dropped',
    !got.jsonLd.some((n) => JSON.stringify(n).includes('padding')));
  eq('the meta map is flat and lowercased', got.meta['og:site_name'], 'Building Review Weekly');
  check('the document title rides along', !!got.meta['<title>']);

  let f = extractFromCapture(got);
  eq('the headline comes from the article node, not og:title', f.title, 'Timber frame scheme completes in Shoreditch');
  eq('the byline survives the strip', f.journalist, 'Rowan Hale');
  eq('the publisher is resolved off the sibling Organization', f.publication, 'Building Review Weekly');
  eq('the standfirst is the publisher\'s own', f.standfirst, 'The practice has finished a six-storey block using a CLT structure.');
  eq('the date reduces to a day', f.date, '2026-11-18');
  eq('the hero is carried', f.heroImage, 'https://example.test/hero.jpg');
  eq('the piece is tagged paywalled from the publisher declaration', f.access, 'paywalled');
  eq('and the row records how it was built', f.capture.via, 'extension-json-ld');
  check('the field set carries no body', !JSON.stringify(f).includes(BODY));

  // ── 2. The page that writes its own article data ───────────────────────────
  got = await read(RENDERED, 'https://example.test/story/hydrated/');
  f = extractFromCapture(got);
  eq('a JS-rendered page still yields a headline', f.title, 'Written in by the page itself');
  eq('and an outlet', f.publication, 'Interiors Monthly');
  eq('and a byline given as a bare string', f.journalist, 'Mira Okonjo');
  check('with no body', !JSON.stringify(f).includes(BODY));

  // ── 3. A page with nothing ─────────────────────────────────────────────────
  got = await read(BARE, 'https://example.test/plain/');
  eq('no JSON-LD is an empty list, not a failure', got.jsonLd.length, 0);
  f = extractFromCapture(got);
  eq('the document title is the last resort for a headline', f.title, 'Just a title');
  eq('access is unknown, never assumed free', f.access, 'unknown');
  eq('and the route is named honestly', f.capture.via, 'extension-meta-tags');

  await browser.close();
  console.log(`\n${passed} checks passed`);
})().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
