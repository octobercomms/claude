// Where a saved key actually lands, against a real Postgres.
//
// POST /settings/platform-keys used to write EVERY key to platform_settings
// and then set process.env[key]. Both halves were wrong once one install
// serves more than one agency, and both were measured against the real
// getSetting() before this suite existed:
//
//   - a tenant key saved that way read back as null inside that tenant's own
//     request, because getSetting() looks in organisation_settings for
//     anything not on PLATFORM_KEYS. The field showed "Set" and the feature
//     stayed dead. That is the whole "add your own keys" promise failing
//     silently for every licensee.
//   - the same key then resolved from process.env everywhere there is no
//     request: crons, boot, scripts. One tenant's credential became the value
//     the platform's own jobs read.
//
// setOrgSetting() existed for this and had zero callers.
//
// This suite is about WHICH TABLE a write lands in, so running as a superuser
// costs it nothing; it makes no claim about row-level security.

const assert = require('assert');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS organisations (
  id UUID PRIMARY KEY, name TEXT, slug TEXT, is_active BOOLEAN DEFAULT true);
CREATE TABLE IF NOT EXISTS platform_settings (
  key TEXT PRIMARY KEY, value TEXT, updated_at TIMESTAMPTZ DEFAULT NOW());
CREATE TABLE IF NOT EXISTS organisation_settings (
  organisation_id UUID REFERENCES organisations(id), key TEXT, value TEXT,
  updated_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (organisation_id, key));
