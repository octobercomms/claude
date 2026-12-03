// Parsing a pasted block of retainers.
//
// The failure this guards is not a line that will not parse — that one
// announces itself. It is a line that parses into the wrong number or the
// wrong client, because a retainer is the denominator of every burn figure
// after it and nothing downstream will question it.
//
//   node --test tests/retainerPaste.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRetainers } from '../src/utils/retainerPaste.js';

const CLIENTS = [
  { id: 'c1', name: 'Falcon Enamelware' },
  { id: 'c2', name: 'Hillcroft Gardens' },
  { id: 'c3', name: 'Atlanta Design Festival' },
  { id: 'c4', name: 'Architourian' },
];

test('the ordinary case', () => {
  const { rows, valid, errors } = parseRetainers(
    'Falcon Enamelware, 10, 2000, GBP\nHillcroft Gardens, 20, 4000, GBP', CLIENTS);
  assert.equal(valid, 2);
  assert.equal(errors, 0);
  assert.deepEqual(
    rows.map(r => [r.client_id, r.hours, r.fee, r.currency]),
    [['c1', 10, 2000, 'GBP'], ['c2', 20, 4000, 'GBP']]);
});

test('the fee and the currency are optional and order does not matter', () => {
  const { rows } = parseRetainers(
    'Falcon Enamelware, 10\nHillcroft Gardens, 20, USD\nArchitourian, 5, EUR, 900', CLIENTS);
  assert.deepEqual(rows.map(r => [r.hours, r.fee, r.currency]),
    [[10, null, 'GBP'], [20, null, 'USD'], [5, 900, 'EUR']]);
});

test('a currency symbol states the currency', () => {
  const { rows } = parseRetainers('Falcon Enamelware, 10, $2000\nArchitourian, 5, €900', CLIENTS);
  assert.deepEqual(rows.map(r => [r.fee, r.currency]), [[2000, 'USD'], [900, 'EUR']]);
});

// ── the trap ───────────────────────────────────────────────────────────────

test('a thousands comma is refused, not read as two fields', () => {
  // "£2,000" splits into "£2" and "000". Taking the first as the fee would
  // file a 2000 retainer as 2, and the burn percentage after it would be
  // nonsense in a direction nobody questions.
  const { rows, errors } = parseRetainers('Falcon Enamelware, 10, £2,000, GBP', CLIENTS);
  assert.equal(errors, 1);
  assert.equal(rows[0].fee, null, 'no fee is guessed');
  assert.match(rows[0].error, /thousands comma/i);
});

test('but a spreadsheet paste, which is tabs, handles the same number', () => {
  const { rows, errors } = parseRetainers('Falcon Enamelware\t10\t£2,000\tGBP', CLIENTS);
  assert.equal(errors, 0);
  assert.deepEqual([rows[0].hours, rows[0].fee, rows[0].currency], [10, 2000, 'GBP']);
});

// ── matching a client ──────────────────────────────────────────────────────

test('a partial name matches when it is unambiguous', () => {
  const { rows } = parseRetainers('Falcon, 10\nHillcroft, 20', CLIENTS);
  assert.deepEqual(rows.map(r => r.client_id), ['c1', 'c2']);
});

test('an ambiguous name is an error, never a pick', () => {
  const clients = [...CLIENTS, { id: 'c5', name: 'Falcon Studio' }];
  const { rows, errors } = parseRetainers('Falcon, 10', clients);
  assert.equal(errors, 1);
  assert.equal(rows[0].client_id, null);
  assert.match(rows[0].error, /matches 2 clients/);
});

test('an exact name wins over a longer partial', () => {
  // Without this, "Falcon" against both "Falcon" and "Falcon Enamelware" would
  // read as ambiguous and refuse a line that is not ambiguous at all.
  const clients = [...CLIENTS, { id: 'c6', name: 'Falcon' }];
  const { rows, errors } = parseRetainers('Falcon, 10', clients);
  assert.equal(errors, 0);
  assert.equal(rows[0].client_id, 'c6');
});

test('a name that matches nothing says so', () => {
  const { rows, errors } = parseRetainers('Nobody Ltd, 10', CLIENTS);
  assert.equal(errors, 1);
  assert.match(rows[0].error, /No client called/);
});

// ── numbers that are not numbers ───────────────────────────────────────────

test('hours that will not parse is an error, not a zero', () => {
  const { rows, errors } = parseRetainers('Falcon Enamelware, ten', CLIENTS);
  assert.equal(errors, 1);
  assert.equal(rows[0].hours, null);
  assert.match(rows[0].error, /not a number of hours/);
});

test('zero and negative hours are refused', () => {
  const { rows } = parseRetainers('Falcon Enamelware, 0\nHillcroft Gardens, -5', CLIENTS);
  assert.equal(rows.filter(r => r.error).length, 2);
  for (const r of rows) assert.match(r.error, /above zero/);
});

test('two numbers after the hours is an error rather than a guess', () => {
  const { rows, errors } = parseRetainers('Falcon Enamelware, 10, 2000, 3000', CLIENTS);
  assert.equal(errors, 1);
  assert.match(rows[0].error, /which is the fee/);
});

test('two currencies on one line is an error', () => {
  const { rows, errors } = parseRetainers('Falcon Enamelware\t10\tGBP\tUSD', CLIENTS);
  assert.equal(errors, 1);
  assert.match(rows[0].error, /Two different currencies/);
});

// ── shape of the paste ─────────────────────────────────────────────────────

test('blank lines and a header row are dropped, not reported as broken', () => {
  const { rows, valid, errors } = parseRetainers(
    'Client, Hours, Fee, Currency\n\nFalcon Enamelware, 10, 2000, GBP\n\n', CLIENTS);
  assert.equal(rows.length, 1);
  assert.equal(valid, 1);
  assert.equal(errors, 0);
});

test('a line with only a client is an error', () => {
  const { rows, errors } = parseRetainers('Falcon Enamelware', CLIENTS);
  assert.equal(errors, 1);
  assert.match(rows[0].error, /at least a client and the hours/);
});

test('every line comes back either way, so the screen can show what it understood', () => {
  const { rows } = parseRetainers(
    'Falcon Enamelware, 10\nNobody Ltd, 5\nHillcroft Gardens, 20', CLIENTS);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map(r => !!r.error), [false, true, false]);
  // The good lines survive a bad one between them.
  assert.deepEqual(rows.filter(r => !r.error).map(r => r.client_id), ['c1', 'c2']);
});

test('decimal hours are kept', () => {
  const { rows } = parseRetainers('Falcon Enamelware, 7.5', CLIENTS);
  assert.equal(rows[0].hours, 7.5);
});
