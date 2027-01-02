'use strict';
// Session token and cookie shape, in one place.
//
// Extracted from routes/auth.js on 1 Jan 2027 so the platform act-as endpoint
// can re-issue a token without importing a router, which would have been a
// circular import and would have put two copies of the claim shape in the
// codebase.

const jwt = require('jsonwebtoken');

const TOKEN_TTL_SECONDS = 86400; // 24h, matches the JWT expiry

// An act-as claim lapses well before the session does. A browser left open
// overnight would otherwise wake up still inside a licensee's data, and the
// next thing typed into it would be filed against their tenant. Two hours is
// long enough to look into a support question and short enough that being
// inside someone else's tenant is always a deliberate, recent act.
const ACT_AS_TTL_SECONDS = 7200; // 2h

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
  if (actAs) {
    claims.act_as = actAs;
    // Its own deadline, inside a token that outlives it. The cookie still
    // lasts 24h so the session itself survives; only the borrowed tenant
    // lapses. Seconds since the epoch, like `exp`, so the check is a compare.
    claims.act_as_exp = Math.floor(Date.now() / 1000) + ACT_AS_TTL_SECONDS;
  }
  return jwt.sign(claims, process.env.JWT_SECRET, { expiresIn: '24h' });
}

// Whether a verified payload's act-as claim is still within its two hours.
// A claim with no deadline is one minted before this existed: treated as
// lapsed, so old tokens drop home rather than being trusted indefinitely.
//
// The explicit act_as_exp guard states that intent; it is not the only thing
// enforcing it. Without it, Number(undefined) * 1000 is NaN and NaN > now is
// false, so a legacy claim would read as lapsed anyway. Keep the line: relying
// on NaN comparison semantics for an authorisation decision is not a property
// anyone should have to rediscover.
function actAsLive(payload, now = Date.now()) {
  if (!payload || !payload.act_as) return false;
  if (!payload.act_as_exp) return false;
  return Number(payload.act_as_exp) * 1000 > now;
}

module.exports = {
  issueToken, tokenCookieOptions, TOKEN_TTL_SECONDS, ACT_AS_TTL_SECONDS, actAsLive,
};
