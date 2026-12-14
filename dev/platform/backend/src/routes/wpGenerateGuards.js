// Pure guard logic for the WordPress-plugin managed-key proxies
// (POST /api/wp-connect/generate and POST /api/wp-connect/image). Split out
// from wpConnect.js so the security-critical checks — connector status gate,
// model allow-list, prompt shape, and the per-client burst limiter — can be
// unit-tested without a DB or HTTP. See tests/wp-generate-guards.test.js.

// Only these models may be proxied — never pass a client-supplied model
// straight through to Anthropic. Overridable via WP_PLUGIN_MODELS
// (comma-separated) so a new model can be allowed without a code change.
const ALLOWED_MODELS = (process.env.WP_PLUGIN_MODELS ||
  'claude-haiku-4-5-20251001,claude-sonnet-5,claude-opus-5')
  .split(',').map(s => s.trim()).filter(Boolean);

// How large a schema may be, serialised. A JSON Schema for an article is a
// few hundred bytes; this is loose enough never to be met by a real one and
// tight enough that a paired site cannot post a megabyte of nested schema.
const MAX_SCHEMA_BYTES = 20000;

/**
 * The structured-output format to forward, or null when there is none.
 *
 * Structured outputs are why the blog can put a 1,400-word HTML article
 * inside a JSON string at all: the API guarantees the reply parses, instead
 * of the model hand-escaping several thousand characters and the whole
 * article being thrown away when one quote inside the prose is not escaped.
 *
 * Only `{ format: { type: 'json_schema', schema } }` is forwarded, rebuilt
 * field by field rather than passed through, so a paired site cannot reach
 * any other part of the request body through this field.
 *
 * Returns undefined for "absent" and null for "present and malformed", which
 * assessGenerate turns into a 400 rather than quietly dropping the schema:
 * a silent drop looks identical to success until an article fails to parse a
 * week later.
 */
function jsonSchemaFormat(outputConfig) {
  if (outputConfig === undefined || outputConfig === null) return undefined;
  const format = outputConfig && outputConfig.format;
  if (!format || typeof format !== 'object') return null;
  if (format.type !== 'json_schema') return null;
  const schema = format.schema;
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return null;
  let serialised;
  try {
    serialised = JSON.stringify(schema);
  } catch (e) {
    return null; // circular, so not a schema
  }
  if (!serialised || serialised.length > MAX_SCHEMA_BYTES) return null;
  return { type: 'json_schema', schema };
}

// Non-DB request checks, in the order the plugin's error contract expects.
// Returns { code, message }; code 200 means "proceed to the cost-cap check".
//   403 — connector revoked/inactive, or a model that isn't allow-listed
//   400 — malformed request (no messages, or an output_config we won't send)
function assessGenerate({ connectorStatus, model, messages, output_config }) {
  if (connectorStatus && connectorStatus !== 'active') {
    return { code: 403, message: 'Connection revoked.' };
  }
  if (!ALLOWED_MODELS.includes(String(model || ''))) {
    return { code: 403, message: 'Model not permitted.' };
  }
  if (!Array.isArray(messages) || messages.length === 0) {
    return { code: 400, message: 'Missing messages.' };
  }
  if (jsonSchemaFormat(output_config) === null) {
    return { code: 400, message: 'Malformed output_config — expected { format: { type: "json_schema", schema } }.' };
  }
  return { code: 200, message: 'ok' };
}

// ─── HERO IMAGES ─────────────────────────────────────────────────────────────
// A managed site has no image key of its own, so the plugin asks the platform
// to draw the hero. Until this shipped the platform had no image endpoint, the
// call 404'd, and every autopilot post went out with no picture while the
// screen said nothing was wrong.

// The model that draws it, and what one image costs. Both overridable so a
// swap is configuration, not a release: WP_PLUGIN_IMAGE_MODEL is a fal model
// slug, WP_PLUGIN_IMAGE_PRICE_USD the per-image price to bill against the cap.
const IMAGE_MODEL = process.env.WP_PLUGIN_IMAGE_MODEL || 'fal-ai/nano-banana-pro';
const IMAGE_PRICE_USD = Number(process.env.WP_PLUGIN_IMAGE_PRICE_USD) > 0
  ? Number(process.env.WP_PLUGIN_IMAGE_PRICE_USD) : 0.15;

// An art-direction line for one hero. A real one is a sentence or two; this is
// loose enough never to be met by one and tight enough that a paired site
// cannot post an essay to be rendered.
const MAX_PROMPT_CHARS = 2000;

// What the drawn image is for, so the model composes for a blog header rather
// than a square. Fixed here rather than taken from the request: the plugin has
// no business choosing how October spends its image budget.
const IMAGE_ASPECT = '16:9';

/**
 * Non-DB checks for an image request. Same contract as assessGenerate, and the
 * same order: who is asking before what they asked for.
 *   403 — connector revoked/inactive
 *   400 — no usable prompt
 * Returns { code, message, prompt } with the prompt trimmed and capped, so the
 * caller sends the checked value rather than re-reading the body.
 */
function assessImage({ connectorStatus, prompt }) {
  if (connectorStatus && connectorStatus !== 'active') {
    return { code: 403, message: 'Connection revoked.', prompt: '' };
  }
  const text = typeof prompt === 'string' ? prompt.trim() : '';
  if (!text) {
    return { code: 400, message: 'Missing prompt.', prompt: '' };
  }
  return { code: 200, message: 'ok', prompt: text.slice(0, MAX_PROMPT_CHARS) };
}

// Fixed-window in-memory burst limiter, keyed per client. A safety net on top
// of the router-wide rate limit. `now` is injectable for deterministic tests.
function makeBurstLimiter({ max = 20, windowMs = 60_000 } = {}) {
  const hits = new Map();
  return function allow(key, now = Date.now()) {
    const recent = (hits.get(key) || []).filter(t => now - t < windowMs);
    if (recent.length >= max) { hits.set(key, recent); return false; }
    recent.push(now);
    hits.set(key, recent);
    return true;
  };
}

module.exports = {
  ALLOWED_MODELS, MAX_SCHEMA_BYTES, jsonSchemaFormat, assessGenerate,
  IMAGE_MODEL, IMAGE_PRICE_USD, MAX_PROMPT_CHARS, IMAGE_ASPECT, assessImage,
  makeBurstLimiter,
};
