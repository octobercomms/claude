// Enters a tenant's context from something other than a login.
//
// Most requests get their tenant from middleware/auth.js, which reads it off
// the authenticated user. The ones that do not are the integration surfaces:
// the WordPress plugin on a client's site, the Shopify app, the SES and DM
// webhooks, the unsubscribe and opt-out links, the public share pages. They
// authenticate by signature, by pairing secret or by an unguessable token, so
// there is no user to read a tenant from, and under row-level security that
// leaves them reading nothing and writing nothing.
//
// They do all know which CLIENT they are for, which is enough: a client
// belongs to exactly one organisation. So resolve the organisation from the
// client and run the rest of the work inside it.
//
// This deliberately takes a client id that the caller has already
// authenticated. It performs no check of its own and must never be handed an
// id straight off a request body: that would let anyone name any client and
// act as their tenant. Establish who the caller is first, by signature or by
// token, then call this with the id that came out of that.
'use strict';
const db = require('./db');
const requestContext = require('./requestContext');

async function runForClient(clientId, fn) {
  if (!clientId) throw new Error('runForClient needs a client id');
  // identityQuery, because this IS the identity lookup: there is no tenant yet
  // to scope it by. Migration 276 explains why that escape is SELECT-only.
  const { rows } = await db.identityQuery(
    'SELECT organisation_id FROM clients WHERE id = $1', [clientId]);
  if (!rows.length) throw new Error(`No such client: ${clientId}`);
  if (!rows[0].organisation_id) throw new Error(`Client ${clientId} has no organisation`);
  return requestContext.runWith({ organisationId: rows[0].organisation_id }, fn);
}

// When the caller has already resolved the organisation itself, usually
// because the query that identified the caller returned it anyway.
function runForOrganisation(organisationId, fn) {
  if (!organisationId) throw new Error('runForOrganisation needs an organisation id');
  return requestContext.runWith({ organisationId }, fn);
}

// Every active tenant, oldest first. One definition, used by the cron shadow in
// services/tenantCron.js and by the work-queue claim below, because two copies
// of "which tenants count" is the kind of thing that drifts apart quietly.
async function activeOrganisations(poolish) {
  // features comes back with the row so a per-tenant cron can skip a switched
  // off feature without a second query per tenant per job.
  const { rows } = await (poolish || db).query(
    'SELECT id, slug, features FROM organisations WHERE is_active = TRUE ORDER BY created_at');
  return rows;
}

// Tries fn in each tenant and stops at the first that returns something.
//
// For queues that are platform-wide by nature. The render worker asks for the
// next queued job without knowing whose it is, so there is no tenant to hand
// it up front, and `FOR UPDATE SKIP LOCKED` over no tenant at all claims
// nothing: the worker would poll forever against a full queue and report
// itself idle. Per tenant, the skip-locked behaviour is unchanged.
//
// Tenants are tried in creation order, so an older tenant is served first when
// both have work. That is a deliberate bias and worth knowing about: a busy
// first tenant can starve a later one. It holds only while one worker polls
// one job at a time, which is the current shape.
async function inFirstTenantYielding(fn) {
  for (const org of await activeOrganisations()) {
    const got = await requestContext.runWith({ organisationId: org.id }, () => fn(org));
    if (got) return got;
  }
  return null;
}

// Resolve a tenant from an unguessable token in a URL.
//
// On the public share and opt-out routes the token IS the credential, so the
// query that finds the row it names is the identity lookup, exactly as a
// username is on the login path. The caller supplies the SQL because only it
// knows which table holds its tokens; the query must return one client_id
// column and is run through the SELECT-only escape in migration 276.
//
// Returns false when the token resolves to nothing, so a route can answer 404
// rather than 500. A stale or mistyped share link is an ordinary outcome.
async function runForToken(sql, token, fn) {
  if (!token) return false;
  const { rows } = await db.identityQuery(sql, [token]);
  if (!rows.length || !rows[0].client_id) return false;
  await runForClient(rows[0].client_id, fn);
  return true;
}

// The same thing, for a token whose row names an organisation rather than a
// client. Proposals are the case: a proposal belongs to a lead, and neither a
// proposal nor a lead carries a client_id, so runForToken's contract cannot be
// met however the query is written. It was written anyway, selecting a
// client_id that proposals has never had, so every public proposal link raised
// "column client_id does not exist" and answered 404. Found 2 Jan 2027 while
// fixing the coverage routes.
//
// The query must return one organisation_id column and is run through the same
// SELECT-only escape. Same false-for-unknown contract, so a route can answer
// 404 on a stale link rather than 500.
async function runForOrganisationToken(sql, token, fn) {
  if (!token) return false;
  const { rows } = await db.identityQuery(sql, [token]);
  if (!rows.length || !rows[0].organisation_id) return false;
  await runForOrganisation(rows[0].organisation_id, fn);
  return true;
}

