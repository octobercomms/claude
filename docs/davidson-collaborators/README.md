# Davidson Prize Collaborators Board

A public directory where multidisciplinary teams for The Davidson Prize find the
people they are missing, and where individuals list what they offer. It doubles
as the prize's register-your-interest step and the route to the brief.

Code: `dev/davidson-collaborators/`

## Status

Live at <https://davidson-collaborators.pages.dev>, on Cloudflare Pages in the
Prize account.

Collaborator cards are **real records** backed by D1: signup, magic-link
sign-in, card editing, hiding, erasure, moderation and CSV export all work.
Teams are real too: registration, the lead's own controls on their card, the
confirm-or-remove link a listed member receives, and asking a team to let you
join.

Adding `?demo=1` to the URL swaps the whole board for the invented sample set,
which is how the design gets shown without touching anyone's record. The
preview bar carries a switch between the two and says which mode the page is
in. Nothing typed in demo mode is sent anywhere, and a browser test watches
for any write escaping it.

`ADMIN_TOKEN` is set, so the admin screen signs in.

The database was replaced on 10 December 2026. The first one carried no
jurisdiction, which is set at creation and cannot be added later, so it was
recreated as `davidson-collaborators-eu` under the `eu` jurisdiction while it
still held the schema and no real records. The binding in `wrangler.toml`
points at it. The schema has to be applied to it through `POST
/api/admin/migrate` before the board reads anything.

**Not yet switched on**, and the board cannot take real signups until they
are: the mail key and `MAIL_FROM`, so no sign-in link or introduction can be
sent, and Turnstile, so there is no spam check. `GET /api/admin/status` and the
public `GET /api/config` both report which of those are missing.

A secret added in the Cloudflare dashboard reaches only deployments made after
it was added, so adding one needs a redeploy before it takes effect:
`gh api -X POST repos/octobercomms/claude/actions/workflows/446996634/dispatches -f ref=main`.

## The problem it solves

Every Davidson Prize team must include an architect registered with ARB (UK) or
RIAI (Ireland), plus other disciplines. The Foundation already reaches
architects. It does not reach the filmmakers, art directors, copywriters,
climate engineers and lived-experience contributors those teams need, and the
2027 deliverables (a billboard poster, a 9:16 social advert, three short films)
lean heavily on exactly those skills.

The board is therefore a casting directory that architects shop in, not a
mutual-matching app. Recruitment effort goes entirely to non-architects.

## 2027 cycle

- Theme: The Responsive Home, Living Well In A Changing Climate (working title)
- Registration closes 18:00 GMT, late January 2027 (exact date to confirm)
- Stage 1 closes late February 2027
- Three finalists receive £5,000 each plus a Hayes Davidson workshop
- Winner receives £10,000, announced June 2027

Team registration closes in January, but members can still be added at Stage 1
submission, so collaborator recruitment keeps running into February.

## Decisions taken

| Decision | Resolution |
|---|---|
| Framing | Casting board, not dating. No swiping, likes, ranking or mutual-match gate. |
| Name | Collaborators Board, at `teams.thedavidsonprize.com` |
| Signup | Four fields: name, email, discipline, region. Card is created and published immediately. |
| Publication | On by default, with a "hold it private" toggle. The brief downloads either way. |
| Photos | Work samples lead. Portraits optional, off by default, never required. |
| Accounts | Magic link, no passwords. One screen: edit, hide, delete. |
| Messaging | None in v1. Relayed invites and "request an introduction" only; emails hidden both sides. |
| Team cards | Always visible, never archived, year stamped. Permanent record of who went in together. |
| Person cards | Grey out and stamp "On a team for 2027" when joined. Stay visible, sort last. |
| Bulk add | Leads list the full team including people who never log in. Each named person with an email gets one confirm-or-remove link. Unconfirmed shows as pending. |
| Annual cycle | Cards reset to unconfirmed each cycle. One email to reconfirm. No confirmation means dormant, not deleted. |
| Retention | Records kept across years. Deleted after three consecutive dormant cycles, or on request. |
| Age | 18+ only, to stay clear of the ICO Children's Code. |

## Discipline groups

Seven groups, each mapped to a brand colour, derived from what the 2027 brief
actually requires:

| Group | Colour |
|---|---|
| Architecture (ARB/RIAI) | Black `#000000` |
| Film & motion | Purple `#685BC7` |
| Communication craft | Amber `#F2A900` |
| Climate & engineering | Green `#00BF6F` |
| Landscape & urban | Mint `#78E6D0` |
| Health, people & lived experience | Orange `#FE5000` |
| Product, housing & delivery | White `#FFFFFF`, outlined in black |

