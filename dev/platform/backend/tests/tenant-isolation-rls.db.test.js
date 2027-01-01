/**
 * A second tenant reads nothing of October's.
 *
 * This is the test the licensing model rests on. Corbel is one install with
 * many logins, so the only thing between one agency and another's client list,
 * invoices and Xero tokens is the set of policies in migration 275.
 *
 * Read the first assertion before anything else. Postgres bypasses row-level
 * security for a superuser even with FORCE set, so an isolation suite run as
 * one passes every check while proving nothing at all. That is not
 * hypothetical: the first version of this work was verified as `postgres` and
 * cheerfully reported both tenants' rows as correct. The suite therefore
 * creates an ordinary role and connects as it, and asserts it is not a
 * superuser first, so the guard can never quietly stop guarding.
 *
 *   node tests/tenant-isolation-rls.db.test.js
 */
'use strict';
const assert = require('assert');
const { Pool } = require('pg');

const ADMIN = {
  host: process.env.DB_HOST || '127.0.0.1',
  port: +(process.env.DB_PORT || 5432),
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || undefined,
  database: process.env.DB_NAME,
};
const ROLE = 'rls_test_tenant';
const GLOBAL = ['schema_migrations', 'platform_settings', 'organisations', 'error_log',
  'oauth_used_states', 'security_audit_runs', 'shopify_gdpr_requests'];
const ORG_A = '0c70be40-0000-4000-8000-000000000001';   // October, from migration 272
const ORG_B = '0c70be40-0000-4000-8000-0000000000b2';   // the licensee

// What each tenant actually owns, straight from the foreign keys, so the
// expected numbers come from the data rather than from this file.
const OWNED_BY = [
  ['clients', 'SELECT count(*) n FROM clients WHERE organisation_id = $1'],
  ['pr_outlets', 'SELECT count(*) n FROM pr_outlets WHERE organisation_id = $1'],
  // Owned by the organisation since migration 278, not by a client. The join
  // this used to do would silently drop every clientless journalist, which is
  // most of a press database, and then agree with an RLS rule that dropped
  // them too. Both wrong, identically, is how that kind of pair passes.
  ['outreach_contacts',
   'SELECT count(*) n FROM outreach_contacts WHERE organisation_id = $1'],
  ['outreach_campaigns',
   'SELECT count(*) n FROM outreach_campaigns ca JOIN clients c ON c.id = ca.client_id WHERE c.organisation_id = $1'],
  ['outreach_tasks',
   `SELECT count(*) n FROM outreach_tasks t
      JOIN outreach_campaigns ca ON ca.id = t.campaign_id
      JOIN clients c ON c.id = ca.client_id WHERE c.organisation_id = $1`],
];

async function dropRole(admin) {
  const { rows } = await admin.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [ROLE]);
  if (!rows.length) return;
  await admin.query(`DROP OWNED BY ${ROLE}`).catch(() => {});
  await admin.query(`DROP ROLE ${ROLE}`).catch(() => {});
}

