const express = require('express');
const router = express.Router();
const db = require('../db');
const { authenticate } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/clientAccess');
const { encrypt, decrypt } = require('../utils/encryption');
// Used by the spend-control, warm-alert and workspace-link endpoints below.
// It was missing for the first two: both call sites sit inside catch blocks,
// so the ReferenceError was swallowed and the setting silently fell back to
// its default. A stored AI_DAILY_ALERT_USD or PRESS_WARM_ALERTS has therefore
// never been read.
const { getSetting, setOrgSetting, isPlatformKey } = require('../utils/settings');
const ctx = require('../requestContext');
const { mailConfig, senderEmail, canSend } = require('../utils/mailConfig');
const organisationIdentity = require('../services/organisationIdentity');

// The From header for this tenant: their sending address, under their own
// name as the tenant record holds it.
async function senderAddressFor() {
  const address = await senderEmail();
  const org = await organisationIdentity.identity();
  const name = org && (org.legal_name || org.name);
  return name ? `"${String(name).replace(/"/g, '')}" <${address}>` : address;
}
const nodemailer = require('nodemailer');
const dataforseo = require('../connectors/dataforseo');
const flaresolverr = require('../services/flaresolverr');
const pageSpeed = require('../services/pageSpeed');
const fxRates = require('../services/fxRates');

const bcrypt = require('bcryptjs');

