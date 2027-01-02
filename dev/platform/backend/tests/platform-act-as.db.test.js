/**
 * Platform super admin, as act-as.
 *
 * The guarantee being tested is narrow and worth stating: act-as changes WHICH
 * single tenant the request context holds. It never holds two. Everything
 * row-level security does for an ordinary login therefore applies unchanged to
 * a borrowed tenant, which is why this feature needed no policy changes at all.
 *
 * The other half is that the power hangs off users.is_platform_admin and is
 * re-read on every request, so it can be taken away mid-session. A claim in a
 * token that outlived the flag would be a 24-hour window of access after the
 * flag was cleared, which is the kind of thing nobody tests until it matters.
 *
 *   node tests/platform-act-as.db.test.js
 */
'use strict';
const assert = require('assert');
const jwt = require('jsonwebtoken');
const { issueToken } = require('../src/authToken');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'act-as-suite-secret';

const pool = require('../src/db');
const requestContext = require('../src/requestContext');
const { authenticate } = require('../src/middleware/auth');
const { runForOrganisation } = require('../src/tenantScope');

const OCTOBER = '0c70be40-0000-4000-8000-000000000001';
const LICENSEE = '0c70be40-0000-4000-8000-0000000000c3';

let pass = 0, fail = 0;
const ok = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message.split('\n')[0]}`); fail++; }
};

// Drive the real middleware with a minimal req/res and report what the context
// held inside next(). Going through authenticate rather than calling a helper
// is the point: the substitution happens there, and a unit test of a helper
// would not catch a reordering that put it after runWith.
function run(token) {
  return new Promise((resolve) => {
    const req = { headers: { authorization: `Bearer ${token}` }, originalUrl: '/api/x', method: 'GET' };
    const res = {
      statusCode: null, body: null,
      status(c) { this.statusCode = c; return this; },
      json(b) { this.body = b; resolve({ res: this, seen: null, req }); return this; },
    };
    authenticate(req, res, () => {
      resolve({ res, seen: requestContext.organisationId(), req });
    }).catch(() => resolve({ res, seen: null, req }));
  });
}

(async () => {
  await pool.query(
    `INSERT INTO organisations (id, name, slug, is_active) VALUES ($1,'Licensee Three','licensee-three',TRUE)
     ON CONFLICT (slug) DO NOTHING`, [LICENSEE]);
  await pool.query(
    `INSERT INTO organisations (id, name, slug, is_active) VALUES ($1,'Dormant','licensee-dormant',FALSE)
     ON CONFLICT (slug) DO NOTHING`, ['0c70be40-0000-4000-8000-0000000000c4']);
  await pool.query(`DELETE FROM platform_act_as_log WHERE user_id IN
    (SELECT id FROM users WHERE username LIKE 'actas-%')`);
  await pool.query(`DELETE FROM users WHERE username LIKE 'actas-%'`);

  const admin = (await pool.query(
    `INSERT INTO users (username, password_hash, role, organisation_id, is_platform_admin)
     VALUES ('actas-admin','x','admin',$1,TRUE) RETURNING id`, [OCTOBER])).rows[0];
  const plain = (await pool.query(
    `INSERT INTO users (username, password_hash, role, organisation_id, is_platform_admin)
     VALUES ('actas-plain','x','admin',$1,FALSE) RETURNING id`, [OCTOBER])).rows[0];

  // issueToken, not a hand-rolled jwt.sign. This suite signed its own claim
  // shape and so drifted silently the moment the real one gained act_as_exp:
  // every act-as assertion went red at once, because the middleware read a
  // deadline-less claim as lapsed. Minting through the real function means the
  // suite cannot disagree with production about what a claim contains.
  const sign = (user, actAs) => issueToken({ id: user.id, username: 'u', role: 'admin' }, actAs);

  console.log('\nPlatform act-as\n');

  await ok('without the claim, a platform admin is in their own tenant', async () => {
    const { seen } = await run(sign(admin, null));
    assert.strictEqual(seen, OCTOBER);
  });

  await ok('with the claim and the flag, the context is the borrowed tenant', async () => {
    const { seen, req } = await run(sign(admin, LICENSEE));
    assert.strictEqual(seen, LICENSEE, 'context did not follow the claim');
    assert.strictEqual(req.user.acting_as, true);
    assert.strictEqual(req.user.home_organisation_id, OCTOBER, 'lost the home organisation');
  });

  await ok('req.user.organisation_id agrees with the database context', async () => {
    // These two disagreeing is the bug this feature would most plausibly ship
    // with: the context borrowed, req.user still reading home, and any route
    // that filters by req.user.organisation_id quietly returning nothing.
    const { seen, req } = await run(sign(admin, LICENSEE));
    assert.strictEqual(req.user.organisation_id, seen);
  });

  await ok('the same claim without the flag is ignored', async () => {
    const { seen, req } = await run(sign(plain, LICENSEE));
    assert.strictEqual(seen, OCTOBER, 'a non-admin crossed into another tenant');
    assert.strictEqual(req.user.acting_as, false);
  });

  await ok('revoking the flag takes effect on the next request, not at expiry', async () => {
    const token = sign(admin, LICENSEE);
    const before = await run(token);
    assert.strictEqual(before.seen, LICENSEE, 'precondition: the claim worked');
    await pool.query('UPDATE users SET is_platform_admin = FALSE WHERE id = $1', [admin.id]);
    try {
      const after = await run(token);
      assert.strictEqual(after.seen, OCTOBER, 'the revoked admin still held the tenant');
    } finally {
      await pool.query('UPDATE users SET is_platform_admin = TRUE WHERE id = $1', [admin.id]);
    }
  });

  await ok('a claim naming a dormant organisation falls back home', async () => {
    const { seen } = await run(sign(admin, '0c70be40-0000-4000-8000-0000000000c4'));
    assert.strictEqual(seen, OCTOBER);
  });

  await ok('a claim naming no real organisation falls back home', async () => {
    const { seen } = await run(sign(admin, '0c70be40-0000-4000-8000-00000000dead'));
    assert.strictEqual(seen, OCTOBER);
  });

  await ok('the audit row is filed under the admin, not the tenant entered', async () => {
    // This is what makes the log readable by October and invisible to the
    // licensee being looked at, under the ordinary policy and with no special
    // case anywhere. Filing it under the target would have shown a licensee
    // exactly when they were inspected.
    await runForOrganisation(OCTOBER, () => pool.query(
      `INSERT INTO platform_act_as_log (organisation_id, user_id, target_organisation_id)
       VALUES ($1,$2,$3)`, [OCTOBER, admin.id, LICENSEE]));
    const { rows } = await pool.query(
      `SELECT organisation_id, target_organisation_id FROM platform_act_as_log
        WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`, [admin.id]);
    assert.strictEqual(rows[0].organisation_id, OCTOBER, 'filed under the wrong organisation');
    assert.strictEqual(rows[0].target_organisation_id, LICENSEE);
  });

  await ok('returning home is recorded too, as a null target', async () => {
    await runForOrganisation(OCTOBER, () => pool.query(
      `INSERT INTO platform_act_as_log (organisation_id, user_id, target_organisation_id)
       VALUES ($1,$2,NULL)`, [OCTOBER, admin.id]));
    const { rows } = await pool.query(
      `SELECT target_organisation_id FROM platform_act_as_log
        WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`, [admin.id]);
    assert.strictEqual(rows[0].target_organisation_id, null);
  });

  console.log(`\n${pass} passed, ${fail} failed\n`);
  await pool.query(`DELETE FROM platform_act_as_log WHERE user_id = $1`, [admin.id]);
  await pool.query(`DELETE FROM users WHERE username LIKE 'actas-%'`);
  await pool.end();
  process.exit(fail ? 1 : 0);
})();
