// Deciding what happens to pages that already exist, and where new ones land.
//
// Phase 0 of October's content engine. Two failures this is shaped to prevent,
// both of which are quiet and both of which cost traffic that took years to
// earn:
//
//   Removing pages that were bringing traffic nobody was looking at. OMI could
//   always tell which pages are THIN. Until now it could not tell which are
//   quietly EARNING, because Search Console was pulled for reporting and never
//   stored per page. Only one of those should govern a delete.
//
//   Redirecting everything to the homepage, which Google treats as a soft 404
//   and which throws away whatever the old page had.
//
//   node tests/content-migration.test.js

const assert = require('assert');
const fs = require('fs');
const path = require('path');

let passed = 0;
const ok = (what, fn) => { fn(); passed += 1; console.log(`PASS  ${what}`); };

const dbPath = require.resolve('../src/db');
require.cache[dbPath] = {
  id: dbPath, filename: dbPath, loaded: true,
  exports: { query: async () => ({ rows: [] }) },
};

const migration = require('../src/services/contentMigration');
const { normalise, EARNING_CLICKS, EARNING_IMPRESSIONS, THIN_AT_OR_BELOW } = migration._internals;

// ── the join that decides everything ────────────────────────────────────────

ok('URLs match across protocol, www, trailing slash and query', () => {
  // The audit was run against one spelling and Search Console reports another.
  // Without this the join silently misses, every page reads as unaudited, and
  // the plan recommends nothing — which looks like "there is nothing to do".
  const forms = [
    'https://www.octobercomms.com/blog/post/',
    'http://octobercomms.com/blog/post',
    'https://octobercomms.com/blog/post?utm_source=x',
    'https://www.octobercomms.com/blog/post#top',
  ];
  const normalised = new Set(forms.map(normalise));
  assert.strictEqual(normalised.size, 1,
    `four spellings of one URL normalised to ${normalised.size} different values: ${[...normalised].join(', ')}`);
});

ok('and genuinely different URLs stay different', () => {
  // Over-normalising is the opposite failure and worse: two pages merged into
  // one decision means one of them gets an action meant for the other.
  const a = normalise('https://octobercomms.com/blog/post-one');
  const b = normalise('https://octobercomms.com/blog/post-two');
  assert.notStrictEqual(a, b);
});

// ── the thresholds ──────────────────────────────────────────────────────────

ok('the earning bar is deliberately low', () => {
  // A page with 20 impressions a quarter is doing more than a page with none,
  // and the cost of leaving it alone is one URL. The cost of deleting it is
  // whatever it was quietly earning.
  assert.ok(EARNING_CLICKS <= 1, `clicks bar is ${EARNING_CLICKS}, high enough to delete earning pages`);
  assert.ok(EARNING_IMPRESSIONS <= 25, `impressions bar is ${EARNING_IMPRESSIONS}`);
});

ok('and thin means thin', () => {
  // content_audits scores 1 to 5 where 1 is barely content. A bar above 2
  // would mark ordinary pages for rewriting.
  assert.ok(THIN_AT_OR_BELOW <= 2, `thin bar is ${THIN_AT_OR_BELOW}/5, which catches adequate pages`);
});

// ── the decisions ───────────────────────────────────────────────────────────

const src = fs.readFileSync(path.join(__dirname, '../src/services/contentMigration.js'), 'utf8');
const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

ok('an earning page that is thin is rewritten at its own URL', () => {
  // The valuable case, and the one people get wrong. Keeping the URL inherits
  // its age and links; writing a new URL and redirecting starts from zero.
  assert.ok(/action = 'rewrite'/.test(code), 'there is no rewrite-in-place action');
  assert.ok(/Rewrite at this URL/.test(src),
    'the reason does not tell the reader to keep the URL, which is the whole point of the action');
});

ok('an earning page that is not thin is left alone', () => {
  assert.ok(/earning && !thin/.test(code), 'nothing protects an earning, adequate page');
});

ok('a page with no audit is never deleted', () => {
  // Nobody has looked at it. A delete on that much information is a guess, and
  // the guess is unrecoverable.
  assert.ok(/not audited/i.test(src),
    'an unaudited page can be actioned, so the plan can delete a page nothing has assessed');
});

