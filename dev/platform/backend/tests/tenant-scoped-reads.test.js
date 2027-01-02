// Queries that read a person's own account record must not go through the
// tenant-scoped connection.
//
// `users` is tenant-scoped. While a platform admin acts as a licensee,
// app.organisation_id is the licensee's, so a plain `db.query` against `users`
// keyed on the admin's own id matches NOTHING. Measured as a plain role on
// 2 Jan 2027: 1 row at home, 0 while acting as. The read lost the admin's type
// scale; the UPDATE reported success and changed nothing.
//
// This is a SOURCE-level guard on purpose. A .db suite cannot prove it: that
// harness connects as `postgres`, a superuser, which bypasses RLS even on a
// FORCE'd table, so the wrong connection passes there exactly like the right
// one. See docs/corbel/agent-guide.md.

const assert = require('node:assert');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const SRC = path.join(__dirname, '..', 'src');

// Strip comments, so a statement quoted in a comment is not mistaken for code.
function code(file) {
  return fs.readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (e.name.endsWith('.js')) out.push(full);
  }
  return out;
}

test('uiPrefs reads and writes the user record through identityQuery', () => {
  const src = code(path.join(SRC, 'routes', 'uiPrefs.js'));
  // Anchor on each mention of the column and look back to the call that owns
  // it, rather than trying to match two different string-literal styles.
  const hits = [];
  const re = /\bui_prefs\b/g;
  let m;
  while ((m = re.exec(src))) {
    const before = src.slice(Math.max(0, m.index - 400), m.index);
    const call = before.match(/db\.(\w+)\(\s*(?:`|')?[^;]*$/);
    if (call) hits.push({ fn: call[1], at: m.index });
  }
  assert.ok(hits.length >= 2, `expected the read and the write, found ${hits.length}`);
  const wrong = hits.filter((h) => h.fn !== 'identityQuery');
  assert.deepStrictEqual(wrong.map((h) => h.fn), [],
    `a ui_prefs statement still goes through db.${wrong.map((h) => h.fn).join('/')}`);
});

test('nothing else reads the users table through the tenant connection by id alone', () => {
  // A sweep, so the next route to read someone's own record is caught here
  // rather than by a licensee noticing their admin's settings vanish.
  const offenders = [];
  for (const file of walk(SRC)) {
    if (file.endsWith(path.join('src', 'db.js'))) continue;
    const src = code(file);
    // db.query(...) whose SQL touches `FROM users` or `UPDATE users` and keys
    // on an id. Deliberately narrow: this is about a person's own record.
    const re = /db\.query\(\s*`([^`]*(?:FROM users|UPDATE users)[^`]*)`/gi;
    let m;
    while ((m = re.exec(src))) {
      if (/WHERE\s+id\s*=\s*\$1/i.test(m[1])) {
        offenders.push(`${path.relative(SRC, file)}: ${m[1].replace(/\s+/g, ' ').slice(0, 90)}`);
      }
    }
    // The single-line form the fix replaced.
    const re2 = /db\.query\('([^']*(?:FROM users|UPDATE users)[^']*)'/gi;
    while ((m = re2.exec(src))) {
      if (/WHERE\s+id\s*=\s*\$1/i.test(m[1])) {
        offenders.push(`${path.relative(SRC, file)}: ${m[1].replace(/\s+/g, ' ').slice(0, 90)}`);
      }
    }
  }
  assert.deepStrictEqual(offenders, [],
    'these read a person\u2019s own record through the tenant connection, so they '
    + 'return nothing while a platform admin is acting as a licensee:\n  '
    + offenders.join('\n  '));
});

test('the guard can actually see a violation', () => {
  // Otherwise the sweep above passes by finding nothing it knows how to match.
  const sample = "db.query('SELECT ui_prefs FROM users WHERE id = $1', [userId]);";
  assert.match(sample, /db\.query\('([^']*(?:FROM users|UPDATE users)[^']*)'/);
  assert.ok(/WHERE\s+id\s*=\s*\$1/i.test(sample));
});
