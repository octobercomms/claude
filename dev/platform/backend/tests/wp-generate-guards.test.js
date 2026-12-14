// The managed-key proxy takes a model request from a paired WordPress site and
// performs it with October's own Anthropic key. Everything a site can put in
// that request is attacker-controlled in principle, so the guards decide what
// reaches Anthropic.
//
// The structured-output field is the newest of those. The plugin sends a JSON
// Schema so the API guarantees the article reply parses; without it a model
// hand-escapes several thousand characters of HTML inside one JSON string and
// gets it wrong eventually. On 10 Dec 2026 it wrote an unescaped quote into
// the body, the value ended at character 2,612, and a week's post was paid for
// and thrown away.
//
// Two things are pinned here. The schema must be rebuilt field by field, so a
// site cannot reach any other part of the request body through output_config.
// And a malformed one must be refused rather than dropped: a silent drop looks
// exactly like success until an article fails to parse a week later.
//
//   node tests/wp-generate-guards.test.js

const assert = require('assert');
const {
  ALLOWED_MODELS, MAX_SCHEMA_BYTES, jsonSchemaFormat, assessGenerate,
  IMAGE_MODEL, IMAGE_PRICE_USD, MAX_PROMPT_CHARS, IMAGE_ASPECT, assessImage,
  makeBurstLimiter,
} = require('../src/routes/wpGenerateGuards');

let failed = 0;
function check(name, fn) {
  try { fn(); console.log(`  ok   ${name}`); }
  catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
}

const OK = { connectorStatus: 'active', model: 'claude-sonnet-5', messages: [{ role: 'user', content: 'hi' }] };
const SCHEMA = { type: 'object', additionalProperties: false, required: ['title'], properties: { title: { type: 'string' } } };

check('a plain request still passes', () => {
  assert.strictEqual(assessGenerate(OK).code, 200);
});

check('a revoked connector is refused before anything else is read', () => {
  assert.strictEqual(assessGenerate({ ...OK, connectorStatus: 'revoked' }).code, 403);
});

check('a model off the list is refused', () => {
  assert.strictEqual(assessGenerate({ ...OK, model: 'gpt-4' }).code, 403);
  assert.strictEqual(assessGenerate({ ...OK, model: '' }).code, 403);
  assert.strictEqual(assessGenerate({ ...OK, model: undefined }).code, 403);
  assert.ok(ALLOWED_MODELS.includes('claude-sonnet-5'), 'the drafting model must stay allow-listed');
  for (const m of ['claude-haiku-4-5-20251001', 'claude-sonnet-5', 'claude-opus-5']) {
    assert.ok(ALLOWED_MODELS.includes(m), `the plugin uses ${m}`);
  }
});

check('the status gate covers every non-active state, and comes first', () => {
  assert.strictEqual(assessGenerate({ ...OK, connectorStatus: 'inactive' }).code, 403);
  assert.strictEqual(assessGenerate({ ...OK, connectorStatus: null }).code, 200,
    'a freshly paired site has no status yet and must still work');
  // Revoked beats a bad model: the site is told it is cut off, not that it
  // picked the wrong model, and nothing downstream is reached either way.
  const v = assessGenerate({ ...OK, connectorStatus: 'revoked', model: 'gpt-4', messages: [] });
  assert.strictEqual(v.code, 403);
  assert.ok(/revoked/i.test(v.message), `expected the revocation first, got: ${v.message}`);
});

check('missing messages is refused however it is absent', () => {
  assert.strictEqual(assessGenerate({ ...OK, messages: undefined }).code, 400);
  assert.strictEqual(assessGenerate({ ...OK, messages: [] }).code, 400);
  assert.strictEqual(assessGenerate({ ...OK, messages: 'hello' }).code, 400);
});

check('no output_config is not an error', () => {
  assert.strictEqual(jsonSchemaFormat(undefined), undefined);
  assert.strictEqual(jsonSchemaFormat(null), undefined);
  assert.strictEqual(assessGenerate(OK).code, 200);
});

check('a well-formed schema passes and comes back rebuilt', () => {
  const out = jsonSchemaFormat({ format: { type: 'json_schema', schema: SCHEMA } });
  assert.deepStrictEqual(Object.keys(out).sort(), ['schema', 'type']);
  assert.strictEqual(out.type, 'json_schema');
  assert.strictEqual(out.schema, SCHEMA);
  assert.strictEqual(assessGenerate({ ...OK, output_config: { format: { type: 'json_schema', schema: SCHEMA } } }).code, 200);
});

check('nothing else on output_config is carried through', () => {
  // The whole point of rebuilding rather than forwarding: a site cannot smuggle
  // another request field in beside the schema.
  const out = jsonSchemaFormat({
    format: { type: 'json_schema', schema: SCHEMA, name: 'x', extra: 'y' },
    effort: 'max',
    tools: [{ type: 'code_execution_20260521', name: 'code_execution' }],
  });
  assert.deepStrictEqual(Object.keys(out).sort(), ['schema', 'type']);
  assert.strictEqual(out.name, undefined);
  assert.strictEqual(out.extra, undefined);
});

