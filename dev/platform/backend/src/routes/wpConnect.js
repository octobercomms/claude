// Platform-side ingest for the October MI WordPress plugin.
//
// The plugin pushes signed events to these routes (server-initiated egress is
// never WAF-challenged, which is the whole point). This router is mounted
// WITHOUT the platform's session auth — every request authenticates with an
// HMAC-SHA256 signature over the raw body, keyed by the per-site refresh
// secret issued at pairing. The contract is docs/october-mi-wp/API.md.

const express = require('express');
const { runForOrganisation } = require('../tenantScope');
const { compatHeader } = require('../utils/compatHeader');
const crypto = require('crypto');
const pool = require('../db');
const { encrypt, decrypt } = require('../utils/encryption');
const { withDbRetry } = require('../utils/dbRetry');
const claude = require('../services/claude');
const fal = require('../connectors/fal');

const router = express.Router();

// Reject replays: timestamps must be within ±5 minutes of now.
const TS_WINDOW_SECONDS = 5 * 60;

// ─── PAIRING ───────────────────────────────────────────────────────────────
// The one unsigned call. Exchanges a one-time pairing token for the client_id
// and a refresh_secret, and activates the wordpress_plugin connector.
router.post('/pair', async (req, res) => {
  try {
    const { token, site_url, site_name } = req.body || {};
    if (!token) return res.status(400).json({ message: 'Missing pairing token.' });

    // identityQuery: the pairing token IS the credential, and answering "whose
    // site is this" has to happen before there is a tenant to scope by.
    // pairing_tokens reaches its tenant through clients, so it inherits the
    // SELECT-only escape in migration 276. The organisation comes back with it
    // so the writes below can run inside it.
    const { rows } = await pool.identityQuery(
      `SELECT t.client_id, t.used_at, t.expires_at, c.name AS client_name, c.organisation_id
         FROM pairing_tokens t
         JOIN clients c ON c.id = t.client_id
        WHERE t.token = $1 AND t.surface = 'wordpress'`,
      [token]
    );
    if (!rows.length) return res.status(404).json({ message: 'Unknown pairing token. Generate a new one in the dashboard.' });

    const row = rows[0];
    if (row.used_at) return res.status(409).json({ message: 'This pairing token has already been used.' });
    if (row.expires_at && new Date(row.expires_at) < new Date()) {
      return res.status(410).json({ message: 'This pairing token has expired — generate a new one.' });
    }

    const clientId = row.client_id;

    // From here on it writes, so it needs a tenant or WITH CHECK refuses it.
    return runForOrganisation(row.organisation_id, async () => {
      const refreshSecret = crypto.randomBytes(32).toString('hex');
      const creds = {
        client_id: clientId,
        refresh_secret: refreshSecret,
        site_url: site_url || null,
        site_name: site_name || null,
      };

      // Upsert the single wordpress_plugin connector for this client.
      const existing = await pool.query(
        `SELECT id FROM connectors WHERE client_id = $1 AND connector_type = 'wordpress_plugin' LIMIT 1`,
        [clientId]
      );
      if (existing.rows.length) {
        await pool.query(
          `UPDATE connectors SET credentials = $1, status = 'active', error_message = NULL, last_checked = NOW(), updated_at = NOW() WHERE id = $2`,
          [JSON.stringify(encrypt(creds)), existing.rows[0].id]
        );
      } else {
        await pool.query(
          `INSERT INTO connectors (client_id, connector_type, credentials, status, store_label, last_checked)
           VALUES ($1, 'wordpress_plugin', $2, 'active', $3, NOW())`,
          [clientId, JSON.stringify(encrypt(creds)), site_name || null]
        );
      }

      // The runtime, from the moment of pairing, so a site that has not pushed
      // an event yet still answers "what is it running".
      const paired = await pool.query(
        `SELECT id FROM connectors WHERE client_id = $1 AND connector_type = 'wordpress_plugin' LIMIT 1`,
        [clientId]
      );
      if (paired.rows.length) noteRuntime(paired.rows[0].id, req.body, null);

      // Burn the token.
      await pool.query(`UPDATE pairing_tokens SET used_at = NOW() WHERE token = $1`, [token]);

      return res.json({ client_id: clientId, refresh_secret: refreshSecret, client_name: row.client_name });
    });
  } catch (err) {
    console.error('[wp-connect] pair failed:', err.message);
    return res.status(500).json({ message: 'Pairing failed — please try again.' });
  }
});

