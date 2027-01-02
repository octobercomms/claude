// The picture above the article.
//
// On a managed site the plugin holds no image key, so it asks the platform to
// draw the hero. The platform had no image endpoint: the call 404'd, the
// plugin fell through to a Gemini key the site does not have, and every
// autopilot post went out with no picture while nothing on the screen said so.
//
// What is pinned here is everything that call can do without a person
// watching. It is signed or it is nothing; it is checked against the monthly
// cap BEFORE fal is paid, counting the article and the hero as one bill; it
// asks for exactly one landscape image; it gives up before the plugin's own
// timeout, because a site that hangs up first pays for a picture it never
// receives; and when it fails it says why, in fal's words, rather than
// returning a post with a blank space above it.
//
// The DB, the encryption helper and fal are stubbed, so this spends nothing
// and needs no Postgres.
//
//   node tests/wp-connect-image.test.js

const path = require('path');
const crypto = require('crypto');
const assert = require('assert');
const BE = path.join(__dirname, '..');

const SECRET = 'test-refresh-secret';
let connectorStatus = 'active';
let monthlyCap = null;
let spendRows = [{ spend: '0', period: '2026-12' }];
let lastSpendSql = '';

// ── stubs ───────────────────────────────────────────────────────────────────
require.cache[require.resolve(path.join(BE, 'src/db.js'))] = {
  id: path.join(BE, 'src/db.js'), filename: path.join(BE, 'src/db.js'), loaded: true,
  exports: (() => {
    const answer = async (sql) => {
      if (/FROM connectors/.test(sql)) {
        // organisation_id comes back with the connector because verifySignature
        // establishes the tenant from it before calling next(). A stub without
        // it sends the route down the "no organisation" path, not the one
        // under test.
        return { rows: [{ id: 'conn-1', status: connectorStatus, credentials: 'enc',
                          organisation_id: '0c70be40-0000-4000-8000-00000000cafe' }] };
      }
      if (/api_cost_events/.test(sql)) { lastSpendSql = sql; return { rows: spendRows }; }
      return { rows: [] };
    };
    // identityQuery answers the same way: which of the two a caller uses is
    // about the tenant on the connection, which a stub has no notion of.
    return { query: answer, identityQuery: answer };
  })(),
};
require.cache[require.resolve(path.join(BE, 'src/utils/encryption.js'))] = {
  id: 'enc', filename: 'enc', loaded: true,
  exports: {
    encrypt: v => v,
    decrypt: () => ({ refresh_secret: SECRET, ...(monthlyCap ? { monthly_cap_usd: monthlyCap } : {}) }),
  },
};
let falCalls = [];
let falBehaviour = () => ({ url: 'https://fal.media/files/hero.png', urls: ['https://fal.media/files/hero.png'] });
require.cache[require.resolve(path.join(BE, 'src/connectors/fal.js'))] = {
  id: 'fal', filename: 'fal', loaded: true,
  exports: { run: async (model, input, opts) => { falCalls.push({ model, input, opts }); return falBehaviour(); } },
};

const express = require('express');
const router = require(path.join(BE, 'src/routes/wpConnect.js'));
const app = express();
app.use(express.json({ verify: (req, res, buf) => { req.rawBody = buf; } }));
app.use('/api/wp-connect', router);

