// Writing to Yoast's checks, and the page types that decide what gets written.
//
// Daniel: "yoast often suggests lots of things to make it a better post ... so
// what we build is hitting all of that."
//
// The thresholds in yoastScore.js were read out of the shipped `yoastseo`
// package, version 3.7.0, because three third-party guides disagreed with each
// other and two of them were wrong. This file pins those numbers so they
// cannot drift quietly, and pins the two places that must agree with them: the
// scorer and the writing prompt. A prompt that asks for 200-word paragraphs
// while the scorer demands 150 produces an article that fails its own brief,
// then burns a rewrite call every single time.
//
//   node tests/yoast-scoring.test.js

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const yoast = require('../src/services/yoastScore');
const pageTypes = require('../src/services/pageTypes');

let passed = 0;
const ok = (what, fn) => { fn(); passed += 1; console.log(`PASS  ${what}`); };
const SRC = f => fs.readFileSync(path.join(__dirname, '../src', f), 'utf8');

// ── the thresholds, as read from yoastseo 3.7.0 ─────────────────────────────

ok('the thresholds are the ones Yoast actually ships', () => {
  const T = yoast.TARGETS;
  // Each of these was read from the named file in yoastseo@3.7.0. If Yoast
  // changes one, this fails and the number is updated here, in one place.
  assert.strictEqual(T.text.good, 300, 'TextLengthAssessment recommendedMinimum');
  assert.strictEqual(T.text.warn, 200, 'TextLengthAssessment belowMinimum');
  assert.strictEqual(T.meta.max, 156, 'MetaDescriptionLengthAssessment maximumLength');
  assert.strictEqual(T.meta.min, 120, 'MetaDescriptionLengthAssessment recommendedMaximumLength');
  assert.strictEqual(T.paragraph.good, 150, 'ParagraphTooLongAssessment recommendedLength');
  assert.strictEqual(T.paragraph.max, 200, 'ParagraphTooLongAssessment maximumRecommendedLength');
  assert.strictEqual(T.subheadingGap.good, 300, 'SubheadingDistributionTooLong recommendedMaximumLength');
  assert.strictEqual(T.sentence.words, 20, 'SentenceLengthInText recommendedLength');
  assert.strictEqual(T.sentence.pctWarn, 25, 'SentenceLengthInText slightlyTooMany');
  assert.strictEqual(T.transitions.good, 30, 'TransitionWords green boundary');
  assert.strictEqual(T.transitions.bad, 20, 'TransitionWords red boundary');
  assert.strictEqual(T.passive.good, 10, 'PassiveVoice green boundary');
  assert.strictEqual(T.keyphraseWords.max, 4, 'KeyphraseLength recommendedMaximum');
});

ok('the writing prompt is built from those same numbers', () => {
  // The prompt must not carry its own copy. Two numbers for one rule drift,
  // and the article then fails a check it was told to satisfy.
  const src = SRC('services/contentDraft.js');
  const brief = src.slice(src.indexOf('function yoastBrief'), src.indexOf('async function generateDraft'));
  assert.ok(/yoastScore\.TARGETS/.test(brief) || /const T = yoastScore\.TARGETS/.test(brief),
    'the prompt does not read the thresholds from yoastScore');
  for (const literal of ['300 words', '150 words', '156 characters', '30%']) {
    assert.ok(!brief.includes(literal),
      `the prompt hard-codes "${literal}" instead of interpolating the target, so it can disagree `
      + 'with the scorer that grades it');
  }
});

// ── it tells a bad article from a good one ──────────────────────────────────

const BAD = {
  title: 'Thoughts',
  meta_description: 'Some thoughts.',
  target_keyword: 'conservation rooflights',
  slug: 'thoughts',
  body_markdown: '# Thoughts\n\n'
    + 'The roof was replaced by the contractor and the windows were fitted by the installer. '.repeat(14),
};