Seven groups on five accents plus black and white. No colour is invented. The
seventh group is drawn as a white swatch with a black outline and fine black
stripes, which keeps it distinct from architecture's solid black.

## Brand system

Read from the live site's stylesheet (`thedavidsonprize.com/assets/styles/build/style.css`).

- **Type**: FK Grotesk Regular 400, self-hosted in `prototype/fonts/` (originals in `brand-source/fonts/`), and
  nothing else. The main site runs on a single weight, so the bold face is not
  loaded at all and no italic is synthesised. Hierarchy comes from size and
  case: headings, card names and the header lockup are uppercase, and inline
  emphasis that would have been bold is set in caps at the same weight. The
  Regular woff2 was generated from the supplied OTF because only the woff was
  provided. The unused cuts (Bold, and the OTF originals) sit in
  `dev/davidson-collaborators/brand-source/fonts/`, out of the deploy root.
- **Fluid scale**: large 12.5vw mobile / 4.5vw desktop; medium 5vw / 2vw;
  small 4.375vw / 1.4166vw.
- **Colour**, from the brand sheet: purple `#685BC7` primary, mint `#78E6D0`
  the background the Prize is known by, green `#00BF6F` / amber `#F2A900` /
  orange `#FE5000` accents, black `#000000` for all type and the primary
  logotype, white `#FFFFFF` for the reversed logotype on black.
- **Buttons**: 1px solid black, uppercase, padding `.3em .55em`, and a white
  fill on hover, matching the site's READ MORE. Solid black buttons go white
  on hover too, so every button lands in the same place.
- **Zero border radius** anywhere.
- **Spacing**: 1/16 viewport grid. 6.25vw base unit, 2.5vw gutter.
- **Section dividers**: `skewY` slants, around -9 to -18 degrees.
- **Captions**: prefixed with a bullet.

Page colours: board and teams mint, signup purple, team registration green,
detail pages white, my card amber, the deadline bar orange, footer black with
the logotype reversed.

**Logos.** All four supplied SVGs are in `prototype/logos/`. They are inlined in
the page with `fill="currentColor"` and their hard-coded fills stripped, so each
one reverses by inheriting its parent's colour rather than needing a second
white file.

| Asset | Used for |
|---|---|
| `logotype-the-davidson-prize.svg` | Header lockup, and reversed white in the footer |
| `logomark-the-davidson-prize.svg` | Favicon, as an inline data URI |
| `logomark-alan-davidson-foundation.svg` | Reversed white beside the charity line |
| `logotype-alan-davidson-foundation.svg` | Held in `logos/`, not yet placed |

The header pairs the stacked logotype with a rule and "Collaborators Board". The
angled logomark was tried there first and its knocked-out type is illegible at
header size, so it moved to the favicon. The footer sits behind a black `skewY`
slant, which is the same device the main site uses between sections and which
echoes the angled logomark. The slant is cut with `clip-path` on the footer
itself rather than a skewed pseudo-element: a skewed box pivoted at its left
edge lifts its right corner by `width x tan(angle)`, which outruns any fixed
height and opens a wedge of page colour at wide viewports. A clip of the panel
cannot gap at any width.

## Deploying

`dev/davidson-collaborators/prototype/` is the Pages output directory. Its
contents are served at the root of the site, so `index.html` is the board,
`fonts/` and `logos/` sit beside it, and `_headers` and `robots.txt` keep the
preview out of search results.

| File | Does |
|---|---|
| `index.html` | The whole front end. No build step. |
| `_headers` | `noindex` on everything, plus a year of cache on the fonts. |
| `robots.txt` | `Disallow: /` while it is a preview. |

**Before launch**, three things come out: the `.preview-bar` element and its CSS
rule, the `X-Robots-Tag` line in `_headers`, and `robots.txt`. All three are
marked in place.

**Account ownership.** The board accumulates personal data over years, and the
Foundation is the controller. An account owned by the Foundation with Caro and
October added as members survives a change of PR agency; an account owned by
the agency does not. Whichever is chosen, record it here, because it determines
who can recover the database if the relationship with the agency ends.

**It is live.** Pages project `davidson-collaborators` on the Prize account,
published by GitHub Actions on every merge to `main`, serving at
<https://davidson-collaborators.pages.dev>. Verified on 9 December 2026: 28
cards, FK Grotesk loading, nothing above weight 400, `_headers` honoured,
`robots.txt` serving, no console errors and no failed requests.

The CNAME for `teams.thedavidsonprize.com` goes on last. Add the hostname in
the project's Custom domains tab **first**, then create the CNAME at the
registrar.

### Cloudflare account