// ─── SIGNATURE VERIFICATION ──────────────────────────────────────────────────
async function verifySignature(req, res, next) {
  try {
    const clientId = compatHeader(req, 'X-Corbel-Client', 'X-OMI-Client');
    const signature = req.get('X-Signature');
    const timestamp = req.get('X-Timestamp');
    if (!clientId || !signature || !timestamp) {
      return res.status(401).json({ message: 'Missing signature headers.' });
    }

    const skew = Math.abs(Math.floor(Date.now() / 1000) - parseInt(timestamp, 10));
    if (!Number.isFinite(skew) || skew > TS_WINDOW_SECONDS) {
      return res.status(401).json({ message: 'Timestamp outside the acceptable window.' });
    }

    // identityQuery, and it has to come before the signature check: the secret
    // being checked is the one stored on this row. The client id is still
    // unauthenticated at this point, which is why nothing below acts on it
    // until the HMAC has matched.
    const { rows } = await pool.identityQuery(
      `SELECT n.id, n.status, n.credentials, c.organisation_id
         FROM connectors n JOIN clients c ON c.id = n.client_id
        WHERE n.client_id = $1 AND n.connector_type = 'wordpress_plugin' LIMIT 1`,
      [clientId]
    );
    if (!rows.length) return res.status(404).json({ message: 'Site not paired.' });

    const creds = (rows[0].credentials && decrypt(rows[0].credentials)) || {};
    if (!creds.refresh_secret) return res.status(403).json({ message: 'Site not paired.' });

    // HMAC must be computed over the exact raw body bytes the plugin signed.
    const raw = req.rawBody || Buffer.from(JSON.stringify(req.body || {}), 'utf8');
    const expected = crypto.createHmac('sha256', creds.refresh_secret).update(raw).digest('hex');

    let ok = false;
    try {
      const sigBuf = Buffer.from(signature, 'hex');
      const expBuf = Buffer.from(expected, 'hex');
      ok = sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);
    } catch {
      ok = false;
    }
    if (!ok) return res.status(401).json({ message: 'Invalid signature.' });

    req.omiClientId = clientId;
    req.omiConnectorId = rows[0].id;
    req.omiConnectorStatus = rows[0].status;
    req.omiMonthlyCap = Number(creds.monthly_cap_usd) > 0 ? Number(creds.monthly_cap_usd) : null;

    // The signature has matched, so the client id is now trustworthy and the
    // tenant can be established. Every route behind this middleware runs
    // inside it, the same way middleware/auth.js does it for logged-in
    // requests, which is what keeps those routes from having to know about
    // tenancy at all.
    return runForOrganisation(rows[0].organisation_id, () => {
      // Every signed push carries what the site is running. Recorded here,
      // after the signature has been checked, so an unauthenticated caller
      // cannot write a version into a client's row. Fire and forget, and it
      // keeps this tenant: the context follows the call, not the await.
      noteRuntime(rows[0].id, req.body, compatHeader(req, 'X-Corbel-Version', 'X-OMI-Version'));
      next();
    });
  } catch (err) {
    console.error('[wp-connect] signature check failed:', err.message);
    return res.status(500).json({ message: 'Signature verification failed.' });
  }
}

// What the site is running, kept current.
//
// The answer to "which client sites are exposed to a PHP vulnerability" used
// to be a round of phone calls. The plugin now states its runtime on every
// push, so this writes only when something changed or the record is a day old
// — a write on every event would be thousands of pointless updates a day.
//
// Fire and forget: a failure here must never cost the event that carried it.
// Versions are strings from a client site, so they are bounded before storing.
const vstr = (v) => {
  const s = String(v == null ? '' : v).trim().slice(0, 40);
  return /^[\w.\-+]{1,40}$/.test(s) ? s : null;
};

function noteRuntime(connectorId, body, pluginHeader) {
  const php = vstr(body && body.php_version);
  const wp = vstr(body && body.wp_version);
  const plugin = vstr((body && body.plugin_version) || pluginHeader);
  if (!php && !wp && !plugin) return;
  pool.query(
    `UPDATE connectors
        SET php_version = COALESCE($2, php_version),
            wp_version = COALESCE($3, wp_version),
            plugin_version = COALESCE($4, plugin_version),
            versions_seen_at = NOW()
      WHERE id = $1
        AND (php_version IS DISTINCT FROM COALESCE($2, php_version)
          OR wp_version IS DISTINCT FROM COALESCE($3, wp_version)
          OR plugin_version IS DISTINCT FROM COALESCE($4, plugin_version)
          OR versions_seen_at IS NULL
          OR versions_seen_at < NOW() - INTERVAL '1 day')`,
    [connectorId, php, wp, plugin]
  ).catch(e => console.warn('[wp-connect] could not record runtime versions:', e.message));
}

