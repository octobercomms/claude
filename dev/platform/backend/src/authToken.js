'use strict';
// Session token and cookie shape, in one place.
//
// Extracted from routes/auth.js on 1 Jan 2027 so the platform act-as endpoint
// can re-issue a token without importing a router, which would have been a
// circular import and would have put two copies of the claim shape in the
// codebase.

const jwt = require('jsonwebtoken');

const TOKEN_TTL_SECONDS = 86400; // 24h, matches the JWT expiry

// httpOnly so page scripts can't read the session token (defence-in-depth
// against XSS); SameSite=Lax so it isn't sent on cross-site POST/fetch (CSRF
// protection) while same-origin SPA calls still carry it; Secure in production
// (HTTPS only). Path=/ so it covers the whole API.
function tokenCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: TOKEN_TTL_SECONDS * 1000,
  };
}

// actAs is the organisation a platform admin is currently operating inside.
// It is a claim rather than a header so that the only way to obtain one is the
// switch endpoint, which writes the audit row; see migration 280. The claim
// grants nothing by itself: middleware/auth.js re-reads is_platform_admin on
// every request and ignores the claim without it.
function issueToken(user, actAs = null) {
  const claims = { id: user.id, username: user.username, role: user.role };
  if (actAs) claims.act_as = actAs;
  return jwt.sign(claims, process.env.JWT_SECRET, { expiresIn: '24h' });
}

module.exports = { issueToken, tokenCookieOptions, TOKEN_TTL_SECONDS };