A dedicated account was created for the Prize on 9 December 2026, separate from
October's own. Account ID `3b96edcc791f88d14aec39b92f9c842a`. It is registered
to a Caro Communications address, not to the Foundation. That is a live
question rather than a settled one: the Foundation is the controller and the
board accumulates people over years, so an account the Foundation owns, with
Caro and October as members, is what survives a change of agency.

An API token for that account is held as a network secret on October's cloud
environment, so Claude Code sessions reach `api.cloudflare.com` without the
token being pasted anywhere.

**What a session can and cannot do with it:**

| Works from a session | Blocked |
|---|---|
| Create and delete Pages projects | Uploading files to Pages |
| Create and query D1 databases | |
| Account-level reads | |

Deploying files is blocked for a reason that will not change: Pages direct
upload asks `/pages/projects/{p}/upload-token` for a short-lived JWT and sends
it on `/pages/assets/*`. The environment's credential proxy rewrites the
`Authorization` header on every request to that host, so the JWT is replaced by
the account token and the upload is rejected with `8000013 Authorization
failed`. This was confirmed directly: a valid JWT was obtained and then refused
on the next call. `wrangler pages deploy` fails the same way for the same
reason. Do not spend time on token permissions, it is not a permissions
problem.

So the files are pushed by a GitHub Action instead, which is covered below.
Cloudflare's own Git integration was the first choice and is not available
here either, for a separate reason, also below.

### It has to be Pages, not Workers

The dashboard's Workers flow will happily host these static files, and on
9 December 2026 it did: a Worker named `claude`, after the repo, serving
correctly at `claude.davidson-collaborators.workers.dev`. It has to be a Pages
project instead, for one reason.

`thedavidsonprize.com` runs on Craft CMS and its DNS stays where it is. The
plan has always been a single CNAME for `teams.thedavidsonprize.com`, nothing
else touched.

- **Pages** takes a custom subdomain whose DNS lives with another provider. Add
  the hostname in the project's Custom domains tab **first**, then create the
  CNAME to `<project>.pages.dev` at the registrar. Doing it in the other order
  gives a 522.
- **Workers** custom domains require an active Cloudflare zone for the domain.
  A Worker cannot be reached by a CNAME from external DNS. Taking that route
  means moving the whole `thedavidsonprize.com` zone to Cloudflare, which means
  touching the live Craft site's DNS.

An apex domain would need the zone on Cloudflare either way, but the board is a
subdomain, so Pages avoids the question entirely.

### Portraits are a placeholder, not a feature

Nine of the sample cards carry a flat SVG figure in place of a photograph, so
the photo treatment can be shown to the client before any decision about
hosting. It is a property of the sample set: no real card has one, and a
browser test holds that line.

If portraits are wanted for real, R2 is the route and its free allowance
covers it several times over (10 GB of storage, a million writes and ten
million reads a month, no egress charge; a few hundred portraits at 200 KB is
about 60 MB). The obstacle is the card on file, not the bill. What comes with
it is not storage cost: upload handling, resizing, moderation of what people
upload, and a photograph of an identifiable person in the record, which the
privacy notice and the DPIA both have to cover.

### R2 needs a card, so the plan should avoid it

R2's free tier covers far more than this board would ever use, but activating
it at all demands a card number, expiry, security code and billing address
before it will switch on. Checked in the dashboard on 9 December 2026: the
subscription reads £0.00 due today and still blocks on payment details.

Work samples were the only thing R2 was for. **Decided on 9 December 2026: up
to three links instead**, a portfolio site, a Vimeo page, an Instagram account.
That removes the card, the storage cost, the image resizing, the moderation of
uploaded images, and the takedown obligation that comes with hosting other
people's work. It also matches how these disciplines actually present
themselves. Links must be `https`, carry no credentials, and are validated
server-side; anything else is dropped and the owner is told which. Reconsider
R2 only if links prove not to be enough.

### Deploys run from a GitHub Action, not Cloudflare's Git integration

Cloudflare lets a repository be connected to only one account's Pages
projects, and `octobercomms/claude` is already connected to October's account
for `october-platform`. The Prize account is refused with `8000093`. Freeing
the repository would mean disconnecting a live deployment, so it is not an
option.

So the board is a **Direct Upload** Pages project, `davidson-collaborators`,
published by `.github/workflows/davidson-collaborators-deploy.yml`. GitHub's
runners are not behind the credential proxy described above, so the upload
works there. The workflow is modelled on `october-platform-deploy.yml`,
including its marker-tag gate, which exists because Auto-merge Claude PRs
merges with `GITHUB_TOKEN` and GitHub will not fire `push` workflows for those.

