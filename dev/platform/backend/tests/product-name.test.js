// The product is Corbel+ to anyone who reads it.
//
// This guard exists because the rename did not land in one go and the
// stragglers were invisible from inside the app. On 2 January 2027, five weeks
// after the rename, production still greeted you with "Marketing Intelligence"
// in the sidebar, "October MI" in every browser tab, "October Marketing
// Intelligence" on the installed home-screen icon, and "Corbel" without the
// plus in the page title and every Open Graph tag — four names for one product,
// on one screen, none of them current.
//
// None of that shows up in a test run or a build. It only shows up to a person
// looking at the screen, which is exactly the reader a licensee will be.
//
// Two rules, from CLAUDE.md:
//
//   1. Anything a PERSON reads says "Corbel+", with the plus. That covers the
//      interface, tab titles, the manifest, meta tags, and copy that names the
//      product or its WordPress plugin.
//   2. Anything a PARSER reads stays `corbel`. A `+` is illegal or unsafe in
//      package names, env vars, CSS classes, database identifiers and URL
//      slugs, so code identifiers are not touched and a `corbel` symbol is not
//      a bug to be "fixed".
//
// So this suite checks user-facing STRINGS, not symbols, and deliberately does
// not flag `X-OMI-*` headers, the `october-marketing-intelligence` plugin slug
// or the `october-mi-wp` directory: those are wire and filesystem contracts
// that installed sites depend on. Renaming them breaks the self-updater on
// every paired site at once, silently.

const assert = require('assert');
const fs = require('fs');
const path = require('path');

let passed = 0, failed = 0;
function check(name, fn) {
  try { fn(); console.log(`  PASS  ${name}`); passed++; }
  catch (err) { console.log(`  FAIL  ${name}\n        ${err.message}`); failed++; }
}

const FRONTEND = path.join(__dirname, '..', '..', 'frontend');
const BACKEND_SRC = path.join(__dirname, '..', 'src');
const read = p => fs.readFileSync(p, 'utf8');

function walk(dir, exts) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(full, exts));
    else if (exts.some(x => e.name.endsWith(x))) out.push(full);
  }
  return out;
}

// Strip comments before scanning. A comment recording that the product used to
// be called OMI is history, and history is not drift — the compat-header files
// are nothing but that, and they are correct.
const stripComments = src => src
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '')
  .replace(/\{\/\*[\s\S]*?\*\/\}/g, '');

const STALE = [
  [/October MI\b/, 'October MI'],
  [/Marketing Intelligence/, 'Marketing Intelligence'],
  [/October Marketing Platform/, 'October Marketing Platform'],
];

check('1. no stale product name in any frontend string a person reads', () => {
  const files = walk(path.join(FRONTEND, 'src'), ['.jsx', '.js', '.mjs']);
  assert.ok(files.length > 50, `expected to scan the frontend, found ${files.length} files`);
  const hits = [];
  for (const f of files) {
    const body = stripComments(read(f));
    for (const [re, label] of STALE) {
      if (re.test(body)) hits.push(`${path.relative(FRONTEND, f)}: ${label}`);
    }
  }
  assert.deepStrictEqual(hits, [], `stale product name in:\n        ${hits.join('\n        ')}`);
});

check('2. nor in any message the backend sends to a screen', () => {
  const files = walk(BACKEND_SRC, ['.js']);
  const hits = [];
  for (const f of files) {
    const body = stripComments(read(f));
    for (const [re, label] of STALE) {
      if (re.test(body)) hits.push(`${path.relative(BACKEND_SRC, f)}: ${label}`);
    }
  }
  assert.deepStrictEqual(hits, [], `stale product name in:\n        ${hits.join('\n        ')}`);
});

check('3. the browser tab, the installed icon and the share card all say Corbel+', () => {
  const html = read(path.join(FRONTEND, 'index.html'));
  assert.ok(/<title>Corbel\+<\/title>/.test(html), 'index.html <title> is not Corbel+');
  for (const tag of ['og:site_name', 'og:title', 'twitter:title', 'apple-mobile-web-app-title']) {
    const re = new RegExp(`(?:property|name)="${tag}" content="([^"]*)"`);
    const m = html.match(re);
    assert.ok(m, `index.html has no ${tag}`);
    assert.strictEqual(m[1], 'Corbel+', `${tag} is "${m[1]}", not Corbel+`);
  }
  const mf = JSON.parse(read(path.join(FRONTEND, 'public', 'manifest.webmanifest')));
  assert.strictEqual(mf.name, 'Corbel+', `manifest name is "${mf.name}"`);
  assert.strictEqual(mf.short_name, 'Corbel+', `manifest short_name is "${mf.short_name}"`);
});

