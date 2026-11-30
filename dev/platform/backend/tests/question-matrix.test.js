// The question matrix, the knowledge base, and the rate.
//
// This is the machinery behind October's own content engine: questions people
// actually ask, multiplied by the sectors October serves, answered with figures
// October will publish and nobody else will.
//
// The property that keeps it on the right side of the line is narrow and easy
// to lose. Only questions whose answer genuinely changes by sector may be
// multiplied. "Where do architects advertise" and "where do furniture brands
// advertise" are different answers. "What are the five main marketing
// strategies" is the same answer whoever asks, and writing it once per sector
// produces six near-identical pages — which is the scaled content abuse case,
// and the thing this whole design exists to avoid.
//
// Nothing about a thin set looks wrong at generation time. Every page reads
// fine on its own. It only shows up in aggregate, which is why it is asserted
// here rather than left to review.
//
//   node tests/question-matrix.test.js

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

const matrix = require('../src/services/questionMatrix');
const knowledge = require('../src/services/contentKnowledge');
const autopilot = require('../src/services/contentAutopilot');

const SECTORS = ['architects', 'interior designers', 'furniture brands',
                 'hospitality design', 'retail', 'cultural'];

// ── only sector-sensitive questions multiply ────────────────────────────────

ok('a question whose answer differs by sector becomes one row per sector', () => {
  const rows = matrix.expand(
    [{ question: 'Where do they advertise?', kind: 'channel', sector_sensitive: true }], SECTORS);
  assert.strictEqual(rows.length, SECTORS.length);
  assert.deepStrictEqual([...new Set(rows.map(r => r.sector))].sort(), [...SECTORS].sort());
});

ok('and one whose answer does not is written once', () => {
  // The assertion the whole design rests on. Multiply this and you have six
  // pages saying the same thing, which is the pattern Google enforces against.
  const rows = matrix.expand(
    [{ question: 'What are the 5 main marketing strategies?', kind: 'general', sector_sensitive: false }],
    SECTORS);
  assert.strictEqual(rows.length, 1,
    `a universal question produced ${rows.length} rows — six near-identical pages is the thin set `
    + 'this exists to prevent');
  assert.strictEqual(rows[0].sector, null);
});

ok('a mixed set expands asymmetrically', () => {
  // 4 sensitive + 3 universal across 6 sectors is 27, not 42.
  const classified = [
    { question: 'Where do they advertise?', kind: 'channel', sector_sensitive: true },
    { question: 'How to get clients?', kind: 'symptom', sector_sensitive: true },
    { question: 'What does PR cost?', kind: 'cost', sector_sensitive: true },
    { question: 'PR vs paid ads?', kind: 'comparison', sector_sensitive: true },
    { question: 'What are the 5 main marketing strategies?', kind: 'general', sector_sensitive: false },
    { question: 'What is the 3-3-3 rule?', kind: 'general', sector_sensitive: false },
    { question: 'Is AI replacing architects?', kind: 'general', sector_sensitive: false },
  ];
  const rows = matrix.expand(classified, SECTORS);
  assert.strictEqual(rows.length, 4 * SECTORS.length + 3, `got ${rows.length}, expected 27`);
});

ok('an unclassifiable question is never multiplied', () => {
  // classify() falls back to general + not sensitive when the model returns
  // nothing usable. The fallback has to be the safe direction: one page, not
  // six, because a parse failure must not quietly produce a thin set.
  const rows = matrix.expand([{ question: 'Something odd?', kind: 'general', sector_sensitive: undefined }], SECTORS);
  assert.strictEqual(rows.length, 1);
});

// ── revenue-weighted order ──────────────────────────────────────────────────

ok('cost and symptom pages are written before the broad set', () => {
  // Somebody searching "why has my practice stopped getting enquiries" is a
  // lead. The broad informational set is students and other agencies. Writing
  // the broad set first means a year before anything converts, and no way to
  // tell whether it was going to.
  const rows = matrix.expand([
    { question: 'What are the 5 main marketing strategies?', kind: 'general', sector_sensitive: false },
    { question: 'Why have enquiries stopped?', kind: 'symptom', sector_sensitive: false },
    { question: 'What does PR cost?', kind: 'cost', sector_sensitive: false },
  ], SECTORS);
  assert.deepStrictEqual(rows.map(r => r.kind), ['cost', 'symptom', 'general']);
});

ok('the order is stable between runs', () => {
  const input = [
    { question: 'B question', kind: 'cost', sector_sensitive: true },
    { question: 'A question', kind: 'cost', sector_sensitive: true },
  ];
  const a = matrix.expand(input, SECTORS).map(matrix.titleFor);
  const b = matrix.expand(input, SECTORS).map(matrix.titleFor);
  assert.deepStrictEqual(a, b, 'two expansions of the same input disagree, so re-running duplicates work');
});

// ── titles ──────────────────────────────────────────────────────────────────

ok('a title does not repeat a sector the question already names', () => {
  assert.strictEqual(
    matrix.titleFor({ question: 'Where do architects advertise?', sector: 'architects' }),
    'Where do architects advertise?',
    'the title reads "Where do architects advertise? (architects)"');
});

ok('and does name it when the question does not', () => {
  assert.ok(/furniture brands/.test(
    matrix.titleFor({ question: 'How to get clients?', sector: 'furniture brands' })));
});

