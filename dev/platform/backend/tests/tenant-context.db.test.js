/**
 * The tenant reaches the database.
 *
 * Row-level security reads the tenant from a setting on the connection the
 * query runs on. Everything in Phase B rests on that setting being there when
 * it should be, absent when it should not, and never surviving on a pooled
 * connection into somebody else's request.
 *
 * The last of those is the one worth a test. A leak there is invisible: every
 * query succeeds, every page renders, and one agency is reading another's
 * rows. It would not show up in a feature test.
 *
 *   node tests/tenant-context.db.test.js
 */
'use strict';
const assert = require('assert');
const db = require('../src/db');
const ctx = require('../src/requestContext');

const ORG_A = '0c70be40-0000-4000-8000-000000000001';
const ORG_B = '0c70be40-0000-4000-8000-0000000000b2';

let pass = 0, fail = 0;
const ok = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};
const setting = async () => {
  const { rows } = await db.query("SELECT current_setting('app.organisation_id', true) AS v");
  return rows[0].v;
};

(async () => {
  console.log('\nTenant context\n');

  await ok('a query outside any context runs unscoped', async () => {
    const v = await setting();
    assert.ok(v === null || v === '', `expected no tenant, got ${JSON.stringify(v)}`);
  });

  await ok('a query inside a context carries that tenant', async () => {
    await ctx.runWith({ organisationId: ORG_A }, async () => {
      assert.strictEqual(await setting(), ORG_A);
    });
  });

  await ok('two contexts do not see each other', async () => {
    await Promise.all([
      ctx.runWith({ organisationId: ORG_A }, async () => {
        await new Promise(r => setTimeout(r, 10));
        assert.strictEqual(await setting(), ORG_A);
      }),
      ctx.runWith({ organisationId: ORG_B }, async () => {
        assert.strictEqual(await setting(), ORG_B);
      }),
    ]);
  });

  // The leak that would not announce itself.
  await ok('no tenant survives on the connection after the context ends', async () => {
    await ctx.runWith({ organisationId: ORG_A }, async () => { await setting(); });
    for (let i = 0; i < 25; i++) {
      const v = await setting();
      assert.ok(v === null || v === '', `tenant leaked to a later query: ${v}`);
    }
  });

  await ok('an explicitly checked-out connection carries the tenant', async () => {
    await ctx.runWith({ organisationId: ORG_B }, async () => {
      const client = await db.connect();
      try {
        const { rows } = await client.query("SELECT current_setting('app.organisation_id', true) AS v");
        assert.strictEqual(rows[0].v, ORG_B);
      } finally { client.release(); }
    });
  });

  await ok('a checked-out connection is cleaned before it goes back', async () => {
    await ctx.runWith({ organisationId: ORG_B }, async () => {
      const c = await db.connect(); c.release();
    });
    await new Promise(r => setTimeout(r, 120));
    for (let i = 0; i < 25; i++) {
      const v = await setting();
      assert.ok(v === null || v === '', `tenant leaked from a released connection: ${v}`);
    }
  });

  // SET LOCAL takes no parameters, so the id is interpolated. That is only
  // safe while it cannot be anything but a UUID.
  await ok('a non-UUID organisation id is refused, not interpolated', async () => {
    const nasty = "x'; DROP TABLE organisations; --";
    await ctx.runWith({ organisationId: nasty }, async () => {
      await assert.rejects(() => db.query('SELECT 1'), /not a UUID/);
    });
    const { rows } = await db.query(
      "SELECT to_regclass('public.organisations') IS NOT NULL AS alive");
    assert.strictEqual(rows[0].alive, true, 'organisations table did not survive');
  });

  console.log(`\n${pass} passed, ${fail} failed\n`);
  await db.end();
  process.exit(fail ? 1 : 0);
})();
