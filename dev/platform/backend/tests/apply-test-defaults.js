#!/usr/bin/env node
'use strict';
// Test-only convenience, applied to a test database after the migrations run.
//
// organisation_id is NOT NULL with no default on clients and users, on purpose:
// in production a row with no tenant is invisible under row-level security, so
// the database should refuse one rather than let it sit there looking fine.
//
// That strictness would otherwise mean editing 29 client inserts and every user
// insert across 25-odd suites, inside single-quoted JavaScript strings, for no
// test value: none of those suites is about tenancy, and tenancy has its own
// suite (tenant-isolation.db.test.js) which sets organisations explicitly and
// asserts what must NOT resolve.
//
// So test databases get a default of October's fixed id and production does
// not. The divergence is deliberate and narrow, and it is here rather than in a
// migration so that it cannot reach a real database by accident.
const pool = require('../src/db');
const OCTOBER = '0c70be40-0000-4000-8000-000000000001';

(async () => {
  for (const table of ['clients', 'users']) {
    await pool.query(`ALTER TABLE ${table} ALTER COLUMN organisation_id SET DEFAULT '${OCTOBER}'`);
  }
  await pool.end();
  console.log('test-only organisation defaults applied');
})().catch(err => { console.error(err.message); process.exit(1); });