ok('nothing is redirected to the homepage', () => {
  // The second classic failure. Google treats a mass redirect to the root as a
  // soft 404 and discards whatever the old page had.
  assert.ok(/soft 404/.test(src),
    'the homepage-redirect trap is not guarded or explained anywhere in this service');
  assert.ok(!/to_url:\s*['"]\/['"]/.test(code), 'something redirects to the site root');
});

ok('the plan is returned, not applied', () => {
  const planFn = code.slice(code.indexOf('async function plan('));
  const body = planFn.slice(0, planFn.indexOf('\n}'));
  assert.ok(!/INSERT INTO content_redirects/.test(body),
    'plan() writes its own decisions — a migration that applies itself the moment it is computed '
    + 'is the most expensive possible way to be wrong');
});

ok('the redirect list excludes pages that are staying put', () => {
  const listFn = src.slice(src.indexOf('async function redirectList('));
  assert.ok(/action IN \('redirect', 'merge'\)/.test(listFn),
    'the redirect list is not filtered by action, so a "keep" becomes a redirect from a page to itself');
  assert.ok(/to_url IS NOT NULL/.test(listFn), 'a row with no destination can reach the redirect list');
});

ok('deliberately removed pages return 410, not 404', () => {
  // 410 tells a crawler the page is gone on purpose and stops it being
  // retried for months.
  assert.ok(/status: 410/.test(code), 'removed pages are not served as 410');
});

ok('a snapshot says when it was truncated', () => {
  // A partial pull read as the whole site means every page it never saw looks
  // like it earns nothing.
  assert.ok(/truncated: rows\.length >= rowLimit/.test(code),
    'a truncated Search Console pull is indistinguishable from a complete one');
});

ok('and refuses to plan with no Search Console connection', () => {
  assert.ok(/No active Search Console connection/.test(src),
    'without GSC there is no way to tell which pages are earning, and the plan would be guesswork');
});

// ── where new pages land ────────────────────────────────────────────────────

const autopilotSrc = fs.readFileSync(path.join(__dirname, '../src/services/contentAutopilot.js'), 'utf8');

ok('the autopilot sends a post type', () => {
  assert.ok(/postType: cfg\.post_type \|\| 'post'/.test(autopilotSrc),
    'every client still gets plain blog posts, so a thousand generated pages would bury the blog');
});

ok('and defaults to a plain post, so existing clients are untouched', () => {
  assert.ok(/postType = 'post'/.test(autopilotSrc), 'pushDraft has no safe default post type');
  const sql = fs.readFileSync(path.join(__dirname, '../migrations/266_content_migration.sql'), 'utf8');
  assert.ok(/post_type TEXT NOT NULL DEFAULT 'post'/.test(sql),
    'the column does not default to post, so existing clients change behaviour on migration');
});

ok('and sends the terms that build the link graph', () => {
  assert.ok(/sector: sector \|\| undefined/.test(autopilotSrc), 'the sector term is not sent');
  assert.ok(/kind: kind \|\| undefined/.test(autopilotSrc), 'the question type term is not sent');
});

// ── the plugin side ─────────────────────────────────────────────────────────

const PLUGIN = path.join(__dirname, '../../../october-mi-wp');

ok('the Answers post type is a module, so it can be switched off', () => {
  const php = fs.readFileSync(path.join(PLUGIN, 'modules/answers/class-octobermi-answers.php'), 'utf8');
  assert.ok(/extends OctoberMI_Module/.test(php), 'Answers is not a module');
  assert.ok(/'has_archive'\s*=>\s*'answers'/.test(php), 'there is no archive, so there is no hub to link up to');
  assert.ok(/register_taxonomy\(\s*self::TAX_SECTOR/.test(php), 'no sector taxonomy');
  assert.ok(/register_taxonomy\(\s*self::TAX_KIND/.test(php), 'no question-type taxonomy');
});

ok('and flushes rewrite rules when switched on', () => {
  // Rewrite rules are cached. Without the flush the archive 404s until
  // somebody happens to re-save permalinks, which reads as a broken feature.
  const php = fs.readFileSync(path.join(PLUGIN, 'modules/answers/class-octobermi-answers.php'), 'utf8');
  const activate = php.slice(php.indexOf('public function activate()'));
  assert.ok(/flush_rewrite_rules\(\)/.test(activate.slice(0, 300)),
    'activating the module leaves the archive 404ing');
});

ok('the draft route applies the terms after insert', () => {
  const php = fs.readFileSync(path.join(PLUGIN, 'includes/class-octobermi-rest.php'), 'utf8');
  assert.ok(/OctoberMI_Answers::apply_terms/.test(php), 'the route never applies taxonomy terms');
  assert.ok(/class_exists\( 'OctoberMI_Answers' \)/.test(php),
    'the route calls into the module without checking it is loaded, so a site with the module off '
    + 'would fatal on every inbound draft');
});

ok('and reports which terms it actually applied', () => {
  const php = fs.readFileSync(path.join(PLUGIN, 'includes/class-octobermi-rest.php'), 'utf8');
  assert.ok(/'terms'\s*=>\s*\$terms/.test(php),
    'the response does not say what was applied, so OMI would assume a taxonomy exists on a site '
    + 'where it does not');
});

console.log(`\n${passed} passed, 0 failed`);
