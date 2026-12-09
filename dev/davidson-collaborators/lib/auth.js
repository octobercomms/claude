import { newSecret, hashSecret, nowIso, isoIn } from './ids.js';

export const SESSION_COOKIE = 'dpc_session';
const SESSION_DAYS = 30;
const LOGIN_LINK_MINUTES = 30;
const CLAIM_LINK_DAYS = 60;

// ------------------------------------------------------------- one-shot links
// Only the hash reaches the database. A leaked backup is not a set of working
// logins, and a used link cannot be replayed.

export async function issueToken(db, { kind, personId = null, teamMemberId = null, emailKey = null, seconds }) {
  const secret = newSecret();
  const hash = await hashSecret(secret);
  await db
    .prepare(
      `INSERT INTO auth_tokens (token_hash, kind, person_id, team_member_id, email_key, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(hash, kind, personId, teamMemberId, emailKey, isoIn(seconds), nowIso())
    .run();
  return secret;
}

export const issueLoginToken = (db, personId, emailKey) =>
  issueToken(db, { kind: 'login', personId, emailKey, seconds: LOGIN_LINK_MINUTES * 60 });

export const issueClaimToken = (db, teamMemberId, emailKey) =>
  issueToken(db, { kind: 'claim', teamMemberId, emailKey, seconds: CLAIM_LINK_DAYS * 86400 });

// Consumes the token: valid once, then marked used in the same statement so
// two simultaneous clicks cannot both succeed.
export async function consumeToken(db, secret, kind) {
  if (typeof secret !== 'string' || secret.length < 20) return null;
  const hash = await hashSecret(secret);
  const row = await db
    .prepare(
      `UPDATE auth_tokens SET used_at = ?
        WHERE token_hash = ? AND kind = ? AND used_at IS NULL AND expires_at > ?
        RETURNING person_id, team_member_id, email_key`
    )
    .bind(nowIso(), hash, kind, nowIso())
    .first();
  return row || null;
}

// ------------------------------------------------------------------ sessions

export async function startSession(db, personId) {
  const secret = newSecret();
  const id = await hashSecret(secret);
  await db
    .prepare(`INSERT INTO sessions (id, person_id, expires_at, created_at) VALUES (?, ?, ?, ?)`)
    .bind(id, personId, isoIn(SESSION_DAYS * 86400), nowIso())
    .run();
  return secret;
}

export function sessionCookie(secret) {
  return `${SESSION_COOKIE}=${secret}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}

export function clearedCookie() {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

function readCookie(request, name) {
  const header = request.headers.get('cookie');
  if (!header) return '';
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return '';
}

// Returns the signed-in person's row, or null. Expired sessions are deleted on
// sight rather than left to accumulate.
export async function currentPerson(request, db) {
  const secret = readCookie(request, SESSION_COOKIE);
  if (!secret) return null;
  const id = await hashSecret(secret);
  const session = await db
    .prepare(`SELECT person_id, expires_at FROM sessions WHERE id = ?`)
    .bind(id)
    .first();
  if (!session) return null;
  if (session.expires_at <= nowIso()) {
    await db.prepare(`DELETE FROM sessions WHERE id = ?`).bind(id).run();
    return null;
  }
  const person = await db
    .prepare(`SELECT * FROM people WHERE id = ? AND deleted_at IS NULL`)
    .bind(session.person_id)
    .first();
  return person || null;
}

export async function endSession(request, db) {
  const secret = readCookie(request, SESSION_COOKIE);
  if (!secret) return;
  await db.prepare(`DELETE FROM sessions WHERE id = ?`).bind(await hashSecret(secret)).run();
}

// --------------------------------------------------------------------- admin
// A bearer token held as a Pages secret. There is no admin user table because
// there are two or three administrators and they work for the same two
// organisations; a shared secret they can rotate is the honest shape.
export function isAdmin(request, env) {
  const expected = env.ADMIN_TOKEN;
  if (!expected) return false;
  const header = request.headers.get('authorization') || '';
  const given = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
  if (given.length !== expected.length) return false;
  // Constant-time compare, so a wrong token cannot be found a character at a time.
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

// ---------------------------------------------------------- admin sessions
// The admin screen trades the shared token for a cookie once, so the token
// itself never sits anywhere a script on the page can read it. The cookie is
// a fresh random secret, stored only as a hash, in the same table as every
// other one-shot link.
export const ADMIN_COOKIE = 'dpc_admin';
const ADMIN_HOURS = 12;

export async function startAdminSession(db) {
  const secret = await issueToken(db, { kind: 'admin', seconds: ADMIN_HOURS * 3600 });
  return secret;
}

export function adminCookie(secret) {
  return `${ADMIN_COOKIE}=${secret}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${ADMIN_HOURS * 3600}`;
}

export function clearedAdminCookie() {
  return `${ADMIN_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export async function endAdminSession(db, request) {
  const secret = readCookie(request, ADMIN_COOKIE);
  if (!secret) return;
  await db
    .prepare(`DELETE FROM auth_tokens WHERE token_hash = ? AND kind = 'admin'`)
    .bind(await hashSecret(secret))
    .run();
}

// True for the bearer token or a live admin cookie. Every admin endpoint goes
// through this, so a cookie is exactly as good as the token and no better:
// both expire, and the cookie can be revoked by signing out.
export async function adminOk(request, env) {
  if (isAdmin(request, env)) return true;
  const secret = readCookie(request, ADMIN_COOKIE);
  if (!secret || secret.length < 20) return false;
  const row = await env.DB
    .prepare(`SELECT token_hash FROM auth_tokens WHERE token_hash = ? AND kind = 'admin' AND expires_at > ?`)
    .bind(await hashSecret(secret), nowIso())
    .first();
  return Boolean(row);
}