// Run fn as the tenant named by a platform setting.
//
// Some requests name no tenant at all and no amount of resolving finds one:
// a visitor submitting the snapshot form has no login and no token, and the
// mailflow ingest authenticates with a single platform-wide secret. For those,
// the owning tenant is a fact about this install, recorded as a setting rather
// than written into the code, because October is a tenant of Corbel in the same
// way a licensee is.
//
// Keyed rather than hardcoded to one setting, because these are different
// questions that happen to share an answer today. Whose lead is an anonymous
// snapshot submission, and whose outreach does the mailflow ingest feed, can
// diverge the moment a licensee gets either of their own, and a single shared
// constant would hide that.
//
// Both platform_settings and organisations have RLS off, so this reads with no
// tenant established and needs no identity escape.
//
// Throws rather than falling back to any organisation it can find. A wrong
// tenant here silently files someone's enquiry in another agency's pipeline,
// which is worse than the request returning an error, and these settings are
// written by migration, so absence means something is genuinely wrong.
const SETTING_ORGS = new Map();

async function organisationFromSetting(key) {
  if (SETTING_ORGS.has(key)) return SETTING_ORGS.get(key);
  const { rows } = await db.query(
    `SELECT o.id FROM platform_settings s
       JOIN organisations o ON o.id = s.value::uuid
      WHERE s.key = $1 AND o.is_active = TRUE`, [key]);
  if (!rows.length) {
    throw new Error(
      `No ${key} set, or it names no active organisation. Migration 277 sets it; ` +
      'requests that name no tenant of their own cannot be filed without it.');
  }
  SETTING_ORGS.set(key, rows[0].id);
  return rows[0].id;
}

function runForSettingOrganisation(key, fn) {
  return organisationFromSetting(key)
    .then((organisationId) => requestContext.runWith({ organisationId }, fn));
}

// The two callers, named so a route reads as what it is rather than as a key.
const runForPublicFunnel = (fn) =>
  runForSettingOrganisation('PUBLIC_FUNNEL_ORGANISATION', fn);
const runForMailflowIngest = (fn) =>
  runForSettingOrganisation('MAILFLOW_INGEST_ORGANISATION', fn);

// Tests and the settings screen need to drop the cache after changing a value.
function forgetSettingOrganisations() { SETTING_ORGS.clear(); }

// Every client holding a contact, and a loop over them.
//
// A contact identified only by an email address or a bounced message can sit in
// more than one tenant: the same journalist is on two agencies' lists. An
// unsubscribe and a hard bounce both mean "stop emailing this person", which
// genuinely spans clients, so these are a loop rather than one context.
//
// Shared by the unsubscribe route and the SES bounce handler because it is the
// same question asked twice. outreach_contact_clients reaches its tenant
// through clients, so it inherits the SELECT-only escape from migration 276.
//
// Note the IS NOT NULL: a contact whose client_id is NULL is invisible to every
// reader, escape included, because NULL IN (...) is never true. Those rows
// cannot be unsubscribed or suppressed at all, which is why backfilling them is
// a prerequisite and not tidying.
async function clientsForContact(contactId) {
  if (!contactId) return [];
  // The join table still chains to clients, so the identity escape reaches it.
  const { rows } = await db.identityQuery(
    'SELECT client_id FROM outreach_contact_clients WHERE contact_id = $1',
    [contactId]
  );
  const found = new Set(rows.map((r) => r.client_id).filter(Boolean));
  // outreach_contacts has belonged to the organisation since migration 278, so
  // the escape no longer reaches it. Ask each tenant for its own row instead of
  // widening the escape to carry contact data.
  const own = await inFirstTenantYielding(async () => {
    const { rows: mine } = await db.query(
      'SELECT client_id FROM outreach_contacts WHERE id = $1 AND client_id IS NOT NULL',
      [contactId]
    );
    return mine.length ? mine[0].client_id : null;
  });
  if (own) found.add(own);
  return [...found];
}

// Runs fn once inside each tenant holding the contact. Returns how many ran, so
// a caller can tell "suppressed everywhere" from "suppressed nowhere" — the
// difference between a job done and a person who keeps getting the email.
async function forEachClientOf(contactId, fn) {
  const clients = await clientsForContact(contactId);
  for (const clientId of clients) await runForClient(clientId, () => fn(clientId));
  return clients.length;
}

module.exports = {
  runForClient, runForOrganisation, runForToken, runForOrganisationToken,
  runForPublicFunnel, runForMailflowIngest, runForSettingOrganisation,
  organisationFromSetting, forgetSettingOrganisations,
  activeOrganisations, inFirstTenantYielding,
  clientsForContact, forEachClientOf,
};
