// Original research from Corbel's own cross-client data.
//
// The one piece of 2026 search advice nobody can copy: publish a figure that
// exists nowhere else. Corbel holds site audits, AI visibility runs and rank
// history across every client it runs, so "we audited N UK architecture and
// design practice websites" is a true sentence with a query behind it.
//
// Two things here can go badly wrong and both are silent.
//
// A figure computed from four clients is neither a benchmark nor anonymous:
// anyone who knows roughly how many clients there are can work out whose site
// scored 31. The floor has to withhold the metric, not publish it with a
// caveat, because the number is still on the page and the number is what gets
// quoted.
//
// And a research note is the one thing October publishes where a single
// invented figure costs the whole asset its credibility. The prompt telling
// the model not to invent is not a safeguard; reading the finished text back
// and finding them is.
//
//   node tests/benchmark-study.test.js

const assert = require('assert');
const fs = require('fs');
const path = require('path');

let passed = 0;
const ok = (what, fn) => { fn(); passed += 1; console.log(`PASS  ${what}`); };

// No database here: every query is stubbed, because what is being tested is
// the sample-size rule and the figure check, not Postgres.
const dbPath = require.resolve('../src/db');
const dbStub = { query: async () => ({ rows: [] }) };
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: dbStub };

const study = require('../src/services/benchmarkStudy');
const { metric } = study._internals;

// ── the sample floor ────────────────────────────────────────────────────────

ok('a figure under the floor is not publishable', () => {
  const m = metric({
    id: 'x', label: 'Sites scoring under 50', value: 71.4, unit: '%',
    sample: study.MIN_SAMPLE - 1, basis: 'most recent audit per site', claim: '71.4% of sites scored under 50.',
  });
  assert.strictEqual(m.publishable, false,
    `a figure from ${study.MIN_SAMPLE - 1} sites is publishable, and it should not be: it is `
    + 'reverse-engineerable into individual clients');
});

ok('and at the floor it is', () => {
  const m = metric({ id: 'x', label: 'x', value: 71.4, sample: study.MIN_SAMPLE, basis: 'b', claim: 'c' });
  assert.strictEqual(m.publishable, true);
});

ok('a metric with no value is never publishable, whatever the sample', () => {
  // An empty query returns a large sample and a null value. Without this a
  // study would publish "null% of sites".
  const m = metric({ id: 'x', label: 'x', value: null, sample: 500, basis: 'b', claim: null });
  assert.strictEqual(m.publishable, false);
});

ok('the floor is a real number, not zero', () => {
  assert.ok(study.MIN_SAMPLE >= 10,
    `the minimum sample is ${study.MIN_SAMPLE}, which is low enough that a percentage identifies clients`);
});

// ── the study refuses to be thin ────────────────────────────────────────────

