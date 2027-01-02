// Original research, from data Corbel already holds.
//
// The one piece of 2026 search advice that nobody can copy: publish a figure
// that exists nowhere else, and both Google and the answer engines have to
// cite you for it. The usual suggestion is to survey fifty people. Corbel does
// not need to. It already holds, across every client it runs: site audits and
// their issues, AI visibility runs (whether a brand is named when a real
// question is put to an answer engine), rank history, and press coverage
// outcomes.
//
// "We audited N UK architecture and design practice websites" becomes a true
// sentence with a query behind it.
//
// THE RULE THIS FILE EXISTS TO ENFORCE. A figure computed from four clients is
// not a benchmark and it is not anonymous: anyone who knows the client list can
// work out whose site scored 31. Every metric carries its sample size, and a
// metric below the floor is withheld from the study rather than published with
// a caveat. A caveat is not a defence — the number is still on the page, and it
// is the number that gets quoted.

const pool = require('../db');
const claude = require('./claude');

// Below this, a figure is not published. Twelve is not a statistical threshold;
// it is the point at which a percentage stops being reverse-engineerable into
// individual clients by someone who knows roughly how many there are.
const MIN_SAMPLE = 12;

// How far back a metric looks. Anything older describes a web that has changed.
const WINDOW_DAYS = 365;

function pct(n, d) {
  return d ? Math.round((n / d) * 1000) / 10 : null;
}

function metric({ id, label, value, unit, sample, basis, claim }) {
  return {
    id, label, value, unit, sample, basis,
    // The sentence as it would appear. Written here rather than by the model,
    // so the number in the prose is the number from the query.
    claim: value == null ? null : claim,
    publishable: sample >= MIN_SAMPLE && value != null,
  };
}