// ─── EVENT INGEST ────────────────────────────────────────────────────────────
// Store the raw event; the wordpress_plugin connector aggregates on read. The
// plugin sends non-blocking and only logs failures, so a simple 2xx/5xx is all
// it consumes.
function ingest(fallbackType) {
  return async (req, res) => {
    try {
      const body = req.body || {};
      const eventType = body.event || fallbackType;
      // The raw event is the durable record — retry past a momentary DB blip
      // so we don't drop a webhook the plugin won't re-send.
      await withDbRetry(() => pool.query(
        `INSERT INTO wp_connect_events (client_id, event_type, payload) VALUES ($1, $2, $3)`,
        [req.omiClientId, eventType, JSON.stringify(body)]
      ));
      // A live event means the connector is healthy — clear any stale error.
      pool.query(
        `UPDATE connectors SET status = 'active', error_message = NULL, last_checked = NOW() WHERE id = $1`,
        [req.omiConnectorId]
      ).catch(() => {});
      return res.json({ ok: true });
    } catch (err) {
      console.error('[wp-connect] ingest failed:', err.message);
      return res.status(500).json({ message: 'Failed to record event.' });
    }
  };
}

// ─── MANAGED-KEY PROXY ───────────────────────────────────────────────────────
// The plugin never holds an Anthropic key: in managed mode it posts the model
// request here and Corbel performs the call with the platform-held key, enforcing
// a model allow-list and a per-client monthly cost cap, and logging the spend.

const {
  assessGenerate, jsonSchemaFormat, assessImage,
  IMAGE_MODEL, IMAGE_PRICE_USD, IMAGE_ASPECT, makeBurstLimiter,
} = require('./wpGenerateGuards');

// Default monthly managed-generation ceiling per client (USD). A per-client
// override can be set as `monthly_cap_usd` in the connector credentials.
const DEFAULT_MONTHLY_CAP_USD = Number(process.env.WP_PLUGIN_MONTHLY_CAP_USD) > 0
  ? Number(process.env.WP_PLUGIN_MONTHLY_CAP_USD) : 20;

// Safety net against a runaway site, on top of the router-wide rate limit.
const allowBurst = makeBurstLimiter();

// Month-to-date managed spend for this client, and the month it covers. Every
// wp_plugin_* feature counts — the article and the hero that goes with it are
// one site's bill, and a cap that only saw the text would let the pictures run
// past it unseen. The period string describes the window this query actually summed,
// so the plugin can tell a figure from this month apart from one left over
// from last, rather than assuming the two clocks agree.
//
// Returned rather than compared here because the site needs the number: a
// managed site has no key of its own, so its own usage counter never records
// anything and the Blog Autopilot screen read "$0.00 spent this month" for
// ever. A screen whose whole purpose is telling the truth about an unattended
// run should not carry a figure that is always zero.
async function monthlySpend(clientId) {
  const { rows } = await pool.query(
    `SELECT COALESCE(SUM(cost_usd), 0) AS spend,
            to_char(date_trunc('month', now()), 'YYYY-MM') AS period
       FROM api_cost_events
      WHERE client_id = $1 AND feature LIKE 'wp_plugin\\_%'
        AND ts >= date_trunc('month', now())`,
    [clientId]
  );
  return { spend: Number(rows[0]?.spend || 0), period: String(rows[0]?.period || '') };
}