It needs two repository secrets, deliberately **not** the `CLOUDFLARE_*` ones,
which point at October's account:

| Secret | Value |
|---|---|
| `DAVIDSON_CLOUDFLARE_API_TOKEN` | Pages:Edit on the Prize account |
| `DAVIDSON_CLOUDFLARE_ACCOUNT_ID` | `3b96edcc791f88d14aec39b92f9c842a` |

Until both are set the workflow logs a warning, skips the publish, and leaves
the marker tag alone so the commit is retried once they exist.

**Two traps cost four failed runs on 9 December 2026, both about what gets
pasted into `DAVIDSON_CLOUDFLARE_API_TOKEN`:**

| Length | What it actually is |
|---|---|
| 32 hex | The token **ID** from the tokens list, not the token |
| 37 hex | A global API key |
| 64 hex | An R2 **secret access key** |
| 40 or 53 | An API token |

The token value appears once, on the screen immediately after you create or
roll it. Rolling a token in Cloudflare does nothing to the GitHub secret; that
has to be edited separately.

Do **not** gate on length. Cloudflare issues tokens longer than the documented
40 characters; the one in use is 53. The workflow calls
`/user/tokens/verify` and takes the API's verdict, using the length only to
explain a rejection. An earlier version hard-failed anything that was not 40
and rejected a perfectly good token.

**D1 is not offered as a token permission** on this account. The search box in
the permission picker returns nothing for `d1`. Workers Scripts Write is what
the token carries instead.

### The Worker, for now

A Worker named `claude` serves the same files at
`claude.davidson-collaborators.workers.dev`, git-connected through Workers
Builds and deploying on merge. Workers Builds has no equivalent of the Pages
one-account restriction, which is why that route worked when Pages git-connect
would not.

Pages is now publishing, so the Worker is redundant and should be deleted. It
cannot take the CNAME. A second Worker, `davidson-collaborators-preview`, is
left over from a failed `wrangler pages project create` and should go too.

## Stack

Everything Cloudflare runs on the free tier. Email is the one line with a price
on it, and it is not Cloudflare's: see **What the email costs** below.

| Layer | Service |
|---|---|
| App | Cloudflare Pages (Pages Functions) |
| Database | Cloudflare D1 `davidson-collaborators-eu`, created under the `eu` jurisdiction so it runs and stores data in the European Union |
| Work samples | Up to three links. No image hosting, so no R2 |
| Spam | Cloudflare Turnstile |
| Campaigns | Mailchimp: brief delivery, weekly digest, annual reconfirmation |
| Transactional | Mailchimp Transactional: sign-in links, invites, claim links, admin alerts |

### What the email costs

The Prize sends its email through Mailchimp and has never used anything else,
so `lib/email.js` calls Mailchimp Transactional, which is the only part of
Mailchimp that can send a sign-in link to one person. Two things follow, and
both are commercial rather than technical:

- Mailchimp Transactional is an add-on. It needs a Standard or Premium
  marketing plan underneath it; Essentials and Free cannot buy it.
- It is sold in blocks of 25,000 emails from $20 a block, bought per month,
  and an unused block does not roll over.

So the Foundation's plan level decides whether this is $20 a month on top of a
plan they already pay for, or a plan upgrade as well. Confirm it before
anybody tries to create a key.

Every send goes through `sendMail` in `lib/email.js` and the key is named
`MAIL_API_KEY` rather than after a vendor, so if the answer comes back that
there is no budget, changing provider is one endpoint, one payload shape and
one response check in that file, and nothing else in the codebase moves.

**Not yet verified against Mailchimp's own documentation.** The request shape in
`lib/email.js` was written from knowledge of the Mandrill API, not read off
Mailchimp's developer site: that host could not be reached from the session that
wrote it. Three things in it are the ones to check first if the first real send
fails:

| Written as | Check |
|---|---|
| `POST https://mandrillapp.com/api/1.0/messages/send.json` | the endpoint and the method |
| `key` in the JSON body, no auth header | whether the key really goes in the body |
| `from_email`, `from_name`, `to[].email`, `to[].type`, `subject`, `text`, `headers['Reply-To']` | the field names |

The first real send is therefore the test, and it is a cheap one: set the key
and `MAIL_FROM`, put one card on the board, and see whether the sign-in link
arrives. Two emails should go out on that one signup, the sign-in link and the
admin alert, so one test exercises both paths.

The failure to watch for is a 200 that is not a send. Mandrill answers a
rejected or unsigned-domain recipient with HTTP 200 and the reason in a
per-recipient `status`, which is why `sendMail` reads the body and treats only
`sent`, `queued` and `scheduled` as accepted. If that vocabulary turns out to be
wrong, every send will look like a failure in the log while arriving fine, or
the reverse. The log to read is `login_link_sent`, whose `outcome` carries
either `sent` or the reason.