check('a malformed output_config is refused, not dropped', () => {
  const bad = [
    { format: null },
    { format: 'json_schema' },
    { format: { type: 'text' } },
    { format: { type: 'json_schema' } },
    { format: { type: 'json_schema', schema: 'not an object' } },
    { format: { type: 'json_schema', schema: [1, 2, 3] } },
    { nope: true },
  ];
  for (const output_config of bad) {
    assert.strictEqual(jsonSchemaFormat(output_config), null, `should be rejected: ${JSON.stringify(output_config)}`);
    const v = assessGenerate({ ...OK, output_config });
    assert.strictEqual(v.code, 400, `assessGenerate should 400 on ${JSON.stringify(output_config)}`);
    assert.ok(/output_config/.test(v.message), 'the message must name the field so the site can fix it');
  }
});

check('an oversized schema is refused', () => {
  const huge = { type: 'object', properties: {} };
  for (let i = 0; i < 2000; i++) huge.properties[`field_${i}`] = { type: 'string', description: 'x'.repeat(20) };
  assert.ok(JSON.stringify(huge).length > MAX_SCHEMA_BYTES, 'the fixture must actually exceed the cap');
  assert.strictEqual(jsonSchemaFormat({ format: { type: 'json_schema', schema: huge } }), null);
});

check('a circular schema is refused rather than thrown on', () => {
  const loop = { type: 'object' };
  loop.self = loop;
  assert.strictEqual(jsonSchemaFormat({ format: { type: 'json_schema', schema: loop } }), null);
});

check('missing messages still 400 ahead of the schema check', () => {
  const v = assessGenerate({ ...OK, messages: [], output_config: { format: null } });
  assert.strictEqual(v.code, 400);
  assert.ok(/messages/i.test(v.message), `expected the messages fault first, got: ${v.message}`);
});

// ── Hero images ──────────────────────────────────────────────────────────────
// The picture above the article is billed per attempt and costs roughly 150x
// the words below it, so the checks that gate it are worth pinning too.

check('an image request with art direction passes, trimmed', () => {
  const v = assessImage({ connectorStatus: 'active', prompt: '  a quiet studio, north light  ' });
  assert.strictEqual(v.code, 200);
  assert.strictEqual(v.prompt, 'a quiet studio, north light',
    'the caller sends the checked value, so it must come back trimmed');
});

check('an image request from a revoked site is refused', () => {
  assert.strictEqual(assessImage({ connectorStatus: 'revoked', prompt: 'anything' }).code, 403);
  assert.strictEqual(assessImage({ connectorStatus: 'inactive', prompt: 'anything' }).code, 403);
  assert.strictEqual(assessImage({ connectorStatus: null, prompt: 'anything' }).code, 200);
});

check('an image request with no usable prompt is refused', () => {
  for (const prompt of [undefined, null, '', '   ', 42, {}, ['a']]) {
    const v = assessImage({ connectorStatus: 'active', prompt });
    assert.strictEqual(v.code, 400, `should be rejected: ${JSON.stringify(prompt)}`);
    assert.strictEqual(v.prompt, '', 'a refused request must carry no prompt onward');
  }
});

check('an essay is capped rather than drawn', () => {
  const v = assessImage({ connectorStatus: 'active', prompt: 'x'.repeat(MAX_PROMPT_CHARS + 5000) });
  assert.strictEqual(v.code, 200);
  assert.strictEqual(v.prompt.length, MAX_PROMPT_CHARS);
});

check('the image settings are a model, a price and a landscape shape', () => {
  assert.ok(/^[\w.-]+\/[\w./-]+$/.test(IMAGE_MODEL), `not a fal model slug: ${IMAGE_MODEL}`);
  assert.ok(IMAGE_PRICE_USD > 0, 'an image that bills nothing would never reach the cap');
  assert.ok(IMAGE_PRICE_USD < 1, `${IMAGE_PRICE_USD} per hero would eat a $20 cap in weeks`);
  assert.strictEqual(IMAGE_ASPECT, '16:9', 'a blog hero is landscape');
});

check('the burst limiter still counts per client', () => {
  const allow = makeBurstLimiter({ max: 2, windowMs: 1000 });
  assert.strictEqual(allow('a', 0), true);
  assert.strictEqual(allow('a', 1), true);
  assert.strictEqual(allow('a', 2), false, 'third call in the window must be refused');
  assert.strictEqual(allow('b', 2), true, 'another client is unaffected');
  assert.strictEqual(allow('a', 1001), true, 'the window moves on');
});

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nall passed');
