const jwt = require('jsonwebtoken');
const requestContext = require('../requestContext');
const pool = require('../db');
const { actAsLive } = require('../authToken');

// Pull the JWT from the httpOnly `token` cookie (the primary path) or, as a
// fallback, a Bearer header. The cookie keeps the token out of reach of
// page scripts (XSS can't read httpOnly cookies); the Bearer fallback keeps
// any header-based caller — and sessions mid-transition during a deploy —
// working. Cookie parsed by hand to avoid pulling in cookie-parser.
function tokenFromRequest(req) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) return authHeader.slice(7);
  const raw = req.headers.cookie;
  if (raw) {
    for (const part of raw.split(';')) {
      const eq = part.indexOf('=');
      if (eq === -1) continue;
      if (part.slice(0, eq).trim() === 'token') {
        return decodeURIComponent(part.slice(eq + 1).trim());
      }
    }
  }
  return null;
}

async function authenticate(req, res, next) {
  const token = tokenFromRequest(req);
  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }

  // Always re-read id + role from the users table so a role change (e.g.
  // demoting an admin to viewer) takes effect immediately rather than
  // waiting up to 24h for the JWT to expire. We accept a legacy token that
  // carries only the username — look it up by username.
  try {
    const where = payload.id ? 'id = $1' : 'username = $1';
    const value = payload.id || payload.username;
    // identityQuery, not query: this runs before the context exists, and is
    // the lookup that establishes it. See migration 276.
    // Joined rather than a second query: the tenant's feature switches are
    // needed on every request (to leave a switched-off section out of the
    // interface) and organisations carries no policy, so this costs nothing.
    const { rows } = await pool.identityQuery(
      `SELECT u.id, u.username, u.role, u.organisation_id, u.can_use_visualise,
              u.composition_editor, u.is_platform_admin,
              COALESCE(o.features, '{}'::jsonb) AS features
         FROM users u LEFT JOIN organisations o ON o.id = u.organisation_id
        WHERE u.${where}`, [value]);
    if (!rows[0]) return res.status(401).json({ error: 'User no longer exists' });

    // Act-as. A platform admin can run a request inside another tenant, one
    // tenant at a time. Row-level security is untouched: the context still
    // holds exactly one organisation, so all 208 policies apply to the
    // borrowed tenant exactly as they do to the admin's own. This is a change
    // of which tenant, never a widening to several.
    //
    // The claim is read from the verified token, not from a header, because
    // the only way to get a token carrying it is the switch endpoint, and that
    // endpoint writes the audit row. A claim that could be set client-side
    // would make the log bypassable and therefore worthless.
    //
    // is_platform_admin is re-read here on every request, like role above, so
    // revoking it takes effect at once instead of when the token expires.
    let actingAs = null;
    let actingFeatures = null;
    // The claim also has to be inside its two hours. A lapsed one takes the
    // same path as a revoked one: back to the admin's own tenant, no error.
    if (actAsLive(payload) && rows[0].is_platform_admin) {
      const { rows: target } = await pool.identityQuery(
        'SELECT id, features FROM organisations WHERE id = $1 AND is_active = TRUE',
        [payload.act_as]);
      // The borrowed tenant's switches travel with it. An admin inspecting a
      // licensee should see the licensee's Corbel, not their own: if Accounts
      // is off there it is off for that session too.
      if (target.length) { actingAs = target[0].id; actingFeatures = target[0].features; }
    }

    // organisation_id is set to the tenant actually in force, not the admin's
    // own, so that anything reading req.user.organisation_id agrees with what
    // the database will return. The home organisation stays available for the
    // audit trail and for the return-home switch. A stale or revoked claim
    // falls back to the admin's own tenant rather than erroring: showing a
    // platform admin their own data is never wrong, and a 403 here would lock
    // a demoted user out of an app they are still entitled to use.
    req.user = {
      id: rows[0].id,
      username: rows[0].username,
      role: rows[0].role,
      organisation_id: actingAs || rows[0].organisation_id,
      home_organisation_id: rows[0].organisation_id,
      is_platform_admin: rows[0].is_platform_admin,
      acting_as: !!actingAs,
      // When the borrowed tenant lapses, so the band can count down and the
      // app can drop home on its own rather than waiting for a failed write.
      act_as_expires_at: actingAs && payload.act_as_exp
        ? new Date(Number(payload.act_as_exp) * 1000).toISOString()
        : null,
      features: actingFeatures || rows[0].features || {},
      can_use_visualise: rows[0].can_use_visualise,
      composition_editor: rows[0].composition_editor,
    };
  } catch {
    return res.status(500).json({ error: 'Auth lookup failed' });
  }

  // Read-only client logins: a 'client' role can never mutate data or spend AI
  // credits. Every generator/producer in the app is a POST, so blocking all
  // non-GET requests for this role is a single, auditable guarantee. Auth
  // self-service (login/logout/change-password/me) is exempt — none of it
  // spends anything. GET/HEAD/OPTIONS pass through (OPTIONS is CORS preflight).
  // Scoped carve-out: the Visualise module (docs/corbel/visualise-studio.md §6) is
  // the one place a 'client' may write — creating projects, generating,
  // correcting, locking, exporting — but ONLY when granted can_use_visualise,
  // and ONLY on /api/visualise/*. Everything else stays read-only for clients.
  const visualiseWrite = (req.originalUrl || '').startsWith('/api/visualise/') && req.user.can_use_visualise;
  if (req.user.role === 'client'
      && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)
      && !(req.originalUrl || '').startsWith('/api/auth/')
      && !visualiseWrite) {
    return res.status(403).json({ error: 'Your account has read-only access.' });
  }

  // Everything downstream runs inside the tenant context, which is what makes
  // the database scope a query without any of the ~1,879 call sites knowing.
  // It wraps next() rather than being its own middleware because
  // AsyncLocalStorage only covers what runs inside the callback: mounted
  // separately it would have to own the whole chain anyway, and a future
  // reorder could quietly put a route outside it.
  //
  // A user with no organisation_id gets a context with none, not a fallback.
  // Their queries then match no policy and read nothing, which is visible in
  // testing; the other default would show them another agency's data and look
  // like it worked.
  requestContext.runWith(
    { organisationId: req.user.organisation_id || null, userId: req.user.id, role: req.user.role },
    () => next(),
  );
}

// Guard for endpoints that spend money on a GET (e.g. live DataForSEO
// lookups) — the read-only client gate only blocks non-GET, so these paid
// reads need an explicit block for the 'client' role. Use on any route that
// hits a paid external API from a GET handler.
function agencyOnly(req, res, next) {
  if (req.user?.role === 'client') {
    return res.status(403).json({ error: 'This isn’t available on a read-only account.' });
  }
  next();
}

module.exports = { authenticate, tokenFromRequest, agencyOnly };
