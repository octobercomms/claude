/**
 * Guards that the SQL in src/ only names tables that exist.
 *
 *   node tests/sql-tables.test.js
 *
 * tests/sql-columns.test.js checks COLUMNS, on a narrow list of tables. This
 * checks the other half, and it exists because of what that gap cost.
 *
 * `reelOutcomes.record()` read `SELECT width, height FROM assets`. There has
 * never been a table called `assets`; the table is `client_assets`. The query
 * threw on every judgement that carried an asset id — which is every
 * judgement the caption pipeline makes — and record() catches and returns
 * null by design, so nothing surfaced anywhere. The reel outcomes loop was
 * learning from the assetless fallback path alone, and had been for as long
 * as the line existed. It was found on 14 December by running
 * tests/reel-outcomes.db.test.js, which had never been in CI.
 *
 * A wrong table name cannot be caught by reading the code: a template literal
 * parses fine, and the only thing that runs the query is the feature. So this
 * reads every SQL literal in src/, works out which names are tables and which
 * are CTEs, subquery aliases or prose, and checks the rest against the schema
 * the migrations actually build.
 *
 * It is deliberately conservative. A literal is only treated as SQL when it
 * begins as a complete statement, and the parts of it that are not SQL — line
 * comments, `${}` interpolations, quoted strings like 'Revoked from Corbel' —
 * are blanked before anything is matched, because a FROM inside prose is not
 * a source.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const MIG = path.join(ROOT, 'migrations');
const SRC = path.join(ROOT, 'src');

// Google Ads Query Language is not SQL over this schema: its FROM names a
// Google resource (campaign, customer_client, keyword_view, …) that exists on
// Google's side and nowhere here.
const NOT_OUR_SQL = new Set([path.join(SRC, 'connectors', 'google.js')]);

// Names that are referenced on purpose although the migrations do not build
// them. Each one needs a reason; an empty entry is not an exemption.
const TOLERATED = {
  url_gap_prospects:
    'contactDedup repoints it inside a try/catch alongside tables that "may not '
    + 'exist in older deployments". No migration here creates it, so the UPDATE '
    + 'always throws and is always swallowed. Left as the code intends rather '
    + 'than deleted on a hunch — see the comment at the call site.',
};

// Words that can follow FROM/JOIN without naming a table.
const NOISE = new Set([
  'select', 'lateral', 'unnest', 'generate_series', 'only', 'values', 'rows',
  'set', 'where', 'returning', 'as', 'dual',
  // FOR UPDATE SKIP LOCKED
  'skip',
]);

/** Every table and view the migrations build, including renames. */
function knownTables() {
  const known = new Set();
  for (const f of fs.readdirSync(MIG).filter((f) => f.endsWith('.sql'))) {
    const sql = fs.readFileSync(path.join(MIG, f), 'utf8');
    for (const m of sql.matchAll(
      /CREATE\s+(?:UNLOGGED\s+)?(?:TABLE|VIEW|MATERIALIZED\s+VIEW)\s+(?:IF\s+NOT\s+EXISTS\s+)?"?([a-z_][a-z0-9_]*)"?/gi
    )) known.add(m[1].toLowerCase());
    for (const m of sql.matchAll(
      /ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?"?([a-z_][a-z0-9_]*)"?\s+RENAME\s+TO\s+"?([a-z_][a-z0-9_]*)"?/gi
    )) known.add(m[2].toLowerCase());
  }
  return known;
}

function jsFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...jsFiles(p));
    else if (e.name.endsWith('.js') && !NOT_OUR_SQL.has(p)) out.push(p);
  }
  return out;
}

/**
 * Is this literal a SQL statement, rather than a string that opens with a word
 * that happens to be a keyword? `'update audience'` is an error label, not an
 * UPDATE, so each form has to carry the rest of its own shape.
 */
