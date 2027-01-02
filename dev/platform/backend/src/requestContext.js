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
// is only legitimate for boot-time work and for the five platform-scoped cron
// jobs — never for a normal request. A platform admin acting as another tenant
// does NOT come through here unscoped: act-as swaps which organisation the
// context holds, so it is always exactly one.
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

// There was an isSuperAdmin() here, checking ctx.role === 'super_admin'. It
// was called by nothing and could never return true: users.role is a Postgres
// enum of admin, viewer and client, so that value cannot be stored. It also
// had the design wrong. Platform admin is not a role within a tenant; roles
// belong to the tenant and a licensee's own admin manages them, so a platform
// power reachable by editing a role would be escalation by design. It is
// users.is_platform_admin instead, and middleware/auth.js uses it to choose
// WHICH organisation the context holds, never to hold more than one.
// Removed 1 Jan 2027, with migration 280.

module.exports = {
  runWith, current, organisationId, requireOrganisationId, dbClient,
};
