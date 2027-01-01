const express = require('express');
const axios = require('axios');
const crypto = require('crypto');
const pool = require('../db');
const { authenticate } = require('../middleware/auth');
const { loadVisibleClientIds, requireClientAccess, checkClientIdFromBodyOrQuery } = require('../middleware/clientAccess');
const { encrypt, decrypt } = require('../utils/encryption');
const connectorFactory = require('../connectors');
const users = require('../services/users');
const { summariseAdsCurrency } = require('../services/adsCurrency');

const router = express.Router();
router.use(authenticate);
router.use(loadVisibleClientIds);
router.use(checkClientIdFromBodyOrQuery);
router.use(requireClientAccess({ paramNames: ['clientId'] }));

// :id can be a connector UUID — verify the caller can see its client.
router.param('id', async (req, res, next, id) => {
  try {
    const { rows } = await pool.query('SELECT client_id FROM connectors WHERE id = $1', [id]);
    if (rows.length && !users.canAccessClient(req.visibleClientIds, rows[0].client_id)) {
      return res.status(403).json({ error: 'Not authorised for this client' });
    }
    next();
  } catch (err) {
    next(err);
  }
});

// Known provider limits for connectors without programmatic scope introspection.
const KNOWN_LIMITATIONS = {
  google_search_console: ['Search Console retains roughly 16 months of history — older periods return no data.'],
  amazon_seller: ['SP-API access depends on the Selling Partner Insights role being approved in Amazon Seller Central. A 403 means the role or marketplace is not authorised.'],
  klaviyo: ['Klaviyo API keys can be scoped — a restricted key may block campaign reporting. Per-campaign revenue needs a "Placed Order" conversion metric configured in Klaviyo.'],
  brevo: ['Brevo v3 API keys have full account access — there are no per-scope restrictions.'],
  zoho_inventory: ['Zoho access depends on the OAuth scopes on the token — ZohoInventory.items.READ and ZohoInventory.salesorders.READ are required.'],
  cin7: ['Cin7 access is controlled by the API account permissions configured in Cin7.'],
  dataforseo: ['DataForSEO uses account-level API access — there are no scopes; usage is limited by account credits.'],
};

