import { cachedJson, guard } from '../../lib/http.js';

// What the page needs to know about this deployment. Public by definition:
// a Turnstile site key is meant to be in the HTML. Keeping it here rather
// than hard-coded means the page and the server can never disagree about
// whether the spam check is switched on.
export const onRequestGet = guard(async ({ env }) =>
  cachedJson(
    {
      ok: true,
      turnstile_site_key: env.TURNSTILE_SITE_KEY || null,
      signups_open: Boolean(env.BREVO_API_KEY && env.MAIL_FROM),
    },
    300
  )
);