ok('every question kind maps to a page type that exists', () => {
  const pageTypes = require('../src/services/pageTypes');
  for (const [kind, type] of Object.entries(matrix.PAGE_TYPE)) {
    assert.strictEqual(pageTypes.get(type).key, type,
      `question kind "${kind}" maps to page type "${type}", which pageTypes does not define`);
  }
  for (const kind of Object.keys(matrix.PRIORITY)) {
    assert.ok(matrix.PAGE_TYPE[kind], `kind "${kind}" has a priority but no page type`);
  }
});

// ── the knowledge base ──────────────────────────────────────────────────────

const FACTS = [
  { kind: 'fee', fact: 'A retained PR programme for a small practice runs £2,000 to £3,500 a month.', year: 2026 },
  { kind: 'timeline', fact: 'Enquiry to first published coverage is 8 to 14 weeks.', year: null },
  { kind: 'opinion', fact: 'Practices that publish fees get fewer, better enquiries.', year: null },
];

ok('facts reach the prompt with their year attached', () => {
  // A 2026 fee band on a page read in 2028 is worse than no figure. The page
  // can only say "as at 2026" if the year travels with the fact.
  const out = knowledge.renderForPrompt(FACTS);
  assert.ok(out.includes('£2,000 to £3,500'));
  assert.ok(/as at 2026/.test(out), 'the year is not in the rendered prompt');
});

ok('and the prompt forbids inventing a figure', () => {
  // The whole value is that the numbers are real. A model given three figures
  // will otherwise happily produce a fourth that reads like the others.
  const out = knowledge.renderForPrompt(FACTS);
  assert.ok(/Never round one, never\s*\n?\s*average two, never produce a figure that is not in this list/.test(out),
    'nothing stops the model producing a figure that was never given to it');
});

ok('and tells it not to hedge the opinions back into "it depends"', () => {
  assert.ok(/it depends/.test(knowledge.renderForPrompt(FACTS)),
    'the instruction against hedging is gone, which is the thing that makes these pages '
    + 'different from every other agency answering the same question');
});

ok('no facts renders to nothing, not to an empty heading', () => {
  // An empty "WHAT WE ACTUALLY KNOW" block in the prompt invites the model to
  // fill it.
  assert.strictEqual(knowledge.renderForPrompt([]), '');
  assert.strictEqual(knowledge.renderForPrompt(null), '');
});

ok('the writer loads facts for the page\'s own sector', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/services/contentDraft.js'), 'utf8');
  assert.ok(/contentKnowledge\.forSector\(clientId, sector\)/.test(src),
    'the draft generator does not scope facts to the sector, so an architecture page can quote '
    + "a furniture brand's fee band");
  assert.ok(/sector = null/.test(src), 'generateDraft does not accept a sector');
});

ok('and the autopilot passes the queued row\'s sector through', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/services/contentAutopilot.js'), 'utf8');
  assert.ok(/sector: topic\.sector/.test(src),
    'the sector never reaches the writer, so every page gets the universal facts only');
});

// ── the rate ────────────────────────────────────────────────────────────────

const MON = new Date('2026-11-30T08:00:00Z');
const TUE = new Date('2026-12-01T08:00:00Z');

ok('a daily client runs on consecutive days', () => {
  assert.strictEqual(autopilot.isDue(
    { enabled: true, cadence: 'daily', day_of_week: 1, last_run_at: '2026-11-29T07:10:00Z' }, MON), true);
});

ok('but not twice in one day', () => {
  // The cron fires every morning. Without the same-day check a daily client is
  // written on every tick.
  assert.strictEqual(autopilot.isDue(
    { enabled: true, cadence: 'daily', day_of_week: 1, last_run_at: '2026-11-30T07:10:00Z' }, MON), false);
});

ok('and daily ignores the weekday', () => {
  // Checking one would mean "daily" quietly meant weekly, which looks like a
  // broken cron rather than a logic error.
  assert.strictEqual(autopilot.isDue(
    { enabled: true, cadence: 'daily', day_of_week: 1, last_run_at: '2026-11-29T07:10:00Z' }, TUE), true);
});

ok('weekly still honours its weekday', () => {
  assert.strictEqual(autopilot.isDue(
    { enabled: true, cadence: 'weekly', day_of_week: 1, last_run_at: null }, TUE), false);
  assert.strictEqual(autopilot.isDue(
    { enabled: true, cadence: 'weekly', day_of_week: 1, last_run_at: null }, MON), true);
});

ok('a run can write enough articles to hit 30 to 50 a week', () => {
  // The old cap was 5, which was a guess from when this only fed a client blog.
  assert.strictEqual(autopilot.runSize({ daily_cap: 40 }), 40);
  assert.ok(autopilot._internals.MAX_PER_RUN >= 50,
    `the ceiling is ${autopilot._internals.MAX_PER_RUN}, which cannot reach the target rate`);
});

ok('and is still bounded', () => {
  // Unbounded would mean one misconfigured client could spend a month of
  // budget in a morning. The per-article budget check is the real gate, but a
  // ceiling stops the loop being started at all.
  assert.strictEqual(autopilot.runSize({ daily_cap: 100000 }), autopilot._internals.MAX_PER_RUN);
  assert.strictEqual(autopilot.runSize({}), 1);
  assert.strictEqual(autopilot.runSize({ posts_per_run: 3 }), 3);
});

console.log(`\n${passed} passed, 0 failed`);
