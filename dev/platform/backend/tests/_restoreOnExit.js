// Put the source files back when a mutation runner is killed.
//
// The mutation tests edit real source files on disk, run other tests against
// the damage, and restore in a `finally`. That covers a thrown error. It does
// not cover a signal: Node runs no `finally` on SIGTERM, so a runner killed
// partway through leaves the mutation sitting in the working tree.
//
// Which is not hypothetical. On 30 November a backend suite run with
// `timeout 120` per file killed composition-fx-mutations mid-mutation, the
// mutated line survived in the tree, and the next `git add -A` committed
// `at: 0.5` into compositionTemplate.mjs — every generated video effect
// starting half a second late. CI caught it, on composition-fx-pixels rather
// than on the mutation test itself, and the diff was confusing enough that it
// was then "restored" the wrong way round before anyone worked out which value
// was correct.
//
// The damage is worse than a failed test because it outlives the run. Whoever
// is at the keyboard sees a modified file they did not edit, in code they may
// not know, with no indication it came from a test.
//
// Handlers only, by design: this does not swallow the signal or change the
// exit code. A killed test still dies, and still fails. It just does not leave
// the repository dirty on the way out.

/**
 * Restore on the ways a process can end without running `finally`.
 *
 * @param {() => void} restore  idempotent; called at most once
 */
function restoreOnExit(restore) {
  let done = false;
  const once = () => {
    if (done) return;
    done = true;
    try { restore(); } catch { /* exiting anyway; a throw here hides the real cause */ }
  };

  // The two a timeout or a Ctrl-C sends. Re-raise with the default handler so
  // the exit code still says "killed by a signal" rather than a clean 0, which
  // a CI runner reads as a pass.
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
    process.on(sig, () => {
      once();
      process.removeAllListeners(sig);
      process.kill(process.pid, sig);
    });
  }

  // A throw outside the try, and an exit from anywhere else in the file.
  process.on('uncaughtException', (err) => { once(); throw err; });
  process.on('exit', once);

  return once;
}

module.exports = { restoreOnExit };