### What the buttons on a card do

The person page offers three actions, and for a while none of them called
anything: the markup shipped before the endpoints were wired to it.

| Button | Goes to | Notes |
|---|---|---|
| Request an introduction | `POST /api/intro`, `kind: introduction` | Signed in or not. Signed out it asks for a name, an address and the spam check. |
| Invite to my team | `POST /api/intro`, `kind: invite`, with `team_id` | Only shown to somebody who leads a team. With two teams it asks which. |
| Report it | `POST /api/report` | Closed until asked for, and closes again when you leave the card. |

Both contact buttons are the same request. An invitation is a message, not an
addition: it does not put the person on the roster. It cannot, because the
board never shows an address, so the lead has nothing to add them with. They
join by replying or by applying, and either way it is their decision. The
roster route with its claim link is still there for a lead who already knows
somebody's address.

A report hides nothing. Anything else would let a passer-by take a card down
by clicking a button. It writes a line in the log and sends the alert inbox the
reporter's words; the words stay out of the log, because they are one person's
account of another and the log is append-only.

### Admin alerts

A card and a team are both public the moment they are submitted, so there is no
moderation queue to watch and nothing in the product that would make somebody
look. A shared inbox gets told instead: one email on a new card, one on a new
team, each naming the person or the team and linking to the admin screen.

**Where the address lives.** On the admin screen, under Alerts, which writes it
to the `settings` table. That is deliberate: a Pages secret only reaches a
deployment made after it was saved, so changing one means a redeploy, and the
inbox is the kind of thing that wants changing in a hurry. Edited here it
applies to the next alert.

`ALERT_EMAIL` on the Pages project is the fallback, used when the settings
table has no row. The admin screen says which of the two is in force, so the
box never looks like it is doing something it is not. Saving an address takes
over from the variable; clearing the box hands the job back to it, and if there
is no variable either, the alerts stop.

An alert carries the name, the discipline and the region and nothing else. No
address, no bio, no links, and no admin token. Whoever reads it signs in to see
the rest, which is also what the test asserts.

A failed alert is logged and changes nothing for the person who signed up. The
log records that an alert was attempted and how it ended, under
`admin_alerted`, with the person or team id as the subject and no address.

Alerts fire per event, not as a digest, because Pages Functions have no
scheduled handler: a daily summary would need a separate Worker with a cron
trigger. If the inbox gets noisy at launch, that is the fix, not switching them
off.

Pages rather than Workers because Pages custom domains accept a CNAME while the
DNS zone stays elsewhere. Craft CMS on the apex is untouched.

**Caching rule, not optional:** the board listing is cached at the edge for 60
seconds. Querying D1 per visitor on a 600-card board burns the 5 million daily
row reads; cached, it costs one query a minute however many people are looking.

`/api/board` returns 48 cards a page by default. The board page asks for
`?all=1`, which returns up to 1000 in one cached response and filters in the
browser, because that is what makes the discipline chips feel instant. Past
1000 cards, filtering moves to the server.

## Backend

Pages Functions in `dev/davidson-collaborators/functions/`, shared code in
`lib/`, schema in `schema/`, tests in `test/`. `wrangler.toml` is the source of
truth for the project's configuration: a binding added in the dashboard and
not here is lost on the next deploy.

The static site is `public/`. It was called `prototype/` until the backend
landed; the name was a lie once it started serving real people.

### Endpoints

