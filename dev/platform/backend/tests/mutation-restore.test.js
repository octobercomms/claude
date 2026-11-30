// A mutation runner that is killed must not leave the mutation on disk.
//
// The mutation tests edit real source files, run other tests against the
// damage, and restore in a `finally`. That covers a thrown error and not a
// signal: Node runs no `finally` on SIGTERM.
//
// On 30 November that cost a committed bug. A backend suite run with
// `timeout 120` per file killed composition-fx-mutations mid-mutation, the
// mutated line stayed in the working tree, and the next `git add -A` committed
// `at: 0.5` into compositionTemplate.mjs — every generated video effect
// starting half a second into the timeline. CI caught it on
// composition-fx-pixels, not on the mutation test, and the stray diff was then
// reverted the wrong way round before anyone worked out which value was right.
//
// The reason this needs a test of its own rather than a careful code review:
// nothing about the mutation runners looks wrong. The `finally` is there, it is
// correct, and it reads as sufficient. The gap is only visible if you kill one
// and look at `git status` afterwards, which is exactly what this does.
//
//   node tests/mutation-restore.test.js

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

let passed = 0;
const ok = (what, fn) => { fn(); passed += 1; console.log(`PASS  ${what}`); };

const TESTS = __dirname;
const REPO = path.resolve(__dirname, '../../../..');

// Every runner that edits source files and restores them.
const RUNNERS = [
  'caption-match-mutations.test.js',
  'composition-fx-mutations.test.js',
  'composition-mutations.test.js',
  'composition-playback-mutations.test.js',
  'composition-render-mutations.test.js',
  'composition-timeline-mutations.test.js',
  'structure-label-mutations.test.js',
];

ok('every mutation runner installs the signal restore', () => {
  // A new runner added without this line is the same bug again, and it will
  // not show up until somebody runs the suite under a timeout.
  const missing = RUNNERS.filter(f => {
    const src = fs.readFileSync(path.join(TESTS, f), 'utf8');
    return !/_restoreOnExit/.test(src);
  });
  assert.deepStrictEqual(missing, [],
    `these edit source files and will leave a mutation behind if killed: ${missing.join(', ')}`);
});

ok('and the list above is still every runner there is', () => {
  // The check is only worth having while it covers them all. A runner that is
  // not on the list is not checked by the assertion above.
  const found = fs.readdirSync(TESTS)
    .filter(f => f.endsWith('.test.js'))
    .filter(f => {
      const src = fs.readFileSync(path.join(TESTS, f), 'utf8');
      return /function restore\(\)/.test(src) && /writeFileSync/.test(src);
    })
    .sort();
  assert.deepStrictEqual(found, [...RUNNERS].sort(),
    'the set of source-mutating runners has changed — add it to RUNNERS here and wire '
    + '_restoreOnExit into it');
});

// ── the behaviour, not the wiring ───────────────────────────────────────────

const dirty = () => execFileSync('git', ['status', '--porcelain'], { cwd: REPO, encoding: 'utf8' }).trim();

(async () => {
  const before = dirty();

  // Start a real runner and kill it once it has actually mutated something.
  // Timing matters: killing before the first write proves nothing, so this
  // waits for the tree to go dirty rather than sleeping a fixed interval.
  const child = spawn(process.execPath, [path.join(TESTS, 'composition-fx-mutations.test.js')], {
    cwd: path.resolve(__dirname, '..'), stdio: 'ignore',
  });

  let sawMutation = false;
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (dirty() !== before) { sawMutation = true; break; }
    if (child.exitCode !== null) break;
    await new Promise(r => setTimeout(r, 120));
  }

  if (sawMutation) {
    // Wait for the real 'exit' event, not for exitCode to stop being null.
    //
    // The runner spends most of its life inside execSync running other test
    // files, which blocks the event loop, so its signal handler cannot run
    // until that returns. A first version polled exitCode with a 15s deadline
    // and then compared immediately, which sampled the tree while the child
    // was still alive and reported a failure that was really a race.
    await new Promise((resolve) => {
      const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* gone */ } }, 180_000);
      child.on('exit', () => { clearTimeout(timer); resolve(); });
      child.kill('SIGTERM');
    });
    // The handler writes the files back as it exits; let the writes land.
    await new Promise(r => setTimeout(r, 500));
  } else {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }

  ok('the runner really does mutate a tracked file', () => {
    // Without this the test below passes for the wrong reason: a runner that
    // never writes anything leaves a clean tree whatever the handlers do.
    assert.ok(sawMutation,
      'the working tree never went dirty, so nothing was killed mid-mutation and the real '
      + 'assertion below would have been vacuous');
  });

  ok('and the tree is clean again after it is killed', () => {
    const after = dirty();
    assert.strictEqual(after, before,
      `killing the runner left changes behind:\n${after}\n\n`
      + 'This is how at: 0.5 was committed into compositionTemplate.mjs on 30 November.');
  });

  console.log(`\n${passed} passed, 0 failed`);
})().catch(e => { console.error(e); process.exit(1); });