const GOOD = {
  title: 'Conservation rooflights: what listed buildings allow',
  meta_description: 'Conservation rooflights are tightly controlled on listed buildings. '
    + 'Here is what councils accept, what they refuse, and what it costs to get right.',
  target_keyword: 'conservation rooflights',
  slug: 'conservation-rooflights-listed-buildings',
  imageCount: 1,
  body_markdown: `# Conservation rooflights and what listed buildings allow

Conservation rooflights sit flush with the slate, and that detail decides most planning outcomes. However, rules vary by council, so it pays to know the pattern first. See [Historic England](https://historicengland.org.uk) and our [roof survey page](/roof-survey).

## Why specifiers choose conservation rooflights

Because the frame sits below the slate line, the roof reads as original from the street. Therefore officers treat it as a like-for-like repair. In practice that is the difference between consent in six weeks and a refusal.

## What councils refuse

Moreover, a standard unit stands proud of the slate by 40mm. As a result it casts a shadow line an officer can see from the pavement. In contrast, a conservation unit sits within 8mm.

## What conservation rooflights cost

Typically one unit runs £450 to £900 supplied, and fitting adds £300 to £600. Although cheaper units exist, they rarely carry the slim frame that wins consent.

## Getting it through first time

Finally, submit the section detail with the application. Because officers want the upstand height, a drawing answers the question before they ask it.`,
};

ok('a thin, passive, link-free article scores badly', () => {
  const r = yoast.score(BAD);
  assert.ok(r.score < 40, `scored ${r.score}, which is not a fail`);
  const failed = r.failures.map(f => f.id);
  for (const id of ['keyphrase_intro', 'meta_length', 'outbound_links', 'internal_links', 'passive_voice']) {
    assert.ok(failed.includes(id), `${id} was not flagged on an article that plainly fails it`);
  }
});

ok('and a well-formed one scores well', () => {
  const r = yoast.score(GOOD);
  assert.ok(r.score >= 75, `scored ${r.score}: ${r.failures.map(f => `${f.label} (${f.measured})`).join(', ')}`);
});

ok('the two are far apart', () => {
  // A scorer that returns similar numbers for both is worse than none: it
  // would send every article through a rewrite, or none of them.
  const gap = yoast.score(GOOD).score - yoast.score(BAD).score;
  assert.ok(gap >= 40, `only ${gap} points between a good article and a bad one`);
});

// ── the passive detector, against hand-labelled sentences ───────────────────

ok('passive voice is detected without false positives', () => {
  // The first version tested for a suffix of ed/en/wn/ne/ght anywhere in the
  // next 40 characters. It called "This is the difference between consent and
  // refusal" passive, because "between" ends in "en", and "The price is nine
  // hundred pounds", because "nine" ends in "ne". Every article would have
  // carried an unfixable failure and paid for a rewrite pass forever.
  const { isPassive } = yoast._internals;
  const cases = [
    ['The roof was replaced by the contractor.', true],
    ['The windows were fitted last year.', true],
    ['The detail is shown on the drawing.', true],
    ['Consent is often refused on listed roofs.', true],
    ['The slates were hand-cut.', true],
    ['It casts a shadow line that an officer can see.', false],
    ['This is the difference between consent and refusal.', false],
    ['A standard rooflight is proud of the slate line.', false],
    ['The price is nine hundred pounds.', false],
    ['The survey is indeed thorough.', false],
    ['There is one detail that matters.', false],
  ];
  const wrong = cases.filter(([s, want]) => isPassive(s) !== want).map(([s]) => s);
  assert.deepStrictEqual(wrong, [], `misclassified: ${wrong.join(' | ')}`);
});

// ── page types ──────────────────────────────────────────────────────────────

ok('a comparison keyword becomes a comparison page', () => {
  // Checked before intent on purpose: a model routinely files "x vs y" as
  // informational, and it is the most commercial page on the list.
  for (const kw of ['conservation rooflights vs standard', 'velux versus fakro', 'zinc compared to lead']) {
    assert.strictEqual(pageTypes.pageTypeFor({ primary_keyword: kw, intent: 'informational' }), 'comparison', kw);
  }
});

ok('cost and alternative keywords are recognised', () => {
  assert.strictEqual(pageTypes.pageTypeFor({ primary_keyword: 'how much does an architect cost' }), 'cost');
  assert.strictEqual(pageTypes.pageTypeFor({ primary_keyword: 'riba fees 2026' }), 'cost');
  assert.strictEqual(pageTypes.pageTypeFor({ primary_keyword: 'alternatives to velux' }), 'alternative');
});

ok('a commercial keyword never becomes a guide', () => {
  // The change this was built for. A commercial query answered with a general
  // blog post is the page that is losing clicks.
  assert.strictEqual(pageTypes.pageTypeFor({ primary_keyword: 'architecture pr agency london', intent: 'commercial' }), 'service');
  assert.strictEqual(pageTypes.pageTypeFor({ primary_keyword: 'book a roof survey', intent: 'transactional' }), 'service');
});