`;

const OCTOBER = '0c70be40-0000-4000-8000-000000000001';
const CARO    = '0c70be40-0000-4000-8000-000000000002';

// The organisation the stubbed request belongs to, and whether that user is a
// platform admin. Reassigned between cases.
let actingOrg = CARO;
let platformAdmin = false;

const ctx = require('../src/requestContext');
const Module = require('module');
const stubs = {
  'middleware/auth': {
    authenticate: (req, _res, next) => {
      req.user = { id: null, role: 'admin', organisation_id: actingOrg, is_platform_admin: platformAdmin };
      // Enter the tenant context the same way the real middleware does, so
      // the route's ctx.organisationId() is populated.
      ctx.runWith({ organisationId: actingOrg, role: 'admin' }, next);
    },
  },
  'middleware/clientAccess': { requireAdmin: (_req, _res, next) => next() },
};
const load = Module._load;
Module._load = function (req, ...rest) {
  for (const key of Object.keys(stubs)) if (req.endsWith(key)) return stubs[key];
  return load.call(this, req, ...rest);
};

const express = require('express');
const request = require('supertest');
// This suite encrypts, so it supplies its own key, the way tenant-isolation,
// asset-truth, edit-assets and reel-outcomes do. The db-tests job sets DB_* and
// nothing else: without this the route returns 500 ("ENCRYPTION_KEY not set")
// and assertions 1, 2, 5 and 8 fail while the negative ones still pass, which
// reads like a tenancy bug rather than a missing variable. It passed on my
// machine only because I had the variable exported by hand.
process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY
  || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const pool = require('../src/db');
const router = require('../src/routes/settings');

const app = express();
app.use(express.json());
app.use('/api/settings', router);

let passed = 0, failed = 0;
function check(name, fn) {
  try { fn(); console.log(`  PASS  ${name}`); passed++; }
  catch (err) { console.log(`  FAIL  ${name}\n        ${err.message}`); failed++; }
}

(async () => {
  await pool.query(SCHEMA);
  await pool.query(
    `INSERT INTO organisations (id, name, slug) VALUES ($1,'October','october'), ($2,'Caro','caro')
     ON CONFLICT (id) DO NOTHING`, [OCTOBER, CARO]);
  await pool.query('DELETE FROM organisation_settings');
  await pool.query('DELETE FROM platform_settings');

  const { getSetting, isPlatformKey } = require('../src/utils/settings');

  // The two keys this turns on, one of each kind.
  assert.strictEqual(isPlatformKey('HEYGEN_API_KEY'), false, 'HEYGEN_API_KEY must be a tenant key');
  assert.strictEqual(isPlatformKey('MAILFLOW_INGEST_TOKEN'), true, 'MAILFLOW_INGEST_TOKEN must be a platform key');

  // ── A tenant key saved by the route ──────────────────────────────────────
  actingOrg = CARO;
  delete process.env.HEYGEN_API_KEY;
  const save = await request(app).post('/api/settings/platform-keys')
    .send({ HEYGEN_API_KEY: 'caro-own-key' });

  check('1. the save reports the tenant key as updated', () => {
    assert.strictEqual(save.status, 200, `status ${save.status}`);
    assert.ok(save.body.updated.includes('HEYGEN_API_KEY'), JSON.stringify(save.body));
  });

  const orgRows = await pool.query(
    'SELECT organisation_id FROM organisation_settings WHERE key = $1', ['HEYGEN_API_KEY']);
  check('2. it landed in organisation_settings, under that tenant', () => {
    assert.strictEqual(orgRows.rows.length, 1, `${orgRows.rows.length} rows`);
    assert.strictEqual(orgRows.rows[0].organisation_id, CARO);
  });

  const platRows = await pool.query('SELECT key FROM platform_settings WHERE key = $1', ['HEYGEN_API_KEY']);
  check('3. and NOT in platform_settings', () => {
    assert.strictEqual(platRows.rows.length, 0, 'a tenant key reached the platform vault');
  });

  check('4. and it did not touch process.env', () => {
    assert.strictEqual(process.env.HEYGEN_API_KEY, undefined,
      'the save wrote a tenant credential into the process environment');
  });

  // The point of all of it: the tenant can now read its own key back.
  const readBack = await new Promise(r =>
    ctx.runWith({ organisationId: CARO }, async () => r(await getSetting('HEYGEN_API_KEY'))));
  check('5. the tenant reads its own key back through getSetting', () => {
    assert.strictEqual(readBack, 'caro-own-key');
  });

  const otherRead = await new Promise(r =>
    ctx.runWith({ organisationId: OCTOBER }, async () => r(await getSetting('HEYGEN_API_KEY'))));
  check('6. the other tenant still reads null', () => {
    assert.strictEqual(otherRead, null, 'one tenant read another tenant key');
  });

  const noCtxRead = await getSetting('HEYGEN_API_KEY');
  check('7. and so does a cron, with no tenant context', () => {
    assert.strictEqual(noCtxRead, null,
      'a tenant credential resolved outside a request, so platform jobs can read it');
  });

  // ── A platform key still goes to the platform ────────────────────────────
  const save2 = await request(app).post('/api/settings/platform-keys')
    .send({ MAILFLOW_INGEST_TOKEN: 'platform-ingest-token' });
  const platRows2 = await pool.query('SELECT key FROM platform_settings WHERE key = $1', ['MAILFLOW_INGEST_TOKEN']);
  const orgRows2 = await pool.query('SELECT key FROM organisation_settings WHERE key = $1', ['MAILFLOW_INGEST_TOKEN']);
  check('8. a platform key lands in platform_settings', () => {
    assert.strictEqual(save2.status, 200);
    assert.strictEqual(platRows2.rows.length, 1, 'platform key missing from the platform vault');
    assert.strictEqual(orgRows2.rows.length, 0, 'platform key leaked into a tenant row');
  });

  // ── The Set badge tells the truth ────────────────────────────────────────
  const badges = await request(app).get('/api/settings/platform-keys');
  check('9. the badge shows Set for the tenant\'s own key', () => {
    assert.ok(badges.body.HEYGEN_API_KEY, 'tenant key shows unset after saving it');
  });

  actingOrg = OCTOBER;
  const badgesOther = await request(app).get('/api/settings/platform-keys');
  check('10. and shows unset for a tenant that has not saved it', () => {
    assert.strictEqual(badgesOther.body.HEYGEN_API_KEY, '',
      'the badge claims a key is set for a tenant that has none, which is how it lied before');
  });

  // ── Decrypted values are scoped ──────────────────────────────────────────
  actingOrg = CARO; platformAdmin = false;
  const vals = await request(app).get('/api/settings/platform-keys/values');
  check('11. a tenant admin sees their own key in the values route', () => {
    assert.strictEqual(vals.body.HEYGEN_API_KEY, 'caro-own-key');
  });
  check('12. but not the platform\'s own secrets', () => {
    assert.strictEqual(vals.body.MAILFLOW_INGEST_TOKEN, '',
      'a licensee admin was handed a platform secret in clear text');
  });

  platformAdmin = true;
  const valsAdmin = await request(app).get('/api/settings/platform-keys/values');
  check('13. a platform admin does see them', () => {
    assert.strictEqual(valsAdmin.body.MAILFLOW_INGEST_TOKEN, 'platform-ingest-token');
  });

  // ── Clearing removes the tenant's row, not the platform's ────────────────
  platformAdmin = false;
  const clear = await request(app).post('/api/settings/platform-keys').send({ HEYGEN_API_KEY: '' });
  const afterClear = await pool.query(
    'SELECT key FROM organisation_settings WHERE organisation_id = $1 AND key = $2', [CARO, 'HEYGEN_API_KEY']);
  check('14. clearing a tenant key deletes that tenant\'s row', () => {
    assert.ok(clear.body.cleared.includes('HEYGEN_API_KEY'), JSON.stringify(clear.body));
    assert.strictEqual(afterClear.rows.length, 0);
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  await pool.pool?.end?.();
  process.exit(failed ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
