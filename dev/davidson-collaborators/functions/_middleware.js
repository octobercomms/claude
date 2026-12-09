// Runs before every Function. Static assets do not come through here, so the
// headers set in public/_headers are still what covers the HTML.
export async function onRequest(context) {
  const { request, env, next } = context;

  if (request.url.includes('/api/')) {
    if (!env.DB) {
      return new Response(
        JSON.stringify({
          ok: false,
          error: {
            code: 'no_database',
            message: 'The D1 binding named DB is missing from this deployment.',
          },
        }),
        { status: 503, headers: { 'content-type': 'application/json; charset=utf-8' } }
      );
    }
    // Reject bodies nobody should be sending before they reach a handler.
    const length = Number(request.headers.get('content-length') || 0);
    if (length > 64 * 1024) {
      return new Response(JSON.stringify({ ok: false, error: { code: 'too_large', message: 'Too much data.' } }), {
        status: 413,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      });
    }
  }

  const response = await next();
  const headers = new Headers(response.headers);
  headers.set('x-content-type-options', 'nosniff');
  headers.set('referrer-policy', 'strict-origin-when-cross-origin');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
