// Every response this API gives. JSON only, no CORS headers: the board is
// served from the same origin and nothing else should be calling it.
const BASE_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
};

export function json(data, init = {}) {
  const headers = { ...BASE_HEADERS, ...(init.headers || {}) };
  return new Response(JSON.stringify(data), { ...init, headers });
}

// Cached reads. Pages sits behind the Cloudflare cache, so a short s-maxage on
// the board listing is what keeps a 600-card board off D1's row budget.
export function cachedJson(data, seconds, init = {}) {
  return json(data, {
    ...init,
    headers: {
      'cache-control': `public, max-age=0, s-maxage=${seconds}`,
      ...(init.headers || {}),
    },
  });
}

export function fail(status, code, message, extra = {}) {
  return json({ ok: false, error: { code, message, ...extra } }, { status });
}

export const badRequest = (message, extra) => fail(400, 'bad_request', message, extra);
export const unauthorised = (message = 'Sign in first.') => fail(401, 'unauthorised', message);
export const forbidden = (message = 'Not allowed.') => fail(403, 'forbidden', message);
export const notFound = (message = 'Not found.') => fail(404, 'not_found', message);
export const tooMany = (message = 'Too many attempts. Try again later.') =>
  fail(429, 'rate_limited', message);
export const notConfigured = (what) =>
  fail(503, 'not_configured', `${what} is not configured on this deployment.`);

export async function readJson(request, limitBytes = 32 * 1024) {
  const type = request.headers.get('content-type') || '';
  if (!type.includes('application/json')) return null;
  const text = await request.text();
  if (text.length > limitBytes) return null;
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

// Wraps a handler so an unexpected throw never leaks a stack trace to the
// caller, and still shows up in Workers logs.
export function guard(handler) {
  return async (context) => {
    try {
      return await handler(context);
    } catch (err) {
      console.error('unhandled', err && err.stack ? err.stack : String(err));
      // A database with no schema in it is a deployment that is not finished,
      // not a fault. The board says "opens shortly" for this rather than
      // showing a visitor an error nobody can act on.
      if (/no such table/i.test(String(err))) {
        return fail(503, 'no_schema', 'The board is not open yet.');
      }
      return fail(500, 'server_error', 'Something went wrong. Try again.');
    }
  };
}