/** Of the sites Corbel has audited, how healthy are they? */
async function siteHealth() {
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (client_id) client_id, score
       FROM site_audits
      WHERE status = 'complete' AND score IS NOT NULL
        AND completed_at > NOW() - INTERVAL '${WINDOW_DAYS} days'
      ORDER BY client_id, completed_at DESC`
  );
  const scores = rows.map(r => Number(r.score)).filter(Number.isFinite).sort((a, b) => a - b);
  if (!scores.length) return [metric({ id: 'site_score_median', label: 'Median site health score', value: null, sample: 0 })];
  const median = scores[Math.floor(scores.length / 2)];
  const under50 = scores.filter(s => s < 50).length;
  return [
    metric({
      id: 'site_score_median', label: 'Median site health score', value: median, unit: '/100',
      sample: scores.length, basis: 'most recent completed audit per site',
      claim: `The median site scored ${median} out of 100 on a technical audit.`,
    }),
    metric({
      id: 'site_score_under_50', label: 'Sites scoring under 50', value: pct(under50, scores.length), unit: '%',
      sample: scores.length, basis: 'most recent completed audit per site',
      claim: `${pct(under50, scores.length)}% of sites scored under 50 out of 100.`,
    }),
  ];
}

/** The technical faults that actually turn up, ranked. */
async function commonIssues() {
  const { rows } = await pool.query(
    `WITH latest AS (
       SELECT DISTINCT ON (client_id) id, client_id
         FROM site_audits
        WHERE status = 'complete' AND completed_at > NOW() - INTERVAL '${WINDOW_DAYS} days'
        ORDER BY client_id, completed_at DESC
     )
     SELECT i.category,
            COUNT(DISTINCT i.client_id)::int AS sites,
            (SELECT COUNT(*)::int FROM latest) AS total_sites
       FROM site_audit_issues i
       JOIN latest l ON l.id = i.audit_id
      WHERE i.severity IN ('high', 'critical')
      GROUP BY i.category
      ORDER BY sites DESC
      LIMIT 5`
  );
  const total = rows[0]?.total_sites || 0;
  return rows.map(r => metric({
    id: `issue_${r.category}`,
    label: `Sites with a serious ${String(r.category).replace(/_/g, ' ')} fault`,
    value: pct(r.sites, total), unit: '%', sample: total,
    basis: 'high or critical issues on the most recent audit per site',
    claim: `${pct(r.sites, total)}% of sites had at least one serious ${String(r.category).replace(/_/g, ' ')} fault.`,
  }));
}

/**
 * The 2026 figure: when somebody asks an answer engine a real question in this
 * sector, how often is the brand named at all?
 */
async function answerEngineVisibility() {
  const { rows } = await pool.query(
    `SELECT client_id,
            COUNT(*)::int AS runs,
            COUNT(*) FILTER (WHERE brand_mentioned)::int AS mentions
       FROM ai_visibility_runs
      WHERE created_at > NOW() - INTERVAL '${WINDOW_DAYS} days'
      GROUP BY client_id
      HAVING COUNT(*) >= 5`
  );
  if (!rows.length) {
    return [metric({ id: 'ae_never_named', label: 'Brands never named by an answer engine', value: null, sample: 0 })];
  }
  const never = rows.filter(r => r.mentions === 0).length;
  const totalRuns = rows.reduce((s, r) => s + r.runs, 0);
  const totalMentions = rows.reduce((s, r) => s + r.mentions, 0);
  return [
    metric({
      id: 'ae_never_named', label: 'Brands never named by an answer engine',
      value: pct(never, rows.length), unit: '%', sample: rows.length,
      basis: 'brands with at least five tracked prompts',
      claim: `${pct(never, rows.length)}% of brands were never named by an answer engine, `
        + 'across every question tracked for them.',
    }),
    metric({
      id: 'ae_mention_rate', label: 'Share of questions naming the brand',
      value: pct(totalMentions, totalRuns), unit: '%', sample: rows.length,
      basis: `${totalRuns} tracked questions`,
      claim: `Across ${totalRuns} tracked questions, a brand was named in ${pct(totalMentions, totalRuns)}% of answers.`,
    }),
  ];
}

/** How tracked keywords actually rank. */
async function rankReality() {
  const { rows } = await pool.query(
    `WITH latest AS (
       SELECT DISTINCT ON (h.keyword_id) k.client_id, h.position
         FROM seo_rank_history h
         JOIN seo_keywords k ON k.id = h.keyword_id
        WHERE h.checked_at > NOW() - INTERVAL '90 days'
        ORDER BY h.keyword_id, h.checked_at DESC
     )
     SELECT COUNT(DISTINCT client_id)::int AS sites,
            COUNT(*)::int AS keywords,
            COUNT(*) FILTER (WHERE position IS NOT NULL AND position <= 10)::int AS top10,
            COUNT(*) FILTER (WHERE position IS NULL OR position > 100)::int AS unranked
       FROM latest`
  );
  const r = rows[0];
  if (!r || !r.keywords) return [metric({ id: 'rank_top10', label: 'Keywords in the top ten', value: null, sample: 0 })];
  return [
    metric({
      id: 'rank_top10', label: 'Tracked keywords in the top ten', value: pct(r.top10, r.keywords), unit: '%',
      sample: r.sites, basis: `${r.keywords} tracked keywords across ${r.sites} sites`,
      claim: `Only ${pct(r.top10, r.keywords)}% of tracked keywords sat in the top ten.`,
    }),
    metric({
      id: 'rank_unranked', label: 'Keywords outside the top hundred', value: pct(r.unranked, r.keywords), unit: '%',
      sample: r.sites, basis: `${r.keywords} tracked keywords across ${r.sites} sites`,
      claim: `${pct(r.unranked, r.keywords)}% of tracked keywords did not rank in the top hundred at all.`,
    }),
  ];
}

/**
 * Every metric, with its sample size and whether it may be published.
 *
 * Returns the unpublishable ones too. A metric four clients short of the floor
 * is worth seeing, because the answer is to wait rather than to go looking for
 * a different statistic.
 */
async function collect() {
  const groups = await Promise.allSettled([
    siteHealth(), commonIssues(), answerEngineVisibility(), rankReality(),
  ]);
  const metrics = [];
  const failed = [];
  for (const g of groups) {
    if (g.status === 'fulfilled') metrics.push(...g.value);
    else failed.push(g.reason?.message || 'a query failed');
  }
  return {
    metrics,
    publishable: metrics.filter(m => m.publishable),
    withheld: metrics.filter(m => !m.publishable),
    min_sample: MIN_SAMPLE,
    failed,
  };
}

/**
 * Draft the study.
 *
 * The model is given the computed figures and told it may not produce any
 * others. That instruction is not a safeguard on its own — the check that
 * matters is `verifyFigures` below, which reads the finished text back and
 * finds numbers that did not come from the data.
 */
async function buildStudy({ sector = 'UK architecture and design', clientId = null } = {}) {
  const data = await collect();
  if (data.publishable.length < 2) {
    const e = new Error(
      `Only ${data.publishable.length} figure(s) have reached a sample of ${MIN_SAMPLE}. `
      + 'A study needs at least two. Run more site audits and AI visibility prompts first.'
    );
    e.status = 400;
    e.withheld = data.withheld.map(m => ({ label: m.label, sample: m.sample }));
    throw e;
  }

  const figures = data.publishable
    .map(m => `- ${m.claim} (n=${m.sample}; ${m.basis})`)
    .join('\n');

  const body = await claude.callClaude({
    feature: 'content_draft',
    clientId,
    max_tokens: 4000,
    system: 'You write short research notes for a marketing agency. British English. '
      + 'You state findings plainly and you never estimate, round, extrapolate or illustrate '
      + 'with a number you were not given.',
    user: `Write a research note for ${sector}, from the findings below.

THE FINDINGS. These are the only numbers that exist. Use them exactly as written.
${figures}

Rules:
- Every number in your text must be one of the numbers above, to the same precision.
- Do not add an illustrative figure, a rounded version, a projection, or a
  "roughly" restatement of one of these.
- Where you want a number you do not have, describe the finding in words instead.
- Say what the sample is, in the opening, in plain words.
- No conclusion inviting the reader to get in touch. This is a research note.

Structure: a title, a one-paragraph summary of what was measured, then one
short section per finding saying what it is and why it matters, then a short
method note saying what the data is and what it is not.

Return markdown.`,
  });

  // Verify, and give it one chance to correct itself.
  //
  // The prompt asking for no invented figures is not the safeguard. A model
  // told to use only the numbers given will still write "nearly three
  // quarters" beside a 71.4%, and that is a rounder claim than the query
  // supports. This reads the finished text back and finds them.
  let markdown = body.trim();
  let check = verifyFigures(markdown, data.publishable);

  if (!check.ok) {
    const complaint = [
      check.invented.length
        ? 'These numbers are in your text and are not in the data: ' + check.invented.join(', ')
          + '. Remove them, or replace them with a figure from the findings.'
        : '',
      check.worded.length
        ? 'These phrases restate a figure as a rounder proportion: ' + check.worded.join(', ')
          + '. Use the exact figure instead.'
        : '',
    ].filter(Boolean).join('\n');

    try {
      markdown = (await claude.callClaude({
        feature: 'content_draft',
        clientId,
        max_tokens: 4000,
        system: 'You correct research notes so that every number in them comes from the data. '
          + 'British English. You change nothing else.',
        user: complaint
          + '\n\nTHE ONLY NUMBERS THAT EXIST:\n' + figures
          + '\n\nTHE NOTE:\n' + markdown
          + '\n\nReturn the corrected markdown and nothing else.',
      })).trim();
      check = verifyFigures(markdown, data.publishable);
    } catch (err) {
      console.error('[benchmark-study] correction pass failed: ' + err.message);
    }
  }

  // Still wrong after the correction: handed back marked, never silently. A
  // research note is the one thing October publishes where a single invented
  // figure costs the whole asset its credibility, so this must not become a
  // draft that looks ready.
  return {
    body_markdown: markdown,
    data,
    figures: data.publishable,
    verified: check.ok,
    unverified: check.ok ? null : { invented: check.invented, worded: check.worded },
  };
}

/**
 * Read the drafted text back and find numbers that are not in the data.
 *
 * This is the check, not the prompt. A model asked for no invented figures
 * will still write "nearly three quarters" next to a 71%, and "around 70%"
 * is a different claim from the one the query supports.
 */
// A proportion written as words is still a claim. "Nearly three quarters" next
// to a 71.4% is a different, rounder assertion than the data supports, and no
// digit-based check sees it.
const WORDED_PROPORTIONS = [
  'half', 'a third', 'two thirds', 'a quarter', 'three quarters', 'a fifth',
  'four fifths', 'nine in ten', 'eight in ten', 'seven in ten', 'six in ten',
  'five in ten', 'four in ten', 'three in ten', 'two in ten', 'one in ten',
  'one in five', 'one in four', 'one in three', 'one in two',
  'the vast majority', 'almost all', 'virtually all', 'hardly any',
];

function verifyFigures(markdown, publishable) {
  const allowed = new Set();
  for (const m of publishable) {
    allowed.add(String(m.value));
    allowed.add(String(m.sample));
    // Numbers in Corbel's own sentences are fair to repeat: the label and the
    // claim are where a threshold like "scoring under 50" is defined, and a
    // note restating its own metric definition is not inventing anything.
    //
    // Without this, every study failed verification on its first sentence.
    for (const field of [m.basis, m.label, m.claim, m.unit]) {
      for (const n of String(field || '').match(/\d+(?:\.\d+)?/g) || []) allowed.add(n);
    }
  }

  const used = String(markdown || '')
    // Years and ordinary small integers in prose are not claims.
    .replace(/\b(19|20)\d{2}\b/g, ' ')
    .match(/\d+(?:\.\d+)?/g) || [];
  const invented = [...new Set(used.filter(n => !allowed.has(n) && Number(n) > 3))];

  // The worded ones. Reported separately because the fix is different: a digit
  // that is not in the data has to go, while a worded proportion has to be
  // replaced by the figure it is standing in for.
  const low = String(markdown || '').toLowerCase();
  const worded = WORDED_PROPORTIONS.filter(w => low.includes(w));

  return { ok: invented.length === 0 && worded.length === 0, invented, worded };
}

module.exports = {
  collect, buildStudy, verifyFigures, MIN_SAMPLE,
  _internals: { siteHealth, commonIssues, answerEngineVisibility, rankReality, metric, pct, WORDED_PROPORTIONS },
};
