/**
 * Tenant isolation for settings, against a real Postgres.
 *
 * This is the promise Corbel is sold on: a licensee brings their own provider
 * keys and the app is inert until they do. If a tenant with no HeyGen key can
 * resolve ours, we silently pay for their usage and the commercial model is
 * gone. So the claims below are about what must NOT resolve, which is the kind
 * of thing that passes by accident right up until it doesn't.
 *
 * The env-fallback case matters most and is the least obvious. getSetting has
 * always fallen back to process.env, and every box has provider keys in its
 * .env. Without the guard, a tenant request on that box inherits whatever the
 * person who built the box put there.
 *
 *   DB_HOST=127.0.0.1 DB_PORT=5432 DB_NAME=omi DB_USER=postgres node tests/tenant-isolation.db.test.js
 */
process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY
  || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const pool = require('../src/db');
const ctx = require('../src/requestContext');
const { getSetting, setOrgSetting, isPlatformKey } = require('../src/utils/settings');
const { encrypt } = require('../src/utils/encryption');

let failures = 0;
const ok = (cond, label) => {
  if (cond) console.log('  ok  ', label);
  else { console.log('  FAIL', label); failures += 1; }
};

async function orgs() {
  const { rows } = await pool.query(
    `INSERT INTO organisations (name, slug) VALUES ('Tenant Two','tenant-two')
     ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name RETURNING id`);
  const { rows: oct } = await pool.query(`SELECT id FROM organisations WHERE slug = 'october'`);
  return { two: rows[0].id, october: oct[0].id };
}

(async () => {
  const { october, two } = await orgs();

  // October holds a provider key; tenant two holds nothing yet.
  await setOrgSetting(october, 'HEYGEN_API_KEY', 'october-heygen-secret');
  await pool.query('DELETE FROM organisation_settings WHERE organisation_id = $1', [two]);

  // A platform key, stored the old way, shared by everyone.
  await pool.query(
    `INSERT INTO platform_settings (key, value) VALUES ('ALERT_EMAIL', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify(encrypt('alerts@example.invalid'))]);

  // And a provider key sitting in this box's environment, as on every real box.
  process.env.FAL_KEY = 'whoever-built-this-box';

  await ctx.runWith({ organisationId: october, role: 'admin' }, async () => {
    ok(await getSetting('HEYGEN_API_KEY') === 'october-heygen-secret',
       "a tenant reads its own provider key");
    ok(await getSetting('ALERT_EMAIL') === 'alerts@example.invalid',
       "a platform key still resolves inside a tenant");
  });

  await ctx.runWith({ organisationId: two, role: 'admin' }, async () => {
    const heygen = await getSetting('HEYGEN_API_KEY');
    ok(heygen === null,
       "a tenant with no key of its own gets NOTHING, not ours");
    ok(heygen !== 'october-heygen-secret',
       "and specifically never another tenant's key");
    ok(await getSetting('FAL_KEY') === null,
       "a tenant key never resolves from this box's environment");
    ok(await getSetting('ALERT_EMAIL') === 'alerts@example.invalid',
       "a platform key is shared, which is the point of the list");
  });

  // Its own key resolves, and is its own.
  await setOrgSetting(two, 'HEYGEN_API_KEY', 'tenant-two-heygen');
  await ctx.runWith({ organisationId: two, role: 'admin' }, async () => {
    ok(await getSetting('HEYGEN_API_KEY') === 'tenant-two-heygen',
       "once it adds its own key, it reads its own");
  });
  await ctx.runWith({ organisationId: october, role: 'admin' }, async () => {
    ok(await getSetting('HEYGEN_API_KEY') === 'october-heygen-secret',
       "and ours is unchanged by theirs");
  });

  // Outside a request there is no organisation to ask. Crons live here, which
  // is the known gap: this must become tenant-aware before tenant two goes live.
  ok(await getSetting('FAL_KEY') === 'whoever-built-this-box',
     "outside a request, legacy behaviour is preserved (the cron gap)");

  ok(isPlatformKey('SES_REGION') && !isPlatformKey('HEYGEN_API_KEY'),
     "the platform list covers infrastructure and not provider keys");

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  await pool.end();
  process.exit(failures ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
