/**
 * Scheduled jobs run once per tenant, in that tenant's context.
 *
 * The bug this guards against makes no noise. A cron has no request, so with
 * row-level security on and no tenant declared, every query it makes reads
 * nothing: the job runs, logs its usual lines, reports success, and does no
 * work for anyone. There is no error to find and the logs look normal.
 *
 * No database and no cron registration. The pool and the cron library are both
 * stood in for, so this runs in milliseconds and cannot be broken by a
 * schedule change elsewhere.
 *
 *   node tests/tenant-cron.test.js
 */
'use strict';
const assert = require('assert');
const { makeScheduler, runForEachTenant } = require('../src/services/tenantCron');
const ctx = require('../src/requestContext');

const ORG_A = '0c70be40-0000-4000-8000-000000000001';
const ORG_B = '0c70be40-0000-4000-8000-0000000000b2';

const poolOf = (rows) => ({
  queries: [],
  async query(sql) { this.queries.push(sql); return { rows }; },
});
const failingPool = () => ({ async query() { throw new Error('database is down'); } });

// Records which tenant each invocation saw, read from inside the callback the
// way real job code would see it.
function recorder(extra) {
  const seen = [];
  return {
    seen,
    fn: async () => { seen.push(ctx.organisationId()); if (extra) await extra(); },
  };
}

let pass = 0, fail = 0;
const ok = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message.split('\n')[0]}`); fail++; }
};
const quiet = async (fn) => {              // these paths log on purpose
  const [e, w] = [console.error, console.warn];
  console.error = console.warn = () => {};
  try { return await fn(); } finally { console.error = e; console.warn = w; }
};

// `skipped` joined the return shape when feature gating landed: a job belonging
// to a switched-off feature does not run for that tenant, and a silent skip
// would be indistinguishable from a job that ran and found nothing to do.
(async () => {
  console.log('\nTenant-scoped crons\n');

  await ok('a job runs once per active organisation', async () => {
    const r = recorder();
    const out = await runForEachTenant(poolOf([{ id: ORG_A, slug: 'october' },
                                               { id: ORG_B, slug: 'licensee-two' }]), r.fn, 'test');
    assert.deepStrictEqual(r.seen, [ORG_A, ORG_B], 'wrong tenants, or wrong order');
    assert.deepStrictEqual(out, { ran: 2, failed: 0, skipped: 0 });
  });

  await ok('only active organisations are asked for', async () => {
    const pool = poolOf([{ id: ORG_A, slug: 'october' }]);
    await runForEachTenant(pool, recorder().fn, 'test');
    assert.match(pool.queries[0], /is_active\s*=\s*TRUE/i,
      'the query would include suspended tenants');
  });

  await ok('the context survives an await inside the job', async () => {
    // The real jobs are async throughout. If the context did not follow them
    // across an await, every query after the first would be unscoped.
    const seen = [];
    await runForEachTenant(poolOf([{ id: ORG_A, slug: 'october' }]), async () => {
      await new Promise(r => setTimeout(r, 5));
      seen.push(ctx.organisationId());
    }, 'test');
    assert.deepStrictEqual(seen, [ORG_A]);
  });

  await ok('one tenant failing does not stop the others', async () => {
    const seen = [];
    const out = await quiet(() => runForEachTenant(
      poolOf([{ id: ORG_A, slug: 'october' }, { id: ORG_B, slug: 'licensee-two' }]),
      async () => { seen.push(ctx.organisationId()); if (seen.length === 1) throw new Error('boom'); },
      'test'));
    assert.deepStrictEqual(seen, [ORG_A, ORG_B], 'the second tenant was skipped');
    assert.deepStrictEqual(out, { ran: 1, failed: 1, skipped: 0 });
  });

  await ok('no tenant leaks past the job', async () => {
    await runForEachTenant(poolOf([{ id: ORG_A, slug: 'october' }]), recorder().fn, 'test');
    assert.strictEqual(ctx.organisationId(), null, 'a tenant outlived the loop');
  });

  await ok('a database failure skips the run instead of throwing', async () => {
    const out = await quiet(() => runForEachTenant(failingPool(), recorder().fn, 'test'));
    assert.deepStrictEqual(out, { ran: 0, failed: 0, skipped: 0 });
  });

  await ok('no organisations skips the run instead of throwing', async () => {
    const r = recorder();
    const out = await quiet(() => runForEachTenant(poolOf([]), r.fn, 'test'));
    assert.deepStrictEqual(r.seen, []);
    assert.deepStrictEqual(out, { ran: 0, failed: 0, skipped: 0 });
  });

  // --- what makeScheduler hands to node-cron -------------------------------
  const fakeCron = () => {
    const calls = [];
    return { calls, schedule: (expr, fn, opts) => { calls.push({ expr, fn, opts }); return { expr }; } };
  };

  await ok('a job with no scope is wrapped per tenant', async () => {
    const cron = fakeCron();
    const pool = poolOf([{ id: ORG_A, slug: 'october' }, { id: ORG_B, slug: 'licensee-two' }]);
    const r = recorder();
    makeScheduler(cron, pool, 'Europe/London')('0 9 * * *', r.fn);
    await cron.calls[0].fn();
    assert.deepStrictEqual(r.seen, [ORG_A, ORG_B]);
  });

  await ok("scope 'platform' runs once, with no tenant", async () => {
    const cron = fakeCron();
    const pool = poolOf([{ id: ORG_A, slug: 'october' }, { id: ORG_B, slug: 'licensee-two' }]);
    const r = recorder();
    makeScheduler(cron, pool, 'Europe/London')('0 9 * * *', r.fn, { scope: 'platform' });
    await cron.calls[0].fn();
    assert.deepStrictEqual(r.seen, [null], 'a platform job ran per tenant, or carried a tenant');
  });

  await ok('the timezone is still applied, and scope is not passed to node-cron', async () => {
    const cron = fakeCron();
    makeScheduler(cron, poolOf([]), 'Europe/London')('0 9 * * *', () => {}, { scope: 'platform' });
    assert.strictEqual(cron.calls[0].opts.timezone, 'Europe/London', 'lost the timezone');
    assert.ok(!('scope' in cron.calls[0].opts), 'node-cron was handed an option it does not know');
  });

  await ok('a caller can still override cron options', async () => {
    const cron = fakeCron();
    makeScheduler(cron, poolOf([]), 'Europe/London')('0 9 * * *', () => {}, { timezone: 'UTC' });
    assert.strictEqual(cron.calls[0].opts.timezone, 'UTC');
  });

  console.log(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})();