const SETTINGS_KEYS = [
  'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_ADS_DEVELOPER_TOKEN', 'GOOGLE_ADS_MCC_ID',
  // Full service-account key file contents (JSON). Pasted once; used as the
  // durable, never-expiring auth path for Google connectors set to
  // auth_mode='service_account'. Handled by googleAuth.js.
  'GOOGLE_SERVICE_ACCOUNT_JSON',
  // Manager-account (MCC) OAuth refresh token. Obtained once by authorising
  // the MCC account; used as the durable auth path for Google Ads connectors
  // set to auth_mode='mcc_link' (Google Ads can't use the service account).
  'GOOGLE_ADS_MANAGER_REFRESH_TOKEN',
  'META_APP_ID', 'META_APP_SECRET', 'META_REDIRECT_URI',
  'LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET', 'LINKEDIN_REDIRECT_URI',
  'SHOPIFY_CLIENT_ID', 'SHOPIFY_CLIENT_SECRET', 'SHOPIFY_REDIRECT_URI',
  // Shared secret the public Shopify app signs its /api/shopify-app/* forwards
  // with (HMAC-SHA256 over the raw body). Set the same value in the app's env.
  'OMI_FORWARD_SECRET',
  'ZOHO_CLIENT_ID', 'ZOHO_CLIENT_SECRET', 'ZOHO_REDIRECT_URI',
  'CLAUDE_API_KEY', 'ANTHROPIC_ADMIN_KEY',
  // Which API key ids on the Anthropic organisation are Corbel's. Normally left
  // blank: the Costs poller identifies Corbel's own key by matching the saved
  // CLAUDE_API_KEY against each key's partial hint. Set it by hand when that
  // cannot work — the admin key is not allowed to list keys, or the key was
  // replaced in the Anthropic console. Without a match, no spend figure is
  // shown, because the alternative is reporting the whole account's bill as
  // Corbel's.
  'ANTHROPIC_OMI_KEY_IDS',
  // DeepSeek — selectable per question in the AI Data Analyst (cheap/fast model).
  'DEEPSEEK_API_KEY',
  // OpenAI — used for Whisper speech-to-text (the Swipe-file "reel → ideas"
  // transcription, and the video caption stage on the worker). Paste the key
  // here and the platform transcribes pasted reels itself.
  'OPENAI_API_KEY',
  // Instagram session cookie (sessionid value) — lets the Swipe-file downloader
  // fetch Instagram reels as logged-in-you (IG blocks anonymous downloads).
  'IG_SESSIONID',
  'DATAFORSEO_LOGIN', 'DATAFORSEO_PASSWORD',
  // Moz API — Domain Authority on the Authority panel, one call per client
  // per month. The free tier is 50 rows a month and a row is one site, so
  // twelve clients use twelve. A single API token: Moz calls the old Access
  // ID and Secret Key pair a legacy credential and the current API
  // authenticates with `x-moz-token`.
  'MOZ_API_TOKEN',
  // SAM.gov (US) Opportunities API key — enables the US source in the Tender
  // Agent. Free key from sam.gov. Saved here (and to process.env) so the
  // tender ingest can read it. Set/managed from the Tenders panel.
  'SAM_API_KEY',
  // Google PageSpeed Insights API key (Tier-0, key only) — pulls real Core Web
  // Vitals (CrUX field data + Lighthouse lab) for the Site audit. Get one from
  // the Google Cloud console (PageSpeed Insights API). Used by services/pageSpeed.js.
  'PAGESPEED_API_KEY',
  'REPLICATE_API_TOKEN', 'IDEOGRAM_API_KEY',
  // Adobe Firefly. ADOBE_CREDITS was on this list but the credentials
  // themselves never were, so the connector threw "must be set in Settings"
  // with nowhere in Settings to set them. It is used by Social, Ad creatives
  // and the content autopilot's illustrations.
  'ADOBE_CLIENT_ID', 'ADOBE_CLIENT_SECRET',
  // fal.ai — single-key media aggregator behind the Visualise studio (and the
  // consolidation target for the standalone image accounts). Used by
  // connectors/fal.js. Get a key from fal.ai → Settings → API keys.
  'FAL_KEY',
  'ELEVENLABS_API_KEY',
  // HeyGen — AI avatar / Digital Twin reels (the video suite). Pay-as-you-go.
  'HEYGEN_API_KEY',
  'APIFY_API_TOKEN',
  // Camofox stealth browser (shared scraping fallback). CAMOFOX_URL is the
  // sidecar's base URL (e.g. http://127.0.0.1:3100); CAMOFOX_API_KEY is the
  // optional bearer token the sidecar is started with. Leave both blank to
  // keep scrapers on the axios-only path. Used by services/camofox.js.
  'CAMOFOX_URL', 'CAMOFOX_API_KEY',
  // FlareSolverr stealth proxy — base URL (e.g. http://127.0.0.1:8191). Solves
  // WAF challenges and returns rendered HTML; the render backend for the
  // fetch-with-fallback scraper wrapper. Leave blank to keep scrapers on the
  // axios-only path. Used by services/flaresolverr.js. No auth/token.
  'FLARESOLVERR_URL',
  'AMAZON_CLIENT_ID', 'AMAZON_CLIENT_SECRET', 'AMAZON_REDIRECT_URI',
  'HUNTER_API_KEY', 'ICYPEAS_API_KEY', 'ICYPEAS_API_SECRET', 'ICYPEAS_USER_ID', 'SERPER_API_KEY',
  // Manual credit checkpoints for providers with no balance API — the AM types
  // their current dashboard balance and the cost panel ticks it down by the
  // usage Corbel logs (searches / images / videos). *_AS_OF is auto-stamped.
  'SERPER_CREDITS',
  'REPLICATE_CREDITS', 'IDEOGRAM_CREDITS', 'ARCADS_CREDITS', 'ADOBE_CREDITS',
  'PEOPLEDATALABS_API_KEY', 'SERPAPI_API_KEY',
  // Pangram — AI text detection, billed per 100 words. Used by the press
  // release checker (and, while it exists, the checker bench) on an explicit
  // button press only, under the detector_check task budget. Optional:
  // without it the detector reading is simply absent.
  // The internal tooling October runs beside the platform — a wiki and a
  // project tracker on their own subdomains, same box, separate origins. They
  // are URLs rather than secrets, and they live here so the nav can be pointed
  // somewhere new without a deploy. Blank means the nav item is not shown.
  'PROJECTS_URL', 'DOCS_URL',
  'PANGRAM_API_KEY',
  // The detection base URL. Documented only inside a code block, so it is a
  // setting rather than a constant: read it off docs.pangram.com and paste it
  // here, then press "Test the connection".
  'PANGRAM_API_URL',
  'OUTREACH_IMAP_HOST', 'OUTREACH_IMAP_PORT', 'OUTREACH_IMAP_USER', 'OUTREACH_IMAP_PASSWORD',
  // Shared bearer token for MailFlow's push door into the out-of-office
  // contact-update queue (POST /api/ooo/suggestions). It was readable from
  // here all along but never writable, so the push route could only be set up
  // by editing the server environment; a blank value leaves that door closed
  // and the CSV upload and IMAP poll doors unaffected.
  'MAILFLOW_INGEST_TOKEN',
  'N8N_WEBHOOK_BASE_URL',
  'EMAIL_PROVIDER',
  'GMAIL_USER', 'GMAIL_APP_PASSWORD',
  'SES_SMTP_USER', 'SES_SMTP_PASS', 'SES_REGION', 'SES_FROM_EMAIL',
  // Who a prospect sees a proposal or a snapshot nudge come from. This list is
  // an allowlist: a key missing from it is skipped by the save loop, so the
  // field appears to save, reports success, persists nothing and never shows
  // the Set badge. That is exactly what these two did when the fields were
  // added to the Settings page and not to this array.
  'PIPELINE_FROM', 'PIPELINE_REPLY_TO', 'PIPELINE_SENDERS',
  // Was env-only, so it was unsettable from here and, once it became a
  // tenant key, unreadable inside a request (a tenant key has no env
  // fallback, by design). It has to be on this allowlist to exist at all.
  'PIPELINE_ALERT_EMAIL',
  'SES_ACCESS_KEY_ID', 'SES_SECRET_ACCESS_KEY',
  'OUTREACH_SENDING_DOMAIN', 'OUTREACH_DEFAULT_REPLY_TO',
  'ALERT_EMAIL',
  // Editable report footer — three lines printed on every PDF page beneath
  // the "Page X of Y" line. Leave blank to use the built-in defaults.
  'REPORT_FOOTER_LINE_1', 'REPORT_FOOTER_LINE_2', 'REPORT_FOOTER_LINE_3',
  // Xero — OAuth2 app for the Accounts module. Registered at
  // developer.xero.com. The redirect URI must match PLATFORM_URL + the
  // callback path exactly.
  'XERO_CLIENT_ID', 'XERO_CLIENT_SECRET', 'XERO_REDIRECT_URI',
  // Accounts module: digest email recipient and Google Drive invoice folder.
  'ACCOUNTS_DIGEST_EMAIL', 'ACCOUNTS_DRIVE_FOLDER_ID',
];

router.use(authenticate);
// Every endpoint in this router exposes or mutates platform-wide secrets
// (API keys, OAuth client secrets, SMTP credentials, account password
// hashes). Viewers must never reach any of these.
router.use(requireAdmin);

