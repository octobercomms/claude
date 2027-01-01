'use strict';
// Platform super admin: act as one tenant at a time.
//
// The power is Daniel's, not October's. October Communications is a tenant of
// Corbel in the same way a licensee is, so this hangs off users.is_platform_admin
// and never off October's organisation record; see migration 280 for why it is
// not a users.role value.
//
// What act-as is: the session runs inside another tenant, one at a time, with
// row-level security completely untouched. The request context still holds
// exactly one organisation, so all 208 policies apply to the borrowed tenant
// exactly as they do to the admin's own. Nothing here can read two tenants at
// once, and that is the design rather than a limitation to work around later.
// Reading across tenants, if it is ever needed, is a separate and narrower
// thing: SELECT-only, shaped like the identity escape in migration 276.
//
// The audit row is written here, at the moment of intent, and the claim that
// grants the crossing can only be obtained from this endpoint. That is why the
// claim lives in the signed token rather than in a header a client could set:
// a header would make the log bypassable and so worth nothing.

const express = require('express');
const pool = require('../db');
const { authenticate } = require('../middleware/auth');
const { issueToken, tokenCookieOptions, TOKEN_TTL_SECONDS } = require('../authToken');
const { runForOrganisation } = require('../tenantScope');

const router = express.Router();

router.use(authenticate);

// Every route below is for the platform operator. A licensee hitting these
// gets a flat 404 rather than a 403: a 403 confirms the feature exists and
// that they are not entitled to it, which is a detail they have no use for.
router.use((req, res, next) => {
  if (!req.user?.is_platform_admin) return res.status(404).json({ error: 'Not found' });
  next();
});

// The tenant list. organisations carries no policy (it is one of the seven
// global tables), so this reads every row regardless of the current context,
// which is exactly what a tenant picker needs.
router.get('/organisations', async (req, res) => {
  try {
    const { rows } = await pool.identityQuery(
      `SELECT id, name, slug, is_active, created_at
         FROM organisations ORDER BY (slug = 'october') DESC, created_at`);
    res.json({
      organisations: rows,
      home_organisation_id: req.user.home_organisation_id,
      acting_as: req.user.acting_as ? req.user.organisation_id : null,
    });
  } catch (err) {
    console.error('[platform] organisations:', err.message);
    res.status(500).json({ error: 'Could not list organisations' });
  }
});

// Where the admin has been. Readable by October and invisible to the licensee
// inspected, because the row is filed under the admin's own organisation.
router.get('/act-as/log', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT l.created_at, l.target_organisation_id, o.name AS target_name, u.username
         FROM platform_act_as_log l
         LEFT JOIN organisations o ON o.id = l.target_organisation_id
         JOIN users u ON u.id = l.user_id
        ORDER BY l.created_at DESC LIMIT 200`);
    res.json({ entries: rows });
  } catch (err) {
    console.error('[platform] act-as log:', err.message);
    res.status(500).json({ error: 'Could not read the log' });
  }
});

// Enter a tenant, or return home when target is null. Both routes below call
// this rather than one re-dispatching into the other: a returning admin and an
// entering one differ by a single value, and the audit row must be written
// either way, so sharing the function is what keeps that true.
async function switchTo(req, res, target) {
  try {
    if (target) {
      const { rows } = await pool.identityQuery(
        'SELECT id, name FROM organisations WHERE id = $1 AND is_active = TRUE', [target]);
      if (!rows.length) return res.status(400).json({ error: 'No such active organisation' });
    }

    // Filed under the admin's HOME organisation, not the one being entered,
    // and written inside that organisation's context so the policy's WITH
    // CHECK passes. Writing it under the current context would file the row
    // with whichever tenant is being left, which is wrong when switching
    // straight from one licensee to another.
    await runForOrganisation(req.user.home_organisation_id, () => pool.query(
      `INSERT INTO platform_act_as_log (organisation_id, user_id, target_organisation_id)
       VALUES ($1, $2, $3)`,
      [req.user.home_organisation_id, req.user.id, target]));

    res.cookie('token', issueToken(req.user, target), tokenCookieOptions());
    res.json({ acting_as: target, expiresIn: TOKEN_TTL_SECONDS });
  } catch (err) {
    console.error('[platform] act-as:', err.message);
    res.status(500).json({ error: 'Could not switch tenant' });
  }
}

router.post('/act-as', (req, res) => switchTo(req, res, req.body?.organisationId || null));
router.post('/act-as/stop', (req, res) => switchTo(req, res, null));

module.exports = router;