check('4. the plus is full size on the baseline, never spelled out', () => {
  // "Corbel Plus" reads as a pricing tier above some cheaper Corbel. And a
  // superscript or <sup> plus is the same mistake set in type.
  const files = [...walk(path.join(FRONTEND, 'src'), ['.jsx', '.js', '.mjs']),
                 path.join(FRONTEND, 'index.html')];
  const hits = [];
  for (const f of files) {
    const body = stripComments(read(f));
    if (/Corbel[\s-]+Plus\b/i.test(body)) hits.push(`${path.relative(FRONTEND, f)}: spelled-out Plus`);
    if (/<sup>\s*\+\s*<\/sup>/.test(body)) hits.push(`${path.relative(FRONTEND, f)}: superscript plus`);
  }
  assert.deepStrictEqual(hits, [], hits.join('; '));
});

check('5. and code identifiers are left alone', () => {
  // The other half of the rule, asserted so a later sweep does not "fix" a
  // symbol and break an installed site. The plugin slug is the contract
  // WordPress installs against.
  const reg = read(path.join(__dirname, '..', 'src', 'services', 'wpPluginPackage.js'));
  assert.ok(/'october-marketing-intelligence'/.test(reg),
    'the WordPress plugin slug changed — every paired site updates by that slug');
  assert.ok(!/corbel\+/i.test(reg.replace(/Corbel\+/g, '')),
    'a plus reached a code identifier in the plugin registry');
});

check('6. the product chrome wears the product mark, not October\'s', () => {
  // /logo-black.gif is October Communications' animated mark: it spells
  // OCTOBER in its resting frame. It belongs on HomePage, which is October's
  // own public site, and nowhere a licensee sees. Caro should not log into
  // software wearing another agency's logo.
  for (const rel of ['src/components/Layout.jsx', 'src/pages/LoginPage.jsx']) {
    const body = stripComments(read(path.join(FRONTEND, rel)));
    assert.ok(!/logo-black|logo-yellow/.test(body),
      `${rel} shows October's mark in the product chrome`);
    assert.ok(/CorbelMark/.test(body), `${rel} does not render the Corbel mark`);
  }
});

check('7. and the mark in code still matches the one in docs/brand', () => {
  // Two copies of the same geometry drift. The numbers are a sequence, not
  // arbitrary: widths step by 82 per course and the end cut of 49 is that same
  // step scaled to one bar's height (82 * 68 / 114). A "tidied" number in one
  // copy and not the other is a silent divergence, and a cut changed without
  // the step would put the three ends back off a single line.
  const comp  = read(path.join(FRONTEND, 'src', 'components', 'CorbelMark.jsx'));
  const brand = read(path.join(__dirname, '..', '..', '..', '..', 'docs', 'brand', 'corbel-logomark.svg'));
  const pts = src => (src.match(/points="([^"]+)"/g) || [])
    .map(m => m.replace(/\s+/g, ' ').trim());
  assert.deepStrictEqual(pts(comp), pts(brand),
    'CorbelMark.jsx and docs/brand/corbel-logomark.svg have diverged');
  assert.strictEqual(pts(comp).length, 3, 'the mark is three courses');
  // Each course is a quadrilateral whose right edge slopes by the cut.
  for (const p of pts(comp)) {
    const xy = p.split(' ').map(v => v.split(',').map(Number));
    assert.strictEqual(xy.length, 4, `a course is not a quadrilateral: ${p}`);
    assert.strictEqual(xy[1][0] - xy[2][0], 49, `a course's end is not cut by 49: ${p}`);
  }
});

check('8. the installed icon is the Corbel icon, not October\'s', () => {
  const crypto = require('crypto');
  const sum = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
  const brandDir = path.join(__dirname, '..', '..', '..', '..', 'docs', 'brand');
  for (const size of [32, 180, 192, 512]) {
    assert.strictEqual(
      sum(path.join(FRONTEND, 'public', `icon-${size}.png`)),
      sum(path.join(brandDir, `corbel-icon-${size}.png`)),
      `public/icon-${size}.png is not docs/brand/corbel-icon-${size}.png`);
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