// Get connectors for a client
router.get('/client/:clientId', async (req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT id, client_id, connector_type, store_label, status, last_checked, error_message, config, auth_mode, created_at FROM connectors WHERE client_id = $1 ORDER BY connector_type, store_label',
      [req.params.clientId]
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Connector health for one client, as a dot.
//
// The top bar shows this on every page, so it is deliberately not
// `/client/:clientId` — that returns every row including `config`, which is
// far more than a status light needs and more than should travel on each
// navigation. This is three integers and a word.
//
// 'error' beats 'expired' beats everything else: the worst state is the one
// worth showing, because a bar that goes amber while something is broken is
// worse than no bar at all. Access is already enforced by the
// requireClientAccess on :clientId above.
router.get('/client/:clientId/health', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE status = 'active')::int AS active,
         COUNT(*) FILTER (WHERE status = 'error')::int AS errored,
         COUNT(*) FILTER (WHERE status = 'expired')::int AS expired
       FROM connectors WHERE client_id = $1`,
      [req.params.clientId]
    );
    const r = rows[0] || { total: 0, active: 0, errored: 0, expired: 0 };
    const worst = r.errored > 0 ? 'error'
      : r.expired > 0 ? 'expired'
      : r.total === 0 ? 'none'
      : r.active === r.total ? 'ok'
      : 'partial';
    res.json({ ...r, worst });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get all connectors with status summary
router.get('/status', async (req, res) => {
  try {
    // Filter by the caller's visible clients — admins see everything,
    // viewers see only their assigned clients.
    let result;
    if (req.visibleClientIds === null) {
      result = await pool.query(`
        SELECT c.id, c.client_id, cl.name as client_name, c.connector_type, c.store_label,
               c.status, c.last_checked, c.error_message
        FROM connectors c
        JOIN clients cl ON cl.id = c.client_id
        WHERE cl.active = true
        ORDER BY cl.name, c.connector_type
      `);
    } else if (!req.visibleClientIds.length) {
      result = { rows: [] };
    } else {
      result = await pool.query(`
        SELECT c.id, c.client_id, cl.name as client_name, c.connector_type, c.store_label,
               c.status, c.last_checked, c.error_message
        FROM connectors c
        JOIN clients cl ON cl.id = c.client_id
        WHERE cl.active = true AND c.client_id = ANY($1)
        ORDER BY cl.name, c.connector_type
      `, [req.visibleClientIds]);
    }
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Revoke a paired WordPress-plugin site (the managed-key kill-switch).
// Rotates the refresh_secret to a fresh value the site never learns — so every
// signed call from it (events, generate, enrich) fails signature/authorization
// — and marks the connector revoked. The Anthropic key was never on the site,
// so there is nothing left there to keep spending once this runs.
router.post('/:id/revoke', async (req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT id, connector_type, credentials FROM connectors WHERE id = $1',
      [req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Connector not found' });
    if (rows[0].connector_type !== 'wordpress_plugin') {
      return res.status(400).json({ error: 'Revoke applies only to the WordPress plugin connector.' });
    }
    const creds = (rows[0].credentials && decrypt(rows[0].credentials)) || {};
    creds.refresh_secret = crypto.randomBytes(32).toString('hex');
    await pool.query(
      `UPDATE connectors SET credentials = $1, status = 'revoked', error_message = 'Revoked from Corbel', last_checked = NOW() WHERE id = $2`,
      [JSON.stringify(encrypt(creds)), req.params.id]
    );
    res.json({ id: req.params.id, status: 'revoked' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Save credentials for a connector (API key type)
router.put('/:id/credentials', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM connectors WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Connector not found' });

    const encrypted = encrypt(req.body.credentials);
    await pool.query(
      'UPDATE connectors SET credentials = $1, status = $2 WHERE id = $3',
      [JSON.stringify(encrypted), 'active', req.params.id]
    );

    // Verify connection
    try {
      const connector = connectorFactory.get(rows[0].connector_type);
      const creds = decrypt(encrypted);
      await connector.checkTokenValidity(creds);
      await pool.query(
        'UPDATE connectors SET status = $1, last_checked = NOW(), error_message = NULL WHERE id = $2',
        ['active', req.params.id]
      );
    } catch (checkErr) {
      await pool.query(
        'UPDATE connectors SET status = $1, error_message = $2 WHERE id = $3',
        ['error', checkErr.message, req.params.id]
      );
    }

    const updated = await pool.query(
      'SELECT id, client_id, connector_type, store_label, status, last_checked, error_message FROM connectors WHERE id = $1',
      [req.params.id]
    );
    res.json(updated.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// List available accounts for an OAuth connector
router.get('/:id/accounts', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM connectors WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Connector not found' });
    const row = rows[0];
    // Service-account connectors have no stored credentials — they list
    // accounts via the platform service account, so don't short-circuit them.
    const hasCreds = row.credentials && row.credentials !== '{}';
    if (row.auth_mode === 'oauth' && !hasCreds) return res.json([]);
    const creds = hasCreds ? decrypt(row.credentials) : null;
    const connector = connectorFactory.get(row.connector_type);
    if (!connector.listAccounts) return res.json([]);
    const accounts = await connector.listAccounts(creds, row.connector_type, row.auth_mode);
    res.json(accounts);
  } catch (err) {
    const detail = err.response?.data?.error?.message || err.response?.data?.error || err.message;
    const status = err.response?.status;
    console.error('listAccounts error:', status, detail);
    res.status(200).json({ fetchError: `${status ? `(${status}) ` : ''}${typeof detail === 'string' ? detail : JSON.stringify(detail)}` });
  }
});

// Save config (selected account/property) for a connector
router.put('/:id/config', async (req, res) => {
  try {
    const body = req.body;
    if (body.label !== undefined) {
      await pool.query(
        'UPDATE connectors SET config = $1, store_label = $2, updated_at = NOW() WHERE id = $3',
        [JSON.stringify(body), body.label || null, req.params.id]
      );
    } else {
      await pool.query(
        'UPDATE connectors SET config = $1, updated_at = NOW() WHERE id = $2',
        [JSON.stringify(body), req.params.id]
      );
    }
    const { rows } = await pool.query(
      'SELECT id, client_id, connector_type, store_label, status, last_checked, error_message, config FROM connectors WHERE id = $1',
      [req.params.id]
    );
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Check connector validity
router.post('/:id/check', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM connectors WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Connector not found' });
    const row = rows[0];

    const connector = connectorFactory.get(row.connector_type);
    const creds = row.credentials && row.credentials !== '{}' ? decrypt(row.credentials) : null;

    let status = 'active';
    let errorMsg = null;
    try {
      await connector.checkTokenValidity(creds, row.auth_mode, row.connector_type);
    } catch (err) {
      status = 'error';
      errorMsg = err.message;
    }

    await pool.query(
      'UPDATE connectors SET status = $1, last_checked = NOW(), error_message = $2 WHERE id = $3',
      [status, errorMsg, req.params.id]
    );

    res.json({ status, error_message: errorMsg });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const AUTH_MODES = ['oauth', 'service_account', 'mcc_link'];

// Generate a one-time pairing token for the Shopify app. The AM creates it
// here, the merchant pastes it into the app's embedded admin, and the app
// exchanges it once at /api/shopify-app/install for the client_id. 7-day,
// single use.
router.post('/client/:clientId/shopify/pairing-token', async (req, res) => {
  try {
    const token = crypto.randomBytes(32).toString('base64url').replace(/[^a-zA-Z0-9]/g, '').slice(0, 24);
    await pool.query(
      `INSERT INTO pairing_tokens (token, client_id, surface, expires_at) VALUES ($1, $2, 'shopify', NOW() + INTERVAL '7 days')`,
      [token, req.params.clientId]
    );
    res.status(201).json({ token, expires_in_days: 7 });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Create a new connector for a client
router.post('/client/:clientId', async (req, res) => {
  const { connector_type, store_label, auth_mode } = req.body;
  if (!connector_type) return res.status(400).json({ error: 'connector_type required' });
  if (auth_mode && !AUTH_MODES.includes(auth_mode)) {
    return res.status(400).json({ error: `auth_mode must be one of: ${AUTH_MODES.join(', ')}` });
  }
  try {
    const { rows } = await pool.query(
      'INSERT INTO connectors (client_id, connector_type, store_label, auth_mode) VALUES ($1, $2, $3, $4) RETURNING id, client_id, connector_type, store_label, status, config, auth_mode',
      [req.params.clientId, connector_type, store_label || null, auth_mode || 'oauth']
    );
    const newConn = { ...rows[0] };

    // Service-account connectors carry no per-user credentials — there's
    // nothing to copy, and they're usable as soon as the platform service
    // account is granted access on the property.
    if (newConn.auth_mode !== 'oauth') {
      return res.status(201).json(newConn);
    }

    // Auto-copy OAuth credentials from an existing active connector of the same type
    const { rows: existing } = await pool.query(
      `SELECT credentials FROM connectors WHERE client_id = $1 AND connector_type = $2 AND status = 'active' AND auth_mode = 'oauth' AND id != $3 LIMIT 1`,
      [req.params.clientId, connector_type, newConn.id]
    );
    if (existing.length && existing[0].credentials && Object.keys(existing[0].credentials).length > 0) {
      await pool.query(
        `UPDATE connectors SET credentials = $1, status = 'active' WHERE id = $2`,
        [JSON.stringify(existing[0].credentials), newConn.id]
      );
      newConn.status = 'active';
    }

    res.status(201).json(newConn);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Generate a one-time pairing token for the WordPress plugin. The AM creates
// it here, the client pastes it into the plugin's settings, and the plugin
// exchanges it once at /api/wp-connect/pair for a client_id + refresh_secret.
// Valid for 7 days, single use.
router.post('/client/:clientId/wp/pairing-token', async (req, res) => {
  try {
    const token = crypto.randomBytes(32).toString('base64url').replace(/[^a-zA-Z0-9]/g, '').slice(0, 24);
    await pool.query(
      `INSERT INTO pairing_tokens (token, client_id, surface, expires_at) VALUES ($1, $2, 'wordpress', NOW() + INTERVAL '7 days')`,
      [token, req.params.clientId]
    );
    res.status(201).json({ token, expires_in_days: 7 });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Switch a connector's authentication mode. Switching to a service-account /
// MCC mode clears any stored OAuth credentials (they're no longer used) and
// leaves the connector active — it authenticates via the platform service
// account from here on.
router.put('/:id/auth-mode', async (req, res) => {
  const { auth_mode } = req.body;
  if (!AUTH_MODES.includes(auth_mode)) {
    return res.status(400).json({ error: `auth_mode must be one of: ${AUTH_MODES.join(', ')}` });
  }
  try {
    const credsClause = auth_mode === 'oauth' ? '' : ", credentials = '{}'::jsonb";
    const { rows } = await pool.query(
      `UPDATE connectors SET auth_mode = $1, error_message = NULL${credsClause} WHERE id = $2
       RETURNING id, client_id, connector_type, store_label, status, config, auth_mode`,
      [auth_mode, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Connector not found' });
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Diagnose any connector — credential check, config summary, live API test
router.get('/:id/diagnose', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM connectors WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Connector not found' });
    const row = rows[0];

    const result = {
      connector_type: row.connector_type,
      store_label: row.store_label || null,
      status: row.status,
      last_checked: row.last_checked,
      config: row.config || null,
      auth_mode: row.auth_mode,
    };

    const GOOGLE_TYPES = ['ga4', 'google_search_console', 'google_ads', 'google_merchant_center'];

    // Service-account / MCC-link connectors authenticate via the platform
    // service account — there are no per-connector credentials to inspect.
    // Diagnose the platform credential and (for GA4) run a live test.
    if (row.auth_mode !== 'oauth' && GOOGLE_TYPES.includes(row.connector_type)) {
      const { getServiceAccountEmail, getPlatformGoogleAccessToken, getPlatformAdsAccessToken } = require('../services/googleAuth');

      // Google Ads authenticates with the platform manager (MCC) refresh
      // token, not the service account — handle it before the service-account
      // checks so an Ads connector doesn't require GOOGLE_SERVICE_ACCOUNT_JSON.
      if (row.connector_type === 'google_ads') {
        const mccId = (process.env.GOOGLE_ADS_MCC_ID || '').replace(/-/g, '');
        result.credentials = `MCC manager token (${row.auth_mode})`;
        result.mcc_id = mccId || '(GOOGLE_ADS_MCC_ID not set in Settings)';
        result.customer_id = row.config?.value || '(not set)';
        if (!mccId) {
          result.live_test = { status: 'error', error: 'GOOGLE_ADS_MCC_ID is not set in Settings — required for MCC link mode.' };
          return res.json(result);
        }
        try {
          const token = await getPlatformAdsAccessToken();
          const testRes = await axios.get(
            `${require('../connectors/google').GADS_API}/customers:listAccessibleCustomers`,
            { headers: { Authorization: `Bearer ${token}`, 'developer-token': process.env.GOOGLE_ADS_DEVELOPER_TOKEN || '' } }
          );
          const n = (testRes.data.resourceNames || []).length;
          result.live_test = { status: 'ok', detail: `${n} account(s) accessible to the manager` };
          await pool.query(
            'UPDATE connectors SET status = $1, last_checked = NOW(), error_message = NULL WHERE id = $2',
            ['active', row.id]
          );
          result.status = 'active';
        } catch (adsErr) {
          const detail = adsErr.response?.data?.error?.message || adsErr.message;
          const http_status = adsErr.response?.status;
          result.live_test = { status: 'error', http_status, error: detail };
          result.live_test.note = 'Confirm the client has accepted the manager (MCC) link request in their Google Ads account, and that GOOGLE_ADS_MANAGER_REFRESH_TOKEN is set.';
        }
        return res.json(result);
      }

      result.credentials = `service account (${row.auth_mode})`;
      const saEmail = getServiceAccountEmail();
      result.service_account_email = saEmail || '(GOOGLE_SERVICE_ACCOUNT_JSON not configured in Settings)';
      if (!saEmail) {
        result.live_test = { status: 'error', error: 'No service account configured — paste GOOGLE_SERVICE_ACCOUNT_JSON in Settings.' };
        return res.json(result);
      }
      // Scope + the "grant access" wording differ per Google resource.
      const SA_SCOPE_BY_TYPE = {
        ga4: 'https://www.googleapis.com/auth/analytics.readonly',
        google_search_console: 'https://www.googleapis.com/auth/webmasters.readonly',
        google_merchant_center: 'https://www.googleapis.com/auth/content',
      };
      const SA_GRANT_NOTE_BY_TYPE = {
        ga4: `Add ${saEmail} as a Viewer on this GA4 property, then retry.`,
        google_search_console: `Add ${saEmail} as a user with Restricted access on this Search Console property, then retry.`,
        google_merchant_center: `Add ${saEmail} as a user on this Merchant Center account (Settings → Users), then retry.`,
      };
      try {
        const scope = SA_SCOPE_BY_TYPE[row.connector_type] || 'https://www.googleapis.com/auth/analytics.readonly';
        const token = await getPlatformGoogleAccessToken([scope]);
        if (row.connector_type === 'ga4') {
          const propertyId = row.config?.value;
          result.property_id = propertyId || '(not set)';
          if (propertyId) {
            const testRes = await axios.post(
              `https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`,
              { dateRanges: [{ startDate: '7daysAgo', endDate: 'today' }], metrics: [{ name: 'sessions' }] },
              { headers: { Authorization: `Bearer ${token}` } }
            );
            result.live_test = { status: 'ok', detail: `${testRes.data.rowCount || 0} rows returned` };
          } else {
            result.live_test = { status: 'ok', detail: 'Service account token minted; select a property to run a live data test.' };
          }
        } else if (row.connector_type === 'google_search_console') {
          const siteUrl = row.config?.value;
          result.site_url = siteUrl || '(not set)';
          if (siteUrl) {
            const fmt = d => d.toISOString().slice(0, 10);
            const end = new Date(Date.now() - 3 * 86400000);   // GSC lags ~2-3 days
            const start = new Date(end.getTime() - 28 * 86400000);
            const testRes = await axios.post(
              `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`,
              { startDate: fmt(start), endDate: fmt(end), dimensions: ['query'], rowLimit: 1 },
              { headers: { Authorization: `Bearer ${token}` } }
            );
            result.live_test = { status: 'ok', detail: `${(testRes.data.rows || []).length} row(s) returned` };
          } else {
            result.live_test = { status: 'ok', detail: 'Service account token minted; select a site to run a live data test.' };
          }
        } else if (row.connector_type === 'google_merchant_center') {
          const testRes = await axios.get(
            'https://shoppingcontent.googleapis.com/content/v2.1/accounts/authinfo',
            { headers: { Authorization: `Bearer ${token}` } }
          );
          const accounts = (testRes.data.accountIdentifiers || []).length;
          result.live_test = { status: 'ok', detail: `${accounts} Merchant Center account(s) accessible` };
        } else {
          result.live_test = { status: 'ok', detail: 'Service account token minted.' };
        }
        await pool.query(
          'UPDATE connectors SET status = $1, last_checked = NOW(), error_message = NULL WHERE id = $2',
          ['active', row.id]
        );
        result.status = 'active';
      } catch (saErr) {
        const detail = saErr.response?.data?.error?.message || saErr.message;
        const http_status = saErr.response?.status;
        result.live_test = { status: 'error', http_status, error: detail };
        if (http_status === 403) {
          result.live_test.note = SA_GRANT_NOTE_BY_TYPE[row.connector_type] || `Grant ${saEmail} access to this resource, then retry.`;
        }
      }
      return res.json(result);
    }

    // Check if credentials are stored at all
    const creds = decrypt(row.credentials);
    if (!creds || Object.keys(creds).length === 0) {
      result.credentials = 'none stored';
      return res.json(result);
    }

    // Report which credential fields are present (not values)
    result.credentials = Object.keys(creds).join(', ');

    const isGoogle = GOOGLE_TYPES.includes(row.connector_type);

    if (isGoogle) {
      // Google: check OAuth token info
      let tokenOk = false;
      try {
        const tokenInfoRes = await axios.get(
          `https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=${creds.access_token}`
        );
        result.token_info = {
          email: tokenInfoRes.data.email,
          scopes: tokenInfoRes.data.scope,
          expires_in: tokenInfoRes.data.exp ? `${Math.round((tokenInfoRes.data.exp * 1000 - Date.now()) / 60000)}m` : 'unknown',
        };
        tokenOk = true;
      } catch (tokenErr) {
        result.token_info = { error: tokenErr.response?.data || tokenErr.message };
        try {
          const googleConnector = require('../connectors/google');
          const refreshed = await googleConnector.refreshToken(creds);
          const retryRes = await axios.get(
            `https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=${refreshed.access_token}`
          );
          // Refresh succeeded — Google rotates access tokens every 60 minutes,
          // this is the normal path. No note: nothing for the AM to action.
          result.token_info = {
            email: retryRes.data.email,
            scopes: retryRes.data.scope,
            expires_in: retryRes.data.exp ? `${Math.round((retryRes.data.exp * 1000 - Date.now()) / 60000)}m` : 'unknown',
          };
          const { encrypt } = require('../utils/encryption');
          await pool.query('UPDATE connectors SET credentials = $1 WHERE id = $2', [
            JSON.stringify(encrypt(refreshed)), row.id,
          ]);
          tokenOk = true;
        } catch {
          result.token_info.note = 'Token is expired and refresh failed — re-authorise this connector.';
          result.token_info.note_kind = 'error';
        }
      }

      // Clear stale status/error_message rows when the diagnostic confirms
      // the connector is now healthy. Without this, a transient failure from
      // a previous fetch leaves the badge stuck on "error" forever, even
      // though the next diagnose run shows everything fine.
      if (tokenOk) {
        await pool.query(
          'UPDATE connectors SET status = $1, last_checked = NOW(), error_message = NULL WHERE id = $2',
          ['active', row.id]
        );
        result.status = 'active';
      }

      if (row.connector_type === 'ga4') {
        const propertyId = row.config?.value;
        result.property_id = propertyId || '(not set)';
        if (propertyId) {
          try {
            const testRes = await axios.post(
              `https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`,
              { dateRanges: [{ startDate: '7daysAgo', endDate: 'today' }], metrics: [{ name: 'sessions' }] },
              { headers: { Authorization: `Bearer ${creds.access_token}` } }
            );
            result.live_test = { status: 'ok', detail: `${testRes.data.rowCount} rows returned` };
          } catch (ga4Err) {
            result.live_test = { status: 'error', http_status: ga4Err.response?.status, error: ga4Err.response?.data?.error || ga4Err.message };
          }
        }
      }

      if (row.connector_type === 'google_ads') {
        const customerId = row.config?.value;
        result.customer_id = customerId || '(not set)';
        const mccId = (process.env.GOOGLE_ADS_MCC_ID || '').replace(/-/g, '');
        result.mcc_id = mccId || '(GOOGLE_ADS_MCC_ID not set — auto-discovery attempted)';
        if (!customerId) {
          result.live_test = { status: 'error', error: 'No Customer ID set for this Google Ads connector.' };
        } else {
          // Run the SAME dated pull the Data Analyst uses, over a short window,
          // so the real Google Ads API status/message surfaces here — not only
          // in the server logs. Token scope ("✓ Connected") alone never proved
          // a dated GAQL query against this customer id would actually succeed,
          // which is why an Ads connector could look healthy yet return nothing.
          try {
            const fmt = d => d.toISOString().slice(0, 10);
            const end = new Date();
            const start = new Date(end.getTime() - 7 * 86400000);
            const googleConnector = require('../connectors/google');
            const raw = await googleConnector.fetchData(creds, {
              connectorType: 'google_ads',
              authMode: row.auth_mode,
              customerId,
              adAccountId: customerId,
              startDate: fmt(start),
              endDate: fmt(end),
              periodStart: fmt(start),
              periodEnd: fmt(end),
            });
            result.live_test = {
              status: 'ok',
              detail: `${(raw?.results || []).length} campaign row(s) over the last 7 days`,
              login_customer_id: raw?.account?.login_id || null,
              accounts_visible: (raw?.account_hierarchy || []).map(a => `${a.id}${a.name ? ` (${a.name})` : ''}${a.manager ? ' [manager]' : ''}`),
            };
          } catch (adsErr) {
            const detail = adsErr.response?.data?.error?.details?.[0]?.errors?.[0]?.message
              || adsErr.response?.data?.error?.message
              || adsErr.message;
            result.live_test = { status: 'error', http_status: adsErr.response?.status, error: detail };
            result.live_test.note = mccId
              ? `Pull ran with login-customer-id ${mccId}. A 404 / NOT_FOUND usually means that manager account can't see customer ${customerId}; a 403 usually means the developer token isn't approved on that manager, or the manager isn't linked to this account.`
              : `No GOOGLE_ADS_MCC_ID set — if this account sits under a manager, set the manager (MCC) ID in Settings.`;
          }
        }
      }
    } else {
      // Non-Google: call checkTokenValidity and report result
      try {
        const connector = connectorFactory.get(row.connector_type);
        await connector.checkTokenValidity(creds);
        result.check = { status: 'ok', detail: 'Credentials are valid' };
        await pool.query('UPDATE connectors SET status = $1, last_checked = NOW(), error_message = NULL WHERE id = $2', ['active', row.id]);
        // Mirror the Google branch — sync the response field after the DB
        // update so the badge in the UI matches reality without a reload.
        // Without this, a previous transient failure leaves status='error'
        // in result even though we just cleared it in the DB.
        result.status = 'active';
      } catch (checkErr) {
        result.check = { status: 'error', detail: checkErr.message };
        await pool.query('UPDATE connectors SET status = $1, error_message = $2 WHERE id = $3', ['error', checkErr.message, row.id]);
        result.status = 'error';
      }
    }

    // Access report — which scopes/permissions this connector actually holds,
    // and the known limits of what it cannot see.
    const connectorModule = connectorFactory.get(row.connector_type);
    if (typeof connectorModule.getAccessReport === 'function') {
      try {
        result.access = await connectorModule.getAccessReport(creds);
      } catch (accessErr) {
        const detail = accessErr.response?.data?.error?.message || accessErr.response?.data?.errors || accessErr.message;
        result.access = { error: typeof detail === 'string' ? detail : JSON.stringify(detail) };
      }
    } else if (KNOWN_LIMITATIONS[row.connector_type]) {
      result.access = { limitations: KNOWN_LIMITATIONS[row.connector_type] };
    }

    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Fetch live ads data for the Ads Performance page
