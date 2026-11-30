// Scoring a draft the way Yoast will, before it reaches WordPress.
//
// Daniel: "yoast often suggests lots of things to make it a better post - can
// you review the yoast seo guide? so what we build is hitting all of that."
//
// Every threshold below was read out of the shipped `yoastseo` package,
// version 3.7.0, not from a guide. Third-party write-ups disagreed with each
// other on paragraph length and subheading distribution, and two of them were
// wrong, so the numbers here carry the file they came from. If a future Yoast
// release moves one, the number moves here and nowhere else.
//
// Why reimplement rather than depend on `yoastseo`: this is not scoring for its
// own sake. The point is to hand the generator a list of specific, numeric
// failures it can rewrite against, so the article arrives green rather than
// arriving red with a report attached. For that we need the targets, not a
// replica of Yoast's own scoring curve. The package is also 45 dependencies of
// browser-oriented code for a job that is a few hundred lines of text
// measurement.

const TARGETS = {
  // scoring/assessments/seo/TextLengthAssessment.js
  // recommendedMinimum: 300, belowMinimum: 200, veryFarBelowMinimum: 100
  text: { good: 300, warn: 200, bad: 100 },

  // scoring/assessments/seo/MetaDescriptionLengthAssessment.js
  // recommendedMaximumLength: 120, maximumLength: 156
  // Yoast marks anything under 120 as too short and over 156 as too long, so
  // the green band is the gap between them.
  meta: { min: 120, max: 156 },

  // The SEO title is measured in pixels, not characters: PageTitleWidth has
  // minLength 400 and the widely-used maximum is 600. Characters are an
  // approximation of a pixel measurement, so this is deliberately conservative
  // rather than exact — the generator needs a target it can count.
  title: { minChars: 30, maxChars: 60 },

  // scoring/assessments/seo/KeyphraseLengthAssessment.js
  // recommendedMinimum: 1, recommendedMaximum: 4
  keyphraseWords: { min: 1, max: 4 },

  // scoring/assessments/readability/ParagraphTooLongAssessment.js
  // recommendedLength: 150, maximumRecommendedLength: 200
  paragraph: { good: 150, max: 200 },

  // scoring/assessments/readability/SubheadingDistributionTooLongAssessment.js
  // recommendedMaximumLength: 300, farTooMany: 350
  subheadingGap: { good: 300, max: 350 },

  // scoring/assessments/readability/SentenceLengthInTextAssessment.js
  // recommendedLength: 20, slightlyTooMany: 25, farTooMany: 30
  // i.e. a sentence over 20 words is "long", and more than 25% of sentences
  // being long is the orange boundary.
  sentence: { words: 20, pctWarn: 25, pctBad: 30 },

  // scoring/assessments/readability/TransitionWordsAssessment.js
  // calculateScoreFromPercentage: < 20 red, 20-30 orange, >= 30 green
  transitions: { good: 30, bad: 20 },

  // scoring/assessments/readability/PassiveVoiceAssessment.js
  // percentage <= 10 green, > 15 red
  passive: { good: 10, bad: 15 },

  // scoring/assessments/seo/ImageCountAssessment.js — recommendedCount: 1
  images: { min: 1 },

  // Links: Yoast wants at least one followed outbound link and at least one
  // internal link. There is no numeric threshold beyond presence.
  links: { outbound: 1, internal: 1 },
};

// Yoast's own transition-word list for English is long; this is the working
// subset that covers what appears in article prose. Under-counting is the safe
// direction: it makes the generator add more, and Yoast will then agree.
const TRANSITIONS = [
  'accordingly', 'additionally', 'afterward', 'also', 'although', 'as a result', 'because',
  'besides', 'but', 'by contrast', 'consequently', 'conversely', 'despite', 'equally',
  'even so', 'finally', 'first', 'for example', 'for instance', 'furthermore', 'hence',
  'however', 'in addition', 'in contrast', 'in fact', 'in other words', 'in particular',
  'in practice', 'indeed', 'instead', 'likewise', 'meanwhile', 'moreover', 'nevertheless',
  'nonetheless', 'on the other hand', 'otherwise', 'rather', 'second', 'similarly', 'since',
  'so', 'still', 'that said', 'then', 'therefore', 'though', 'thus', 'to be clear',
  'ultimately', 'what is more', 'whereas', 'while', 'yet',
];

