// Guard — the backend ships no known-vulnerable dependency.
//
// Why this exists: the Settings → Security audit reported critical 1, high 5,
// moderate 19 on 2 Dec 2026. Nothing in CI had ever looked, so the count had
// been climbing unobserved. Most of it was a dead `jest` devDependency nothing
// imported, dragging in a vulnerable minimatch/glob/cross-spawn cluster.
//
// Two bars, deliberately different, because the risk is different:
//
//   1. The PRODUCTION tree must be clean at every severity. These are the
//      packages that run on the box serving clients. A moderate here is a real
//      exposure and there is no argument for carrying one.
//
//   2. The FULL tree, dev tooling included, must carry no high or critical.
//      Dev advisories are not reachable from production, and gating merges on
//      every upstream moderate in a test runner is how a guard like this gets
//      deleted the first time it blocks unrelated work. High and critical still
//      stop the line.
//
// If this fails, `npm audit` names the package. `npm audit fix` handles most of
// it; for a dependency that pins a vulnerable version exactly, add a scoped
// entry to `overrides` in package.json — @remotion/renderer pinning ws@8.21.0
// is the worked example already in there.
//
// This talks to the registry's advisory endpoint, so it needs network. A
// failure to reach it is reported as exactly that rather than as "clean" — a
// guard that passes when it could not look is worse than no guard.

const { execFileSync } = require('child_process');
const path = require('path');

const BACKEND = path.join(__dirname, '..');

let failures = 0;

/**
 * Report one assertion.
 *
 * @param {string}  label  What was checked.
 * @param {boolean} ok     Whether it held.
 * @param {string}  detail Measured value, so a pass states what it saw.
 */
function check(label, ok, detail = '') {
  const suffix = detail ? `  (${detail})` : '';
  if (ok) {
    console.log(`PASS  ${label}${suffix}`);
    return;
  }
  console.log(`FAIL  ${label}${suffix}`);
  failures += 1;
}

/**
 * Run `npm audit --json` and return its parsed vulnerability counts.
 *
 * npm exits non-zero when it finds anything, so a non-zero exit is not an
 * error here; unparseable output is.
 *
 * @param {string[]} extraArgs e.g. ['--omit=dev']
 * @returns {{counts: object, vulns: object}}
 */
function audit(extraArgs) {
  let stdout;
  try {
    stdout = execFileSync('npm', ['audit', '--json', ...extraArgs], {
      cwd: BACKEND,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 32 * 1024 * 1024,
    });
  } catch (e) {
    // Findings make npm exit 1 while still printing the report, so only treat
    // this as fatal when there is no report to read.
    stdout = e.stdout;
    if (!stdout) {
      console.log(`FAIL  could not run npm audit ${extraArgs.join(' ')}: ${e.message}`);
      failures += 1;
      return null;
    }
  }

  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch (e) {
    console.log(`FAIL  npm audit ${extraArgs.join(' ')} returned unparseable output: ${e.message}`);
    failures += 1;
    return null;
  }

  if (parsed.error) {
    console.log(`FAIL  npm audit ${extraArgs.join(' ')} errored: ${parsed.error.summary || 'unknown'}`);
    failures += 1;
    return null;
  }

  const counts = parsed?.metadata?.vulnerabilities;
  if (!counts) {
    console.log(`FAIL  npm audit ${extraArgs.join(' ')} reported no metadata — cannot confirm anything`);
    failures += 1;
    return null;
  }
  return { counts, vulns: parsed.vulnerabilities || {} };
}

/** Name the offenders, so a failure says what to go and fix. */
function offenders(vulns, severities) {
  return Object.entries(vulns)
    .filter(([, v]) => severities.includes(v.severity))
    .map(([name, v]) => `${name}@${v.range} (${v.severity})`)
    .sort();
}

// ---------------------------------------------------------------------------
// 1. Production dependencies: clean at every severity.
// ---------------------------------------------------------------------------
const prod = audit(['--omit=dev']);
if (prod) {
  const { counts, vulns } = prod;
  const total = counts.total || 0;
  const named = offenders(vulns, ['critical', 'high', 'moderate', 'low', 'info']);
  check(
    'production dependencies carry no known vulnerability',
    total === 0,
    total === 0
      ? 'critical 0, high 0, moderate 0, low 0'
      : `critical ${counts.critical}, high ${counts.high}, moderate ${counts.moderate}, `
        + `low ${counts.low} — ${named.join(', ')}`
  );
}

// ---------------------------------------------------------------------------
// 2. The whole tree, dev included: no high, no critical.
// ---------------------------------------------------------------------------
const all = audit([]);
if (all) {
  const { counts, vulns } = all;
  const serious = (counts.critical || 0) + (counts.high || 0);
  const named = offenders(vulns, ['critical', 'high']);
  check(
    'no high or critical anywhere, dev dependencies included',
    serious === 0,
    serious === 0
      ? `critical 0, high 0 (moderate ${counts.moderate}, low ${counts.low} tolerated in dev)`
      : `critical ${counts.critical}, high ${counts.high} — ${named.join(', ')}`
  );
}

console.log(failures ? `\n${failures} failed` : '\n2 passed, 0 failed');
process.exit(failures ? 1 : 0);