async function post(body, { clientId = 'client-1', skew = 0, badSig = false } = {}) {
  const raw = JSON.stringify(body);
  const ts = String(Math.floor(Date.now() / 1000) + skew);
  const sig = crypto.createHmac('sha256', badSig ? 'wrong' : SECRET).update(raw).digest('hex');
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/wp-connect/image`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Corbel-Client': clientId, 'X-Signature': sig, 'X-Timestamp': ts,
      'X-Corbel-Version': '1.18.0',
    },
    body: raw,
  });
  return { status: res.status, body: await res.json() };
}

let failed = 0;
const check = async (name, fn) => {
  falCalls = [];
  try { await fn(); console.log(`  ok   ${name}`); }
  catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
};

const server = app.listen(0, async () => {
  await check('a signed request draws a hero and reports the spend', async () => {
    spendRows = [{ spend: '0.4231', period: '2026-12' }];
    const r = await post({ prompt: 'Editorial hero image. A quiet studio, north light.', post_title: 'X' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.image_url, 'https://fal.media/files/hero.png');
    assert.strictEqual(r.body.model, 'fal-ai/nano-banana-pro');
    assert.deepStrictEqual(r.body.spend, { month_to_date_usd: 0.5731, cap_usd: 20, period: '2026-12' });
    assert.strictEqual(falCalls.length, 1, 'one image, one call');
    assert.strictEqual(falCalls[0].input.num_images, 1);
    assert.strictEqual(falCalls[0].input.aspect_ratio, '16:9');
    assert.strictEqual(falCalls[0].input.prompt, 'Editorial hero image. A quiet studio, north light.');
    assert.strictEqual(falCalls[0].opts.feature, 'wp_plugin_image');
    assert.strictEqual(falCalls[0].opts.clientId, 'client-1');
    assert.strictEqual(falCalls[0].opts.costUsd, 0.15);
    assert.ok(falCalls[0].opts.timeoutMs < 180_000, 'must give up before the plugin does');
  });

  await check('the cap counts the article and the hero together', async () => {
    assert.ok(/feature LIKE 'wp_plugin\\_%'/.test(lastSpendSql),
      `the spend query no longer covers every wp_plugin feature: ${lastSpendSql}`);
  });

  await check('a site at the cap is refused before anything is billed', async () => {
    spendRows = [{ spend: '19.95', period: '2026-12' }];
    const r = await post({ prompt: 'anything' });
    assert.strictEqual(r.status, 409);
    assert.match(r.body.message, /cap/i);
    assert.strictEqual(falCalls.length, 0, 'nothing may be drawn once the cap is reached');
  });

  await check('room for the article but not the picture still refuses the picture', async () => {
    // 19.90 + 0.15 is over 20: an image is charged whole, so "almost room" is
    // no room. The text path would still be allowed at this figure.
    spendRows = [{ spend: '19.90', period: '2026-12' }];
    const r = await post({ prompt: 'anything' });
    assert.strictEqual(r.status, 409);
    assert.strictEqual(falCalls.length, 0);
  });

  await check('a per-client cap overrides the default', async () => {
    monthlyCap = 50; spendRows = [{ spend: '25', period: '2026-12' }];
    const r = await post({ prompt: 'anything' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.spend.cap_usd, 50);
    monthlyCap = null;
  });

  await check('a revoked site is refused', async () => {
    connectorStatus = 'revoked'; spendRows = [{ spend: '0', period: '2026-12' }];
    const r = await post({ prompt: 'anything' });
    assert.strictEqual(r.status, 403);
    assert.strictEqual(falCalls.length, 0);
    connectorStatus = 'active';
  });

  await check('an unsigned or misdated request never reaches the model', async () => {
    assert.strictEqual((await post({ prompt: 'x' }, { badSig: true })).status, 401);
    assert.strictEqual((await post({ prompt: 'x' }, { skew: 9999 })).status, 401);
    assert.strictEqual(falCalls.length, 0);
  });

  await check('an empty prompt is a 400, not a blank picture', async () => {
    const r = await post({ prompt: '   ' });
    assert.strictEqual(r.status, 400);
    assert.strictEqual(falCalls.length, 0);
  });

  await check('a fal failure comes back with fal’s own reason', async () => {
    falBehaviour = () => { throw new Error('fal fal-ai/nano-banana-pro submit failed (403): no credit'); };
    const r = await post({ prompt: 'x' });
    assert.strictEqual(r.status, 502);
    assert.match(r.body.message, /403.*no credit/);
    falBehaviour = () => ({ url: 'https://fal.media/files/hero.png' });
  });

  await check('a model that returns nothing is reported, not passed off as success', async () => {
    falBehaviour = () => ({ url: null, urls: [] });
    const r = await post({ prompt: 'x' });
    assert.strictEqual(r.status, 502);
    assert.match(r.body.message, /no image/i);
    falBehaviour = () => ({ url: 'https://fal.media/files/hero.png' });
  });

  server.close();
  if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
  console.log('\nall passed');
});