// Passive detection: a form of "to be", optionally an adverb, then a past
// participle in the very next position.
//
// The first version tested for a suffix of ed/en/wn/ne/ght anywhere in the
// following 40 characters. Measured against ten hand-labelled sentences it got
// three wrong, all in the same direction: "en" matches "between", "ne" matches
// "line" and "nine", so "This is the difference between consent and refusal"
// and "The price is nine hundred pounds" both came back passive. Every article
// would have carried a passive-voice failure it could not fix, and the rewrite
// loop would have run on it every time, costing a model call an article
// forever.
//
// So: regular participles end in -ed, and the irregulars are a finite list
// rather than a suffix guess.
const BE = /\b(is|are|was|were|be|been|being|get|gets|got)\b/i;
const ADVERB = /^(also|already|being|been|now|still|then|just|often|usually|never|always|not|only|widely|commonly|rarely|generally|typically|largely|currently|recently|increasingly)$/i;
const IRREGULAR = new Set([
  'been', 'done', 'gone', 'given', 'taken', 'written', 'known', 'shown', 'seen', 'made',
  'built', 'sent', 'kept', 'held', 'left', 'told', 'brought', 'bought', 'caught', 'taught',
  'thought', 'found', 'paid', 'said', 'put', 'set', 'cut', 'let', 'read', 'lost', 'met',
  'won', 'run', 'begun', 'driven', 'chosen', 'broken', 'spoken', 'frozen', 'risen', 'fallen',
  'drawn', 'grown', 'thrown', 'blown', 'flown', 'worn', 'torn', 'born', 'borne', 'hidden',
  'beaten', 'eaten', 'forgotten', 'understood', 'withdrawn', 'overseen', 'undertaken',
]);

// Words that end in -ed and are not participles in practice. Without these,
// "is indeed", "is embedded" style phrasing reads as passive.
const NOT_PARTICIPLE = new Set(['indeed', 'need', 'speed', 'deed', 'exceed', 'proceed', 'embed', 'ahead', 'instead']);

function isParticiple(w) {
  const t = String(w || '').toLowerCase().replace(/[^a-z-]/g, '');
  if (!t || NOT_PARTICIPLE.has(t)) return false;
  // A compound takes its participle from the last segment: "hand-cut" is a
  // participle because "cut" is one.
  const last = t.includes('-') ? t.slice(t.lastIndexOf('-') + 1) : t;
  if (IRREGULAR.has(t) || IRREGULAR.has(last)) return true;
  return /[a-z]{3,}ed$/.test(t) || /[a-z]{3,}ed$/.test(last);
}

function isPassive(sentence) {
  const ws = String(sentence || '').split(/\s+/);
  for (let i = 0; i < ws.length; i++) {
    if (!BE.test(ws[i]) || !/^(is|are|was|were|be|been|being|get|gets|got)$/i.test(ws[i].replace(/[^a-z]/gi, ''))) continue;
    // The participle must be the next word, or the one after a single adverb.
    // "is proud of the slate line" was counted as passive purely because
    // "line" appeared within 40 characters of "is".
    let j = i + 1;
    if (ws[j] && ADVERB.test(ws[j].replace(/[^a-z]/gi, ''))) j += 1;
    if (ws[j] && isParticiple(ws[j])) return true;
  }
  return false;
}

function words(s) {
  return String(s || '').trim().split(/\s+/).filter(Boolean);
}

function stripMd(md) {
  return String(md || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~]/g, ' ');
}

