// Opportunity Radar — the daily job, in order.
//
// One entry point so the cron, the manual "run now" button and the tests all
// exercise the same sequence. Every step is bounded and none of them can take
// the run down: a source that breaks, a model call that fails or a mail server
// that refuses leaves the rest of the job to finish and reports what happened.
//
// The order is not arbitrary:
//
//   1. sweep   — mark what has already closed, so nothing below alerts or
//                chases against a deadline that has gone.
//   2. poll    — fetch sources, detect change, store candidates.
//   3. extract — classify and pull the fields out of anything new or changed.
//   4. match   — score the actionable ones against each client profile.
//   5. alert   — tell the owner about new matches above the threshold.
//   6. chase   — 30, 14 and 3 days out for anything marked entering.
//
// The brief at docs/corbel/briefs/opportunity-radar.md outranks any plan that
// disagrees with this.

const ingest = require('./ingest');
const classify = require('./classify');
const match = require('./match');
const alerts = require('./alerts');
const digest = require('./digest');

async function runDaily({ log = console.log, force = false, extractLimit = 80, matchLimit = 120 } = {}) {
  const started = Date.now();
  const report = { ran_at: new Date().toISOString(), steps: {}, errors: [] };

  const step = async (name, fn) => {
    try {
      report.steps[name] = await fn();
    } catch (e) {
      report.steps[name] = { error: e.message };
      report.errors.push(`${name}: ${e.message}`);
      log(`[opp] ${name} failed: ${e.message}`);
    }
  };

  await step('sweep', () => alerts.runMissedSweep({ log }));
  await step('poll', () => ingest.run({ log, force }));
  await step('extract', () => classify.extractPending({ limit: extractLimit, log }));
  await step('match', () => match.matchPending({ limit: matchLimit, log }));
  await step('alert', () => alerts.sendNewAlerts({ log }));
  await step('chase', () => alerts.runChase({ log }));

  report.took_ms = Date.now() - started;
  log(`[opp] daily run finished in ${Math.round(report.took_ms / 1000)}s with ${report.errors.length} errors`);
  return report;
}

module.exports = { runDaily, ingest, classify, match, alerts, digest };
