// Gives every scheduled job a tenant.
//
// A cron has no request, so nothing sets the organisation on its connection,
// so every query it makes matches no row-level security policy and reads
// nothing. Without this, the jobs run, log their usual lines, report success
// and do no work at all. That failure is invisible: no error to find, logs
// that look normal, and the first sign of it is a client asking where their
// Monday report went.
//
// So a job runs once per active organisation, inside that tenant's context.
// With one tenant that is exactly what happened before; with two it is the
// only correct reading of "send each client their coverage report".
//
// Per-tenant is the DEFAULT and platform scope is opted into, because of how
// the two get forgotten. Forget to mark a platform job and it runs once per
// tenant: wasteful, sometimes a duplicate email, always visible. Forget to
// mark a tenant job and it silently does nothing for anyone. Given a loud
// wrong and a quiet wrong, take the loud one.
//
// This lives apart from scheduler.js so it can be tested without registering
// sixty real cron jobs and booting half the application to do it.
'use strict';
const requestContext = require('../requestContext');
const { activeOrganisations } = require('../tenantScope');
const { isEnabled } = require('../features');

// Tenants run one after another rather than together. Sixty jobs times a
// growing number of tenants, all at once, would exhaust a pool of ten and hit
// every external API in the same second. One tenant failing must not stop the
// rest, hence the catch inside the loop rather than around it.
async function runForEachTenant(pool, fn, label, feature) {
  let organisations;
  try {
    // organisations carries no policy of its own, so this reads without a
    // tenant. If it could not, nothing below would ever run.
    // One definition of "which tenants count", shared with tenantScope, so the
    // crons and the work-queue claim cannot drift apart on it.
    organisations = await activeOrganisations(pool);
  } catch (err) {
    console.error(`[Scheduler] could not list organisations for "${label}":`, err.message);
    return { ran: 0, failed: 0, skipped: 0 };
  }
  if (!organisations.length) {
    console.warn(`[Scheduler] no active organisations, skipping "${label}"`);
    return { ran: 0, failed: 0, skipped: 0 };
  }
  let ran = 0, failed = 0, skipped = 0;
  for (const org of organisations) {
    // A job belonging to a switched-off feature does not run for that tenant.
    // Checked here rather than inside each job so a new feature needs one
    // option on the schedule line and nothing else, and so a job cannot half
    // respect it by checking on one path and not another.
    if (feature && !isEnabled(feature, org.features)) { skipped += 1; continue; }
    try {
      await requestContext.runWith({ organisationId: org.id }, () => fn());
      ran += 1;
    } catch (err) {
      failed += 1;
      console.error(`[Scheduler] "${label}" failed for ${org.slug}:`, err.message);
    }
  }
  if (skipped) console.log(`[Scheduler] "${label}" skipped for ${skipped} tenant(s): ${feature} is off`);
  return { ran, failed, skipped };
}

// Returns a drop-in replacement for cron.schedule that applies the timezone
// and the tenant loop. `scope: 'platform'` runs a job once with no tenant, for
// work belonging to the install rather than to anyone on it. `feature: 'x'`
// skips the job for any tenant that does not have feature x.
function makeScheduler(cron, pool, timezone) {
  const orig = cron.schedule.bind(cron);
  return (expr, fn, opts = {}) => {
    const { scope, feature, ...cronOpts } = opts;
    // A platform-scoped job with a feature is a contradiction: features belong
    // to tenants, and a job that runs once for the install has no tenant whose
    // switch to read. Throwing at registration beats discovering at 3am that a
    // switched-off feature has been emailing.
    if (scope === 'platform' && feature) {
      throw new Error(`Cron "${expr}" is platform-scoped and also gated on feature "${feature}"`);
    }
    const job = scope === 'platform' ? fn : () => runForEachTenant(pool, fn, expr, feature);
    return orig(expr, job, { timezone, ...cronOpts });
  };
}

module.exports = { makeScheduler, runForEachTenant };