function sentences(text) {
  return String(text || '')
    .split(/(?<=[.!?])\s+/)
    .map(s => s.trim())
    .filter(s => words(s).length > 2);
}

// Markdown blocks: headings keep their level, everything else is a paragraph.
function blocks(md) {
  const out = [];
  for (const raw of String(md || '').split(/\n{2,}/)) {
    const b = raw.trim();
    if (!b) continue;
    const h = b.match(/^(#{1,6})\s+(.*)$/);
    if (h) out.push({ type: 'heading', level: h[1].length, text: h[2].trim() });
    else out.push({ type: 'para', text: b });
  }
  return out;
}

function pct(n, total) {
  return total ? Math.round((n / total) * 1000) / 10 : 0;
}

// Does the keyphrase appear in this text? Loose on word order and endings,
// because "SEO for architects" should match "SEO for architecture practices"
// the way Yoast's own keyphrase matching does with its morphology forms.
function hasPhrase(text, keyphrase) {
  const hay = String(text || '').toLowerCase();
  const kw = words(String(keyphrase || '').toLowerCase()).filter(w => w.length > 2);
  if (!kw.length) return false;
  return kw.every(w => hay.includes(w.slice(0, Math.max(4, w.length - 2))));
}

const RESULT = (id, label, status, measured, fix) => ({ id, label, status, measured, fix });

/**
 * Score a draft against Yoast's checks.
 *
 * @param {object} d
 * @param {string} d.body_markdown
 * @param {string} d.title            the SEO title
 * @param {string} d.meta_description
 * @param {string} d.target_keyword   the keyphrase
 * @param {string} [d.slug]
 * @param {number} [d.imageCount]     images that will be on the page
 * @returns {{score: number, checks: Array, failures: Array}}
 */
function score(d) {
  const md = d.body_markdown || '';
  const plain = stripMd(md);
  const all = words(plain);
  const bl = blocks(md);
  const paras = bl.filter(b => b.type === 'para');
  const headings = bl.filter(b => b.type === 'heading');
  const subs = headings.filter(h => h.level >= 2);
  const sents = sentences(plain);
  const kw = d.target_keyword || '';
  const checks = [];

  // ── length ────────────────────────────────────────────────────────────────
  checks.push(RESULT('text_length', 'Text length',
    all.length >= TARGETS.text.good ? 'good' : all.length >= TARGETS.text.warn ? 'warn' : 'bad',
    `${all.length} words`,
    `Write at least ${TARGETS.text.good} words.`));

  // ── the keyphrase ─────────────────────────────────────────────────────────
  const kwWords = words(kw).length;
  checks.push(RESULT('keyphrase_length', 'Keyphrase length',
    kwWords >= TARGETS.keyphraseWords.min && kwWords <= TARGETS.keyphraseWords.max ? 'good' : 'warn',
    `${kwWords} words`,
    `Use a keyphrase of ${TARGETS.keyphraseWords.min} to ${TARGETS.keyphraseWords.max} content words.`));

  const firstPara = paras[0]?.text || '';
  checks.push(RESULT('keyphrase_intro', 'Keyphrase in the introduction',
    hasPhrase(firstPara, kw) ? 'good' : 'bad',
    hasPhrase(firstPara, kw) ? 'present' : 'absent',
    'Use the keyphrase in the first paragraph.'));

  const subsWithKw = subs.filter(h => hasPhrase(h.text, kw)).length;
  checks.push(RESULT('keyphrase_subheadings', 'Keyphrase in subheadings',
    subs.length === 0 ? 'bad' : subsWithKw > 0 ? 'good' : 'warn',
    `${subsWithKw} of ${subs.length}`,
    'Use the keyphrase, or a close variant, in at least one H2 or H3.'));

  checks.push(RESULT('keyphrase_title', 'Keyphrase in the SEO title',
    hasPhrase(d.title, kw) ? 'good' : 'bad',
    hasPhrase(d.title, kw) ? 'present' : 'absent',
    'Put the keyphrase in the title, near the beginning.'));

  checks.push(RESULT('keyphrase_meta', 'Keyphrase in the meta description',
    hasPhrase(d.meta_description, kw) ? 'good' : 'bad',
    hasPhrase(d.meta_description, kw) ? 'present' : 'absent',
    'Use the keyphrase in the meta description.'));

  if (d.slug != null) {
    checks.push(RESULT('keyphrase_slug', 'Keyphrase in the slug',
      hasPhrase(String(d.slug).replace(/-/g, ' '), kw) ? 'good' : 'warn',
      d.slug || '(none)',
      'Put the keyphrase in the URL slug.'));
  }

  // Distribution: Yoast wants the keyphrase spread through the text rather
  // than clustered at the top. Thirds is a reasonable proxy for its own
  // sliding-window measure.
  const third = Math.ceil(all.length / 3) || 1;
  const parts = [all.slice(0, third), all.slice(third, third * 2), all.slice(third * 2)];
  const partsWithKw = parts.filter(p => hasPhrase(p.join(' '), kw)).length;
  checks.push(RESULT('keyphrase_distribution', 'Keyphrase distribution',
    partsWithKw === 3 ? 'good' : partsWithKw === 2 ? 'warn' : 'bad',
    `${partsWithKw} of 3 sections`,
    'Mention the topic in every third of the article, not only at the top.'));

  // ── title and meta ────────────────────────────────────────────────────────
  const titleLen = String(d.title || '').length;
  checks.push(RESULT('title_width', 'SEO title length',
    titleLen >= TARGETS.title.minChars && titleLen <= TARGETS.title.maxChars ? 'good' : 'warn',
    `${titleLen} characters`,
    `Keep the title between ${TARGETS.title.minChars} and ${TARGETS.title.maxChars} characters.`));

  const metaLen = String(d.meta_description || '').length;
  checks.push(RESULT('meta_length', 'Meta description length',
    metaLen >= TARGETS.meta.min && metaLen <= TARGETS.meta.max ? 'good' : 'bad',
    `${metaLen} characters`,
    `Write a meta description of ${TARGETS.meta.min} to ${TARGETS.meta.max} characters.`));

  // ── structure ─────────────────────────────────────────────────────────────
  const h1s = headings.filter(h => h.level === 1).length;
  checks.push(RESULT('single_h1', 'One H1',
    h1s === 1 ? 'good' : 'bad',
    `${h1s} H1s`,
    'Use exactly one H1, which is the article title.'));

  // Words between subheadings. The gap before the first subheading counts: a
  // 600-word preamble is exactly what this check exists to catch.
  let worst = 0;
  let run = 0;
  for (const b of bl) {
    if (b.type === 'heading' && b.level >= 2) { worst = Math.max(worst, run); run = 0; }
    else run += words(b.text).length;
  }
  worst = Math.max(worst, run);
  checks.push(RESULT('subheading_distribution', 'Subheading distribution',
    worst <= TARGETS.subheadingGap.good ? 'good' : worst <= TARGETS.subheadingGap.max ? 'warn' : 'bad',
    `${worst} words without a subheading`,
    `Add a subheading at least every ${TARGETS.subheadingGap.good} words.`));

  const longParas = paras.filter(p => words(p.text).length > TARGETS.paragraph.good);
  checks.push(RESULT('paragraph_length', 'Paragraph length',
    longParas.length === 0 ? 'good'
      : paras.filter(p => words(p.text).length > TARGETS.paragraph.max).length ? 'bad' : 'warn',
    `${longParas.length} over ${TARGETS.paragraph.good} words`,
    `Keep paragraphs under ${TARGETS.paragraph.good} words.`));

  // ── readability ───────────────────────────────────────────────────────────
  const longSents = sents.filter(s => words(s).length > TARGETS.sentence.words).length;
  const longPct = pct(longSents, sents.length);
  checks.push(RESULT('sentence_length', 'Sentence length',
    longPct <= TARGETS.sentence.pctWarn ? 'good' : longPct <= TARGETS.sentence.pctBad ? 'warn' : 'bad',
    `${longPct}% over ${TARGETS.sentence.words} words`,
    `Keep sentences over ${TARGETS.sentence.words} words under ${TARGETS.sentence.pctWarn}% of the text.`));

  const withTransition = sents.filter(s => {
    const low = ' ' + s.toLowerCase() + ' ';
    return TRANSITIONS.some(t => low.includes(' ' + t + ' ') || low.includes(' ' + t + ','));
  }).length;
  const transPct = pct(withTransition, sents.length);
  checks.push(RESULT('transition_words', 'Transition words',
    transPct >= TARGETS.transitions.good ? 'good' : transPct >= TARGETS.transitions.bad ? 'warn' : 'bad',
    `${transPct}% of sentences`,
    `Use a linking word in at least ${TARGETS.transitions.good}% of sentences.`));

  const passiveSents = sents.filter(isPassive).length;
  const passivePct = pct(passiveSents, sents.length);
  checks.push(RESULT('passive_voice', 'Passive voice',
    passivePct <= TARGETS.passive.good ? 'good' : passivePct <= TARGETS.passive.bad ? 'warn' : 'bad',
    `${passivePct}% of sentences`,
    `Keep passive constructions under ${TARGETS.passive.good}% of sentences.`));

  // Three sentences in a row opening with the same word.
  let repeats = 0;
  for (let i = 2; i < sents.length; i++) {
    const w = s => (words(s)[0] || '').toLowerCase();
    if (w(sents[i]) && w(sents[i]) === w(sents[i - 1]) && w(sents[i]) === w(sents[i - 2])) repeats++;
  }
  checks.push(RESULT('sentence_beginnings', 'Sentence beginnings',
    repeats === 0 ? 'good' : 'warn',
    `${repeats} run(s) of three`,
    'Do not start three sentences in a row with the same word.'));

  // ── links and images ──────────────────────────────────────────────────────
  const links = [...md.matchAll(/\[[^\]]*\]\(([^)\s]+)/g)].map(m => m[1]);
  const outbound = links.filter(h => /^https?:\/\//i.test(h)).length;
  const internal = links.filter(h => h.startsWith('/') || h.startsWith('#')).length;
  checks.push(RESULT('outbound_links', 'Outbound links',
    outbound >= TARGETS.links.outbound ? 'good' : 'bad',
    `${outbound}`,
    'Link out to at least one authoritative source.'));
  checks.push(RESULT('internal_links', 'Internal links',
    internal >= TARGETS.links.internal ? 'good' : 'bad',
    `${internal}`,
    'Link to at least one other page on the site.'));

  const imageCount = d.imageCount != null
    ? d.imageCount
    : [...md.matchAll(/!\[[^\]]*\]\([^)]*\)/g)].length;
  checks.push(RESULT('images', 'Images',
    imageCount >= TARGETS.images.min ? 'good' : 'bad',
    `${imageCount}`,
    'Include at least one image.'));

  const good = checks.filter(c => c.status === 'good').length;
  return {
    score: Math.round((good / checks.length) * 100),
    checks,
    // What the generator is handed to rewrite against. Only the real failures:
    // a rewrite prompt carrying twenty instructions, eighteen of which are
    // already satisfied, produces a worse article than one carrying two.
    failures: checks.filter(c => c.status === 'bad'),
    warnings: checks.filter(c => c.status === 'warn'),
  };
}

/** The failures as instructions, for a rewrite prompt. */
function fixList(result) {
  return [...result.failures, ...result.warnings]
    .map(c => `- ${c.label} (${c.measured}): ${c.fix}`)
    .join('\n');
}

module.exports = { score, fixList, TARGETS, _internals: { blocks, sentences, hasPhrase, stripMd, TRANSITIONS, isPassive, isParticiple } };
