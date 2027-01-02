const db = require('../db');
const { decrypt } = require('./encryption');
const ctx = require('../requestContext');

// PLATFORM keys: infrastructure this install owns and every tenant shares.
// Everything NOT in this list is a tenant's own, which is the safe default for
// a licensed product — a key added next year is private unless someone
// deliberately shares it. Defaulting the other way would hand our credentials
// to a licensee by accident, and it would look like it was working.
//
// When a key is ambiguous it belongs here only if we pay for it AND sharing it
// is intended. Getting that wrong in the cautious direction makes an install
// report a missing key, which is visible. Getting it wrong the other way is a
// credential leak, which is not.
const PLATFORM_KEYS = new Set([
  // Outbound mail USED TO BE here, on the reasoning that the platform sends
  // on a tenant's behalf. It does not survive a licensee: an address field
  // does not authorise an address, so mail from every tenant left through
  // October's authenticated account with a different name on it. EMAIL_PROVIDER,
  // GMAIL_USER, GMAIL_APP_PASSWORD, the six SES_* keys and ALERT_EMAIL are
  // tenant keys now, resolved through utils/mailConfig.js.
  //
  // The platform still sends: the five platform-scoped crons run with no
  // organisation, and a tenant key with no organisation falls through to
  // platform_settings and the environment below. One key name, two correct
  // answers, chosen by context.
  // The install's own address, one per deployment by definition.
  'PLATFORM_URL', 'PUBLIC_BASE_URL',
  // Scraping infrastructure we host and share.
  'FLARESOLVERR_URL', 'CAMOFOX_URL', 'CAMOFOX_API_KEY',
  'MAILFLOW_INGEST_TOKEN',
  // Our own Anthropic org admin key, used to poll OUR billing. Tenants bring
  // their own CLAUDE_API_KEY and are billed by Anthropic directly.
  'ANTHROPIC_ADMIN_KEY', 'ANTHROPIC_OMI_KEY_IDS',
]);

function isPlatformKey(key) { return PLATFORM_KEYS.has(key); }

async function readFrom(table, where, params) {
  const { rows } = await db.query(`SELECT value FROM ${table} WHERE ${where}`, params);
  if (!rows.length) return null;
  try {
    const val = decrypt(JSON.parse(rows[0].value));
    return val || null;
  } catch { return null; }
}

// Reads a setting, resolving a tenant's own keys from organisation_settings
// and platform keys from platform_settings.
//
// Inside a request there is NO fallback for a tenant key: a licensee with no
// HeyGen key gets null, not ours. That is the whole point — the app is inert
// until they add their own, so we never carry anyone else's provider costs.
//
// Outside a request (crons, boot, scripts) there is no organisation to ask, so
// this keeps the pre-Corbel behaviour and reads platform_settings. That is a
// KNOWN GAP: a cron running for every tenant would use October's keys for all
// of them. Crons must be made tenant-aware, looping organisations and entering
// a context per tenant, before a second tenant goes live.
async function getSetting(key) {
  try {
    if (!isPlatformKey(key)) {
      const orgId = ctx.organisationId();
      if (orgId) {
        return await readFrom('organisation_settings', 'organisation_id = $1 AND key = $2', [orgId, key]);
      }
    }
    const val = await readFrom('platform_settings', 'key = $1', [key]);
    if (val) return val;
  } catch {
    // Fall through to the environment variable.
  }
  // Env fallback is for platform keys only. A tenant key must never resolve
  // from this box's environment: whatever is in .env belongs to whoever built
  // the box, not to the tenant making the request.
  if (isPlatformKey(key) || !ctx.organisationId()) return process.env[key] || null;
  return null;
}

async function setOrgSetting(organisationId, key, value) {
  const { encrypt } = require('./encryption');
  await db.query(
    `INSERT INTO organisation_settings (organisation_id, key, value, updated_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (organisation_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [organisationId, key, JSON.stringify(encrypt(value))]
  );
}

module.exports = { getSetting, setOrgSetting, isPlatformKey, PLATFORM_KEYS };
