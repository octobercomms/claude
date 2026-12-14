#!/usr/bin/env node
// Run one administrative statement against the `postgres` database.
//
//   node tests/db-admin.js "CREATE DATABASE dbtest_foo TEMPLATE omi_tpl"
//
// This exists so run-db-tests.sh needs no `psql` on the box. CREATE DATABASE
// cannot run inside a transaction and the suites' own pool points at the
// database under test, so neither the migration runner nor a suite can do it.
// Using the `pg` package the backend already depends on also means the client
// version matches the one the product talks to, rather than whichever psql a
// CI runner image happens to ship — the reason the Design routes step in
// platform-checks.yml was already written against `pg` rather than psql.
//
// Exit 0 on success, 1 with the server's message on failure. Callers that
// expect a statement to fail harmlessly (DROP DATABASE IF EXISTS on a box
// with no server) can ignore the status; callers that must not continue
// without it have to check.
const { Client } = require('pg');

const sql = process.argv[2];
if (!sql) {
  console.error('usage: node tests/db-admin.js "<statement>"');
  process.exit(2);
}

const c = new Client({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || undefined,
  database: 'postgres',
});

c.connect()
  .then(() => c.query(sql))
  .then(() => c.end())
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
