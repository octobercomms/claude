// cheerio has to keep working on parse5 8.
//
// parse5 7.x is in GHSA-wp8c-jm64-5g84 (denial of service through incorrect
// low-surrogate pairing) and the fix is parse5 8. cheerio 1.2.0 is the latest
// release and pins `parse5 ^7.3.0`, so the only way past the advisory is an
// override — and the override has a catch. `parse5-htmlparser2-tree-adapter@8`
// requires `domhandler ^6`, while cheerio builds its whole selection and
// serialisation layer (cheerio-select, domutils, dom-serializer) on
// `domhandler ^5`. So the tree adapter now hands cheerio nodes built by a
// different major of the node library than the one doing the selecting.
//
// Nineteen service files require cheerio. If that seam is wrong, the failure
// is not a throw: it is a selector that silently matches nothing and a scraper
// that quietly reports an empty page. The second check below measures that
// parse5 is genuinely the engine on the default path, so the rest of the file
// cannot pass by accident on an htmlparser2 fallback.
//
//   node tests/cheerio-parse5-contract.test.js

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const cheerio = require('cheerio');

// parse5 8 ships an `exports` map that no longer exposes './package.json', so
// `require('parse5/package.json')` throws. Read it off disk instead. Relative
// to this file, never absolute: tests/portable-paths.test.js enforces that.
// npm hoists these to the top of node_modules while the override holds and
// nests them under cheerio when it does not, so look in both places: a
// rolled-back override should report the version it found, not ENOENT.
const MODULES = path.join(__dirname, '..', 'node_modules');
function installed(pkg) {
  for (const p of [path.join(MODULES, pkg), path.join(MODULES, 'cheerio', 'node_modules', pkg)]) {
    try { return JSON.parse(fs.readFileSync(path.join(p, 'package.json'), 'utf8')).version; }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  throw new Error(`${pkg} is not installed anywhere this test looked`);
}

let failed = 0;
function check(name, fn) {
  try { fn(); console.log(`  ok   ${name}`); }
  catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
}

check('the override actually landed, and the domhandler seam is real', () => {
  const p5 = installed('parse5');
  const ad = installed('parse5-htmlparser2-tree-adapter');
  const st = installed('parse5-parser-stream');
  assert.ok(p5.startsWith('8.'), `parse5 is ${p5}, not 8.x — the advisory is back`);
  assert.ok(ad.startsWith('8.'), `tree adapter is ${ad}; it must move with parse5`);
  assert.ok(st.startsWith('8.'), `parser stream is ${st}; it must move with parse5`);
  // Reported, not asserted: if these ever converge on one major the seam
  // closes and the rest of this file gets cheaper to believe.
  const outer = installed('domhandler');
  let inner = outer;
  try { inner = installed(path.join('parse5-htmlparser2-tree-adapter', 'node_modules', 'domhandler')); }
  catch (e) { /* hoisted to a single copy */ }
  console.log(`       cheerio's domhandler ${outer}, the tree adapter's ${inner}`);
});

check('parse5 is the engine on the default path, not htmlparser2', () => {
  // Spec HTML5 tree construction inserts a tbody that is nowhere in the
  // source. htmlparser2 does not. If cheerio ever stopped using parse5 by
  // default this check fails and every other check in this file goes with it.
  const $ = cheerio.load('<table><tr><td>cell');
  assert.strictEqual($('table tbody').length, 1,
    'no implied tbody: the HTML5 tree builder did not run, so this file is no longer testing parse5');
  assert.strictEqual($('table tbody tr td').text(), 'cell');
});

check('nodes the tree adapter built are selectable across the domhandler seam', () => {
  const $ = cheerio.load(`
    <html><head><title>Fee transparency</title></head><body>
      <main>
        <article class="post" data-id="7">
          <h1>Budget ranges</h1>
          <p class="lede">What a kitchen <em>actually</em> costs.</p>
          <a href="/fees" rel="next" title="Fees">Fees</a>
          <a href="/contact">Contact</a>
        </article>
        <aside><p>unrelated</p></aside>
      </main>
    </body></html>`);

  assert.strictEqual($('title').text(), 'Fee transparency', 'head parsing');
  assert.strictEqual($('article.post').attr('data-id'), '7', 'class selector + attr');
  assert.strictEqual($('a[rel=next]').attr('href'), '/fees', 'attribute selector');
  assert.strictEqual($('main > article h1').first().text(), 'Budget ranges', 'child + descendant combinators');
  assert.strictEqual($('p.lede').text(), 'What a kitchen actually costs.', 'nested text collection');
  assert.strictEqual($('.post .lede em').closest('article').attr('data-id'), '7', 'closest() walks parents');
  assert.strictEqual($('h1').nextAll('p.lede').length, 1, 'nextAll() walks siblings');

  const hrefs = [];
  $('a').each((i, el) => hrefs.push($(el).attr('href')));
  assert.deepStrictEqual(hrefs, ['/fees', '/contact'], 'each() + per-element attr');
  assert.deepStrictEqual($('a').map((i, el) => $(el).attr('href')).get(), ['/fees', '/contact'], 'map().get()');
  assert.strictEqual($('a').toArray().length, 2, 'toArray()');
  assert.strictEqual($('article').find('a').length, 2, 'find() scoped to a subtree');
  assert.ok($('main').contents().length > 0, 'contents() reaches child nodes');
});

check('mutation through the seam survives serialisation', () => {
  const $ = cheerio.load('<div id="w"><script>bad()</script><p>keep</p><span class="x" data-k="v">swap</span></div>');
  $('script').remove();
  $('span.x').removeAttr('data-k');
  $('span.x').replaceWith('<b>done</b>');
  const html = $('#w').html();
  assert.ok(!/script|bad\(\)/.test(html), `remove() left the script behind: ${html}`);
  assert.ok(!/data-k/.test(html), `removeAttr() did nothing: ${html}`);
  assert.ok(/<b>done<\/b>/.test(html), `replaceWith() did not take: ${html}`);
  assert.ok(/<p>keep<\/p>/.test(html), `the untouched node was lost: ${html}`);
  assert.ok($.html().includes('<body>'), 'whole-document serialisation');
});

check('the advisory subject itself: a lone low surrogate neither hangs nor corrupts', () => {
  // GHSA-wp8c-jm64-5g84 is about incorrect low-surrogate pairing. An unpaired
  // surrogate has to parse, finish, and not take the surrounding text with
  // it. The time bound is the denial-of-service half.
  const lone = '\uDC00';
  const started = Date.now();
  const $ = cheerio.load(`<p id="s">before${lone}after</p>`);
  const text = $('#s').text();
  assert.ok(Date.now() - started < 5000, 'parsing an unpaired surrogate took over five seconds');
  assert.ok(text.startsWith('before') && text.endsWith('after'), `text mangled: ${JSON.stringify(text)}`);

  // Astral characters have to come back whole, which is the pairing working.
  const $$ = cheerio.load('<p id="a">brief \u{1F3D7}\u{FE0F} \u{1F1EC}\u{1F1E7}</p>');
  assert.strictEqual($$('#a').text(), 'brief \u{1F3D7}\u{FE0F} \u{1F1EC}\u{1F1E7}', 'astral characters did not survive');
});

check('entity decoding after parse5 moved to entities 9', () => {
  const $ = cheerio.load('<p id="e">Fees &amp; rates &pound;2,500&ndash;&pound;4,000 &quot;fixed&quot; &#163;5 &#x2713;</p>');
  const t = $('#e').text();
  for (const want of ['Fees & rates', '\u00a32,500\u2013\u00a34,000', '"fixed"', '\u00a35', '\u2713']) {
    assert.ok(t.includes(want), `entity not decoded (${want}) in: ${t}`);
  }
});

check('xmlMode still goes through htmlparser2, which the RSS paths rely on', () => {
  const $ = cheerio.load(`<?xml version="1.0"?>
    <rss><channel><title>October</title>
      <item><title>A post</title><link>https://example.test/a</link>
        <pubDate>Mon, 22 Dec 2026 09:00:00 GMT</pubDate></item>
    </channel></rss>`, { xmlMode: true });
  assert.strictEqual($('channel > title').first().text(), 'October');
  assert.strictEqual($('item link').text(), 'https://example.test/a');
  // No implied tbody here: xmlMode must not get the HTML5 tree builder.
  const $t = cheerio.load('<table><tr><td>cell</td></tr></table>', { xmlMode: true });
  assert.strictEqual($t('table tbody').length, 0, 'xmlMode picked up HTML5 tree construction');
});

check('the shapes the call sites actually hand cheerio', () => {
  // Empty strings and a <root> wrapper are both real patterns in src/.
  assert.strictEqual(cheerio.load('')('p').length, 0, 'empty string');
  const $w = cheerio.load('<root><p>one</p><p>two</p></root>');
  assert.strictEqual($w('root p').length, 2, 'the <root> wrapper pattern');
  // Malformed markup is the normal case for a scraper, not the exception.
  const $m = cheerio.load('<div><p>unclosed<div><span>deep</div></p>');
  assert.strictEqual($m('span').text(), 'deep', 'malformed markup lost a node');
});

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nall passed — cheerio survives parse5 8');
