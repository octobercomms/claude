// What shape of page the autopilot writes.
//
// Until now it wrote one thing: a guide. Daniel, after reading where search is
// going in 2026: "High-volume, generic 'what is' posts" are what is dying, and
// "Product-tied and comparison topics ... content that helps users evaluate
// options, solve specific problems, or move toward a decision" is what still
// works.
//
// So the queue carries a page type, and the type changes what gets written.
// A comparison page and a guide are different documents with different
// structures, and a prompt that says "write a blog post" produces a guide every
// time whatever the keyword says.
//
// `requires` is the part that matters commercially. Every type here except the
// guide demands concrete figures. Vague pages were the complaint: an answer
// engine quotes the page that states a number and skips the one that says
// "costs vary depending on your requirements".

const TYPES = {
  guide: {
    key: 'guide',
    label: 'Guide',
    // Still worth writing, despite the "informational content is dead" line.
    // Citations come from explanatory pages that other people reference, and a
    // site of nothing but sales pages is never cited by anything. The rule is
    // fewer and deeper, with something in them nobody else has.
    intent: 'informational',
    words: 1200,
    structure: [
      'Open with the single most useful fact, not a definition.',
      'Answer the core question inside the first 100 words, so an engine can lift it.',
      'Then go deeper than a summary can: process, exceptions, what goes wrong.',
    ],
    requires: [
      'At least one specific, checkable fact: a figure, a date, a standard, a named body.',
      'One opinionated take the client would actually defend.',
    ],
  },

  comparison: {
    key: 'comparison',
    label: 'Comparison (X vs Y)',
    intent: 'commercial',
    words: 1400,
    structure: [
      'State the honest answer in the first paragraph: which one suits whom.',
      'A comparison table of the real differences, not a feature list.',
      'A section for each option covering when it is the right choice.',
      'Close with the decision rule, in one sentence.',
    ],
    requires: [
      'A table. An engine asked to compare two things quotes a table before prose.',
      'Concrete figures on both sides: cost, timescale, or a measurable outcome.',
      'At least one case where the OTHER option wins. A comparison with no losses '
        + 'for the client reads as an advert and will be treated as one.',
    ],
  },

  alternative: {
    key: 'alternative',
    label: 'Alternatives to X',
    intent: 'commercial',
    words: 1300,
    structure: [
      'Say plainly why somebody is looking for an alternative.',
      'Cover each alternative on its own terms, with what it is good at.',
      'Be specific about who each one suits.',
    ],
    requires: [
      'Real named alternatives, including ones that are not the client.',
      'A figure for each: price band, timescale, or scale of project it suits.',
      'No disparagement. State what each is good at before what it is not.',
    ],
  },

  service: {
    key: 'service',
    label: 'Service page (X for Y)',
    intent: 'commercial',
    words: 900,
    structure: [
      'Lead with the outcome the buyer wants, not the service name.',
      'What is actually delivered, as a list a buyer could check off.',
      'Who it suits, and who it does not.',
      'What happens next, as a concrete step.',
    ],
    requires: [
      'A price band or a stated reason there cannot be one. "Contact us for pricing" '
        + 'is the thing this page type exists to replace.',
      'A timescale from enquiry to delivery.',
      'What is NOT included.',
    ],
  },

  cost: {
    key: 'cost',
    label: 'Cost / pricing',
    intent: 'commercial',
    words: 1100,
    structure: [
      'The number, or the range, in the first paragraph. Not after six paragraphs of context.',
      'What moves it up and what moves it down.',
      'A worked example with real figures.',
      'What the figure excludes.',
    ],
    requires: [
      'Actual numbers in pounds, with the year they apply to.',
      'A table of ranges by project type or size.',
      'An honest statement of what would make it cost more.',
    ],
  },

  case_study: {
    key: 'case_study',
    label: 'Case study',
    intent: 'commercial',
    words: 1000,
    structure: [
      'The result first, with the figure.',
      'The situation before, in specifics.',
      'What was actually done, in enough detail to be checkable.',
      'What it cost and how long it took.',
    ],
    requires: [
      'Before-and-after numbers. A case study without them is a testimonial.',
      'The timescale.',
      'One thing that did not work, or was harder than expected.',
    ],
  },
};

const DEFAULT_TYPE = 'guide';

function get(key) {
  return TYPES[String(key || '').toLowerCase()] || TYPES[DEFAULT_TYPE];
}

function keys() {
  return Object.keys(TYPES);
}

/**
 * The type-specific part of a draft prompt.
 *
 * Returned as its own block rather than merged into the brief, so the brief
 * stays what the strategist wrote and this stays what the page type demands.
 */
function promptFor(key) {
  const t = get(key);
  return `PAGE TYPE: ${t.label}
This is not a general blog post. Write it as a ${t.label.toLowerCase()}.

Structure:
${t.structure.map(s => `- ${s}`).join('\n')}

This page is not finished without:
${t.requires.map(s => `- ${s}`).join('\n')}

Target length: about ${t.words} words.`;
}

/**
 * Which page type a topic cluster should become.
 *
 * Derived rather than asked for. keywordClusters already classifies intent as
 * informational / navigational / commercial / transactional, and the specific
 * commercial types are visible in the keyword itself: "x vs y" is a comparison
 * whatever a model says about it. A second model call to produce a second
 * taxonomy would cost money to be less reliable than a regular expression.
 *
 * @param {{primary_keyword?: string, label?: string, intent?: string}} cluster
 */
function pageTypeFor(cluster) {
  const kw = `${cluster?.primary_keyword || ''} ${cluster?.label || ''}`.toLowerCase();

  // Checked before intent, because a model regularly files "x vs y" as
  // informational and it is the most commercial page on the list.
  if (/\bvs\.?\b|\bversus\b|\bcompared? (to|with)\b|\bor\b.*\bwhich\b/.test(kw)) return 'comparison';
  if (/\balternatives?\b|\binstead of\b|\bcompetitors?\b/.test(kw)) return 'alternative';
  if (/\bcosts?\b|\bpricing\b|\bprices?\b|\bfees?\b|\bhow much\b|\bbudget\b|£|\brates?\b/.test(kw)) return 'cost';
  if (/\bcase study\b|\bresults?\b.*\bclient\b/.test(kw)) return 'case_study';

  const intent = String(cluster?.intent || '').toLowerCase();
  if (intent === 'transactional') return 'service';
  if (intent === 'commercial') {
    // "best x for y", "x services", "x agency" are service pages. A commercial
    // keyword that is none of the above is still a decision-stage page, not a
    // guide, which is the whole point of the change.
    return 'service';
  }
  return DEFAULT_TYPE;
}

module.exports = { TYPES, DEFAULT_TYPE, get, keys, promptFor, pageTypeFor };