let pass = 0, fail = 0;
const ok = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message.split('\n')[0]}`); fail++; }
};

// Everything a tenant does runs in one transaction that declares who it is,
// the same way src/db.js scopes a query.
async function asTenant(pool, org, fn) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    if (org) await c.query(`SET LOCAL app.organisation_id = '${org}'`);
    return await fn(c);
  } finally {
    await c.query('ROLLBACK').catch(() => {});
    c.release();
  }
}
const count = async (c, table) => +(await c.query(`SELECT count(*) n FROM ${table}`)).rows[0].n;

(async () => {
  const admin = new Pool(ADMIN);
  // DROP ROLE alone will not remove a role that still holds grants, so a
  // crashed earlier run leaves one behind that cannot be recreated. DROP OWNED
  // releases the privileges first; it needs the role to exist, hence the guard.
  await dropRole(admin);
  await admin.query(`CREATE ROLE ${ROLE} LOGIN PASSWORD 'rls_test'`);
  await admin.query(`GRANT USAGE ON SCHEMA public TO ${ROLE}`);
  await admin.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${ROLE}`);
  await admin.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${ROLE}`);

  // Clear anything a previous local run left behind. CI hands each suite a
  // fresh clone of the template so this is a no-op there, but a suite that
  // cannot be run twice in a row is a suite people stop running.
  await admin.query(`DELETE FROM outreach_tasks WHERE campaign_id IN (
      SELECT ca.id FROM outreach_campaigns ca JOIN clients c ON c.id = ca.client_id
      WHERE c.slug LIKE 'rls-client-%')`);
  await admin.query(`DELETE FROM outreach_campaigns WHERE client_id IN (
      SELECT id FROM clients WHERE slug LIKE 'rls-client-%')`);
  await admin.query(`DELETE FROM outreach_contacts WHERE client_id IN (
      SELECT id FROM clients WHERE slug LIKE 'rls-client-%')`);
  await admin.query(`DELETE FROM clients WHERE slug LIKE 'rls-client-%'`);
  await admin.query(`DELETE FROM pr_outlets WHERE name IN ('outlet a','outlet b','planted')`);
  await admin.query(`DELETE FROM users WHERE username LIKE 'rls-user-%'`);

  // Seed both tenants: a direct row, a client-owned row, and a row three
  // levels down, so the cascade is exercised and not just the root.
  await admin.query(`INSERT INTO organisations (id, name, slug, is_active)
    VALUES ($1,'Licensee Two','licensee-two',TRUE) ON CONFLICT (slug) DO NOTHING`, [ORG_B]);
  const seeded = {};
  for (const [label, org] of [['a', ORG_A], ['b', ORG_B]]) {
    const cl = (await admin.query(
      `INSERT INTO clients (name, slug, organisation_id) VALUES ($1,$2,$3) RETURNING id`,
      [`client ${label}`, `rls-client-${label}`, org])).rows[0].id;
    await admin.query(`INSERT INTO pr_outlets (name, organisation_id) VALUES ($1,$2)`,
      [`outlet ${label}`, org]);
    // A user per tenant, because the template database has none and the
    // identity-escape assertions below are about finding one to log in as.
    await admin.query(
      `INSERT INTO users (username, password_hash, role, organisation_id) VALUES ($1,'x','admin',$2)`,
      [`rls-user-${label}`, org]);
    // organisation_id passed explicitly, not left to the default. Test
    // databases default it to October (tests/apply-test-defaults.js), which is
    // fine for the suites that are not about tenancy and wrong for this one:
    // tenant b's contact would be seeded as October's and the ownership counts
    // would compare one mistake against another.
    const contact = (await admin.query(
      `INSERT INTO outreach_contacts (client_id, organisation_id) VALUES ($1,$2) RETURNING id`,
      [cl, org])).rows[0].id;
    const camp = (await admin.query(
      `INSERT INTO outreach_campaigns (client_id, name) VALUES ($1,$2) RETURNING id`,
      [cl, `campaign ${label}`])).rows[0].id;
    await admin.query(
      `INSERT INTO outreach_tasks (campaign_id, contact_id, channel, task_type)
       VALUES ($1,$2,'email','follow_up')`, [camp, contact]);
    // A journalist belonging to the agency and to none of its clients: the
    // shape five insert sites actually produce, and the shape that went dark
    // under the old client-chained policy.
    const journo = (await admin.query(
      `INSERT INTO outreach_contacts (email, organisation_id) VALUES ($1,$2) RETURNING id`,
      [`rls-journo-${label}@x.test`, org])).rows[0].id;
    seeded[label] = { client: cl, contact, campaign: camp, org, journo };
  }

  const tenant = new Pool({ ...ADMIN, user: ROLE, password: 'rls_test' });
  console.log('\nTenant isolation, enforced by the database\n');

  // The guard over every other assertion in this file.
  await ok('the connecting role is NOT a superuser', async () => {
    const { rows } = await tenant.query(
      'SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user');
    assert.strictEqual(rows[0].rolsuper, false, 'a superuser bypasses RLS: this suite cannot fail');
    assert.strictEqual(rows[0].rolbypassrls, false, 'BYPASSRLS set: this suite cannot fail');
  });

  await ok('every tenant table is FORCED, has a policy, and guards INSERT', async () => {
    const { rows } = await tenant.query(`
      SELECT c.relname,
             c.relforcerowsecurity AS forced,
             EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid) AS has_policy,
             EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid
                     AND p.polwithcheck IS NOT NULL) AS guards_insert
      FROM pg_class c
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
        AND c.relname <> ALL ($1)`, [GLOBAL]);
    const bad = rows.filter(r => !r.forced || !r.has_policy || !r.guards_insert);
    assert.strictEqual(bad.length, 0,
      `${bad.length} table(s) outside the gate: ${bad.slice(0, 5).map(r => r.relname).join(', ')}`);
    assert.ok(rows.length > 200, `expected the whole schema, saw ${rows.length} tables`);
  });

  await ok('no table carries a nullable organisation_id', async () => {
    // Migration 279 made all 44 NOT NULL. This guards the reason rather than
    // the count: a NULL here matches no policy, so the row is invisible to its
    // own owner with nothing logged and no error raised. A later migration that
    // adds the column and forgets the constraint reopens that silently, which
    // is why this asserts the property instead of a number.
    const { rows } = await tenant.query(
      `SELECT table_name FROM information_schema.columns
        WHERE table_schema = 'public' AND column_name = 'organisation_id'
          AND is_nullable = 'YES' ORDER BY table_name`);
    assert.strictEqual(rows.length, 0,
      `nullable organisation_id on: ${rows.map(r => r.table_name).join(', ')}`);
  });

  for (const [label, other] of [['a', 'b'], ['b', 'a']]) {
    await ok(`tenant ${label} sees exactly the rows it owns, at every depth`, async () => {
      // Compared against what the data says it owns, read as the superuser.
      // An earlier version asserted a count of 1 and failed honestly: migration
      // 002 seeds three real clients and 272 gives them to October, so the
      // right answer for October is four, not one. A test that hardcodes the
      // number stops testing ownership and starts testing the fixtures.
      const org = seeded[label].org;
      for (const [t, expectSql] of OWNED_BY) {
        const expected = +(await admin.query(expectSql, [org])).rows[0].n;
        const seen = await asTenant(tenant, org, c => count(c, t));
        assert.strictEqual(seen, expected, `${t}: sees ${seen}, owns ${expected}`);
        assert.ok(expected > 0, `${t}: fixture owns nothing, so this proves nothing`);
      }
      await asTenant(tenant, org, async c => {
        const { rows } = await c.query('SELECT 1 FROM clients WHERE id = $1', [seeded[label].client]);
        assert.strictEqual(rows.length, 1, 'cannot see its own client');
      });
    });

    await ok(`tenant ${label} cannot read tenant ${other}'s rows by id`, async () => {
      await asTenant(tenant, seeded[label].org, async c => {
        for (const [table, id] of [['clients', seeded[other].client],
                                   ['outreach_contacts', seeded[other].contact],
                                   ['outreach_campaigns', seeded[other].campaign]]) {
          const { rows } = await c.query(`SELECT 1 FROM ${table} WHERE id = $1`, [id]);
          assert.strictEqual(rows.length, 0, `${table}: read another tenant's row by id`);
        }
      });
    });

    await ok(`tenant ${label} cannot update or delete tenant ${other}'s rows`, async () => {
      await asTenant(tenant, seeded[label].org, async c => {
        const u = await c.query('UPDATE clients SET name = $1 WHERE id = $2',
          ['stolen', seeded[other].client]);
        assert.strictEqual(u.rowCount, 0, 'updated another tenant\'s client');
        const d = await c.query('DELETE FROM clients WHERE id = $1', [seeded[other].client]);
        assert.strictEqual(d.rowCount, 0, 'deleted another tenant\'s client');
      });
    });
  }

  // USING governs reads; without WITH CHECK a tenant can plant rows on another.
  await ok('a tenant cannot insert a row belonging to another', async () => {
    await asTenant(tenant, ORG_A, async c => {
      await assert.rejects(
        () => c.query(`INSERT INTO pr_outlets (name, organisation_id) VALUES ('planted', $1)`, [ORG_B]),
        /row-level security/i);
    });
  });

  await ok('a tenant cannot insert under another tenant\'s client', async () => {
    await asTenant(tenant, ORG_A, async c => {
      await assert.rejects(
        () => c.query(`INSERT INTO outreach_campaigns (client_id, name) VALUES ($1,'planted')`,
          [seeded.b.client]),
        /row-level security/i);
    });
  });

  // --- the identity escape (migration 276) --------------------------------
  //
  // Without this, 275 breaks every login on the platform: the tenant comes
  // from the authenticated user, and finding that user is a query that the
  // tenant would have to scope. Measured before the escape existed: the login
  // lookup returned 0 rows.
  await ok('the login lookup works with no tenant, via the identity escape', async () => {
    const c = await tenant.connect();
    try {
      await c.query('BEGIN');
      await c.query("SET LOCAL app.identity_lookup = 'on'");
      const { rows } = await c.query('SELECT id FROM users LIMIT 1');
      assert.ok(rows.length >= 1, 'login could not find any user: nobody can sign in');
    } finally { await c.query('ROLLBACK').catch(() => {}); c.release(); }
  });

  await ok('without the escape the same lookup still reads nothing', async () => {
    await asTenant(tenant, null, async c => {
      assert.strictEqual(await count(c, 'users'), 0, 'users readable with no tenant and no escape');
    });
  });

  await ok('the escape reads but cannot write', async () => {
    const c = await tenant.connect();
    try {
      await c.query('BEGIN');
      await c.query("SET LOCAL app.identity_lookup = 'on'");
      const u = await c.query("UPDATE users SET role = 'admin'");
      assert.strictEqual(u.rowCount, 0, 'the identity escape updated a row');
      await assert.rejects(
        () => c.query(`INSERT INTO clients (name, slug, organisation_id) VALUES ('x','rls-escape-probe',$1)`, [ORG_B]),
        /row-level security/i, 'the identity escape inserted a row');
    } finally { await c.query('ROLLBACK').catch(() => {}); c.release(); }
  });

  await ok('the escape does not survive the transaction that set it', async () => {
    const c = await tenant.connect();
    try {
      await c.query('BEGIN');
      await c.query("SET LOCAL app.identity_lookup = 'on'");
      await c.query('COMMIT');
      const { rows } = await c.query("SELECT current_setting('app.identity_lookup', true) AS v");
      assert.ok(!rows[0].v, `the escape is still on: ${rows[0].v}`);
    } finally { c.release(); }
  });

  // A request that never established a context must read nothing, not everything.
  await ok('with no tenant set, nothing is visible', async () => {
    await asTenant(tenant, null, async c => {
      for (const t of ['clients', 'pr_outlets', 'outreach_campaigns', 'outreach_tasks']) {
        assert.strictEqual(await count(c, t), 0, `${t}: visible with no tenant declared`);
      }
    });
  });

  await ok('an unknown tenant reads nothing rather than erroring', async () => {
    await asTenant(tenant, '0c70be40-0000-4000-8000-00000000dead', async c => {
      assert.strictEqual(await count(c, 'clients'), 0);
    });
  });

  // The anonymous public funnel. A visitor has no login and no token, so these
  // inserts arrive with no tenant unless a route establishes one (migration 277
  // names the tenant that owns them). Both halves matter: the insert must be
  // refused rather than filed nowhere, and the lead must not be readable by the
  // tenant that did not take it.
  await ok('a public lead insert with no tenant is refused', async () => {
    await asTenant(tenant, null, async (c) => {
      await assert.rejects(
        () => c.query(
          'INSERT INTO snapshot_leads (url, public_token) VALUES ($1, $2)',
          ['https://rls-funnel-none.test', 'rls-tok-none']),
        /row-level security/i,
        'a submission with no tenant was accepted');
    });
  });

  await ok('a journalist with no client is visible to the agency that holds them', async () => {
    // The whole point of migration 278. Under the old policy this row matched
    // client_id IN (SELECT id FROM clients) with client_id NULL, which is NULL
    // and not true, so it was visible to nobody at all: not to another tenant,
    // which is right, and not to its owner either, which is the bug. Nothing
    // errored and nothing appeared in a log. The press list just got shorter.
    for (const label of ['a', 'b']) {
      await asTenant(tenant, seeded[label].org, async (c) => {
        const { rows } = await c.query(
          'SELECT 1 FROM outreach_contacts WHERE id = $1', [seeded[label].journo]);
        assert.strictEqual(rows.length, 1,
          `tenant ${label} cannot see a journalist it owns`);
      });
    }
  });

  await ok('a journalist with no client is still invisible to another agency', async () => {
    // The other half. Giving the row an owner must not have given it to
    // everyone: a press list is a real asset and the reason a licensee pays.
    for (const [label, other] of [['a', 'b'], ['b', 'a']]) {
      await asTenant(tenant, seeded[other].org, async (c) => {
        const { rows } = await c.query(
          'SELECT 1 FROM outreach_contacts WHERE id = $1', [seeded[label].journo]);
        assert.strictEqual(rows.length, 0,
          `tenant ${other} can read tenant ${label}'s press contact`);
      });
    }
  });

  await ok('a public lead belongs only to the tenant that took it', async () => {
    // Seeded through the admin pool, as the rest of this suite does: asTenant
    // rolls back, so a row written inside one block is gone by the next. The
    // insert path is covered by the refusal case above; this is about who can
    // read the row once it exists.
    const owner = seeded.a.org;
    const other = seeded.b.org;
    await admin.query(
      `INSERT INTO snapshot_leads (url, public_token, organisation_id)
       VALUES ($1, $2, $3)`,
      ['https://rls-funnel-owned.test', 'rls-tok-owned', owner]);

    await asTenant(tenant, owner, async (c) => {
      const { rows } = await c.query(
        'SELECT 1 FROM snapshot_leads WHERE url = $1', ['https://rls-funnel-owned.test']);
      assert.strictEqual(rows.length, 1, 'the owning tenant cannot see its own lead');
    });
    await asTenant(tenant, other, async (c) => {
      const { rows } = await c.query(
        'SELECT 1 FROM snapshot_leads WHERE url = $1', ['https://rls-funnel-owned.test']);
      assert.strictEqual(rows.length, 0, 'another tenant can read this lead');
    });
  });

  console.log(`\n${pass} passed, ${fail} failed\n`);
  await admin.query(
    "DELETE FROM snapshot_leads WHERE url LIKE 'https://rls-funnel-%'");
  await admin.query(
    "DELETE FROM outreach_contacts WHERE email LIKE 'rls-journo-%@x.test'");
  await tenant.end();
  await dropRole(admin);
  await admin.end();
  process.exit(fail ? 1 : 0);
})();
