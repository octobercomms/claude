/**
 * Every public route must establish a tenant before it reads anything.
 *
 * A token-gated page is opened by someone with no login, so the request
 * carries no tenant and row-level security hides the row the token names. The
 * page then reports "this link is invalid or has expired" for a link that is
 * perfectly good, and the client cannot tell the difference. Neither can we:
 * there is no error, no log line, nothing in CI. It looks exactly like a stale
 * link, which is the one outcome nobody investigates.
 *
 * That is what happened. Migration 275 turned FORCE ROW LEVEL SECURITY on, the
 * pass that followed scoped ten public routers to a tenant, prPortal was
 * missed, and from then until 2 Jan 2027 every coverage report we sent a client
 * 404'd. Daniel found it by opening one.
 *
 * So this guard is structural rather than behavioural: it asserts that each
 * public router names a tenant-scoping helper at all. A behavioural test would
 * only have covered the routes someone remembered to write a case for, and the
 * bug was precisely a route nobody remembered. The matching db test proves the
 * resolution actually returns rows.
 *
 *   node tests/public-route-tenancy.test.js
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

let passed = 0;
let failed = 0;
function check(label, fn) {
  try { fn(); console.log(`  ok   ${label}`); passed += 1; }
  catch (err) { console.log(`  FAIL ${label}\n       ${err.message}`); failed += 1; }
}

const ROUTES = path.join(__dirname, '..', 'src', 'routes');
const read = (f) => fs.readFileSync(path.join(ROUTES, f), 'utf8');

// Mounted without authentication. Kept as a list rather than derived, because
// the point is to fail when a NEW public router appears and is not added here:
// assertion 3 cross-checks the list against how index.js mounts them.
const PUBLIC_ROUTERS = [
  'prPortal.js', 'publicProposal.js', 'publicBooking.js', 'publicSnapshot.js',
  'prospectingOptout.js', 'unsubscribe.js', 'watchPublic.js', 'oooSuggestions.js',
];

check('1. every public router establishes a tenant', () => {
  const offenders = PUBLIC_ROUTERS.filter((f) => !/runFor[A-Z]\w+\s*\(/.test(read(f)));
  assert.strictEqual(offenders.length, 0,
    `these read without naming a tenant first, so row-level security will hide ` +
    `their rows and the page will report an expired link: ${offenders.join(', ')}. ` +
    `Resolve the tenant from the token (see tenantScope.js) before any read.`);
});

check('2. prPortal resolves both of its token kinds', () => {
  // The route that was missed. Coverage reports and press-release approvals use
  // different tables and different token columns; wiring one and not the other
  // would leave half the client-facing links dead.
  const src = read('prPortal.js');
  assert.ok(/portal_token/.test(src),
    'prPortal no longer resolves the coverage portal_token — coverage reports will 404');
  assert.ok(/review_token/.test(src),
    'prPortal no longer resolves the press review_token — approval pages will 404');
});

check('3. no public router has appeared without being listed here', () => {
  // Derived from how index.js mounts things, so a new unauthenticated router
  // fails this guard rather than silently escaping assertion 1.
  const index = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.js'), 'utf8');
  const mounted = [...index.matchAll(/require\('\.\/routes\/(\w+)'\)/g)].map((m) => `${m[1]}.js`);
  const publicish = mounted.filter((f) => /^(public|pr Portal|prPortal|unsubscribe|watchPublic|ooo|prospectingOptout)/i.test(f));
  const missing = publicish.filter((f) => !PUBLIC_ROUTERS.includes(f));
  assert.strictEqual(missing.length, 0,
    `these look like public routers but are not covered by this guard: ${missing.join(', ')}. ` +
    'Add them to PUBLIC_ROUTERS, or rename if they are in fact authenticated.');
});

check('4. proposals are resolved by organisation, not by a client they lack', () => {
  // proposals hangs off a lead and neither table carries client_id. The lookup
  // selected one anyway, so it raised "column client_id does not exist" on
  // every public proposal link. The column name is the whole bug.
  const src = read('publicProposal.js');
  assert.ok(!/SELECT client_id FROM proposals/.test(src),
    'publicProposal is selecting client_id from proposals again, a column that table ' +
    'has never had. Every public proposal link will 404. Use organisation_id.');
  assert.ok(/SELECT organisation_id FROM proposals/.test(src),
    'publicProposal no longer resolves its tenant by organisation_id');
});

check('5. the organisation-keyed resolver reads the column it promises', () => {
  const scope = fs.readFileSync(path.join(__dirname, '..', 'src', 'tenantScope.js'), 'utf8');
  const fn = scope.match(/async function runForOrganisationToken[\s\S]*?\n\}/);
  assert.ok(fn, 'runForOrganisationToken has moved — this guard needs repointing');
  assert.ok(/rows\[0\]\.organisation_id/.test(fn[0]),
    'runForOrganisationToken no longer reads organisation_id from its lookup');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