ok('and a genuinely informational one still does', () => {
  assert.strictEqual(pageTypes.pageTypeFor({ primary_keyword: 'what is a conservation rooflight', intent: 'informational' }), 'guide');
});

ok('every commercial type demands a concrete figure', () => {
  // The single highest-yield item in the 2026 advice, and the one thing that
  // separates a page an answer engine quotes from one it skips.
  for (const key of ['comparison', 'alternative', 'service', 'cost', 'case_study']) {
    const t = pageTypes.get(key);
    const text = t.requires.join(' ').toLowerCase();
    assert.ok(/figure|number|price|cost|timescale|£/.test(text),
      `the ${key} page type does not require any concrete figure, which is what makes it quotable`);
  }
});

ok('the comparison type refuses to be an advert', () => {
  const t = pageTypes.get('comparison');
  assert.ok(/other option wins/i.test(t.requires.join(' ')),
    'a comparison page with no case where the competitor wins reads as an advert and is treated as one');
});

ok('an unknown type falls back rather than throwing', () => {
  // page_type comes from a database column with a default, and an older row or
  // a hand-edited one must not stop the autopilot for that client.
  assert.strictEqual(pageTypes.get('nonsense').key, 'guide');
  assert.strictEqual(pageTypes.get(null).key, 'guide');
  assert.ok(pageTypes.promptFor('nonsense').includes('Guide'));
});

// ── the gate ────────────────────────────────────────────────────────────────

const autopilotSrc = fs.readFileSync(path.join(__dirname, '../src/services/contentAutopilot.js'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

ok('every article is scored before it is pushed', () => {
  const i = autopilotSrc.indexOf('scoreAndMend(saved)');
  const j = autopilotSrc.indexOf('pushDraft(');
  assert.ok(i > 0, 'nothing scores the draft');
  assert.ok(i < j, 'the draft is pushed to WordPress before it is scored');
});

ok('it is rewritten at most once', () => {
  // Each pass is a model call on an unattended schedule. A loop here is how a
  // job nobody is watching spends a month of budget on one article that was
  // never going to go green.
  const fn = autopilotSrc.slice(autopilotSrc.indexOf('async function scoreAndMend'));
  const body = fn.slice(0, fn.indexOf('\n}'));
  assert.ok(!/\bwhile\s*\(|\bfor\s*\(/.test(body),
    'scoreAndMend contains a loop, so a draft that never goes green is rewritten forever');
  assert.strictEqual((body.match(/reviseDraft/g) || []).length, 1,
    'more than one revision call in the mend pass');
});

ok('a failed rewrite does not lose the article', () => {
  const fn = autopilotSrc.slice(autopilotSrc.indexOf('async function scoreAndMend'));
  assert.ok(/catch/.test(fn.slice(0, fn.indexOf('\n}'))),
    'a revision that throws takes the whole article with it, and the first draft was perfectly '
    + 'publishable');
});

ok('the image check is not failed by an image added later', () => {
  // The hero is generated after scoring. Without this the image check fails on
  // every single article, for a reason that is about to stop being true, and
  // every article pays for a rewrite it does not need.
  assert.ok(/imageCount: 1/.test(autopilotSrc),
    'scoring does not account for the hero image that is added after it');
});

ok('both checks feed one rewrite, not two', () => {
  const fn = autopilotSrc.slice(autopilotSrc.indexOf('async function scoreAndMend'));
  assert.ok(/citationStructure\.scorePage/.test(fn), 'the citation-structure check is not run');
  assert.ok(/citationFixes/.test(fn), 'the citation failures are not carried into the rewrite');
  assert.strictEqual((fn.slice(0, fn.indexOf('\n}')).match(/reviseDraft/g) || []).length, 1,
    'two separate rewrite passes, which costs twice and lets them fight each other');
});

ok('the scores are stored even when the article still falls short', () => {
  const fn = autopilotSrc.slice(autopilotSrc.indexOf('async function scoreAndMend'));
  assert.ok(/UPDATE content_drafts SET yoast_score/.test(fn), 'the score is never written down');
  const body = fn.slice(0, fn.indexOf('\n}'));
  const updateAt = body.indexOf('UPDATE content_drafts SET yoast_score');
  const ifAt = body.lastIndexOf('if (', updateAt);
  assert.ok(ifAt === -1 || body.slice(ifAt, updateAt).includes('}'),
    'the score is only stored on some branch, so an article that failed is the one with no score');
});

console.log(`\n${passed} passed, 0 failed`);
