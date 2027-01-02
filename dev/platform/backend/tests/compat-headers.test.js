/**
 * Headers that cross a deployment boundary.
 *
 * The OMI to Corbel rename renamed these on both sides in one commit, which is
 * only safe when both sides deploy together. Three do not:
 *
 *   X-Corbel-Client / -Version   WordPress plugin, installed on client sites
 *   X-Corbel-Signature           Shopify app, deployed to Shopify separately
 *
 * The platform always deploys first, so every caller still on an older build
 * sends the old name. For the Shopify signature that is not a degraded
 * feature, it is a 401 on every request.
 *
 * The plugin's own CI guard caught this, but for the wrong reason: it objected
 * that shipping code changed without a version bump. The version was the
 * symptom. The cause was that the earlier check for external consumers
 * searched for the literal X-OMI-Key rather than the pattern X-OMI-*, found
 * one consumer, and concluded there was only one.
 *
 * These assertions fail if someone drops a fallback before the clients have
 * moved. That is a decision to make by looking at what is still calling, not
 * by guessing a date, so nothing here expires on its own.
 *
 * No network, no database.
 *   node tests/compat-headers.test.js
 */
'use strict';
const assert = require('assert');
const { compatHeader } = require('../src/utils/compatHeader');

const reqWith = h => ({ get: n => h[n.toLowerCase()] });
let pass = 0, fail = 0;
const ok = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

console.log('\nCross-boundary headers\n');

ok('the current name is used when sent', () => {
  assert.strictEqual(compatHeader(reqWith({ 'x-corbel-client': 'abc' }), 'X-Corbel-Client', 'X-OMI-Client'), 'abc');
});

ok('an older client sending the legacy name still works', () => {
  assert.strictEqual(compatHeader(reqWith({ 'x-omi-client': 'abc' }), 'X-Corbel-Client', 'X-OMI-Client'), 'abc');
});

ok('the current name wins when a client sends both', () => {
  assert.strictEqual(
    compatHeader(reqWith({ 'x-corbel-client': 'new', 'x-omi-client': 'old' }), 'X-Corbel-Client', 'X-OMI-Client'),
    'new');
});

ok('an empty current name falls back rather than returning empty', () => {
  assert.strictEqual(compatHeader(reqWith({ 'x-corbel-client': '', 'x-omi-client': 'old' }), 'X-Corbel-Client', 'X-OMI-Client'), 'old');
});

ok('neither present is undefined, so callers still reject it', () => {
  assert.strictEqual(compatHeader(reqWith({}), 'X-Corbel-Client', 'X-OMI-Client'), undefined);
});

// The routes have to actually use the helper. Asserting the behaviour of the
// helper alone would pass just as happily with nothing calling it.
const fs = require('fs');
for (const [file, header] of [
  ['src/routes/shopifyApp.js', 'X-OMI-Signature'],
  ['src/routes/wpConnect.js', 'X-OMI-Client'],
  ['src/routes/wpConnect.js', 'X-OMI-Version'],
]) {
  ok(`${file} still accepts ${header}`, () => {
    const src = fs.readFileSync(require('path').join(__dirname, '..', file), 'utf8');
    assert.ok(src.includes(`'${header}'`), `${file} no longer falls back to ${header}`);
  });
}

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
