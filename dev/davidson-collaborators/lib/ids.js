// Sortable, URL-safe ids. Time prefix so a plain ORDER BY id is chronological,
// random suffix so ids cannot be guessed or counted.
const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

export function newId(prefix = '') {
  const t = Date.now().toString(36).padStart(9, '0');
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  let r = '';
  for (const b of bytes) r += ALPHABET[b % 36];
  return `${prefix}${t}${r}`;
}

// 32 bytes of randomness, base64url. Used for magic links, claim links and
// session cookies. Never stored: only its hash goes in the database.
export function newSecret() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function hashSecret(secret) {
  const data = new TextEncoder().encode(secret);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export function nowIso() {
  return new Date().toISOString();
}

export function isoIn(seconds) {
  return new Date(Date.now() + seconds * 1000).toISOString();
}