| Method and path | Who | Does |
|---|---|---|
| `GET /api/board` | anyone | Listing. `?all=1` for the whole set, `?group=`, `?region=`, `?page=`. Cached 60s. |
| `GET /api/person/:id` | anyone | One card. Cached 60s. |
| `POST /api/signup` | anyone | Creates a card, sends the brief and a sign-in link. |
| `POST /api/login` | anyone | Sends a sign-in link. |
| `GET /api/auth/:token` | link holder | Consumes the link, sets the session, redirects to the card. |
| `POST /api/logout` | signed in | Ends the session. |
| `GET /api/me` | signed in | The owner's own record, email included, plus `leads`: the teams they lead, which is what the invite button on somebody else's card needs. |
| `PATCH /api/me` | signed in | Edits any subset of fields. |
| `DELETE /api/me` | signed in | Erasure. |
| `POST /api/intro` | anyone | Relayed invite or introduction. Both buttons on a person's card come here; `kind` and `team_id` are the difference. |
| `POST /api/report` | anyone | Reports a card. Logs it and tells the alert inbox. Hides nothing. |
| `GET /api/config` | anyone | What the page needs to know: whether the spam check is on, and its site key. Cached 5m. |
| `GET /api/teams` | anyone | Every cycle's teams with their members. `?cycle=` to narrow. Cached 60s. |
| `POST /api/teams` | signed in | Registers a team. The creator becomes the lead. |
| `GET /api/team/:id` | anyone | One team. Cached 60s when signed out; signed in it adds `you.lead` and is not cached. |
| `POST /api/team/:id/apply` | anyone | Asks the lead to join. Relayed, so neither address is shown. |
| `PATCH /api/team/:id` | team lead | Edits any subset of fields. |
| `POST /api/team/:id/members` | team lead | Adds members and sends each a claim link. |
| `DELETE /api/team/:id/members?member=` | team lead | Removes a member. |
| `GET /api/claim/:token` | link holder | Shows the team without spending the link. |
| `POST /api/claim/:token` | link holder | Confirms or declines. Spends the link. |
| `GET /api/admin/session` | anyone | Whether this browser is signed in as admin, and whether a token is configured. |
| `POST /api/admin/session` | anyone | Trades the admin token for an HttpOnly cookie. Rate limited. |
| `DELETE /api/admin/session` | admin | Signs out and clears the cookie. |
| `GET /api/admin/status` | admin | What is configured and what is not. |
| `POST /api/admin/migrate` | admin | Applies a migration. Empty body applies the bundled schema. Off unless `ALLOW_MIGRATIONS=1`. |
| `GET /api/admin/people` | admin | Moderation queue. |
| `POST /api/admin/people` | admin | `ok`, `hold`, `block` or `delete` one card. |
| `GET /api/admin/export` | admin | CSV. `?consent=marketing` for the mailing list only. |

Admin endpoints take `Authorization: Bearer <ADMIN_TOKEN>`, compared in
constant time. There is no admin user table: two or three people administer
this, from two organisations, and a shared secret they can rotate is the
honest shape for that.

### The admin screen

At `/#/admin`, not linked from anywhere. Paste the shared token once and it is
traded for an HttpOnly cookie that lasts twelve hours, so the token itself is
never held anywhere a script on the page can read it. The screen shows what is
configured, the moderation queue with the four actions, and both CSV exports.
Signing out revokes the cookie server-side rather than just forgetting it.

The bearer token still works on every endpoint, because the migration path and
anything scripted uses it. Sign-in attempts are counted and ten failures an
hour from one address stops them: a shared secret posted from a public page is
guessable in principle, and nothing else about it is rate limited.

Rotating the token invalidates nothing already signed in. If a token leaks,
change `ADMIN_TOKEN`, redeploy, and clear the live cookies with
`DELETE FROM auth_tokens WHERE kind = 'admin'`.

### Decisions worth knowing before changing anything

- **No passwords, ever.** Magic links only. 32 bytes of randomness, SHA-256
  before storage, single use, 30 minutes. A database leak is not a set of
  working logins. Sessions work the same way: the cookie value is never
  stored, only its hash.
- **Signup never reveals whether an address is already registered.** A second
  signup with a known address sends a sign-in link and answers exactly as a
  new one does. `/api/login` answers identically whether or not the address
  exists. Anything else turns the board into a way of asking who has joined.
- **Erasure overwrites rather than deletes.** `DELETE /api/me` blanks every
  field a person would recognise as theirs, drops their sessions and
  outstanding links, and detaches them from any team row, in one batch. What
  survives is an id, a cycle and the fact a deletion happened, which is what
  the audit trail needs. The address can be used to sign up again afterwards.
- **Consent is evidenced, not just flagged.** `consent_source` records what
  the person was shown, and every grant and withdrawal goes in `events`.
- **Rate limits are counted in `events`**, not in KV: five sign-in links an
  hour per address, ten relayed messages a day per sender.
- **Turnstile fails closed.** If the verification endpoint cannot be reached,
  the request is refused. A human retries; a script does not get a free pass.
  With no secret configured, verification is skipped entirely, which is right
  for a preview and wrong for production, so `/api/admin/status` reports it.
- **Two teams per person, counted in confirmed memberships only.** Somebody
  else's bulk add cannot quietly push a person onto a third team: the cap is
  checked when they confirm, not when they are listed, and the refusal says
  why.
- **A lead types in members; the members decide.** Added people are `pending`
  until they act on a confirm-or-remove link, which lasts 60 days. The reply
  never reveals whether an address was already on the board. A member without
  an email address is still a row, reported back as `no_email` so the lead
  knows nobody was written to.
