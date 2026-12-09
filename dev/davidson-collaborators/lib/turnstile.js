// Cloudflare Turnstile. Unset secret means verification is skipped, which is
// the right behaviour for a preview deployment and the wrong one for
// production; /api/admin/status reports it so it cannot be forgotten.
const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export function turnstileConfigured(env) {
  return Boolean(env.TURNSTILE_SECRET_KEY);
}

export async function verifyTurnstile(env, token, ip) {
  if (!turnstileConfigured(env)) return { ok: true, skipped: true };
  if (typeof token !== 'string' || !token) return { ok: false };

  const form = new FormData();
  form.append('secret', env.TURNSTILE_SECRET_KEY);
  form.append('response', token);
  if (ip) form.append('remoteip', ip);

  try {
    const res = await fetch(VERIFY_URL, { method: 'POST', body: form });
    const data = await res.json();
    return { ok: Boolean(data.success) };
  } catch (err) {
    console.error('turnstile unreachable', String(err));
    // Fail closed: a human can retry, a script should not get a free pass.
    return { ok: false };
  }
}
