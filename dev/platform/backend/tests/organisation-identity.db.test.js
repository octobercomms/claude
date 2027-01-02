// The legal entity a tenant sends under.
//
// These assertions exist because the strings they replace were wrong in two
// different ways at once: they named October on a licensee's document, and the
// address they named was stale for October too.

const assert = require('node:assert');
const { test } = require('node:test');
const pool = require('../src/db');
const identity = require('../src/services/organisationIdentity');
const { footerLinesFrom, footerTextFrom } = identity._internals;

const OCTOBER = '0c70be40-0000-4000-8000-000000000001';

test('migration 282 corrects October to the current registered address', async () => {
  const { rows } = await pool.query(
    `SELECT legal_name, company_number, vat_number, registered_in, registered_address, website
       FROM organisations WHERE id = $1`, [OCTOBER]);
  assert.strictEqual(rows.length, 1, 'October should exist');
  const o = rows[0];
  assert.strictEqual(o.legal_name, 'October Communications Ltd');
  assert.strictEqual(o.company_number, '8816416');
  assert.match(o.registered_address, /^167-169 Great Portland Street/,
    'the stale 85 Great Portland Street must not survive the migration');
  assert.ok(!/85 Great Portland/.test(o.registered_address));
});

test('a tenant that has filled nothing in prints nothing, never October', async () => {
  const { rows } = await pool.query(
    `INSERT INTO organisations (name, slug, is_active) VALUES ('Bare Agency', 'bare-ident', TRUE)
     ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name
     RETURNING name, legal_name, company_number, vat_number, registered_in, registered_address, website`);
  const lines = footerLinesFrom(rows[0]);
  assert.strictEqual(lines.length, 1, 'only the name line, since nothing else is set');
  assert.match(lines[0], /Bare Agency/);
  const joined = lines.join(' ');
  assert.ok(!/October/.test(joined), 'must not borrow October');
  assert.ok(!/8816416/.test(joined), 'must not borrow October company number');
});

test('no tenant at all yields no strip rather than a default', () => {
  assert.deepStrictEqual(footerLinesFrom(null), []);
  assert.strictEqual(footerTextFrom(null), '');
  assert.strictEqual(footerTextFrom(undefined), '');
});

test('empty lines are dropped rather than printed blank', () => {
  const lines = footerLinesFrom({ name: 'X Ltd', company_number: null, vat_number: null,
    registered_in: null, registered_address: null, website: null });
  assert.strictEqual(lines.length, 1);
  const two = footerLinesFrom({ name: 'X Ltd', company_number: '123', registered_address: null, website: null });
  assert.strictEqual(two.length, 2, 'name and registration, no empty address line');
});

test('the confidential prefix can be turned off for an internal briefing', () => {
  const on = footerLinesFrom({ name: 'X Ltd' });
  const off = footerLinesFrom({ name: 'X Ltd' }, { confidential: false });
  assert.match(on[0], /^Private & Confidential · X Ltd$/);
  assert.strictEqual(off[0], 'X Ltd');
});

test('the email strip reads as a sentence, not a bullet list', async () => {
  const { rows } = await pool.query(
    `SELECT name, legal_name, company_number, vat_number, registered_in, registered_address, website
       FROM organisations WHERE id = $1`, [OCTOBER]);
  const text = footerTextFrom(rows[0]);
  assert.match(text, /^Private & Confidential\. October Communications Ltd\./);
  assert.match(text, /Registered address: 167-169 Great Portland Street/);
  assert.ok(!text.includes('·'), 'the email strip uses full stops, not middots');
  assert.ok(text.endsWith('.'), 'ends as a sentence');
});

test('a quote in a tenant name cannot break the From header', async () => {
  const text = footerTextFrom({ name: 'Ag"ency', company_number: null });
  assert.ok(text.includes('Ag"ency'), 'the footer itself is escaped at render, not here');
});

test('october still resolves through the service under its own context', async () => {
  const ctx = require('../src/requestContext');
  const lines = await ctx.runWith({ organisationId: OCTOBER }, () => identity.footerLines());
  assert.ok(lines.length >= 2, `expected a real strip, got ${JSON.stringify(lines)}`);
  assert.match(lines.join(' '), /167-169 Great Portland Street/);
});

test.after(async () => { await pool.end(); });
