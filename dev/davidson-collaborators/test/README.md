# Tests

All six suites run against `wrangler pages dev --local` and a real local D1,
so a pass means the SQL, the bindings, the handlers and the page agree with
each other. Nothing is mocked.

```bash
npm install
npm run migrate:local     # once, to create the local database
npm run dev               # leave running in one terminal
npm run test:all          # in another
```

| Suite | Covers |
|---|---|
| `api.test.mjs` | Schema, board reads, signup, magic links, sessions, editing, admin, erasure |
| `ui-public.cjs` | The board, demo mode, the signup form, the sign-in form |
| `ui-mycard.cjs` | The signed-in editor: prefill, saving, link validation, hiding, sign out |
| `ui-teams.cjs` | Registering a team, the lead's controls, the confirm-or-remove link, what a visitor sees, demo mode |
| `ui-admin.cjs` | Signing in to the admin screen, the moderation queue, exports, signing out, and that sample mode refuses it |
| `ui-turnstile.cjs` | That the spam-check widget mounts and its token is sent. Skips itself unless a site key is set |

`api.test.mjs` also covers teams end to end: registration, the two-team cap,
bulk-added members, confirm-or-remove links and member removal.

The spam check needs its own server, because it changes how every form
behaves:

```bash
npm run dev:turnstile     # Cloudflare's always-passes test keys
npm run test:turnstile    # in another terminal
```

That suite checks the page only. `verifyTurnstile` calls
`challenges.cloudflare.com`, which workerd cannot resolve inside the cloud
sandbox, so the check fails closed and every submission is refused there
however good the token is. The page's half is what this proves; the server's
half runs on Cloudflare.

Two things the suites do deliberately:

- **They mint sessions and magic-link tokens directly in the database.** Only
  the hash of a link is stored and the plaintext goes out by email, so there is
  no other way to exercise the authenticated paths from a test.
- **They leave their rows behind.** The local database accumulates test people.
  Run `npm run migrate:local` against a deleted `.wrangler/` directory to start
  clean; a shared name across runs will otherwise make a board assertion lie.

`.dev.vars` holds local-only values, including a dummy Brevo key so the signup
path runs to completion with the send failing at the transport. That is the
real behaviour when email is misconfigured, and it is worth seeing.
