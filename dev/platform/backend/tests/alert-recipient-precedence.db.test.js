/**
 * Where ALERT_EMAIL actually comes from.
 *
 * On 2 January 2027 two certificates had been expired for four months and no
 * warning had reached anyone. One cause was a dead address in ALERT_EMAIL. The
 * fix looked obvious: correct it in .env.
 *
 * It would have changed nothing. getSetting() reads a stored row FIRST and only
 * falls back to the environment when no row exists, and production had a
 * platform_settings row holding the old address. The documented contract in
 * .env.example, the runbook, and the first guard written for this incident all
 * pointed at a file that this key never consulted.
 *
 * That is the failure this test exists to prevent: not a wrong value, but a
 * right value in a place nothing reads. tests/alert-mailbox.test.js checks the
 * file, which is necessary and not sufficient. This checks the order of
 * resolution, so the next person to fix an address knows a row can be sitting
 * in front of it.
 *
 * ALERT_EMAIL is a TENANT key, not a platform key, which is what makes the
 * order worth pinning down. Resolution differs by context:
 *
 *   with an organisation  -> organisation_settings only, no env fallback ever
 *   with none (the crons) -> platform_settings, then the environment
 *
 * The TLS watch is a platform-scoped cron, so it takes the second path. Both
 * are asserted below, because a licensee's alerts must never resolve from this
 * box's environment: whatever is in .env belongs to whoever built the box.
 *
 * Not in CI's backend job: needs Postgres. Auto-discovered by run-db-tests.sh.
 *   DB_HOST=127.0.0.1 DB_PORT=5432 DB_NAME=omi DB_USER=postgres \
 *     node tests/alert-recipient-precedence.db.test.js
 */
process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY
  || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const assert = require('assert');
const db = require('../src/db');
const { encrypt } = require('../src/utils/encryption');
const { getSetting, setOrgSetting, isPlatformKey } = require('../src/utils/settings');
const ctx = require('../src/requestContext');

const ORG = '0c70be40-0000-4000-8000-00000000f001';
const ENV_VALUE = 'from-env@example.test';
const ROW_VALUE = 'from-platform-row@example.test';
const ORG_VALUE = 'from-org-row@example.test';

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`  PASS  ${name}`); passed++; }
  catch (e) { console.log(`  FAIL  ${name}\n        ${e.message}`); failed++; }
}

async function main() {
  await db.query('DELETE FROM platform_settings WHERE key = $1', ['ALERT_EMAIL']);
  await db.query(
    `INSERT INTO organisations (id, name, slug) VALUES ($1, 'Precedence fixture', 'precedence-fixture')
     ON CONFLICT (id) DO NOTHING`, [ORG]);

  await check('0. ALERT_EMAIL is a tenant key, which is why the order matters', () => {
    assert.strictEqual(isPlatformKey('ALERT_EMAIL'), false,
      'ALERT_EMAIL has been moved into PLATFORM_KEYS. That changes resolution for ' +
      'every tenant: a licensee would start resolving it from this box\'s ' +
      'environment. If the move is deliberate, this whole test needs rewriting.');
  });

  await check('1. with no row anywhere, the environment answers', async () => {
    process.env.ALERT_EMAIL = ENV_VALUE;
    assert.strictEqual(await getSetting('ALERT_EMAIL'), ENV_VALUE);
  });

  await check('2. a platform_settings row beats the environment', async () => {
    // The whole incident in one assertion. Both are set; the row wins; editing
    // .env would have been invisible.
    await db.query(
      `INSERT INTO platform_settings (key, value, updated_at) VALUES ($1, $2, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      ['ALERT_EMAIL', JSON.stringify(encrypt(ROW_VALUE))]);
    process.env.ALERT_EMAIL = ENV_VALUE;
    const got = await getSetting('ALERT_EMAIL');
    assert.strictEqual(got, ROW_VALUE,
      `expected the stored row to win, got ${JSON.stringify(got)}. If this now ` +
      'returns the environment value, the precedence has been reversed and the ' +
      'runbook\'s "correct it in .env" instruction has become correct — update ' +
      'docs/corbel/tls-cert-incident-2026-08.md, which currently says otherwise.');
  });

  await check('3. deleting the row hands it back to the environment', async () => {
    // The recovery path actually used in production, asserted so nobody has to
    // rediscover that removing the row is what makes .env authoritative.
    await db.query('DELETE FROM platform_settings WHERE key = $1', ['ALERT_EMAIL']);
    process.env.ALERT_EMAIL = ENV_VALUE;
    assert.strictEqual(await getSetting('ALERT_EMAIL'), ENV_VALUE);
  });

  await check('4. inside a tenant, the environment is never consulted', async () => {
    // A licensee with no address of their own gets null, not October's.
    await db.query('DELETE FROM organisation_settings WHERE organisation_id = $1 AND key = $2',
      [ORG, 'ALERT_EMAIL']).catch(() => {});
    process.env.ALERT_EMAIL = ENV_VALUE;
    const got = await ctx.runWith({ organisationId: ORG }, () => getSetting('ALERT_EMAIL'));
    assert.strictEqual(got, null,
      `a tenant with no ALERT_EMAIL resolved ${JSON.stringify(got)} instead of null. ` +
      'If that is this box\'s environment value, every licensee\'s alerts are ' +
      'addressed to whoever built the box.');
  });

  await check('5. and a tenant\'s own row answers for that tenant', async () => {
    await setOrgSetting(ORG, 'ALERT_EMAIL', ORG_VALUE);
    const got = await ctx.runWith({ organisationId: ORG }, () => getSetting('ALERT_EMAIL'));
    assert.strictEqual(got, ORG_VALUE);
  });

  await db.query('DELETE FROM organisation_settings WHERE organisation_id = $1', [ORG]);
  await db.query('DELETE FROM organisations WHERE id = $1', [ORG]);
  delete process.env.ALERT_EMAIL;

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('TEST ERROR:', e.message); process.exit(1); });
