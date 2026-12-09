// Generates lib/schema.js from schema/0001_init.sql so the Worker can apply
// the schema itself. The .sql file stays the only place the schema is
// written; a test fails if the two drift.
import { readFileSync, writeFileSync } from 'node:fs';

const sql = readFileSync(new URL('../schema/0001_init.sql', import.meta.url), 'utf8');
const out = `// GENERATED FROM schema/0001_init.sql. Do not edit.
// Run: node scripts/build-schema.mjs
export const SCHEMA_NAME = '0001_init';
export const SCHEMA_SQL = ${JSON.stringify(sql)};
`;
writeFileSync(new URL('../lib/schema.js', import.meta.url), out);
console.log(`lib/schema.js written, ${sql.length} characters`);
