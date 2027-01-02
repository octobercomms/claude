/**
 * The tenant that owns a request naming no tenant.
 *
 * A visitor submitting the snapshot form has no login and no token, and the
 * mailflow ingest authenticates with one platform-wide secret. Nothing in
 * either request says whose lead or whose outreach it is, so migration 277
 * records the answer as a setting and tenantScope resolves it.
 *
 * Worth a test because the failure is not symmetrical. Resolving to nothing is
 * loud: snapshot_leads carries organisation_id directly, so the insert is
 * refused and the visitor sees an error. Resolving to the WRONG tenant is
 * silent: the enquiry is filed in another agency's pipeline and everything
 * reports success. The second is the one to prove against.
 *
 *   node tests/tenant-setting-owner.db.test.js
 */
'use strict';
const assert = require('assert');
const db = require('../src/db');
const scope = require('../src/tenantScope');
const ctx = require('../src/requestContext');

const OCTOBER = '0c70be40-0000-4000-8000-000000000001';
const LICENSEE = '0c70be40-0000-4000-8000-0000000000b2';

let pass = 0, fail = 0;
const ok = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

const setKey = async (key, value) => {
  await db.query(
    `INSERT INTO platform_settings (key, value, updated_at) VALUES ($1, $2, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [key, value]);
  scope.forgetSettingOrganisations();
};
const clearKey = async (key) => {
  await db.query('DELETE FROM platform_settings WHERE key = $1', [key]);
  scope.forgetSettingOrganisations();
};
const currentOrg = async () => {
  const { rows } = await db.query(
    "SELECT current_setting('app.organisation_id', true) AS v");
  return rows[0].v;
};

(async () => {
  console.log('\nTenant that owns a tenantless request\n');

  await setKey('PUBLIC_FUNNEL_ORGANISATION', OCTOBER);
  await setKey('MAILFLOW_INGEST_ORGANISATION', OCTOBER);

  await ok('the public funnel runs inside the organisation the setting names', async () => {
    const seen = await scope.runForPublicFunnel(() => currentOrg());
    assert.strictEqual(seen, OCTOBER);
  });

  await ok('and that is October on a default install', async () => {
    const { rows } = await db.query(
      `SELECT o.slug FROM platform_settings s JOIN organisations o ON o.id = s.value::uuid
        WHERE s.key = 'PUBLIC_FUNNEL_ORGANISATION'`);
    assert.strictEqual(rows[0] && rows[0].slug, 'october');
  });

  await ok('the two keys are independent, not one answer under two names', async () => {
    // Makes its own second organisation: the template is built from migrations
    // alone, which seed only October, so nothing else can be assumed present.
    await db.query(
      `INSERT INTO organisations (id, name, slug, is_active)
       VALUES ($1, 'Licensee Two', 'licensee-two', TRUE)
       ON CONFLICT (id) DO UPDATE SET is_active = TRUE`, [LICENSEE]);
    await setKey('MAILFLOW_INGEST_ORGANISATION', LICENSEE);
    const funnel = await scope.runForPublicFunnel(() => currentOrg());
    const ingest = await scope.runForMailflowIngest(() => currentOrg());
    assert.strictEqual(funnel, OCTOBER, 'the funnel moved when only the ingest changed');
    assert.strictEqual(ingest, LICENSEE, 'the ingest did not follow its own key');
    await setKey('MAILFLOW_INGEST_ORGANISATION', OCTOBER);
  });

  await ok('a missing setting throws rather than guessing an organisation', async () => {
    await clearKey('PUBLIC_FUNNEL_ORGANISATION');
    await assert.rejects(
      () => scope.runForPublicFunnel(() => currentOrg()),
      /PUBLIC_FUNNEL_ORGANISATION/,
      'resolved a tenant with nothing configured');
    await setKey('PUBLIC_FUNNEL_ORGANISATION', OCTOBER);
  });

  await ok('a setting naming an inactive organisation throws too', async () => {
    await db.query(
      `INSERT INTO organisations (id, name, slug, is_active)
       VALUES ($1, 'Licensee Two', 'licensee-two', FALSE)
       ON CONFLICT (id) DO UPDATE SET is_active = FALSE`, [LICENSEE]);
    await setKey('PUBLIC_FUNNEL_ORGANISATION', LICENSEE);
    try {
      await assert.rejects(
        () => scope.runForPublicFunnel(() => currentOrg()),
        /PUBLIC_FUNNEL_ORGANISATION/,
        'resolved to a suspended organisation');
    } finally {
      await db.query('UPDATE organisations SET is_active = TRUE WHERE id = $1', [LICENSEE]);
      await setKey('PUBLIC_FUNNEL_ORGANISATION', OCTOBER);
    }
  });

  await ok('the resolved tenant does not leak past the block', async () => {
    await scope.runForPublicFunnel(() => currentOrg());
    const after = await currentOrg();
    assert.ok(after === null || after === '', `tenant survived: ${JSON.stringify(after)}`);
  });

  // The two that matter most: the insert a visitor's submission actually makes.
  await ok('a public lead inserts inside the funnel tenant', async () => {
    const url = `https://probe-${process.pid}-in.test`;
    await scope.runForPublicFunnel(async () => {
      await db.query(
        'INSERT INTO snapshot_leads (url, public_token) VALUES ($1, $2)',
        [url, `tok-in-${process.pid}`]);
    });
    const { rows } = await ctx.runWith({ organisationId: OCTOBER }, () =>
      db.query('SELECT organisation_id FROM snapshot_leads WHERE url = $1', [url]));
    assert.strictEqual(rows.length, 1, 'the lead was not filed');
    assert.strictEqual(rows[0].organisation_id, OCTOBER, 'filed under the wrong tenant');
  });

  // Two things are deliberately NOT asserted here: that an untenanted insert is
  // refused, and that the other tenant cannot read the lead. Both are about
  // enforcement, and this suite connects as DB_USER, which is `postgres` both
  // in CI and locally. A superuser bypasses row-level security even when the
  // table is FORCED (measured: 2 of 2 rows as superuser, 1 of 2 as a plain
  // role), so those assertions would pass for the wrong reason and could never
  // fail. They live in tenant-isolation-rls.db.test.js, which creates a
  // non-superuser role and guards itself with an explicit rolsuper check.
  //
  // What is asserted above survives a superuser connection because it is about
  // the value written, not about who is allowed to read it.

  // Clean up the probe rows in the tenant that owns them.
  await ctx.runWith({ organisationId: OCTOBER }, () =>
    db.query('DELETE FROM snapshot_leads WHERE url LIKE $1', [`https://probe-${process.pid}-%`]));

  console.log(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})();
