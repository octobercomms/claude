'use strict';
// Which features a tenant has.
//
// Two jobs, one mechanism. Corbel needs to switch a section off for October
// (Accounts, 1 Jan 2027: never worked properly and its alerts were a
// nuisance), and it needs to keep October-only sections away from licensees.
// Those are the same question asked twice, so they get one answer rather than
// a flag for the first and a different scheme for the second later.
//
// The registry here holds the default; organisations.features holds the
// per-tenant override. A feature absent from both is OFF, not on: an unknown
// key is far more likely to be a typo than a deliberate grant, and the cost of
// the two mistakes is not symmetric.
//
// This is NOT the same axis as platform super admin. That is a power of the
// operator and lives on the user record (migration 280). This is a property of
// the tenant and lives on the organisation. Keeping them apart is what stops
// "Daniel can see everything" turning into "every October employee can".

const FEATURES = {
  accounts: {
    label: 'Accounts',
    default: false,
    note: 'Xero reconciliation, invoice matching, tax deadlines. Switched off for '
        + 'everyone on 1 Jan 2027 at Daniel\'s request: it never worked reliably and '
        + 'the weekday deadline alert was firing constantly. Turn back on per tenant '
        + 'when it is worth revisiting. The Xero WRITE path is separately and '
        + 'permanently dead; see the deleted pre-coding job in scheduler.js.',
  },
};

// The per-tenant value wins when it is set; otherwise the registry default.
// Anything not in the registry is off.
function isEnabled(key, features) {
  const spec = FEATURES[key];
  if (!spec) return false;
  const override = features ? features[key] : undefined;
  if (override === undefined || override === null) return spec.default;
  return !!override;
}

// The set a tenant actually has, for handing to the client so the interface
// can leave a switched-off section out rather than render it and fail.
function enabledList(features) {
  return Object.keys(FEATURES).filter((k) => isEnabled(k, features));
}

// Express guard. 404 rather than 403: a licensee has no use for the
// information that a section exists and is not theirs, and Daniel asked for no
// evidence of Accounts on the front end, which includes the API saying it is
// there but forbidden.
function requireFeature(key) {
  return (req, res, next) => {
    if (isEnabled(key, req.user?.features)) return next();
    res.status(404).json({ error: 'Not found' });
  };
}

// For routes that authenticate themselves and so have no req.user to read a
// tenant from: the Xero browser extension endpoints under /api/accounts/brain
// carry their own token. Gated on whether ANY active tenant has the feature,
// which is the most that can be known before that route's own auth runs. With
// Accounts off everywhere this closes it completely; if a tenant turns Accounts
// back on, the route opens again and its own token auth takes over from there.
//
// tenantScope is required inside the function, not at the top, because
// services/tenantCron requires this file and tenantScope requires the database.
// Keeping the cycle impossible is cheaper than reasoning about load order.
function requireFeatureAnywhere(key) {
  return async (req, res, next) => {
    try {
      const { activeOrganisations } = require('./tenantScope');
      const orgs = await activeOrganisations();
      if (orgs.some((o) => isEnabled(key, o.features))) return next();
    } catch (err) {
      console.error(`[features] could not check "${key}":`, err.message);
    }
    res.status(404).json({ error: 'Not found' });
  };
}

module.exports = { FEATURES, isEnabled, enabledList, requireFeature, requireFeatureAnywhere };
