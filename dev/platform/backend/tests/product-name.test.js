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

check('9. the WordPress plugin a client installs says Corbel+ too', () => {
  // This guard scanned dev/platform only, so it gave the rename a clean bill
  // while the plugin installed on every client site still called itself
  // "October Marketing Platform" in the plugin list and "October Marketing" in
  // the admin menu. That is the furthest-travelled surface there is: it lands
  // on sites belonging to a licensee's clients, where the word "October" is
  // simply the wrong agency.
  const PLUGIN = path.join(__dirname, '..', '..', '..', 'october-mi-wp');
  const files = walk(PLUGIN, ['.php']);
  assert.ok(files.length > 10, `expected to scan the plugin, found ${files.length} files`);

  // Only strings a person reads. PHP comments are history like any other.
  const stripPhp = src => src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*(\/\/|#).*$/gm, '');

  const hits = [];
  for (const f of files) {
    const body = stripPhp(read(f));
    for (const [re, label] of STALE) {
      if (re.test(body)) hits.push(`${path.relative(PLUGIN, f)}: ${label}`);
    }
  }
  assert.deepStrictEqual(hits, [], `stale product name in the plugin:\n  ${hits.join('\n  ')}`);

  // The header WordPress shows in the plugin list, and the menu label. These
  // are separate values and drifted apart once already.
  const main = read(path.join(PLUGIN, 'october-marketing-intelligence.php'));
  assert.match(main, /^ \* Plugin Name: Corbel\+$/m, 'the plugin header is not Corbel+');

  // And the identifiers installed sites depend on, which must NOT change:
  // renaming any of these breaks the self-updater on every paired site.
  assert.match(main, /^ \* Text Domain: october-mi$/m, 'the text domain moved');
  assert.ok(/OCTOBERMI_VERSION/.test(main), 'the version constant was renamed');
  assert.ok(fs.existsSync(path.join(PLUGIN, 'october-marketing-intelligence.php')),
    'the plugin entry file was renamed, which breaks updates on every site');

  // readme.txt is parsed by WP.org for the name and stable tag.
  const readme = read(path.join(PLUGIN, 'readme.txt'));
  assert.match(readme, /^=== Corbel\+ ===$/m, 'readme.txt does not name Corbel+');
  const [, headerV] = main.match(/^ \* Version: (\S+)$/m);
  const [, stableV] = readme.match(/^Stable tag: (\S+)$/m);
  const [, constV]  = main.match(/OCTOBERMI_VERSION', '([^']+)'/);
  assert.strictEqual(stableV, headerV, 'readme stable tag and plugin header disagree');
  assert.strictEqual(constV,  headerV, 'OCTOBERMI_VERSION and the plugin header disagree');
});

check('10. and no alert sends someone to a menu that no longer exists', () => {
  // The admin menu label and the alert copy that says "under <menu>, then
  // Settings" are different files. Rename one and the other sends a site owner
  // hunting for a menu item that is not there.
  const PLUGIN = path.join(__dirname, '..', '..', '..', 'october-mi-wp');
  const admin = read(path.join(PLUGIN, 'admin', 'class-octobermi-admin.php'));
  const menu = admin.match(/add_menu_page\(\s*__\(\s*'([^']+)'[\s\S]*?__\(\s*'([^']+)'/);
  assert.ok(menu, 'could not read the menu registration');
  const menuLabel = menu[2];
  assert.strictEqual(menuLabel, 'Corbel+', `the admin menu reads "${menuLabel}"`);

  for (const rel of [['modules', 'blog', 'class-octobermi-blog-alerts.php']]) {
    const body = read(path.join(PLUGIN, ...rel));
    for (const m of body.matchAll(/under ([A-Za-z+ ]+?), then Settings/g)) {
      assert.strictEqual(m[1], menuLabel,
        `${rel.join('/')} points at "${m[1]}" but the menu is "${menuLabel}"`);
    }
  }
});

check('11. every link the app hands out points at corbel.plus', () => {
  // corbel.plus became the canonical hostname on 2 Jan 2027. The box still
  // ANSWERS to platform.octobercomms.com and always will, because every
  // WordPress plugin already on a client site has that hostname written into
  // its settings. The two are not in tension: one is what we accept, the other
  // is what we hand out.
  //
  // This guards the handing-out half. These literals are the fallback when
  // PLATFORM_URL or PUBLIC_BASE_URL is unset, and they reach people — share
  // links, email footers, booking links, proposal links, opt-out links, the
  // open-calls and tender digests. A licensee's client clicking one should not
  // land on a hostname carrying another agency's name.
  //
  // Matched as a standalone quoted literal, which is what a fallback looks
  // like. User-Agent strings embed the URL inside a longer string and are
  // deliberately NOT caught: they advertise our crawler to third-party sites,
  // some of which allowlist by UA, so changing them is a separate decision
  // with its own blast radius. The JSON Schema $ids are likewise left alone —
  // a schema $id is an identifier, not a link, and changing it invalidates
  // every document already validated against it.
  const src = path.join(__dirname, '..', 'src');
  const offenders = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== 'node_modules') walk(full); continue; }
      if (!/\.(js|mjs|cjs)$/.test(e.name)) continue;
      fs.readFileSync(full, 'utf8').split('\n').forEach((line, i) => {
        if (/(['"`])https:\/\/platform\.octobercomms\.com\1/.test(line)) {
          offenders.push(`${path.relative(src, full)}:${i + 1}`);
        }
      });
    }
  })(src);
  assert.strictEqual(offenders.length, 0,
    `these hand out the old hostname as a fallback: ${offenders.join(', ')}. ` +
    "Use 'https://corbel.plus'. The box still answers to the old name, so " +
    'nothing breaks by accepting it — but nothing new should advertise it.');
});

check('12. and the app still recognises its own old hostname', () => {
  // The other half. Dropping platform.octobercomms.com from the own-domains
  // set would make our own historic email signature read as a third-party
  // contact: an auto-reply quotes the footer of the mail it answers, and mail
  // sent before 2 Jan 2027 carries the old name. The extractor would file it
  // as a new address for the recipient.
  const ooo = fs.readFileSync(path.join(__dirname, '..', 'src', 'services', 'oooExtract.js'), 'utf8');
  const m = ooo.match(/function ownDomains[\s\S]*?\n\}/);
  assert.ok(m, 'ownDomains() has moved — this guard needs repointing');
  for (const host of ['corbel.plus', 'platform.octobercomms.com']) {
    assert.ok(m[0].includes(`'${host}'`),
      `ownDomains() no longer lists ${host}, so our own footer quoted back at ` +
      'us would be extracted as a contact change');
  }
});

check('13. the Shopify app a merchant installs says Corbel+ too', () => {
  // Assertion 9 records that this guard scanned dev/platform only and so gave
  // the rename a clean bill while the WordPress plugin was still wrong. The
  // Shopify app was wrong in the same way and for the same reason: nothing
  // looked at it. Found 2 Jan 2027, with "Corbel" as the listed app name, one
  // card reading "securely to Corbel" and the very next paragraph reading
  // "October MI never writes to your store", and every URL in the config
  // pointing at omi.octobercomms.com, a host retired earlier that day.
  //
  // This is a merchant-facing surface: the name here appears in the Shopify
  // App Store listing and in the admin of a store that is not ours.
  const APP = path.join(__dirname, '..', '..', '..', 'october-mi-shopify');
  const files = walk(path.join(APP, 'app'), ['.jsx', '.js']);
  assert.ok(files.length > 5, `expected to scan the Shopify app, found ${files.length} files`);

  const hits = [];
  for (const f of files) {
    const body = stripComments(read(f));
    for (const [re, label] of STALE) {
      if (re.test(body)) hits.push(`${path.relative(APP, f)}: ${label}`);
    }
  }
  assert.deepStrictEqual(hits, [], `stale product name in the Shopify app:\n  ${hits.join('\n  ')}`);

  // The plus, in every string a merchant reads. X-Corbel-* request headers are
  // stripped first: those are parsed, not read, and keep the bare name.
  const bare = [];
  for (const f of files) {
    const body = stripComments(read(f)).replace(/X-Corbel-[\w-]+/g, '');
    if (/\bCorbel\b(?!\+)/.test(body)) bare.push(path.relative(APP, f));
  }
  assert.deepStrictEqual(bare, [],
    `these say "Corbel" without the plus in a string a merchant reads: ${bare.join(', ')}`);

  // "October" standing in for the product, which the STALE list cannot catch
  // because "October Communications" is a real company name and legitimate in
  // its own right. Seven of these were live: "your October dashboard", "your
  // October account", "Open your October dashboard". On a licensee's store
  // that is the wrong product AND the wrong agency, in front of their
  // merchant. The publisher field in package.json is the one place the agency
  // name belongs, and is not scanned here.
  //
  // One of the seven wrapped across a line break, so a per-line grep would
  // have missed it. This reads the whole file.
  const october = [];
  for (const f of files) {
    const body = stripComments(read(f));
    if (/\bOctober\b/.test(body)) october.push(path.relative(APP, f));
  }
  assert.deepStrictEqual(october, [],
    `these name October to a merchant, where the product is Corbel+ and the ` +
    `agency may not even be ours: ${october.join(', ')}`);

  // The listing name itself, which is the one a merchant sees before installing.
  const toml = read(path.join(APP, 'shopify.app.toml'));
  assert.match(toml, /^name = "Corbel\+"$/m, 'the Shopify app is not listed as Corbel+');

  // And no URL may point at a host we have retired. omi.octobercomms.com was
  // deleted on 2 Jan 2027; a config still naming it is an app that cannot load.
  assert.ok(!/omi\.octobercomms\.com/.test(toml),
    'the Shopify config still points at omi.octobercomms.com, which no longer resolves');

  // The identifier the platform authenticates this app by, which must NOT gain
  // a plus: the backend matches it byte for byte.
  const server = read(path.join(APP, 'app', 'utils', 'platform.server.js'));
  assert.ok(/"X-Corbel-Signature"/.test(server),
    'the signature header was renamed, which breaks pairing against the platform');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