// GET masked settings (•••• if set)
router.get('/platform-keys', async (req, res) => {
  try {
    // The badge has to come from whichever table getSetting() will read, or it
    // lies. It used to read platform_settings for every key, so a tenant key
    // showed "Set" while getSetting() returned null for that tenant: the field
    // appeared saved and the feature stayed dead. Proven with the real
    // getSetting before this was changed.
    const orgId = ctx.organisationId();
    const platform = new Set((await db.query('SELECT key FROM platform_settings')).rows.map(r => r.key));
    const mine = new Set(orgId
      ? (await db.query('SELECT key FROM organisation_settings WHERE organisation_id = $1', [orgId])).rows.map(r => r.key)
      : []);
    const settings = {};
    for (const key of SETTINGS_KEYS) {
      const set = isPlatformKey(key)
        ? (platform.has(key) || !!process.env[key])
        : mine.has(key);
      settings[key] = set ? '••••••••' : '';
    }
    res.json(settings);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PR Gmail add-on key — the shared secret the Apps Script add-on sends as
// X-OMI-Key. Returned in full (admin-only route) so it can be pasted into the
// add-on's config; regenerate to rotate.
async function readAddonKey() {
  const { rows } = await db.query("SELECT value FROM platform_settings WHERE key = 'PR_ADDON_KEY'");
  if (!rows.length) return '';
  try { return decrypt(JSON.parse(rows[0].value)) || ''; } catch { return ''; }
}
router.get('/pr-addon-key', async (req, res) => {
  try { res.json({ key: await readAddonKey() }); }
  catch (err) { res.status(500).json({ error: err.message }); }
});
router.post('/pr-addon-key/regenerate', async (req, res) => {
  try {
    const key = require('crypto').randomBytes(24).toString('hex');
    await db.query(
      `INSERT INTO platform_settings (key, value, updated_at) VALUES ('PR_ADDON_KEY', $1, NOW())
       ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = NOW()`,
      [JSON.stringify(encrypt(key))]
    );
    res.json({ key });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

/**
 * The two internal-tool links the sidebar needs, and nothing else.
 *
 * Deliberately NOT served from /platform-keys/values, which decrypts every
 * stored secret in one response. The nav needs two URLs; fetching the whole
 * key vault to render a menu would put every API key the platform holds into
 * the browser on each page load.
 *
 * Admin-only, like the rest of this router. The links are decoration either
 * way: the tools sit on their own origins with their own logins, so hiding or
 * showing a menu item protects nothing and is not meant to.
 */
router.get('/workspace-links', async (req, res) => {
  try {
    const out = {};
    for (const [field, key] of [['projects', 'PROJECTS_URL'], ['docs', 'DOCS_URL']]) {
      const raw = (await getSetting(key)) || '';
      // Only http(s), so a stored value can never become a javascript: URL in
      // an href. The field is admin-only, but a typo should fail closed.
      out[field] = /^https?:\/\//i.test(raw.trim()) ? raw.trim() : '';
    }
    res.json(out);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// GET revealed settings (decrypted values)
router.get('/platform-keys/values', async (req, res) => {
  try {
    // This route hands back DECRYPTED secrets, so it has to answer per
    // tenant. It used to read platform_settings for every key and fill the
    // rest from process.env, which on a licensee's screen is the platform's
    // own vault: October's provider keys, in their browser, admin-only within
    // their own tenant but not ours. A tenant sees its own keys; the
    // platform's are for a platform admin.
    const orgId = ctx.organisationId();
    const settings = {};

    function decryptInto(rows) {
      for (const row of rows) {
        try { settings[row.key] = decrypt(JSON.parse(row.value)) || ''; }
        catch { settings[row.key] = ''; }
      }
    }

    if (orgId) {
      decryptInto((await db.query(
        'SELECT key, value FROM organisation_settings WHERE organisation_id = $1', [orgId])).rows);
    }
    if (req.user && req.user.is_platform_admin) {
      const platform = (await db.query('SELECT key, value FROM platform_settings')).rows
        .filter(r => isPlatformKey(r.key));
      decryptInto(platform);
      for (const key of SETTINGS_KEYS) {
        if (!settings[key] && isPlatformKey(key) && process.env[key]) settings[key] = process.env[key];
      }
    }
    for (const key of SETTINGS_KEYS) if (!settings[key]) settings[key] = '';
    res.json(settings);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST save settings. A key present in the request body with an empty
// string value is treated as an explicit clear (delete the row + drop
// the process.env entry) — that's how the Settings UI flags a field the
// AM has wiped. A masked '••••••••' placeholder means "unchanged, leave
// the stored value alone".
router.post('/platform-keys', async (req, res) => {
  try {
    const updates = [];
    const cleared = [];
    // Tenant keys sent by a caller with no tenant context. Reported rather
    // than silently dropped, for the same reason `ignored` is.
    const noTenant = [];
    for (const key of SETTINGS_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(req.body, key)) continue;
      const val = req.body[key];
      if (val === '••••••••') continue;

      // A tenant's own key goes to that tenant's row, which is the only place
      // getSetting() looks for it inside a request. Writing it to
      // platform_settings, as this loop used to for every key, meant a
      // licensee's key never reached the app AND became the value every
      // cron and boot path read, through the process.env write below.
      // Both were measured before this split existed.
      if (!isPlatformKey(key)) {
        const orgId = ctx.organisationId();
        if (!orgId) { noTenant.push(key); continue; }
        if (val === '' || val === null) {
          await db.query('DELETE FROM organisation_settings WHERE organisation_id = $1 AND key = $2', [orgId, key]);
          cleared.push(key);
        } else {
          await setOrgSetting(orgId, key, val);
          updates.push(key);
        }
        // Deliberately NOT process.env: that is one variable for the whole
        // process, so a tenant writing it would hand their credential to
        // every other tenant's cron.
        continue;
      }

      if (val === '' || val === null) {
        await db.query('DELETE FROM platform_settings WHERE key = $1', [key]);
        delete process.env[key];
        cleared.push(key);
        continue;
      }
      const encrypted = encrypt(val);
      await db.query(
        `INSERT INTO platform_settings (key, value, updated_at)
         VALUES ($1, $2, NOW())
         ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = NOW()`,
        [key, JSON.stringify(encrypted)]
      );
      process.env[key] = val;
      updates.push(key);
    }
    // Stamp when each credit checkpoint was set, so the cost panel can count
    // usage made *since* and estimate the remaining balance.
    for (const key of updates.filter(k => k.endsWith('_CREDITS'))) {
      const stamp = new Date().toISOString();
      await db.query(
        `INSERT INTO platform_settings (key, value, updated_at) VALUES ($1, $2, NOW())
         ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = NOW()`,
        [`${key}_AS_OF`, JSON.stringify(encrypt(stamp))]
      );
    }
    // Anything the client sent that is not on the allowlist. Without this the
    // endpoint answers 200 with an empty `updated` and the field silently does
    // nothing, which is how PIPELINE_FROM shipped broken: the save looked fine
    // and the value never left the browser. The client turns this into an
    // error rather than a success toast.
    const ignored = Object.keys(req.body || {}).filter(k => !SETTINGS_KEYS.includes(k));
    if (ignored.length) console.warn(`[settings] ignored unknown keys: ${ignored.join(', ')}`);
    if (noTenant.length) console.warn(`[settings] no tenant context, not saved: ${noTenant.join(', ')}`);
    res.json({ updated: updates, cleared, ignored, noTenant });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// AI model routing — which model runs each text/JSON feature (Settings → AI
// models). The Data Analyst has its own per-question picker (routes/chat.js).
router.get('/ai-models', async (req, res) => {
  try {
    const aiModels = require('../services/aiModels');
    res.json({ models: aiModels.MODELS, default: aiModels.DEFAULT_MODEL, features: aiModels.FEATURES, map: await aiModels.getMap() });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.put('/ai-models', async (req, res) => {
  try {
    const aiModels = require('../services/aiModels');
    const incoming = (req.body && req.body.map) || {};
    const clean = {};
    for (const [k, v] of Object.entries(incoming)) {
      if (aiModels.FEATURE_KEYS.has(k) && aiModels.MODELS[v] && v !== aiModels.DEFAULT_MODEL) clean[k] = v;
    }
    await db.query(
      `INSERT INTO platform_settings (key, value, updated_at) VALUES ('AI_MODEL_MAP', $1, NOW())
       ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = NOW()`,
      [JSON.stringify(encrypt(JSON.stringify(clean)))]
    );
    aiModels.clearCache();
    res.json({ map: clean });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// POST test Moz credentials. Spends one of the 50 free rows on purpose: a
// credential that cannot fetch a number is not configured, whatever the form
// says, and finding that out in the Settings page beats finding it out on the
// 1st of the month when a report runs with no DA in it.
router.post('/test-moz', async (req, res) => {
  const clean = v => (v && v !== '••••••••' ? v : undefined);
  try {
    const moz = require('../connectors/moz');
    const result = await moz.testCredentials({ token: clean(req.body.token) });
    res.json(result);
  } catch (err) {
    res.json({ ok: false, error: err.message });
  }
});

// POST test DataForSEO credentials (uses supplied values, or the saved ones)
router.post('/test-dataforseo', async (req, res) => {
  const clean = v => (v && v !== '••••••••' ? v : undefined);
  try {
    const result = await dataforseo.testCredentials({
      login: clean(req.body.login),
      password: clean(req.body.password),
    });
    res.json(result);
  } catch (err) {
    res.json({ ok: false, message: err.message });
  }
});

// POST test FlareSolverr (uses the supplied URL, or the saved one). Pings the
// service, then does a real end-to-end solve of a benign page to prove the
// whole chain returns HTML — not just that the port is open.
router.post('/test-flaresolverr', async (req, res) => {
  const override = (req.body.url && req.body.url !== '••••••••') ? req.body.url : undefined;
  try {
    const h = await flaresolverr.health(override);
    if (!h.ok) return res.json({ ok: false, message: h.message });
    const testUrl = req.body.testUrl || 'https://www.example.com';
    const solved = await flaresolverr.render(testUrl, { baseUrlOverride: override, maxTimeout: 30000 });
    if (solved && solved.html) {
      const version = h.detail?.version ? ` (v${h.detail.version})` : '';
      return res.json({
        ok: true,
        message: `Connected${version}. Solved ${testUrl} — HTTP ${solved.status}, ${solved.html.length.toLocaleString()} bytes of HTML.`,
      });
    }
    return res.json({ ok: false, message: `Reachable, but couldn't solve ${testUrl}. Check the FlareSolverr container logs.` });
  } catch (err) {
    res.json({ ok: false, message: err.message });
  }
});

// POST test PageSpeed — runs a real PSI call for a sample URL with the saved
// key and reports the source (field/lab) + LCP so the AM knows it works.
router.post('/test-pagespeed', async (req, res) => {
  try {
    if (!(await pageSpeed.isConfigured())) {
      return res.json({ ok: false, message: 'No PageSpeed API key saved. Paste PAGESPEED_API_KEY above and save first.' });
    }
    const testUrl = req.body.testUrl || 'https://www.example.com';
    const r = await pageSpeed.fetchCoreWebVitals(testUrl, { strategy: 'mobile' });
    const lcp = r.metrics?.lcp?.value;
    const lcpStr = lcp != null ? `${(lcp / 1000).toFixed(2)}s LCP` : 'no LCP';
    return res.json({ ok: true, message: `Connected. ${testUrl}: ${r.source} data, ${lcpStr}${r.performance_score != null ? `, perf ${r.performance_score}/100` : ''}.` });
  } catch (err) {
    res.json({ ok: false, message: err.message });
  }
});

// POST test HeyGen — pings a lightweight HeyGen endpoint with the saved key
// and reports exactly what happened (ok / no key / bad key / timeout).
router.post('/test-heygen', async (req, res) => {
  try {
    res.json(await require('../services/heygen').testConnection());
  } catch (err) {
    res.json({ ok: false, message: err.message });
  }
});

// GET account info (username only)
router.get('/account', async (req, res) => {
  try {
    const result = await db.query(`SELECT value FROM platform_settings WHERE key = 'ADMIN_USERNAME'`);
    let username = '';
    if (result.rows.length) {
      try { username = decrypt(JSON.parse(result.rows[0].value)) || ''; } catch {}
    }
    res.json({ username: username || process.env.ADMIN_USERNAME || '' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST update account credentials
router.post('/account', async (req, res) => {
  const { username, currentPassword, newPassword } = req.body;
  if (!currentPassword) return res.status(400).json({ error: 'Current password required' });

  try {
    // Verify current password
    const storedHash = await (async () => {
      const r = await db.query(`SELECT value FROM platform_settings WHERE key = 'ADMIN_PASSWORD'`);
      if (r.rows.length) {
        try { return decrypt(JSON.parse(r.rows[0].value)) || null; } catch { return null; }
      }
      return null;
    })();

    const envPassword = process.env.ADMIN_PASSWORD || '';
    const passwordToCheck = storedHash || envPassword;

    const valid = passwordToCheck.startsWith('$2')
      ? await bcrypt.compare(currentPassword, passwordToCheck)
      : currentPassword === passwordToCheck;

    if (!valid) return res.status(401).json({ error: 'Current password is incorrect' });

    // Update username
    if (username) {
      const encUser = encrypt(username);
      await db.query(
        `INSERT INTO platform_settings (key, value, updated_at) VALUES ('ADMIN_USERNAME', $1, NOW())
         ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = NOW()`,
        [JSON.stringify(encUser)]
      );
      process.env.ADMIN_USERNAME = username;
    }

    // Update password
    if (newPassword) {
      const hash = await bcrypt.hash(newPassword, 12);
      const encPass = encrypt(hash);
      await db.query(
        `INSERT INTO platform_settings (key, value, updated_at) VALUES ('ADMIN_PASSWORD', $1, NOW())
         ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = NOW()`,
        [JSON.stringify(encPass)]
      );
      process.env.ADMIN_PASSWORD = hash;
    }

    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Test email using whichever provider is configured
router.post('/test-email', async (req, res) => {
  const { to } = req.body;
  if (!to) return res.status(400).json({ error: 'Missing to address' });
  try {
    const transporter = await mailTransport();
    // The tenant's own address and name, not October's. This route is how a
    // licensee checks their credentials work, so signing the test in our name
    // would hide exactly the thing being tested.
    const from = await senderAddressFor();
    await transporter.sendMail({
      from,
      to,
      subject: 'Corbel — Test Email',
      text: 'This is a test email from Corbel.',
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Renamed from buildTransporter when it became async and per-tenant. The
// rename is the point: a call site that was not updated is now a
// ReferenceError at require time instead of `undefined.sendMail`, or worse, a
// Promise whose .sendMail is undefined only when mail is actually sent. The
// same trick caught 30 stale getSenderAddress() sites in December.
async function mailTransport() {
  const cfg = await mailConfig();
  if (!(await canSend(cfg))) {
    // Deliberately a throw, not a fall back to the platform's account. A
    // licensee with no credentials of their own must fail to send rather than
    // send as October: the recipient would see our address, our SPF and our
    // reputation on their agency's mail.
    throw new Error(
      'No outbound mail credentials for this organisation. Add them in Settings → Email before sending.');
  }
  if (cfg.provider === 'ses') {
    const region = cfg.SES_REGION || 'eu-west-1';
    return nodemailer.createTransport({
      host: `email-smtp.${region}.amazonaws.com`,
      port: 587,
      secure: false,
      auth: { user: cfg.SES_SMTP_USER, pass: cfg.SES_SMTP_PASS },
    });
  }
  // Explicit host and port, not nodemailer's `service: 'gmail'` shortcut.
  // The shortcut dials 465, which Hetzner blocks outbound on these boxes
  // while 587 is open, so it fails as a connection timeout that reads like a
  // credentials problem. Found on a fresh instance: its settings table has no
  // EMAIL_PROVIDER yet, so it takes this branch and cannot send at all. Same
  // account and credentials either way, only a port that works.
  return nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 587,
    secure: false,
    auth: { user: cfg.GMAIL_USER, pass: cfg.GMAIL_APP_PASSWORD },
  });
}

// ─── USAGE / COSTS ────────────────────────────────────────────────────────
const usageTracking = require('../services/usageTracking');

// Live-ish FX rate for display-only GBP conversion of the (USD) cost totals.
// ECB-backed via fxRates; falls back to a static approx if the fetch fails.
router.get('/fx-rate', async (req, res) => {
  const base = String(req.query.base || 'USD').toUpperCase();
  const target = String(req.query.target || 'GBP').toUpperCase();
  try {
    const today = new Date().toISOString().slice(0, 10);
    const rate = await fxRates.getRate(base, target, today);
    res.json({ base, target, rate });
  } catch {
    res.json({ base, target, rate: base === 'USD' && target === 'GBP' ? 0.79 : null, approx: true });
  }
});

router.get('/usage', async (req, res) => {
  try {
    res.json(await usageTracking.currentSnapshots());
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/usage/refresh', async (req, res) => {
  try {
    const results = await usageTracking.runAllPollers();
    res.json({ refreshed: results.length, snapshots: await usageTracking.currentSnapshots() });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Per-provider snapshot history — used by the future charting view; for
// now the panel just shows current numbers. Keeping the route lets
// the frontend trend-chart drop in later without a backend change.
router.get('/usage/history', async (req, res) => {
  const { provider, days = 90 } = req.query;
  try {
    const params = [days];
    let where = `snapshot_at >= NOW() - ($1::int || ' days')::interval`;
    if (provider) { params.push(provider); where += ` AND provider = $${params.length}`; }
    const { rows } = await db.query(
      `SELECT provider, snapshot_at, cost_this_period, balance_remaining, units_used, units_limit, status
       FROM usage_snapshots
       WHERE ${where}
       ORDER BY snapshot_at ASC`,
      params
    );
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Per-call API cost log — surfaces where credits are actually going.
// Fold the per-(feature, provider) rows into one entry per feature.
//
// A single click can bill two providers — Claude tokens plus a Serper search
// fee, say — and the person about to click spends both, so they are summed
// rather than reported separately. Exported because money arithmetic should
// not only be checked by reading it.
function foldFeatureCosts(rows) {
  const out = {};
  for (const r of rows || []) {
    const e = out[r.feature] || (out[r.feature] = { calls: 0, cost_usd: 0, per_call: 0 });
    // calls is the max across providers, not the sum: two providers billed by
    // one click is still one click, and summing them would halve the apparent
    // cost per call for exactly the features that cost the most.
    e.calls = Math.max(e.calls, Number(r.calls) || 0);
    e.cost_usd += Number(r.cost_usd) || 0;
    e.per_call += Number(r.per_call) || 0;
  }
  return out;
}

// What each AI feature has actually cost, small enough to put on a button.
//
// /usage/cost-log answers "where did the bill go" for a human reading the
// Costs screen. This answers a different question, asked at a different
// moment: "what is this click about to cost me?" So it is one small object
// keyed by feature, cheap to fetch once and keep.
//
// The estimate is a MEDIAN, not a mean. One 4K upscale or a runaway agent
// loop drags a mean far above what the next click will cost, and a number
// that overstates by 10x gets ignored, which is worse than no number.
router.get('/usage/feature-costs', async (req, res) => {
  const days = Math.min(90, Math.max(1, parseInt(req.query.days, 10) || 30));
  try {
    const q = await db.query(
      `SELECT feature,
              provider,
              COUNT(*)::int                                            AS calls,
              SUM(cost_usd)::float                                     AS cost_usd,
              percentile_cont(0.5) WITHIN GROUP (ORDER BY cost_usd)::float AS per_call
         FROM api_cost_events
        WHERE ts >= NOW() - ($1::int || ' days')::interval
        GROUP BY feature, provider`, [days]);
    const rows = q.rows;

    res.json({ window_days: days, features: foldFeatureCosts(rows) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Returns daily totals (for the dashboard burn-rate banner) plus a
// feature-level breakdown for the settings panel.
router.get('/usage/cost-log', async (req, res) => {
  const days = Math.min(90, Math.max(1, parseInt(req.query.days, 10) || 30));
  try {
    const [byFeature, daily, recent, dailyByProvider] = await Promise.all([
      db.query(
        `SELECT provider, feature, SUM(cost_usd)::float AS cost_usd, COUNT(*)::int AS calls
           FROM api_cost_events
          WHERE ts >= NOW() - ($1::int || ' days')::interval
          GROUP BY provider, feature
          ORDER BY cost_usd DESC
          LIMIT 50`, [days]
      ),
      db.query(
        `SELECT date_trunc('day', ts) AS day, SUM(cost_usd)::float AS cost_usd, COUNT(*)::int AS calls
           FROM api_cost_events
          WHERE ts >= NOW() - ($1::int || ' days')::interval
          GROUP BY day ORDER BY day ASC`, [days]
      ),
      db.query(
        `SELECT id, ts, provider, feature, cost_usd::float AS cost_usd, meta
           FROM api_cost_events
          WHERE ts >= NOW() - INTERVAL '7 days'
          ORDER BY ts DESC LIMIT 200`
      ),
      db.query(
        `SELECT date_trunc('day', ts) AS day, provider, SUM(cost_usd)::float AS cost_usd
           FROM api_cost_events
          WHERE ts >= NOW() - ($1::int || ' days')::interval
          GROUP BY day, provider ORDER BY day ASC`, [days]
      ),
    ]);
    res.json({
      window_days: days,
      by_feature: byFeature.rows,
      daily: daily.rows,
      daily_by_provider: dailyByProvider.rows,
      recent: recent.rows,
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Spend controls — the monthly hard cap + daily alert threshold, plus the live
// month-to-date total so the operator can set the cap safely (a cap below the
// current MTD pauses AI immediately, so we show MTD next to the field).
// What prompt caching is actually doing, per feature.
//
// Anthropic's console estimates a saving; this says where it is. Three
// states, each needing a different fix: working (leave it), wasting (paying
// the 25% write premium and never reading it back, which is worse than not
// caching at all), and uncached.
router.get('/usage/cache', async (req, res) => {
  try { res.json(await require('../services/cacheReport').cacheReport({ days: req.query.days })); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/usage/spend-controls', async (req, res) => {
  // Never 500 the whole panel over one failing read — each field is computed
  // independently and falls back, so the AM can always open the panel and set
  // a cap even if the live month-to-date total can't be read this instant.
  const budget = require('../services/budget');
  let cap = null, monthToDate = null, daily = 25, partial = false;
  try { cap = await budget.hardCapUsd(); } catch { partial = true; }
  try { monthToDate = await budget.monthlySpendUsd({ fresh: true }); } catch { partial = true; }
  try {
    const dailyRaw = await getSetting('AI_DAILY_ALERT_USD');
    const d = parseFloat(dailyRaw != null ? dailyRaw : (process.env.AI_DAILY_ALERT_USD || ''));
    if (Number.isFinite(d) && d > 0) daily = d;
  } catch { partial = true; }
  res.json({
    monthly_cap_usd: cap,                                   // null = no cap
    daily_alert_usd: daily,
    month_to_date_usd: monthToDate,                         // null = couldn't read
    partial,                                                // true = a field fell back
  });
});

router.put('/usage/spend-controls', async (req, res) => {
  try {
    const budget = require('../services/budget');
    const setKey = async (key, val) => {
      await db.query(
        `INSERT INTO platform_settings (key, value, updated_at) VALUES ($1, $2, NOW())
         ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = NOW()`,
        [key, JSON.stringify(encrypt(String(val)))]
      );
    };
    // Monthly cap: a positive number enables it; 0 / empty / null disables it.
    if ('monthly_cap_usd' in (req.body || {})) {
      const n = parseFloat(req.body.monthly_cap_usd);
      await setKey('AI_MONTHLY_HARD_CAP_USD', Number.isFinite(n) && n > 0 ? n : 0);
      budget.clearCapCache();
    }
    if ('daily_alert_usd' in (req.body || {})) {
      const n = parseFloat(req.body.daily_alert_usd);
      await setKey('AI_DAILY_ALERT_USD', Number.isFinite(n) && n > 0 ? n : 25);
    }
    let [cap, monthToDate] = await Promise.all([
      budget.hardCapUsd(),
      budget.monthlySpendUsd({ fresh: true }),
    ]);
    res.json({ monthly_cap_usd: cap, month_to_date_usd: monthToDate });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Warm-journalist alerts. 'each' was the original behaviour and buried a real
// inbox under hundreds of emails on a 10,656-recipient release; 'digest' is
// now the default. The warm flag and the coverage dashboard work in every
// mode — this only controls the email.
router.get('/press-warm-alerts', async (req, res) => {
  try {
    const pi = require('../services/pressInterest');
    let mode = null;
    try { mode = await getSetting('PRESS_WARM_ALERTS'); } catch { /* default below */ }
    res.json({
      mode: pi.ALERT_MODES.includes(mode) ? mode : pi.DEFAULT_ALERT_MODE,
      modes: pi.ALERT_MODES,
      default: pi.DEFAULT_ALERT_MODE,
      // Warm but not yet notified — what the next digest would carry.
      pending: (await db.query('SELECT COUNT(*)::int AS n FROM press_interest_alerts WHERE alerted_at IS NULL')).rows[0].n,
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.put('/press-warm-alerts', async (req, res) => {
  try {
    const pi = require('../services/pressInterest');
    const mode = String(req.body?.mode || '');
    if (!pi.ALERT_MODES.includes(mode)) {
      return res.status(400).json({ error: `mode must be one of: ${pi.ALERT_MODES.join(', ')}` });
    }
    await db.query(
      `INSERT INTO platform_settings (key, value, updated_at) VALUES ($1, $2, NOW())
       ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = NOW()`,
      ['PRESS_WARM_ALERTS', JSON.stringify(encrypt(mode))]
    );
    // Switching to 'off' clears the pending queue, so turning it back on later
    // does not deliver a backlog of alerts about journalists who went warm
    // while it was off.
    let cleared = 0;
    if (mode === 'off') {
      const { rowCount } = await db.query('UPDATE press_interest_alerts SET alerted_at = NOW() WHERE alerted_at IS NULL');
      cleared = rowCount;
    }
    res.json({ mode, cleared_pending: cleared });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Media database health. Read-only aggregates over the press database, so the
// enrichment programme is planned against real counts rather than estimates.
// Lives in Settings rather than Earned because it describes the whole shared
// media library, not one client's work.
router.get('/media-health', async (req, res) => {
  try {
    res.json(await require('../services/mediaHealth').snapshot());
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Per-task budgets. The global cap above is the outer wall; these are the
// per-task allowances that stop one background job taking every AI feature
// down with it. Returns live month-to-date spend per task so a budget can be
// set against a real number rather than a guess.
router.get('/usage/task-budgets', async (req, res) => {
  try {
    const budget = require('../services/budget');
    res.json({ tasks: await budget.taskSpendSummary() });
  } catch (err) {
    // Migration not run yet, or the spend query failed. An empty list renders
    // the panel with nothing in it rather than breaking Settings.
    res.json({ tasks: [], error: err.message });
  }
});

router.put('/usage/task-budgets/:task', async (req, res) => {
  try {
    const budget = require('../services/budget');
    const sets = [], vals = [req.params.task];
    // A positive number sets the budget; 0, empty or null removes it and the
    // task runs uncapped.
    if ('monthly_cap_usd' in (req.body || {})) {
      const n = parseFloat(req.body.monthly_cap_usd);
      vals.push(Number.isFinite(n) && n > 0 ? n : null);
      sets.push(`monthly_cap_usd = $${vals.length}`);
    }
    if ('enabled' in (req.body || {})) {
      vals.push(!!req.body.enabled);
      sets.push(`enabled = $${vals.length}`);
    }
    if (!sets.length) return res.status(400).json({ error: 'Nothing to update' });
    const { rows } = await db.query(
      `UPDATE ai_task_budgets SET ${sets.join(', ')}, updated_at = NOW()
        WHERE task = $1 RETURNING task`,
      vals
    );
    if (!rows.length) return res.status(404).json({ error: 'Unknown task' });
    budget.clearTaskCache();
    budget.clearTaskSpendCache();
    res.json({ tasks: await budget.taskSpendSummary() });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// DataForSEO recurring-spend estimate. Mirrors the scheduled jobs that
// actually bill per active keyword, so the daily cap can be sized safely:
//   - Rank checks: serp/google/organic/live/advanced at depth 50 (5 pages),
//     every 4 days   (connectors/dataforseo.js checkRank + scheduler cron */4)
//   - AI Overview:  serp/google/organic/live/advanced with
//     load_async_ai_overview (AIO is returned inside the organic response,
//     not a standalone endpoint), weekly  (scheduler runWeeklyAIOChecks)
// Live-Advanced pricing: $0.002 first page + $0.0015 per extra page.
const DFS_COST = {
  rankPerCheck: 0.002 + 4 * 0.0015,   // depth 50 → $0.008
  aioPerCheck: 0.002,                  // depth 10 → $0.002
  aioMinCadenceDays: 7,                // AIO never runs more often than weekly
  gbpPerUsd: 0.79,                     // approx, display only
};
const DAYS_PER_MONTH = 30.437;
const round2 = (n) => Math.round(n * 100) / 100;

// Set a client's rank-check cadence. 0 pauses rank and AI Overview checks for
// them entirely. Returns the refreshed estimate so the panel's cost figure
// updates from the same source of truth rather than guessing client-side.
router.put('/clients/:clientId/rank-cadence', async (req, res) => {
  try {
    const days = Number(req.body?.rank_check_days);
    if (!Number.isInteger(days) || days < 0 || days > 365) {
      return res.status(400).json({ error: 'rank_check_days must be a whole number from 0 to 365' });
    }
    const { rowCount } = await db.query(
      'UPDATE clients SET rank_check_days = $2 WHERE id = $1', [req.params.clientId, days]
    );
    if (!rowCount) return res.status(404).json({ error: 'Client not found' });
    res.json({ client_id: req.params.clientId, rank_check_days: days });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/dataforseo-estimate', async (req, res) => {
  try {
    // Per client, because each sets its own cadence (migration 188). A single
    // blended figure would hide the thing the operator is actually deciding:
    // which clients are worth checking often.
    const { rows: perClient } = await db.query(
      `SELECT c.id, c.name, c.rank_check_days,
              COUNT(*)::int AS keywords
         FROM seo_keywords k
         JOIN clients c ON c.id = k.client_id
        WHERE k.active = true AND c.active = true
        GROUP BY c.id, c.name, c.rank_check_days
        ORDER BY c.name`
    );

    let rankMonthly = 0, aioMonthly = 0, activeKeywords = 0;
    const clients = perClient.map((c) => {
      const days = Number(c.rank_check_days) || 0;
      const paused = days <= 0;
      // Checks a month at this cadence. AIO is floored at weekly, so a client
      // on a daily cadence still gets roughly four AIO checks, not thirty.
      const rankRuns = paused ? 0 : DAYS_PER_MONTH / days;
      const aioRuns = paused ? 0 : DAYS_PER_MONTH / Math.max(days, DFS_COST.aioMinCadenceDays);
      const rank = c.keywords * DFS_COST.rankPerCheck * rankRuns;
      const aio = c.keywords * DFS_COST.aioPerCheck * aioRuns;
      rankMonthly += rank; aioMonthly += aio; activeKeywords += c.keywords;
      return {
        id: c.id, name: c.name, keywords: c.keywords,
        rank_check_days: days, paused,
        monthly_usd: round2(rank + aio),
      };
    });
    const activeClients = clients.length;
    const monthlyUsd = rankMonthly + aioMonthly;

    // Peak single-day spend: every client happening to fall due on the same
    // day, rank and AIO together. Worst case for sizing a daily cap, and it
    // stays the same whatever the cadences, because cadence changes how OFTEN
    // a full sweep lands, not how big one is.
    const dueKeywords = clients.filter((c) => !c.paused).reduce((n, c) => n + c.keywords, 0);
    const peakDayUsd = dueKeywords * (DFS_COST.rankPerCheck + DFS_COST.aioPerCheck);
    // Recommended daily cap = 3x the peak run day (headroom so a legitimate
    // sweep never trips it), floored at $5. A real runaway loop is 10-100x
    // normal, so this still catches it.
    const recommendedDailyCapUsd = Math.max(5, Math.ceil(peakDayUsd * 3));

    res.json({
      active_keywords: activeKeywords,
      active_clients: activeClients,
      clients,
      rank: { per_check_usd: round2(DFS_COST.rankPerCheck), monthly_usd: round2(rankMonthly) },
      aio: { per_check_usd: round2(DFS_COST.aioPerCheck), min_cadence_days: DFS_COST.aioMinCadenceDays, monthly_usd: round2(aioMonthly) },
      est_monthly_usd: round2(monthlyUsd),
      est_monthly_gbp: round2(monthlyUsd * DFS_COST.gbpPerUsd),
      peak_day_usd: round2(peakDayUsd),
      recommended_daily_cap_usd: recommendedDailyCapUsd,
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── Mailboxes Corbel reads ──────────────────────────────────────────────────────
// Admin-only (the router guards above apply): these carry IMAP credentials.
// Passwords are encrypted at rest and never returned by any endpoint here.
//
// This exists because one mailbox was not enough. October sends press releases
// replying to press@ while the poll read hello@, so replies to press@ were
// invisible — and since unsubscribe detection runs inside that poll, people
// who asked to be removed kept receiving follow-ups.
const inboxes = require('../services/outreachInboxes');

router.get('/inboxes', async (req, res) => {
  try { res.json({ inboxes: await inboxes.list() }); }
  catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

router.post('/inboxes', async (req, res) => {
  try { res.status(201).json(await inboxes.create(req.body || {})); }
  catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

router.patch('/inboxes/:id', async (req, res) => {
  try { res.json(await inboxes.update(req.params.id, req.body || {})); }
  catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

router.delete('/inboxes/:id', async (req, res) => {
  try { res.json(await inboxes.remove(req.params.id)); }
  catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

// Put a mailbox back on a password. Refused when there is no password stored,
// because that would leave a mailbox on the list that nothing can open.
router.delete('/inboxes/:id/google', async (req, res) => {
  try { res.json(await require('../services/mailboxOauth').detach(req.params.id)); }
  catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

// Open a connection and close it. Answers the only question worth asking
// before saving: will the poll be able to read this mailbox? Takes either a
// saved id or the raw fields, so it can be tried before anything is stored.
router.post('/inboxes/test', async (req, res) => {
  try { res.json(await inboxes.testConnection(req.body || {})); }
  catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

module.exports = router;
module.exports.foldFeatureCosts = foldFeatureCosts;
module.exports.mailTransport = mailTransport;
