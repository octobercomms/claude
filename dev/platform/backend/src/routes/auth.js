const express = require('express');
const { authenticate } = require('../middleware/auth');
const users = require('../services/users');

const { issueToken, tokenCookieOptions, TOKEN_TTL_SECONDS } = require('../authToken');
const { enabledList } = require('../features');
const organisationIdentity = require('../services/organisationIdentity');

const router = express.Router();

router.post('/login', async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password required' });
  }

  const user = await users.findByUsername(username);
  if (!user) return res.status(401).json({ error: 'Invalid credentials' });

  const valid = await users.verifyPassword(user, password);
  if (!valid) return res.status(401).json({ error: 'Invalid credentials' });

  res.cookie('token', issueToken(user), tokenCookieOptions());
  // The token is no longer returned in the body — it lives only in the
  // httpOnly cookie. Return the user so the client can render immediately.
  res.json({ user: { id: user.id, username: user.username, role: user.role }, expiresIn: TOKEN_TTL_SECONDS });
});

router.post('/refresh', authenticate, (req, res) => {
  // Carry the act-as claim across a refresh. Without this a platform admin
  // inspecting a licensee is silently returned to their own tenant the first
  // time the client refreshes, mid-session and with no indication why.
  res.cookie('token',
    issueToken(req.user, req.user.acting_as ? req.user.organisation_id : null),
    tokenCookieOptions());
  res.json({ expiresIn: TOKEN_TTL_SECONDS });
});

// Clear the session cookie. No auth required — logging out should work even
// with an already-expired token.
router.post('/logout', (req, res) => {
  res.clearCookie('token', { path: '/' });
  res.json({ ok: true });
});

// Public: an invited client validates their set-password token (page greeting).
router.get('/invite/:token', async (req, res) => {
  try {
    const info = await users.inviteInfo(req.params.token);
    if (!info) return res.status(404).json({ error: 'This link is invalid or has expired.' });
    res.json(info);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Public: set a password from an invite token. No auth — the token is the auth.
router.post('/set-password', async (req, res) => {
  const { token, password } = req.body || {};
  try {
    await users.setPasswordByToken(token, password);
    res.json({ ok: true });
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

router.get('/me', authenticate, async (req, res) => {
  // dataforseo_availability lets the frontend render the "becomes
  // available on 1 July 2026" banner without having to know the
  // cutover date itself.
  const { availabilityForClient } = require('../services/dfsAvailability');
  // For a read-only client login, hand the frontend their single client id so
  // "Workspace" can jump straight into that client instead of a client list.
  let client_id = null;
  if (req.user.role === 'client') {
    try {
      const ids = await users.getVisibleClientIds(req.user);
      client_id = Array.isArray(ids) && ids.length ? ids[0] : null;
    } catch { /* leave null */ }
  }
  res.json({
    id: req.user.id,
    username: req.user.username,
    role: req.user.role,
    // The tenant's switched-on features, as a plain list. The enabled set is
    // sent rather than the raw overrides so the defaults live in one place
    // (src/features.js) instead of being mirrored in the client, where they
    // would drift. A feature missing from this list is off, which is what
    // makes an unloaded session hide a section rather than flash it.
    features: enabledList(req.user.features),
    // Platform operator, for the tenant picker. Absent for everyone else.
    is_platform_admin: !!req.user.is_platform_admin,
    acting_as: req.user.acting_as ? req.user.organisation_id : null,
    // Null unless a tenant is borrowed. The band reads it to count down, and
    // the shell reloads when it passes so a lapsed session lands at home
    // instead of on a screen whose data it can no longer read.
    act_as_expires_at: req.user.act_as_expires_at || null,
    home_organisation_id: req.user.home_organisation_id || null,
    can_use_visualise: !!req.user.can_use_visualise,
    composition_editor: !!req.user.composition_editor,
    client_id,
    dataforseo_availability: availabilityForClient(),
    // Who this tenant is, for the shell. The app footer printed October's
    // company number and VAT number to every login, licensee or not.
    // Empty-stringed rather than omitted so the client renders nothing instead
    // of falling back to ours.
    organisation: await (async () => {
      try {
        const org = await organisationIdentity.identity();
        return org ? { name: org.legal_name || org.name, legal_footer: organisationIdentity._internals.footerTextFrom(org) } : null;
      } catch { return null; }
    })(),
  });
});

// Self-service password change for the authenticated user. Requires
// current password, enforces a minimum length on the new one, then
// re-hashes and stores. Any role can use this for their own account.
router.post('/change-password', authenticate, async (req, res) => {
  const { current_password, new_password } = req.body || {};
  if (!current_password || !new_password) {
    return res.status(400).json({ error: 'current_password and new_password required' });
  }
  try {
    await users.changePassword(req.user.id, current_password, new_password);
    res.json({ ok: true });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

module.exports = router;
