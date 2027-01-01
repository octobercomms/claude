/**
 * Per-tenant feature switches.
 *
 * Two guarantees. First, the resolution order: a tenant's own override beats
 * the registry default, and anything in neither is OFF. Fail-open here would
 * hand a licensee a section October meant to keep, and the whole point of the
 * mechanism is that it decides what a paying stranger can reach.
 *
 * Second, that a switched-off feature takes its CRON JOBS with it. That is the
 * half a reviewer would not think to check: the menu is visibly gone, so the
 * job still emailing every weekday morning at 08:15 would be discovered by
 * receiving the email, not by reading the code. Accounts is off today for
 * exactly that reason.
 *
 *   node tests/feature-flags.db.test.js
 */
'use strict';
const assert = require('assert');

const pool = require('../src/db');
const { isEnabled, enabledList, requireFeature, FEATURES } = require('../src/features');
const { runForEachTenant } = require('../src/services/tenantCron');
const { activeOrganisations } = require('../src/tenantScope');

const OCTOBER = '0c70be40-0000-4000-8000-000000000001';
const WITH_IT = '0c70be40-0000-4000-8000-0000000000f1';

let pass = 0, fail = 0;
const ok = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message.split('\n')[0]}`); fail++; }
};

// A guard call with a fake res, reporting the status it set.
function guard(feature, user) {
  return new Promise((resolve) => {
    const res = { status(c) { this.code = c; return this; }, json() { resolve(this.code); return this; } };
    requireFeature(feature)({ user }, res, () => resolve('next'));
  });
}

(async () => {
  await pool.query(
    `INSERT INTO organisations (id, name, slug, is_active, features)
     VALUES ($1,'Has Accounts','licensee-with-accounts',TRUE,'{"accounts": true}'::jsonb)
     ON CONFLICT (slug) DO UPDATE SET features = EXCLUDED.features, is_active = TRUE`, [WITH_IT]);

  console.log('\nfeature resolution');

  await ok('accounts is off by default', () => {
    assert.strictEqual(FEATURES.accounts.default, false, 'registry default should be off');
    assert.strictEqual(isEnabled('accounts', {}), false);
    assert.strictEqual(isEnabled('accounts', null), false);
  });

  await ok('a tenant override turns it on', () => {
    assert.strictEqual(isEnabled('accounts', { accounts: true }), true);
  });

  await ok('an override can also force it off', () => {
    assert.strictEqual(isEnabled('accounts', { accounts: false }), false);
  });

  await ok('a feature in neither registry nor override is off', () => {
    assert.strictEqual(isEnabled('no-such-feature', {}), false);
    // The dangerous case: a typo in the OVERRIDE must not grant anything.
    assert.strictEqual(isEnabled('acounts', { acounts: true }), false);
  });

  await ok('enabledList reports only what is on', () => {
    assert.deepStrictEqual(enabledList({}), []);
    assert.deepStrictEqual(enabledList({ accounts: true }), ['accounts']);
    // An override for an unknown key does not leak into the list.
    assert.deepStrictEqual(enabledList({ accounts: true, bogus: true }), ['accounts']);
  });

  console.log('\nthe route guard');

  await ok('the guard 404s when the feature is off', async () => {
    assert.strictEqual(await guard('accounts', { features: {} }), 404);
  });

  await ok('the guard passes when the tenant has it', async () => {
    assert.strictEqual(await guard('accounts', { features: { accounts: true } }), 'next');
  });

  await ok('the guard 404s rather than throwing with no user at all', async () => {
    assert.strictEqual(await guard('accounts', undefined), 404);
  });

  console.log('\nthe cron gate');

  await ok('activeOrganisations carries features, so the gate costs no query', async () => {
    const orgs = await activeOrganisations(pool);
    const mine = orgs.find((o) => o.id === WITH_IT);
    assert.ok(mine, 'the seeded organisation should be active');
    assert.deepStrictEqual(mine.features, { accounts: true });
    const oct = orgs.find((o) => o.id === OCTOBER);
    assert.ok(oct, 'October should be active');
    assert.ok(!isEnabled('accounts', oct.features), 'October should not have accounts');
  });

  await ok('a gated job runs only for the tenants that have the feature', async () => {
    const seen = [];
    const r = await runForEachTenant(pool, async () => {
      const requestContext = require('../src/requestContext');
      seen.push(requestContext.organisationId());
    }, 'test-accounts-job', 'accounts');
    assert.deepStrictEqual(seen, [WITH_IT], 'only the tenant with the feature should run');
    assert.strictEqual(r.ran, 1);
    assert.ok(r.skipped >= 1, 'the others should be counted as skipped');
  });

  await ok('an ungated job still runs for every tenant', async () => {
    const seen = [];
    const r = await runForEachTenant(pool, async () => {
      const requestContext = require('../src/requestContext');
      seen.push(requestContext.organisationId());
    }, 'test-ungated-job');
    assert.ok(seen.includes(OCTOBER), 'October should run');
    assert.ok(seen.includes(WITH_IT), 'the licensee should run too');
    assert.ok(!r.skipped, 'nothing should be skipped without a feature');
  });

  await ok('a platform job cannot also be feature-gated', () => {
    const cron = { schedule: () => {} };
    const { makeScheduler } = require('../src/services/tenantCron');
    const schedule = makeScheduler(cron, pool, 'Europe/London');
    assert.throws(
      () => schedule('0 9 * * *', () => {}, { scope: 'platform', feature: 'accounts' }),
      /platform-scoped and also gated/);
  });

  await pool.query('DELETE FROM organisations WHERE id = $1', [WITH_IT]);
  console.log(`\n${pass} passed, ${fail} failed`);
  await pool.end();
  process.exit(fail ? 1 : 0);
})();
