require('dotenv').config();
const fs = require('fs');
const path = require('path');
const pool = require('../src/db');

// Table names come from pg_class, so they are real identifiers rather than
// input, but they are still interpolated into DDL that cannot take a
// parameter. Quote them properly rather than trusting that no table will ever
// be named awkwardly.
function quoteIdent(name) {
  return '"' + String(name).replace(/"/g, '""') + '"';
}

async function runMigrations() {
  const client = await pool.connect();
  try {
    // Ensure migrations table exists
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version VARCHAR(255) PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    const migrationsDir = path.join(__dirname);
    const files = fs.readdirSync(migrationsDir)
      .filter(f => f.endsWith('.sql'))
      .sort();

    for (const file of files) {
      const { rows } = await client.query(
        'SELECT version FROM schema_migrations WHERE version = $1',
        [file]
      );
      if (rows.length > 0) {
        console.log(`Skipping ${file} (already applied)`);
        continue;
      }

      console.log(`Applying ${file}...`);
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      await client.query('BEGIN');
      try {
        // ── Lift FORCE for the duration of this migration ──────────────────
        //
        // This exists because of a production failure on 2 January 2027, and
        // the failure mode is worth stating precisely, because it is silent.
        //
        // deploy.sh creates the app role as the OWNER of every table and not a
        // superuser. Migration 275 sets FORCE ROW LEVEL SECURITY on 208
        // tables, and FORCE is exactly the flag that stops an owner bypassing
        // its own policies. Every policy reads app.organisation_id, which this
        // runner never sets. So from 275 onward, an UPDATE in a migration
        // matched NOTHING: not an error, not a warning, a report of zero rows
        // changed, which is indistinguishable from a backfill that had nothing
        // to do.
        //
        // That is how migration 278 applied cleanly on production and left
        // outreach_contacts.organisation_id entirely NULL, and why 279 then
        // died on "contains null values" with the deploy half-applied and the
        // backend never restarted.
        //
        // Measured, as a non-superuser owner, on a FORCEd table holding two
        // rows with no app.organisation_id set:
        //
        //   plain SELECT                      sees 0 of 2
        //   SET row_security = off            ERROR, with a hint naming
        //                                     NO FORCE as the remedy
        //   ALTER TABLE ... NO FORCE          sees 2 of 2
        //
        // So NO FORCE is the only route, and Postgres says so itself. It is
        // safe here because it happens inside this migration's transaction:
        // the ROLLBACK below restores FORCE along with everything else, so a
        // failed migration cannot leave a table unprotected.
        //
        // Superusers already bypassed FORCE, which is why every local and CI
        // run was green: the .db harness connects as postgres. This makes the
        // owner behave the way the superuser already did, so the environment
        // that deploys stops being the only one where migrations silently do
        // nothing.
        const { rows: forced } = await client.query(
          `SELECT c.relname
             FROM pg_class c
             JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public'
              AND c.relkind = 'r'
              AND c.relforcerowsecurity
            ORDER BY c.relname`
        );
        for (const { relname } of forced) {
          await client.query(`ALTER TABLE public.${quoteIdent(relname)} NO FORCE ROW LEVEL SECURITY`);
        }

        await client.query(sql);

        // Restore exactly what was forced before. A table this migration
        // forced itself is already forced, so it is not in this list and does
        // not need to be: re-forcing it would be a no-op either way.
        for (const { relname } of forced) {
          await client.query(`ALTER TABLE public.${quoteIdent(relname)} FORCE ROW LEVEL SECURITY`);
        }

        await client.query(
          'INSERT INTO schema_migrations (version) VALUES ($1)',
          [file]
        );
        await client.query('COMMIT');
        console.log(`Applied ${file}${forced.length ? ` (FORCE lifted on ${forced.length} tables and restored)` : ''}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${file} failed: ${err.message}`);
      }
    }

    console.log('All migrations complete.');
  } finally {
    client.release();
    await pool.end();
  }
}

runMigrations().catch(err => {
  console.error(err.message);
  process.exit(1);
});