- **A claim link answers once.** `GET` may read a spent link, so somebody who
  has already decided still sees the team; `POST` refuses it. The link is
  spent in a single conditional statement before anything is written, so two
  clicks cannot both record a decision. Without that, a forwarded email let
  anyone flip a member in and out indefinitely.
- **An invited member inherits the discipline on their own card** when the
  lead leaves it blank, so a team card does not read as unknown for someone
  who has already told us what they do.
- **The spam check is all or nothing.** The page asks `/api/config` whether it
  is on, so the two halves cannot disagree: no site key, no widget, and the
  server is not asking for a token either. Set one key without the other and
  every submission fails, so `/api/admin/status` reports `half_configured`.
- **A missing schema is not an error.** A database with no tables in it means
  the deploy has not been migrated yet, so the guard answers `503 no_schema`
  and the board shows its waiting state rather than a 500 a visitor cannot
  act on.
- **A team card never names its lead's id.** That is why asking to join is its
  own endpoint rather than the person relay: the page has no person to address.
  The lead's address is never exposed and reply-to carries the applicant's.
- **A signed-in reader's team is not cached.** `you.lead` is per-viewer, and a
  cached response cannot carry it. Signed out, the team is cached for everyone
  as before.
- **The registration form keeps a draft.** Adding an open role re-renders the
  view, which would otherwise empty every field already filled in. The draft is
  read back when the form is rebuilt. Worth knowing before adding anything else
  to that screen that re-renders.
- **CSV export guards against formula injection**: a cell starting `=`, `+`,
  `-` or `@` is prefixed with an apostrophe.

### Configuration

Pages project secrets, none of them in the repository:

| Name | For |
|---|---|
| `ADMIN_TOKEN` | the admin endpoints |
| `MAIL_API_KEY` | transactional email |
| `ALERT_EMAIL` | fallback inbox for alerts, used only when the admin screen has not set one. Plain variable, not a secret |
| `MAIL_FROM` | verified sender address |
| `MAIL_FROM_NAME` | sender display name, a plain variable is fine |
| `TURNSTILE_SECRET_KEY` | the spam check, server side |
| `ALLOW_MIGRATIONS` | set to `1` only while applying a migration, then clear it |

`TURNSTILE_SITE_KEY` goes in as a plain variable, not a secret: it is meant to
be in the page's HTML. Set it and the secret together or neither. Cloudflare's
always-passes test pair, for local work, is site `1x00000000000000000000AA` and
secret `1x0000000000000000000000000000000AA`.

### The database

D1 is not reachable from a cloud session: the credential proxy rewrites the
`Authorization` header, so every Cloudflare API call from one is refused. The
deploy token lives in GitHub, so database jobs run from the **Davidson D1**
workflow (`list`, `create`, `migrate`, `query`).

That token has Pages but **not D1**: `wrangler d1 create` returns
`Authentication error [code: 10000]`, and the token permission picker returns
nothing for a `d1` search on this account. So either the database is created
in the dashboard, or D1 permission is added to the token. Once it exists, put
its `database_id` in `wrangler.toml` and run the workflow's `migrate` action.

The database exists in the Caro account as `davidson-collaborators`, and its
id is in `wrangler.toml`. The schema goes in without wrangler and without a
file to upload: the deployment carries its own copy (`lib/schema.js`,
generated from `schema/0001_init.sql` by `npm run build:schema`, with a test
that fails if the two drift), so an empty POST applies it.

```
ALLOW_MIGRATIONS=1 in the Pages project, then:
curl -X POST -H "authorization: Bearer $ADMIN_TOKEN" \
  https://davidson-collaborators.pages.dev/api/admin/migrate
then clear ALLOW_MIGRATIONS.
```

It answers `already_applied` on a second run, so it is safe to repeat.

Until the binding resolves, `functions/_middleware.js` answers every `/api/`
request with `503 no_database` and the board shows "The board opens shortly"
rather than an error. The static site is unaffected.

### Tests

219 checks across six suites, all against a real local D1 and the real HTTP
surface. See `dev/davidson-collaborators/test/README.md`. Run them before
touching the auth, teams or erasure paths.

`test/ui-turnstile.cjs` skips itself unless a site key is configured; run it
with `npm run dev:turnstile` in one terminal and `npm run test:turnstile` in
another. It checks the page's half only. The server's `siteverify` call cannot
be exercised locally, because workerd in the cloud sandbox has no DNS for
`challenges.cloudflare.com` and the check fails closed; that is the sandbox,
not the code.

## Data protection

The notice itself is at [`privacy-notice.md`](privacy-notice.md). It is the
source of truth, it is published at `#/privacy`, and a test fails if the page
and the document stop covering the same ground. It also carries the list of
facts the Foundation still has to confirm and the three jobs the code still has
to do before the notice is true.

