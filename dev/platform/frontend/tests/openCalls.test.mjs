// The open-calls read-out helpers.
//
// Worth a suite because both read-outs share them: a boundary that is wrong
// here is wrong in two places at once, and "is this deadline tight" is the only
// judgement either read-out makes on its own.
import { test } from 'node:test';
import assert from 'node:assert';
import { daysUntil, deadlineIsTight, deadlineWord, TIGHT_DAYS }
  from '../src/utils/openCalls.js';

// A fixed clock. Every assertion below is relative to it, so none of them can
// start failing at midnight.
const NOW = new Date(2027, 0, 2, 14, 30);   // Sat 2 Jan 2027, 14:30 local
const on = (y, m, d) => new Date(y, m, d);

test('days are counted from midnight, not from the current hour', () => {
  // Read at half past two in the afternoon, tomorrow is still 1 away.
  assert.strictEqual(daysUntil(on(2027, 0, 3), NOW), 1);
  assert.strictEqual(daysUntil(on(2027, 0, 2), NOW), 0);
  const lateAtNight = new Date(2027, 0, 2, 23, 55);
  assert.strictEqual(daysUntil(on(2027, 0, 3), lateAtNight), 1,
    'read at five to midnight, tomorrow must still be 1 day away');
});

test('a passed deadline counts negative rather than clamping to zero', () => {
  assert.strictEqual(daysUntil(on(2026, 11, 31), NOW), -2);
});

test('no deadline and an unparseable one both read as absent, not as urgent', () => {
  for (const bad of [null, undefined, '', 'whenever']) {
    assert.strictEqual(daysUntil(bad, NOW), null, `${JSON.stringify(bad)} should be null`);
    assert.strictEqual(deadlineIsTight(bad, NOW), false,
      `${JSON.stringify(bad)} must not colour as tight — an unknown deadline would then paint every card red`);
    assert.strictEqual(deadlineWord(bad, NOW), '');
  }
});

test('the tight window includes "next Friday" read on a Saturday', () => {
  // The reason TIGHT_DAYS is 8 and not 7. At 7 this is the boundary that
  // silently excludes the most common way a person says it.
  assert.strictEqual(TIGHT_DAYS, 8);
  assert.strictEqual(deadlineIsTight(on(2027, 0, 9), NOW), true, 'seven days out');
  assert.strictEqual(deadlineIsTight(on(2027, 0, 10), NOW), true, 'eight days out');
  assert.strictEqual(deadlineIsTight(on(2027, 0, 11), NOW), false, 'nine days out is not tight');
});

test('a deadline already gone is still tight, because it needs a decision most', () => {
  assert.strictEqual(deadlineIsTight(on(2026, 11, 20), NOW), true);
});

test('the word does the arithmetic the reader would otherwise do', () => {
  assert.strictEqual(deadlineWord(on(2027, 0, 2), NOW), 'today');
  assert.strictEqual(deadlineWord(on(2027, 0, 3), NOW), 'tomorrow');
  assert.strictEqual(deadlineWord(on(2027, 0, 5), NOW), '3 days left');
  assert.strictEqual(deadlineWord(on(2026, 11, 28), NOW), 'closed');
});
