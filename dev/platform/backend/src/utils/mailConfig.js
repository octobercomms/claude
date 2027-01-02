'use strict';

// Who outbound mail is actually sent BY, resolved for whoever is asking.
//
// These were read straight off process.env from 52 places, which meant one
// answer for the whole install: every tenant's mail left through October's
// authenticated account. A display name on the From header does not change
// that — Gmail rewrites From back to the authenticated account unless the
// address is a verified alias on it, and SES rejects an unverified one
// outright — so a licensee's mail was October's mail wearing their name.
//
// They are tenant keys now. getSetting() resolves a tenant key from
// organisation_settings inside a request and has NO fallback, so a tenant
// without its own credentials gets null and mailTransport() refuses to build.
// Outside a request there is no organisation to ask, so the same names fall
// through to platform_settings and the environment: that is how the five
// platform-scoped crons (TLS watch, OAuth nonce sweep, error digest, spend
// check, security audit) keep sending on the platform's own account.
//
// One key name, two correct answers, chosen by context. Adding a second set of
// names for the platform would mean every call site deciding which set it
// wants, and a call site that decides wrong sends as the wrong party.

const { getSetting } = require('./settings');

const KEYS = [
  'EMAIL_PROVIDER',
  'GMAIL_USER', 'GMAIL_APP_PASSWORD',
  'SES_SMTP_USER', 'SES_SMTP_PASS', 'SES_REGION', 'SES_FROM_EMAIL',
  'SES_ACCESS_KEY_ID', 'SES_SECRET_ACCESS_KEY',
  'ALERT_EMAIL',
];

// Resolve every mail key at once. One await per caller rather than ten.
async function mailConfig() {
  const values = await Promise.all(KEYS.map(k => getSetting(k)));
  const out = {};
  KEYS.forEach((k, i) => { out[k] = values[i] || null; });
  out.provider = out.EMAIL_PROVIDER === 'ses' ? 'ses' : 'gmail';
  return out;
}

// The address mail leaves from, for whoever is asking. Null when this tenant
// has no sending credentials, which callers must treat as "cannot send"
// rather than as "send as the platform".
async function senderEmail(cfg) {
  const c = cfg || await mailConfig();
  return c.provider === 'ses' ? (c.SES_FROM_EMAIL || c.GMAIL_USER) : c.GMAIL_USER;
}

// Where this tenant's operational alerts go. Connector health and the weekly
// Instagram digest are a tenant's own business, so they go to the tenant's
// address; the security audit and the error digest run unscoped and so reach
// the platform's.
async function alertRecipient() {
  return await getSetting('ALERT_EMAIL');
}

// True when this context can actually send. Checked before composing a
// message, so a tenant with no credentials fails visibly at the top rather
// than inside nodemailer.
async function canSend(cfg) {
  const c = cfg || await mailConfig();
  return c.provider === 'ses'
    ? !!(c.SES_SMTP_USER && c.SES_SMTP_PASS)
    : !!(c.GMAIL_USER && c.GMAIL_APP_PASSWORD);
}

module.exports = { mailConfig, senderEmail, alertRecipient, canSend, MAIL_KEYS: KEYS };