router.post('/generate', verifySignature, async (req, res) => {
  try {
    const request = (req.body && req.body.request) || {};

    // Status gate + model allow-list + request shape (revoke also rotates the
    // secret, so the status 403 here is belt-and-braces on top of the 401).
    const verdict = assessGenerate({
      connectorStatus: req.omiConnectorStatus,
      model: request.model,
      messages: request.messages,
      output_config: request.output_config,
    });
    if (verdict.code !== 200) {
      return res.status(verdict.code).json({ message: verdict.message });
    }

    if (!allowBurst(req.omiClientId)) {
      return res.status(409).json({ message: 'Too many requests — slow down.' });
    }
    const cap = req.omiMonthlyCap || DEFAULT_MONTHLY_CAP_USD;
    const before = await monthlySpend(req.omiClientId);
    if (before.spend >= cap) {
      return res.status(409).json({ message: 'Monthly usage cap reached.' });
    }

    // Rebuilt field by field rather than forwarded: the schema reaches
    // Anthropic, nothing else on this object does.
    const format = jsonSchemaFormat(request.output_config);
    const result = await claude.callClaudeProxyDetailed({
      model: request.model,
      max_tokens: request.max_tokens,
      system: request.system,
      messages: request.messages,
      temperature: typeof request.temperature === 'number' ? request.temperature : undefined,
      output_config: format ? { format } : undefined,
      feature: 'wp_plugin_generate',
      clientId: req.omiClientId,
    });
    // `text` keeps the shape older plugin builds read; everything else is
    // additive. The spend figure is the month-to-date total read before this
    // call plus this call's own cost: recordClaudeCost is fire-and-forget, so
    // re-reading the table here would sometimes count this call and sometimes
    // not, and a figure that moves at random is worse than no figure.
    return res.json({
      text: result.text,
      stop_reason: result.stop_reason,
      schema_enforced: result.schema_enforced,
      spend: {
        month_to_date_usd: Number((before.spend + Number(result.cost_usd || 0)).toFixed(4)),
        cap_usd: Number(cap),
        period: before.period,
      },
    });
  } catch (err) {
    console.error('[wp-connect] generate failed:', err.message);
    // A 4xx from the API is a fault in the request the plugin sent — a rejected
    // sampling parameter, an unsupported field — and the site admin can act on
    // it. Swallowing it behind "Generation failed upstream" sent them looking
    // for a connection problem instead. 5xx stays generic.
    const status = err?.status || err?.response?.status;
    if (status >= 400 && status < 500 && err?.message) {
      return res.status(502).json({ message: `The model API rejected the request: ${err.message}` });
    }
    return res.status(502).json({ message: 'Generation failed upstream.' });
  }
});

// ─── MANAGED HERO IMAGES ─────────────────────────────────────────────────────
// Same bargain as /generate, for pictures. A managed site holds no image key,
// so it sends the art direction and the platform draws the hero with October's
// fal account, bills it against the same monthly cap, and returns a URL.
//
// Before this existed the plugin called here, got a 404, treated it as "not
// shipped yet" and fell through to a Gemini key the site does not have. The
// result was a run of posts published with no picture, and a screen that said
// nothing was wrong. The failure modes below all answer with a reason.
router.post('/image', verifySignature, async (req, res) => {
  try {
    const verdict = assessImage({
      connectorStatus: req.omiConnectorStatus,
      prompt: (req.body && req.body.prompt),
    });
    if (verdict.code !== 200) {
      return res.status(verdict.code).json({ message: verdict.message });
    }
    if (!allowBurst(req.omiClientId)) {
      return res.status(409).json({ message: 'Too many requests — slow down.' });
    }

    // Checked before drawing, because the bill lands whether or not we like
    // the result. An image is ~150x the cost of the article it sits above.
    const cap = req.omiMonthlyCap || DEFAULT_MONTHLY_CAP_USD;
    const before = await monthlySpend(req.omiClientId);
    if (before.spend + IMAGE_PRICE_USD > cap) {
      return res.status(409).json({ message: 'Monthly usage cap reached.' });
    }

    // 150s, inside the plugin's own 180s HTTP timeout: a site that gives up
    // first pays for an image nobody receives.
    const result = await fal.run(
      IMAGE_MODEL,
      { prompt: verdict.prompt, num_images: 1, aspect_ratio: IMAGE_ASPECT },
      {
        feature: 'wp_plugin_image',
        clientId: req.omiClientId,
        costUsd: IMAGE_PRICE_USD,
        timeoutMs: 150_000,
      }
    );
    if (!result.url) {
      return res.status(502).json({ message: 'The image model returned no image.' });
    }

    return res.json({
      image_url: result.url,
      model: IMAGE_MODEL,
      spend: {
        month_to_date_usd: Number((before.spend + IMAGE_PRICE_USD).toFixed(4)),
        cap_usd: Number(cap),
        period: before.period,
      },
    });
  } catch (err) {
    // fal's own errors already name what it rejected (bad key, unknown model,
    // no credit). Passing that through is the difference between a site admin
    // fixing it and a site admin filing a ticket.
    console.error('[wp-connect] image failed:', err.message);
    return res.status(502).json({ message: err.message || 'Image generation failed upstream.' });
  }
});

router.post('/orders', verifySignature, ingest('order'));
router.post('/customers', verifySignature, ingest('customer'));
router.post('/products', verifySignature, ingest('product'));
router.post('/inventory', verifySignature, ingest('inventory'));
router.post('/content', verifySignature, ingest('content'));
router.post('/seo', verifySignature, ingest('seo'));
router.post('/form-submission', verifySignature, ingest('form.submitted'));

module.exports = router;
