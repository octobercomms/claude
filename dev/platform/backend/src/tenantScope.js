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
  const { rows } = await (poolish || db).query(
    'SELECT id, slug FROM organisations WHERE is_active = TRUE ORDER BY created_at');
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

module.exports = {
  runForClient, runForOrganisation, runForToken, activeOrganisations, inFirstTenantYielding,
};
