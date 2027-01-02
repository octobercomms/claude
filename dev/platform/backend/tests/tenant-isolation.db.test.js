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
  //
  // This used to be ALERT_EMAIL. It is a TENANT key now: a licensee's
  // connector-health warnings and weekly digest were landing in our inbox,
  // which is the same mistake as sending their mail from our account.
  // FLARESOLVERR_URL replaces it because it is the shape of thing that is
  // genuinely platform-scoped: a service the INSTALL runs, at one address,
  // that no tenant pays for or is identified by.
  await pool.query(
    `INSERT INTO platform_settings (key, value) VALUES ('FLARESOLVERR_URL', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify(encrypt('http://flaresolverr.example.invalid:8191'))]);

  // And a provider key sitting in this box's environment, as on every real box.
  process.env.FAL_KEY = 'whoever-built-this-box';

  await ctx.runWith({ organisationId: october, role: 'admin' }, async () => {
    ok(await getSetting('HEYGEN_API_KEY') === 'october-heygen-secret',
       "a tenant reads its own provider key");
    ok(await getSetting('FLARESOLVERR_URL') === 'http://flaresolverr.example.invalid:8191',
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
    ok(await getSetting('FLARESOLVERR_URL') === 'http://flaresolverr.example.invalid:8191',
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

  // The line this list draws, restated 2 January 2027.
  //
  // It used to read "infrastructure, not provider keys", with SES_REGION as
  // the infrastructure example. That stopped being true when outbound mail
  // moved per tenant: SES_REGION, the SMTP credentials and ALERT_EMAIL are
  // tenant keys now, because a licensee's mail has to leave on their own
  // account and their alerts have to reach their own inbox.
  //
  // The line that survives is narrower: the platform list holds what the
  // INSTALL is, not what a tenant is. A service the box runs, a URL the box
  // answers on, a token for reaching the box. Anything a tenant pays for, is
  // billed for, or is identified by belongs to the tenant.
  ok(isPlatformKey('FLARESOLVERR_URL') && !isPlatformKey('HEYGEN_API_KEY'),
     "the platform list covers what the install is, not what a tenant is");

  // Pinned explicitly, so putting any of them back on the platform list fails
  // here as well as in mail-per-tenant.test.js.
  for (const key of ['ALERT_EMAIL', 'SES_REGION', 'GMAIL_USER', 'GMAIL_APP_PASSWORD',
                     'SES_SMTP_USER', 'SES_SMTP_PASS', 'EMAIL_FROM']) {
    ok(!isPlatformKey(key),
       `${key} belongs to the sending tenant, not to the platform`);
  }

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  await pool.end();
  process.exit(failures ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
