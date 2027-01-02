// The spend caches belong to the tenant asking, not to the process.
//
// budget.js carries three caches. All three were global, which in one install
// serving one agency was simply a cache, and serving several is a leak sitting
// in the path of every AI request:
//
//   _mtdCache    month-to-date spend
//   _capCache    the monthly hard cap, which is a per-tenant SETTING
//   _taskSpendCache  per-task spend, keyed by task name alone
//
// assertUnderHardCap() runs on every call to Claude and reads the first two.
// With them global, one agency spending past its cap paused another agency's
// AI with a message naming a figure they never spent, and the reverse let a
// tenant run past its own cap on somebody else's lower total.
//
// Also pinned here: the AI spend cron is tenant-scoped. It was marked
// scope:'platform' on a comment claiming it polls our Anthropic billing with
// the admin key. It does not; ANTHROPIC_ADMIN_KEY is read in usageTracking.js.
// Every figure it uses comes from api_cost_events, which is tenant-owned, so
// unscoped it read zero rows under RLS and the alert could never fire.

const assert = require('assert');
const fs = require('fs');
const path = require('path');

let passed = 0, failed = 0;
function check(name, fn) {
  try { fn(); console.log(`  PASS  ${name}`); passed++; }
  catch (err) { console.log(`  FAIL  ${name}\n        ${err.message}`); failed++; }
}

const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'services', 'budget.js'), 'utf8');

check('1. there is a tenant cache key', () => {
  assert.ok(/function cacheKey\(\)/.test(src), 'budget.js has no cacheKey()');
  assert.ok(/ctx\.organisationId\(\)/.test(src), 'cacheKey does not ask who is asking');
});

check('2. none of the three caches is a bare object any more', () => {
  for (const name of ['_mtdCache', '_capCache']) {
    const decl = new RegExp(`(let|const)\\s+${name}\\s*=\\s*([^;]+);`).exec(src);
    assert.ok(decl, `${name} not declared`);
    assert.ok(/new Map\(\)/.test(decl[2]),
      `${name} is still a single shared value (${decl[2].trim()}), so every tenant reads the last one's figure`);
  }
});

// Every `key` this file builds must come from cacheKey(). The first version of
// this assertion accepted any variable named `key`, which meant replacing
// cacheKey() with a constant still passed: `const key = 'all'` satisfied it.
// That was caught by trying exactly that, and is the reason the check is
// written against the ASSIGNMENT rather than the use.
check('3. every key a cache uses is derived from cacheKey()', () => {
  const assignments = [...src.matchAll(/(?:const|let)\s+key\s*=\s*([^;]+);/g)].map(m => m[1].trim());
  assert.ok(assignments.length >= 2, `expected a key per cached read, found ${assignments.length}`);
  const notFromTenant = assignments.filter(a => !/cacheKey\(\)/.test(a));
  assert.deepStrictEqual(notFromTenant, [],
    `a cache key is built from something other than the asking tenant: ${notFromTenant.join(', ')}`);
});

check('3b. and no cache is read or written without one', () => {
  const lines = src.split('\n');
  const offenders = [];
  lines.forEach((line, i) => {
    if (!/_mtdCache\.(get|set)|_capCache\.(get|set|delete)|_taskSpendCache\.(get|set)/.test(line)) return;
    if (/cacheKey\(\)|\bkey\b/.test(line)) return;
    offenders.push(`${i + 1}: ${line.trim()}`);
  });
  assert.deepStrictEqual(offenders, [],
    `a cache is touched without any key:\n        ${offenders.join('\n        ')}`);
});

check('4. the task cache is keyed by tenant AND task, not task alone', () => {
  assert.ok(/_taskSpendCache\.(get|set)\(`\$\{cacheKey\(\)\}:\$\{task\}`/.test(src),
    'the task cache is still keyed by task name, so two tenants running the same task share a budget');
});

const sched = fs.readFileSync(path.join(__dirname, '..', 'src', 'services', 'scheduler.js'), 'utf8');

// Checked across the WHOLE block, from this cron.schedule to the next one.
// The first version anchored on the first `});` after the schedule call,
// which is an inner one inside the body, so it inspected the wrong 80
// characters and could not fail. Proven by re-marking the job platform and
// watching it still pass.
check('5. the AI spend cron is not platform-scoped', () => {
  const at = sched.indexOf("cron.schedule('15 8 * * *'");
  assert.ok(at > -1, 'the 08:15 spend check is gone');
  const next = sched.indexOf('cron.schedule(', at + 10);
  const block = next > -1 ? sched.slice(at, next) : sched.slice(at);
  assert.ok(/budget\.dailySpendUsd/.test(block), 'the block found is not the spend check');
  // Comments stripped first. The corrected code carries a block comment
  // explaining why it is NOT platform-scoped, and that comment names the
  // string, so testing the raw text failed on the documentation of the fix.
  const code = block.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.ok(!/scope:\s*'platform'/.test(code),
    'the spend check is still platform-scoped, so it reads api_cost_events with no tenant and sees zero rows');
});

check('6. and the four genuinely platform-scoped jobs are still marked', () => {
  const n = (sched.match(/scope: 'platform'/g) || []).length;
  assert.strictEqual(n, 4,
    `expected the TLS watch, the nonce sweep, the error digest and the security audit to stay platform-scoped, found ${n}`);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