router.get('/client/:clientId/ads-data', async (req, res) => {
  const days = Math.min(parseInt(req.query.days) || 30, 90);
  const periodEnd = new Date();
  const periodStart = new Date(periodEnd - days * 86400000);
  const fmt = d => d.toISOString().split('T')[0];
  const startDate = fmt(periodStart);
  const endDate = fmt(periodEnd);

  async function fetchOne(row) {
    const creds = decrypt(row.credentials);
    const config = row.config || {};
    const connModule = connectorFactory.get(row.connector_type);
    const raw = await connModule.fetchData(creds, {
      ...config,
      connectorType: row.connector_type,
      authMode: row.auth_mode,
      customerId: config.value,
      adAccountId: config.value,
      startDate,
      endDate,
    });
    return raw;
  }

  try {
    // Try any connector that still has stored credentials — don't filter on
    // status='active'. A connector marked 'error' from a previous transient
    // failure (token expired between scheduled fetches, network blip) might
    // still work fine now, and skipping it makes Google Ads silently invisible
    // on the Paid page. Per-row errors are surfaced to the caller below.
    const [googleRows, metaRows] = await Promise.all([
      pool.query("SELECT * FROM connectors WHERE client_id = $1 AND connector_type = 'google_ads' AND status <> 'disconnected'", [req.params.clientId]),
      pool.query("SELECT * FROM connectors WHERE client_id = $1 AND connector_type = 'meta_ads' AND status <> 'disconnected'", [req.params.clientId]),
    ]);

    const mapRows = (rows) => Promise.all(rows.map(async row => {
      try {
        const raw = await fetchOne(row);
        // A successful fetch means the connector is healthy — clear any
        // stale error state so the badge in Setup → Connectors reflects
        // reality without the AM having to click Diagnose by hand.
        if (row.status !== 'active') {
          await pool.query(
            "UPDATE connectors SET status = 'active', error_message = NULL, last_checked = NOW() WHERE id = $1",
            [row.id]
          ).catch(() => {});
        }
        return { connector_id: row.id, store_label: row.store_label, data: raw };
      } catch (err) {
        return { connector_id: row.id, store_label: row.store_label, error: err.message };
      }
    }));

    const [googleResults, metaResults, clientRows] = await Promise.all([
      mapRows(googleRows.rows),
      mapRows(metaRows.rows),
      pool.query('SELECT reporting_currency FROM clients WHERE id = $1', [req.params.clientId]),
    ]);

    // What each of the page's three sums is denominated in. Resolved here
    // rather than in the frontend so the Paid page and the Dashboard answer
    // the question the same way: the client's reporting currency wins, the
    // accounts are the default, and a sum across accounts on different
    // currencies carries a note instead of one account's symbol.
    const currency = summariseAdsCurrency(
      clientRows.rows[0] && clientRows.rows[0].reporting_currency,
      googleResults,
      metaResults
    );

    res.json({ google_ads: googleResults, meta_ads: metaResults, days, startDate, endDate, currency });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Delete connector
router.delete('/:id', async (req, res) => {
  try {
    await pool.query('DELETE FROM connectors WHERE id = $1', [req.params.id]);
    res.status(204).end();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Store per-connector Shopify app credentials (API Key + Secret) without
// triggering a token check. Merges with existing credentials so a previously
// OAuth'd access_token is preserved if present.
router.put('/:id/shopify-app', async (req, res) => {
  try {
    const { shopify_client_id, shopify_client_secret } = req.body;
    if (!shopify_client_id || !shopify_client_secret) {
      return res.status(400).json({ error: 'shopify_client_id and shopify_client_secret required' });
    }
    const { rows } = await pool.query('SELECT credentials, connector_type FROM connectors WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Connector not found' });
    if (!['shopify', 'shopify_email'].includes(rows[0].connector_type)) {
      return res.status(400).json({ error: 'Not a Shopify connector' });
    }
    const existing = rows[0].credentials ? decrypt(rows[0].credentials) || {} : {};
    const merged = { ...existing, shopify_client_id, shopify_client_secret };
    await pool.query('UPDATE connectors SET credentials = $1 WHERE id = $2', [JSON.stringify(encrypt(merged)), req.params.id]);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Reset credentials — clears stored token and marks disconnected without deleting the connector row
router.post('/:id/reset', async (req, res) => {
  try {
    const { rows } = await pool.query(
      "UPDATE connectors SET credentials = '{}'::jsonb, status = 'disconnected', error_message = NULL, last_checked = NULL WHERE id = $1 RETURNING id, client_id, connector_type, store_label, status, config",
      [req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Connector not found' });
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
