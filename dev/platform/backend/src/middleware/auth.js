const jwt = require('jsonwebtoken');
const requestContext = require('../requestContext');
const pool = require('../db');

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
    const { rows } = await pool.identityQuery(`SELECT id, username, role, organisation_id, can_use_visualise, composition_editor FROM users WHERE ${where}`, [value]);
    if (!rows[0]) return res.status(401).json({ error: 'User no longer exists' });
    req.user = { id: rows[0].id, username: rows[0].username, role: rows[0].role, organisation_id: rows[0].organisation_id, can_use_visualise: rows[0].can_use_visualise, composition_editor: rows[0].composition_editor };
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
