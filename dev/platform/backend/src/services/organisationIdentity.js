// Who a tenant is, legally, on anything it sends.
//
// October's company number, VAT registration and registered address used to be
// string literals in pdfService.js, emailService.js and ProposalDocument.jsx.
// A licensee's report footer and proposal therefore stated that October
// Communications Ltd was contracting, which is not a branding problem: it is a
// false statement about who the agreement is with.
//
// The rule, same as the provider keys: a tenant that has filled none of this
// in prints NOTHING. It never falls back to October's details. An
// unconfigured tenant is inert rather than borrowing ours.
//
// Why not settings. Report footer lines have been editable in Settings for a
// while and it looked like this was already solved. It was not: every caller
// read process.env.REPORT_FOOTER_LINE_* directly, and that variable is
// hydrated from platform_settings at boot (index.js) and on save
// (routes/settings.js:267). One process serves every tenant, so one footer
// printed for all of them. Columns on the tenant row cannot do that.

const db = require('../db');
const ctx = require('../requestContext');
const { getSetting } = require('../utils/settings');

const COLUMNS = 'name, legal_name, company_number, vat_number, registered_in, registered_address, website';

// The tenant on this request, or null outside one (a platform cron, a
// standalone script). Callers must treat null as "print no legal strip".
async function identity() {
  const orgId = ctx.organisationId();
  if (!orgId) return null;
  try {
    const { rows } = await db.query(`SELECT ${COLUMNS} FROM organisations WHERE id = $1`, [orgId]);
    return rows[0] || null;
  } catch {
    // A footer is never worth failing a report for.
    return null;
  }
}

function registrationLine(org) {
  return [
    org.company_number && `Company No. ${org.company_number}`,
    org.vat_number && `VAT Registration No. ${org.vat_number}`,
    org.registered_in && `Registered in ${org.registered_in}`,
  ].filter(Boolean).join(' · ');
}

// Three lines for the PDF strip: who, registration, where. Any line with
// nothing in it is dropped rather than printed empty, so a tenant that has
// given only a name gets one line.
function footerLinesFrom(org, { confidential = true } = {}) {
  if (!org) return [];
  const name = org.legal_name || org.name || null;
  const registration = registrationLine(org);
  const where = [org.registered_address, org.website].filter(Boolean).join(' · ');
  return [
    name && (confidential ? `Private & Confidential · ${name}` : name),
    registration || null,
    where || null,
  ].filter(Boolean);
}

// One paragraph, for an email footer where the strip is a single line of type.
function footerTextFrom(org) {
  if (!org) return '';
  const parts = [
    'Private & Confidential',
    org.legal_name || org.name,
    org.company_number && `Company No. ${org.company_number}`,
    org.vat_number && `VAT Registration No. ${org.vat_number}`,
    org.registered_in && `Registered in ${org.registered_in}`,
    org.registered_address && `Registered address: ${org.registered_address}`,
    org.website,
  ].filter(Boolean);
  return parts.length ? `${parts.join('. ')}.` : '';
}

// The PDF strip for the tenant on this request.
//
// An explicit override in Settings still wins, read through getSetting so it
// resolves against organisation_settings and NEVER against the environment.
// Worth knowing: nothing writes those keys per tenant yet — /platform-keys
// saves them to platform_settings — so in practice the override is October's
// only until that route is split. Reading it this way means a licensee cannot
// inherit October's override in the meantime, which is the part that matters.
async function footerLines(opts) {
  const override = [
    await getSetting('REPORT_FOOTER_LINE_1'),
    await getSetting('REPORT_FOOTER_LINE_2'),
    await getSetting('REPORT_FOOTER_LINE_3'),
  ].filter(Boolean);
  if (override.length) return override;
  return footerLinesFrom(await identity(), opts);
}

async function footerText() {
  return footerTextFrom(await identity());
}

module.exports = {
  identity, footerLines, footerText,
  // Exported for tests and for callers that already hold the row.
  _internals: { footerLinesFrom, footerTextFrom, registrationLine },
};
