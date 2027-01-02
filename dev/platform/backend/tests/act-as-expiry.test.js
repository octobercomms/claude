// The two-hour deadline on an act-as claim.
//
// The session cookie lasts 24 hours. The borrowed tenant must not. A browser
// left open overnight would otherwise wake up still inside a licensee's data,
// and the next thing typed into it would be filed against their tenant.

const assert = require('node:assert');
const { test } = require('node:test');
const jwt = require('jsonwebtoken');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-local-run';
const { issueToken, actAsLive, ACT_AS_TTL_SECONDS } = require('../src/authToken');

const user = { id: 'u1', username: 'dan', role: 'admin' };
const decode = (t) => jwt.verify(t, process.env.JWT_SECRET);

test('two hours, not twenty-four', () => {
  assert.strictEqual(ACT_AS_TTL_SECONDS, 7200);
});

test('a token with no act-as carries no deadline', () => {
  const p = decode(issueToken(user));
  assert.strictEqual(p.act_as, undefined);
  assert.strictEqual(p.act_as_exp, undefined);
  assert.strictEqual(actAsLive(p), false);
});

test('acting as stamps a deadline about two hours out', () => {
  const p = decode(issueToken(user, 'org-2'));
  assert.strictEqual(p.act_as, 'org-2');
  const seconds = p.act_as_exp - Math.floor(Date.now() / 1000);
  assert.ok(seconds > 7100 && seconds <= 7200, `deadline ${seconds}s away`);
});

test('and the session itself still lasts a day', () => {
  const p = decode(issueToken(user, 'org-2'));
  const sessionSeconds = p.exp - Math.floor(Date.now() / 1000);
  assert.ok(sessionSeconds > 86000, `session only ${sessionSeconds}s`);
  assert.ok(p.exp > p.act_as_exp, 'the claim must lapse before the session does');
});

test('live inside the window', () => {
  const p = decode(issueToken(user, 'org-2'));
  assert.strictEqual(actAsLive(p, Date.now()), true);
  assert.strictEqual(actAsLive(p, Date.now() + 119 * 60 * 1000), true);
});

test('lapsed the other side of it', () => {
  const p = decode(issueToken(user, 'org-2'));
  assert.strictEqual(actAsLive(p, Date.now() + 121 * 60 * 1000), false);
  assert.strictEqual(actAsLive(p, Date.now() + 23 * 3600 * 1000), false,
    'a token still valid as a session must not still be acting as');
});

// NOTE: this assertion holds whether or not actAsLive keeps its explicit
// act_as_exp guard — deleting that line leaves this green, because
// Number(undefined) * 1000 is NaN and NaN > now is already false. So it pins
// the BEHAVIOUR, not the guard. Checked by falsifying on 2 Jan 2027.
test('a claim minted before the deadline existed counts as lapsed', () => {
  // Forged by hand, because issueToken cannot produce one any more. An old
  // token in someone's browser must drop home, not be trusted for its full day.
  const legacy = jwt.sign({ ...user, act_as: 'org-2' }, process.env.JWT_SECRET, { expiresIn: '24h' });
  const p = decode(legacy);
  assert.strictEqual(p.act_as, 'org-2');
  assert.strictEqual(actAsLive(p), false);
});

test('rubbish in the claim does not read as live', () => {
  assert.strictEqual(actAsLive(null), false);
  assert.strictEqual(actAsLive({}), false);
  assert.strictEqual(actAsLive({ act_as: 'x', act_as_exp: 'soon' }), false);
  assert.strictEqual(actAsLive({ act_as_exp: 9e12 }), false, 'a deadline with no tenant is nothing');
});