function looksLikeStatement(s) {
  return (/^\s*WITH\b/i.test(s) && /\bAS\s*\(/i.test(s))
    || (/^\s*SELECT\b/i.test(s) && /\bFROM\b/i.test(s))
    || /^\s*INSERT\s+INTO\s+"?[a-z_]/i.test(s)
    || /^\s*UPDATE\s+"?[a-z_][a-z0-9_]*"?\s+SET\b/i.test(s)
    || /^\s*DELETE\s+FROM\s+"?[a-z_]/i.test(s)
    || /^\s*TRUNCATE\b/i.test(s);
}

/** Blank everything inside the statement that is not SQL. */
function stripNonSql(sql) {
  return sql
    .replace(/--[^\n]*/g, ' ')
    .replace(/\$\{[^}]*\}/g, ' ')
    .replace(/'(?:[^'\\]|\\.)*'/g, "''")
    // `x IS DISTINCT FROM y` is a comparison; its FROM names nothing.
    .replace(/\bIS\s+(?:NOT\s+)?DISTINCT\s+FROM\b/gi, ' ');
}

/** Names bound inside the statement itself: CTEs and subquery aliases. */
function localNames(sql) {
  const local = new Set();
  for (const m of sql.matchAll(/([a-z_][a-z0-9_]*)\s+AS\s*\(/gi)) local.add(m[1].toLowerCase());
  for (const m of sql.matchAll(/\)\s*(?:AS\s+)?([a-z_][a-z0-9_]*)/gi)) local.add(m[1].toLowerCase());
  return local;
}

function unknownReferences() {
  const known = knownTables();
  const found = new Map();
  let scanned = 0;
  for (const file of jsFiles(SRC)) {
    const src = fs.readFileSync(file, 'utf8');
    const literals = [
      ...src.matchAll(/`([^`]*)`/g),
      ...src.matchAll(/'((?:[^'\\\n]|\\.){12,})'/g),
      ...src.matchAll(/"((?:[^"\\\n]|\\.){12,})"/g),
    ];
    for (const lit of literals) {
      if (!looksLikeStatement(lit[1])) continue;
      scanned += 1;
      const sql = stripNonSql(lit[1]);
      const local = localNames(sql);
      for (const m of sql.matchAll(
        /\b(?:FROM|JOIN|INSERT\s+INTO|UPDATE|TRUNCATE(?:\s+TABLE)?)\s+(?:ONLY\s+)?"?([a-z_][a-z0-9_]*)"?/gi
      )) {
        const t = m[1].toLowerCase();
        if (NOISE.has(t) || local.has(t) || t.startsWith('pg_')
          || t === 'information_schema' || known.has(t)) continue;
        if (!found.has(t)) found.set(t, new Set());
        found.get(t).add(path.relative(ROOT, file));
      }
    }
  }
  return { found, scanned, known };
}

const { found, scanned, known } = unknownReferences();

test('the migrations build a schema worth checking against', () => {
  assert.ok(known.size > 150, `only ${known.size} tables read out of the migrations — the parser has stopped working`);
  assert.ok(known.has('client_assets'), 'client_assets is missing, so the schema was not read');
  assert.ok(scanned > 1000, `only ${scanned} SQL literals found in src/ — the scanner has stopped working`);
});

test('every table named in src/ SQL exists in the schema', () => {
  const bad = [...found].filter(([t]) => !(t in TOLERATED));
  const lines = bad.map(([t, where]) => `  ${t} — ${[...where].join(', ')}`);
  assert.strictEqual(bad.length, 0,
    `SQL names ${bad.length} table(s) the migrations never create:\n${lines.join('\n')}\n`
    + 'Either the name is wrong, or the table is missing, or it belongs in TOLERATED with a reason.');
});

test('the tolerated names are still referenced, so the list does not rot', () => {
  for (const [name, why] of Object.entries(TOLERATED)) {
    assert.ok(why && why.length > 40, `${name} needs a real reason, not a placeholder`);
    assert.ok(found.has(name),
      `${name} is in TOLERATED but nothing references it any more — remove the entry`);
  }
});

console.log(`sql-tables: ${scanned} SQL literals over ${known.size} known tables`);
