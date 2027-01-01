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
