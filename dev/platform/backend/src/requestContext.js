'use strict';

// Per-request tenant context.
//
// Corbel serves more than one agency from one install, so almost every query
// and every settings read needs to know which organisation is asking. Passing
// that through by hand would mean touching ~1,879 call sites and trusting all
// of them, forever, including code written by people who never read this
// file. AsyncLocalStorage carries it implicitly instead: middleware enters the
// context once per request and anything downstream can ask who is asking.
//
// The default is deliberately "no organisation" rather than a fallback to
// October. Code that forgets to establish context gets nothing, which shows up
// as an empty screen in testing. The opposite default would show one agency
// another agency's data, and would look like it worked.

const { AsyncLocalStorage } = require('async_hooks');

const storage = new AsyncLocalStorage();

// Run fn inside a tenant context. `organisationId` null means unscoped, which
// is only legitimate for boot-time work and for a super admin acting across
// tenants — never for a normal request.
function runWith(ctx, fn) {
  return storage.run({ organisationId: null, userId: null, role: null, dbClient: null, ...ctx }, fn);
}

function current() {
  return storage.getStore() || null;
}

function organisationId() {
  const ctx = storage.getStore();
  return ctx ? ctx.organisationId : null;
}

// Throws rather than returning null. Use where proceeding without an
// organisation would be a bug rather than a read that can legitimately come
// back empty — a write, for instance.
function requireOrganisationId() {
  const id = organisationId();
  if (!id) {
    throw new Error('No organisation in context: this code path must run inside a tenant request');
  }
  return id;
}

// The connection this request has checked out, when one is held for
// row-level security. Null means queries go to the pool as before.
function dbClient() {
  const ctx = storage.getStore();
  return ctx ? ctx.dbClient : null;
}

function isSuperAdmin() {
  const ctx = storage.getStore();
  return !!ctx && ctx.role === 'super_admin';
}

module.exports = {
  runWith, current, organisationId, requireOrganisationId, dbClient, isSuperAdmin,
};
