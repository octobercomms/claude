'use strict';

const { Pool } = require('pg');
const requestContext = require('./requestContext');

const pool = new Pool({
  host: process.env.DB_HOST,
  port: parseInt(process.env.DB_PORT || '5432'),
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
});

pool.on('error', (err) => {
  console.error('Unexpected database error:', err);
});

// Why this file is a wrapper and not the pool.
//
// Row-level security decides what a query may see from a setting on the
// connection it runs on. There are ~1,879 `pool.query` calls here and no
// realistic way to thread a tenant through all of them, so the tenant travels
// in AsyncLocalStorage and this wrapper applies it. Call sites do not change
// and cannot opt out, which is the point: a rule that must be remembered in
// 1,879 places is not a rule.
//
// Scoped per query, not per request. The obvious design holds one transaction
// for the whole request, and it is wrong for this app: the pool defaults to 10
// connections and eight route files call AI providers inline with no job
// queue, so ten slow requests would hold every connection and block everything
// else. Per query, a connection is held for one statement.
//
// The cost was measured on this schema rather than assumed, 2,000 queries each:
//
//   plain pooled query, no scoping      0.118 ms
//   set_config + reset on release       0.225 ms   (+0.107)
//   BEGIN / SET LOCAL / COMMIT          0.169 ms   (+0.051)
//
// The transaction form is both cheaper and safer. SET LOCAL unwinds at COMMIT,
// so a connection cannot go back to the pool still carrying the last tenant's
// id, which is exactly the leak this phase exists to prevent.
//
// With no tenant in context a query runs unscoped, the policies match nothing
// and it reads zero rows. Deliberate: the other default hands whoever forgot
// the context somebody else's data and looks like it worked. Crons have no
// request, so they must loop over organisations and run each tenant's work
// inside a context. That is Phase C and it has to land before RLS is enabled
// in production, or the overnight jobs will quietly do nothing.

// The id is interpolated rather than bound, because SET LOCAL takes no
// parameters and binding would cost the extra round trip this design exists to
// avoid. So it is validated to a strict UUID first: a string matching this
// cannot carry a quote, and anything else is a bug worth failing loudly on.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const db = {
  async query(...args) {
    const held = requestContext.dbClient();
    if (held) return held.query(...args);

    const organisationId = requestContext.organisationId();
    if (!organisationId) return pool.query(...args);

    if (!UUID.test(organisationId)) {
      throw new Error(`Refusing to scope a query: organisation id is not a UUID (${organisationId})`);
    }

    const client = await pool.connect();
    try {
      await client.query(`BEGIN; SET LOCAL app.organisation_id = '${organisationId}'`);
      const result = await client.query(...args);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch { /* connection is going back anyway */ }
      throw err;
    } finally {
      client.release();
    }
  },

  // Finds out WHO is calling, before there is a tenant to scope by.
  //
  // Authentication is a loop: a query is scoped by the tenant on its
  // connection, the tenant comes from the authenticated user, and finding that
  // user is a query. Something has to read one row from outside the gate or
  // nobody can log in. Migration 276 is the other half of this and explains
  // why the escape is SELECT-only and why it covers two tables.
  //
  // Use it for identity lookup and nothing else. It is deliberately easy to
  // audit: every hit of `grep -rn identityQuery src/` should be a query that
  // answers "who is this" or reads a person's own account record, not one that
  // reads a tenant's data. Anything that runs after identity is known belongs
  // in a context and goes through query() above.
  //
  // This used to say the count should stay in single figures. It was 23 when
  // that was checked on 2 Jan 2027, so the number was not an invariant anyone
  // was holding to — and a false invariant is worse than none, because the
  // next person either ignores the whole comment or wastes a session trying to
  // honour it. Judge each hit by what it reads, not by the total.
  //
  // The flag is set inside the transaction and unwound by COMMIT, so it cannot
  // be left on for whatever uses the connection next.
  async identityQuery(...args) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN; SET LOCAL app.identity_lookup = 'on'");
      const result = await client.query(...args);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch { /* going back anyway */ }
      throw err;
    } finally {
      client.release();
    }
  },

  // An explicitly checked-out connection escapes the wrapper above, so the
  // tenant goes on it by hand. The 32 existing BEGIN blocks come through here.
  // Session scope, because the caller runs its own transaction; that makes the
  // reset on release mandatory rather than a nicety.
  async connect() {
    const client = await pool.connect();
    const organisationId = requestContext.organisationId();
    if (!organisationId) return client;
    if (!UUID.test(organisationId)) {
      client.release();
      throw new Error(`Refusing to scope a connection: organisation id is not a UUID (${organisationId})`);
    }

    try {
      await client.query('SELECT set_config($1, $2, false)', ['app.organisation_id', organisationId]);
    } catch (err) {
      client.release();
      throw err;
    }

    const release = client.release.bind(client);
    let released = false;
    client.release = (...args) => {
      if (released) return;
      released = true;
      // Destroy the connection if the reset fails: returning one whose tenant
      // we are unsure of is worse than losing it.
      client.query('SELECT set_config($1, NULL, false)', ['app.organisation_id'])
        .then(() => release(...args))
        .catch(() => release(true));
    };
    return client;
  },

  end: (...args) => pool.end(...args),
  on: (...args) => pool.on(...args),

  get totalCount() { return pool.totalCount; },
  get idleCount() { return pool.idleCount; },
  get waitingCount() { return pool.waitingCount; },

  _pool: pool,
};

module.exports = db;