(async () => {
  let refused = null;
  try { await study.buildStudy({ sector: 'UK architecture' }); }
  catch (e) { refused = e; }

  ok('with no data it refuses rather than writing a study about nothing', () => {
    // Every stubbed query returns no rows, so nothing reaches the floor.
    assert.ok(refused, 'a study was produced from an empty database');
    assert.strictEqual(refused.status, 400);
    assert.ok(/sample/i.test(refused.message), `refused with "${refused.message}"`);
    assert.ok(/at least two/i.test(refused.message),
      'the refusal does not say how many figures a study needs');
  });

  ok('and the refusal says which figures were short, and by how much', () => {
    // So the answer is "run more audits", not "go and find another statistic".
    assert.ok(Array.isArray(refused.withheld), 'the refusal carries no detail');
    for (const w of refused.withheld) {
      assert.ok('label' in w && 'sample' in w, `withheld entry missing label or sample: ${JSON.stringify(w)}`);
    }
  });

  // ── the figure check ──────────────────────────────────────────────────────

  const publishable = [
    { value: 71.4, sample: 18, unit: '%', basis: 'most recent completed audit per site',
      label: 'Sites scoring under 50', claim: '71.4% of sites scored under 50 out of 100.' },
    { value: 42, sample: 18, unit: '%', basis: 'brands with at least five tracked prompts',
      label: 'Brands never named by an answer engine',
      claim: '42% of brands were never named by an answer engine.' },
  ];
  const v = md => study.verifyFigures(md, publishable);

  ok('exact figures pass', () => {
    const r = v('We audited 18 sites. 71.4% scored under 50, and 42% of brands were never named.');
    assert.ok(r.ok, `flagged ${r.invented.join(', ')} / ${r.worded.join(', ')}`);
  });

  ok('a threshold Corbel defined is not treated as invented', () => {
    // "scoring under 50" is the metric's own definition. The first version of
    // this check did not read the label or the claim, so every study failed
    // verification on its own first sentence.
    const r = v('71.4% of the sites we audited scored under 50 out of 100.');
    assert.ok(r.ok, `flagged ${r.invented.join(', ')} from the metric's own wording`);
  });

  ok('a rounded restatement is caught', () => {
    const r = v('71.4% scored under 50. In other words, around 70% of the sector is failing.');
    assert.ok(!r.ok);
    assert.ok(r.invented.includes('70'), `invented=${r.invented.join(', ')}`);
  });

  ok('an illustrative figure nobody measured is caught', () => {
    const r = v('42% of brands were never named. A typical practice loses 25 enquiries a year.');
    assert.ok(!r.ok);
    assert.ok(r.invented.includes('25'));
  });

  ok('a proportion written as words is caught', () => {
    // No digit-based check sees this, and "nearly three quarters" beside a
    // 71.4% is a rounder claim than the query supports.
    const r = v('71.4% scored under 50, which is nearly three quarters of the sector.');
    assert.ok(!r.ok, 'a worded proportion passed');
    assert.ok(r.worded.includes('three quarters'), `worded=${r.worded.join(', ')}`);
    assert.deepStrictEqual(r.invented, [],
      'it was caught as an invented digit rather than as a worded proportion, which means the '
      + 'worded check is not what caught it');
  });

  ok('a year is not a claim', () => {
    assert.ok(v('We audited 18 sites in 2026. 42% were never named.').ok);
  });

  ok('and a small integer in prose is not either', () => {
    assert.ok(v('18 sites. There are 3 reasons this matters. 42% were never named.').ok);
  });

  // ── no client is nameable ─────────────────────────────────────────────────

  ok('no query returns a client name or a domain', () => {
    // The whole asset depends on being aggregate. A name or a domain in a
    // result set is one careless template literal away from the published page.
    const src = fs.readFileSync(path.join(__dirname, '../src/services/benchmarkStudy.js'), 'utf8');
    const queries = [...src.matchAll(/pool\.query\(\s*`([^`]+)`/g)].map(m => m[1]);
    assert.ok(queries.length >= 4, `only ${queries.length} queries found — the parse is wrong`);
    for (const q of queries) {
      assert.ok(!/\bc\.name\b|\bclients\.name\b|\bdomain\b/i.test(q),
        `a query selects a client name or domain:\n${q.trim().slice(0, 160)}`);
      assert.ok(/COUNT|AVG|MEDIAN|DISTINCT ON|percentile/i.test(q),
        `a query returns rows rather than an aggregate:\n${q.trim().slice(0, 160)}`);
    }
  });

  ok('client_id is only ever counted, never returned for naming', () => {
    const src = fs.readFileSync(path.join(__dirname, '../src/services/benchmarkStudy.js'), 'utf8');
    // client_id appears in grouping and counting, which is fine. What must not
    // happen is a client_id reaching the returned metric.
    const returned = [...src.matchAll(/claim:\s*`([^`]*)`/g)].map(m => m[1]);
    for (const c of returned) {
      assert.ok(!/client_id|\$\{r\.client/i.test(c), `a claim interpolates a client: ${c}`);
    }
  });

  // ── the routes ────────────────────────────────────────────────────────────

  ok('research is agency-only, not client-scoped', () => {
    // There is no clientId in these paths for the router's client guard to
    // check, and a read-only client login must never see an aggregate across
    // other agencies' clients.
    const router = require('../src/routes/seoSuite');
    const research = router.stack.filter(l => l.route && /research/.test(l.route.path));
    assert.ok(research.length >= 2, `only ${research.length} research routes registered`);
    for (const l of research) {
      assert.ok(l.route.stack.map(h => h.name).includes('agencyOnly'),
        `${l.route.path} is not agency-only, so a client login can read cross-client aggregates`);
    }
  });

  console.log(`\n${passed} passed, 0 failed`);
})().catch(e => { console.error(e); process.exit(1); });
