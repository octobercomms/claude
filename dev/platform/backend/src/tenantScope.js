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

module.exports = { runForClient, runForOrganisation };