- **Controller**: The Alan Davidson Foundation
- **Processor**: Caro Communications (PR, administers entries and data)
- **Processor**: October Communications (build and hosting)
- **Sub-processors**: Cloudflare (hosting, the D1 database, the Turnstile spam
  check) and Mailchimp (transactional and marketing email)

Two direct Article 28 agreements from the Foundation, rather than a chain
through Caro.

| Purpose | Basis |
|---|---|
| Publishing the card somebody wrote about themselves | Consent |
| Emailing the brief | Consent |
| Relaying an introduction somebody asked us to send | Consent, plus legitimate interests in running a board that works |
| One email to somebody a team lead listed, so they can confirm or remove themselves | Legitimate interests |
| Prize and future-edition emails | Consent (PECR), separate tick |
| Spam checks, moderation, the audit log | Legitimate interests |
| Equality monitoring, if adopted | Explicit consent, separate form, stored apart, aggregate reporting only, never public, never used for matching |

**The basis for publishing a card changed, and this is why.** An earlier draft
of this README said legitimate interests with clear notice. Consent is the
better fit and it is what the product already does: the person writes the card,
ticks "show my card on the board now", and can hide or delete it in two clicks.
`people.consent_source` stores what they were shown, as evidence. Claiming
legitimate interests for putting somebody's name and biography on the open web,
when the form is already asking them and recording the answer, would be
choosing the weaker argument for no gain.

**Erasure reaches the copies.** A person's details end up in three places, not
one: their card, the roster of any team they are on, and the introductions they
sent. `erasePerson()` in `lib/db.js` clears all three in one batch, and both
delete paths, the member's own and the administrator's, go through it. Before
that it only cleared the card, so a deleted member's name stayed on a public
team page. There is a test for each copy.

**The database is pinned to the EU.** A D1 jurisdiction constrains where the
database runs and persists data, and it can only be set when the database is
created. The first database had none. It was replaced before launch, while it
held nothing worth migrating. Cloudflare offers `eu` and not a UK equivalent,
so the notice claims EU residency and not UK residency. Read replication stays
off: a replica would be confined to the jurisdiction anyway, and it is beta.

**The database name lives in six places**, because wrangler resolves a local
database by name: the binding, two npm scripts and three test helpers. A test
reads `database_name` out of `wrangler.toml` and fails if any of the others
disagrees, which is what stopped a straggler surviving the move to the EU
database.

**The audit log holds no addresses.** Rate limiting needs a stable counting key
for an email address or an IP, not a readable one. `subjectKey()` hashes it, so
`events.subject_id` carries `k:<sha256>` rather than the address. Five call
sites needed it: signup, sign-in, introductions, team applications, team
invitations and admin sign-in. A test asserts that no event written during a run
contains an `@`.

Still to produce: short DPIA, ROPA entry, code of conduct, the confirm-or-remove
email wording for bulk-added members.

## The page

Single self-contained HTML file, no build step, hash routing.

| Route | View |
|---|---|
| `#/board` | Collaborator grid, filters, counters, card states |
| `#/teams` | Team cards for the current cycle |
| `#/person/:id` | Collaborator detail, invite and introduction actions |
| `#/team/:id` | Team detail, members, pending members, open roles, lead controls |
| `#/join` | Signup with live card preview |
| `#/newteam` | Team registration with bulk member add |
| `#/mycard` | Self-service edit, status, hide, delete |
| `#/signin` | Request a sign-in link |
| `#/claim/:token` | Confirm or remove yourself from a team you were added to |
| `#/admin` | Moderation queue, exports, sign in and out |
| `#/privacy` | The privacy notice |

The board runs on live data from the API. Adding `?demo=1` to the URL switches
the whole page to the sample set in `SAMPLE_PEOPLE` and `SAMPLE_TEAMS`, where
every form refuses to write and says so. That is the mode to present in. The
preview bar at the top toggles between the two.

## Open questions

1. Exact 2027 registration and Stage 1 deadlines
2. Whether the Cloudflare and Mailchimp accounts sit with the Foundation or Caro
3. Who owns the weekly brokerage and digest
4. DNS: CNAME only, or the whole zone moving to Cloudflare

## Note on the draft brief

The 2027 brief document reviewed on 9 December 2026 carries 2025 dates
throughout, a "20275 theme" typo, a duplicated "In 2027 The", an unfinished
sentence running from "disproportionately affects low-income households and i"
into the following paragraph, and a stray "selling xxxclearly communicating".
Sponsor and jury are TBC.
