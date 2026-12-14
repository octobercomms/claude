// Nothing in the backend may name one particular container.
//
// `drives-portable.test.js` has checked this for `../../drives` since 2
// November, after two drives were found unrunnable for days because one
// imported Playwright from `/opt/node-tools/...` and another read a fixture
// from a scratchpad belonging to a session that had ended. The lesson was
// written down and the guard was scoped to the directory where it happened.
//
// On 14 December the same bug was sitting in `tests/`:
// composition-render-e2e.db.test.js did
// `require('/home/user/claude/dev/platform/backend/src/db')` and three more
// like it, plus a scratch directory under
// `/tmp/claude-0/.../3f341b3a-.../scratchpad/e2e`. It passed on the container
// that wrote it, which was the only place it had ever run, and failed on the
// first CI runner that tried with `Cannot find module`.
//
// So the check covers the backend now, not one folder of it. A path like that
// is not a style matter: it is a file that exists on exactly one machine, and
// a suite that cannot start looks identical to one that passed.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DIRS = ['src', 'tests', 'migrations'];
const EXT = /\.(js|mjs|cjs|sql|sh)$/;

// A path written in prose is a description, not a dependency. The comment at
// the top of this file names three of them. Only lines that are code are
// checked, which is why the test is for lines that do not open with a comment
// marker rather than for the absence of the string anywhere in the file.
const isComment = (line) => /^\s*(\/\/|\*|#|--)/.test(line);

const PATTERNS = [
  [/\/home\/[a-z_][a-z0-9_-]*\//, 'a home directory on one machine'],
  [/\/tmp\/claude-/, "a session scratchpad that outlives nothing"],
  [/\/opt\/(node-tools|pw-browsers)\//, "a tool path inside one container image"],
];

function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (EXT.test(e.name)) out.push(full);
  }
  return out;
}

let passed = 0;
const ok = (what, fn) => { fn(); passed += 1; void what; };

const files = DIRS.filter(d => fs.existsSync(path.join(ROOT, d)))
  .flatMap(d => walk(path.join(ROOT, d), []));

ok('there is something to check', () => {
  assert.ok(files.length > 100, `${files.length} files under ${DIRS.join(', ')}`);
});

ok('no code line names one particular machine', () => {
  const bad = [];
  for (const full of files) {
    const rel = path.relative(ROOT, full);
    fs.readFileSync(full, 'utf8').split('\n').forEach((line, i) => {
      if (isComment(line)) return;
      for (const [re, why] of PATTERNS) {
        if (re.test(line)) bad.push(`${rel}:${i + 1} — ${why}`);
      }
    });
  }
  assert.deepStrictEqual(bad, [], `\n  ${bad.join('\n  ')}\n`);
});

// The guard is worth nothing if it cannot see the thing it was written for.
//
// The samples are assembled from pieces rather than written out, because this
// file is inside the directories it scans. An exemption for its own name would
// have done the job and would also have hidden a real absolute path if one
// were ever added here, which is the kind of exemption that quietly becomes
// wrong. HOME is '/home/' + 'someone/'.
const HOME = `/${'home'}/${'someone'}/`;
ok('it would catch the require that started this', () => {
  const sample = `const pool = require('${HOME}checkout/dev/platform/backend/src/db');`;
  assert.ok(!isComment(sample), 'the sample is code, not a comment');
  assert.ok(PATTERNS.some(([re]) => re.test(sample)), 'and a pattern matches it');

  assert.ok(PATTERNS.some(([re]) => re.test(`const S = '/${'tmp'}/claude-0/x/scratchpad/e2e';`)),
    'and the scratchpad form too');

  const described = ` * it used to read ${HOME}checkout/dev/platform/backend/src/db`;
  assert.ok(isComment(described), 'while the same path in prose is left alone');
});

console.log(`${passed} guards, ${files.length} files`);
console.log('---');
console.log('THE BACKEND SURVIVES THE CONTAINER');
