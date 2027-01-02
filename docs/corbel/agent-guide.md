# Corbel — Main Agent Guide

> A standalone onboarding + operating guide for the agent responsible for
> **Corbel**. Read this first. It captures what
> Corbel is, where it lives, how to ship changes safely, the design system and
> the shared-shell architecture, the product roadmap, and the hard-won
> gotchas that are easy to get wrong.

> **Before you build against a plan, check `docs/corbel/briefs/` for the brief it
> serves.** A brief is what was agreed; a plan is one route to it, and a plan
> outranks nothing. `briefs/README.md` has the rule, and
> `briefs/produce-studio.md` is why the folder exists: a studio layout was
> agreed, mocked, and then production shipped six separate nav rows instead,
> because the mockup lived only as a chat link. One session lifted the three
> model fields it needed into `video-batch-plan.md` and left the IA behind.
> From then on the plan was the brief. Four sessions built against it before
> Daniel noticed. **An agreed decision that is not a file in this repository
> does not survive the session that heard it.** If he agrees something with
> you, write it into `briefs/` in that same session.
>
> **Produce → Studio is PAUSED as of 11 November 2026**, merged and deployed,
> waiting on two decisions from Daniel. Read
> `docs/corbel/produce-studio-handover.md` before touching that screen: what
> shipped, what is left and in what order, the two open decisions, and four
> claims from design reviews that did not survive measurement and should not
> be rebuilt.
>
> **Corbel IS READ-ONLY AGAINST XERO as of 7 December 2026.** Not paused, not
> behind a flag. Read `docs/corbel/briefs/xero-write-freeze.md` before touching
> anything under `services/accounts/` or `connectors/xero.js`. The short
> version: the pre-coding cron wrote 236 fictional transactions totalling
> GBP 78,407.20 into October's live Xero org over four weekly runs before
> anyone noticed, every one approved on creation. `xeroPost` and `xeroPut`
> now throw, the Wednesday cron is deleted, and
> `tests/xero-read-only.test.js` fails if either comes back. Do not restore a
> write path to get a job working, including "temporarily". The brief says
> what is allowed instead.
>
> **One write survives, and its shape is the point.** Attaching an invoice PDF
> to one bank transaction, per row, from a table where a person can see what
> matched what. It goes through `xeroPutAttachment()`, a separate primitive
> whose entire licence is a literal path check: one entity type, one GUID, one
> Attachments segment, no wildcards. It is separate rather than a hole in
> `xeroPut()` because a hole in `xeroPut()` is a hole for every future PUT.
> Attaching in bulk is not coming back: a match is inferred, so hard rule 2
> wants a person to approve it, and "Attach all" pushed every matched row with
> nobody looking at any of them.
>
> The guard also fails if anything in `frontend/src` posts to one of the three
> frozen routes, and if the per-row attach control goes missing: a freeze that
> quietly loses its approved exception is as wrong as one that leaks. That check exists because the first pass froze the backend
> and left four buttons on screen that could only fail, one of them the
> `btn-primary` on the tab the operator lands on, which answered 200 and did
> nothing. **Freezing a service is half the job; the controls that call it are
> the other half.**
>
> **Caro Communications is a live, scoped, unstarted project.** Read
> `docs/corbel/briefs/caro-agency.md` before touching social analytics or the
> user model. Two things in it will catch a session out. Corbel has no tenant or
> agency concept at all, only `admin`, `viewer` and `client`, and Caro needs a
> super-administrator over an administrator who makes their own team logins.
> And the social analytics are not as finished as they look: the monthly
> report ranks posts by raw engagement rate rather than through
> `socialBaseline`, so the best post in a client report is decided by the
> smallest post, and nothing about the client's own account is ever stored, so
> no trend question can be answered. The brief records all four gaps with
> file and line, measured on 11 November 2026.

> **How Daniel wants to be worked with is in the root `CLAUDE.md`, under "How
> to work with Daniel". Read it.** The short version: he works under time
> pressure and uses practical work-arounds. Accept a stated constraint
> instantly and build inside it. Do not lecture him on best practice, standard
> procedure or what a third party ought to do, unless he asks for a risk
> assessment. No validation filler at the top of a reply. This does not soften
> measurement: a failed test, a figure that did not survive checking, or a
> licence clause that blocks a route is information he asked for.

> **The Caro work has two documents beyond the brief.**
> `docs/corbel/caro-meeting-2026-11-16.md` is the full read of their resource
> meeting, checked against the tree: the Roxhill analysis (three of its four
> jobs already exist), the seven requirements, and the quotes that constrain
> the build. `docs/corbel/ai-data-policy.md` is the AI and client-data position,
> for October as well as Caro, with its claims sourced to Anthropic's
> commercial terms. Both are referenced from `briefs/caro-agency.md`, which
> still wins over either.

> **Any screen, flow or IA change goes past `ux-critic` before you build it,
> and again before it ships.** It is a standing agent defined at
> `.claude/agents/ux-critic.md`, and Daniel asked for it in these words: "i
> want them to fight you on your ideas to ensure the UX and UI is as good as
> the code you write." Brief it to bring design, not to audit yours: the first
> time it ran it answered the questions it was asked, priced everything, and
> said nothing about how the screen feels to work in, which is the engineer's
> frame winning by default. On design its view outranks your convenience. It
> never approves or merges.

---

## 1. What Corbel is

**Corbel** is the product name for the **October
Performance Marketing Platform** — the in-house platform that October
Communications (a marketing agency) uses to run marketing for its clients
across the **PESO** model plus data:

- **Data** — Shopify / GA4 revenue, orders, traffic + an AI data analyst
- **Paid** — Google/Meta ads: build, measure, competitors
- **Earned** — PR: media database, pitching, coverage, journalists
- **Shared** — social: ideation → production → scheduling → measurement
- **Owned** — SEO/content + embedded email outreach
- Plus: Video auto-edit, audio Transcribe, per-client strategy, and an
  agency **Biz dev** pipeline (snapshots → proposals → booking) — see §6.

It is a per-client workspace: you pick a client, then move through their
suites. It is **not** branded "nvelope" (that is a separate lead-gen product —
never introduce nvelope branding into Corbel).

## 2. Where it lives

Repo: **`octobercomms/claude`** (default branch `main`). The repo holds many
October apps and follows a **two-folder rule** (see root `CLAUDE.md`):

| What | Where |
|------|-------|
| **All Corbel code** | `dev/platform/` |
| **All Corbel docs** (this file, briefs, plans) | `docs/corbel/` |

- **Backend**: `dev/platform/backend/` — Node/Express, Postgres, services in
  `backend/src/services/`, routes in `backend/src/routes/`.
- **Frontend**: `dev/platform/frontend/` — React + Vite. Almost everything you
  touch lives under `dev/platform/frontend/src/`:
  - `pages/` — top-level routed pages (one per client suite + admin pages)
  - `components/` — shared components
  - `components/shells/` — the 6 reusable layout shells (see §5)
  - `components/ui/` — primitives (Button, Card, Chip, Section, EmptyState…)
  - `context/` — Auth, Toast
  - `utils/` — `api.js` (fetch wrapper), `readOnly.js`, etc.
  - `index.css` — the entire design system (tokens + component classes)

Do **not** confuse Corbel with `dev/october-platform`, which is a *separate* app
(October Events / ADF, a backend-less static SPA). See §4 — this trips people
up constantly.

**Dependencies have their own page and their own check.** Before touching
`package.json`, running `npm audit fix`, or concluding that nothing watches the
dependency tree, read `docs/corbel/dependency-audit.md`. It records every advisory
decision with a date, says why `npm audit fix --force` is never run here, and
names the check: `backend/scripts/audit-check.js`, which `platform-checks.yml`
runs on every PR and which fails on a production finding of any severity. This
pointer exists because on 2 Dec 2026 a session resolved the `[G1]` security
finding while asserting in a merged commit that nothing in CI had ever run
`npm audit`, and added a second guard duplicating that one. Both the page and
the step were one `grep` away.

### Video and audio live in R2, not on the box (30 Oct 2026)

`MEDIA_STORE=r2`. Recordings and transcripts are in the Cloudflare R2 bucket
`omi-recordings`; the box holds a duplicate of everything from before the
switch, which `media-to-r2.js --commit --prune-verified` will free when someone
decides it is time.

What this changes for you:

- `services/mediaStore.js` has two drivers behind one interface, and it covers
  recordings, transcripts and recorder audio. Write those against the
  interface, never against a path on disk. **Both drivers stay live at the call
  site**: `routes/recordings.js` redirects to a short-lived signed URL when the
  r2 driver gives it one and streams the bytes itself when it does not, so a
  change that assumes only the signed path breaks local disk.
- **Client assets are NOT in R2, whatever the bucket name suggests.** This
  section used to say they were. Brand uploads, composition clips and
  composition renders all live on local disk under
  `backend/uploads/<client_id>/`, served straight off it by
  `routes/brandAssets.js` and `routes/compose.js`. `services/assets.js` is only
  the index: it writes a `/api/brand/file/<clientId>/<filename>` URL into
  `client_assets` and never moves bytes. The composition editor, now the only
  video editor, does not use mediaStore at all, and
  `services/compositionRenderer.js` turns that URL back into an `uploads/` path
  for ffmpeg. So do not go hunting for the mediaStore call to hang a new
  composition source or output off: there is not one, and adding one means
  moving the whole `/api/brand/file` contract with it.
- **`media-store-status.js` does not cover those files**, and that is a
  reporting gap rather than a deletion risk. It counts
  `client_assets.storage_key`, which only recordings ever set, so every
  composition upload and render reads as zero there. The prune is safe from
  them for a reason worth knowing rather than assuming: `collectKeys` builds
  its list from the `storage_key` columns only, and the script deletes a disk
  copy solely when R2 has that key back at matching byte length. A file with no
  `storage_key` never enters the list, so `--prune-verified` cannot touch it.
  `tests/media-to-r2.test.js` drives that ordering against a store that lies
  about what it wrote, which is why it is a tested guarantee and not a hope.
- `backend/scripts/` holds five scripts for this. All of them load the
  backend's own `.env` from `__dirname`, so they work from anywhere on the box.
  `media-store-status.js` is the one to run first when anything about media
  looks wrong: it prints the active driver and, per key column, how many
  objects are referenced and how many are actually there.
- The four `R2_*` values are in `/opt/october-source/dev/platform/backend/.env`,
  which is gitignored and survives the `git reset --hard` on every deploy.

`docs/corbel/loom-replacement-plan.md` has the whole switch, including what it
looked like on the day and the two things that bit.

**Node is 22.23.4 as of 31 Oct 2026** (was 20.20.2, which the AWS SDK drops
after early January 2027). `docs/corbel/node-22-upgrade.md` is the runbook, and
read its restart section before any `pm2 kill`: doing that upgrade took
omi.octobercomms.com down, because the daemon runs two apps and the runbook
named one.

**The ffmpeg upgrade is done. It was done on 31 October 2026, and this
paragraph said otherwise until 2 November.** `/opt/ffmpeg` was created at
11:38 that day and `backend/.env` got `FFMPEG_PATH` / `FFPROBE_PATH` at 11:40,
two minutes later. The box has been serving on the `/opt` build ever since,
with zero ENOENT in the logs. The previous wording ("ffmpeg on the box is still
4.4") sent a later session through the whole runbook from step 1, and because
`cp` into an existing `/opt/ffmpeg` overwrites without comment, that session
replaced a working build with another one before anyone noticed the switch was
already thrown. No harm done — `ffmpeg-check.js` passed 9 of 9 on the
replacement — but **check `grep FFMPEG_PATH backend/.env` and
`stat /opt/ffmpeg` before touching either.**

The system package is untouched and still 4.4; that is by design, and it is
what a bare `ffmpeg` on the box resolves to.

Why it mattered: 4.4 has no `-cues_to_front`, so a remuxed WebM keeps its seek
index at the tail — on a 5-minute capture, byte 16,329,148 instead of byte 465.
`services/recordingRemux.js` probes the binary and drops the flag where it is
unsupported, so nothing fails loudly; it just produces a file that costs a range
request to the end to scrub. Three recordings (`13464815`, `1b82dce3`,
`b7f3d0c4`) were remuxed in that state.

**"8 of 8 ready recordings have a seekable playback copy" is not proof those
three were redone, and reading it that way is the trap this cost a session to.**
`media-store-status.js` counts `play_key IS NOT NULL`: it reports that a remux
happened, not that the remux produced a usable index. All three tail-indexed
recordings already had a `play_key` — which is precisely why
`remux-backfill.js` needs `--force` to redo them — so 8 of 8 was already true
while three of the eight were still broken. Use **`scripts/cues-audit.js`**,
which opens each playback copy and reports whether its index sits at the front,
and exits non-zero if any do not.

**It has to ask two different questions, because `recordingRemux.argsFor`
makes two containers.** A WebM capture is remuxed to WebM with
`-cues_to_front`; anything else becomes an MP4 with `-movflags +faststart`. So
the check is Cues before the first Cluster in Matroska, and `moov` before
`mdat` in MP4, chosen from the file's own magic bytes rather than its key's
extension. The first version of the script asked the Matroska question of
everything and reported the box's five MP4 copies as "no Cues element at all",
which read as five broken recordings and was entirely the script's fault.

Read structure, never search for an id: `SeekHead` carries a pointer to Cues
near byte 100, so a substring search calls every WebM front-indexed.
`tests/cues-audit.test.js` guards both judgements against real WebMs and real
MP4s built each way, and is in CI.

**The audit's answer on 2 Nov 2026: all eight playback copies front-indexed.**
The three the paragraph above names were redone on 31 October, so the backfill
is finished and `remux-backfill.js --commit --force` is not owed. Three are
WebM with Cues at 604-612; five are MP4 with `moov` ahead of `mdat`.

`docs/corbel/ffmpeg-upgrade.md` is the runbook, kept for the next box and for
rollback: a pinned static build in `/opt` (8.1 as of 2 Nov 2026; BtbN publishes
8.1 and 9.0 and no 7.x, so check the list rather than a version written down),
proven with `scripts/ffmpeg-check.js`, switched on with two lines in `.env` and
a reload, and rolled back by deleting them.

**One ffmpeg for the whole backend.** Every service takes its binary from
`services/ffmpegBin.js` (`FFMPEG`, `FFPROBE`, resolved from `FFMPEG_PATH` /
`FFPROBE_PATH`). Never spawn the string `'ffmpeg'` in a new service:
`tests/ffmpeg-bin.test.js` scans for it and fails, because the version before
this had four services honouring the variable and seven ignoring it, which
meant two ffmpeg versions inside one request and a bug that reproduced only in
the half you were not looking at.

## 3. How Corbel is deployed (READ THIS — it is the #1 source of mistakes)

**Production URL: `https://platform.octobercomms.com`** (that is where the user
looks; it is served from a box via pm2, not from Cloudflare Pages).

**Deploy pipeline**: `.github/workflows/platform-deploy.yml`
- SSHes into the production box → runs `update.sh` → `git pull`, DB migrations,
  `npm install`, frontend `vite build`, `pm2 reload`.
- Triggers: on **push to `main`** touching `dev/platform/**`, **or**
  `workflow_dispatch` (manual).

**There is now more than one box (23 Dec 2026).** A second Corbel instance runs for
the client Caro Communications on its own Hetzner server, built from this same
`main` by this same `update.sh`. It has its own Postgres, its own
`platform_settings` and therefore its own API keys, clients and data; nothing is
shared with octobercomms but the code. `platform-deploy.yml` has a second job,
`deploy-caro`, which skips itself while `CARO_DEPLOY_HOST` is unset.

Three things follow, and the first is the one that will bite:

Mail from these boxes goes out on port 587, never 465: Hetzner blocks 465
outbound, and nodemailer's `service: 'gmail'` shortcut dials it, which fails as
a timeout that looks like an auth problem. Cost an hour on 23 Dec. A fresh
instance also has no `EMAIL_PROVIDER` in `platform_settings`, so it takes the
Gmail branch rather than SES, and its email is broken until that is set.


- **A platform change now reaches two clients.** Anything merged to `main` lands
  on Caro's box within minutes, including changes only ever exercised against
  octobercomms. Migrations run against Caro's database too.
- `update.sh` copies `dev/platform/nginx/platform.conf` to
  `/etc/nginx/sites-available/platform.octobercomms.com`. On Caro's box that
  file is not symlinked into `sites-enabled`, so it lands inert and leaves that
  box's own server block alone. Harmless, but do not be surprised by it.
- Both instances still show October's branding. A Settings → Appearance panel
  that lets each admin override it is **scoped, not built** — see
  `docs/corbel/new-instance-runbook.md`.

How to stand up another one: `docs/corbel/new-instance-runbook.md`, written from
doing it, including the order that actually works and the two steps that waste
an hour if you get them the wrong way round.

**The deploy is dispatched for you, but verify it rather than assume it.**
Merges made by the "Auto-merge Claude PRs" bot use `GITHUB_TOKEN`, and those
**do not trigger `on: push` workflows** — which is why this section used to say
you had to run the deploy by hand. `auto-merge-claude.yml` now closes that gap
itself: after a merge it checks the changed paths against
`dev/platform/`, `dev/october-mi-shopify/`, `dev/october-mi-wp/` and
`.github/workflows/platform-deploy.yml`, and if any match it runs
`gh workflow run platform-deploy.yml`, which is exempt from the loop
protection. Confirmed on 30 Oct 2026: PR #1842 merged at 16:54 and deploy run
682 started the same minute, as a `workflow_dispatch` by `github-actions[bot]`.

So after a merge, **check** rather than deploy blind:

1. `actions_list` with `workflow_id: platform-deploy.yml` — look for a run
   whose `head_sha` is your merge commit.
2. Poll `actions_get` until its `conclusion == success`.
3. Only if no such run appeared, dispatch it: `actions_run_trigger` with
   `method: run_workflow`, `workflow_id: platform-deploy.yml`, `ref: main`.

Dispatching a second one is harmless, so when in doubt, dispatch. The case that
genuinely needs step 3 is a change **outside** those four paths that still has
to reach the box, or a merge where the dispatch step itself failed — it logs
`could not dispatch platform-deploy` and says the merge is not live.

**The box runs two pm2 apps, and `pm2 kill` stops both** (31 Oct 2026):
`october-platform` (port 3001, platform.octobercomms.com, `dev/platform/backend`)
and `october-mi-shopify` (port 3002, omi.octobercomms.com,
`dev/october-mi-shopify`, started from `ecosystem.config.cjs`). `update.sh`
reloads each one by name, so a normal deploy is safe. A manual `pm2 kill` —
needed for a Node upgrade, since pm2 keeps the interpreter it started with —
takes the daemon down and therefore both apps. The Node 22 runbook named only
`october-platform`, so omi.octobercomms.com stayed dead after the kill until
someone checked it. Run `pm2 list` first, then start every app it showed.

`update.sh` also syncs `dev/platform/nginx/platform.conf` to
`/etc/nginx/sites-available/`, runs `nginx -t`, and reloads only if that
passes. An nginx change ships with the deploy; it needs nothing by hand.

**Whether you may run the deploy yourself is a permission question, and this
file cannot answer it.** Standing permissions live in `.claude/settings.json`,
which only the user can edit; a claim in a doc like this one is not a grant and
should never be treated as one. Ask the user if you are unsure.

What this file *can* usefully tell you: a refusal on one command says nothing
about the others in the same `a && b && c`. One agent read an unrelated block as
a deploy refusal and told the user deploys were impossible, minutes after
successfully running one. Read the actual tool result, isolate the failing
command, and only then report a capability as unavailable.

Note also that an agent cannot grant itself rights by editing
`.claude/settings.json`. That is correctly blocked and the block should stay.

**Cloudflare Pages previews are a red herring for Corbel.** PRs get a Cloudflare
Pages comment with a `*.october-platform.pages.dev` preview URL — **that is the
Events app, not Corbel.** Ignore it when reviewing Corbel. The real Corbel review target
is `platform.octobercomms.com` after the manual deploy.

**You CAN run Corbel in the sandbox.** An earlier version of this guide said you
could not, and that cost several agents the ability to test their own work. A
cloud session has Postgres 16, Chromium and Playwright preinstalled. The full
stack runs end to end, which means you can exercise real routes against a real
database and screenshot real screens rather than guessing from a build.

```bash
# 1. Database. CREATEDB, never SUPERUSER: a superuser bypasses row-level
#    security even on a FORCED table, so isolation checks run as one pass
#    while proving nothing. This said SUPERUSER until 1 Jan 2027.
service postgresql start
su postgres -c "psql -c \"CREATE USER corbel WITH PASSWORD 'corbel' CREATEDB;\" \
                     -c 'CREATE DATABASE corbel OWNER corbel;' \
                     -c 'GRANT CREATE, USAGE ON SCHEMA public TO corbel;'"

# 2. Env. ENCRYPTION_KEY must be exactly 64 hex chars or the backend exits.
#    PLATFORM_URL is needed too, or the press-unsubscribe suite fails.
export DB_HOST=localhost DB_PORT=5432 DB_NAME=corbel DB_USER=corbel DB_PASSWORD=corbel
export PLATFORM_URL=https://platform.example.test
export JWT_SECRET=testsecret_testsecret_testsecret_1234
export ENCRYPTION_KEY=$(openssl rand -hex 32)
export GMAIL_USER=x@y.com ADMIN_USERNAME=admin ADMIN_PASSWORD=adminpass123

# 3. Migrations, then deps, then run
cd dev/platform/backend && npm ci && node migrations/run.js
node src/index.js &                       # :3001
cd ../frontend && npm ci && npx vite --port 5173 &   # proxies /api → :3001
```

Then drive it with Playwright (`NODE_PATH=$(npm root -g)`; Chromium is at
`/opt/pw-browsers`, never run `playwright install`). Log in by POSTing
`/api/auth/login` with the admin credentials above; the session cookie carries
through.

**Stub anything that costs money or leaves the box.** Write a small `stub.js`
that overrides `services/claude.callClaude`, the `emailService.send*` functions
and `services/googleCalendar`, then start the backend with
`node -r /path/to/stub.js src/index.js`. Without this you will spend real
Anthropic credit and send real email.

Known snags:
- `node migrations/run.js` builds a database from empty, as of 3 December 2026.
  It used to die on migration 001 and the recipes below were written around
  that; if you are reading an older note telling you to hand-apply 001, ignore
  it. CI builds the whole schema from empty on every PR (`migrations` job in
  `platform-checks.yml`), so this stays true.
- Embed widgets (Growth Snapshot, booking) set `frame-ancestors` to
  octobercomms.com, so they render blank inside a local test page. Screenshot
  the `/embed` URL directly instead.

`cd dev/platform/frontend && npm run build` is still the minimum bar before any
push, and a clean `vite build` on its own proves only that it compiles. If you
have not actually run the screen, say so; don't claim it "works" from a build.

## 4. The two-apps confusion (name every screen precisely)

- **Corbel** = `dev/platform` = `platform.octobercomms.com`.
- **October Events / ADF** = `dev/october-platform` = `*.pages.dev`.

There used to be **two different "Leads" screens**, and the collision is why
one of them is not called that any more:
- **Convert → Outreach → Prospects** = a client's outreach contacts
  (`ClientOutreachPage`). *This is a two-pane workbench.* It was Owned → Email
  → Leads, then Convert → Email → Leads; as a buried tab the name collision
  was survivable, and it stopped being so the moment it became a visible row.
- **Settings → Biz dev → Leads** = the agency's snapshot/prospect pipeline
  (`LeadsPage` → `SnapshotStudioPage`). *This is a plain table → full page and
  should stay that way* (its detail is itself a big two-column workspace).

### Where the screens live, after 1 November

Three sections were re-cut on 1 November and the old shapes are still in
commit messages and half this file's memory, so name them from here:

- **Convert** = Optimise, Forms, then an **Outreach** group: Campaigns,
  Prospects, Tasks, Sending, Find leads. One page, `ClientConvertPage`, which
  hands the five to `ClientOutreachPage` with a `screen` prop. Email is not a
  section and `ClientEmailPage` does not exist; Outreach rather than Email
  because only two of the five are email.
- **Database** = Health, Journalists, Publications, Tags, Tasks, then a
  **Tidy & Maintain** group: the seven screens that were the `/database-tools`
  page. It was called Cleanup for a day; Maintenance holds the weekly digest
  and semantic matching, which are not tidying, so the heading names both
  halves rather than the odd row being moved out.
  That route is gone, `ContactCleanupPage` takes a `screen` prop, and
  `SettingsPage` renders it for those seven keys. Nothing is reached through a
  kebab any more, because there is no kebab.
  - **Assistant is not a row.** It is a chat that proposes changes to the
    records, so being a destination meant leaving the list you wanted it to
    act on. It is `DatabaseAssistantPanel` over whatever Database screen you
    are on, opened from a bubble in the top bar, deep-linked `?assistant=1`,
    agency-only. Same move the client analyst made out of Data, for the same
    reason.
- **Settings → Costs → Models** is the per-feature routing list;
  **Settings → Connections → AI** is the provider credentials.

**The trap in that last one, which cost two attempts.** `SUBTAB_CATS` in
`settings/catalogue.js` maps a settings *screen key* to the credential
categories it renders. The routing list sat on a screen keyed `ai`, and the AI
credential category is keyed `ai`, so the keys followed the screen when it was
moved from Connections to Costs and when it was renamed Models — the screen
went on doing two jobs and the move looked done. **Moving or renaming a
settings screen carries its credential block with it unless you change the
key.** The routing screen is keyed `models` now precisely so it cannot pick one
up.

### The client Dashboard (Oct 2026)

`/clients/:id` is **Dashboard**, not Admin, and sits first in the Workspace
sub-nav. Opening a client from the Clients list lands on `?tab=measure` — you
arrive with a question about the numbers, so the numbers are what loads. The
page is agency-only and now says so in code: a client login that deep-links to
any of its tabs is redirected to its own Data page. It was previously kept off
it by hiding the nav item, which gates nothing; `roWrite` blocked the writes
but the reading was open to anyone who typed the address. Its tabs, in order: **Measure · Reports · Strategy · Setup ·
Connectors**. Measure is the default, because you arrive at a client with a
question about their numbers, not a wish to read an overview of the sections
holding them — the old `setup_overview` landing is now the Setup tab's content.
Setup and Connectors are **not** tabs: they are the cog and the plug in the
client bar, top right, from `components/ClientTopBar.jsx`. The cog opens
`?tab=details`, the brief itself — it briefly opened `?tab=setup_overview`,
a page describing where setup lived, which is not the same thing. That
overview is gone; the readiness checklist it carried moved onto Setup, which
is the only part of it that told you anything. They are
configuration you touch once and forget, but the state of the connectors
matters on every page, because every number on every page is downstream of
them. The plug reads `GET /connectors/client/:id/health` (three integers and a
word — deliberately not `/client/:id`, which returns every row including
`config`) and turns amber or red, with a dot so the warning is never carried
by colour alone. Agency-only. The bar re-reads on navigation, so fixing a
connector clears the red when you leave the tab.

What moved:

- **Measure** came out of Data into `components/MeasurePanel.jsx`, which owns
  its own range state, fetch and chart colours. That self-containment is the
  point: the agreed next step puts Measure inside each PESO page against that
  page's own frame, and nothing in the panel assumes it is the only copy on
  screen.
- **The Strategist** came out of Data and now renders under Strategy, below
  `ClientStrategyPanel`. It was two sections away from the SOSTAC, personas and
  SWOT it reasons about.
- **Data is gone for the agency.** It held Measure, then the Strategist, then
  the Overview, then only the analyst, and the analyst is now a panel on every
  page. `/clients/:id/sales-traffic` redirects an agency login to the Dashboard
  and the nav item is hidden for them. A client login keeps the route and the
  nav item: the Dashboard is agency-only, so Data is still the only place their
  own revenue, orders and traffic appear, and it renders `MeasurePanel`.

### The Overviews are gone (29 Oct 2026)

Every section used to open on an Overview: a hero, a benefits list and a
diagram of links into the section you were already in. All of them are
deleted. Each suite now lands on its first real tab.

| Section | Lands on |
|---|---|
| Dashboard | Measure |
| Data | gone for the agency; Measure for a client login |
| Paid | Measure |
| Earned | Health (Coverage) |
| Shared | Measure (Review) |
| Owned | Health |
| Convert | Optimise |

`SuiteOverview`, `DataFlowMap` and `OverviewChat` went with them — nothing
imported them afterwards. `SocialSuiteOverview` stays and is a different
thing: the Review readout inside Shared's Measure group, which only shares the
name.

Two traps this hit, worth knowing before doing anything similar:

- **Data's Overview was the only thing a client login could see there.**
  Analyse has always been agency-only, so deleting the Overview without a
  second branch would have left every client staring at an empty page — and
  both `ClientHomeDashboard` and the Workspace nav send them there. Data now
  renders `MeasurePanel` for a client login, and nothing for the agency, who
  are redirected to the Dashboard.
- **Earned stores its tab in localStorage.** A stored `overview` from before
  the change would have resolved to nothing, so it is mapped to `coverage` on
  read.

`frontend/tests/tabDoors.test.mjs` is what cleared the deletion: it showed no
Overview was load-bearing, i.e. no tab was linked only from inside one. It
keeps that job — if an Overview-shaped component comes back and a tab ends up
depending on it, the test fails.

Two things worth knowing before trusting or changing it:

- The scanner has its own tests in `tabDoorsLib.test.mjs`, because the first
  two attempts at this analysis were confidently wrong. One regex missed
  accordion items. The next reported Paid's four pipeline steps and Owned's
  `topic_map` as Overview-only — all five reachable through a `StepRail` whose
  handler is passed by reference (`onStep={setTab}`) with keys taken from an
  array by index, so there is no `setTab('render')` anywhere to find. Teaching
  it about that pattern cleared all five.
- It cannot read `ClientPRPage` (tab in `useState`, no allow-list) or
  `ClientDetailPage` (tab straight off the search params). Both are pinned in
  the test's `UNREADABLE` list, so a green run never silently implies coverage
  it does not have, and a third such page fails until someone decides about it.

### Two chat panels now, one set of rules (1 Nov 2026)

`.analyst-panel` is the **chat-panel shape**, named for its first user rather
than owned by the analyst. `AnalystPanel` (per client, every page) and
`DatabaseAssistantPanel` (the media desk, Database only) both use it, and both
copy the same dismiss listener. Reach for it rather than writing a third
copy — two panels with their own rules is how they start behaving differently.

The rules, which the section below sets out in full: no backdrop, no scroll
lock, Escape and the × and a click outside all close it, and the panel covers
the top bar so the bubble that opened it is underneath while it is open.

**Be exact about which half of that listener is proven.** Mutation-tested on
the assistant: moving the listener to the bubble phase turns its drive red,
because the dismissing click then also presses the row it landed on. Removing
the `stopPropagation` while keeping capture changed nothing any check could
see — `preventDefault` in the capture phase was already enough. The line is
kept for parity, so do not cite it as the mechanism.

### The analyst is a panel, and it knows where you are (29 Oct 2026)

The analyst was a tab inside Data, which meant leaving the thing you were
looking at in order to ask about it. It is now `components/AnalystPanel.jsx`:
a chat bubble in the client bar, next to the cog and the plug, opening a panel
over the right-hand side of whatever page you are on.

A panel, not a modal, and that is the whole design:

- no backdrop and no scroll lock, so the numbers you are asking about stay
  visible, and the page behind still **scrolls** while the panel is open;
- **clicking anywhere outside the panel dismisses it**, and that click is
  swallowed rather than passed through, so dismissing never also presses
  whatever was under the cursor. Escape and the × work too;
- the client bar stays put at `z-index: 50` and is covered by the panel. It
  used to sit at 70 and slide left by `--analyst-w` to stay reachable, because
  the panel covering it left Escape as the only exit. Click-to-dismiss replaced
  that exit, so the bar no longer jumps sideways every time the panel opens.

Two things about the dismiss that are easy to get wrong:

- **It listens on `click` in the capture phase, not `mousedown`.** Cancelling
  the mousedown does not stop the click: they are separate events, and the
  first version let the dismissing click also press a button on the page. A
  capture listener runs before the target's own handler, which is what makes
  `stopPropagation` there effective. Mutation-tested: switch the listener to
  the bubble phase and the check goes red.
- **No backdrop element, deliberately.** A div over the page would swallow
  wheel events as well, and scrolling the page to read more of what you are
  asking about is the whole reason this is a panel rather than a modal. The
  capture listener leaves scrolling untouched.

The panel covers the bar at every width, so there is no second element to
exclude from the dismiss handler. If the bar is ever raised above the panel
again, clicks on the bubble will need excluding or it will close and reopen on
one click.

**The PESO sub-nav carries a plain-English chip**: Paid (Ads), Earned (PR),
Shared (Social), Owned (SEO). The model's word keeps the position, because it
is what we plan in and what clients hear; the chip is there so nobody has to
translate before clicking. `.nav-chip` is the one dark-surface chip in the
sheet — every other `.chip-*` is built for a light card, and a white pill on
the dark rail outshouts the label it is helping.

**Those four NavLinks are written out rather than mapped over a table.** A
first pass used a `PESO_NAV` array, and `tests/routeDoors.test.mjs` failed:
`/clients/:id/social` and `/clients/:id/pr` became pages nothing opened,
because a path assembled from an array is a door neither the guard nor a human
grepping for the route can see. Three saved lines are not worth that.

**The persona comes from the section you are standing in.** `utils/analystContext.js`
maps the path segment after `/clients/:id` to one of the four PESO pillar
personas the backend has carried since `chat.js` was built — `ads` → `paid`,
`pr` → `earned`, `social` → `shared`, `seo` → `owned` — and anything else to
the general `analyst`. Each has its own history thread
(`client_chat_messages.thread`) and its own entry in `PILLAR_ACTION_TOOLS`, so
on Owned you are talking to the analyst that can draft a piece of content.

**Nothing in the frontend had ever asked for one of those personas.** They were
built, tested on the backend and then left unreachable. Worth checking for
elsewhere before building something the backend already has.

Three things that cost time here:

- **`chat.js` validates `persona` against its own list and falls back to the
  general analyst for anything it does not recognise, without erroring.** A
  typo or a rename gets you a working chat on the wrong thread with the wrong
  tools and nothing on screen saying so. `tests/analystContext.test.mjs` reads
  `PILLAR_ACTION_TOOLS` out of the route and asserts every persona the panel
  sends is defined there.
- **An effect runs on mount as well as on change.** `Layout` closes the panel
  when `clientId` changes, and without the `lastClientId` ref the mount pass
  closed the panel that `?analyst=1` had opened: the chat rendered for one
  frame, fetched its history on the right thread, and then vanished. The
  history fetch landing correctly is why this looked fine in the network tab.
- **`?analyst=1` is the deep link**, and it is what the old
  `/clients/:id/chat` URL now redirects to, via `?tab=measure&analyst=1`.

`ClientChatPage` takes `clientId` and `persona` as props, and is mounted only
while the panel is open, so moving from Paid to Owned starts the right
conversation rather than re-labelling the previous one. It also took
`embedded`, but nothing routes it as a page any more, so the flag was
permanently true and the `!embedded` branch unreachable. Both are deleted
(2 Nov), along with the same dead half in `ClientOutreachPage`, which Convert
is the only caller of. A page with one caller that always passes the same flag
has one behaviour, and keeping the other was keeping a layout nobody could
reach.

**Then the same scan found seven more, and one in the opposite direction**
(2 Nov). Fixing two instances by hand was the wrong shape, so the rule was
written down as a check instead, and the check found the rest:
`IntegrationsPage`, `ManageUsersPage`, `LeadsPage`, `ReportsPage`,
`ClientBrandPage`, `ClientEditPage`, `ClientDesignPage`, `ClientVisualisePage`,
`RecordingsPage` and `TranscribePage` all declared `embedded = false` with one
caller that always passed it. Between them they carried four heroes, four
kickers, a `maxWidth: 980` wrapper and, in `ClientVisualisePage`, a second
`?tab=` key — none of which could draw. `ReportsPage` even carried a comment
saying the flag stayed in case of a bare render; nothing renders it bare.
`OutletEditModal` had the mirror-image fault: its *embedded* half had been
dead since Publications went back to a full-width table on 1 November.

All ten are gone, and `backend/tests/embedded-reachable.test.js` is the rule
rather than the list: a component declaring `embedded = false` must have a
caller that passes it and either a caller that does not or a route, or one
side of its branches cannot draw. It asserts a count of zero, not an
allowlist, so the next one fails CI. `EditContactModal` is the shape that
earns the prop — SettingsPage opens it as a modal, ClientOutreachPage renders
it as a pane, both halves draw. Driven in `drives/drive-embedded.mjs`, 44
assertions across the ten screens, because a deleted render branch is where a
clean build and a blank screen look identical.

**The panel's chrome was cut back to give the chat the room** (29 Oct 2026),
across PRs #1804, #1805 and #1806. Measured at 1440x1000, the thread ends up
with 78% of the panel height and the header with 56px.

| Was | Is |
|---|---|
| Clear history in the chat body under a hero | small text button beside the × |
| PDF / Word as a button row under each reply | two 24px icons to the right of the bubble |
| Context log as a 260px sidebar | accordion at the panel foot, closed, opening upward |
| Model and Data window on four lines | one line, detail in `title` tooltips |
| Attach and Send in a row beside the box | stacked column, attach above Send |
| Assistant avatar as a black dot | the same filled circle holding a robot glyph |

Four things to know before changing it:

- **`.btn` is already a pill** (`border-radius: var(--r-pill)`), and `.btn-icon`
  / `.btn-icon-sm` are already pill icon buttons. Send looked like a slab
  because a flex row with an 80px textarea stretched it; the fix is
  `align-items: flex-end` and a column, not a new class. Two inline
  `borderRadius: var(--r-pill)` overrides on `.btn` survive in the send row
  from a pass that did not check — they are redundant, not harmful.
- **The export buttons carry icons, not "PDF" / "DOC" labels.** The words cost
  68px of width each against 24px, and that width comes off the message. They
  stay visible rather than hiding behind hover: once they are icons there is no
  height to save, and a download you have to discover is one nobody uses.
- **The avatar keeps its filled circle.** A bare glyph on the panel background
  reads as a stray icon rather than the speaker.
- **The DeepSeek hint stays on screen** while every other model hint moved into
  a `title`. It says this client's pulled data leaves for a third party, which
  should not need a hover to find.

Icons follow one house style, set by `ClientTopBar`: 24x24 viewBox,
`fill="none" stroke="currentColor" strokeWidth="2"`, round caps. `BotGlyph` and
`FileIcon` in `ClientChatPage` match it. There is no shared icon module yet; if
a fifth is needed, make one.

Two traps that cost time in this area, both in the checks rather than the code:

- **`.caption` uppercases its text**, so a test matching a rendered string
  needs a case-insensitive regex. This produced a false pass and then a false
  failure on the DeepSeek warning.
- **A `<select>`'s `innerText` includes all its `<option>` labels.** A regex
  looking for "DeepSeek" in the controls row passed whether or not the warning
  was rendering. Scope such a check to the element that holds the message.

### Money carries the currency the data reported (29 Oct 2026)

Measure, and the client's own Data page, formatted revenue as
`'£' + n.toLocaleString('en-GB')`. Right for a UK store, silently wrong for
Architecture Tours, which bills in USD and had its dollars labelled as
sterling. **A wrong symbol is worse than no symbol: the number reads as a
fact.**

How it works now:

- `shopify.js` and `woocommerce.js` report `summary.currency`, read off the
  orders they already fetch. Shopify needed `currency` adding to the `fields`
  list — same request, no new scope.
- `services/ecomCurrency.js` → `agreeCurrency(summaries)` decides what the
  summed revenue is denominated in. **One currency only when every store
  agrees.** `/sales-traffic` sums revenue with no FX conversion, so a client
  whose stores bill in different currencies has a total that is not money in
  any currency: it comes back with no currency and a note saying so, never
  stamped with whichever store answered first. Junk (`''`, `'£'`, `'pounds'`,
  a number) is treated as no information, not as a currency — Woo returns a
  blank string for a store that was never configured.
- `/sales-traffic/:id` returns `currency` beside `kpis`.
- `utils/money.js` → `formatMoney(amount, currency)` is the only place that
  turns an amount into text. **No currency means no symbol**, not a fallback
  to sterling. A currency with no symbol in its table (CHF, SEK) gets its ISO
  code via `Intl` rather than a guess.

Guards: `tests/ecom-currency.test.js` (backend, its own CI step) and
`tests/money.test.mjs` (frontend). Both were mutation-tested — make
`agreeCurrency` pick the first of several currencies and two checks go red.

**The currency comes from the client, then the stores** (29 Oct 2026, fixing a
regression from the morning). Making the connectors report their own currency
fixed Architecture Tours showing USD as sterling, and introduced a worse
failure at the other end: `kpis.revenue` is set from GA4 **whether or not an
ecommerce connector reported**, but the currency was only resolved inside the
ecom block. A client with GA4 revenue and no working store connector went from
a wrong symbol to no symbol at all — which is what Falcon showed.

`resolveCurrency(clientCurrency, summaries)` in `services/ecomCurrency.js`, and
the resolve now runs **outside** the ecom block:

1. `clients.reporting_currency` (migration `216`, set in Setup) wins. Currency
   is a property of the client, not of whichever connector answered: six stores
   can report in one currency and the account lead knows which.
2. Otherwise whatever the stores agree on.
3. Otherwise nothing, shown unlabelled. Never a guessed pound sign.

**A stated currency does not silence disagreeing stores.** Revenue is summed
across them with no conversion, so stamping one currency on that total is
arithmetic that is simply wrong; the note says the figure is not a true total
rather than letting the label imply a conversion nobody performed. That case
was a bug in the first version of this fix, caught by its own test.

**Ad spend and postcode revenue carry their currency too** (29 Oct 2026), which
clears the last two hardcoded `£` in reporting UI.

*Ad spend* — `services/adsCurrency.js` → `summariseAdsCurrency(clientCurrency,
googleEntries, metaEntries)`, called by `/connectors/client/:id/ads-data`, which
now returns `currency: { google, meta, blended }`, each `{ currency, note }`. It
delegates to the same `resolveCurrency`, so the Paid page and the Dashboard
cannot drift apart on the rule.

The Paid page adds spend up at three levels and each needs its own answer:
Each account on its own (always exact — `entry.data.currency`), a per-platform
"All Countries — Combined" total, and a blended Google + Meta figure. **A UK
plus US Google Ads pair is an ordinary setup**, so the cross-currency sum is
the normal case here, not an edge: the blended total is resolved over both
platforms together rather than inherited from either, because Google in GBP
plus Meta in USD is a disagreement that only appears once they are added.

A failed account contributes neither spend nor currency — the page filters
errors out before summing, so counting its currency would invent a
disagreement that is not in the figure.

*Postcode revenue* — `fetchCustomerPostcodes` on both store connectors now
returns **`{ customers, currency }`** rather than the bare array. Returning the
array again would not throw: `walked.customers` would be undefined and the
distribution would silently read zero, so `tests/postcode-currency.test.js`
guards the shape. The currency is read **before** the postcode filter, because
a store whose orders carry no postcodes still bills in a currency.

Migration `217` caches it on `audience_postcode_cache`, since the distribution
is cached for 24 hours and an uncached currency would leave a cache hit
unlabelled. The client's `reporting_currency` is still applied **at read time**,
so setting it in Setup labels the panel without waiting out the cache.

**`AudiencesPanel` reads `distribution.note` as "no store is connected"** and
hides the whole section when it is set. The currency note therefore travels as
`currency_note`. Putting it in `note` would make the panel vanish.

Everything else matching `£` in the frontend is marketing copy, the design-system
demo, or proposals, which carry their own explicit symbol. `MethodsPanel`'s
"Fixed per market, never converted: £2,500 and $2,500 are different prices on
purpose" is deliberate — do not "fix" it into a conversion.

### The Reports tab's layout (29 Oct 2026)

Setup first, history last: **Weekly and Monthly side by side, then Recent
reports underneath**. Recent reports used to sit on top, and its empty state
read "use the buttons above" while the buttons were below it. Moving the card
made that sentence true.

Three things hold the layout together, and all three are invisible to lint,
the tests and the build:

- **No `alignItems` override on the grid.** `.grid` already stretches its
  items, so both boxes take the taller one's height. An explicit
  `alignItems: 'start'` was what left Weekly short, and putting it back drops
  the boxes to 425px against 618px.
- **Each card is a flex column**, and its action row carries
  `marginTop: 'auto'`. Equal height alone is not enough: without the auto
  margin the shorter box's buttons float mid-card and the two rows sit 193px
  apart.
- **Both Save buttons say "Save changes", not "Save weekly".** Both boxes edit
  one `client` state object and `handleSave` PUTs all of it, so either button
  saves whatever is unsaved on the tab. A per-section label would be a lie.
  The drive script asserts this: editing weekly, saving from Monthly, and
  checking the PUT body still carries the weekly edit.

**Hold reports for review is one flag covering both**, and it lives under the
two cards rather than inside either. It shipped inside the Monthly card,
directly above "This month's focus", which really is monthly only — so a
setting that also governs the weekly report read as a monthly one. Nothing
failed; it just said the wrong thing, which is this screen's whole failure
mode. It carries its own Save, because moving it away from the two cards left
it with no button beside it.

`tests/` cannot see any of it, so the guard is a browser drive script. Until
23 November this paragraph claimed one existed and none did: the rules above
were written down and unguarded for three weeks. `drives/drive-reports-tab.mjs`
is it now — 12 assertions, mutation-tested four ways — and it covers the save
rule as well, by editing a weekly field, saving from the Monthly card, and
checking the PUT still carries both that edit and the hold flag.

### A report is editable, and the editable thing is the sections array (23 Nov 2026)

`/clients/:id/reports/:reportId` is the report itself: read it, add what it is
missing, send it. The review email links there. It used to link to
`/clients/:id/dashboard/reports`, the schedule configuration screen, where the
only action on a report row is Delete, while the email said "read it, add
anything it is missing, and send it from the Reports page".

**Edit the sections array, never `html_content`.** A report is an ordered array
of typed sections and that one array drives both renderers —
`pdfService.renderResolvedSection` for the A4 PDF, `emailService.renderEmailSection`
for the email body. Edit the structure and both agree. Edit the rendered HTML
and you have hand-written markup in a client email with **no sanitiser
installed anywhere in this project**, plus an attachment still saying the old
thing. Both renderers escape every field, so at the sections layer it is plain
text in, escaped out.

Four things about the storage, each of which cost something to work out:

- `summary.sections` is the generated original and is **never overwritten**.
  `edited_sections` is the human version, `NULL` when untouched. Both are kept
  because the only way to answer "did we change this before it went out, and to
  what" afterwards is to still have both.
- **Saving rebuilds `html_content` and the PDF**, because the PDF is built at
  generation time. Without that, an edit sends edited prose with an unedited
  attachment — the one failure here a client notices and nobody internally
  does.
- The rebuilt PDF goes to a **new filename** and the row is pointed at it in
  the same statement that stores the edits. Overwriting in place left a window
  — render succeeds, database write fails — where the file was the edited
  report and the row said it was unedited. Anything linking to a report's PDF
  must read `pdf_path`, not build `report-<id>.pdf` from the id.
- A **renumbered** metric cell loses its `delta`, `deltaDirection` and
  `previous`; a **relabelled** one keeps them. Nothing recomputes a comparison,
  so keeping it produced "9,000 / up 8.2% / vs 11,534".

`generateMonthlyReport` and `generateWeeklyReport` in `reportService.js` are
**dead code** — nothing calls them, they are not exported, every live report
goes through `generateTemplatedReport`. They carry their own PDF and email
paths, so read them as live and you will draw the wrong conclusions about how a
report is built.

**The guard is a browser drive script**, `tests/browser/report.mjs`, in
`npm run test:browser`. Three defects in that screen passed `vite build` and
the lint and were only visible once something rendered it: a revert control
positioned on top of the neighbouring metric cell, a sentence inside a metric
cell that doubled its height and shoved the grid around, and an edited-state
marker drawn as the same yellow rule a comment carries. Two notes for writing
one of these in this container: pass
`PW_CHROMIUM=/opt/pw-browsers/chromium`, because the project's pinned
Playwright does not match the preinstalled browser; and **Playwright matches
the last registered route first**, so a `**/api/**` catch-all registered after
the specific stubs silently swallows them and the page renders its
nothing-to-edit state instead.

### The Strategist has a memory now (29 Oct 2026)

It did not before, and that was the whole problem. Migration `041` said the
next briefing would "ground recommendations in what was actually actioned vs
ignored"; `140` said it would "grade follow-through". Neither wired it up, so
every briefing re-derived the account from nothing: it could not say an item
had been open three weeks, could not follow up on something you fixed, and
wrote the same 24 sections every Monday. **A weekly document that never varies
is one you stop opening.** Length was the symptom; sameness was the disease.

What changed:

- `services/strategist/queue.js` parses the queue and threads it to the
  previous briefing's open items. The model is handed the open list with
  `[A1]`-style tags and copies a tag verbatim to carry an item forward. An
  invented tag, or a tag used twice, is treated as a **new** item rather than
  attaching one item's history to another's — a quieter failure than a wrong
  age. Tests in `tests/strategist-queue.test.js`, its own CI step.
- `215_strategist_briefing_memory.sql` adds `first_raised_at` (carried across
  briefings, so age survives), `carried_from` (lineage) and `rationale` (why,
  kept apart from what).
- The synthesis prompt is now two sections: **What changed** (four bullets at
  most, one line if nothing did) and **The queue**. The old prompt asked for
  "thorough" twice and "in real depth" once across 24 sections, and the model
  was obeying. The pillar prompts shrank from five sections to two plus
  recommendations: they are evidence read on demand, not the briefing.
- The queue is the synthesis's alone. Pillar recommendations stay on their
  sections rather than merging in — two lists of the same work is how six
  items ended up saying one thing.

On screen: What changed leads, then the queue with an age badge past seven days
(not before: the badge exists to make a stale item uncomfortable, and nothing
is uncomfortable on its first morning), each item's reasoning folded behind a
`?`. The four pillar boxes, three of which read "no data", are behind one
**Evidence** line. The strategy checklist collapsed to one line above it, since
it is quarterly reference and the briefing is the weekly read.

Three traps:

- **The synthesis markdown is cut at the queue heading before rendering.** The
  queue renders below as tickable rows, so printing the markdown whole shows
  every item twice. If the model omits the heading, the whole thing renders
  rather than nothing.
- **One level of disclosure inside Evidence, not two.** The first pass kept the
  per-pillar accordions inside it, which meant two clicks to read one
  paragraph, three of the four being pillars with nothing to say. Pillars that
  reported render straight out; the silent ones are named in a line.
- **`loadOpenItems` runs before the new briefing's row is inserted**, or the
  briefing would find itself as the "previous" one.

### Which clients are slipping (29 Oct 2026)

The per-client queue answers "what is open for Falcon". The question an agency
owner has on a Monday is "which of my fourteen clients has something on fire",
and no per-client screen answers that however well it is placed. The Clients
page's **Needs attention** tile does.

`services/strategist/attention.js` → `summariseAttention(rows)` ranks every
client with open crucial items, worst first. `/dashboard` returns it as
`attention: { clients, stale, total, stale_days }`.

Four rules, each there because the alternative makes the number meaningless:

- **Only crucial items count.** Crucial means it moves the needle in the next
  30 days. Letting nice-to-haves raise the alarm would make the alarm useless
  within a month, which is how a "needs attention" number becomes one nobody
  looks at.
- **Stale is 14 days**, deliberately longer than the panel's own seven-day age
  badge. The badge nudges while you are already looking at that client; this
  interrupts across all of them, and an interruption has to earn itself.
- **Worst first means oldest first**, then most items. One item open 30 days
  beats four raised yesterday: age is the signal that something is being
  avoided rather than worked.
- **An unknown age is never stale.** (Belt and braces rather than load-bearing:
  `null >= 14` is already false, so a mutation removing the explicit check does
  not change behaviour and the test cannot tell them apart. The check documents
  the intent.)

An expired token still outranks everything, because it blocks every number
downstream of it. The tile links to the worst client rather than a list: a tile
that names a problem and then makes you find it is half a tile.

**Ages only accumulate from the first briefing generated after `215` shipped.**
Existing items were backfilled to their `created_at`, so historic briefings read
honestly, but nothing has been *carried* yet. For the first week or two the tile
will look quiet, and that is the data being young rather than an all-clear.

### The queue is the panel's second view (29 Oct 2026)

The analyst panel has **Chat** and **Queue**, a segmented pair in its header.
The conversation is where you ask; the queue is what is already on your list.
Both are scoped by the section you are standing in, so the switch is cheap and
neither needs its own icon in a bar that already has three.

**This was undone the same day — the section below is kept as the record of
why, not as a description of the panel.** I argued for a separate icon, was
overruled, and agreed the call had merit I had undervalued. We were both wrong
in the same direction: the question was never which chrome the queue should
wear but whether it should exist in two places at all. Shown the result, the
account lead could not say what the queue tab was. One list with two homes has
an identity in neither. The queue lives on the Strategist now and the analyst
is a chat again.

- `GET /strategist/clients/:id/queue` returns open items from the latest
  completed briefing only. Not "list briefings then fetch the newest": the
  panel needs this on every page and cannot afford two round trips, nor the
  synthesis and pillar analyses that make up the bulk of that payload.
- **A pillar persona sees its own items plus `cross`.** An account-wide item is
  relevant to every section by definition. The general `analyst` persona sees
  everything.
- **The count of what the scoping hid is shown**, with a button to reveal it.
  Without that, a short list on Paid reads as "the account is quiet" when it is
  only this pillar that is.
- **Ticking writes to `PATCH /strategist/briefing-actions/:id`**, the same
  endpoint the Strategy tab uses, so the two never disagree. The item then
  leaves the list: the panel is a working list, and a ticked item belongs in
  the briefing's history rather than in your way.
- **The chat stays mounted while the queue shows**, hidden rather than
  unmounted, so switching views does not throw away a half-typed question.
  Mutation-tested: unmount it and the half-typed-question check fails.
- Reopening the panel lands on Chat. The queue is a glance; the chat is where
  you were working.

The reasoning sits with each item here rather than behind a `?` as it does on
the Strategy tab: the panel is a glance, and a glance that needs a click is not
one.

### The Monday email sends what the platform shows (29 Oct 2026)

Three things were wrong with the weekly cron, and all three were silent:

- **It generated `strategistReport`**, the older ads-only write-up, while the
  Strategy tab showed the cross-PESO briefing. The panel's own copy said
  "emailed to you every Monday" about a document nothing emailed.
- **It selected only clients with an active `meta_ads` or `google_ads`
  connector**, left over from when the briefing was ads-only. A client on GA4
  and Shopify alone got no Monday email and nothing said so.
- **It never read `strategist_active`**, so the "Weekly email" checkbox on the
  Strategy tab did nothing. Unticking it still sent the email.

All three are fixed and guarded by `tests/strategist-weekly.test.js`, which
reads the cron's own source. Blunt, but it is the only thing that fails when
someone reintroduces the ads-only filter, and all three rules were
mutation-tested.

The email now carries the synthesis (What changed, then the queue) with the
open items as the punchlist above it, ages included past seven days. Ticked
items are left out: they are history, not Monday's work. The link goes to
`?tab=strategy`, since `/ads?tab=strategist` no longer exists.

`strategistReport` itself stays — `adAudit.js` and `routes/strategist.js` still
use it. Only the scheduler stopped.

### Two AI conversations, and which is which

There are now two per client, and the names have to carry the difference:

| | Where | What it reads | What it can do |
|---|---|---|---|
| **Ask about this briefing** | Strategy tab | the briefing in front of you | push notes into the next one |
| **Analyst** | the chat bubble, any page | live data for the section you are on | the pillar action tools |

The Strategy tab's chat was "Ask the strategist", which said nothing about the
difference. It now names itself and points at the analyst for live numbers.

**`.caption` uppercases its text.** This has now caught three browser checks,
twice on the same day, including one written hours after this line was added:
`innerText` reports the CSS-transformed text, so a case-sensitive regex against
a rendered caption or section heading always fails. **Match case-insensitively
by default** in a drive script; it costs nothing when the text is not
transformed.

### Measure on each PESO page (29 Oct 2026)

Each pillar page now opens with what that pillar actually drove, and its share
of the account. `components/PillarMeasure.jsx`, on all four.

**Not the whole Measure panel four times.** That would put refund rate and top
products on the PR page, which is noise wearing the costume of data. The pillar
version is the three headline numbers — revenue, orders, sessions — filtered to
that pillar's GA4 channels.

**The share is the frame.** "Paid drove 2,000 sessions" says nothing on its
own; "20% of the account" is the judgement. That was the comparison frame this
work was waiting on, and it is the same question on all four pages, which is
what makes them comparable.

**The data was already being fetched and thrown away.** `salesTraffic` asks GA4
for sessions, users, transactions and revenue grouped by
`sessionDefaultChannelGroup`, then built `channels` from sessions alone. Keeping
the other two cost nothing — no extra call, no new scope — and is why a pillar
page can now say what its channels earned rather than only how many visits they
brought.

`services/channelPillars.js` holds the mapping, guarded by
`tests/channel-pillars.test.js` with its own CI step:

| Pillar | GA4 channels |
|---|---|
| Paid | Paid Search, Paid Social, Paid Shopping, Paid Video, Paid Other, Display, Cross-network |
| Owned | Organic Search, Organic Shopping |
| Shared | Organic Social, Organic Video |
| Earned | Referral |

**Direct is deliberately unmapped**, along with Email, Affiliates and
Unassigned. Direct is returning customers, bookmarks, dark social and
everything GA4 could not attribute; counting it as Earned would flatter PR with
traffic it may have had nothing to do with.

Two rules that are easy to get wrong and were mutation-tested:

- **A share is of the account, not of the mapped subset.** Unmapped channels
  still count toward the total, so a pillar sitting next to a large Direct
  number reads small, because it is. Share-of-mapped would have read Paid at
  29% instead of 20%.
- **A channel that stops matching fails downward and silently.** If GA4 renames
  one, its traffic drops out of its pillar and the pillar reads smaller than it
  is, with nothing on screen to say so. Matching is on a normalised key, and
  the test names every current GA4 channel.

No sessions at all gives a `null` share rather than 0%: with no account to be a
share of, 0% is a claim the data does not support.

### The Strategist: the queue is the product (29 Oct 2026)

**Read this before touching the Strategist, and before redesigning any page
whose content comes out of an LLM.** It is the record of getting the same
thing wrong three times.

The page was redesigned twice in one day. Both times the diagnosis was layout:
sixteen controls above the first sentence, configuration holding the top third,
a left rail spending a third of the width on something you pick weekly. Both
times the fix was real and the page still failed, because the account lead's
actual complaint was never about where the controls were:

> the strategy briefing is so long and dense text. im never going to read this.

**The page was a reader for a document nobody reads.** No arrangement of a
reader fixes that. The cause was one contradiction in `briefing.js`, which had
survived both redesigns because neither looked at the generator:

| | said |
|---|---|
| `SYSTEM` (above both passes) | "Depth is welcome and expected, this is a proper strategic review, not a one-line summary." |
| the synthesis prompt | "At most four bullets, and fewer is better... Nothing else." |
| the pillar prompt | "short and specific... Length is not a measure of usefulness here." |

A model handed both splits the difference. The user prompts were tightened
twice and lost twice, silently, to a system prompt nobody re-read. **When an
LLM feature's output is the wrong shape, read the system prompt before you move
a single div.**

`SYSTEM` now makes brevity the instruction, names the banned moves
(throat-clearing, "it is worth noting", closing summaries that repeat the
above) and says outright that length is never evidence of rigour. "What
changed" is capped at three one-line bullets. The pillar prompt is told where
its paragraph is shown, which is folded under a queue item rather than as a
section of a report.

**The page is now two things: what changed, and what is now yours to do.**

| Gone | Why |
|---|---|
| The pillar filter | It used the tab component, so it read as navigation and instead silently shortened a list. Every row carries its own pillar chip, which is what made the filter unnecessary. |
| The "Evidence" section | A one-word label with no object, sitting apart from the items it was evidence for. It is now under each item: rationale, then that pillar's analysis. |
| Four "no data this period" boxes | A finding the queue already carries. One line now names the silent pillars, which is worth knowing because a quiet pillar is usually a broken connector. |
| The `h2` and its blurb | The tab says Strategist. A page that repeats its own tab spends its first line saying where you are. |
| The settings strip | See the drawer, below. |

Measured: **four chrome controls on arrival** (the Briefing/Ask toggle,
Generate, the cog), against sixteen above the fold before. The rest are the
queue rows themselves, which are the content.
`drive28.mjs` counts the two separately, because a checkbox per queue item is
the page working and conflating the two hides the number that matters.

**The queue has one home.** It was also a tab inside the analyst panel, and the
account lead could not say what it was. Two homes for one list is not
redundancy, it is two half-identities: a strategist's output wearing the
analyst's chrome is unnameable. `AnalystQueue.jsx` is deleted and the analyst
is a chat again. `GET /strategist/clients/:id/queue` stays as the cheapest read
of "what is open on this client", with nothing in the frontend calling it.

**Three inputs looked alike and differed only by when the answer lands.** That
is now said out loud, and they are physically apart:

| | Runs | Lands |
|---|---|---|
| Generate briefing | now | two minutes |
| Ask about this briefing | now | changes nothing |
| Steer the next briefing (in the drawer) | next generation | next Monday |

#### The side drawer, a house pattern

`.side-drawer` in `index.css`, with `.side-drawer-scrim`, `.side-drawer-head`,
`.side-drawer-body` and `.drawer-group`. **Reach for it when a page has a
second audience: the person configuring the thing rather than the person
reading it.** Settings, archives, exports.

Two deliberate differences from `.analyst-panel`, which proved the shape:

- **It takes a scrim.** The analyst deliberately has none, because you are
  reading the page behind it while you ask. You are not, while you set
  recipients.
- **Its body scrolls.** A settings list grows; a chat thread does not.

Each `.drawer-group` names one concern. The strip this replaced put the email
toggle, the period and the recipients in one unlabelled row, so three unrelated
settings read as one setting with three parts.

#### What belongs in a drawer, and what does not (29 Oct 2026)

The account lead asked whether Paid's playbook should be a drawer with
"reference on the left, functions on the right". The answer sharpened the
pattern, so the rule is written here rather than rediscovered:

> **A drawer is for reading and choosing. Anything you would deep link to, or
> spend more than a minute inside, is a page.**

Three consequences, each a thing that was nearly built wrong:

- **One drawer, one job.** The Strategist's drawer earns two columns because
  both halves belong to the same object: asking about the briefing, and
  configuring it. Reference on one side and a tool shelf on the other have no
  relationship, and they put "where does this live" back to three answers.
  `.side-drawer-split` is `1.15fr 1fr` of 1000px, about 530 and 460, which is
  also too narrow for a three-column funnel diagram.
- **Quick reference is a different artefact from the reference.** The Google
  Ads playbook is a funnel diagram you study. Moved into a drawer unchanged it
  would be harder to read than the accordion it replaced. `GoogleAdsPlaybook`
  keeps the diagram and lives in Guide; `GoogleAdsPlaybookQuick` is four rows
  that open one at a time, over the same `LAYERS` data, for answering "what
  should PMax exclude" mid-task.
- **Editing is not choosing.** `AudiencesPanel` (504 lines) and
  `ICPIntelligencePanel` (201) manage standing client data, so they are a tab.
  *Picking* a saved audience while writing a brief is the drawer case.

`SideDrawer` in `components/ui/SideDrawer.jsx` is the one definition now.
Children render whether or not it is open, because it slides out rather than
vanishing and an emptied panel sliding away reads as a glitch; a caller with
something expensive inside gates it on `open` itself, as the Strategist does
with its chat.

#### Paid: Measure is the page, Build is the Produce shape (29 Oct 2026)

Paid had Health (holding Measure, Competitors and Playbook) and Build (the
five-step pipeline, with Audiences and Resize in an accordion of "tools").
Everyone opened Measure. A tab whose only job is to hold the tab you wanted is
a tax, so Health is gone and **Measure is the landing**.

The redesign's organising question was "is this a stage of making an ad?".
**The answers still hold; the chrome they describe does not — every tab below
is a row in Paid's section panel now (§5).**

| Was | Is | Because |
|---|---|---|
| Health → Measure | the Measure tab | it is the page, not a thing inside one |
| Health → Competitors | Build → Competitors | research that feeds a brief |
| Health → Playbook | the ⋮ drawer, full diagram in Guide | reference, not a section |
| Build → Audiences (accordion) | Build → Audiences (tab) | standing data, never a step |
| Build → Resize (accordion) | a row of its own again (31 Oct) | see the correction below |
| nothing | Build → Creative | removed again 31 Oct — see below |

**Build takes Produce's shape**: the guided route first (Make a batch), then
the things that are not steps as peer tabs. That answers the complaint wizards
earn — useful until you want one section — without duplicating each step as
its own tab.

**The creative library did not exist**, so one was built: `GET
/ad-creatives/clients/:id/library` and `PaidLibraryPanel`, with Resize
starting from a library item.

> **Superseded 31 Oct 2026.** Daniel asked for the library to be removed, and
> it is gone along with its endpoint — finished creative is reachable from the
> batch that made it and from the Launch export (§ Paid, third pass). Resize
> has its own row again and takes an upload. The reasoning above was sound and
> the account lead's preference beat it, which is the right order.
>
> The one thing to keep from it: the resize endpoint resolves creative by
> **id, never a URL**, because taking a URL from the client would be an open
> proxy pointed wherever the caller fancied. That branch survives even though
> nothing in the UI reaches it today.

Research reaches the brief now. `briefSeedFor` in `utils/competitorBrief.js`
turns a competitor run into brief text, and the button does not render when
the pull found nothing: a header plus an instruction reads as research that
was never done.

**Old links.** `resolvePaidTab` in `utils/paidTabs.js` is the redirect table
for `health`, `performance`, `playbook`, `resize`, `pipeline` and `creative`.
A deep link that lands nowhere is the quietest breakage there is, because
whoever follows it assumes the feature was removed. `?tab=playbook` opens the
drawer rather than only landing on Measure, for the same reason.

#### The Authority numbers stopped being typed (30 Oct 2026)

Three figures on Owned → Authority were copied by hand every month, and a cron
emailed a reminder to go and do it: **one email per client**, so twelve
identical messages at 08:00 on the same morning, because every client runs on
day 1. That screenshot is what prompted this.

**Referring domains was never missing.** `dfs_backlinks_summary.referring_domains_total`
has been filled for every active client every three days since the DataForSEO
Backlinks API came off its $100/mo commitment on 1 July 2026. SeoDrift reads
it. The Dashboard reads it. The Backlinks panel on the same SEO page displays
it. The Authority panel did not, so the account lead typed a monthly figure
that sat in the same database, ten times fresher, a few hundred pixels away.
**Before building an integration, check whether the number is already there.**

**Moz DA** is now one Moz API call per client per month. The free tier is 50
rows and a row is one site, so twelve clients use twelve. Two properties of
that tier shape `connectors/moz.js`: batching twenty-five sites still spends
twenty-five rows and lets one bad domain fail the whole call, so it fetches one
at a time; and the free limit is about one request per ten seconds, so
`seoAuthority.MOZ_GAP_MS` is 11s and the sweep takes two minutes.

**Use the JSON-RPC API, not the REST one.** The first build of this connector
targeted `lsapi.seomoz.com/v2/url_metrics` with an Access ID and Secret Key
over HTTP Basic, which is what most third-party guides still show. Moz calls
that pair a **legacy credential** and issues a single API token instead:

```
POST https://api.moz.com/jsonrpc
x-moz-token: <token>
{ jsonrpc: '2.0', id, method: 'data.site.metrics.fetch',
  params: { data: { site_query: { query: '<host>', scope: 'domain' } } } }
→ { result: { site_metrics: { domain_authority, page_authority, … } } }
```

**JSON-RPC reports failure at HTTP 200**, in an `error` member of the body. A
client that only checks the status code turns "your token is wrong" into "Moz
returned no metrics", which sends whoever is debugging it to the wrong place.
`call()` raises on `error` explicitly.

moz.com is blocked by the session network policy, so none of this could be
read from Moz's own docs. It was pieced together from a working client and
cross-checked against two independent write-ups, then pinned by tests that
assert the header, the method name, the scope and the normalised query.

**Confirmed working on the live platform on 30 Oct 2026**, with a real token
through the Settings → Connections → Moz **Test** button, which spends one row
and reads a DA back. The shape above is right; treat it as settled rather than
re-deriving it.

**Semrush Authority Score is retired, not dropped.** It measures what DA
measures from another vendor, so collecting both was typing two numbers that
move together. The input is gone; the column stays so the existing trend is
still readable.

The reminder email and its cron are gone with them. A reminder to do work that
no longer exists is worse than no reminder, because it trains you to filter
the sender.

**The rule the whole thing rests on:** a fetch that fails must never blank a
number that is already there. These figures go into a client's monthly report,
so a month that silently loses its DA because Moz was down on the 1st is a gap
in a document that goes to a client. The upsert COALESCEs every metric against
what the row already holds, and a run that fetched nothing writes no row at
all. That is a SQL claim, so it is guarded in `tests/seo-authority.db.test.js`
against a real Postgres rather than asserted about a query string.

Provenance is recorded per metric (`moz_da_source`, `referring_domains_source`)
and shown on the page, because the moment a page starts displaying where a
number came from, every historical row silently reads as API-sourced unless
the migration says otherwise. 219 backfills them as `manual`.

#### Running a .db test in a cloud session (30 Oct 2026)

Postgres is installed in these sessions but `pg_ctl` refuses to run as root.

The bootstrap problem this section used to describe is fixed (3 December 2026):
`001_initial_schema.sql` guards its `schema_migrations` statement, so the runner
now builds all 268 migrations from an empty database in one command. The
`DROP TABLE` / hand-apply / insert-the-marker-row steps that were here are gone.

What works:

```sh
mkdir -p /tmp/pgdata && chown postgres:postgres /tmp/pgdata
su postgres -c "/usr/lib/postgresql/16/bin/initdb -D /tmp/pgdata -U postgres"
su postgres -c "/usr/lib/postgresql/16/bin/pg_ctl -D /tmp/pgdata \
  -o \"-k /tmp -p 55434 -c listen_addresses=''\" -l /tmp/pg.log start"
psql -h /tmp -p 55434 -U postgres -c "CREATE DATABASE omi"
DB_HOST=/tmp DB_PORT=55434 DB_NAME=omi DB_USER=postgres node migrations/run.js
```

`clients.slug` is NOT NULL, which every fixture has to supply.

Two things that cost time on the second use of this recipe. `initdb` refuses a
non-empty `/tmp/pgdata`, so within one session you **start the existing cluster
rather than re-running the recipe** — the schema is already in it. And a
Postgres started from a backgrounded Bash tool call dies when that call is
reaped, so start it with `run_in_background: true` and a long timeout, or it
will be gone by the next command and the error will look like a code problem.

`backend/tests/press-attribution.db.test.js` is the worked example: two
clients, two overlapping campaigns, and a fixture built so that a join which
forgets to scope by client produces a visibly wrong answer rather than the
right one by luck.

#### A check scoped to the page passes on another section's state (30 Oct 2026)

Swapping Paid's "Show campaigns" button for a `+`/`−` before the label, the
check read `document.querySelectorAll('.ad-acct-detail table').length`. That is
never zero on this page: an account that is the only one on its platform opens
by default, and Meta has one. So "expanding reveals the campaign table" passed
whether or not the section under test expanded, and "clicking the label closes
it again" failed on correct code.

**A check on a toggle belongs inside the thing being toggled.** The fix scopes
the locator to the one section. This is the same family as the earlier
`?tab=setup` mistake: both judged something that was never drawn.

#### Worked examples, one per pillar (30 Oct 2026)

Paid had a worked example since October: a real batch drawn from the client's
own profile, badged "Example", so a brand-new client has something that runs
through every Build step and can be shown to a client. Shared, Earned and
Owned had nothing, so a newly set-up client opened three empty pages and had
to imagine what each produced.

`services/workedExamples.js` is the orchestration, `218_worked_examples.sql`
adds `is_example` to `social_batches`, `content_drafts` and
`pr_press_releases`, and `WorkedExamplesPanel` is the button, on Setup.

Three rules it follows, each the reason a line of code looks the way it does:

- **Idempotent.** The account lead cannot tell by looking whether the button
  has been pressed, so a second press must cost nothing. Every pillar checks
  for an existing example before making one.
- **Badged, always.** An example that cannot be told apart from real work is
  worse than no example, because somebody eventually sends it to a client.
  Every list that shows one carries the chip.
- **Never silent about failure.** One pillar failing neither stops the others
  nor gets folded into a success message. Each returns its own status and the
  panel shows all four, with the reason.

**The flag is set by updating the row the existing generator wrote**, rather
than threading an `isExample` argument through `social.generateBatch`,
`contentDraft.generateDraft` and the press-release insert. Changing three
every-day code paths to serve a setup button is risk taken in the wrong place.

**Placement is deliberate.** It sits below the readiness checklist because the
examples are only as good as the briefing and brand assets that checklist asks
for. Quick Start, higher up the same page, writes the profile; this reads it.
Run them the other way round and you get four thin examples.

The orchestration takes an injectable `registry`, so the behaviour worth
guarding is testable without a database or four Claude calls. What
`tests/worked-examples.test.js` pins is not what any generator writes; it is
that a second press makes nothing twice and that a failure is reported as one.

#### Paid, second pass: the page the account lead actually read (30 Oct 2026)

Eleven points off the live page the morning after the first pass. Two read as
bugs and were not; the rest were the page failing to say what it meant.

**The £ on a section headed "US" is correct.** `formatMoney` never defaults to
a pound sign (a null currency gives a bare number), so a symbol means the
platform reported that code. `store_label` is free text typed on the connector
and describes targeting; billing currency comes from the ad platform, and an
account can target anywhere while billing in anything. The account's reported
currency now prints beside its label, which is the difference between a
wrong-looking number and an explained one.

**The two revenue figures are different systems, not a disagreement.** The
contribution panel is GA4 store revenue attributed last-click; the ad sections
are each platform's own conversion value, including view-through, over a
longer window. On Falcon that is 7,645 against 8,540, with Google alone
claiming 12% more than GA4 attributes to all paid combined. Both are right.
The page now says so above the numbers, once.

**Leading with revenue exposed a platform-wide clipping bug.** `.ds-stat__value`
renders at 40px in a column that can be 150px wide, with no overflow handling.
"£4,800.00" is about 216px, so it was drawn as "£4,800." with the pence cut
off by the tile edge. It had been there all along and nobody saw it while
spend, the smaller number, led every strip. `valueSizeClass` in
`utils/statValue.js` picks a size bucket from the string's length, because CSS
cannot measure it. **A clipped figure is worse than a small one: it reads as a
different, smaller number and nothing says it was cut.**

The rest, and the rule each one came from:

| Change | The rule |
|---|---|
| Ad sections collapse, summary always visible | a collapsed section that hides its own summary is a page that starts empty |
| Each currency note printed once per page | a sentence repeated three inches below itself reads as two warnings |
| ⋮ became a **Playbook** button | a kebab means "several things"; exactly one lives behind this |
| "Make a batch" became "Batch" | the other sub-tabs are nouns |
| The brief form **is** the Brief step | the page said "tell Claude what you want" and gave you nowhere to type |
| The mode switch moved below the brief, renamed "Output" | two full-width pills above the field made a refinement the loudest thing on the page, and "Batch" already named the tab |
| Hand-off buttons gone from every Paid step | the step rail navigates; a second control doing the same thing is a second thing to read |
| `NoBriefYet` on steps with no batch | "pick one on the Brief step" implies briefs exist and you failed to choose |

Steps stay **clickable** without a brief, by the account lead's call: a greyed
rail reads as broken software, and you would have no way to see what a later
step does before committing to a brief.

`PipelineStep` keeps `onNext` because Organic and Shared still pass it. Paid
dropping its hand-offs is not a reason to change pages nobody has reviewed.

#### Paid, third pass: the ten-item review (31 Oct 2026)

Ten items off a page-by-page read of Paid, plus Setup, SOSTAC and the mobile
view. What is worth carrying forward is mostly not the features.

**The Build pipeline is four steps, not five.** Approve was a three-line
summary and one button between two steps that do real work, and a step
implies a decision it did not have. Minting a client link is a header button
beside Playbook now, and it names the batch it is about to share — which the
step could not, because it shared whatever happened to be selected.

**Draft is editable.** Changing a headline used to mean briefing Claude.
`ConceptEditModal` has plain fields with the refine chat beside them, and
applying a revision fills the fields rather than saving, so you can keep
Claude's headline and your own body.

**The framework chip shows `framework_rationale`.** The generator has written
and stored a per-concept rationale since the feature shipped and the frontend
never displayed it. If a field exists in the schema and nothing renders it,
check whether it is being paid for.

**Launch exports.** It claimed to be "a manual export with the pre-launch
checklist" and had no download. A page that describes a capability it does
not have is worse than an empty one, because people plan around it.

**`show_to_client`** (migration 222) holds a concept back from the approval
link without deleting it. Render shows the count, the approval page filters,
and the export records it.

**The Paid library is gone** and Resize has its own row. Resize only ever
hung off the library, so removing one without rehoming the other would have
made a working tool unreachable.

**Audiences is three screens** (ICP, Segments, Customers), behind one
component with a `view` prop. The one-page version had no question it
answered. Daniel overruled a proposal to fix it in place; the split was the
right call and each screen states its job in a line.

**Competitors buys one answer, not two.** Quick Start asked Claude to name
competitors and kept only the hostnames; the panel asked again on every open
and lost the answer on navigation. `client_competitors` (migration 221) holds
the record and `clients.competitor_domains` is rebuilt from it in the same
transaction, because seven services read that column.

**SOSTAC items carry a `how`** — three or four steps written at tailor time,
riding the generation that already runs. `max_tokens` went 5000 → 8000; at
5000 the reply truncated and the parse threw.

**The phone gets a screen picker,** not a 44px horizontal scroller holding
four of Owned's 29 rows at a time.

#### Four bugs nobody reported (31 Oct 2026)

Each was found while doing something else, and each had been live for a while.

**Every legacy Paid alias was broken.** `resolvePaidTab` was being handed the
tab key from `useScreen`, which maps an unknown slug to the section default
before anything else runs — so the table only ever saw `'measure'` and
matched nothing. `/ads/playbook` showed Measure with no drawer, which is
exactly the silent breakage the table's own comment says it exists to
prevent. Every unit test passed throughout, because they called the table
directly with the alias. **Nothing tested the call site.** There is now a
test that reads it.

**`screenForPath` matched `/settings` literally**, so when Database and Biz
dev became sections of their own every `/database/*` path answered null and
the panel lit Health while the page showed Journalists. Mine, from earlier
the same day. It reads the section's own `leaf` now.

**The report builder printed `£` on all e-commerce revenue** regardless of
the store's currency. Harmless while every shop billed in sterling; the
Stripe connector brought a dollar client, and the figure would have been
wrong by whatever the rate is, in a direction nobody checks.

**The connector credential form silently dropped a field's `hint`.** Found by
writing one. Guidance a form discards is worse than none, because whoever
wrote it believes the user was told.

#### The shape of a test that passes for the wrong reason (31 Oct 2026)

Three in one session, all caught by mutation testing rather than by care.
They share a shape: **the assertion could not have failed.**

- **An `||` with a clause that is always true.** `daily.every(d => …) ||
  daily.length === 1` — the fixture put every charge on one date, so the
  second clause held whatever the first did. Spread the fixture across days
  and drop the escape hatch.
- **A case that never reaches the code it names.** The path-traversal test
  used a url with slashes in the filename, which never matches the route
  pattern at all, so it exercised the regex and said nothing about the
  containment check it claimed to test. Deleting that check kept the test
  green.
- **A measurement that does not mean what it looks like.**
  `getBoundingClientRect()` returns a 16px box for a descendant of a closed
  `<details>`, because content-visibility hides without collapsing. The fold
  assertion would have passed with the fold removed. `checkVisibility()` is
  the one that tells the truth.

The lesson is not "write tests more carefully". It is **mutate the code and
watch the test fail**, every time, because all three of these were written
carefully.

#### Three tooling traps in this container (31 Oct 2026)

- **A python `.replace()` with no assert silently does nothing.** Two
  assertions were added to a test file, the anchor did not match, the file
  was unchanged, and the suite reported green with the new checks never run.
  Every scripted edit needs `assert old in s`.
- **Playwright's `uncheck()` fights a controlled checkbox.** It re-reads the
  state before React has re-rendered, concludes its click failed, and clicks
  again — landing back where it started. Use `click()` and wait.
- **A drive must reset the stub at the start, not the end.** Tidying up at
  the end leaves a mess whenever the drive crashes, and the next run then
  fails for reasons unrelated to the code.

#### Two test-shaped mistakes worth not repeating (30 Oct 2026)

Both nearly banked a green run that proved nothing.

**`>= 0` is not an assertion.** A check written
`check('a step says to write a brief', count >= 0)` passes on zero. So does
`check(..., a === 0 || b > 0)` when `b` is always positive. Both shipped into
drive36's first run and both were rewritten.

**Driving the empty state needs a client that is actually empty.** The first
version pointed at a client with a batch, so the empty state never rendered
and the check judged a page that was never drawn. The stub grew a third
client with connectors and no briefs for exactly this.

#### A combined total of one network (29 Oct 2026)

The Paid page printed "Combined · Google + Meta £2,853.94" directly above
"Google Ads £2,853.94". Both figures were right. The strip tested whether a
Meta account was **connected**, not whether it had **spent**, and Falcon's
Meta account spent nothing.

Now `showCombined` in `utils/adsTotals.js`, tested rather than looked at. The
whole class of bugs on this page has been arithmetic verified by eye.

#### A setState updater does not run when you read it (29 Oct 2026)

Worth the space, because it cost a cycle and it looks correct.

Fixing the cross-client leak in `usePaidPipeline`, I wrote:

```js
let take = false;
setActiveBatchId(cur => { take = fresh || !cur; return take ? real[0].id : cur; });
if (take) { /* fetch that batch's concepts */ }
```

React evaluates an updater **eagerly only while the update queue is empty**.
On first mount the queue is empty, the updater runs, `take` is true, and the
fetch happens. After a client change the reset has already queued an update,
so the updater is deferred, `take` is still `false`, and the batch is selected
with its concepts never fetched: the Draft step read "No brief selected" for a
client that had one.

The fix is a ref alongside the state (`activeIdRef`), read synchronously. The
general rule: **never read a value out of a setState updater and act on it
outside the updater.** It works until something else queues an update first.

It was caught by the drive, not by a test and not by reading it back.

#### The same stale-selection bug, third and fourth instance (29 Oct 2026)

`usePaidPipeline` and `CompetitorAdsPanel` both held
`if (nothing is selected) select the first`, keyed on a client. After a switch
the condition is false, so both went on showing the previous client's work:
Falcon's concepts and Falcon's competitor research under Architourian's name.

That is four components now (StrategistBriefingPanel, SeoDriftPanel, and these
two). I still have not added a lint rule, for the reason recorded earlier: the
shape is legitimate in any component that is not keyed on a client, and a
guard that cries wolf gets suppressed. **Checking it is part of reviewing any
panel that takes a `clientId`.**

#### One client's briefing under another client's name (29 Oct 2026)

**Architourian's Strategist showed Falcon's queue**, word for word, down to
"porcelain enamel cookware".

`selectedId` survived the client change. `loadList` would not replace it
because one was already set (`if (r.length && !selectedId)`), and the effect
that fetches the briefing never re-ran because the id had not changed. The
panel kept rendering a briefing belonging to someone else.

**Nothing leaked.** `/strategist/briefings/:id` calls `assertClientAccess`, so
a viewer scoped to one client gets a 403. The account lead is an admin who can
see both, so the API answered honestly and the frontend filed the answer under
the wrong name. Still the worst kind of wrong, because the page gives you no
reason to doubt it.

Two layers now:

- **The reset.** A client change clears `list`, `selected` and `selectedId`
  before fetching. `loadList(pick)` forces the newest, and uses a functional
  `setSelectedId` updater because on a client change it runs in the same tick
  as the reset, so a `selectedId` read from the closure is still the previous
  client's.
- **The render guard.** `mine` checks `selected.client_id === clientId`, so a
  briefing is only ever drawn on the client it belongs to. With the reset
  deliberately broken, this turns the leak into a loading state.

**The test was worthless until it drove the real control.** The first version
used `page.goto` to change client, which is a full page load: the panel
remounts, its state is destroyed, and the bug cannot happen. **It passed
against the broken code in both directions.** The switcher navigates inside the
router, the panel stays mounted, and the stale id survives, which is how this
reached the live platform in the first place. `drive33.mjs` clicks
`.client-switcher-item`.

**The sweep.** Any `if (!selected) setSelected(list[0])` in a component keyed
on a client is the same bug waiting. Three candidates in `frontend/src`:

| Component | Verdict |
|---|---|
| `StrategistBriefingPanel` | The reported bug. Fixed |
| `organic/SeoDriftPanel` | **Same bug.** A stale drift report stayed on screen under the next client, and Compare sent the previous client's `baseline_id`. Fixed the same way |
| `StrategistPanel` | Imported by nothing — dead since `StrategistBriefingPanel` replaced it — and its loader has no guard, so it never had the bug |

`compareToBaseline` looks its baseline up with `WHERE id = $1 AND client_id =
$2`, so the stale id found nothing rather than another client's snapshot. Both
backends were correctly scoped; both frontends were not. **The per-client
scoping in this codebase is consistent on the server and ad hoc in the
components**, which is the shape of every bug in this section.

**No lint rule for it, deliberately.** A static check for "a client-scoped
component resets its selection" produces false positives on every component
that legitimately holds a selection across a prop change, and a guard that
cries wolf gets suppressed. The guard here is the drive-the-real-switcher
pattern in `drive33.mjs`: copy it when a panel holds a selection.

#### The pillar on a queue item (29 Oct 2026)

Falcon's first real queue came back nine items long with **every row reading
ACCOUNT-WIDE**. The synthesis knows which pillar each item came from, having
just read all four analyses, but the line shape had nowhere to put it, so
`generate`'s `r.pillar || 'cross'` caught everything.

Survivable while a filter sat above the list. Once every row carried its own
chip, the chip was noise.

The line shape is now `[CRUCIAL][PAID][A1] action :: why`. `peelTags` takes the
tags off the front in either order, as a loop rather than a wider regex: a
greedy tag group eats an action that genuinely starts with a bracket
("[Urgent] call the dev") and silently drops those words. No tag still means
`cross`, which is the honest answer for attribution work that no pillar owns,
rather than a guess from the text.

#### The empty queue, and why a prompt is not a guarantee (29 Oct 2026)

The first briefing generated under the tightened prompt came back with **no
queue at all**: one line of prose and "Nothing on the queue from this
briefing", on an account with a dead Pixel and three silent pillars.

The cause was a sentence I wrote the same day. The synthesis prompt said:

> If nothing material changed, write exactly one line saying so and nothing
> else.

**On a first briefing nothing has changed by definition**, so the model wrote
the line and read "nothing else" as the whole output rather than the section.
Five Claude passes, paid and owned recommendations sitting inside the pillar
analyses, and every one of them discarded.

Both halves are fixed:

- **The prompt** scopes that sentence to its section, adds a first-briefing
  branch (nothing has changed, so the queue is the entire deliverable and must
  not be empty), and says the page has no figures below the prose, which is
  what the model was writing about.
- **The code** has a floor under it. `queueFor(synthMd, sections)` falls back
  to the pillars' own recommendations when the synthesis wrote no queue, and
  says so on each item's rationale rather than passing them off as a ranking
  the strategist made. It fires **only into a vacuum**: with a synthesis queue
  present the pillar items stay out, because two lists of the same work is the
  failure they were kept out of the queue to avoid in the first place.

**The lesson is the general one.** A prompt is a request, not a guarantee. When
a model's output is load-bearing — when the page has nothing on it if the model
omits a section — there has to be code that notices. `tests/strategist-fallback.test.js`
guards it, in CI, mutation-tested both ways.

`queueFor` exists as a named function for a reason: the fallback was first
written inline in `generate`, where exercising it needs a database and five
Claude calls, and **a mutation that disabled it passed every test**. Pull the
decision out where it can be tested.

#### The drawer took the chat, and the page kept Generate

Second pass on the drawer, on the account lead's own read of it ("i like the
drawer, its cleaned up the briefing"):

- **`.icon-circle` is the house icon button**, the same 34px circle as the cog
  and plug in the client bar. `.client-topbar-icon` is where the rule started
  and the two share it now; use `.icon-circle` anywhere outside that bar.
- **A kebab (⋮), not a cog.** A cog promises settings. This menu holds the
  chat, the downloads and the archive as well, which is what "extra functions"
  means and what a kebab says.
- **The drawer is `min(1000px, 96vw)` and splits in two**: asking about the
  briefing on the left, configuring it on the right, each column scrolling on
  its own so reading the settings does not drag the thread off screen. Below
  900px they stack, because a chat in a 400px half-column is a worse chat than
  the sub-tab it replaced.
- **The Briefing/Ask sub-tabs are gone.** The chat was a sub-tab, so asking a
  question about the briefing hid the briefing — the one thing you need in
  front of you while asking. Behind the drawer the page keeps it.

**Generate stays on the page.** It was offered for the menu and it should not
go: it is the one action that produces the thing the page exists to show, and
on a client with no briefing the empty state reads "click Generate briefing"
with no button anywhere on screen. A page may have exactly one visible action;
it may not have none.

The chat is mounted only while the drawer is open. A shut drawer should not be
holding a conversation, and reopening resumes the stored thread anyway.

#### An unlabelled number has to say why

`/sales-traffic/:id` returns **`currency_unset`**, and Measure renders a line
under the KPI strip saying the money has no currency and linking to Setup.

Showing no symbol when nobody reported one is right, and on its own it is
unhelpful: the account lead gets a headline revenue figure with no unit,
nothing saying why, and nothing saying what to do. It was reported as a bug
twice, and both times the answer was "set the field in Setup", which is a
worse answer the second time. The page should carry it.

**`currencyIsUnset` is not "the currency is null".** Stores disagreeing also
gives null, and that is a different problem with its own note: setting the
client's currency would paper over a cross-currency sum rather than fix it.
Only "nobody has said" gets the prompt. Mutation-tested both ways.

The note is on the client Dashboard only, not repeated on the four PESO pages'
`PillarMeasure`. One place to be told, four places to be nagged.

#### Deleting a briefing

The archive in the drawer, one `×` per row. `destroy()` **survived the rebuild
with no caller** — the only delete control had been in the left rail, which the
first redesign removed, so the route and its confirm dialog sat there with
nothing to press. A capability with no control reads as missing, and was
reported as missing.

Two details: the delete sits *outside* the select button, so picking a briefing
can never bin it; and the archive renders at `length > 0` rather than
`length > 1`, or a client's only briefing could never be deleted.

#### Two traps

- **Both render functions must sit inside the component.** Adding
  `renderSettingsDrawer` after the component's closing brace is **valid
  JavaScript** — a module-scope function declaration — so `vite build` passes
  and every state reference is undefined at runtime. A build is not a check
  that your braces mean what you think.
- **The tab keys did not change.** The labels are `Strategist` and `SOSTAC`;
  the URL keys stay `strategy` and `plan`, because the Monday email links to
  `?tab=strategy` and every briefing already sent carries that link.

`SOSTAC` rather than `Plan`: it holds Situation, Objectives, Strategy, Tactics,
Action, Control, and while one tab was called Strategy and its neighbour Plan,
the two names said nothing about which was which.

### Every page needs a door

Twice on 29 Oct 2026 a working page turned out to be unreachable. First
`ClientVideoPage`, imported by nothing, so the reel checks and caption
templates mounted on it had never been seen. Then `ReportsPage`: routed,
working, and linked only from a KPI tile that was a link solely when a report
had failed, so in a quiet week nothing in the app opened it. Both were found
by Daniel asking where he was meant to be looking.

`frontend/tests/routeDoors.test.mjs` now walks the routes in App.jsx and fails
when one has no link anywhere in `src/`, top-level and client-scoped
(`/clients/:id/*`) alike. A route whose element is `Navigate` or a
`<Something>Redirect` component is a redirect, not a page, and is skipped.

Both matchers look for a navigation — `to=`, `href=`, `navigate(` — not a
mention of the path. That distinction has now caught the test out twice: the
first version counted a page's own `api.get('/reports')` as a link to itself,
and the client-scoped version counted `ClientTopBar`'s `location.pathname ===`
comparison. Reading a path is not offering one. Genuinely URL-only pages go
in its `URL_ONLY` map with a reason. It catches "no door at all", not "a door
that is sometimes shut" — a conditional `to={cond ? '/x' : undefined}` still
reads as a link, so that judgement stays with you.

`/reports` and `/lab/checker` are both redirects now: Reports and the checker
bench are tabs under Settings → Tools, and the routes are kept so old links
and the Clients report tile keep working. `SettingsTabRedirect` carries the
query string across, so `/reports?status=x` lands on
`/settings?tab=reports&status=x` with the filter intact.

Client-scoped orphans found when that half went in: `/clients/:id/brand` had
no link at all (its only affordance was a node in the Dashboard setup diagram
pointing at `?tab=brand`, a tab with no render block — a dead link inside a
diagram whose whole job was wayfinding). It is now linked from the Setup tab.
`/clients/:id/audiences` and `/clients/:id/ai-visibility` are shells around
`AudiencesPanel` and `AIVisibilityPanel`, which already live inside Paid and
Owned; they are recorded in `CLIENT_URL_ONLY` as pending removal.

It currently records three URL-only pages: `/design` and `/proposals/sample`
are deliberate developer references; `/rankings` is superseded by the
per-client rankings in `SeoSuite` (Owned) and is pending a decision on removal.

### "Dashboard" now means the per-client section (Oct 2026)

The agency landing is **Clients** (`/clients`, `ClientsPage`). It used to be two
screens: `/dashboard` (summary cards) and `/clients` (a name/slug/status table)
that linked to each other. They were the same list twice, so they were merged;
`DashboardPage.jsx` is gone and `/dashboard` is a redirect kept for bookmarks.

The name was freed on purpose. **Dashboard** is being reused for a per-client
section (Measure · Reports · Strategy) that replaces today's Admin + Data split.
Do not reintroduce a top-level screen called Dashboard.

The page merges two endpoints and which one wins matters: `/clients` is the
spine (the only one returning archived clients, and the authority on `active`),
`/dashboard` enriches it by id with connectors, last report, alerts, spend and
strategy progress (active clients only — its query is `WHERE c.active = true`).
That rule is in `frontend/src/utils/clientList.js` with tests in
`frontend/tests/clientList.test.mjs`; keep it there rather than inlining it.

Clients carries no cross-client tables. It briefly inherited three from the old
Dashboard and they are gone: report counts are a KPI fed by `/dashboard`'s
`report_health` block, strategy progress is a line on each client card, and the
PR → backlinks leaderboard moved to each client's Earned page. Do not put a
workspace roll-up back on it; the page has one job, which is opening a client.

Two things that cost a session to find, worth knowing before you touch either:

- **The frontend lint now runs `no-undef`.** It is still not a style gate —
  the config carries only rules whose violation is always a runtime crash.
  Trimming dead code out of `ClientSalesTrafficPage` left its fetch referring
  to three just-deleted variables, and both `lint:hooks` and `vite build`
  passed it; the page would have thrown on load. Turning the rule on caught
  that plus two live ones: `ConnectorRow` called `toast()` without ever
  obtaining it, so a failed connector save threw `ReferenceError` out of its
  own catch and nothing reached the screen. `__BUILD__` is declared as a global
  because Vite injects it.
- **`pressAttribution.leaderboard()` answers `[]` for an admin** unless it is
  given an array. Its SQL binds `= ANY($1::uuid[])` and an admin's
  `visibleClientIds` is `null`, the "all clients" sentinel used everywhere
  else. The workspace panel was therefore permanently empty for the only person
  who looked at it. `leaderboardScope()` in the same service now makes that
  translation, guarded by `backend/tests/pr-leaderboard-scope.test.js`.
- **A report is only generated if someone receives it** (fixed 29 Oct 2026).
  `scheduler.runScheduledReports` loops every active client and defaults
  `weekly_day` to Monday, so a client with an empty `report_schedule` is still
  due one every week. The recipients check used to live only in
  `reportService.sendReport`, which runs *after* generation has pulled every
  connector, written a Claude narrative and rendered a PDF — so 9 of 10 weekly
  reports were built in full and binned. The scheduler now calls
  `reportService.recipientsFor()` first and, when there is nobody to send to,
  writes the `skipped_no_recipients` row without generating. `sendReport` calls
  the same function, so the two can never disagree; keep it that way, and keep
  `backend/tests/report-recipients.test.js` honest. Reports triggered by hand
  from the UI do not pass through the scheduler and still generate.

  Who is and is not being reached is on **Settings → Tools → Reports**, top of
  the tab, from `GET /reports/delivery`. The tab is deliberately buried:
  everything on it is agency admin you touch rarely, and it also carries the bulk delete for undelivered reports
  (`DELETE /reports/bulk`). That endpoint will not touch a `sent` report, for
  any caller, and refuses a request naming one outright rather than trimming
  it to the subset that qualifies — a partial delete would remove rows nobody
  reviewed. It also requires the count the caller saw, so a scheduled run
  landing between looking and clicking stops the delete instead of widening
  it. `backend/tests/bulk-delete-reports.test.js` pins both.
  The alert is not buried with it — "N not sent" is a KPI on Clients,
  the page you land on, linking straight to the filtered view. Before that it could only be read one client at
  a time, as a single line on that client's Setup tab, which is how nine of ten
  clients came to be silently receiving nothing. That Setup item also used to
  sum the weekly and monthly lists, so monthly recipients marked a client "ok"
  while its weekly reports were still binned; it now reads each type through
  `recipientsFor`. An active client with an empty `report_schedule` is due a
  weekly report — the default is Monday, not off.

### Temporary: the checker bench

`/lab/checker` (Settings → Checker bench, admin only) is a calibration bench for
the humanity checker, built to be deleted. It has its own table
(`checker_samples`, migration 195), its own route (`routes/lab.js`) and its own
page, and it touches nothing in the Releases editor. See
`docs/corbel/checker-bench.md` for what it is for and how to remove it. If you are
reading this long after October 2026 and the thresholds in
`shared/humanity.mjs` are no longer marked provisional, the bench has outlived
its purpose and should go.

## 5. The design system + the 6 shells

### Navigation: the two panels (30 Oct 2026)

**There are no horizontal tab strips left in a client section.** Every
destination is a row in the section panel, the narrow column between the nav
and the page. If you are adding a screen, you are adding a row to
`frontend/src/nav/sections.js`, not a tab.

Why it changed: a strip holds four or five items. Owned had 28, so they were
folded two levels deep into single-open accordions behind group tabs, and
`?tab=site_audit` was rewritten to `?tab=optimise` with a section opened inside
it, so a link to a tool could not be shared. Give each job a row with its own
`?tab=` and the accordion has nothing left to do.

What this means in practice:

- **`nav/sections.js` is the single source of truth.** Written out literally,
  a row per destination, so a screen with no way in shows as a missing line
  rather than as a working page nobody can open (this codebase has shipped that
  three times). `tests/sectionPanel.test.mjs` reads each page's own
  `useTabParam` whitelist and checks both directions. A tab you add to a page
  and not to the panel fails that test; so does a row naming a tab the page
  does not accept, which would silently land on the page's default.
- **Every group is open.** The first version kept one open at a time to avoid
  scrolling; Daniel's read after using it was "i dont want pages hidden. thats
  more clicks", and he is right that the cost sits in the wrong place — a
  collapsed group charges a click on every visit to save a scroll that costs
  nothing. A heading still collapses by hand. Do not seed the collapsed-set
  state to change that: the effect that resets it on a section change also
  runs on mount, so an initial value is cleared before the first paint.
- **`scope` is `'client'` or `'global'`.** The panel needs it: it used to
  require a client id before rendering anything, so Settings' rows never
  appeared and the panel looked unwired rather than broken.
  Adding a global section needs nothing else: `sectionForPath` derives them
  from `scope` as of 2 Dec 2026. It used to hold a literal list of the four
  global keys, so Time — the fifth — resolved to null, no panel was drawn, and
  two of its three rows had no way in but the address bar. Every static check
  passed; `drives/drive-time.mjs` caught it. `sectionPanel.test.mjs` now asserts
  `sectionForPath` resolves every section's base and first screen.
- **Every screen is a path segment**, `/clients/:id/<leaf>/<slug>`, and
  `/settings/<slug>`. There is no `?tab=` left in the app and no redirect from
  the old scheme: nothing external links into Corbel (the only outward URLs are
  the `/coverage` and `/watch` token pages), so 21 legacy aliases and 11
  redirect routes were deleted rather than carried.
- **A row has two names and they are allowed to differ.** `tab` is what the
  page compares against; `slug` is what the URL says, defaulting to `tab` with
  underscores hyphenated. They differ on 23 rows where the key predates the
  name the section settled on (Paid's Draft is `concepts`, Earned's Track is
  `coverage`, Shared's Workbench is `produce`). Renaming the keys would mean
  blind string surgery across six large files — `'ads'` is also a connector
  type, `'audit'` an API path — for nothing the URL can see.
- **Pages read `useScreen('<section>')`**, which returns the page's own key.
  `useTabParam` survives only for a page embedded inside another (Outreach,
  the analyst chat), which is the one place a query param is still right.
- **A numbered step is for a real sequence only** (the Produce pipelines). A
  vertical row can print "4" but cannot show you that three are behind it, so
  those keep an in-page `StepRail` as well. Everything else is a directory.
- **`PageShell`'s `tabActions` is the section's action row** — the drawer
  openers and the one control that applies section-wide. It used to render only
  when `tabs` was passed, so removing the strips silently dropped Paid's
  Playbook, Earned's Share and Shared's DM bot openers while every test stayed
  green. It stands on its own row now.
- **A drawer mounts at page level, never inside a tab**, with its opener in
  that action row, and the row holds two or three at most. That ceiling is what
  stops the junk-drawer problem: a section needing a fourth drawer has
  something in there that should be a page.
- **A panel row counts as a door**, which it is and a better one than an
  in-page link. The check is `frontend/tests/routeTargets.test.mjs`, which
  tests it BOTH ways: every panel row must have a render branch on the
  section's page, and every `setTab('x')` must have a row. Its `RENDER_BRANCH`
  regex matches a literal JSX `{tab === 'x' &&` at the start of a line, so a
  row whose screen is rendered some other way (a lookup table, a ternary) fails
  CI with "that row opens a blank screen". Rows carrying a `step` are exempt:
  they drive Shared's numbered factory instead. (`tests/lib/tabDoors.mjs` was
  the old name and no longer exists; this line named it until Nov 2026.)
- **The nav rail is a section's only door, and no path scan can see the panel.**
  Panel rows are `<button>`s calling the section's setter, not links, so a
  check that greps for `to=` / `href=` / `navigate(` finds nothing in the
  panel and everything in `Layout.jsx`. Add a section to `sections.js` without
  adding a `NavLink` to the rail and it has rows, routes, slugs and no way in.
  That shipped on 1 November: Email was promoted out of Convert with five
  working screens nobody could reach except through the ⌘K palette.
  `sectionPanel.test.mjs` now asserts every section has a rail entry.
  - **`routeDoors.test.mjs` was blind to it, and to almost everything else.**
    It drops any client route whose tail holds a colon, and every section
    route has ended in `/:screen?` since screens became path segments — so it
    was checking one client route out of nine (`/data`) and had been for
    weeks, while reading as a door check for the whole app. It strips a
    trailing optional segment now. A guard that quietly shrinks its own scope
    still passes, which is the failure mode to watch for in the others.

Widths and colours are measured, not chosen, and the numbers have no slack in
them worth spending. In Brockmann at 14px the widest nav row is "Shared" plus
its Social chip at 110px, so the 170px nav indents 24px rather than 40px (at 40
the lane is 106px and the chip clips). Panel rows no longer have a width ceiling: `.sp-row` was
`white-space: nowrap` with an ellipsis, which rendered "Publication duplicates"
as "Publication duplic..." in the 170px panel, and they wrap now. **Do not put
the nowrap back** to keep rows on one line — a vertical list has room downward
and none sideways, and a truncated row is a destination you cannot read. The nav
is `#000000` because the logo has a black background and `#0b0b0c` shows an
edge — **do not put a gradient back on `.app-nav`**, there was one and that was
the cause. `#000` against the panel's `#222` is only 1.32:1, so the 1px `#333`
divider is doing the separation, not the fill.

### Layout inside the page responds to the page (30 Oct 2026)

`.app-main` is a named container (`container: appmain / inline-size`) and
in-content layout uses `@container appmain (...)`, not `@media`. Chrome is no
longer one width — the nav collapses, the panel opens — so a viewport query
cannot see a content box that has already shrunk.

If you write a breakpoint for something inside the page, write a container
query, and rebase the threshold: the gap between the window and the content box
is 322px above 768px (nav, border, padding) and 32px at or below, where the nav
is `position: fixed` and out of the flow. `tests/containerQueries.test.mjs`
fails a viewport query that lays out content inside `.app-main`.

### Design tokens (`index.css :root`)
- Type scale `--fs-*`, spacing `--s1..--s10`, radii `--r-sm/md/lg/pill`,
  colours, `--warm`/`--warm-soft`.
- **Status colours are `--positive` / `--negative` / `--warning`**, each with a
  `-soft` fill (`--positive-soft` etc.) for backgrounds. There is no `--success`,
  `--danger` or `--warn`: write one of those and CSS silently falls through to
  whatever fallback you typed, so the component stops following the palette and
  nobody notices. The Releases editor shipped that way once.
- Look: two-tone (white surfaces, black text, one **yellow accent**),
  thick 2px borders, chunky radii, soft depth on cards.
- Buttons: a consolidated 9-style system — `.btn-primary/secondary/danger`,
  `.btn-icon` (+`.danger`, `.btn-icon-sm`), `.btn-link`, `.row-trigger`,
  `.tab`, `.switch`, `.accordion-trigger`. Icon buttons are circular; hover =
  black fill, white glyph. Emojis were stripped from button labels.

### The six reusable layout shells (`components/shells/`)
These were the Phase 2 consolidation — collapse ~20 bespoke page layouts into
six reusable shells. **All six are built and adopted.** `DesignSystemPage.jsx`
renders all six live as documentation.

| Shell | File | Role | CSS | Status |
|-------|------|------|-----|--------|
| **L1 PageShell** | `shells/PageShell.jsx` | The page frame: kicker eyebrow ("Client · Section") + big `.display` title + optional top-right actions, then `SuiteTabs` group tabs, optional sub-tabs, then children | reuses `.kicker`/`.hero`/`.display` | Adopted on the 5 pillar pages (Data, Paid, Earned, Owned, Shared). **Renders the big house masthead** — an earlier small-title variant was reverted; keep it big, like the Settings page. |
| **L2 Launchpad** | `shells/Launchpad.jsx` | Minimal overview hero (kicker/headline/cta/children) | `.ds-launchpad` | Effectively superseded by **`SuiteOverview`** (a much richer overview: hero + section-map + capability cards, `.oview`/`.smap`), which every pillar Overview tab already uses. Launchpad is demo-only. |
| **L3 StatStrip** | `shells/StatStrip.jsx` | The ONE metric-tile row | `.ds-stats`/`.ds-stat` | Every stat tile. Supports `feature` (dark tile), `sub`, `delta`+`dir`, `spark` (inline `Sparkline`), `sparkReverse` (lower-is-better). |
| **L4 StepRail** | `shells/StepRail.jsx` | The ONE step indicator | `.stepper*` | Superset of the old `Stepper` (position) + `ProcessRail` (status): `label`/`title`, `sub`, `status` done/todo/info, `groupLabel`, "· next" cue, `numbered`, `wrap`, `grouped`. |
| **L5 ListDetail** | `shells/ListDetail.jsx` | List-left / detail-right two-pane | `.ds-workbench` (+`--sidebar` narrow-list variant) | Adopted by three screens, which `grep -rl ListDetail src` will confirm: `TranscribePage`, `StrategyTemplatesPanel` and **contacts** (`ClientOutreachPage`), plus `DesignSystemPage` as documentation. This row read "TranscribePage, ClientVideoPage, contacts, Publications" until 2 Nov: Publications dropped the pattern on 1 Nov (see the roadmap), ClientVideoPage is not a file, and StrategyTemplatesPanel was missing. |
| **L6 ChatCanvas** | `shells/ChatCanvas.jsx` | Chat-left / live-artifact-right | `.ds-chatcanvas` (+`--fill` height-filling flex variant for modals) | Adopted: `ReportTemplateChat`, `SocialPlannerChat`. |

### The L5 "modal → pane" pattern (reuse this)
To turn a "table + edit modal" screen into a two-pane workbench:
1. Add an **`embedded` prop** to the detail modal component. When set, render
   the inner content inline as a `<form className="card">` (or `<div className="card">`)
   instead of the `.modal-backdrop`/`.modal` wrapper; skip the Escape-to-close
   listener; and don't call `onClose()` after Save (leave the pane showing the
   saved record). Default stays a modal so other callers are unaffected.
   The one working example is `EditContactModal`: SettingsPage opens it as a
   modal, ClientOutreachPage renders it as a pane. `SettingsPage`'s
   `OutletEditModal` was the second, and is not any more — when Publications
   went back to a table the pane half stopped being called and the flag was
   deleted. **A prop whose caller always passes the same value is not a
   pattern, it is dead code**, and `backend/tests/embedded-reachable.test.js`
   fails CI on one, so only add the flag in the same change that adds the
   second caller.
2. Add a `selectedId` (or reuse an existing "open" state) and render:
   ```jsx
   <ListDetail sidebar
     list={/* compact selectable list card: checkbox + name + sub + row actions */}
     detail={selected
       ? <TheEditModal key={selected.id} embedded {...handlers} />
       : <div className="card">Select … to view & edit.</div>} />
   ```
   Use `key={selected.id}` so the form re-initialises when the selection changes.
3. Keep bulk-select, filters and per-row actions; the list collapses to one
   column on narrow screens via the shell's media query.

## 6. Biz dev: October's own pipeline (not client work)

Everything else in Corbel runs marketing *for clients*. Biz dev is the one suite
that sells October itself, and it lives under **Settings → Biz dev**. Prospects
are deliberately kept out of the `clients` table so they never clutter real
client work; a `snapshot_leads` row is the single pipeline record from first
touch to signed mandate. Full detail in `docs/corbel/sales-pipeline.md` and
`docs/corbel/booking.md`.

The flow, and what is automatic vs human:

| Stage | What happens | Who acts |
|---|---|---|
| **Growth Snapshot** | Visitor enters a URL on octobercomms.com. Ungated: scores + headline opportunity + 5 findings. Gated on name/company/email/referral: the full sections. | Automatic |
| **Nudge** | Report unlocked, no call booked in 48h → **one** email, never repeated, never to a lead older than 7 days. | Automatic |
| **Booking** | Custom widget books against Daniel's Google Calendar, creates the Meet event, Google sends the invite. Manage link at `/b/:token`. | Automatic |
| **Call brief** | On booking: opener, 3 evidence-backed talking points, qualifying questions, likely objection. | Automatic |
| **Proposal** | Two passes. One cheap pass reads the notes or a pasted transcript and extracts the facts plus a list of what the call never established, shown for review before anything is written. One Opus pass then writes only the four blocks that are about the prospect (letter, situation, priority, covering email) from that extraction plus the snapshot and the site. Objectives, KPIs, strategy, tactics, stages and price come from the **method** Daniel picks, not from Claude. ~17p a proposal; a redraft costs only the second pass. | Daniel triggers |
| **Approval** | One screen: the proposal exactly as the prospect sees it, beside recipients, matched proof and why, and the level + currency, which can be swapped without a redraft. **Nothing sends without a click.** | Daniel |
| **Tracking** | Public page at `/p/:token` logs each viewing session and seconds per section. | Automatic |
| **Decay alerts** | First open (instant), unopened 24h, opened-no-reply 24h with a talking point from the section they read most, cooling on repeat visits. **All to Daniel, never to the prospect.** | Daniel acts |
| **Sign-up** | Package + terms tick → GoCardless mandate. Lead becomes `won`. | Prospect |

**The design rule that matters:** below the proposal stage everything may be
automated; at and above it, Corbel catches the moment and hands it to Daniel with
context. A generic automated chase undermines a £1,800 to £2,500/month sale. Do not
"helpfully" add prospect-facing automation from the proposal stage onward.

**Code**: `backend/src/services/{snapshotStudio,proposals,booking,googleCalendar}.js`,
routes `{leads,proposals,publicProposal,booking,publicBooking,publicSnapshot}.js`,
migrations `123`/`183`/`184`. Frontend `pages/{LeadsPage,SnapshotStudioPage,
ProposalsPage,ProposalEditorPage,ProofLibraryPage,BookingSettingsPage,
ProposalPublicPage,BookingManagePage}.jsx` plus
`components/proposal/{ProposalDocument,MethodsPanel,sampleProposal}.jsx|js`
and `pages/ProposalSamplePage.jsx` (a whole dummy proposal at `/proposals/sample`,
rendered through the real document component, for designing and print-testing
against). ProposalDocument.jsx is one renderer shared by the internal
preview and the live page, so what is approved is what is sent).

### The Google Cloud project behind everything Google

Read this before debugging anything Google-shaped. It cost an afternoon on
19 Oct 2026.

**One OAuth client serves all of it.** `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`
are used by `services/googleCalendar.js` (booking), `connectors/google.js`
(GA4, Search Console, Merchant Center) and `routes/settings.js` (Google Ads).
So *never* swap those credentials to fix one feature: it disconnects every
client's analytics and search data and means reconnecting all of them. Treat a
credential change as a migration, not a fix.

**The project is "October PMP", project number 208584272087, and it lives under
a different Google account from the one Daniel works in daily.** Opening a
console link while signed in as the everyday account gives "You need additional
access to the project", missing `resourcemanager.projects.get`, which looks like
a broken project and is really the wrong sign-in. Switch accounts first.

**A 403 from a Google API is not one thing.** `insufficientPermissions` means a
scope was never granted (reconnect). `accessNotConfigured` means that API is not
enabled on the project (enable it; nothing to do with scopes). `rateLimitExceeded`
means wait. `googleCalendar.js` now pulls Google's own reason out of the response
body and appends the remedy, because axios throws away everything except
"Request failed with status code 403" and the three fixes are unrelated. Guarded
by `googleCalendar.test.js` in CI. **Do not guess between them** — the diagnostic
exists so nobody has to, and the scope guess in particular is expensive and was
wrong when it mattered.

The booking page had never worked before 19 Oct 2026: OAuth succeeded, so
Settings showed "Connected", while every `freeBusy` call was refused because the
Calendar API was switched off on that project.

**Not live until Daniel does these.** Check before claiming the pipeline works:
- Google Calendar connected in Settings → Biz dev → Booking, *and* the Calendar
  API enabled on project 208584272087 (see above).
- Booking embed snippet pasted into `octobercomms.com/book/`.
- GoCardless links per method per currency, set in Settings → Biz dev →
  Proposals, else acceptance ends on a thank-you screen and the mandate is sent
  by hand. (The old `GOCARDLESS_URL_ADVANCED` / `_BASIC` env vars are now only a
  last-resort fallback; the links live on the method.)
- `PIPELINE_ALERT_EMAIL`, `PIPELINE_TERMS_URL` set.
- **Case studies added to the proof library.** Still *zero*. What carries the
  proof block instead is October's counted record, seeded 19 Oct 2026 from the
  site redesign: 22 countries, 216 pieces of coverage, 150 outlets, 18 clients,
  each with "October's editorial log, March 2023 to April 2026" cited beneath
  it. That is checkable and nobody else in the sector publishes it, so it is
  stronger than a thin case study would be — but say "no case studies yet"
  plainly rather than overselling the matching.
- **Prices in USD and EUR.** GBP is seeded from the site's pricing table
  (£1,345 / £1,870 / £1,140); the other two are deliberately blank. A level with
  no price in the chosen currency still drafts and the document says "price to
  confirm". **Never invent or convert one**: the figure is contractual the
  moment the prospect accepts, and fixed per-market pricing is the point.

### Deploying

`main` → live is automatic again as of 19 Oct 2026, and the way it broke is
worth knowing. GitHub does not run workflows for a push made with the default
`GITHUB_TOKEN`, so once `auto-merge-claude.yml` started merging (first run
2 Sept 2026) `platform-deploy.yml`'s `on: push` stopped firing. Platform
push-deploys went 63 in August to 1 in October while everything still *merged*
fine. The workflow warned on every run, into a log nobody reads.

The merge bot now dispatches the deploy itself after merging anything the
deploy watches; `workflow_dispatch` is exempt from that loop protection. Guarded
by `auto-merge-gate.test.js`, which reads both workflow files so their path
lists cannot drift apart.

So: **do not tell Daniel to run a deploy by hand**, and do not add
`AUTO_MERGE_TOKEN` to "fix" this — it is honoured if set, but nothing needs it.
If a merge does not deploy, check the auto-merge run's log for the dispatch line
before concluding anything.

## 7. The mission / roadmap

Three phases:

1. **Phase 1 — one design system.** ✅ Done (tokens, buttons, forms).
2. **Phase 2 — collapse ~20 bespoke pages onto 6 reusable shells.** ✅ Done —
   all six shells are adopted and live. One optional tail remains:
   - **L5 table rollout. This tail is now closed, and the answer is no more
     conversions.** The pattern is proven on **contacts** (ClientOutreachPage)
     and nowhere else. Publications adopted it and came back off it on
     1 November: a 300px picker rail holds one narrow line per record, and the
     six facts per publication were exactly what an operator could not see, so
     it went back to a full-width table with a column per fact and a modal for
     the record. That commit says in as many words that it now matches
     Journalists, "the same screen for the other half of the database".
     - **Journalists** (Database, and the per-client table under Earned →
       Build) — **do not convert** (decided 2 Nov). The workspace-wide list is
       21,000 records across ten columns, which is strictly worse for a rail
       than the 2,000 × six facts that just failed, and converting it would
       split the two halves of the database apart again a day after they were
       deliberately aligned. The per-client table's detail is a read-only
       profile, which is the better case of the two, but it is seven columns
       of relationship signal and the profile body is itself wide.
     - **Keywords** (Owned) — big sortable table whose "detail" is a
       rank-history chart, not an edit form; doesn't map cleanly to
       list+detail.
     - **Biz dev → Leads** — deliberately **left as a table** (its Snapshot
       Studio detail is a full two-column workspace; don't cram it into a pane).
   - So Phase 2 is done. L5 is one of six shells, not a target to hit: a
     record you consult beside a short list earns it, and a wide table of
     facts does not. If a later session is handed "convert X to two-pane" as a
     task, read this paragraph before starting.
3. **Phase 3 — the per-client GTM Brain.** ⬅ **This is the work. Chosen
   1 November 2026 over the video editor, which is parked.** A per-client
   go-to-market intelligence layer that ties the currently-siloed suites
   together — read the client's state across Data/Paid/Earned/Shared/Owned,
   produce a strategy, recommend the next best actions, and measure them —
   instead of each suite being an island.

   **It is now scoped: `docs/corbel/gtm-brain.md`, agreed with Daniel on
   2 November. Read it before writing any of it.** Do not re-derive the scope
   and do not widen it; the four answers below were given against stated
   alternatives, and three of them rule things out.

   - **It is not a new product.** It closes the Strategist's loop.
   - **Falcon first.**
   - **Autonomy is earned per action type**, on `prThanks.js`'s pattern.
   - **Success is the attention tile's stale count trending down.**

   **Build progress (see `docs/corbel/gtm-brain.md` for detail):**
   - Phase 0 (baselines): ✅ Done (PR #1944).
   - Phase 1 (outcome columns + metric enum): ✅ Done (PR #1946).
   - Phase 2 (read the numbers back): ✅ Done (PR #1947).
   - Phase 3 (track record per action type): ✅ Done (PR #1947).
   - Phase 4 (graduated autonomy): ✅ Done (PR #1948).

   Ruled out, having been offered: pricing actions by expected return before
   doing them, and a cross-client brain that learns across the book. Neither
   is cancelled; both need the track record first.

   Background material, all older than the decision and none of it binding:
   `client-strategy.md`, `redesign-brief.md`, `sales-pipeline.md`.

   **The video editor rewrite is complete, but the record of it does not end
   at PR #1959.** All 8 steps of `editor-composition-model.md` shipped on
   PR #1952 (steps 1-7) and PR #1955 (step 8: tighten, b-roll, old editor
   deletion, unlock). Polish: PR #1957 added undo/redo, snap-to-edge,
   minimap, export modal, keyboard shortcuts and seven other components;
   PR #1958 wired them in. PR #1959 added ripple edit mode, cross-track
   drag and redesigned resize handles. Then the 7 November work closed the
   two render-resilience faults `video-editor-review.md` raised: render
   state lives in the `composition_renders` table (migration 241) rather
   than an in-memory Map, so a pm2 restart no longer loses a job, and
   `routes/compose.js` runs one ffmpeg at a time through a queue. The same
   work added click-to-edit timecodes, `[` `]` for in/out, `,` `.` for
   frame nudge, and auto-selection of the first clip source so Tighten and
   B-roll work without an explicit selection.

   **"Parked" means no new editor FEATURES were planned, not that the code
   is frozen.** As of 8 November, PRs #2005 to #2008 fixed five faults in
   the shipped editor and put its test suite into CI for the first time
   (338 of 385 assertions had never run on a runner). The faults were: an
   orphan filter output that made any track with a transition and a gap
   fail to render at all; two clips with a hard cut rendering as black; a
   higher track hiding the base track; captions never reaching the output;
   and Export encoding the previous cut when clicked inside the autosave
   window. Every one produced plausible output and a success message,
   because every guard that existed read the `filter_complex` string rather
   than the frames. There are pixel-level guards now. The shared model also
   grew `fx` sources and animatable transform values.

   The follow-on build is scoped in `docs/corbel/video-batch-plan.md` (agreed
   with Daniel 8 November): templates, a batch runner, a reference
   analyser, cost labels and a QC gate, in eleven steps. PRs #2012 to #2017
   shipped the first six of those steps on 8 November and the effects
   mechanism on the 9th. What exists now, and is worth knowing before
   touching any of it:

   - **Eight shipped templates**, as JSON in `shared/templates/`, bound by
     `shared/compositionTemplate.mjs`. A template may declare only the
     fields the binder reads and a test fails on any other, because a
     template is data nothing compiles.
   - **A durable render queue** (`compositionRenderQueue.js`, `FOR UPDATE
     SKIP LOCKED`, migration 248) and a batch runner. It used to be two
     module-level variables, so a deploy mid-batch abandoned the rest of it.
   - **A QC gate** (`shared/renderQc.mjs`, `services/renderQc.js`) that
     grades every finished render and a review sheet that sorts by risk.
   - **A reference analyser** that proposes a template from somebody else's
     video, and states what it could not read rather than guessing. Its
     caption half (`shared/captionMatch.mjs`,
     `services/referenceVision.js`) MATCHES to one of the 31 shipped
     presets and never generates one: a vision pass reports only what a
     frame contains, in a closed vocabulary, and the matching is pure
     arithmetic. If you touch it, the round trip in
     `tests/caption-match.test.js` is the guarantee to keep — the right
     preset in the shortlist 31 times out of 31.
   - **An effects catalogue** (`shared/compositionFx.mjs`): three effects,
     generated by ffmpeg from a `geq` expression rather than loaded from a
     file. **The `fx` source kind was declared and validated in the model
     from the start with no branch in the renderer**, so until 9 November an
     fx source became an ordinary input and the route answered `has no file
     on disk`. If you add an effect, the preview paints its own copy of the
     mask and `composition-fx-agreement.test.js` parses the shipped
     expression and holds the two against each other: a preview that
     disagrees with the export is the page lying about its output.
   - **A skill for authoring a composition by hand**,
     `.claude/skills/omi-composition/`, with four worked examples and
     `shared/composition.schema.json` generated from the model. Read it
     before writing a composition or a template: it carries the invariants
     the validator cannot express, every one of which has cost a broken
     render. `tests/composition-skill.test.js` fails when the skill or the
     schema drifts from the code, so trust it.

   **The trap is reading "complete" as "nothing has moved since", then
   rebuilding what is already there.** The DB-backed render state, the
   render queue and the cost chip (`components/FeatureCost.jsx`) all exist.
   Before touching the editor, run `git log` over `shared/composition*.mjs`
   and `backend/src/routes/compose.js` rather than trusting the PR list
   here, and keep this paragraph current when you do: it was last refreshed
   at #1959 and stayed wrong through everything after it.

### The Costs panel reported the whole Anthropic account (31 Oct 2026)

`usageTracking.js` called `/v1/organizations/usage_report/messages` with no
filter, so the Anthropic card showed every key on the organisation and
presented it as what Corbel costs to run. On this account that is roughly four
times the real figure: a separate mail app on its own key was $55 of an $89
month. The account lead's instruction was explicit — "i dont want Corbel to factor
in all claude api costs - only Corbel api costs."

The report takes `api_key_ids[]`. Corbel holds the key *secret* and the report
wants the key *id*, and nothing converts one to the other — but the admin key
can list the organisation's keys, each with a `partial_key_hint` of the form
`sk-ant-api03-R2D...igAA`, and a hint matches a secret on its two visible ends.
That is `services/anthropicKeyScope.js`. **When no key matches, the card shows
no figure and says why.** An org-wide total is not a fallback; it is the bug.
`ANTHROPIC_OMI_KEY_IDS` in Settings is the manual override for a rotated key or
an admin key that cannot list.

The rows are checked locally as well, by grouping on `api_key_id`. If the
bracket serialisation were ever wrong the API would ignore the filter and
answer with the whole organisation, which looks like a number rather than an
error. **A null key id is kept, not dropped** — null is also what the report
returns when the grouping is missing, so discarding those would turn a dropped
parameter into "you spent nothing this month". A mutation test caught exactly
that.

Three pricing faults surfaced on the way, all silent, all in `costLog.js`:

| | Was | Actually | Effect |
|---|---|---|---|
| Opus 4.8, Opus 5 | 15 / 75 | 5 / 25 | over-reported 3x, on the model behind ten call sites |
| Fable 5 | 3 / 15 | 10 / 50 | under-reported 3.3x |
| Cached writes | read from a flat field the report never sends | `cache_creation: { ephemeral_5m…, ephemeral_1h… }` | every cached write cost nothing |
| Model attribution | no `group_by`, so `model` was null | grouped by model | the whole month priced at the Sonnet fallback |

**If you touch pricing, check the published list rather than the table.** It
was wrong for months and nothing complained. Models the table does not carry
now land in `UNPRICED` and are reported in the card's raw payload instead of
being quietly charged at the default, and cache reads take the model's own
multiplier (0.05x on Opus 5.5 and Sonnet 5.5, 0.025x on Fable 5.1).

**The legacy endpoint stays, and that is a decision, not an omission**
(2 Nov 2026). `usage_report/messages` is marked legacy in favour of the Usage
and Cost Analytics API at `/v1/organizations/analytics/usage`. It was looked
at properly rather than migrated, and the reasons are worth keeping because
they will come up again:

- **The legacy API "remains supported"** in Anthropic's own words, with no
  retirement date given. There is no clock on this.
- **The replacement is in beta**, behind `anthropic-beta:
  analytics-usage-cost-2026-08-24`, so its contract can still move.
- **It is far less fresh, and provisional.** The legacy report lands within
  about five minutes. Analytics refreshes within 4 hours, can take 24, and
  "values can be revised as late events arrive and reconciliation runs, until
  about 7 days after the end of the calendar month". The Costs panel exists to
  answer "what is Corbel costing this month", so a month-to-date figure that is a
  day behind and still being revised is a worse answer than the one it has.

If it is ever migrated, these are the changes, all confirmed against the docs
rather than guessed: the Admin key, `anthropic-version`, `starting_at`,
`ending_at`, bracket notation, the pagination fields and **every token field
name carry over** — `uncached_input_tokens`, `cache_read_input_tokens`,
`cache_creation.ephemeral_5m_input_tokens` / `_1h_`, `output_tokens` are
identical, so `claudeCostFromUsage` needs nothing. What changes: the beta
header; `bucket_width` becomes `time_bucket_width` with no default (omit it
for a whole-range total, which is what the panel wants and which removes the
bucket-dedup machinery); `data` stops being time buckets with nested
`results` and becomes rows ranked by `order_by`, each carrying its dimensions
in `group` and metrics in `usage`; `limit` counts rows rather than buckets,
default 20, so it must be raised for model × key combinations; and a request
may span **at most 31 days**, which a calendar month can equal exactly.
`api_key_ids[]` and grouping still exist, so the Corbel-key scoping survives, and
the response adds `data_refreshed_at`, which is what a migrated panel should
show beside the figure.

### Six dead links, and the scan that now catches them (31 Oct 2026)

The review reported one: Snapshot Studio's "All leads" button went to a blank
page. `/leads` is not a route — there is a `leads/:id` and the list is at
`/biz-dev/leads`. The scan written to catch this found five more, four of them
left behind when Database and Biz dev moved out of Settings (task #54):
`/settings/journalists`, `/settings/proposals` (three sites) and
`/settings/tenders`.

`routeTargets.test.mjs` already had a scan for this, and it only looked at
`/clients/…` paths. That prefix belongs to the router and nothing else, so it
can match every quoted occurrence. A top-level path has no such marker: the
first version of the new scan reported `/g` (a regex flag), `/100` (a score),
`/logo-black` (an image) and sixteen backend routes whose `api.get` sat on the
line above. **Direction 3 therefore reads only `navigate()`, `to=` and
`href=`**, and accepts the known gap that a path assigned to a variable first
is not seen. A scan with twenty-two false positives is one nobody keeps.

Every one of the six is now built from the section table, the way
`SectionPanel` and `GlobalSearch` do it, so the next move takes the links with
it instead of leaving another literal to rot.

### Search covers credentials now (31 Oct 2026)

"I typed n8n and it found nothing… So i don't think it's searching enough."

Correct: `routes/search.js` covers eight record tables, and the palette matches
the 91 screens from `nav/sections.js`. A credential is in neither, so none of
the 67 keys Corbel holds was findable — not n8n, Moz, DataForSEO or Stripe.

The three constants that drove Settings (`KEY_GROUPS`, `CATEGORIES`,
`SUBTAB_CATS`) were local to `SettingsPage.jsx`, which is why nothing else
could see them. They are now `src/settings/catalogue.js`, with
`settingsEntries()` deriving one row per credential: its label, its variable
name, the group it sits in, and the settings slug that renders it, worked out
by reversing `SUBTAB_CATS`. `matchSettings` in `screenSearch.js` ranks them.

Two things worth keeping:

- **A row says which provider it belongs to.** Several providers call their
  key "API token", so the title is "Moz · API token" unless the label already
  names the provider. Matched on whole words, because a substring test called
  every Amazon key a Moz key.
- **An exact-match tier was written and then deleted.** A mutation proved it
  could be removed without any assertion noticing: an exact match is also a
  prefix match, so it only ever changed a tie, and ties were already settled
  alphabetically in the right order. Three tiers, not four.

The ranking test needed labels whose alphabetical order *opposes* tier order.
The first fixture used names where A-to-Z happened to produce the same
sequence as the tiers, so deleting either tier changed nothing and the test
passed on code that no longer ranked at all.

### Avatar reels and trending sounds, same fault (31 Oct 2026)

Reported the same day as the ad-creative fix, and the same bug:
`heygen.js` stored HeyGen's own presigned `video_url`, so an older reel played
as blank video and "open in new tab" answered access denied. Trending sounds
stored `music.playUrl`, TikTok's signed audio CDN link, which 403s when
clicked.

Both now go through `generatedMedia`. Reels are fetched when `refreshOne`
sees `status: completed`; a failed download keeps HeyGen's link rather than
losing a render that has been paid for, and `keepExisting(clientId)` backfills
the rows whose links are still alive, offered from the reels panel.

Two things in the reel path would have broken silently, and are the reason to
look for consumers before storing anything locally:

- **The Drive copy.** `scheduleAsPlan` uploads the reel to Drive by file path
  via `downloadToTemp`, which fetched a URL. With a stored reel that argument
  is a relative path, which is not a URL. It now copies off disk instead, and
  copies rather than hands over the file, because the caller unlinks what it
  is given and the stored reel is the only copy.
- **The publisher.** It does *not* use `video_url`: it serves the Drive copy
  to Meta through a signed media proxy on Corbel's own domain
  (`routes/social.js`). That was already right, and the comment at
  `heygen.js:281` shows someone had met the expiry problem before and worked
  around it with Drive rather than fixing the storage.

**The sounds link is the music page now, never `playUrl`.** `playUrl` is kept
as `audio_url` because it is the only thing that could ever play inline, and
`search_term` carries title plus artist, which is what you type into TikTok
or Instagram to find a sound and use it. There was also no cron at all: the
snapshot was written only when somebody pressed refresh and the reader ignores
anything older than seven days, so the list silently emptied a week later.
One global snapshot now refreshes on Mondays.

`frontend/src/utils/storedMedia.js` holds the one rule for "is this kept
here", used by both panels that offer to keep older media. It is stricter
than the inline `startsWith('/api/')` it replaced, which would have counted
`/api/ad-creatives/…` as stored media.

### Generated creative is kept here now (31 Oct 2026)

Every image generator returns a URL on its own CDN, and those URLs expire —
Replicate's within about an hour, Ideogram's within a day. `ad_creative_images`
stored that link as `url`, so the row stayed well formed while the asset behind
it disappeared. What it cost: Launch's export zip wrote the file into
MISSING.txt, the client approval page showed a broken image where the ad was,
and Resize and the fan-out, which both work from an existing image, had to
re-generate and re-pay for work already done.

`services/generatedMedia.js` now fetches the bytes at generation time and
writes them under the client's upload folder, exactly as an upload has always
been stored. `source_url` keeps the provider link, `stored_bytes` records the
size and doubles as the "is it kept" flag (NULL means it is not). A download
that fails never loses the render: the row falls back to the provider URL and
the response says why, which is the only honest option when the generation has
already been paid for.

**The part that is easy to miss.** Storing locally breaks anything that hands
an asset URL to a third party, and there were three such places:

- The **fan-out** ran on the Photoshop API, which fetches the source itself
  from a URL. Corbel's files sit behind authentication at a relative path, so it
  could never read them — the fan-out was **already broken for every uploaded
  source** and would have broken for all of them. It now runs on the same fal
  expand path the Resize tool uses, which takes bytes as a data URI.
  `adResize.resizeImage` grew a `sizes` parameter for that: the fan-out wants a
  true 16:9 and the ad-size catalogue's nearest entry is 1.91:1.
- **Resize from the library** called `fetch(img.url)` on a relative path.
  `fetch()` cannot take one, so it threw on every library image and logged it
  where nobody looked while the UI reported a resize of nothing. Also already
  broken for uploads.
- **Video** passes a reference still to Replicate, which reads a URL. A stored
  still is handed over as a data URI instead. An image-to-video model given a
  reference it cannot read does not fail — it produces a clip of something
  else.

If you add anything that sends an asset to an external API, assume the asset is
a local file and send bytes. `generatedMedia.readBytes(row)` is the one way to
get them, and it keeps a remote copy on the way past.

Rows written before this change are backfilled from Launch, per client, and
only the links still alive can be saved. The button disappears when there is
nothing left to keep.

### The design sweep, batch 2 (31 Oct 2026)

Nine small items off the 31 October review, in `ClientPRPage`,
`PressReleaseEditor`, the two `components/organic/` Fix panels,
`RecordingsPage`, `SettingsPage` and `ClientSocialPage`. Four things in here
will bite the next person.

**`.field` has a 16px bottom margin.** Put a `.field` in a grid row beside a
button and the two will not line up: the margin lifts the field off the track
floor while the button with no margin sits on it, so with `align-items: end`
the button lands a clear step below inputs that are level with each other. The
monitor row zeroes it (`.monitor-add .field { margin-bottom: 0 }`) and lets the
grid's own `gap` do the spacing. Any new field-plus-button grid needs the same.

**`.h3` is 14px.** Same size as `.body`. It reads as a heading class and is
not one: a record's title wearing `.h3` is the quietest line on its screen,
which is what the Releases editor did. For the name of the thing you are
editing use `.h1` or `.h2`, both 24px, on an `h2` element where the page
already has an `h1` for the section. `.display` (40px) belongs to the page
masthead. The five `--fs-*` tokens are the whole scale.

**`usePersistedState` is the one way to remember a per-person setting.**
`hooks/usePersistedState.js`, keys prefixed `omi:`. It replaced the eighth
hand-rolled copy of read-localStorage-in-an-initialiser,
write-it-in-an-effect, and **two of those eight had no `try/catch`**
(`ClientChatPage`'s model picker, `ApprovePage`'s reviewer name). An unguarded
read throws where site data is blocked, and it throws during render, so the
page went blank instead of falling back to a default. `ApprovePage` is the page
a client opens from an email, the likeliest of all of them to be opened in a
private window, and a client who cannot load it cannot approve anything. Do
not write another one by hand.

**`.btn-ghost` is a deprecated alias of `.btn-secondary`.** About 110 call
sites keep it rendering; prefer `.btn-secondary` in new code. And a row action
carrying `style={{ padding: '0 var(--s2)' }}` is not a styled button, it is a
button with its vertical padding removed — it reads as coloured text. The two
Fix panels had four of those.

**A table of rows does not get a primary button per row.** Twenty rows with a
primary in each is twenty primaries. Row actions are all `.btn-secondary` and
the labels carry the difference; the one exception is a row whose single job is
to open the record (`Open` on the Record list), which is the yellow.

---

### The 31 Oct review, later batches (31 Oct 2026)

Twelve PRs off one review. What is worth carrying forward is not the list of
changes; it is these.

**The expiring-provider-link fault has now appeared three times in one day**, and
the fix has a settled shape. Migrations 223 (ad creative), 224 (avatar reels),
225 (library clips): add `source_url` and `stored_bytes` to whatever table
holds the row, fetch the bytes through `services/generatedMedia.js`, point
`url` at the local copy, keep the provider link in `source_url`, and give the
table a partial index on "still somebody else's". **Assume the fourth exists.**
Any table with a `url` column that a provider wrote is a candidate; grep for
one before building anything that reads media.

**`assets.keepRemote(asset, { check })`** does this for `client_assets`, and
`assets.unstored(clientId)` is the backfill's question. The `check` is the URL
guard, injectable only so a test can serve from loopback. No caller in the app
passes one, and the default refuses loopback, private ranges and link-local —
a provider answering with 169.254.169.254 would otherwise have this box fetch
its own cloud credentials and file them in a client's folder as a video. **A
drive that injects a permissive check must first assert the default refuses
its own origin**, or the drive becomes evidence the guard is off.

**Both media services hardcode `backend/uploads`.** `socialCaptionRender.js`
and `generatedMedia.js` build their store from `__dirname`, not from an env
var. `UPLOAD_ROOT` is not a thing. A test fixture has to be written there
(it is gitignored) and cleaned up after.

**`adExport.readAsset` is the one asset reader.** `socialExport.js` reuses it,
plus `toCsv`, `slug` and `extFor`. The two exports answer the same question
about different records and the place they must not disagree is "where did
this asset go". Do not write a third.

**`utils/fieldEdit.js`** holds the rule for two things editing one field, which
is the ordinary case on Shared's Review screen: the post's fields on the left,
a Claude refine chat on the right, both writing the same hook and caption.
`fieldState` tells "I changed this" apart from "somebody changed it under me"
by comparing the record against the value **at focus**, not against the draft.
Comparing against the draft is arithmetically identical to `dirty`, so the
warning fires on every keystroke — a mutation proved that while every test
still passed.

**The section panel's markup is `.sp-group` → `.sp-heading` → `.sp-label`.**
Read groups as groups. An earlier drive inferred headings by walking text
nodes beside `.sp-heading-mark`; that works on Settings and returns *nothing*
on Shared, so it passed by luck of markup.

---

### Video in the browser: four things that cost a session each

All four were found building the timeline's player (`EdlPlayer.jsx`,
`shared/edlPlay.mjs`). The spec's own history is in
`docs/corbel/video-timeline-spec.md`; these are the parts that generalise.

**An HTML `<video>` seeks to the frame, not to the keyframe.** The timeline
spec said the opposite and costed two to three sessions of WebCodecs on it.
Measured in Chromium against footage with the frame number burned into every
frame as a colour: eleven of eleven mid-GOP seeks exact, on a clean 30fps
file and on one at 29.97 with B-frames, rotation metadata and a 2.5-second
keyframe interval; a one-frame step was exact on both. `currentTime` does a
precise seek, `fastSeek()` is the coarse one. **Before building a decoder,
spend twenty minutes proving you need it** — the probe is
`scratchpad/probe/` and the colour-coded clip is four lines of `ffmpeg geq`.

**Never drive a media state machine from `requestVideoFrameCallback`.** It
fires per painted frame, which makes it the right place to *read* position
and the worst place to *decide* anything: a clip reaching its end stops the
painting, which stops the callback, which strands any hand-off living inside
it. Run the machine on `requestAnimationFrame` and let the frame callback
only record. Add an `ended` listener as well, and then assert the position
advances *within* a clip, because with only the listener everything about
ordering still passes while the playhead jumps once per cut.

**Seeking to a frame's exact boundary is a coin flip.** Repeated
`currentTime += 1/fps` steps showed the same frame twice and then skipped
one. Step on the *source's* frame grid and land in the middle of a frame.
The grid has to be the source's: adding `1/fps` to a timeline time
accumulates an offset belonging to no clip, and two clips in one edit need
not share a rate.

**Pausing leaves the clock and the picture a frame apart.** `currentTime` is
where playback stopped; the picture is the last frame painted, which can be
the next one along. Settle the position onto the painted frame on pause — but
only off the back of playback. A paused element paints nothing, so settling
on its last report drags the position back to where play stopped and fights
every step after it.

And the measurement that makes all of this checkable: `rateFrom` reads a
clip's frame rate off two `requestVideoFrameCallback` reports
(`presentedFrames` over `mediaTime`), then snaps to the **nearest** real rate
from a list. Nearest, not the first within tolerance: 30 and 29.97 are 0.1%
apart, so an ascending first-match loop turns every 30fps clip into 29.97.

---

### Verifying a fix: four ways this went wrong on 1 November

**A commit is not a screen.** Three items in the 31 October audit were marked
delivered on the strength of a commit touching the right file, and the
account lead found all three still broken on the page (the Database
Publications layout, the SOSTAC how-to, the Campaigns boxes). Where an item
is about what a screen looks like, the only evidence is the screen. Drive it
or ask for a screenshot; do not read a diff and tick.

**A feature built for Paid and "done for Shared too" is probably half done.**
Twice in one morning: the client-visibility tick and the Instagram account
selection. In both cases the half that shipped was the half visible on the
account manager's own screen, and the half that did not was the half only
the client or the data sees. When porting a Paid feature to Shared, check
the column, the route, the filter AND the gate, not the control.

**A test stub written from your assumption tests your assumption.** The
audit page's marks vanished on every load because the `db` `onSnapshot`
callback is handed a QuerySnapshot whose documents are on `.docs`, and the
code iterated the snapshot itself. The stub passed an array, so it agreed
with the bug. **Build a stub from the type definitions or the real response,
never from memory**, and prove it by reverting the fix and watching the test
fail.

**Mutation-test the assertion, not just the code.** One guard used a match
window wide enough to span the next function, so it passed while the thing
it guarded was reverted. A guard that cannot fail is worse than no guard,
because it is believed.

### Auto-merge lands in one to three minutes

`auto-merge-claude.yml` merges as soon as CI is green, so a second commit
pushed to the same branch minutes after the first silently misses the PR and
needs its own. This happened twice in one session, once leaving a merged
PR's description describing a fix it did not contain.

**One fix, one PR, and re-branch from `origin/main` before starting the
next.** Check the PR state before pushing a follow-up, and if a description
already merged is wrong, correct it with a note rather than quietly.

---

## 8. Working conventions

- **Keep this guide true. Do it as part of every change, before you open the
  PR.** This file is the only thing that survives a session ending, so it is
  the handover to the next agent. Treat it as a description of what is true
  now, never as a log of what happened.
  - **Correct anything your change made wrong.** A stale line here is
    expensive: "you cannot run Corbel in the sandbox" was wrong for six agents
    and cost all of them the ability to test their own work.
  - **Add a line only when a future agent would otherwise get it wrong or
    waste time rediscovering it.** Hard-won gotchas, non-obvious conventions,
    assumptions that turned out false. Today's examples: the 64-hex
    ENCRYPTION_KEY, the embed `frame-ancestors` trap, esbuild renaming every
    component in production builds.
  - **Do not log what shipped.** "Added the booking widget" helps nobody. Git
    history, PR descriptions and the per-feature docs in `docs/corbel/` already
    are the record, and they are searchable.
  - **Edit in place; do not append.** If a section outgrows its usefulness,
    split it into its own doc under `docs/corbel/` and link it from here, as
    `sales-pipeline.md` and `booking.md` are linked from §6.
  - **If the change taught you nothing durable, change nothing here.** Padding
    this file to look diligent is how it stops being read, which is the only
    way it can fail.
- **Branch**: develop on the assigned feature branch. After a PR merges, bring
  the branch up to latest main before the next change. Prefer the
  non-destructive form, which works when the branch holds only merged history:
  `git fetch origin main && git merge --ff-only origin/main`.
  `git checkout -B <branch> origin/main` reaches the same place but force-moves
  the pointer and can discard commits, so it is sometimes refused by the
  permission layer. If it is refused, use the fast-forward above rather than
  concluding you are blocked from working.
- **Always `npm run build`** in `dev/platform/frontend` before pushing. For
  anything with a backend or a visible screen, also run it locally (see §3).
  A build is the floor, not the check.
- **One change per PR.** Keep PRs focused; the auto-merge bot merges fast.
- **After every merge, manually trigger `platform-deploy.yml` on `main`** and
  confirm success (see §3). Then bring the branch up to main as above. Doc-only
  PRs skip the deploy (path filter).
- **GitHub is via `gh api` REST.** The built-in GitHub MCP server was retired
  for this organisation; `mcp__github__*` tools are gone. GraphQL is refused,
  so `gh` porcelain (`gh pr`, `gh issue`, `gh repo view`, `gh search`) fails
  too, whatever a skill or an older note says. Use `gh api` paths:
  `gh api repos/{owner}/{repo}/pulls/{n}` for a PR,
  `gh api repos/{owner}/{repo}/commits/{sha}/check-runs` for CI, and
  `gh api -X GET search/code -f q='…' --paginate` to search. This line said the
  exact opposite until 3 December 2026 and survived several sessions.
- **Never put a secret in a committed settings file.** API keys, tokens and
  passwords belong in environment secrets on the box or in GitHub Actions
  secrets. A key committed to this repo is exposed to everyone with read access
  and stays in git history after deletion, so it has to be rotated, not just
  removed.
- **Attribution**: end commit messages / PR bodies with the Claude Code
  attribution the session provides. Don't put model IDs in commits/PRs.
- **Docs go in `docs/corbel/`**, code in `dev/platform/`. Don't leave `.md` docs
  in the code folder. Changes under `docs/**` do **not** trigger the deploy
  (path filter), so doc-only PRs need no deploy.

## 9. What is visible vs invisible (manage expectations)

Most of Phase 2 was **consolidation, not restyling** — several bespoke
components collapsed into one shared component that renders *deliberately
identically*. So "I can't see a difference" is the expected outcome for
L3/L4/L6 and much of L1/L5: fewer moving parts, same pixels. The genuinely
**visible** changes so far are: the button system, the L1 header (kept big),
and the L5 two-pane screens. When you ship invisible consolidation, say so
plainly, and prefer to fold at least one visible improvement into each PR so
progress is obvious on `platform.octobercomms.com`.

### Two decisions that changed when the explanation arrived (31 Oct 2026)

Worth recording as a working practice rather than as two facts.

The 31 Oct review's deletion answers were "Earned Measure: delete" and
"Shared autopilot: delete". Both were given before anyone had written down
what either thing actually did. Rather than act on them, the previous session
built the replacement for the autopilot first (the batch download, PR #1881),
wrote the explanation into `docs/corbel/review-31-oct.md`, and left both
deletions. Put back with the explanation attached, **both answers changed**:
the autopilot is kept but off for every client unless deliberately turned on,
and Earned's cross-campaign total was folded into Coverage rather than lost.

Two things generalise. A deletion decided without the explanation is not a
decision yet, and the cheap move is to build the replacement first so the
answer is not forced. And sitting on it is not the other option: carrying the
question across sessions is how a decision goes stale. Ask once, with the
explanation and with the original answer as the default option.

What came out of it in code: migration 227 flips
`clients.social_autopilot_paused` to default `true` and pauses every existing
client, because the old default `false` meant live and every client created
since migration 046 was on a cron that posts to Instagram, Facebook and
LinkedIn with nobody clicking go. `tests/autopilot-off.test.js` is in CI and
holds the default, the publisher's filter and the screen's wording. Earned's
Measure group, its Reports row and `PrBacklinkRoi` are gone;
`PrBacklinkTotal` puts three tiles at the top of Coverage.

### The video timeline, and which of its rules outlived the old editor

**The rewrite is FINISHED, so nothing below is a map of the tree.** This
section said "in progress" and described the old editor as live for a week
after it was deleted, which is the exact failure the rule at the foot of §10
exists to prevent.

The composition editor is the sole video editor:
`pages/CompositionEditorPage.jsx`, `components/video/CompositionTimeline.jsx`,
`shared/composition.mjs` and its siblings, `backend/src/routes/compose.js`.
`shared/edl.mjs`, `edlPlay.mjs`, `overlays.mjs`, `Timeline.jsx`,
`EdlPlayer.jsx`, `pages/MakeAReel.jsx`, `pages/ClientEditPage.jsx`,
`services/editProcessor.js` and `routes/edit.js` were all deleted (see §7).

**Two of the rules below are now the opposite of the truth.** The five-pass
render is one filter graph and one encode (`shared/compositionRender.mjs`), and
video tracks stack and composite in order (`shared/composition.mjs`), so "one
video track, on purpose" was a constraint of a renderer that no longer exists.

What still holds is the browser-side work the new editor inherited whole,
`utils/filmstrip.js` and `utils/waveform.js`, and the epsilon rule, which moved
into `EPS` and `MIN_ITEM` in `shared/composition.mjs`.

Read the rest as the reasoning that earned each rule, never as a file list. The
trap is grepping for a module named here, finding nothing, and concluding the
tree is broken or that something needs rebuilding, when the module was
deliberately removed and its job is done elsewhere.

`docs/corbel/video-timeline-spec.md`, whose section 7 is the build log. Daniel
chose **option C, build it**, and said to go straight at the timeline with no
interim fix.

**The preview is on the `<video>` element, not WebCodecs.** This section used
to say WebCodecs was chosen, and it was, twice — then a probe on 31 October
disproved the claim the choice rested on. Footage with its frame number burned
into every frame, eleven deliberately mid-GOP seeks per clip, on a clean 30fps
file and on one at 29.97 with B-frames and a 2.5s keyframe interval:
`currentTime` landed exact on all twenty-two. So `fastSeek()` is the keyframe
one and nothing calls it. `driftFrames` keeps the question open at runtime for
a browser where the premise does hold.

**The edit is one object now.** `dev/platform/shared/edl.mjs` is the edit
decision list: a list of blocks, each naming a clip index and an in/out point
within it, laid end to end on one track. It is pure, it is the only place the
arithmetic lives, and both sides use it. `Timeline.jsx` edits it,
`compile()` turns it into the cut list, and `editProcessor.cutEdl()` renders
that. The EDL rides in the existing `edit_jobs.ops` JSONB as `ops.edl`, so no
migration and reopen works unchanged.

Four things to know before touching any of it:

- **Never compare a block length to `MIN_ITEM` directly.** `(5 + 0.05) - 5` is
  0.049999999999999822, so an exact comparison deletes blocks that are exactly
  the minimum length, and deletes them at 5s while keeping them at 1s. Use
  `atLeastMin(from, to)`. Times are pinned to the microsecond by `secs()` for
  the same reason: without it two blocks that should abut are drawn with a
  hairline between them.
- **`compile()` output carries its own `clip` index, so read that, never the
  position.** compile drops blocks (no URL, a cut too short to be a cut), so
  `items[i]` and `compiled[i]` are not the same block. Getting this wrong
  renders the right cut from the wrong footage, and nothing downstream catches
  it.
- **`clipPaths` in the processor is index-aligned with `clips`, with nulls.**
  It used to be built by pushing only the files that existed, which shifted
  every index after a missing clip. That was harmless while clips were whole
  and in order and silently wrong once indices mean something.
- **One video track, on purpose.** Stacked tracks mean overlay compositing,
  which the processor cannot do. Do not draw a second track: a track that
  renders to nothing is the page lying about its output, which is the whole
  complaint this work answers.

**The filmstrip is in, and it runs in the browser, not on the server.** The
spec said ffmpeg-on-upload; that cannot work, because a clip on the Edit page
is a local `File` with a `blob:` URL until Render is pressed, so the strip
would be blank for exactly as long as the timeline is in use. `utils/
filmstrip.js` seeks a `<video>` and draws to a canvas instead. Two traps in
that hook, both of which took a browser to find and neither of which throws:
its effect must be keyed on the clip **ids**, never on the clips array, because
the page replaces that array whenever a duration lands from the metadata probe;
and there must be no mutex across effect runs, because a teardown plus a held
mutex deadlocks the loop and every block then says "reading frames" forever.
It is one pump for the life of the component that takes another pass when the
clip list changes. The placement arithmetic is in `utils/filmstripPlace.js`,
import-free so it can be unit-tested, and its interval is half-open so a split
does not draw the boundary frame on both sides.

**The waveform is in, also in the browser, and also not where the spec said.**
Same reason as the filmstrip: clips are local until Render. `utils/waveform.js`
decodes into an `OfflineAudioContext` at 8kHz mono, which resamples on the way
in, and refuses above a 300MB ceiling because reading a two-gigabyte upload
into an ArrayBuffer takes the tab down. Three traps:

- **Audio is drawn in decibels, never linearly.** A tone through AAC is about
  -18 dBFS, which is 0.13 of full scale and one pixel of a sixteen-pixel
  strip, so a linear scale draws real speech as a flat line. `heightOf()` owns
  the curve; the stored peaks stay linear because that is what was measured.
- **`decodeAudioData` cannot tell "no audio track" from "codec I cannot
  read".** Both throw `EncodingError: Unable to decode audio data`. The track
  is probed first with `captureStream().getAudioTracks()` (absent in Safari,
  hence a third, hedged wording). Never report a decode failure as "no audio"
  without that probe: a screen recording with no microphone is ordinary, and
  calling it a fault sends someone hunting for one.
- **Test a waveform by where the loud moment lands, not by whether one
  appears.** `scratchpad/edl/clips/burst.mp4` is silence with one second of
  tone at 6s for this. Three mutations of the slicing arithmetic passed a
  first set of assertions that only checked where the loud region started;
  one drew the burst at 11% of the block instead of 22%. Check position AND
  width, and after a trim derive the expectation from the in/out the block
  itself reports.

**The render queue has progress and a Stop button.** Four things to know:

- **Every path that completes a job must check for a cancellation first.** The
  stills reel returns early and was missed on the first pass, which made it
  the one route where Stop was ignored and the output still indexed. The
  guard in `tests/edit-queue.test.js` now walks every `editJobs.complete`
  call rather than the one path somebody had in mind.
- **`fail()` and `setProgress()` are scoped to `status = 'processing'`** so a
  write already in flight from an ffmpeg callback cannot overwrite a
  cancellation. Without that scope, pressing Stop tells you your edit broke.
- **SIGKILL, never SIGTERM.** ffmpeg answers SIGTERM by finalising the output,
  so Stop appears to do nothing for several seconds.
- **`out_time_ms` from `-progress` is microseconds**, and has been for years.
  Both key names are read and both divided by a million. Also carry the
  partial line between stdout chunks, or the bar stalls and jumps.

The queue now runs `EDIT_WORKERS` renders at once, default 2, bounded 1 to 4.

**Transitions are in, and the filter graph with them.** Five types, stored on
the block being faded INTO (not in a between-blocks list, which would need
re-indexing on every reorder, split and delete). Four traps:

- **An `xfade` offset is measured against the chained OUTPUT, not the blocks.**
  Each xfade's first input is the output of the one before, already shorter by
  every fade so far. Compute it from block start times and every fade after
  the first is late by the sum of the fades before it, and ffmpeg renders it
  without complaint. `transitionPlan()` owns this; never recompute it.
- **`laidOut()` and the plan return the same numbers, deliberately.** That
  equality is what stops a fade landing somewhere the timeline never showed
  it. `drawRows` in Timeline.jsx shares the arithmetic for the same reason.
- **`isWholeClipsInOrder` must reject an edit whose only change is a fade.**
  It did not at first, so the EDL was never sent and the render came back with
  hard cuts where the page drew fades. Same trap as gain. Any new EDL field
  that the stream-copy combine cannot honour belongs in that check.
- **A fade is clamped to half the shorter block it joins.** Longer and `xfade`
  produces an output shorter than its own offset, which it does not report: it
  drops frames.

`tests/edit-transitions.test.js` renders real video and samples colours out of
it at known times, which is the only way to catch a fade in the wrong place.
Sample at least four columns across the frame when telling a wipe from a fade:
two columns smear the whole width into both samples and a real wipe reads as a
uniform blend.

**Positioned text is in, built as ASS and burned with `subtitles=`**, the same
filter the caption templates use, never `drawtext`. `shared/overlays.mjs` owns
it. Four things:

- **`escapeAss` is security, not formatting.** `{` opens an override block in
  ASS, so `{\pos(0,0)}` typed into a text box would move the text and
  `{\c&HFF&}` recolour it. Both braces are replaced and a backslash becomes a
  forward slash. Never pass operator text into an ASS event without it, and
  never add a second escaping layer elsewhere: the route deliberately bounds
  the text without rewriting it, so the operator's braces are not replaced in
  the database as well as on screen.
- **An overlay is pinned to a TIME, not to a block**, so a reorder moves the
  footage underneath it. Right for a hook line, wrong for a lower third.
  That is a decision, not a bug.
- **Positions and sizes are fractions of the frame**, so the same overlay
  survives a reframe to 1:1 or 4:5.
- **The burn is a second encode of the whole video.** Fine for a reel, real on
  a long render. The fix is chaining two `subtitles=` filters inside
  `captions.burn`, which nothing has needed yet.

### A rule, not a story: every duration comparison wants an epsilon

Three separate bugs in this work came from the same thing, and the next one
will too unless this is a rule. `(5 + 0.05) - 5` is 0.049999999999999822 and
`1.2 - 1` is 0.19999999999999996, so an exact `>=` against a minimum length
rejects a value that is exactly that length, and rejects it in some places and
not others depending on where in the clip it sits. The three:
`atLeastMin()` in `shared/edl.mjs`, the waveform's own test assertions, and
`shownLongEnough()` in `shared/overlays.mjs`. **Write the comparison as a named
helper with an epsilon, export it, and use it in the tests as well as the
module**, or the test will fail against correct code and you will "fix" the
code.

### A third rule: a new EDL field must be carried through `normalise`

`normalise` runs far more often than it looks. It runs on every reopen, and
also **every time the clip list changes**, because the page re-normalises the
edit against the new clips. A field it forgets to copy is therefore lost
silently in ordinary use: transitions were dropped the moment a second clip
was uploaded, with the overlap still drawn a second earlier. Found by driving
a reopen, which was the one path in six sessions that had been wired without
being driven. If you add a field to an EDL item, carry it in `normalise` and
assert it survives both a reopen and an upload.

### A second rule: anything the stream-copy combine cannot do belongs in `isWholeClipsInOrder`

Also three instances: gain (session one), cross-fades (session five), and text
on screen (session six). Each time, an edit whose only change was that one
thing read as "untouched", so it was never sent to the renderer and the output
came back without it. The page showed the change; the video did not have it.
When you add a field to the EDL or to `ops`, ask whether a stream-copy concat
can honour it, and if it cannot, say so in that function **and** in the page's
own `nothingChosen`.

Still open: **2.2 the frame-accurate preview**, which waits on the
capability probe at https://claude.ai/artifact/6NujtFbjeRAkpurKH619mU coming
back from Daniel's real devices. If a plain seek already lands inside a frame
on his footage, the preview is cheaper than scoped; if Safari has no
`VideoDecoder`, proxies are needed as a fallback. Then the EDL's render half,
transitions, overlays, and the render queue.

The scope's estimate for 2.5 was wrong in a useful direction: an arbitrary EDL
does **not** need one ffmpeg filter graph. Cut each block, normalise it the way
`combineClips` already normalises a whole clip, and stream-copy concat the
results. The inputs-differ-in-everything problem the scope worried about was
already solved in `combineClips` and is reused. The filter graph is still
needed for transitions, because `xfade` overlaps two inputs and a concat
cannot.

### Why the social report names LinkedIn as Corbel's own record (31 Oct 2026)

Not an oversight, and not a task to pick up. The report reads the connected
Instagram account's own feed, so a reasonable next step looks like doing the
same for LinkedIn. It is blocked outside the code, and the block is worth
knowing before somebody spends a session discovering it.

Corbel connects to LinkedIn **as a member**, not as an organisation:
`connectors/linkedin.js` resolves a `memberUrn` from `/v2/userinfo` and posts
through `ugcPosts` as that member. Reading an organisation's posts needs
`r_organization_social`, which requires two things no commit provides: the
connected person holding an admin, content-admin or direct-sponsored-content
role on the client's LinkedIn page, and LinkedIn's own approval of the scope.
There is no "list my own posts" endpoint for a member token at all. Reach and
impressions need organisation-level scopes on top of that, which the
connector's own comment at `fetchPostEngagement` already recorded.

So closing this gap is an access exercise first (re-scope the OAuth, connect
as an organisation, get LinkedIn's approval) with a small code tail, not a
build. Until then "LinkedIn figures are Corbel's own record of what it
published" is the accurate thing to print, and the report prints it. Same for
TikTok, which has no reachable organic API without the client's own login.

The general rule this is an instance of: where a number cannot be defended,
say which account it came from rather than implying a read that is not there.

### The .db tests had rotted, and now there is one command (31 Oct 2026)

> **Corrected on 14 December 2026, amended on the 22nd.** Everything below
> about *why* these rot still holds. What is no longer true is the claim that
> CI cannot run them: they run on a Postgres service, each against its own clone
> of the schema, and `DB_NAME` is no longer read. Sixteen are in the `db-tests`
> job on every PR; `composition-batches` is in `platform-nightly.yml` because
> it alone took seven of the nine minutes. Read §23 for the runner as it is
> now; this section is the history of how it got there, and the two traps it
> names are still live.

`npm run test:db` in `dev/platform/backend`, with a real Postgres:

```
DB_HOST=127.0.0.1 DB_PORT=5432 DB_USER=postgres DB_PASSWORD=postgres npm run test:db
→ 17 passed, 0 failed
```

At the time these were thought to be tests CI could not run, for want of a
Postgres, and they sat outside `platform-checks.yml` on that basis. The cost of
that was rot, and on 31 October **three of twelve could not run at all**:

- `assets.db.test.js` and `client-php-audit.db.test.js` could not insert their
  fixtures. `clients.slug`, `users.password_hash` and
  `social_batches.client_id` had each become NOT NULL since the fixture was
  written. Both fixed.
- `design-routes.db.test.js` required `supertest`, which was not in
  `package.json` and never had been. It is now a dev dependency, and the suite
  passes with 40 assertions.

So the client asset library, the PHP audit and the design routes were all
running unguarded while a green CI said otherwise.

**Two traps in this area, both of which cost something already.**

**`design-routes` needs a scratch database, not the shared one.** It stands up
its own minimal schema, where `clients` is two columns. Run it against `omi`
and it fails on a trigger that already exists; "fix" its fixture to supply the
product's NOT NULL `slug` and it then breaks on the empty database it is
actually for. That repair was made and reverted within the hour. The runner
script gives it an empty database of its own; the two suites that need one
rather than a clone are named in the `case` inside the loop in
`tests/run-db-tests.sh`, with the reason beside them.

**`social-captions.db.test.js` was not self-contained, and is green as of 14
December.** It read `social_posts WHERE id = '5555…'` without creating it, and
TRUNCATEd `client_assets` before asserting on a brand kit drawn from them, so
it had only ever passed on rows another test left behind. It now creates its
own `clients`, `social_batches` and `social_posts` rows, throws if the post was
not created rather than asserting on `undefined`, and clears up after itself.
The hex was not reverse engineered into a fixture, which was the right call:
the accent a kit derives from a client's palette is asserted in
`tests/captions.test.js` against a palette that file owns, and this suite
exercises the kit through `applyKit: true` instead. Pinning the hex in both
places would have tied this file to whatever the seed data held, which is the
dependency the whole template-clone change exists to remove.

Run the script after any migration that adds a NOT NULL column, and before
claiming that a `.db` test protects anything.

## 10. Fast facts / gotchas checklist

- **A slug that equals a different row's tab key is a trap, and one exists.**
  Shared has `tab: 'review'` at slug `brief` and `tab: 'perf_insights'` at slug
  `review`. The round trip holds, so nothing is broken; pass a slug where a tab
  is expected and you land on the other screen with no error, and both render.
  `tests/sectionPanel.test.mjs` records every such collision with that one
  allowlisted.
- **A hardcoded client path must be built from the section, base included.**
  `routeTargets` direction 2 reads literal `/clients/…` strings and cannot
  evaluate an interpolated segment, so
  `` `/clients/${id}/convert/${slugForTab(...)}` `` is reported as a dead
  screen. Write `` `${SECTIONS.convert.base(id)}/${slugForTab(...)}` ``, which
  is what the other links do.
- **Settings slugs moved on 31 Oct**: `ai` → `models`, and `gen`, `scraping`
  and `alerts` are new. `other` is gone, its four groups re-filed. Anything
  linking to `/settings/ai` or `/settings/other` is dead.
- **The Shared autopilot is off for every client and must stay that way by
  default.** `clients.social_autopilot_paused` defaults to `true` since
  migration 227. It is the one thing in Corbel that acts without a human
  clicking go, and it was kept rather than deleted on exactly that condition.
  `tests/autopilot-off.test.js` guards it.
- **`roWrite()` returns `disabled: false`, and a JSX spread beats the props
  written before it.** So `disabled={…} {...roWrite(…)}` throws the disabled
  away. Shared's batch download and the bulk report delete were both built
  that way and neither was ever disabled. Pass `disabled` *inside* `roWrite`;
  `tests/readOnlyDisabled.test.mjs` scans all 171 of them.
- **`PostCard` is an editor, so a post's hook and caption are input values,
  not text.** `innerText` misses them, and a browser assertion looking for a
  hook on Shared's Produce or Review will pass vacuously. Read the card by the
  value of the input it holds.
- **A tick state that something downstream consumes has to be persisted.**
  Shared's Review ticks live under `omi:shared_ticks`, keyed by batch, because
  untick three, refresh, and an unpersisted set hands the download nine.
  `null` means every post, which is not the same as a set of every current id:
  a batch loads its posts after its id.
- **App passwords are no longer a credential you can ask Daniel for.** Google
  has withdrawn them from the Workspace accounts October uses: the screen that
  issued one now reads "the setting that you are looking for is not available
  for your account". press@ failed with `AUTHENTICATIONFAILED` on 25 October
  and stayed broken for a week because the fix looked like typing a new
  password. A mailbox now carries `auth_type` of `password` or `google_oauth`,
  and the OAuth kind authenticates the same IMAP socket with a bearer token
  (`auth: { user, accessToken }` — ImapFlow builds the XOAUTH2 string itself).
  The only scope IMAP accepts is `https://mail.google.com/`, which is full
  mailbox access; `gmail.readonly` works against the REST API and is refused at
  the IMAP handshake, so narrowing it stops every poll. Google classifies it as
  restricted, so **the OAuth client has to be Internal to the Workspace that
  owns the mailbox**, or pass a security assessment — and
  `https://mail.google.com/` must be added to the consent screen's scope list
  in Google Cloud before the grant will run. It is deliberately NOT in
  `connectors/google.js` SCOPES: putting it there would show "read all your
  email" on the consent screen every client sees.
- **`inboxes.imapClient()` is async.** It mints the access token before the
  socket opens, so all three call sites await it, and the two loops that build
  a client per mailbox guard their `client.logout()` because construction can
  now throw before a client exists. `tests/mailbox-oauth.test.js` catches a
  call site that drops the await.
- **Auto-merge fires within ~3 minutes of CI going green**, so a commit pushed
  while a PR is open joins it and a commit pushed after the merge needs a new
  PR. Open the PR in the same breath as the push, not after writing it up.
- **A section's URL base is not its name.** `nav/sections.js` keeps the
  pillar's old leaf: Paid is `/clients/:id/ads`, Earned `/clients/:id/pr`,
  Shared `/clients/:id/social`, Owned `/clients/:id/seo`. Guessing
  `/clients/c1/earned/monitor` in a browser drive costs a whole run. Read
  `base` and `slugOf` (which is `row.slug || row.tab.replace(/_/g, '-')`)
  rather than the label.
- **`RecordingsPage` only ever renders embedded inside a client**, from
  `ClientVideoTab` at Produce → Record. There is no global recordings screen,
  so `clientId` is always set and anything keyed on "am I scoped to a client"
  has exactly one answer.
- **An asset URL you send to an external API has to be bytes, not a path.**
  Generated creative is stored on this box (`generatedMedia.js`), so
  `/api/brand/file/...` is authenticated and relative: the Photoshop fan-out,
  `fetch()` in the library resize and Replicate's reference still were all
  silently broken by exactly that. `generatedMedia.readBytes(row)` is the way
  in.
- **The Anthropic spend card is scoped to Corbel's own API key.** Not the
  organisation. If it says it cannot identify the key, that is deliberate: no
  figure beats the account's figure labelled as Corbel's.
- **`CLAUDE_PRICES` in `costLog.js` was wrong by 3x on three models for
  months.** Check it against the published price list before trusting a cost
  figure, and after adding a model.
- **The admin usage report sends cached writes as
  `cache_creation: { ephemeral_5m_input_tokens, ephemeral_1h_input_tokens }`**
  and no flat `cache_creation_input_tokens`. Reading the flat field alone
  prices a long cached prompt at nothing.
- **A stub that holds state has to be reset at the start of a drive**, never at
  the end, and the Launch backfill stub holds state. The second run of a drive
  that tidies up afterwards fails for reasons unrelated to the code. There is a
  `POST /api/stub/reset-backfill?mode=all|none|partial` for it.
- **`innerText` reports what CSS rendered, not what the JSX says.** A
  `.caption` is uppercased, so `/Keep a copy/` fails where `/keep a copy/i`
  passes. Two drives have now lost time to this.
- **Do not use `pkill` in this container.** A pattern broad enough to catch a
  background node server also matches the shell running the command, and the
  tool call dies with exit 144 mid-script. Stop background tasks with
  `TaskStop`.
- **No client section has a horizontal tab strip.** A new screen is a row in
  `frontend/src/nav/sections.js`, checked both ways by
  `tests/sectionPanel.test.mjs`. See §5 for the panel, the measured widths, and
  why `.app-nav` must stay flat `#000000`.
- **In-content breakpoints are `@container appmain (...)`, not `@media`**, and
  the thresholds are rebased (−322px above 768, −32px below). §5.
- **A number that reaches a client report has to be one you can account for.**
  Earned's "new referring domains" counted every domain the whole site gained
  in a 21-day window after a release, with nothing tying a domain to the
  release: one campaign read 939. `first_seen` in `dfs_referring_domains` is
  **DataForSEO's discovery date**, not when the link appeared, so a newly
  indexed site dumps years of history into one window — never read it as "this
  link is new". The panel leads on `pitched_rds`, domains matching an outlet
  the campaign emailed. When a figure cannot be defended, the fix is a smaller
  honest number, not a caveat under a big one.
- **`dfs_referring_domains` has no unique index on
  `(client_id, captured_at, domain)`.** A capture written twice duplicates
  rows, so count `DISTINCT domain` or a re-run reads as extra coverage.
- **`.grid-2` and `.grid-3` are modifiers for `.grid`.** On their own they set
  columns on a block element and nothing happens. `className="grid grid-2"`.
- **`src/services/mimeText.test.js` fails 4 assertions in a cloud session and
  is not broken.** That container's Node 22.22.0 decodes windows-1252 as if it
  were ISO-8859-1: `new TextDecoder('windows-1252').decode(Buffer.from([0x92]))`
  returns U+0092, a C1 control, rather than a curly apostrophe. The box
  (22.23.4) and CI both get it right, checked on 31 Oct 2026, so journalist
  replies are read correctly in production. Confirm before spending time on it:
  `node -e "console.log(JSON.stringify(new TextDecoder('windows-1252').decode(Buffer.from([0x92]))))"`
  — `"’"` means the environment is fine and the failure is local.
- **`SideDrawer` renders its children while shut** (it slides rather than
  unmounts), so a browser check that grabs `.first()` of anything may be
  holding a closed drawer's field. Target by placeholder or within a scope.

- **Leave this guide truer than you found it** (§8). Correct what your change
  made wrong, record what a future agent would otherwise learn the hard way,
  and nothing else. It is a handover, not a changelog.
- Corbel = `platform.octobercomms.com` (`dev/platform`). Events app =
  `*.pages.dev` (`dev/october-platform`). Never confuse them.
- Deploy is **dispatched for you** by `auto-merge-claude.yml` after a merge
  touching the platform paths (auto-merge bypasses `on: push`, so the workflow
  calls `platform-deploy.yml` itself). Verify the run; dispatch only if none
  appeared. §3.
  Whether you run it yourself depends on the permissions in
  `.claude/settings.json`; this guide cannot grant them and neither can you.
- The sandbox **does** run the full stack (Postgres + backend + Vite +
  Playwright), see §3. Test the real screen; never claim runtime or visual
  correctness from a `vite build` alone.
- **Read the tool result before declaring yourself blocked.** A refusal on one
  command in a compound `a && b && c` says nothing about `b` or `c`. Isolate
  the variable before telling the user a capability is unavailable.
- **Produce's caption templates are DATA, not components.**
  `shared/captions/presets.json` holds **31** styles: 27 ported from Capite
  (MIT, notice kept in the file) and four `measured` ones October derived from
  real reels, which Capite never had. They are compiled to ASS by
  `shared/captions/compile.mjs`, which both the backend renderer and the editor
  preview import so they cannot drift. A 32nd template is one JSON row, as long
  as its `animationType` is one of the eight engines the compiler implements
  (`highlight`, `box`, `karaoke`, `scale`, `pop`, `bounce`, `glow`, `none`); an
  unknown type is not an error, it silently renders as `highlight`. **When a
  test counts templates, count the ported subset and never the total:**
  `tests/captions.test.js` filters `category !== 'measured'` and fixes
  `ported.length === 27` on purpose, because the library grows every time a reel
  is measured and an assertion on the total would break on every addition. That
  is also why this entry said 27 for weeks while the file held 31. Do not add a
  template as a React composition: that is the `StyleA/C/G.jsx` pattern and it
  does not scale past three.
- **The reel checks are advisory and say so on screen.** Seven deterministic
  checks from October's growth plan, in `shared/reelChecks.mjs`. Two things
  about them that took a correction to get right: a check that can only pass by
  absence returns `null` rather than `true` when there is nothing to judge, so
  an empty reel earns no green ticks (a tick there is how an operator learns to
  ignore the panel); and the fact check recognises written numerals, because
  the plan's own exemplar hook ("For two hundred years, every map of the world
  showed a continent at the bottom") carries no digit at all and a check that
  failed it would teach the wrong lesson on its first use.
- **The plan's reach and conversion figures are assumptions, not measurements.**
  The panel says this where an operator reads it. They become findings once
  reach and watch time come back for thirty reels, and not before.
- **Never use ffmpeg's `dissolve` transition.** Despite the name it is a
  per-pixel random-threshold dither, not a cross-fade, and the noise it makes
  is uncompressible: the same 11-second reel was 6.24MB with `dissolve` and
  0.54MB with `fade`. `tests/scenes.test.js` fails if any scene template takes
  it, and flags any template exceeding 700KB a second, which is how this was
  found. I guessed at the zoom headroom first and was wrong; measuring one
  variable at a time found it in two minutes.
- **A client's brand kit may change a caption's typeface, never its structure.**
  `acceptsAccent: false` on the measured presets stops a client's accent being
  applied to a template that highlights nothing. Letting it through turned the
  box under the spoken word orange on `institution`, which is a creator caption
  wearing an institution's clothes, and it is the opposite of why those presets
  exist. A skin that could change size, weight or highlighting would make "the
  Nordic one" mean something different on every account.
- **`client_assets` is the index of everything October has produced**, and the
  only thing that can answer "what have we made for this client". The five
  producing tables (`social_post_media`, `recordings`, `video_projects`,
  `design_pages`, `ad_creative_images`) each stay the record of their own
  production run; this is what makes them findable. Any new producer must call
  `assets.record` or its output is invisible outside the tool that made it.
  `assets.record` NEVER throws at its caller: a render that discarded a
  finished video because the library was briefly unreachable would be far worse
  than one missing row.
- **`ClientVideoPage.jsx` and `ClientEditPage.jsx` have both been deleted**
  (ClientVideoPage noted 2 Nov, ClientEditPage in the November rewrite). Of the
  two features that used to be mounted on them, only one landed: the reel checks
  are on `CompositionEditorPage.jsx`, which `ClientVideoTab` renders for the
  `compose` tab, labelled **Video** in Produce. There is no Edit panel any more,
  and `grep -rn ClientEditPage` returns nothing at all, so a line sending you to
  that file sends you nowhere. `components/CaptionTemplates.jsx` is the one that
  did not land: nothing imports it, so editing it changes nothing a user can
  see. CompositionEditorPage fetches `GET /compose/caption-templates` itself and
  renders its own caption select, which is where a template change belongs. The
  lesson is the one worth keeping, and this entry is now its second
  demonstration: before adding or editing a panel, check that something imports
  the file you are touching. A component with no importer is dead however good
  it looks, and `routeDoors.test.mjs` catches unreachable **routes** only, never
  unreferenced components, so nothing in CI will tell you.
- **Produce's captions are a composition source kind now, not a render op.**
  `ops.caption_template`, `editProcessor.render` and `tests/edit-captions.test.js`
  all went with the wizard, so there is no longer a template path and a
  segment-SRT path to choose between. A caption is a source with
  `kind: 'captions'` whose `transcript` names the clip source whose words to
  use, and `compositionRenderer.buildCaptionAss` is the only thing that compiles
  one. Read `captions.burn` as the social caption render and the example reel,
  not as the composition path.
  **Both halves of this were broken until 8 November and the symptom was
  silence.** The render route called `renderGraph` without a `captionAssPath`,
  so the subtitles filter was never added; and `buildCaptionAss` only accepted a
  literal word array, so the editor's source-id reference resolved to nothing.
  A captioned export returned clean video and reported success. Fixed, and
  guarded by pixel assertions plus a source-reading guard on the route, because
  every guard that existed read the filter string and the string was correct
  both times.
- **The caption format is chosen from the rendered frame, not the requested
  aspect.** An "original" request declares no aspect at all, and a preset
  measured against a 1080x1920 canvas sits wrong on a square one. libass scales
  the ASS canvas to the video, so the aspect ratio is what must match and the
  pixel size need not.
- **Caption modules can be required at the top of a file.** This entry used to
  warn that `require('./captions')` inside `editProcessor` was a cycle, which
  was true of that deleted file and is now the opposite of the advice you want.
  `services/captions.js` pulls in nothing but node builtins and `ffmpegBin`, and
  `whisperWords` sits in `services/whisper.js`, which imports only `fs`, so
  there is no cycle to dodge: `routes/compose.js` takes `whisperWords` at the
  top, and four other callers take `captions` at the top. Do not carry the
  old habit into the composition pipeline, where it only hides the dependency.
- **Every finished composition render is indexed in the library, from the
  ffmpeg `close` handler in `routes/compose.js`.** One call site, so no render
  finishes and forgets to say so. The write is fired without `await` and with
  its own `.catch`, just before the job is marked done: an index row must never
  cost a render that has already succeeded. Two traps in how it is recorded.
  `source` is **`scene_render`**, not `edit_job`, so composition renders land in
  the Library labelled "Scene template" beside the real scene renders; and
  `source_id` carries a timestamp, so every re-render of one composition adds
  another row rather than replacing the last. `editJobs.complete` still exists
  and still writes `edit_job`, but **nothing in the product calls it** —
  `editProcessor.js` and `routes/edit.js` are deleted and no `/api/edit` is
  mounted, so only `tests/edit-assets.db.test.js` drives it, which is why it
  keeps passing. Fix indexing there and the product will not change. The
  three-places rule is still real for any **new** `source` value: the
  `client_assets` CHECK constraint, the `SOURCES` whitelist in
  `services/assets.js`, and `SOURCE_LABEL` in `AssetLibrary.jsx`. Both values in
  play are already in all three, which is why the rewrite needed no migration
  and why the wrong label went unnoticed.
- **The seven-day retention sweep does NOT cover composition renders, and
  nothing else does either.** `videoCleanup.runCleanup` deletes `video-clips/`
  and `video-outputs/`, which belong to the Video Studio (`video_projects`). The
  composition editor writes its renders into the brand uploads root instead, as
  `uploads/<client_id>/render-<compId>-<timestamp>.mp4`, and nothing deletes
  them on a schedule or on demand: `DELETE /compose/compositions/:id` removes
  the row and nothing else, so the mp4 stays on disk and its `scene_render` row
  stays live. `archiveBySource` is called for `video_project` and `edit_job`
  only, so that row is reached by nothing but the nightly `sweepMissingFiles`,
  and only once the file has gone, which nothing makes happen. **A fortnightly
  batch would fill the box**, which is why `video-batch-plan.md` carries this as
  a fix-first item. Do not go looking for `uploads/<client>/edit/` or
  `editJobs.remove`: that was the old pipeline's store and its only deletion,
  and both are unreachable now.
- **A library row is a claim that a file exists, and three things now keep it
  honest.** `client_assets` has no foreign key to any producing table
  (`source_id` is text, because they disagree about key types), so nothing
  cascades and every path that removes a file has to say so itself:
  `editJobs.remove` and `videoCleanup.runCleanup` both call
  `assets.archiveBySource`, and `assets.sweepMissingFiles` runs nightly at
  03:15 beside the retention sweep to catch whatever else. `GET
  /api/assets-audit` (admin) reports the same count without changing anything.
  What the sweep must never judge: a `storage_key` row, which the media store
  resolves, and an external url, which `localPath` hands back unchanged so it
  reads as present. If `localPath` ever stopped doing that, a sweep that looked
  correct would archive every CDN-hosted asset overnight.
- **Edits are served from the edit pipeline's own directory, not the brand
  uploads.** `socialCaptionRender.localPath` is how Tighten, caption render and
  scene render all find a clip, and it only understood
  `/api/brand/file/...`. Once edits appear in the library, every one of them
  answered "that clip could not be found on disk" when a tool next to it was
  used. It now also resolves `/api/edit/file/...` through
  `editJobs.diskPathForUrl`, which keeps the traversal guard. Any new place
  that stores media under its own root needs the same line, or the library
  will offer rows the tools beside them cannot open.
- **An edit render still records no reel judgement.** Word timings exist on the
  template path and the output now has an asset row, but it has no post, so the
  judgement could not join performance until the asset is published. The reel
  that actually goes out is judged on the caption-render path, with its post,
  so recording here as well would add a second judgement for the same reel that
  stays "awaiting numbers" for ever.
- **The reel checks are recorded at production time, not in the browser.**
  `reel_check_results` holds one row per reel produced, written by
  `services/reelOutcomes.record` from `socialCaptionRender`, where the words,
  the template and the duration are all in hand. The panel in the editor runs
  on every keystroke against an unfinished edit; that judgement is worth
  nothing and is never stored. `reelOutcomes.learn` puts those rows beside
  `socialBaseline.score` and reports, per check, the median baseline multiple
  of the reels that passed against those that did not.
- **The eighth check reads the client's tracked search terms.**
  `says_a_term_we_rank_for` asks whether the reel says, or puts on screen, any
  of the client's active `seo_keywords` (top 60 by volume; a list of four
  hundred makes the check true by accident). Matching is whole-phrase on word
  boundaries, never substring: a tracked term like "design" would otherwise be
  found inside "designer" and report a reel as carrying a term it never said.
  Null when the client tracks nothing, because a reel cannot fail a test with
  nothing to test against. The panel and `reelOutcomes.record` read the same
  list from the same place, or a judgement taken on the server and one shown
  in the browser would disagree about what the client is trying to be found
  for. The rule deliberately does not push an operator to force a term in: on
  October's clients that fights the register the rest of the checks protect.
- **Adding a check splits the recorded population, by design.** The eighth one
  moved the fingerprint from `f89b8c8b` to `c92e1bcc`, so every judgement taken
  before it stopped pooling and the panel reports them as excluded. That is the
  cost of a new rule and it is worth paying rarely. `verdict` is now `'all'`
  rather than `'all_seven'`, and the panel's copy counts `result.total` instead
  of saying "seven", because a name or a sentence with a count in it lies the
  first time a check is added.
- **A rule change splits the population, and `RULES_FINGERPRINT` is what keeps
  the two apart.** It is derived from the hype list, the self-promotion list,
  the fact regex, `THRESHOLDS` and the check keys read off `checkReel` itself,
  rather than hand-versioned, because a constant to bump is a constant to
  forget and forgetting it is silent. Change any rule and every row written
  before it stops being pooled; the panel says how many were excluded. If you
  add a threshold, put it in `THRESHOLDS` and read it from there, or the
  fingerprint will claim to cover a number it does not.
- **`Number(null)` is 0, and that nearly turned a withheld baseline into a reel
  that reached nothing.** `socialBaseline` refuses to quote a multiple under
  five comparable posts, so the field comes back null; coercing before testing
  it put those reels into whichever arm they belonged to with a value of zero
  and dragged that arm's median down. Test the raw value for null, undefined
  and empty string before `Number()`. The same trap applies anywhere a nullable
  numeric column meets `Number.isFinite`.
- **A check that nothing varies on is not a result.** If every reel passed it,
  there is no comparison and the passing arm's median must never be printed as
  a lift. Equally, a real sample with no difference is itself the finding: the
  rule does not predict anything for that client, which is worth saying before
  anyone optimises for it.

- **The worked example is the same reel captioned several ways, built from the
  house sample clip and cached.** The cut (tighten plus cutaway) is rendered
  once and each style only re-burns captions over it, so six styles cost six
  burns rather than six edits. `buildSet({ lazy: true })` builds the first and
  names the rest; each video element then fetches its own and builds it on
  demand, which is the difference between the grid appearing in seventeen
  seconds and in ninety-one. A panel showing nothing for a minute and a half
  reads as broken.
- **Do not put `muted` on an example player.** The point of an example is the
  finished thing, and a talking head with its sound off is not it. Audio
  survives every render in the chain (the tighten re-encodes to aac, the
  cutaway and the caption burn both copy it); `tests/example-reel.test.js`
  probes for an audio track, because one stray `-an` would end that silently.
- **The example reports what it could not demonstrate.**
  `services/exampleReel.js` runs the real tighten, cutaway and caption steps
  and reports what it did AND what it could not do.
  That second list is the point: an example that silently leaves out the
  cutaway teaches an operator that cutaways are not a thing this does. The
  cache key carries the sample clip's mtime, so replacing the clip retires the
  example rather than leaving an old render describing footage nobody uses.
- **The house clip ships at four seconds and that is too short for an
  example.** It is sized for caption swatches. The b-roll planner keeps the
  opening and the ending on the speaker, so a four-second clip has no room in
  between and the example honestly reports that it cannot show a cutaway. A
  sample of twenty seconds or more of someone talking, transcribed, is what
  makes the example show all three steps. The source and transcript are
  injectable on `build()` precisely so tests can reach the paths the shipped
  clip cannot.
- **`video-samples/house.mp4` is tracked in git.** Standing in a longer clip to
  verify something overwrites a committed binary, and `git status` is the only
  thing that catches it. Back it up first, or inject the source instead.
- **The wizard is gone.** `pages/MakeAReel.jsx` and `pages/ClientEditPage.jsx`
  were deleted in step 8 of the editor rewrite. The composition editor
  (`CompositionEditorPage.jsx`) is the sole video editor, reached via the
  "Video" tab under Produce. Tighten and B-roll are panels in the clip
  inspector, not separate wizard steps.
- **Rendering uses the composition as it is SAVED IN THE ROW, so flush the
  autosave before handing work to the backend.** `POST
  /compose/compositions/:id/render` reads `data` and `source_assets` out of the
  database and takes only format, resolution and quality from the body: the
  timeline in the browser is never sent. The editor autosaves 1500ms after a
  change, so a render started inside that window encodes the previous cut and
  reports success, which is a file that looks right and is of the wrong edit.
  Export flushes now via `flushSave`, and `transcribeSource`,
  `switchComposition` and `createNew` already awaited a save; a frontend guard
  pins all four, because the fault is entirely in whether two things are joined
  up and no unit test of either half can see it. Sources are referenced by asset
  id and resolved in place out of `uploads/<client_id>/`, never copied into an
  editor directory, so deleting an asset breaks every composition that used it
  rather than leaving an orphan. Footage gets in by upload or from the design
  list, and that is all: the old `/api/edit` API with its `render`, `reopen`,
  `from-recording` and draft/ops model went with `routes/edit.js`, and
  `services/editJobs.js` still exports `reopen` with nothing routed to it, so
  reaching for it is wasted effort. **The "Send to Edit" button on Recordings
  still posts to that deleted route and is dead**; recordings have no path into
  the composition editor yet.
- **Stub Whisper at the network boundary, not on the export.** The one place
  every transcription leaves the box is the `fetch` to
  `api.openai.com/v1/audio/transcriptions` in `services/whisper.js`. Wrap
  `globalThis.fetch` in a `-r` stub and intercept that URL: every line of the
  pipeline then runs for real, and `verbose_json` with word granularity is the
  only shape asked for, so the stub need only answer with a `words` array of
  `{ word, start, end }`. **Do not patch `module.exports.whisperWords`
  instead.** `routes/compose.js` destructures it at module scope, so that route
  holds its own copy of the binding and a later patch never reaches it, while
  `captions.js`, `silenceCut.js` and `socialCaptionRender.js` all re-require
  inside the function and would pick the patch up. That split is the trap: the
  run looks stubbed, because some callers were, and the real request still went
  out from the editor route. There is no `deps` test seam in the composition
  pipeline; the one that lived on `editProcessor.render` went with that file.
- **B-roll planning proposes moments, never footage.** `shared/brollPlan.mjs`
  reads the transcript and says where a cutaway belongs and why; the operator
  picks the clip. Nothing in Corbel knows what is inside a b-roll file, so a
  planner that chose for them would place the wrong shot confidently and be
  caught only on playback. Do not add clip matching without first giving the
  library something real to match on; title matching on filenames is not it.
  The defect worth remembering: the planner only proposed at sentence starts,
  so somebody talking in one unbroken stretch for half a minute got nothing at
  all, which is the reel that needs it most. Long sentences now carry
  candidates inside them.
- **The b-roll render overlays, it does not cut.** `brollRender.overlay` keeps
  the base audio and swaps only the picture for each span, which is what b-roll
  is; a trim-and-concat would drop the speaker mid-word. A clip shorter than
  its span is clamped, never looped, and the result says which spans were
  clipped so the screen can tell the operator. Eight cutaways is the cap: past
  that the filter graph is long enough to be worth refusing rather than
  debugging.
- **Keep a panel mounted after it renders.** Both Produce panels cleared the
  picked asset on success, which unmounted the panel along with the one line
  saying what had just happened: the operator pressed go, waited, and watched
  everything vanish without a word. They now keep the selection and bump a
  refresh key instead.
- **A cut plan must be told the file's length.** `planCuts` works from word
  timings, and a transcript ends at the last word Whisper heard. Without
  `media_s` the plan ends there too, so anything after it is dropped silently
  and the render looks like a successful edit. Three bugs in this one function,
  each found by breaking the guarded line and watching the test stay green:
  the hook guard suppressed whole cuts instead of clamping them (a 3s pause
  starting 0.5s in survived untouched, the worst dead air in the reel); the
  plan truncated at the last word, as above; and two cuts 20ms apart left two
  20ms keep spans, which at 30fps is one video frame plus an audio click, twice.
  `min_keep_s` merges them. A sliver shorter than `min_keep_s` is not speech.
- **`apply` renders the spans it is handed, never a fresh plan.** The panel
  computes `keep` from the cuts still ticked on screen and posts that. If the
  route recomputed, a changed default between the proposal and the render would
  cut something the operator never saw listed, which is the one difference
  nobody checks for. Same reason the apply route records a NEW asset
  (`metadata.tightened_from`) rather than overwriting its source.

- **Two clients in a backfill fixture, never one.** The `client_assets`
  backfill joins through `social_posts` and `ad_creatives` to reach a client,
  and with a single post or a single creative a cross join produces the right
  answer by luck. Both mutations passed against a one-client fixture and failed
  against two. Any test of a join that supplies a foreign key needs at least
  two rows on the far side.
- **The `measured` presets were read off October's own reference reels**, not
  ported. Ten museum reels (Rijksmuseum, Getty, The Met, the Bodleian) were
  analysed pixel by pixel: box opacity from the box against the background
  behind it, glyph height in pixels scaled to 1920, colour sampled directly.
  The finding that matters: not one of the ten animates a single word, and all
  ten set type at roughly a third the size of a creator template. The 27 ported
  presets are the wrong library for that work; the four measured ones are the
  right one. Each carries a `measuredFrom` line so a wrong number can be traced
  back.
- **The sample clip is transcribed on upload** so the gallery's captions match
  the speaker's lips. Without an OpenAI key it falls back to a generic line and
  `sampleStatus().transcribed` is false, which the screen shows rather than
  implying the words are real.
- **Seek AFTER the input when burning subtitles for a still.** `-ss` before
  `-i` resets the output timestamps to zero, so the subtitles filter renders
  whatever is on screen at t=0 of the ASS instead of the moment asked for.
  Every caption preview showed the same frame, usually an empty one, and it
  looked like a template that drew nothing.
- **The caption gallery renders every template over ONE clip**
  (`backend/video-samples/house.mp4`, replaceable from the Produce screen by an
  admin) and caches the results in `video-samples/cache/`, which is gitignored.
  The cache key carries the clip's mtime AND the presets file's, so replacing
  either refreshes every example. Drop that and the gallery goes on describing
  footage nobody uses, silently, which is the failure this is built around.
- **Captions render with ffmpeg and libass, not Remotion, and the reason is a
  bill.** Remotion's free licence covers organisations up to three people;
  past that, a tool that renders video sits in their Automators tier at $100 a
  month minimum. libass has no licence and no meter, and burns a 3.5s
  1080x1920 clip in under two seconds against a headless-Chromium render.
  Before putting anything new on Remotion, check the headcount.
- **Remotion moved 4.0.481 → 4.0.551 on 22 December, and the clips it renders
  no longer carry a silent AAC track.** The video stream is unchanged, same
  bitrate and same crf 18, so the files being 61–84% smaller is the audio
  going away and nothing else. One path did read that track: captioning a clip
  without supplying words extracts its audio for Whisper, and `ffmpeg -vn`
  against a file with no audio stream fails with "Output file does not contain
  any stream". `socialCaptionRender.js` now probes for a track first and
  refuses a silent clip with a reason, the same guard `captions.js` already
  had. If you add another consumer of a rendered clip, do not assume it has
  sound.
  `@remotion/bundler` also switched webpack → rspack, which made bundling 3–4x
  slower: 1.0–4.7s before, 15.5–18.1s after, paid once per process by whoever
  renders first after a deploy. `tests/remotion-contract.test.js` guards the
  three functions `remotionRender.js` calls, and
  `docs/corbel/dependency-audit.md` has the measurements and how to render
  locally (remotion fetches its browser from `remotion.media`, which the
  cloud environment blocks).
- **The 13 typefaces are vendored in `shared/captions/fonts/`** with their
  licences, so a render is identical on a dev box, CI and the server. Do not
  swap that for apt packages or a fontconfig lookup; the point is that the
  same preset produces the same frame everywhere.
- **A caption's body text stays near-white whatever the brand is.** Captions
  sit over ungraded footage, so a client's mid-tone as body text disappears
  over half the shots. The brand shows in the accent word and the typeface.
  `captions.kitFromAssets` also refuses an accent that cannot be read against
  a dark outline, and tells the screen which one it dropped.
- **A test that SKIPs is a test that is not running.** `tests/captions.test.js`
  skips its burn assertions when ffmpeg is absent, so `platform-checks.yml`
  installs ffmpeg and fails the step if it is still missing. Any guard with a
  skip path needs the same treatment or it reports green having checked
  nothing.
- **The press-release highlighter paints longest needle first, and the order
  is load-bearing.** `LAYERS` in `PressReleaseEditor.jsx` is a paint order, not
  a list: each pass splits the text nodes the next pass has to match against,
  so a layer added at the end of the array marks nothing whenever an earlier
  layer is on. The detector layer was written that way and looked exactly like
  a detector finding nothing. `vite build` compiled it and the lint passed it;
  only `tests/browser/highlight.mjs`, which runs the real module in a real DOM,
  catches it. Add a layer at the position its needle length earns.
- **`tests/pangram.test.js` was never in CI** until 26 Oct 2026, so every
  assertion in it predating that date had never run on a runner. Adding a test
  file is half the job; the other half is the `run:` line in
  `.github/workflows/platform-checks.yml`.
- **`new Anthropic()` anywhere is invisible to every cap.** `callClaude` holds
  the global hard cap, so a service that constructs the SDK itself is unseen
  by it, by the per-task cap and by the Pause switch — while still recording
  its spend, so Settings shows money going out that nothing can stop.
  `tests/budget-gating.test.js` exists for this and is only as good as its
  own classification: `services/outreachAi.js` sat in HUMAN_TRIGGERED while
  `classifyReply` ran on the */15 reply poll, which is the fourth file that
  list has had wrong. When you put anything on a cron, check that list.
- **A budget must never be able to stop compliance work.** In
  `outreachReplies.pollReplies` the gate wraps the Claude classification and
  nothing else: marking the send replied, cancelling follow-ups, deterministic
  opt-out detection and out-of-office extraction all run first and are free.
  Five assertions in the budget verification pin that ordering, because a cap
  that silenced opt-out handling would turn a spending control into a legal
  problem.
- **The auto-merge bot's own check run is in the rollup it evaluates.** It is
  posted against the PR head commit, so a naive "every check is green" test
  can only pass when nothing has registered at all — itself included. Combined
  with jq's `all` over an empty array being true, that merged three PRs before
  CI started and declined two that were fully green, on the same afternoon. The
  gate now excludes its own check, requires `backend` and `frontend` to have
  reported when the PR touches `dev/platform/**`, and is tested by
  `.github/workflows/auto-merge-gate.test.js`, which reads the filter out of
  the workflow so the test cannot drift from what runs. If you change that
  filter, run the test.
- **A `check_suite` event from GitHub Actions does not trigger a workflow.**
  Same loop protection as a `GITHUB_TOKEN` push not firing `on: push`. The
  auto-merge bot listened on `check_suite: completed` and so never woke when
  `platform-checks` went green: the only such events reaching it came from
  Cloudflare Pages, which finishes first, so every PR was judged too early,
  declined correctly, and never reconsidered until the `*/30` safety net.
  `workflow_run` does fire for Actions workflows and is what the gate now
  uses. If you add a CI workflow whose result should gate a merge, add its
  `name:` to that `workflow_run.workflows` list.
- **A workflow change runs no checks.** `platform-checks.yml` triggers on
  `dev/platform/**`, so edits to `.github/workflows/**` were entirely untested
  until `automerge-gate.yml` existed. Anything unattended you add there wants
  its own narrow check.
- **A permanent watermark and an improving reader are in tension.** Corbel has
  two scan watermarks: `ooo_scanned_messages` (out-of-office) and
  `outreach_reply_catchup.message_key`. Both exist to stop a second proposal
  of the same thing, and both will happily preserve a bad result forever when
  the code that produced it gets better. Both now re-read: the catch-up
  refreshes rows still `pending`, the OOO scanner re-reads messages scanned by
  an older `READER_VERSION` that produced no suggestion. If you improve a
  reader, bump that constant, and check whether anything else is sitting
  behind a watermark.
- **Never read a mail body by splitting on the first blank line.** Use
  `services/mimeText.js` (`bodyText`), and hand it imapflow's raw `Buffer`
  rather than a UTF-8 string. Both readers used to do the naive split, which
  stored a multipart boundary as the journalist's reply, never decoded base64,
  and left the opt-out keyword scan reading base64 — so a typed "please remove
  me" in an Outlook message was missed for months while One-Click opt-outs,
  which match on the subject, worked fine. Headers may be read off the raw
  string; the body may not. See `docs/corbel/reply-catchup.md` § Reading the
  message.
- **Email opens are not a signal.** Apple Mail Privacy Protection and Gmail's
  image proxy fetch the tracking pixel with no human involved, repeatedly. Any
  threshold built on `open_count` fires on machines: a 3-open "warm journalist"
  rule produced hundreds of false alerts on one release. Clicks and replies are
  evidence; opens are not. See `docs/corbel/press-warm-alerts.md`.
- **MailFlow is a window, not a warehouse — so Corbel reads the mailbox itself.**
  `dev/oc-mail` is deploy tooling plus a branding patch for upstream AGPL
  MailFlow consumed as Docker images; the app source is not in this repo. The
  out-of-office contact feed therefore extracts inside Corbel's own IMAP reply
  poll (`services/outreachReplies.js`), which had been reading those replies and
  discarding the body all along. Before designing anything that needs MailFlow
  to push data to Corbel, check whether Corbel can just read it. See
  `docs/corbel/ooo-contact-updates.md`.
- **The reply poll's three-day window means a mailbox added late never catches
  up on its own.** Adding press@ fixed everything from that moment and nothing
  before it. The backlog pass is the Reply catch-up
  (`docs/corbel/reply-catchup.md`): it scans months, proposes, and writes nothing
  until a person presses go. It has no undo on purpose — both actions it takes
  only stop mail going out, so a wrong apply costs a follow-up, while reversing
  an opt-out would resume mail to someone who asked you to stop. Also: it sets
  `replied_at` to the reply's own date, because stamping a backlog with NOW()
  tells the dashboard everyone replied this afternoon.
- **Reply polling reads a LIST of mailboxes, and a missing one is not a
  reporting gap.** October sends press releases replying to press@ while the
  poll read hello@, so every reply to press@ was invisible — and because
  `looksLikeUnsubscribe()` runs inside that poll, journalists who replied
  "remove me" kept receiving follow-ups. Mailboxes live in `outreach_inboxes`
  (migration 198), not in `OUTREACH_IMAP_*`. Two rules follow: `List-Unsubscribe`
  must name a mailbox that is actually polled, because a header pointing at an
  unread address makes the recipient's client report an opt-out that never
  happened; and "does the polled inbox match the reply-to?" is a question about
  a set, which is why `pollState()` returns `addresses`. See
  `docs/corbel/ooo-contact-updates.md` §10.
- **An automatic feed into the contact list needs an undo, not just a review
  step.** `ooo_suggestions.before_state` records the prior value of every field
  an apply overwrites, in the same transaction as the write, and
  `undoSuggestion()` replays it. Contacts created by an apply are deleted on
  undo only when nothing has been sent to them since; deleting one with an
  `outreach_sends` row would take the send history with it. Do not remove that
  column to simplify the apply.
- **The nearest capitalised word before an address is usually not the person.**
  "Hannah Wintle for Sleeper / Starboard at h.wintle@mondiale.co.uk" yields
  *Starboard*, a magazine, and writing it into a contact's name field produces a
  plausible-looking row with nothing to signal it is wrong. The extractor makes
  the address arbitrate: take the capitalised run the local part corroborates,
  and leave the name blank when none does. Related: `Auto-Submitted` must be
  read by value, because a negative lookahead after `\s*` backtracks to zero
  width and `Auto-Submitted: no` then reads as an auto-reply, qualifying every
  message. Both are covered in `oooExtract.test.js`.
- **Confidence scores from an upstream extractor are a sort key, not a gate.**
  In October's own MailFlow export, 109 of 128 rows sat at 0.95, including 36
  whose address never appeared in its own quote and 22 department mailboxes.
  Gate on evidence (is the address in the sentence? does it match the name?),
  not on the number.
- **`getSetting` was never imported into `routes/settings.js`**, and both call
  sites sat inside catch blocks, so the `ReferenceError` was swallowed and the
  setting silently fell back to its default. `AI_DAILY_ALERT_USD` and
  `PRESS_WARM_ALERTS` had therefore never been read from the database. Fixed in
  the workspace-links change; worth re-checking their stored values.
- **Filtering a state out of a selection query is not enforcement.** Only the
  dispatch gate in `scheduler.js runOutreachSends()` is, because only it runs
  after the state can change. `do_not_contact` was excluded by every audience
  picker and both suppression reports for months while the gate ignored it, so
  anyone opting out after a send was queued still got the email. Any new
  suppression or exclusion goes in that gate, not only in the pickers. See
  `docs/corbel/press-exclusions.md`.
- **AI spend has three layers**, not one: per-feature model choice, per-task
  budgets (`ai_task_budgets`), and the global `AI_MONTHLY_HARD_CAP_USD`. See
  `docs/corbel/ai-budgets.md`. The trap: `callClaude` enforces the global cap,
  but anything calling the Anthropic SDK directly (the researchers, which need
  the `web_search` tool) is invisible to it and must gate itself with
  `budget.taskCapReached(task)`. Wire up every new direct-SDK caller.
- The `costLog.js` price table is hand-maintained and was 25% low on Haiku for
  months. Check it against published rates before quoting any cost figure.
- **A count that does not move reads as "that did nothing".** Country exclusions
  were enforced correctly at dispatch and in the send plan from the start, but
  the audience header counted only the other suppressions, so excluding a country
  left "N to send" unchanged and Daniel had no way to tell it had worked. Whenever
  a rule filters who gets something, the number on screen has to apply the same
  rule and name what it removed, and the test should assert the displayed count
  equals what the send would queue. This is the twin of the older lesson that
  filtering in a picker is not enforcement: enforcement without a visible count is
  just as unusable as a count without enforcement.
- **A hook below an early return is a crash, and `vite build` will not tell you.**
  PressCampaignDetail returns early while the release loads, so hooks added after
  that point run on the second render and not the first; React tears the whole
  page down with "Rendered more hooks than during the previous render". The build
  passes regardless. `npm run lint:hooks` in `dev/platform/frontend` is now the
  guard (the rules-of-hooks rule, nothing else), and it runs on every PR touching
  `dev/platform/**` via `.github/workflows/platform-checks.yml`. Before that
  workflow there were NO checks on a PR at all, which is why the auto-merge bot's
  "every check is green" test was vacuously true.
- **The sandbox really can reproduce a UI bug, and inspection often cannot.**
  Start Postgres (`service postgresql start`), seed a client/campaign/release,
  run the backend on 3001 with `DB_* JWT_SECRET ENCRYPTION_KEY`, `npx vite --port
  5174`, then drive it with the global Playwright at
  `/opt/node22/lib/node_modules/playwright/index.mjs` (it is in neither package's
  node_modules). Auth is an httpOnly cookie, not a bearer token, so log in
  through the page rather than curling a token. The Earned page keeps its tab and
  open campaign in `localStorage` under `omi.earned.<clientId>.tab` / `.campaign`;
  set those before navigating to land straight inside a campaign instead of
  clicking through. Listening for `pageerror` gives the real message in seconds.
- **There are two contact tables, and they are not interchangeable.** Press sends,
  audiences and the Settings media library all use `outreach_contacts`. The
  journalist profile page at `/media/journalist/:id` reads `pr_contacts` through
  `/pr/contacts/:id`, and `pr_outlets` (which has `region` and `domain`, but no
  `country`) is the publication side of that older PR module. Adding a field to
  "the journalist record" means picking one; putting it on both creates two
  columns to keep in sync. Country went on `outreach_contacts` because that is
  what sending reads. See `docs/corbel/press-countries.md`.
- **`outreach_contacts.kind` decides which half of the product can see a
  contact, and it defaults to the wrong one.** `media` and `industry` are the
  shared press list; `prospect` is private per-client business outreach. Every
  press surface filters on `kind = 'media'` and the column defaults to
  `'prospect'`, so a write that does not state the kind creates a contact no
  press surface will ever return, with no error to say so. That is how the only
  single-contact form in the product spent months filing journalists as
  prospects. Any new path that creates a contact states its kind; the create
  route whitelists it against `VALID_KINDS` and `tests/contact-create.test.js`
  holds the line.
- **The library has no unique index on email.** Duplicates are prevented in the
  application, by `pressImport.findExisting` (email, else name + company), which
  both the paste importer and the hand-add route use so "the same person" means
  one thing. A create that matches attaches the existing record to whichever
  clients were asked for and returns it flagged `already_in_library` rather than
  inserting; it never re-kinds or overwrites what is filed, because a silent
  overwrite of a record with coverage against it is worse than a duplicate.
- **A ratio is not a ranking.** Social winners were ranked on interactions /
  reach, which puts the smallest posts first: 3 likes on 10 reach scores 30% and
  beats a reel that took 900 interactions on 40,000. The "heater" flag was
  pooled across every platform and format, so on an account where reels
  out-reach everything, every reel was a heater and no LinkedIn post ever was.
  `services/socialBaseline.js` replaced both with a per-cohort leave-one-out
  median and a stated multiple. Three rules make it honest: a post is never in
  the baseline it is measured against; under five comparable posts the scope
  drops to the whole account and `baseline_scope` says so, and under five in
  total there is no multiple at all; and the engagement rate is withheld, not
  printed, below 100 reach. The multiple is also what the generation prompt
  grounds on, so a batch is modelled on posts that genuinely travelled rather
  than on small-reach artefacts.
- **`engagement_rate` is in percentage points, everywhere.** 2.3 means 2.3%.
  `socialOverviewReport` stored the average and then multiplied by 100 again in
  the client-facing summary prompt, so a 2.3% account was described to the
  client as 230%. It is also null by design under the reach floor, so any
  consumer must exclude it rather than coerce it to a zero that drags an
  average down. `socialBaseline.test.js` pins both.
- **A derived field needs to say where it came from.** Country is inferred from
  the outlet, the location text or an email TLD, and the operator excludes
  countries from a send on the strength of it, so `country_source` is stored
  alongside and shown in the UI. Unresolved stays NULL rather than being guessed,
  ambiguous inputs ("Birmingham", `.co`, an outlet region of "EMEA") resolve to
  nothing, and the coverage percentage is surfaced because a filter over 30% of a
  library is not the filter it looks like.
- **Prefer an unrepresentable state to a check you have to remember.** A press
  release can have several audiences, each with its own copy, and a contact in two
  of them would receive two different pitches a day apart (the frequency cap
  reschedules rather than drops). Rather than a dedupe screen, the audience lives
  on `outreach_campaign_contacts`, whose primary key is
  `(campaign_id, contact_id)`, so the second membership row cannot exist. Also
  note what was NOT done: `outreach_sequences` has 46 call sites and the send
  queue `CROSS JOIN`s it, so per-audience sequence rows would have handed every
  recipient every audience's emails. The copy lives on the audience row and is
  overlaid at render time instead. See `docs/corbel/press-audiences.md`.
- **An AI extraction that returns nothing must fail, not return nothing.** The
  paste-and-sort contact importer made one Claude call with the input cut at
  12,000 characters and `max_tokens` at 3,000. Past roughly 50 contacts the JSON
  reply truncated mid-object, the all-or-nothing parser returned `[]`, and the
  import reported "0 added, 0 updated" over a real list. The operator saw a
  success toast and an empty audience. Three rules came out of it: give a bulk
  extraction a deterministic path when the input is structured (a CSV with an
  email column now skips the model entirely), chunk anything you send to a model
  so one reply cannot reach the cap, and never let an empty result return
  success. `callClaude` hands back text only, so a caller cannot see
  `stop_reason: max_tokens` and must not assume a parse failure means empty
  input. Guarded by `backend/tests/press-import.test.js`.
- **That same bug then happened again, because the lesson above was written
  about one function.** The WordPress plugin's Blog Autopilot asked for 2,200
  tokens, got a profile object cut off mid-string, and reported "could not read
  a structured profile" with 180 characters of the reply quoted as if that were
  evidence. Two things made it bite. `MODEL_DRAFT` is `claude-sonnet-5`, which
  runs adaptive thinking whenever a request omits `thinking`, and `max_tokens`
  caps thinking and visible text **together** — so a budget sized for the JSON
  is spent reasoning before any JSON is written. And `callClaudeProxy` dropped
  `stop_reason` exactly as `callClaude` did, so the plugin could not tell a
  truncated reply from one that was never JSON. Use
  `callClaudeProxyDetailed` when you need `stop_reason`; `callClaudeProxy`
  still returns text alone for `referenceVision` / `referenceStructure`. The
  proxy ceiling is `PROXY_MAX_TOKENS` (16,000): a plugin asking for more is
  clamped silently, which is how a raised limit can appear to do nothing. The
  same sweep found `temperature: 0.6` on the blog writer — Sonnet 5 and Opus 5
  return a **400** for a non-default sampling value, so that step could never
  have succeeded, and the route turned the 400 into "Generation failed
  upstream". It now passes a 4xx message through. Plugin-side guards:
  `dev/october-mi-wp/tests/model-params.php` reads the call sites and fails on
  a small budget or a sampling parameter; `tests/truncation.php` checks that a
  cut-off reply is reported as cut off. Both are mutation tested.
- **Shops are `services/ecomTypes.js`, not a literal pair.** The check
  `connector_type === 'shopify' || 'woocommerce'` was written out in five
  places and adding Stripe meant editing five and hoping. One of them was an
  if/else, so a client on any third shop silently got no e-commerce section in
  their report.
- **A connector's own currency, never a hardcoded symbol.** The report builder
  printed £ on every e-commerce row whatever the store billed in. Harmless
  while every shop was sterling; the first dollar client makes it a wrong
  number in a direction nobody checks. Every ecom summary carries `currency`.
- **Stripe quotes amounts in the currency's smallest unit**, and the divisor
  is per currency — 1000 is £10.00 but ¥1000. It comes from the runtime's ISO
  4217 data (`Intl.NumberFormat(...).resolvedOptions().maximumFractionDigits`)
  rather than a table in the file, because a hardcoded list goes stale
  silently. `docs.stripe.com` is outside this container's allowed domains, so
  Stripe's own table has never been checked against ISO here.
- **`false ?? null` is `false`, and that is the point.** A boolean column
  being set to false is the only write anyone makes to it, so a falsy check in
  a PATCH/PUT handler discards the one value that matters.
- **Mutate the code and watch the test fail.** Three tests in one session
  passed for the wrong reason — an `||` clause that was always true, a case
  that never matched the code path it named, and `getBoundingClientRect()`
  reporting a box inside a closed `<details>` (use `checkVisibility()`). All
  three were written carefully. Care is not the control; mutation is.
- **A scripted edit needs `assert old in s`.** A python `.replace()` that
  matches nothing changes nothing and says nothing, and the suite goes green
  with the new assertions never run.
- **A remote fetch takes its size cap from `src/utils/httpLimits.js`.** All
  nineteen cheerio consumers in `src/services/` fetch what they parse, every
  one from a source somebody else controls, and a timeout bounds how long that
  takes, not how big it is. Three traps, all of
  which fail silently: an over-cap response carries **no `err.response`**, so a
  retry loop keyed on `err.response?.status` reads `undefined` and re-downloads
  the page it is refusing; `validateStatus: () => true` does **not** suppress
  it; and `needsStealthFetch()` returns true for `status === 0`, so in
  `utils/fetchHtml.js` an over-cap page goes to the FlareSolverr sidecar unless
  something stops it first. `tests/response-size-cap.test.js` holds all three
  and pins axios's error wording, which is what the classification matches.
- **The cap bounds size, not depth, and the `domutils` advisories are about
  depth.** Cheerio on the installed stack throws
  `RangeError: Maximum call stack size exceeded` on a **55 KB** page nested
  5,000 deep, which is 0.6% of the 8 MiB cap. Six `domutils` advisories are
  open and **accepted, not fixed**: `domutils@4.1.2` is patched and cannot be
  taken, because `cheerio@1.2.0`'s parse5 tree adapter calls an API it removed
  (`adapter.isTag is not a function`, all seven checks of
  `cheerio-parse5-contract.test.js`). Tried and reverted on 23 December. **Do
  not try the override again** — one upstream cheerio release clears all five
  packages. Before repeating any claim here, run
  `node scripts/audit-check.js --all` and read **node's** exit code, not
  `tail`'s. `docs/corbel/dependency-audit.md` has the six and the state.
- **`audit-check.js` runs last in the `backend` job, and must stay there.** It
  sat at step 55 of 187 with no `continue-on-error` anywhere in the workflow, so
  while it failed the job ran 56 steps and **skipped 130** — every guard added
  after it, new ones included, one of which had never executed on a PR. Moved
  to the end on 1 January. It has been red since 23 December and a red audit
  now costs nothing but itself. Keep it last, and keep the habit: a guard with
  a step is not a guard that ran, so check the run before you claim a change is
  protected.
- **The 23 December audit work is in open PR #2222, not on `main`.** That is
  why `main` still reads "zero findings" and carries `html-to-docx`, a
  dependency nothing imports. Expect the audit numbers in a doc to disagree
  with the ones you measure until it merges.
- L1 masthead stays **big** (display title + kicker), matching Settings.
- One "Leads" screen now: Biz dev→Leads, and it stays a table. The client-side
  one is Convert→Outreach→Prospects, renamed off the collision.
- L5 pattern = add an `embedded` prop to the detail modal, then `ListDetail sidebar`.
- Don't brand Corbel "nvelope".
- The real next prize is **Phase 3 (GTM Brain)**, not more table refactors.
  It is scoped as of 2 November: `docs/corbel/gtm-brain.md`. The L5 two-pane
  tail is closed, so "convert X to two-pane" is no longer work to pick up.

## 11. Reading CI on a PR (this cost nine commits on 1 November)

This repo reports through **check runs**, not commit statuses. Any call that
returns commit statuses answers `{"state":"pending","total_count":0}` whether
CI is running, green or red, and says exactly that when every check has already
failed. Nine commits went up on red before a batch of webhook notifications
made it obvious.

Read the check runs for the head SHA:

```bash
gh api repos/octobercomms/claude/commits/<sha>/check-runs \
  --jq '.check_runs[] | "\(.conclusion // .status)\t\(.name)"'
```

Treat `total_count: 0` from any status endpoint as **no information**, never as
"still going".

**Run the whole suite, not your own guards.** The backend job enumerates
**173** standalone `node tests/*.test.js` guards (it said "about 64" until
1 January 2027, which was years of suites out of date), and `npm run test:units`
does not touch them. Both failures that day were existing guards broken by a
change, not new ones:

- `imapClient()` became async for the Gmail token, so `imap-client.test.js`
  got a Promise and died on `client.listenerCount is not a function`.
- the `lazyChunk` rename broke the `lazy(() => import('./ClientDesignPage'))`
  pattern in `design-studio.test.js`, the same way it broke
  `shareLinkWeight.test.mjs`.

Both are the same shape: **a signature or an identifier you changed is
pinned by a guard somewhere else.** After any rename or signature change,
grep the test directories for the old spelling before pushing.

To run the backend job locally, pull the commands out of the workflow rather
than listing files, so a guard added to CI and not to your script cannot hide:

```bash
grep -oE 'node tests/[A-Za-z0-9._-]+\.js' .github/workflows/platform-checks.yml \
  | sed 's|^node ||' | sort -u > /tmp/suites.txt
cd dev/platform/backend
while IFS= read -r t; do
  node "$t" </dev/null >/dev/null 2>&1 || echo "FAILED: $t"
done < /tmp/suites.txt
```

It takes about twenty minutes; `captions.test.js` needs ffmpeg and is the slow
one.

**`</dev/null` is not optional, and leaving it out invents a failure.** This
command used to pipe the list straight into `while read`, and
`cues-audit.test.js` runs ffmpeg with `stdio: 'inherit'`, so ffmpeg inherits
the loop's stdin and eats bytes out of the list. The next line comes back
truncated — `eadline-inference.test.js` — and the loop reports
`deadline-inference` as FAILED with `Cannot find module`, on a suite that
passes 14/14 when you run it on its own. Cost a session twice on 1 January 2027
before the mangled path in the output was read rather than skimmed. **A FAILED
line whose path looks wrong is the harness, not the suite: run that one suite
by itself before believing it.** Also read node's exit code, not the exit code
of whatever you piped it into: `node x.js | tail -40` reports `tail`'s 0 however
hard `x.js` failed, which is how `scripts/audit-check.js` can look like it
passed on sixteen findings.

**`npm run test:browser` needs the browser path in this container.** Playwright
looks for `chrome-headless-shell` at a path that does not exist here and
prints "Please run npx playwright install", which is wrong advice — installing
again gets a second browser the test still will not find. Run it as
`PW_CHROMIUM=/opt/pw-browsers/chromium npm run test:browser`.

## 12. A provider above the router must not ask an authenticated question

On 1 November, within the hour of a deploy, Daniel reported "the login screen
is flickering for Corbel". It was not a flicker. Driving the built app in
Chromium with no session counted **94 full page loads in six seconds**.

The chain, which no diff makes visible:

1. `FeatureCostProvider` wraps `BrowserRouter` in `App.jsx`, so it mounts on
   every page, including every page reachable without a session: the login
   form, a client's share link, a proposal, an approval, a password reset.
2. It fetched `/settings/usage/feature-costs`, which sits behind
   `router.use(authenticate)` in `routes/settings.js`. Signed out, 401.
3. `utils/api.js` answered a 401 with `window.location.href = '/login'`.
4. That reloaded the app, which remounted the provider, which asked again.

Three lessons, in descending order of how much they will cost the next agent:

- **A 401 redirect to a page you are already on is a loop, not a recovery.**
  All three transports in `api.js` (fetch, the XHR upload, `download`) now go
  through `utils/bounceToLogin.js`, which refuses the trip on `/login` and on
  every public token route. Add a public route to `App.jsx` and add its prefix
  there; `tests/login-flicker.test.js` cross-checks the two lists and fails if
  they drift.
- **Anything mounted above `BrowserRouter` runs on the signed-out pages.**
  Gate it on `isAuthenticated` from `useAuth`, with the flag in the effect's
  dependency array so it still fires once the session arrives.
- **The blast radius was not the login screen.** Every public share link,
  proposal and approval page was in the same loop, which is the client-facing
  half of Corbel. A report about one screen is worth checking against the whole
  class of screens it belongs to.

Reproducing it took one Playwright page with `p.on('load', …)` counting, a
route handler fulfilling `**/api/**` with a 401, and three seconds of waiting.
That probe belongs in the scratchpad of any session that touches auth, the api
layer, or a provider above the router.

## 13. Three things from 1 November afternoon

### A follow-through that stopped at one call site

I removed `window.prompt()` from the Journalists delete and wrote the reason
in the commit message: in some embedded views it shows nothing and returns
null, so the code after it never runs and the button reads as broken. Then I
left the other fourteen alone. The argument was on record and the behaviour
was still live, which is worse than never having made the argument.

They now go through `context/PromptContext.jsx`: a modal, a promise, null on
cancel. `tests/no-window-prompt.test.js` fails if one comes back, and it
caught a fifteenth within a minute of being written.

**When you establish a rule, grep for every instance of it in the same
session.** The reasoning is the expensive part; applying it to thirteen more
lines is not.

### A check that was about to accuse every client

Four Setup scans failed for one client because its domain has no DNS record.
Fixing that means a DNS lookup, and a DNS lookup has a trap: `ENOTFOUND`
means "that name is not there" and it also means "this machine has no
resolver", and nothing in the error distinguishes them.

Writing the check in this sandbox proved it instantly — `google.com` read as
"no DNS record". Shipped, that would have told clients with working websites
that their domain does not exist.

`utils/domainExists.js` believes a negative only when a control name that
certainly exists resolves from the same host at the same moment, and returns
`{ exists: true, known: false }` otherwise. **Every caller must read
`known && !exists`, never `!exists`.**

### The drives run in CI now (2 Nov 2026)

`dev/platform/drives/` holds the stub, 27 drives and 6 probes; see
`docs/corbel/browser-drives.md`. They used to live in a session scratchpad and
die with the container, then they were committed, and from 2 November the
`drives` job runs every `drive-*.mjs` against the stub on every PR. Import
Playwright from `./pw.mjs`, never an absolute path.

**A drive asserts and exits non-zero. A probe prints and decides nothing.**
`probe-*.mjs` is excluded from CI on purpose. The names matter because ten
files called `drive-*` could not fail a run: five counted failures and still
exited 0 — including the five that verified the review-plan PRs — and six had
no assertions at all. `drives-portable.test.js` now fails if a drive loses its
exit code, if a probe grows assertions, or if the CI job stops globbing.

Two things that made this worth doing, both found by doing it:

- **Nothing had run them since they landed**, so three were asserting a kebab
  and a `/database-tools` page hours after both were deleted, and
  Database → Publications shipped broken and stayed broken for a day. The one
  thing that opens that screen is a drive.
- **The stub died on the first drive that asked for a missing file.** An
  uncaught ENOENT inside the request handler ended the process, so every later
  drive failed with a connection refusal in about a second — thirty red
  drives, none of them about the app. Every request is wrapped now, and the CI
  job pings the stub between drives rather than assuming it survived.

The whole suite is about six minutes, which is why it is its own job rather
than bolted onto the frontend one.

### The browser harness is a second copy of App.jsx's provider stack

Adding `PromptProvider` to `App.jsx` and not to `tests/browser/entry.jsx`
turned the frontend job red on a PR whose lint, units and build were all
clean: the harness mounts `ClientDesignPage` standalone, so `usePrompt` threw
at render.

That is the browser suite doing its job. What it caught was me pushing
without running it, which my own loop requires precisely because lint and the
build cannot see a render-time throw.

**Run `PW_CHROMIUM=/opt/pw-browsers/chromium npm run test:browser` before
every push that touches a component.** It is about ninety seconds.

`tests/harness-providers.test.js` now fails when `App.jsx` grows a provider
the harness does not have, so the next one is caught in a second rather than
a CI cycle. It also found `FeatureCostProvider` missing from the harness all
along — invisible because its hook has a default rather than a throw.

One more thing that suite taught: `smoke.mjs` drove the set rename through
`page.once('dialog', …)`, which is a native `window.prompt`. With the prompt
gone, that waited for a dialog that never came AND left the replacement modal
open across every later check, so one change produced two unrelated-looking
failures. A harness that drives native dialogs is coupled to the thing you
are most likely to remove.

## 14. Guards that pin the wrong thing (1 November, PRs 2, 3 and 4)

Three guards written earlier the same day failed on a later PR in the same
run. None of them caught a bug; each had pinned an incidental detail instead
of the thing it meant to protect.

| guard | pinned | broke when | now pins |
|---|---|---|---|
| `pr2-nav-session` | `exactly 2` links to `/database-tools` | PR 3 added four more | each list's drawer by name and tab |
| `pr1-review-fixes` | the string `"Upload a clip"` | PR 4 replaced the button | `<ClipDrop clientId=`, the thing footage comes in through |
| `pr3-database-tools` | one match of a `new Error(…)` shape | a second throw site already had it | the count of both throw sites |

The pattern is the same each time: the assertion was easy to write from the
diff in front of me, and described the code rather than the decision. Relaxing
a count to "at least" is not the fix — it makes the guard weaker without
making it right. Name the thing.

### Two traps found writing those guards

**`stripComments` eats from a `/*` inside a string.** The helper every guard
copies strips `/* … */`, and `accept="video/*,image/*"` opens a comment that
closes at the next real `*/` — taking the file with it. An "is this gone"
check then passes because the code it was looking at was deleted by the
reader. Strip only for absence checks, and read the file raw for presence
checks. `ClientDesignPage.jsx` and `ClipDrop.jsx` both trip it.

**`indexOf('<Thing')` matches `<ThingX`.** A rename slips past it. Pin the
attribute.

### A status readout has to run the same checks the thing it reports runs

Blog Autopilot's screen said "Autopilot is on. Next run in 6 days" by reading
two values: the autopilot checkbox and `wp_next_scheduled()`. The cron entry
point, `OctoberMI_Blog_Scheduler::run()`, returns early and writes only to the
log on four conditions the screen knew nothing about — module off, cost cap,
rate limit, site never learned. So a site that reached its monthly cap in
January showed a confident green status all year and published nothing. The
status was accurate and useless: "autopilot is on" was true the entire time.

The fix is structural, not a matter of adding cases. `decide_state()` takes
the same predicates `run()` calls (`generation_blocked()`, the Context Pack
check) and the ordering between them is the design — which of several true
things you say first. It takes its inputs as an array so the ordering is
testable without WordPress.

Anywhere a screen reports what a background job will do, read the job's own
guards. If the readout can disagree with the worker, it is decoration.

### `human_time_diff()` is unsigned

WordPress computes `$diff = (int) abs( $to - $from )`. So
`human_time_diff( time(), $next_run )` renders "3 weeks" whether the run is
three weeks away or three weeks late, and the reassuring reading is the one
you get. On WP-Cron, which fires on site requests and stalls on a quiet site,
late is a normal state. `OctoberMI_Blog_Module::when_label()` wraps it with the
sign. Do not print `human_time_diff` against a scheduled time directly.

### `wp_schedule_event()` on every settings save silently moves the schedule

`reschedule()` ran on every brief save and set the next run to
`time() + $interval`. The brief is the one thing on that screen anybody goes
back and edits, so the most ordinary action on the page pushed the next post a
cadence away and then reported the new date as though it had always been the
plan. On a weekly cadence, editing the brief weekly means nothing is ever
written, and nothing in the UI says why.

A reschedule should preserve the pending event when the recurrence has not
changed — `wp_get_scheduled_event()` gives you `->schedule` to compare. Keep an
overdue timestamp too: WP-Cron fires a late event on the next request, so
replacing it pushes an already-late post another cadence out.

### Rendering an admin screen without a WordPress install

There is no WordPress or MySQL in the cloud container, so admin screens went
unverified, or got checked against a hand-built replica of the markup — which
tests the replica. Executing the real `render_page()` against a shim is both
stronger and not much more work: define the WP functions it calls, stub the
October collaborators, seed the options, `ob_start()`, and wrap the output with
the real `admin.css`.

Doing that for all eight autopilot states found three faults that reading the
code had not: a stat row promising a date beside a headline saying the engine
could not write, a first-run headline printing a bare date while the stat
beside it marked the same date as an estimate, and
`.octobermi-card form { display: inline-block }` collapsing any `width: 100%`
field inside it to a few characters.

The shim lives in the session scratchpad rather than the repo, since it is a
development aid and the plugin ships no test harness. Rebuild it from this
description; it is about 200 lines.

### A watchdog cannot share a heartbeat with the thing it watches

The Blog Autopilot stop alert checks whether autopilot is still writing. The
obvious place to put that check is the autopilot's own cron callback, and it is
the one place it cannot go: the most common failure is the cron event itself
disappearing, and a check on a hook that no longer fires reports nothing
forever while looking perfectly healthy in the code.

`OctoberMI_Blog_Alerts` owns `octobermi_blog_watchdog`, re-asserts its own
schedule from `init` on every request, and also checks on `admin_init` at most
hourly.

Be precise about what that buys, because the first version of this note was
not. A separate event protects against the *autopilot hook* being unscheduled,
which is the common break and the one a caching or optimisation plugin causes.
It does not protect against WP-Cron itself being dead, because the watchdog is
a WP-Cron event too. Nothing scheduled inside WordPress can report that
WordPress stopped running schedules; the `admin_init` check narrows the gap to
"somebody opens wp-admin", not to zero. An outcome check (`too_quiet()`: no
post for two cadence periods) catches the rest *once somebody looks*, which is
a different promise from an email.

The rule that generalises: give a reporter its own clock, and then write down
which failure that clock still shares with its subject.

### An alert's hard part is the silence, not the send

Sending is four lines. What makes an alert worth having is everything it
refuses to send, because the first false alarm trains somebody to filter it and
then the real one is invisible too. Three rules earned their place here:

- **Transient conditions are not faults.** `generation_blocked()` returns one
  sentence for three different conditions, one of which (twelve manual
  generations in an hour) clears itself. An alert reading that sentence would
  email "autopilot has stopped" after an afternoon of pressing *Write one now*.
  It now returns a code alongside the sentence; decisions read the code.
- **A deliberate switch is not a fault.** Autopilot off, or never set up, sends
  nothing.
- **A threshold for a human is not a threshold for an inbox.** The screen calls
  a run overdue after twelve hours, which is right in front of somebody. WP-Cron
  fires on traffic, so emailing on that would email most quiet sites most weeks.
  The alert waits three days.

Then: confirm before reporting (the same cause on two checks six hours apart,
so a deploy passes quietly), report once per episode however long it lasts, and
send one all-clear, but only if an alarm was raised.

There is a third state between a fault and health, and missing it costs an
email. `stop_cause()` first returned `''` for everything that was not a stop,
which made "switched off" read as "writing again". `QUIET` fixed that case and
only that case: a per-hour limit, a run short of the lateness threshold and a
hand-made failure still returned `''`, and `decide()` read `''` plus an open
episode as recovery. Autopilot fails on its schedule, somebody presses *Write
one now* to see whether it is really broken, it fails too, and the next check
emails "Blog Autopilot is writing again".

So there are three, not two: `QUIET` closes the episode silently (a switch
somebody threw), `HOLD` changes nothing at all (transient, and not writing),
and `''` means writing. The general shape: when a classifier's "no" has more
than one meaning, every caller silently picks one of them, and the one it picks
is whichever the author happened to be thinking about. Give each meaning a
name. The unknown-code fallthrough belongs in `HOLD` too, so the next state
code added to `decide_state()` cannot clear an open alarm by being unfamiliar.

The cost of all that restraint lands on the screen, and it is easy to miss.
Every exclusion above is a state where the Autopilot card shows a stop and no
email is coming. The first version of the card told all of them "one email goes
out at the next check", which is the single worst thing it could say: somebody
reads it, stops watching, and nothing ever arrives. `watch_line()` therefore
runs `stop_cause()` rather than branching on the state code, and
`no_email_reason()` gives each exclusion its own sentence. The general form: if
a classifier decides what gets sent, the UI must ask the same classifier, not
re-derive the answer from the state that fed it.

### A `<form>` inside a `<p>` is not inside it

The "nothing is watching" warning is a coloured band with a one-click button in
it. The PHP nested the `<form>` inside `<p class="octobermi-autopilot-watch">`,
the CSS said `display: inline`, and the rendered page put the button on white,
below the band, with a gap: a problem in one block and its remedy stranded in
another. A `<form>` start tag closes an open `<p>`, so the parser had already
ended the band. Nothing in the source showed it and no CSS could have fixed it.

This is the same lesson as the structural check below, one layer out: the file
is not the page. If a change is about what somebody sees, render it and look.
The shim exists for exactly this, and this bug is why `tests/alerts.php` now
reads that one tag out of the raw file.

### A structural check passes when the line moves out of the path

`tests/alerts.php` asserted "the state is stored before the email is sent" by
comparing `strpos()` of two strings in the source. A mutation that moved the
store inside an early `return` passed it: the lines were still in that order
and the store no longer ran on the sending path, so the site would have emailed
once per check for as long as the stop lasted. The exact failure the whole
feature is arranged to avoid, and the test could not see it.

Grepping source can prove a name is absent or that a hook is registered. It
cannot prove an ordering, because ordering is about execution. `check()` was
split so `evaluate( $state, $now )` could be run against a dozen stubbed WP
functions; thirty simulated days then prove one email, which is the only form
of that test a moved line fails.

Two related traps in the same file, both of which produced false passes first
time: a structural check that scans the raw file will match the class comment
explaining why the thing must never be done, so strip comments with
`token_get_all()` before scanning; and asserting "the subject contains no cause
slug" fails on `engine` and `failed`, which are ordinary English words. Assert
that each cause has wording distinct from the fallback instead.

### Mutation-testing is what found all of this

Thirty-four mutations on PR 4, two survivors, both of them a test that could
not tell the state it was asserting from a different route to the same status
code. One was reaching an unreachable branch (`base64,` fails the data-URL
pattern before the zero-length check runs; `base64,=` is the input that
reaches it). The other answered 400 either way, from a validation message in
one case and a thrown `path.join(root, null)` in the other — so the assertion
now reads the message, not just the code.

### The mutation harness has to back up everything the mutation touches

The PR 5 run mutated `shared/edl.mjs` and `shared/edlPlay.mjs` with a harness
whose backup covered `frontend/src` and `backend/src` only. `restore` quietly
did nothing for those files, so four mutations **accumulated** instead of
reverting: by the fourth, the file under test held three earlier faults as
well, and "caught" no longer said which one did it. Re-run with `shared/` in
the backup, all four were genuinely caught — but the first run's results were
worthless, and the repo was left holding a renamed export and two deleted
guard clauses until `grep` found them.

If a harness mutates a path, that path goes in the backup. Check what the
tree holds after a run, not only what the run printed.

## 15. Accounts module

The Accounts section lives under Settings > Accounts and handles automated
bookkeeping for October Communications. It connects to Xero via OAuth2 for
bank reconciliation and uses a three-tier classification system: a
deterministic rules engine first, the supplier brain for known payees, and
Claude AI for unknowns. The Friday digest reports what was found and what
still needs a human eye.

**The module reads Xero and never writes to it.** The stated goal used to be
that most bank lines "arrive pre-coded in Xero before Daniel opens it", and
pursuing it is what put 236 fictional transactions in the live books. A line
cannot arrive pre-coded without something creating it, and the Xero object
that can be created has no draft state. The goal is now that Daniel opens
Xero and Corbel has already worked out what each line is, in Corbel. See
`docs/corbel/briefs/xero-write-freeze.md`.

Worth noticing before building anything here: this guide has said for months
that the Chrome extension is "strictly read-only" and called it a compliance
requirement, while the backend beside it was posting approved transactions on
a weekly timer. The discipline existed. It was written down about the wrong
component.

### Architecture

| Layer | Files |
|-------|-------|
| Migrations | `238_accounts_module.sql` (9 tables), `239_accounts_task_budget.sql`, `240_pension_deadlines.sql`, `242_supplier_brain.sql`, `243_supplier_brain_queue_link.sql`, `244_drive_subfolders.sql`, `245_inbox_invoice_scan.sql`, `246_extension_tokens.sql`, `247_supplier_codings_and_transfers.sql` |
| Xero connector | `backend/src/connectors/xero.js` (OAuth2, encrypted tokens, rate-limit retry) |
| Services | `backend/src/services/accounts/` (rules, classify, reconcile, invoices, deadlines, digest, vatPack, driveScanner, emailScanner, fxTracker, suppliers, precode) |
| Routes | `backend/src/routes/accounts.js` |
| Frontend | `frontend/src/components/accounts/AccountsPanels.jsx` |
| Settings page | `frontend/src/pages/SettingsPage.jsx` (overview tab + accounts section) |
| Chrome extension | `extension/` (manifest.json, background.js, content.js, popup.html/js) |
| Tests | `backend/tests/accounts-vatPack.test.js`, `accounts-reconcile.test.js`, `accounts-fx.test.js` |

### Key tables

- `xero_connections` stores encrypted OAuth tokens (one row per tenant)
- `acct_rules` is the deterministic rules engine (payee pattern matching)
- `acct_reconcile_queue` holds bank lines awaiting or completed review
- `acct_confirmations` is the audit trail for every confirmed line
- `acct_vat_exceptions` flags suspicious VAT treatments for review
- `acct_invoice_matches` links Google Drive files to queue items
- `acct_tax_deadlines` tracks VAT, CT600, PAYE, PENSION filing dates
- `acct_fx_events` tracks FX gain/loss on non-GBP invoices
- `acct_digests` stores weekly summary snapshots
- `acct_suppliers` the supplier brain (migration 242). Stores display name,
  match patterns (text array, because Wise renders payees inconsistently),
  account code, VAT treatment, confidence counter, cadence and amount range.
  Also has `type` (`expense` or `transfer`) and destination bank account
  fields (migration 247) for inter-account transfers.
- `acct_supplier_codings` per-supplier alternative codings (migration 247).
  Handles suppliers like "Daniel Nelson" who need different codes depending
  on context (dividends vs PAYE). Each coding row has its own trigger
  patterns, confidence counter, and auto_code flag.
- `acct_bank_accounts` bank account reference populated from Xero (migration
  247). Used by the pre-coding service to find the primary GBP account.

### The supplier brain

`services/accounts/suppliers.js` is the persistent memory for known payees.
When reconciliation confirms a line, the brain records or updates the
supplier: match pattern, account code, VAT treatment, amount range, and
increments the `confidence_counter`. The three tiers:

| Tier | Trigger | Outcome |
|------|---------|---------|
| Auto-code | Pattern matched, same code, amount in range | Confirmed automatically |
| Flag | Pattern matched but deviation (amount, currency, cadence) | Queued with a suggestion for human review |
| Unknown | No match | Goes to Daniel; the answer creates the supplier record |

The `confidence_counter` increments on every confirmed coding and is the
gate for pre-coding eligibility (threshold = 5). It never decrements; a
wrong coding resets it to 0 via the UI.

Multi-coding support (migration 247): a supplier can have multiple coding
rows in `acct_supplier_codings`, each with optional trigger patterns that
disambiguate from the full statement line text. The supplier row's own
`account_code`/`vat_treatment` remain the default.

### Pre-coding — frozen, and this is the one to read first

`services/accounts/precode.js` used to write spend-money transactions into
Xero ahead of the bank feed. It is frozen. `createSpendTransaction()` throws
`XERO_WRITE_FROZEN`, the Wednesday 20:00 cron is deleted, and
`POST /accounts/precode/run` answers 410.

What still works, and is where the value was all along:
- `getEligibleSuppliers()` — suppliers with `confidence_counter >= 5`, an
  account code and a VAT treatment (env `AUTO_CODE_CONFIDENCE_THRESHOLD`)
- `previewPrecodePass()` — what Corbel would suggest for each of them
- `getPrecodeStats()` — the dashboard summary. Its `written` count is now a
  count of the damage, not of work done
- `getRecentPrecodes(since)` — the record of the four runs

The six defects are annotated in the file, above the body that committed
them, and the near miss is worth knowing even if you never touch accounts:
the tax type fell back to `INPUT2`, which is 20% VAT on Expenses, and the
only thing that kept that default unreached was a `vat_treatment IS NOT NULL`
clause in the eligibility query. One supplier row saved without a VAT
treatment and the open quarter would have carried about GBP 15,680 of input
VAT that no supplier ever charged.

The Pre-coding panel is deleted rather than renamed, and the reason is worth
knowing before you reach for a rename anywhere else. `getPrecodeStats()`
counts `status = 'written'` in `acct_precode_log`, so with the job stopped the
panel rendered Written 236 and Total amount 78,407.20 as bold stat tiles: the
worst event in the module's history as a productivity metric. Its data was
already in two better places, Supplier brain and the Chrome extension. The
brief records what a Suggestions panel would look like if one is ever wanted,
and the better idea from the same review: flag the recurring suppliers worth
ten minutes of Xero Bank Rules, which retires the work rather than assisting
it weekly.

`reconcile.writeBackToXero()` is frozen too, and is the more instructive of
the pair. It was gated behind `WRITE_BACK_ENABLED` and had always been off,
which is most of the reason nobody read this file while the ungated job next
door ran weekly. A flag that is never set reads as caution and functions as
camouflage.

### Chrome extension

`extension/` (v1.0.5) is a read-only advisory tool that shows Corbel's
coding suggestion when viewing a Xero bank transaction. It reads from the
Corbel API and displays a badge; it never writes to Xero.

**Strictly read-only**: the extension must not modify Xero data in any
way. This is a compliance requirement under the Xero Developer Platform
Terms. The content script (`content.js`) performs a DOM scan to extract the
transaction reference, queries the Corbel backend, and renders an overlay.

Downloaded via `GET /api/accounts/extension/download` (returns the
extension directory as a zip). Tokens stored in `acct_extension_tokens`
(migration 246).

### Scheduler entries

| Day | Time (UK) | Job | Entry point |
|-----|-----------|-----|-------------|
| Friday | 07:30 | Weekly digest email | `digest.buildAndSend()` |
| Sunday | 21:00 | Reconciliation: pull + classify + auto-confirm + Drive scan + email scan + deadline inference | `reconcile.pullAndClassify` + `reconcile.autoConfirmHighConfidence(0.95)` |
| Weekdays | 08:15 | Tax deadline alerts (14-day lookahead) | `deadlines.sendAlerts(14)` |

The Wednesday 20:00 pre-coding job was here and is deleted. Nothing in the
accounts module now writes to Xero on a timer, or at all.

All three jobs are budget-gated via the `accounts` task in the budget
system. The digest was previously on Monday 07:30; it moved to Friday so
the Sunday reconciliation results are fresh when it lands.

### Sub-tabs

Overview, Reconcile, Rules, Suppliers, Invoices, Deadlines, VAT,
FX tracker, Financial reports (`fin_reports` key, slug `financial-reports`),
Audit trail, Digests, Drive, Xero. The default landing is Reconcile. The
route is `/accounts/:screen?` using the standard `useScreen` hook.

The `fin_reports` tab key exists because `reports` is already used by the
tools section under Settings. Using the same key would render both panels
when visiting either screen. The slug stays `financial-reports` for clean URLs.

Batch operations on the reconcile queue: select pending items with
checkboxes, then approve or skip them in bulk. The batch-approve endpoint
(`POST /queue/batch-approve`) loops over IDs calling `confirmItem`
individually, returning confirmed count and any per-item errors.

The FX tracker calculates realised GBP gain/loss using:
`realisedGbp = (1/settleRate - 1/raiseRate) * |amount|`
It scans the reconcile queue for non-GBP confirmed items and records events
in `acct_fx_events`. The panel shows per-currency summaries and a filterable
event table.

The audit trail panel queries `acct_confirmations` joined with queue items.
It supports line-ref search, source filtering (rule/ai/manual), date range,
and pagination. A "changed" chip flags items where the confirmed code differs
from the AI/rule proposal.

### Settings whitelist

`ACCOUNTS_DIGEST_EMAIL` and `ACCOUNTS_DRIVE_FOLDER_ID` are in SETTINGS_KEYS
(`routes/settings.js`) and grouped in `settings/catalogue.js` so they appear
in the Settings UI. The Xero group also includes `XERO_REDIRECT_URI`.

### Production environment

The production box runs both Corbel apps under pm2:

| pm2 app | Port | Repo path |
|---------|------|-----------|
| `october-platform` (id 0) | 3001 | `/opt/october-source/dev/platform/backend` |
| `october-mi-shopify` (id 1) | 3002 | `/opt/october-source/dev/platform/...` |

The public URL is `platform.octobercomms.com` (NOT `omi.octobercomms.com`).
Nginx proxies to port 3001.

Environment variables are loaded from `.env` via dotenv at startup, not
stored in pm2's environment config. The database connection uses individual
vars (`DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`), not a
single `DATABASE_URL`. There is a legacy `DATABASE_URL="file:./prisma/prod.db"`
in `.env` from Prisma days; the app ignores it (see `src/db.js`).

The digest email sends to `ALERT_EMAIL` (set to `hello@octobercomms.com`
on production) or `ACCOUNTS_DIGEST_EMAIL` if set.

To deploy: `cd /opt/october-source && git pull origin main`, run any new
migration with `psql -h localhost -U octoberplatform -d octoberplatform < dev/platform/backend/migrations/NNN_name.sql`,
then `pm2 restart october-platform`.

### Scope freeze (as of 8 November 2026)

The Accounts module is in a deliberate scope freeze. Leave it alone until
the Friday reconciliation cycle has run end-to-end and Daniel has reviewed
the results. The measure of success is whether the Friday reconcile is
quicker than it was before the automation. Do not add features, refactor,
or fix cosmetic issues until the freeze lifts.

The rules table should exist only as a manual override layer. Do NOT reseed
rules.

### Gotchas

- The `line_ref` column on `acct_reconcile_queue` is `UNIQUE NOT NULL`. The
  reconcile loop uses `ON CONFLICT (line_ref) DO NOTHING` to skip duplicates.
- Xero tokens rotate on refresh. The connector handles this transparently via
  `getValidToken()`. Never store raw tokens anywhere but `xero_connections`.
- VAT exception detection runs on every `confirmItem` call, not on queue
  insertion. It checks reverse charge mismatches, currency/rate
  inconsistencies, and known overseas suppliers with wrong VAT treatment.
- The `WRITE_BACK_ENABLED` env var must be `'true'` (string) for the
  write-back-to-Xero route to do anything. It defaults to off.
- **There is no hardcoded seed-rule list, and writing one back is a
  regression.** `seedRules()` reads `acct_suppliers` (the supplier brain) and
  inserts a rule per auto-coded supplier, having first validated every
  `account_code` against the live chart of accounts; with Xero disconnected it
  inserts nothing and returns an `error`. The 30-entry array it replaced was
  deleted in `2b16047` because its codes (`6012`, `6020`, `2201`, `2202`,
  `2210`, `7020`) do not exist in the connected org's chart, so seeding wrote
  rules that could never post. POST `/api/accounts/rules/seed` and the "Seed
  rules" button still exist, but the rules table should stay as a manual
  override. Do not reseed.
- `tests/accounts-rules.test.js` was deleted on 9 Nov 2026, a day after that
  commit. It only ever asserted the shape of the deleted array, so from
  `2b16047` onwards it failed all eight of its assertions on every run and
  printed "0 seed rules validated". It was never a step in
  `platform-checks.yml`, which is why nothing caught it. Nothing in `rules.js`
  is now testable without a database: the matchers are SQL and `escapeLike` is
  not exported. If you want this guarded, it belongs in a `.db` test, not a
  revived static fixture.
- The Drive scanner needs `ACCOUNTS_DRIVE_FOLDER_ID` or
  `ACCOUNTS_DRIVE_FOLDER_URL` set, and the Google service account must have
  Viewer access on the folder.
- The frontend uses `useXeroRefData()` to populate account code and tax rate
  dropdowns from live Xero data. Falls back to manual text input if Xero is
  not connected.
- The `toast` pattern in this codebase is `toast(message, type)` where type
  is `'success'` (default), `'error'`, or `'warning'`. It is NOT an object
  with `.error()` or `.success()` methods.
- `classify.js` calls the Anthropic SDK directly (for web_search tool). It is
  classified as `GATED_BY_CALLER` in `budget-gating.test.js`, with the gate in
  `scheduler.js` (the `accounts` task budget). If you add another direct-SDK
  caller to the accounts module, add it to budget-gating.test.js or CI breaks.
- CSV export endpoints (`/queue/export.csv`, `/audit-trail/export.csv`) return
  up to 10,000 rows. They share the same auth middleware as the rest of the
  accounts routes (admin-only).
- Deadline alerts send to `ACCOUNTS_DIGEST_EMAIL` or `ALERT_EMAIL`. If neither
  is set, the alert silently skips rather than throwing.
- Migration 240 adds `PENSION` to the `acct_tax_deadlines.tax_type` CHECK
  constraint. The seed function generates 12 monthly pension deadlines (22nd
  of the following month, same as PAYE) alongside VAT, CT600, and PAYE.
- The seed route accepts an optional `{ year }` body param to seed deadlines
  for a specific calendar year. The frontend year selector defaults to the
  current year.
- NEST Pensions has an employer API but it is designed for payroll software
  (contribution submissions, worker enrolment). Direct integration would mean
  building a mini payroll connector. For now, Corbel tracks NEST deadlines only.
  Revisit if automated contribution submission becomes worthwhile.
- Pre-coding only runs for suppliers with `confidence_counter >= 5`. The
  threshold is set via `AUTO_CODE_CONFIDENCE_THRESHOLD` env var (default 5).
  Do not lower it without explicit sign-off.
- The Chrome extension is strictly read-only. It must never write to Xero.
  Xero Developer Platform Terms require this. If someone asks for write
  capability, the answer is no.

---

## 16. The type scale, and what the design system does not actually ship

Added 27 November, building the text size editor (Settings → Appearance).
Four facts here cost measurement to establish, and each is invisible from the
code.

**Brockmann ships four weights: 400, 500, 600, 700.** Nothing else. Render the
same string at 300 through 900 in headless Chromium and hash the pixels: 300 is
identical to 400, and 800 and 900 are both identical to 700. `--fw-display` was
800 and has always rendered at 700, as do the 34 literal `font-weight: 800`
declarations in `index.css` and the 49 inline ones. The brand style guide's type
table still says "Display 800 / Metric 700 to 800"; it is describing a weight the
webfont cannot produce.

Do not measure this with advance widths. Brockmann's weights are
metric-compatible — same widths, different shapes — so width says there are two
weights when there are four. Screenshot the element and compare the bytes.

**There is no `--border` token.** It is `--card-border`. An undefined custom
property does not fall back to anything: it invalidates the whole declaration,
which the browser then drops in silence. `border: 1.5px solid var(--border)`
produces no border, no console warning and no build error. Four preset buttons
shipped looking like plain text because of it, and only a screenshot showed it.

**48 places reference size tokens that do not exist** — `--fs-body-sm` (39),
`--fs-h3` (8), `--fs-h1` (1). Measured in the browser they render at 16px, the
inherited browser default. They follow nothing, including the text size editor.
Declaring the three as aliases in `:root` would fix all 48 and resize screens
that are already signed off, so it is Daniel's call, not a tidy-up.

**`.type-editor` in `index.css` is load-bearing and nothing says so.** It
re-declares the five size tokens at the house defaults so the editor card stays
readable when the scale it controls is set to 10px. Delete it and all 28 unit
tests still pass; the only thing that catches it is `drives/drive-type-scale.mjs`
measuring the card while the page around it is wrecked. If you touch it, run that
drive — and rebuild `frontend/dist` first, because the drives serve the built
bundle and a stale `dist` will show you the previous state for an hour.

**Weights are tokenised for the nine role classes only.** 344 places in JSX write
a size token next to a literal `fontWeight`, 116 of them `--fs-caption` + 700,
which is `.caption` by any other name. They follow the size fields perfectly and
ignore the weight fields completely. Sweeping them is option 2 from the 27 Nov
scoping question and was not chosen; if it is ever picked up, the mapping that
costs no pixels is caption+700 → `--fw-caption`, body+600 → `--fw-h3`,
section+700/800 → `--fw-h1`, display+700/800 → `--fw-metric`, caption+400 →
`--fw-body-xs`, which covers 193 of the 344. The rest (body+700, caption+600,
title+700) have no matching role and would need new tokens.

**Where the values live.** The catalogue of tokens, bounds and the four named
steps is `backend/src/services/typeScale.js` — one list, asserted against the
`:root` block in `index.css` by `tests/type-scale.test.js`. Add a token to the
CSS and forget the catalogue and the editor renders one field fewer, looking
complete. The house default is one plain-JSON row in `platform_settings`
(`UI_TYPE_SCALE`, deliberately not encrypted — a rotated `ENCRYPTION_KEY` would
silently drop it) and the per-user override is `users.ui_prefs`.

## 17. Coverage capture (3 December 2026)

PR → Coverage now stores what the publisher published about a piece: standfirst,
lead image, whether it is free to read, and a record of where each field came
from. There is also a browser extension, `dev/coverage-capture`, docs in
`docs/coverage-capture/`.

**The rule that governs all of it: the article body is never captured or
stored.** Free pieces and walled pieces alike, one rule, no branch on
`isAccessibleForFree`, so nothing reintroduces the question later by relaxing a
flag. A log records that a piece ran and what the publisher's own standfirst
says it said; reading the piece is what the link is for. It is enforced in four
places, and the one that matters most is the first, because it keeps the text
inside the tab:

1. `dev/coverage-capture/reader.js` deletes the body keys in the page.
2. `backend/src/utils/articleJsonLd.js` never returns one.
3. `CAPTURE_KEEP` in `backend/src/routes/pr.js` is an allow-list on the way in.
4. `migrations/269_coverage_capture.sql` has no column to put one in.

If you are ever asked to "just store the text", that is the whole design gone.
Say no and say why.

### The failure is bot blocking, not paywalls

The old 422 blamed the paywall. It was wrong, and it sent the diagnosis the
wrong way for a year. `og:` tags and JSON-LD are served to everyone, walled or
not, because being read by machines that are not logged in is their entire
purpose. What actually fails is a Cloudflare rule or a WAF returning 403 to a
datacentre IP, and a JS-rendered shell with no article in it, both on free
pieces as often as walled ones. That is why the extension exists: the browser
you are already using is not blocked and has already run the JavaScript.

### Where the parsing lives

One set of rules, two entry points. `extractFromUrl()` fetches; the extension's
`extractFromCapture()` is handed already-parsed blocks and a meta map. Both go
through `pickArticleFromBlocks()` and `fieldsFromMetaMap()`, so a fix to the
byline shapes cannot land on one and miss the other. The extension deliberately
carries no parsing rules at all.

Order of sources, cheapest and most authoritative first: JSON-LD, then wp-json
(`/wp-json/wp/v2/posts?slug=…`, which a large share of the design press
answers), then `og:`/`<meta>`, then a model for whatever is still blank. Before
this the model ran on *every* extraction.

### Things that cost time here

- **The migration runner could not build a database from scratch.** Fixed on
  3 December 2026, the day after this was written: `001_initial_schema.sql`
  created `schema_migrations` unconditionally and `run.js` had already created
  it, so a fresh `node migrations/run.js` died on migration 001. One
  `IF NOT EXISTS` was the whole repair, and the hand-applying recipe that was
  here is no longer needed. Everything else I suspected was a second bug
  (`update_updated_at_column()` needing to be applied separately) was a
  consequence of 001 having rolled back, not a bug of its own.
- **A jsonb parameter used inside `CASE WHEN $n IS NULL` needs `$n::jsonb`.**
  Without the cast Postgres answers `could not determine data type of parameter`
  at runtime, and no test catches it because the tests cover the pure parts.
  Only running it against a real database found it.
- **`getCoverageByToken` feeds three surfaces**: the client's coverage page, the
  PDF render in `routes/prPortal.js`, and the CSV. A field added for the page
  has to be added to all three or the PDF a client downloads disagrees with the
  page they just looked at.
- **The hero image is internal only.** It is hot-linked from the publisher, so a
  client report carrying it would quietly lose its pictures months after it was
  sent, and the puppeteer render would block on their CDN. It goes client-facing
  when it is cached to our own storage, not before. The standfirst does go to
  the client, which is why `PATCH /editorial-log/:id` can now write it: a
  publisher's summary can be wrong or unflattering and Daniel must be able to
  fix the sentence a client reads.
- **`access` has two words for one value**, deliberately. Internally it is
  `paywalled`; to a client it reads "Subscribers only", via
  `CLIENT_VISIBLE_ACCESS` next to `CLIENT_VISIBLE_STATUS` in `services/pr.js`.
  In design PR the walled titles are the ones worth having, and "Paywalled" on a
  client's own report reads as an asterisk on a win.
- **Backfill exists**: `node scripts/backfill-coverage-capture.js` (dry run by
  default, `--apply` to write). Without it the feature only improves rows
  created from the day it shipped and the client page reads half rich, half
  bare, which looks broken rather than new.

---

## 18. Opportunity Radar (10 December 2026)

The brief is `docs/corbel/briefs/opportunity-radar.md` and it outranks this
section. Read it first. What follows is only what cost time here.

**What it is.** Corbel polls 13 architecture and design bodies daily, spots new
open calls and award windows, extracts title, body, deadline, eligibility and
fee, matches each one against client profiles with a written reason, and emails
the account lead. Then it chases at 30, 14 and 3 days, sweeps missed deadlines
and sends a Monday digest. Code: `backend/src/services/opencalls/`, routes
`backend/src/routes/opportunities.js`, migration 270, crons in `scheduler.js`
at 07:10 and 08:20. No UI yet.

**It runs in Corbel, not in n8n.** The brief asked for an n8n cron. It is in the
platform's own scheduler instead, because a poller outside this repo is the only
part of the system with no tests, no deploy and no error digest.
`POST /api/opportunities/poll` exists so n8n can drive the same job later
without the logic moving.

### The five things that will bite you

1. **Sources are config, never code.** A new source is a row in `opp_sources`:
   URL, `parser_type` (`rss` or `page`), `parser_config`. Adding a parser branch
   for one site means the next one needs another. Check for a feed before
   writing a selector: four of the 13 publish RSS and feeds do not break.

2. **The region hash is the whole cost control.** `parse/page.js` strips chrome,
   reads `<main>` or `parser_config.selector`, collapses whitespace and hashes
   that. If the hash is unchanged the source short-circuits before it enumerates
   items, so an unchanged day costs nothing. Hash the page instead and a cookie
   banner makes every day look like a new open call. `regionOf` returns `null`
   when an explicit selector matches nothing, rather than falling back to the
   body: that fallback is how a source quietly reports change forever.

3. **A listing title is provisional.** RIBA's card anchors concatenate
   everything inside them, so the stored title can read "Awards | Award Winners
   UK Awards Awarding the best in creative and solut…". The extractor replaces
   it. Nothing downstream should trust `title` until `extracted_at` is set.

4. **Three sources need JavaScript and we do not have a renderer here.** London
   Design Festival, the Design Museum and the World Architecture Festival serve
   a shell; `parser_config.render` routes them through `utils/fetchHtml`, which
   falls back to plain axios when no FlareSolverr is configured and says so in
   `last_status` ("render requested but served by plain fetch"). They currently
   under-report. That is a known gap, not a bug to chase.

5. **RIBA Journal is off, deliberately.** It returns 403 to any bot user agent.
   `opp_sources.inactive_reason` records why. The lever to change that is
   `parser_config.user_agent`, which is Daniel's call, not an agent's. Nothing
   in this module spoofs a fingerprint to get past a refusal; `camofox.js`
   exists in the repo and is deliberately unused here.

### Rules enforced by the database, so code cannot undo them

- `opp_alerts UNIQUE (match_id, reminder_stage, recipient)` is what makes a
  restart mid-run re-read instead of re-send. The claim insert happens in the
  same step as the send.
- `opportunities UNIQUE (source_id, external_ref)` stops one listing becoming a
  new opportunity on every poll.
- `opp_matches UNIQUE (opportunity_id, client_id)`, and the upsert carries
  `WHERE opp_matches.status = 'new'`: a decision a person recorded outranks a
  fresh model opinion. `matchPending` also skips those pairs, so a declined
  match costs nothing per night.
- `alerts.dueStage()` picks the **smallest** stage at or above the days left, so
  a match marked entering five days out gets one email, not three. The obvious
  version of that loop sends all three.
- Fees are quoted in the currency the body states and never converted. A fee
  with no currency reads as a bare number, a null fee as "not stated", zero as
  "free". Those three are different facts.
- `first_seen::date <= deadline` separates a real miss from
  `closed_before_seen`. Counting the second as a miss makes the missed log
  useless in its first week, which is the week anyone looks at it.
- **The sweep does not touch `entering`.** A match or opportunity marked
  entering whose deadline passes becomes `awaiting_outcome`, not `missed`.
  Somebody committed to it, so it is a question ("did we enter, and what
  happened?") rather than a verdict. The first version of this swept `entering`
  into `missed` and would have reported every award the agency actually entered
  as a failure the day after the deadline. `ux-critic` caught it before the UI
  was built; the test that pins it is in `tests/opportunity-radar.db.test.js`.
- **The sweep carries the match threshold, and the score condition is the whole
  point of the query.** Matching stores every scored pair, below-threshold ones
  included (`match.js:16-20` says why: the model call has already happened, and
  keeping the row means lowering the threshold later surfaces near misses that
  were already judged). The first version of `runMissedSweep` had no score
  condition, so the day a deadline passed, every client scored against that call
  became a `missed` row. A call with four clients scored and one above the line
  logged four misses. That number is what the module is judged on, and it flowed
  into the Monday digest's missed list, that email's subject line, the red column
  on Clients & owners and the quarterly totals. Below the line now sweeps to
  `not_pursued`: a judgement Corbel made that nobody was ever asked about, counted
  in its own column. `tests/opportunity-radar.test.js` pins the score condition
  in the SQL text and `tests/opportunity-radar.db.test.js` proves the three-way
  split against real rows. Do not "simplify" those predicates. **Daniel decided
  this on 11 December 2026**, after it was put to him as the one change that
  moves the figure Caro is shown: below the line is not a miss. It is not an
  agent's call to revisit.
- **A source cannot be switched off silently.** `PATCH /sources/:id` returns 400
  on `active: false` with no `inactive_reason`, and the Sources screen asks for
  one before it enables the button. A dark source is a hole in the coverage the
  digest claims to have; the failure this module answers was a channel nobody
  was watching.
- **A flagged item has to be chaseable.** `runChase` needs a deadline and the
  extractor returns null rather than guessing, so `PATCH /:id/deadline` exists
  for the date a person reads off the page; it clears `needs_manual_check`.
  Without it the least certain items are the ones the module guarantees to miss.
- **`PATCH /:id/status` takes `new`, `reviewed` or `declined` only.** A
  commitment is per client, on `PATCH /matches/:id`, because that is what the
  chase hangs off and what names who is doing the work.

### Running and testing it

```bash
node -e "require('./src/services/opencalls').runDaily({log:console.log}).then(r=>console.log(r))"
```

Stub `claude.callClaude` and `emailService.sendOpportunityEmail` before running
anything that would spend money or send mail. Tests:
`tests/opportunity-radar.test.js` (153 checks, no database, parses the real
saved bodies in `tests/fixtures/opencalls/`) and
`tests/opportunity-radar.db.test.js` (44 checks, needs migrations 270 and 271,
cleans up after itself). Both are in `platform-checks.yml`, in the `backend` and `migrations`
jobs respectively.

### The screens

`frontend/src/pages/OpenCallsPage.jsx` holds all four in one file: Radar (the
daily triage), This week (the Monday read), Clients & owners, Sources. The
section is `opencalls` in `nav/sections.js`, admin-only, and reads **"Open
calls"** in the rail because the rail's text lane is 150px and "Opportunity
Radar" measures 154px at the active weight. The emails still say Opportunity
Radar; whether to rename them is open with Daniel.

Four things about the UI that are decisions, not accidents:

- **Selection is `?call=<id>`, not a path segment.** `tests/sectionPanel.test.mjs`
  requires the literal route `open-calls/:screen?`, and a selection is not a
  screen. The alert email's deep link is `/open-calls/radar?call=<id>` to match,
  and `tests/opportunity-radar.test.js` pins that string, so changing one
  without the other fails the backend job.
- **The stored reason gets its own line, and there is no score pill.** A
  coloured score invites deciding by colour, which is exactly what the written
  reason exists to prevent. The score is printed as a plain number in
  `.num-tabular`.
- **A band only renders the matches the active filter is about**, and counts the
  rest on one line. The first version rendered all of them, so a chip reading
  "Needs a decision (1)" sat above two live decision buttons, the second for a
  client already scored below the line. `relevant` in `Radar` mirrors the list
  filter on purpose: when those two disagree, the chip counts one thing and the
  rows offer another.
- **Declining is one click from the row; entering is only in the detail pane**,
  and the Entering button is disabled when the client's profile has no
  `owner_email`. The reason is in the pane as prose ("No owner set, so no alerts
  are sent for X") with a link to the screen that fixes it, not only in a
  `title`. Entering starts the 30/14/3 chase and the chase emails the account
  lead, so with no owner the commitment gets made and then chased at nobody.
  Entering also costs a person a day while declining costs nothing, which is why
  the cheap decision is the one on the row: expensive declines are how every item
  stays at `new` for ever.
- **Selection is addressable both ways.** `?client=<id>` filters Radar and turns
  This week into a per-client page with the agency's own blind spots (crawler
  trouble, coverage gaps) hidden, so it can be sent to a client meeting as a
  link. The client picker still lists every client by name, which is why the
  drive's leak check hides the `select` before reading the page.
- **The queue is drivable from the keyboard**: `j`/`k` move, `Enter` opens, `e`
  marks entering, `d` declines, `u` undoes, `Esc` closes, `?` lists the keys.
  The handler is a `window` keydown effect, copied from
  `VideoBatchReviewPage.jsx:166-178`. Triage is a few minutes on a Monday, not a
  browsing session.
- **Decisions are applied locally first and then confirmed**, with a six-second
  undo in the toast. A round trip per click made a queue of twelve feel like
  work.

`Detail` re-reads on a `stamp` derived from `rows`, so a decision taken in the
pane updates the pane. The first version fetched only on `id` change: declining
refreshed the list and left the pane offering Entering and Not for them for a
decision already taken.

Chip counts come from one generous list fetch (`?limit=800`) and are computed
client-side. There is deliberately no `/counts` endpoint; the list already says
`has_more` when it was cut, and the screen says so too.

### The drive is the only thing that opens these screens

`drives/drive-opencalls.mjs`, 84 assertions, in the `drives` job via the glob,
so it runs from the moment it lands. It needs the `/api/opportunities/*`
fixtures in `drives/stub-server.js` (`OPP_SEED`, `oppRoute`), which carry four
deliberate shapes: one read and matched item with a client above the threshold
and one below, one extracted item with **no readable deadline** so
`needs_manual_check` is set, one never-extracted item whose title came off a
listing card, and one where the client that is below the line on the first sits
above it with no owner on the profile, which is the only way the disabled
Entering button is reachable at all. A one-happy-row fixture passes assertions a
real screen fails.

**The radar fixture's clients are the stub's own clients**, `c1` Oculi Mundi,
`c2` Hillcroft Gardens and `c3` Falcon Interiors, because the Radar and This week
client pickers read `/api/clients` while the profiles come from the radar
fixture. The first version named three clients of its own, so `?client=c1`
resolved to a name that appeared nowhere in the opportunities, the per-client
view filtered everything out, and three "nothing leaked" assertions passed on an
empty page. If you add a client to the radar fixture, add it to `const C` too.

The fixture is mutable and the drive declines a match and switches a source off,
so `/__opp/reset` exists, restores `OPP`, `OPP_SOURCES` and the threshold, and
the drive calls it first, same convention as `/__time/reset`. Without that it
passes once and fails on the second run in one stub, which CI would never show
because CI starts a fresh one. **Run it twice in one stub before you believe
it.**

The stub's threshold is `0.55`, deliberately not the 0.60 default: the control's
first version hard-coded its own 0.6 fallback into an uncontrolled
`defaultValue`, so it printed the right number by accident and never showed the
stored one. A fixture sitting at the default makes that invisible.

**The frontend has no `node_modules` in a fresh cloud session and `eslint.config.js`
does not exist** (the repo uses `.eslintrc.cjs`). So `npm run lint:hooks` fails
with "ESLint couldn't find an eslint.config file" against whatever global eslint
is on PATH until you run `npm ci` in `dev/platform/frontend`, which installs the
pinned eslint 8. That is not a broken repo; CI installs first.

**The ten source domains are on the environment allowlist.** A fresh cloud
session will get 403 from the proxy on all of them until they are added again.

**`overrides: { "css-what": "^8.1.0" }`** in `backend/package.json` is this
module's doing, indirectly. Three advisories landed on `css-what < 8.1.0`,
reached through cheerio, and `audit-check.js` fails on any production finding.
npm's own suggestion was cheerio 0.22.0, three majors back. The override holds
the whole cheerio tree (19 services use it) on the patched parser instead, and
it was exercised, not assumed: every selector shape in the repo, including
`:contains()`, `[class*="x" i]` and `:nth-child`, against the saved fixtures.

**It has company now (22 December).** `overrides: { "cheerio": { parse5,
parse5-htmlparser2-tree-adapter, parse5-parser-stream } }` takes all three to
8 for GHSA-wp8c-jm64-5g84, because cheerio 1.2.0 is still the latest release
and still pins `^7`. The thing to know before touching it: the tree adapter at
8 wants `domhandler ^6` while cheerio selects and serialises on `^5`, so npm
nests two majors of domhandler in one tree on purpose, and a mistake there
returns an empty selection rather than throwing.
`tests/cheerio-parse5-contract.test.js` is the guard, it runs in the `backend`
job, and `docs/corbel/dependency-audit.md` has the reasoning. If a future cheerio
release takes parse5 8 itself, delete the override and keep the test.

## 19. A web_search call bills like many calls (14 December 2026)

**The shape.** `web_search` / `web_fetch` are Anthropic-side tools, so a call
that uses them is one `messages.create` from Corbel's side and an agentic loop at
Anthropic's: the model searches, reads, thinks, searches again, and every one
of those internal turns re-reads the whole transcript so far. There is no loop
in Corbel's code to find. The bill shows it instead: one tender market call
averaged ~250k input tokens and one journalist-scout call ~164k, against prompts
of roughly 1k. Three of the four most expensive Claude features in the cost log
are this one shape.

**The fix is opt-in, and it is one line.** Anthropic puts its own cache
breakpoint on each server-tool result before the next iteration, so the later
turns read the grown prefix at a tenth of the price — but only when the request
already carries a `cache_control` marker of its own. A request with no marker
gets no automatic breakpoints and pays full input price for every re-read. So
the marker is not about caching the prompt (these prompts barely clear the
minimum); it is the switch that turns the loop's internal re-reads into cache
reads. Source:
`platform.claude.com/docs/en/agents-and-tools/tool-use/tool-use-with-prompt-caching`,
"Server tool results are cached automatically".

**Where it is now.** On the prompt block of `tender/sources/webSearch.js`,
`journalistScout.js`, `pressMediaResearch.js` and `prospecting/research.js`,
plus the `cacheableSystem` marker that `claude.js` and `mediaAssistant.js`
already had. `tests/search-loop-caching.test.js` holds the contract: every
server-tool call site either carries a marker or is named in `KNOWN_UNCACHED`
with the reason it cannot help, so a new search loop cannot be added uncached by
accident. Still uncached on purpose, and only these two: `outletResolve.js`
(Haiku 4.5 needs a 4096-token prefix and the whole prompt is a few hundred) and
`tender/addByUrl.js` (one fetch, no second iteration).

**Minimum cacheable prefix is per model and it is not monotonic.** Sonnet 4.6
needs 1024 tokens, Haiku 4.5 needs 4096, the newest models 512. Below the
minimum the marker is silently ignored: no entry, no write premium, no error.
Of the four tender market briefs only the UK one (~1.3k tokens) clears 1024 on
its own; the others sit just under it. That is why this change was shipped to be
measured rather than declared.

**Read the result, do not assume it.** Settings → Usage → prompt caching reports
read and write tokens per feature and labels a feature that writes and never
reads as **Wasting**, because a write costs 1.25x and a read 0.1x. The run logs
now carry the same figures per call (`cacheNote` in `costLog.js`), so a Monday
tender sweep says in its own log what the cache did. Before the change the panel
read 0.1% of input served from cache across 1,495 Claude calls.

**And the diagnosis trap.** The by-feature table under Settings → Usage → Cost
log answers "what is costing money" directly, per feature, from
`api_cost_events`. It sits below the fold, and guessing from the monthly totals
instead produced a confident wrong answer in this session: Opportunity Radar was
named as the December rise, and it is $0.55 of a $31.73 bill. Read the table
first.

## 20. A provider card in the red is usually a retired endpoint (14 December 2026)

**What happened.** The HeyGen card on Settings → Usage went red carrying
HeyGen's own notice: "GET /v2/user/remaining_quota has been retired. Use GET
/v3/users/me instead." The card was doing its job — a poller that throws marks
the snapshot `error` and the card shows the message — so the error text on the
card is the provider's, not Corbel's. Read it before debugging Corbel.

**The replacement is not a drop-in.** `/v2/user/remaining_quota` answered with
one credit integer. `/v3/users/me` answers with whichever of three balances the
account has, decided by `billing_type`, and the schema marks `wallet`,
`subscription`, `usage_based` and each credit pool `object | null`:

| billing_type | Where the figure is | Unit |
|---|---|---|
| `wallet` | `wallet.remaining_balance`, with `wallet.currency` | money, not credits |
| `usage_based` | `usage_based.remaining_credits` | credits (a decimal) |
| `subscription` | `subscription.credits.premium_credits.remaining` + `add_on_credits.remaining` | credits |

`balanceFromUser` in `services/heygen.js` picks whichever is present and says
which unit it is in; `tests/heygen-balance.test.js` pins it against the
documented example body. The unit matters to the card, not just to the code: a
wallet balance goes back as `balance_remaining` + `currency`, which the card
formats with a currency symbol, and the credit shapes go back as `units_used`,
which it counts. The old code labelled all of it "credits remaining".

**The pattern to copy.** Two call sites read the same provider endpoint —
`services/usageTracking.js` for the card and `services/heygen.js` for the app —
and they drifted apart because each did its own extraction. The extraction now
lives in the service and the poller imports it. When a provider endpoint moves,
grep for the path, not for the provider name.

## 21. A model hand-escaping JSON will get it wrong (14 December 2026)

**What happened.** Blog Autopilot on octobercomms.com stopped writing after 3
December. The run on 10 December failed with this, verbatim from the screen:

> The model did not return a usable article. The reply arrived complete but is
> not valid JSON (10,033 characters): a double quote inside the content that
> was not escaped, so a text value ended early, at character 2,612. Around it:
> “…ed in 2021?</li><li>Are competitors' names appearing in the "people also
> search for" box instead of yours?</li></ul><p>I…”

A 1,400-word article is several thousand characters of HTML inside one JSON
string, and the model was being asked to escape every quote in it by hand. It
wrote a phrase in quotation marks into the body, the value ended there, and the
post was paid for and thrown away. Autopilot writes weekly, so one reply cost
seven days.

**The fix is upstream of the parser, not in it.** `repair_json` already repairs
raw newlines and trailing commas and deliberately refuses to guess at an
unescaped quote, which is correct: that fault is indistinguishable from the
value ending there, and a wrong guess publishes an article that stops
mid-sentence under a real byline. So the request now carries a JSON Schema
(`output_config: { format: { type: 'json_schema', schema } }`) and the API
guarantees a reply that parses. Any step that returns JSON should send one.

**The plumbing, because octobercomms.com runs on a key October manages.** The
plugin posts its request to `POST /api/wp-connect/generate` and Corbel performs
the call. `wpGenerateGuards.jsonSchemaFormat` rebuilds the field from
`{ type, schema }` rather than forwarding it, so a paired site cannot reach any
other part of the request body through `output_config`, and a malformed one is
a 400 rather than a silent drop. A silent drop would look exactly like success
until an article failed to parse a week later.

**Both ends fall back rather than fail.** If the API refuses the request *for
the schema* — an older API version, a model without support — the call is sent
again without it and the reply parsed the old way. The fallback is deliberately
narrow on both sides: a 400 about `max_tokens`, the model or the connection is
raised, not retried into a second bill. The platform returns
`schema_enforced` so a log can say which of the two happened.

**Two lessons that were not about JSON.**

The screen said which character, which fault, and quoted the text around it.
That is why this took minutes. The generic version of that message
("Syntax error") was in place until 3 December and would have cost a day.

Moving the writer's request from an inline `array( ... )` into a variable
dropped it out of `tests/model-params.php`, which matches call sites by regex.
It went from four sites to three and every check still passed. Its floor was
`< 3`, so it passed too. A guard that goes quiet reads exactly like a guard
that is satisfied: the matcher now resolves a variable back to its assignment,
and the floor is the real count.

---

## 22. A feature can be fully built and still never run (14 December 2026)

Two faults on the same screen, found an hour apart, with the same shape:
working code on a route nothing completes.

**The hero image.** `OctoberMI_Blog_Images::attach_hero()` tries the media
library, then asks the platform to draw one, then falls back to the site's own
Gemini key. All three were written. On octobercomms.com the library matched
nothing, the platform call hit `POST /api/wp-connect/image`, which **did not
exist**, and the 404 was read as "the platform has not shipped this yet" and
returned 0. The last route needs a Gemini key the site does not hold. So every
autopilot post published with no picture, for months, while the Blog Autopilot
screen reported a successful run. The only trace was one `blog.hero` log line
nobody reads.

The endpoint exists now and draws with October's fal account
(`fal-ai/nano-banana-pro`, `WP_PLUGIN_IMAGE_MODEL` to swap it). Three things
about it are not negotiable:

- **It is billed per attempt, not per token.** One hero is ~$0.15, roughly 150x
  the article beneath it. So it is checked against the monthly cap *before* fal
  is called, and refused when the month has room for the words but not the
  picture. The plugin sends `retries => 0`: a retry after a slow attempt pays
  twice for one image.
- **The platform gives up first.** fal's timeout is 150s inside the plugin's
  180s HTTP timeout. The other way round, a site hangs up on an image it has
  already paid for.
- **The cap query covers `wp_plugin\_%`, not one feature.** The article and the
  hero that sits above it are one site's bill. A cap that only saw the text
  would let the pictures run past it unseen.

**The spend figure.** The same screen read **Spent this month $0.00 USD**
however many posts had been written. `OctoberMI_Usage::record()` counts tokens,
and a managed site never sees any: it posts the request and gets prose back. So
the counter the screen reads is fed by a code path that site never takes. Not
stale, not missing. Zero, stated with the confidence of a measurement, on a
screen whose whole purpose is telling the truth about an unattended run.

`/generate` and `/image` now return
`spend: { month_to_date_usd, cap_usd, period }`, stored in option
`octobermi_platform_spend` and read by `OctoberMI_Usage::platform_spend()`.
Two details worth keeping:

- **The total is `before.spend + this call's cost`, not a re-read.**
  `recordClaudeCost` is fire-and-forget, so querying the table after the call
  would sometimes count it and sometimes not. A figure that moves at random is
  worse than no figure.
- **`period` comes from the same query that summed the window**
  (`to_char(date_trunc('month', now()), 'YYYY-MM')`), and `platform_spend()`
  returns null when it is not `gmdate('Y-m')`. The fault being fixed is a
  confident wrong number; last month's total shown as this month's would be a
  second one. Before the first report arrives the screen says **Managed by
  October**, not `$0.00`.

**The lesson, which is the same one both times.** A fallback chain whose last
link needs a credential the site does not have is a feature that does nothing,
and it looks identical to a feature that decided not to act. Neither of these
had a test, because the test that would have caught them is not a unit test of
any function here — it is "does the thing the screen claims actually happen".
`tests/wp-connect-image.test.js` and `tests/platform-spend.php` are as close as
this repo gets: they stub the DB, fal and the options table, and pin the
behaviour rather than the shape.

**Housekeeping found on the way.** `src/routes/wpGenerateGuards.test.js` had
existed since 10 December and was in no CI step; PR #2197 added a second file
for the same module at `tests/wp-generate-guards.test.js`, which was. The two
are now one file, in `tests/`, where the glob guard and CI can both see it.
Before adding a test for a module, check whether one is sitting beside it:
this repo has both conventions, and `tests/` is the one CI reads.

## 23. The .db suites, and the production bug one of them was already holding (14 December 2026)

Seventeen suites are named `*.db.test.js`. Two were in CI. The other fifteen ran
only where a developer typed `npm run test:db`, against whichever database that
developer happened to have, usually the shared `omi` one with its seed data.

Three had rotted there. Nobody saw it, because the only place they ran was the
one place nobody was looking.

- **`reel-outcomes` was holding a live bug.** `reelOutcomes.record()` read
  `SELECT width, height FROM assets`. There has never been a table called
  `assets`; it is `client_assets`. So every judgement that carried an asset id
  threw, and `record()` catches and returns null by design, so nothing
  surfaced. The outcomes loop had been learning from the assetless fallback
  path alone, in production, for as long as that line has existed.
- **`composition-render-e2e` was reporting zero** from a renderer that was
  recording correctly. Migration 251 split the library's `source` values and
  `compositionRenderRunner.js` writes `composition`; the suite still looked for
  `scene_render`.
- **`social-captions` read a `clients` row and a `social_posts` row it never
  created.** Against the developer's seeded database those rows were there.
  Against an empty schema the asset insert hit a foreign key, the post came
  back undefined, and the first assertion threw.

The second and third are the same failure as the first, caught earlier: a suite
whose passing depended on state nothing in the repo puts there.

### What the runner does now

`tests/run-db-tests.sh` builds the schema once from the migrations into a
template database, then gives each suite its own clone of it. `CREATE DATABASE
x TEMPLATE omi_base` is **about 80ms against 213 tables**, which is cheaper than
one of these bugs by several orders of magnitude. Consequences worth keeping:

- A suite that needs a row has to create it. There is no seed data to lean on.
- Nothing one suite truncates or drops decides whether the next one passes.
  `time-tracking` opens with `DROP TABLE IF EXISTS time_entries,
  client_retainers, clients, users CASCADE`, which used to be everyone else's
  problem.
- `design-routes` and `time-tracking` get an **empty** database rather than a
  clone. Both stand up their own cut-down `clients`, and the product's table
  has NOT NULL columns their fixtures have no business knowing about. Adding a
  slug to match the real schema "fixed" `design-routes` once and broke it
  against the scratch database it is meant to run on.
- **A database that cannot be created is a failure, not a skip.** The first
  draft printed `SKIP` and carried on, which is how a job goes green having run
  nothing: exactly the fault this work exists to end.
- **No `psql`.** The CREATE and DROP go through `tests/db-admin.js` and the
  `pg` package the backend already declares, so the runner works on a CI image
  that ships no Postgres client and the client version matches the one the
  product talks to.

### The `db-tests` job

One step, not seventeen. The script globs `tests/*.db.test.js`, so a new suite
joins CI by existing. That is deliberate: the fifteen orphans existed because
the only list naming them was one maintained by hand. (Since 22 December there
are two jobs, split by env var rather than by two globs, so this still holds:
a new suite joins the PR job by existing. See the cost of that split below.)

**`composition-batches` was the whole cost of this job, and moved out on 22
December.** It puts twenty-six real renders through ffmpeg: **412s, 421s, 423s,
447s, 500s and 513s across six runs**, two of them on a GitHub runner. The
sixteen others come to thirteen seconds between them, schema build included. So
the job was one slow suite and sixteen free ones, and Daniel asked for the slow
one to go nightly.

The PR job now runs with `OMI_DB_SKIP=composition-batches` and finishes in
**14 seconds**. `platform-nightly.yml` runs it alone at 03:17 UTC with
`OMI_DB_ONLY=composition-batches`, and takes `workflow_dispatch` so it can be
run by hand.

**State the cost of that honestly, because it is a real one.** A failure in the
nightly job does not block a merge. It arrives as a failed scheduled run and a
GitHub email, which is a weaker guarantee than the one it replaced, and the
entire premise of this work is that nobody notices a check nobody is made to
look at. If that job goes red, the change that broke it is already on main.
Daniel took that trade knowingly for seven minutes off every platform PR.

**Two lists that have to agree, and two checks that make them.**
`run-db-tests.sh` refuses a name in `OMI_DB_ONLY` or `OMI_DB_SKIP` that matches
no suite, before it builds the schema, so a renamed suite breaks the thing
naming it rather than dropping out of the run. The glob guard refuses a name
skipped in `platform-checks.yml` that no workflow names in `OMI_DB_ONLY`. Delete
the nightly workflow and a PR fails; mistype the suite in it and a PR fails.
Both proved by doing exactly that. `platform-nightly.yml` is in the paths
filter of `platform-checks.yml` for the same reason `docs/corbel/**` and
`.claude/agents/**` are: a commit that only edits the nightly workflow is
exactly the commit that breaks the pairing, and without the path the guard
would not run on it. **If you split a run again, add the check
that catches the split before you add the split.**

Its internal drain deadline was eight minutes, which is 480s. **Two of those
six runs came in over it.** It is twenty-five minutes now. The assertion
underneath is "all twenty-six rendered, unattended", not "quickly", and nothing
inside a quarter of spread on identical renders is testing the product. The
bound stays so a drainer that never starts fails on an assertion instead of on
the job timeout.

**I have now got the sizing of this suite wrong twice, in opposite
directions.** First I assumed a GitHub runner would be half this container and
budgeted twenty minutes from a CPU-time figure; the runner came in *faster*
than the container. Then, from the four fastest runs, I said the old 480s bound
left "about thirty seconds of headroom"; two later runs blew through it. Three
samples of a parallel ffmpeg workload do not give you its spread. Where a
number can be measured, measure it more than twice before quoting it as a
bound, and quote the range rather than a representative figure.

### And the first CI run found one more

`composition-render-e2e.db.test.js` did
`require('/home/user/claude/dev/platform/backend/src/db')`, and three more like
it, plus a scratch directory under `/tmp/claude-0/.../scratchpad/e2e` naming a
session that has long ended. Absolute paths into one container's checkout. It
passed here, on the container that wrote it, and died on the runner with
`Cannot find module`. Which is the whole thesis of this section arriving on cue:
a suite that has only ever run in one place carries that place around with it.

`tests/drives-portable.test.js` has checked for exactly this since 2 November,
when two browser drives were found unrunnable for days. The lesson was written
down and the guard was scoped to `../../drives`, the folder where it happened.
Six weeks later the same bug was in `tests/`, where nothing was looking.

`tests/portable-paths.test.js` now walks `src`, `tests` and `migrations` for
home directories, `/tmp/claude-` scratchpads and `/opt/node-tools` paths,
skipping lines that open as comments, because a path described in prose is a
description and not a dependency. It builds its own self-test samples out of
string fragments rather than exempting its own filename: an exemption would
also hide a real absolute path added here later, which is how exemptions go
quietly wrong.

**When a guard catches something, ask what else has that shape before scoping
it to the folder you found it in.**

### The guard that watches the guards

`platform-checks.yml` ends with a loop asserting every `tests/*.test.js` has a
step. Two things about it:

- **It strips comments before searching.** The first version counted a suite as
  run when its name appeared anywhere in the file, and I was misled by exactly
  that: a suite named in a comment at line 306 made me report "fourteen of
  seventeen run nowhere" when the number was fifteen. A check that matches text
  rather than behaviour is the same bug it exists to catch.
- **For the `.db` suites it checks the invocation, not the names**, with a
  pattern anchored to a step line (`^ *run: bash tests/run-db-tests\.sh *$`).
  Unanchored, the check matches its own grep line and passes with the job
  deleted. Tested both ways.

## You can run a real Postgres in the container (1 Jan 2027)

The cloud container has no Postgres service, but it ships the Postgres 16
server binaries, so db-backed work does not have to go untested. The server
refuses to run as root and could not reach the scratchpad, so use an
unprivileged user's home:

```bash
U=pgtest; useradd -m $U 2>/dev/null; H=$(getent passwd $U | cut -d: -f6)
su $U -c "/usr/lib/postgresql/16/bin/initdb -D $H/pgdata -U postgres --auth=trust"
su $U -c "/usr/lib/postgresql/16/bin/pg_ctl -D $H/pgdata -o '-p 5432 -k /tmp' -l $H/pgdata/server.log start"
```

It comes up as 16.16, matching production. `DB_HOST=127.0.0.1 DB_PORT=5432
DB_USER=postgres DB_PASSWORD= DB_NAME=<db> node migrations/run.js` then runs
the real migration set end to end. Before this, migrations went to CI
untested and the six db suites always failed here with ECONNREFUSED.

Test a migration that backfills against **populated** tables, not just a fresh
database. On an empty one a backfill plus `SET NOT NULL` passes trivially and
tells you nothing about the database it will actually run on.

## An error message can send you to the wrong place entirely (1 Jan 2027)

Two reels sat in the Swipe file marked Failed, and the message told the
operator to refresh their Instagram session cookie. That advice could never
have worked. Both were `/share/` links, and yt-dlp has no extractor for them:
its Instagram pattern requires a `/p/`, `/reel/` or `/tv/` segment, so
extraction fails before the cookie is read. Nothing about the session was
wrong.

The classifier in `swipeProcessor.js` maps a broad set of yt-dlp noise to the
login-required message, and an unsupported URL lands in it. So the app
confidently named a cause that had nothing to do with the failure, and the
obvious next step — refresh the cookie, hit Retry — fails the same way forever.

Two things worth carrying forward. First, what changed was outside the app:
Instagram's mobile share sheet now hands out short `/share/` links where
copying the address still gives `/reel/<id>/`. The operator's habit had not
changed, so nothing told them anything had. When a pipeline depends on another
company's URL format, that format is an input that can change without warning,
and the failure will look like a bug in your own code.

Second, check the claim before you act on the message. Reading yt-dlp's actual
`_VALID_URL` pattern settled it in one command, and ruled out the upgrade that
looked like the obvious fix: the current release has no share extractor either.

`resolveShareUrl()` now normalises these before yt-dlp sees them, and
`tests/swipe-share-links.test.js` pins yt-dlp's real pattern and asserts that
every rewrite is something that pattern accepts. If yt-dlp changes it, that
test fails rather than a reel quietly failing months later.

## Searching for one literal is not searching for the pattern (1 Jan 2027)

Before renaming OMI to Corbel I checked which external systems would break,
grepped for `X-OMI-Key`, found the Gmail add-on, and concluded that was the
only consumer. It was the only consumer *of that header*. The pattern was
`X-OMI-*`, and there were four more: `X-OMI-Client` and `X-OMI-Version` from
the WordPress plugin, `X-OMI-Signature` and friends from the Shopify app.

All of them cross a deployment boundary, and the boundary is asymmetric. The
platform deploys in one go. The WordPress plugin updates one client site at a
time, whenever each site gets round to it. So renaming both sides in one commit
leaves every site still on the old plugin talking to a server that no longer
recognises it, for as long as that takes. For the Shopify signature that is not
a degraded feature, it is a 401 on every request.

The plugin's release guard caught it, but for the wrong reason: it objected
that shipping code had changed without a version bump. Had that guard not
existed, or had the sweep left the version alone, this would have reached
production looking like a clean rename.

Two things worth keeping. A rename is safe only where both sides deploy
together, so the first question about any identifier is not "what is it called"
but "who else says it, and when do they find out". And when checking what a
change might break, search for the shape of the thing, not one example of it.

`src/utils/compatHeader.js` reads both names, and
`tests/compat-headers.test.js` fails if a fallback is dropped. Dropping one is
a decision to make by looking at what is still calling, not by picking a date.

## Row-level security is bypassed for the owner, and for superusers (1 Jan 2027)

Two things about Postgres RLS that will waste your time or, worse, won't.
Proven with a probe table on a local 16.16, not taken from documentation:

| connecting as | `ENABLE ROW LEVEL SECURITY` | `FORCE ROW LEVEL SECURITY` |
|---|---|---|
| the table's owner | **2 of 2 rows — bypassed** | 1 of 2 — enforced |
| a superuser | **2 of 2 rows — bypassed** | **2 of 2 rows — still bypassed** |
| any other role | 1 of 2 — enforced | 1 of 2 — enforced |

**Always `FORCE`, never just `ENABLE`.** `deploy.sh` creates the app's database
user and then runs the migrations as it, which makes the app the owner of
every table. `ENABLE` alone would therefore give the app no protection at all,
while `\d` shows the policies sitting there looking applied.

**No superuser, anywhere you intend to test isolation.** The local recipe in
this guide creates `omi` with `SUPERUSER`. Isolation tests run against that
user cannot fail, whatever the policies say. A green suite that cannot fail is
worse than no suite, so the test harness must connect as an ordinary role.

The same trap is waiting on the production box if anyone ever grants the app
user superuser to fix a permissions problem in a hurry. That would silently
turn the whole tenant boundary off, with no error and nothing in the logs.

## The database suites pass because they run as a superuser (1 Jan 2027)

`tests/run-db-tests.sh` connects as `DB_USER`, which locally and in CI is
`postgres`. A superuser bypasses row-level security entirely, which is why the
other eighteen suites carried on passing the moment migration 275 closed the
gate: none of them declares a tenant, and none of them has to.

Two consequences worth knowing before you change anything here.

**Do not "fix" the harness to use an ordinary role.** Seventeen suites would
start failing at once, not because the gate is wrong but because they were
written before it existed and read rows without saying whose they are. If that
change is ever wanted, it is its own piece of work: every suite needs a tenant
context first.

**`tests/tenant-isolation-rls.db.test.js` therefore creates its own ordinary
role and connects as it.** Do not simplify that away. Its first assertion is
that the role is neither `SUPERUSER` nor `BYPASSRLS`, because without it the
whole suite passes while proving nothing — which is exactly what happened on
the first attempt, as `postgres`, reporting both tenants' rows as correct.

The suite is falsifiable, and it was checked by breaking the gate three ways:
dropping a policy (3 failures), turning `FORCE` off (1), and removing
`WITH CHECK` so reads stayed guarded while inserts opened (1). Note the second
and third were caught only by the schema assertion, since the test role is not
the table owner and cannot insert across tenants anyway. That assertion is what
catches a new table added without a policy, so keep it.

## Anything that is not a logged-in request needs a tenant of its own (1 Jan 2027)

Row-level security reads the tenant off the connection, and only
`middleware/auth.js` puts it there. Everything else that talks to the database
has to establish it itself, or it reads nothing and writes nothing while
reporting success. There are three kinds:

**Crons.** Handled. `cron.schedule` is shadowed in `services/scheduler.js` to
run every job once per active organisation inside that tenant's context, via
`services/tenantCron.js`. Per-tenant is the default; a job belonging to the
install passes `{ scope: 'platform' }` and runs once with no tenant. Five do:
the TLS watch, the OAuth nonce cleanup, the error digest, the spend check
against our own Anthropic billing, and the security audit. Mark a platform job
wrongly and it runs N times, which is visible; mark a tenant job wrongly and it
silently does nothing, which is not. That is why the default is the way round
it is.

**Authentication, which cannot have a tenant yet.** Finding out who is calling
is a query, and the tenant comes from the answer. Migration 275 alone returns
0 rows for `SELECT ... FROM users WHERE username = $1`, so login answers
"invalid credentials" to everyone and `auth.js` answers "User no longer exists"
to every valid token. Migration 276 adds a **SELECT-only** `identity_lookup`
policy on `users` and `clients`, opted into per query by `db.identityQuery()`.
`pairing_tokens` and `connectors` inherit it through `clients`.

Use `identityQuery` only to answer "who is this". `grep -rn identityQuery src/`
should stay in single figures. Note `users.findByUsername` uses it and
`users.findById` deliberately does not: `findById`'s callers all run after
authentication, and one is the admin route that fetches a user by id, which
must not reach another tenant's.

**Integration surfaces, which know a client but not a user.** The WordPress
plugin, the Shopify app, the SES and DM webhooks, the unsubscribe and opt-out
links, the public share pages. They authenticate by signature or token, so
`src/tenantScope.js` turns a client into a tenant: `runForClient(id, fn)` or
`runForOrganisation(id, fn)` when the identifying query already returned it.

Never pass `runForClient` an id straight from a request body. Authenticate the
caller first and pass the id that came out of that, or anyone can name any
client and act as their tenant.

There are now four ways in, and which one a route needs is decided by what the
request actually names, not by preference:

| the request names | use | who does it |
|---|---|---|
| a client or organisation, post-authentication | `runForClient` / `runForOrganisation` | wpConnect, shopifyApp, unsubscribe |
| an entity whose table chains to `clients` | resolve the owner through the escape, then `runForClient` | videoWorker, watchPublic |
| an unguessable token on a table chaining to `clients` | `runForToken(sql, token, fn)` | prPortal, prospectingOptout |
| an unguessable token on a table scoped by `organisation_id` | `runForOrganisationToken(sql, token, fn)` | publicProposal |
| nothing — the queue decides | `inFirstTenantYielding(fn)` | videoWorker's two claim endpoints |

`inFirstTenantYielding` exists for work queues. The render worker asks for the
next queued job without knowing whose it is, so there is no tenant to hand it,
and `FOR UPDATE SKIP LOCKED` over no tenant claims nothing: the worker would
poll a full queue forever and report itself idle. It tries tenants in creation
order, so a busy early tenant can starve a later one. That is fine for one
worker taking one job at a time and is worth revisiting if that changes.

`activeOrganisations` is defined once in `tenantScope.js` and used by both the
cron shadow and the claim, because two copies of "which tenants count" drift.

**Converted:** wpConnect (all 11 routes, through `verifySignature`), shopifyApp,
unsubscribe, watchPublic, videoWorker, publicProposal, prospectingOptout,
prPortal. `integrations` needs nothing: it serves files, not rows.

> **This list said "All converted as of 1 Jan 2027" and left prPortal out, and
> that wrong line cost a client-facing outage.** prPortal carries coverage
> reports and press-release approvals, the two things we send clients by name,
> and it was never scoped at all. Every coverage link returned "this coverage
> link is invalid or has expired" from 275 until Daniel opened one on 2 Jan
> 2027. Fixed in PR 2249, along with publicProposal, whose lookup was on the
> list, ran, and still failed: it selected `client_id` from `proposals`, a
> column that table has never had.
>
> `tests/public-route-tenancy.test.js` now holds this claim instead of the
> prose. It reads how `index.js` mounts the routers and fails when a public one
> is not covered, because the prose above was wrong for a day and nothing
> noticed, whereas a guard fails in CI.

The five that named no tenant were settled
by asking Daniel rather than guessing, because guessing wrong is silent:

| route | how it finds a tenant |
|---|---|
| `publicSnapshot`, `publicBooking` | `runForPublicFunnel` — a setting, via migration 277 |
| `oooSuggestions` | `runForMailflowIngest` — its own setting, same migration |
| `dmWebhook` | the IG account id resolves the client, per webhook entry |
| `sesWebhook` | the SES message id or bounced address resolves the contact, then every tenant holding it |

Daniel's answer: the public snapshot and booking funnel is October's own lead
generation, not a per-licensee feature. The code already agreed before he said
so, which is why it was worth asking: `snapshot_leads` carries no `client_id`
anywhere and every `bookings` query was unscoped, i.e. one calendar and one lead
list.

It is stored as a setting and not written into the code, because October is a
tenant of Corbel in the same way a licensee is. Which tenant owns the funnel is
a fact about this install. The resolver is keyed (`runForSettingOrganisation`)
rather than hardcoded to one setting, because "whose lead is an anonymous
submission" and "whose outreach does the mailflow ingest feed" are different
questions that share an answer only while October is the only install.

Two traps worth knowing in `dmWebhook` and `sesWebhook`, both of which are the
same shape: the lookup that identifies the subject runs BEFORE the tenant is
known, so it needs `identityQuery`. In `dmWebhook` this is load-bearing beyond
the obvious: `alreadySeen(mid)` reads `social_dm_events`, so with no tenant it
returns nothing, every message looks new, and Meta's retries get processed
again. That is why the client is resolved once per entry in `handleWebhook`
rather than inside `handleDm`.

`sesWebhook` marks a bounce in every tenant holding the contact, via
`forEachClientOf`, which now lives in `tenantScope` because the unsubscribe
route asks the identical question. A hard bounce means the address is dead,
which is true for whoever is mailing it, so suppressing it in one tenant and
not another leaves the other sending to a dead address. `markBounced` returns
how many tenants were written and the webhook logs a warning on zero, because a
contact with no client cannot be suppressed at all.

Note that extending 276's escape to `snapshot_leads` or `bookings` is the wrong
fix even though it would work. The escape is justified by those tables being
identity tables; widening it to content means any path that sets the flag reads
every tenant's leads. The setting costs nothing and keeps the escape narrow.

## Never hard-kill a run that includes a mutation suite (1 Jan 2027)

`composition-fx-mutations.test.js` and `composition-playback-mutations.test.js`
do mutation testing by **writing mutations into the real source file**
(`shared/compositionFx.mjs`) and restoring it in a `finally`, with
`_restoreOnExit` covering SIGTERM as well. Neither survives SIGKILL.

Kill a background test run mid-mutation and the mutation stays in the file. The
next run then fails `composition-fx-agreement` with around 10 of 50, and the
mutation suite itself reports survivors, neither of which points at the cause.
It reads exactly like a real regression in code you did not touch, and it
outlives the session that caused it because the file looks like ordinary
uncommitted work.

That happened here: a `TaskStop` on a full-suite run left `radius: R` mutated to
`radius: 1`, and a later interruption added `min(1,...)` to `min(0.2,...)`.

If you find an unexplained edit to `shared/compositionFx.mjs`, check it against
HEAD before assuming it is someone's work in progress. `git checkout HEAD --`
on that one file is the fix. The test to run is `composition-fx-agreement`: it
passes 50 of 50 on a clean file, so it tells you straight away.

Two real fixes to that same file were found uncommitted earlier the same day
(`ceebd68`, `c60ba87`), so the file genuinely does collect stray edits. Tell
them apart by measurement, not by provenance: a leftover mutation makes tests
fail, and `c60ba87` was kept because reverting it fails 9 of 50.

## The backend job's audit guard must stay last (1 Jan 2027)

`backend` in `platform-checks.yml` runs 185 steps. The dependency audit is an
ordinary `run:` step, so while it failed from its old position at step 60, every
step after it was skipped: the job ran 59 of 189 and reported red, which was
read as "red on the audit, fine otherwise". It had no way to know that. Skipped
with the rest were the composition, fx and render guards and the cheerio parse5
guard that exists to catch the upstream breakage the audit is waiting on.

Moved to last in `947bb81`. Measured either side: 59 ran / 129 skipped before,
187 ran / 1 skipped after, the one skip being `Post Run actions/setup-node`,
which skips after any failure.

So do not add a step after it. A new guard goes above, or it goes back behind
the same wall. The step's own comment says this too, which is the first place
anyone editing that file will look.

The wider point is worth keeping: a red job is not the same as a job that has
told you what it knows. When a check has been failing for a while, count what
still runs before trusting "nothing else is broken".

## The press list belongs to the agency, not to a client (1 Jan 2027)

Nineteen tables reached their tenant through a nullable column, which meant a
row with nothing in that column matched no policy and was visible to nobody,
its own owner included. The instinct is to backfill all nineteen. Checking the
insert paths first changed the answer, and the check is three minutes of work:
count the insert sites per table and see how many omit the parent column.

Eighteen of them always supply it, so anything NULL there is historical. One,
`outreach_contacts`, omits `client_id` at five of its ten sites: `pressImport`,
`mediaAssistant`, `pr`, `oooSuggestions` and `prAddon`. That is not a defect. A
journalist belongs to the agency's press list, and the same journalist gets
pitched for several clients over time, which is what `outreach_contact_clients`
records. Backfilling a client onto every journalist would have invented a fact
and the next import would have produced a fresh dark row within the hour.

Migration 278 gave that table its own `organisation_id` and moved its policy
onto it. `client_id` stays as an attribution, which is what it always was.

Two consequences worth knowing before you touch this:

- The three `pr_*` children reach their tenant through `contact_id` into this
  table and needed no change, because their policy reads
  `contact_id IN (SELECT id FROM outreach_contacts)` and that subquery returns
  whatever the current tenant can see, under any rule.
- Two readers look a contact up before a tenant is known and broke, because the
  identity escape in 276 reaches only `users` and `clients`. Both now iterate
  tenants instead: `clientsForContact` in `tenantScope.js` and
  `contactForSesMessage` in `bounceHandler.js`. The escape was deliberately not
  widened to carry contact data: it exists to find out who is calling, and a
  press database is not identity.

`scripts/rls-null-parents.sql` now checks the remaining 18. Run it against
production read-only before deploying. A non-zero count there cannot be fixed
by SQL, because nothing in such a row records which client it belonged to; the
choice per table is its own `organisation_id`, the way 278 did it, or accepting
the loss.

## NOT NULL landed, and it moves where test fixtures break (1 Jan 2027)

274 left `organisation_id` nullable on purpose and said the constraint would
land "in Phase C, with the crons". Phase C is done, so migration 279 backfills
every tenantless row to the install's organisation and sets NOT NULL on all 44
columns. The backfill is only safe while one tenant has data, which is true
today and is the reason to do it now rather than later.

It breaks test fixtures, and that is the expected outcome rather than a
surprise: four db suites failed on the first run, in `outreach_contacts` and
`opp_sources`. `tests/apply-test-defaults.js` exists for exactly this and used
to name `clients` and `users`. It now covers every table carrying the column,
read from `information_schema`, so a table added by a later migration is
handled without anyone remembering the file.

One trap that follows. With a literal October default in test databases, a
suite that is *about* tenancy must pass `organisation_id` explicitly or it
seeds the second tenant's rows as October's, then compares one mistake against
another and passes. `tenant-isolation-rls` hit this on its client-linked
contact. If you add a tenancy assertion, seed it explicitly.

The suite now asserts no table carries a nullable `organisation_id`, as a
property rather than a count, so a later migration that adds the column and
forgets the constraint is caught rather than silently reopening the hole.

## Platform super admin is act-as, and it is a flag not a role (1 Jan 2027)

Daniel's decision: crossing into another tenant is his alone, not October's.
October Communications is a tenant of Corbel in exactly the same way a licensee
is, so the power cannot live on October's organisation record. If it did, every
October employee would inherit it, which is the opposite of what was asked for.

So it is `users.is_platform_admin`, a boolean on the user, and migration 280
grants it to nobody. It cannot safely guess: on a licensee's first boot the
bootstrap admin is the *licensee's* admin, so an automatic grant would hand the
platform to the customer. Set it by hand, once:

```sql
UPDATE users SET is_platform_admin = TRUE WHERE username = '<your login>';
```

**There is no endpoint that grants it, deliberately.** Do not add one because a
user-management screen looks incomplete without it. It is attack surface for no
benefit, on a flag that is set once on one row.

**It is not a `users.role` value, and this matters.** `role` is a Postgres enum
of `admin`, `viewer`, `client`, and it is the tenant's own business: a
licensee's office manager is meant to manage their staff's roles. A platform
power reachable by editing a role would be escalation by design. There was a
`requestContext.isSuperAdmin()` checking `role === 'super_admin'`, a value the
enum cannot hold, so it was dead and permanently false as well as wrong in
shape. It is gone.

### What act-as actually does

It changes *which* single tenant the request context holds. It never holds two.
That is why this shipped with no policy changes at all: every one of the 208
policies applies to a borrowed tenant exactly as it does to the admin's own.
Reading across tenants, if it is ever wanted, is a separate and narrower thing:
SELECT-only, shaped like the identity escape in 276. Do not reach for it to
save a round trip on a platform screen.

Three things that were easy to get wrong and are worth not re-deriving:

- **The claim lives in the signed token, not a header.** The only way to obtain
  a token carrying it is `POST /api/platform/act-as`, and that endpoint writes
  the audit row. A header a client could set would make the log bypassable and
  therefore worth nothing.
- **`is_platform_admin` is re-read on every request**, beside the existing role
  re-read, so clearing the flag takes effect at once rather than leaving a
  24-hour window until the token expires. The suite asserts this.
- **`req.user.organisation_id` is set to the tenant in force, not the admin's
  own**, with the real one kept as `home_organisation_id`. Those two disagreeing
  is the most plausible way this feature could have shipped broken: context
  borrowed, `req.user` still reading home, and any route filtering on it quietly
  returning nothing.

`issueToken` moved out of `routes/auth.js` into `src/authToken.js` so the switch
endpoint can re-issue without importing a router. `/api/auth/refresh` carries
the claim across, or an admin inspecting a licensee is silently sent home the
first time the client refreshes.

The audit row is filed under the admin's **home** organisation, never the
tenant entered, which is what makes it readable by October and invisible to the
licensee inspected, under the ordinary policy with no special case. Filing it
under the target would have shown a licensee exactly when they were looked at.
A switch straight from one licensee to another is why the insert runs inside
`runForOrganisation(home, ...)` rather than the current context.

### Not built yet

The tenant picker. `GET /api/platform/organisations` returns what one needs
(the list, the home id, the current target). **Run ux-critic before building
that screen**, and treat "which tenant am I in" as the hard part: an admin who
forgets they are inside a licensee will eventually write something there.

## No suite runs the stack as a non-superuser. Do it by hand (1 Jan 2027)

Every db suite connects as `postgres`, which bypasses row-level security even
on a FORCED table, and the isolation suite is the only thing that creates a
plain role. So a whole class of bug passes CI: anything that writes with no
tenant context. The policies are fine; the *callers* are not, and the tests
cannot see it.

That is not hypothetical. `seedAdminIfMissing`, which creates the bootstrap
admin from `app.listen`, broke twice over under RLS and passed every suite:
its existence check read nothing without a tenant, so every boot believed there
was no admin, and its insert carried no `organisation_id`, so the policy
refused it. A fresh install could not create an admin at all, which means
nobody could log in. Measured: **0 admins created** as a plain role before the
fix, created and logging in after. In test databases it passes either way,
because `apply-test-defaults` supplies October as a column default.

So after any change to policies, to `db.js`, or to anything that writes outside
a request, run the real stack as a plain role:

```bash
psql -c "CREATE ROLE app_rls LOGIN PASSWORD 'app_rls';" \
     -c "GRANT USAGE ON SCHEMA public TO app_rls;" \
     -c "GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_rls;" \
     -c "GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_rls;"
```

Then boot with `DB_USER=app_rls DB_PASSWORD=app_rls` and read the log. Grep it
for `policy`, `denied` and `permission`: a tenantless write shows up there and
nowhere else.

Doing this proved three things no unit test had: login works under RLS as a
plain role, so the migration 276 identity escape does its job in the real
stack; act-as shows exactly one tenant's clients at a time through real HTTP;
and the admin seed was broken. **Still not surveyed this way:** the
`setInterval` reaper at `services/compositionRenderRunner.js:419`, the rest of
`src/index.js` boot, and the standalone scripts. Expect more of these.

## Accounts is switched off, and that is how features work now (1 Jan 2027)

Daniel: "deactivate and hide the accounts section, its never really worked and
its alerting me all the time." The nagging one was the tax deadline alert at
08:15 every weekday; there is also a Friday 07:30 digest and a Sunday 21:00
reconciliation.

It is off behind a **capability flag**, not deleted, because he asked to
revisit it. The same mechanism is what keeps October-only sections away from
licensees, so those two jobs share one answer instead of getting a flag now and
a different scheme later.

- **Defaults** live in `backend/src/features.js`. `accounts` defaults to
  `false`, so it is off for every tenant including October from the moment 281
  deploys. No rows needed.
- **Overrides** live in `organisations.features` (JSONB, migration 281).
  `{"accounts": true}` turns it on for that tenant.
- **Anything in neither is off.** An unknown key is far likelier a typo than a
  deliberate grant, and the two mistakes do not cost the same.

What a flag reaches, which is the part worth copying for the next feature:

| Surface | How |
|---|---|
| Cron jobs | `cron.schedule(expr, fn, { feature: 'accounts' })`; skipped per tenant |
| Authenticated routes | `requireFeature('accounts')` at the mount, 404 not 403 |
| Self-authenticating routes | `requireFeatureAnywhere('accounts')` (the Xero extension has no `req.user`) |
| Nav | `hasFeature(user, 'accounts')` in `Layout.jsx` |
| Route | `<FeatureGate feature="accounts">` in `App.jsx` |
| Global search, mobile nav, section panel | `feature` on the section in `nav/sections.js`; `allScreens` skips it |
| Settings keys | `feature` on the group and the category in `settings/catalogue.js` |

**The two that are easy to miss.** Global search reads `nav/sections.js`
directly, so a section with no menu entry is still searchable unless the
section itself carries the flag. And `settingsEntries()` offers the API keys by
name, so searching "xero" would still have found them. Daniel asked for no
evidence on the front end; both of those are evidence.

`/api/auth/me` sends the ENABLED list, not the raw overrides, so defaults are
not mirrored in the client where they would drift. An absent list reads as off,
which is what stops a gated section flashing into the menu while `/me` is in
flight. `login()` in `AuthContext` re-fetches `/me` because the login response
carries identity only.

**A platform-scoped cron cannot be feature-gated** and throws at registration if
you try: features belong to tenants, and a job that runs once for the install
has no tenant whose switch to read. Better a loud error at boot than a
switched-off feature still emailing.

Proved end to end as a non-superuser, not just in tests: with the flag off
`/api/accounts/xero/status` and `/api/accounts/rules` return 404 and
`/api/auth/me` reports `features: []`; with it on they return 200 and the list
reads `['accounts']`. The extension route returns 404 when off and its own 401
when on. `/api/clients` stayed 200 throughout as a control.

**One caveat on the Xero history.** `scheduler.js` carries a long note against
flag-gating, written after a deleted pre-coding job wrote 236 fake Xero
transactions totalling GBP 78,407.20 over four runs, and it is right: the
version of that job gated behind an environment variable survived precisely
because the gate made it look handled. That argument is about a WRITE path.
That job is deleted and the write primitives in `connectors/xero.js` refuse, so
what is gated here is reads, digests and alerts. Do not read this flag as
permission to gate a write back into existence.

## Anyone could edit anyone's logged hours. Fixed 2 Jan 2027

`PATCH /api/time/entries/:id` and `DELETE /api/time/entries/:id` took a bare id
and checked nothing. Any authenticated person who knew an entry's id could
rewrite or delete a colleague's hours, invoiced ones included. Row-level
security held the tenant boundary and was never meant to hold the line between
users of one agency.

The tell was inside the same file. `GET /entries` forces the user id
server-side for anyone but an admin and carries a comment saying so, while the
two writes beside it did not. **Read scoping and write scoping disagreeing in
one file is the shape to look for**; it is far more common than both being
absent, because the read is the one someone thought about.

Both service functions now take the caller as a required argument, with no
default, because a default is how the check goes missing at the next call site.
A non-admin is scoped in the WHERE clause rather than checked beforehand, so a
miss returns the same 404 as a genuinely absent id and nobody learns whether
the entry exists. Admins still correct anyone's, which Retainer burn depends
on. Eight assertions in `tests/time-entry-ownership.db.test.js`; reverting the
scoping fails exactly the two that describe the hole.

**How it was found is the part worth keeping.** Not by a test, not by a scan:
ux-critic read the Time section for an unrelated design task and noticed it.
Nothing about the screens looks wrong and no suite failed. Ownership checks on
a write are invisible to every guard in this repo. When you touch a route that
mutates a row belonging to a person rather than to the tenant, check the scope
by hand, and check it against the read beside it.

**The sweep is done, and the answer is narrow.** There are 129 `PATCH`/`PUT`/
`DELETE` routes taking an `:id`, but almost all of them mutate rows belonging to
the TENANT, which row-level security already covers. The class that needed
checking is rows belonging to a PERSON, and only four tables carry a `user_id`:

| table | verdict |
|---|---|
| `time_entries` | the hole, now fixed |
| `user_clients` | safe: only written via `PUT /api/users/:id`, which is `requireAdmin`, and every write in `users.js` is |
| `contact_tidy_runs` | safe: only the job that created the run updates it, by its own `runId`, never by a route |
| `platform_act_as_log` | safe: append-only by design, no update or delete anywhere |

So person-ownership is not a systemic gap here, it was one table. Worth
re-running the `user_id` query above whenever a new person-owned table lands,
because that is the whole filter: a table with `user_id` and a route that
mutates it by id.

While in `users.js`: note that nothing there can set `is_platform_admin`. The
column is absent from the update list, which is what migration 280 intended. An
October admin can change roles, which is theirs to do, but cannot grant the
cross-tenant power. Keep it that way.

## The timer is in the top bar now, and there is only one of it (2 Jan 2027)

Daniel asked for "the Time section to be an icon up by the search on all pages".
What moved is the **timer**. The section stayed, and that distinction matters
for anyone asked to finish the job: Retainer burn and Retainers are admin-only
commercial analysis with a month picker and a sortable table, Log time is a
month-long editable ledger, and burn is the one screen that says who is being
over-serviced. None of those is a popover.

`components/TimerControl.jsx` is **the only timer control in the product**. Two
others were deleted in the same change, which was the condition for building a
third: `TimerBar` in `TimePage.jsx` and `ClientTimer` on the client Dashboard
(`components/ClientTimer.jsx`, deleted). If either comes back, this one should
go. Three controls for one value, in three vocabularies, was worse than the
friction the move removes.

What was measured before it: the timer was reachable on **6 of 79** client
screens and on no global screen except `/time`. Starting one from a client's
Releases screen took five actions and two page loads, and the fifth was
navigating back to where you were.

Things worth knowing before editing it:

- The figure is derived from `started_at` on every tick, never counted up. A
  throttled background tab and a sleeping laptop both recover exactly. The
  one-second interval exists **only to force a re-render**; it is not the clock.
- `utils/stopwatch.js` holds the pure functions because `hooks/useTimer.js`
  imports the api layer and so cannot be loaded by a unit test. A stopwatch
  (`12:07`) and a ledger (`1h 42m`) are deliberately different vocabularies;
  harmonising one into the other breaks the other.
- The pill's figure lane is fixed at 54px, the measured width of `12:42:07` at
  12px/700 tabular. The pill does not change width for a whole working day.
- `useTimer` now re-reads on focus, on `visibilitychange`, and every 60s. The
  backend comment always anticipated a second tab; nothing in the frontend acted
  on it until now.
- `GET /api/time/recent` is scoped to the caller **in the service, with no
  parameter that could widen it**. The obvious way to build that list is from
  `entries()`, which returns everyone's rows for an admin unless `user_id` is
  passed, so an admin's panel would have offered the agency's recent clients as
  their own.
- `clients` has an `active` column, not `is_active`. `is_active` is the
  organisations convention. A query written from memory will throw.

Still open, flagged and not built: the two bars disagree about which end of the
row they start from, so search sits at x=1442 outside a client and x=1186 inside
it, a 256px jump. The timer is adjacent to search in both, which is what Daniel
asked for, but "the same place everywhere" is not yet literally true.

## Open calls was never in the wrong place. It had one door (2 Jan 2027)

Daniel asked whether Open calls should merge into Biz dev under a renamed
section title. **It should not**, and the reasoning is worth keeping because the
question will come back:

- They run on the same machinery and serve **opposite beneficiaries**. Biz dev
  wins work for the agency; Open calls wins recognition for clients.
- A licensee switches Biz dev off and needs Open calls most. Caro is the worked
  example.
- No honest name covers both. Every candidate either describes one and lies
  about the other, or is vague enough to describe nothing.

The actual problem was measured: **exactly one door**. `Layout.jsx` had the rail
link, `App.jsx` had the route, and one internal link sat inside the section
itself. Nothing on a client's own pages mentioned that four awards were sitting
undecided against their name, so the module that needs daily attention was the
one you had to remember to visit.

Three doors now:

1. A read-out row on each client card in the directory (`ClientsPage.jsx`).
2. A band on each client's Earned → Coverage screen
   (`components/OpenCallsForClient.jsx`), which is where somebody sits when they
   are thinking about that client's profile.
3. An **Agency** heading in the rail, covering Database, Biz dev, Open calls and
   Time, so the link is a destination rather than the only reminder the section
   exists. Admin-only, because Time and Guide render for every role and an
   ungated heading would put "Agency" over the only two rows a client login has.

Rules these read-outs follow, all of them load-bearing:

- **The number must be clearable.** `waiting` counts only undecided matches whose
  deadline has not passed. A count that includes passed deadlines can never be
  worked to zero, so it stops being read within a week, which is precisely how
  the rail link stopped being noticed.
- **Nothing waiting means no row at all.** A permanent "0 waiting" on 79 cards is
  noise.
- **The nearest deadline is the nearest UNDECIDED one.** The nearest overall keeps
  pointing at something already entered.
- **Days left, not a date.** The arithmetic is the point.
- **Urgency lives on the left edge**, not the text. A whole band in `--negative`
  reads as an error, and a deadline approaching is not a fault.

The query lives in `services/opencalls/summary.js`, not inline in the route,
because the test and the route must not be able to disagree. The first version
of that test held its own transcription of the SQL, which passes for exactly as
long as nobody edits one of the two.

`opp_matches` has **no `organisation_id`**: it is scoped through its parent.
`match_score` is `numeric(3,2)`, a 0-1 fraction, so `80` overflows.

### A drive assertion that passed for the wrong reason

`drive-opencalls.mjs` asserts that a client with nothing waiting gets no
read-out. It passed with the guard removed, because the fixture's third client
had **no matches at all** and so was absent from the summary entirely, which is a
different thing. The stub now gives `c3` a `declined` match, so that client has a
row with `waiting: 0` and the guard is actually under test. Falsifying assertions
one at a time is the only way this surfaced.

Still open, and explicitly Daniel's call rather than a defect: `declineWhole` in
`OpenCallsPage.jsx` has no undo where per-client decline has six seconds; the
keyboard `e`/`d` act on an unmarked client; `reviewed` is in `STATUS_CHIP` but
nothing in the UI sets it; and one platform-wide "Ingest sources" screen would
retire two separate source registries.

## A drive that CRASHES reports no failure, and a sweep by grep misses it (2 Jan 2027)

`drive-studio.mjs` went red in CI on a commit that had just passed a local sweep
of every drive. The sweep was wrong, not CI.

A drive that fails an assertion prints `FAIL …` and a `N passed, M failed`
tally. A drive that **throws** prints neither. It dies with a stack trace and a
non-zero exit code, so a loop that decides with

```bash
if echo "$out" | grep -qE "FAIL|[0-9]+ failed"; then   # WRONG
```

calls it a pass. Decide on the **exit code**:

```bash
out=$(node "$f" 2>&1); code=$?
if [ $code -ne 0 ]; then ... fi
```

CI already does this. Any local sweep must too.

### What it was hiding

Adding the timer to `ClientTopBar` took that bar from about 290px to 332px.
`.client-topbar` is `position: fixed`, so it takes no layout space, and
`index.css` reserved room for it with a **hand-counted** `padding-right: 300px`
on `.studio-bar`. At 332px the Studio's Export button ended up underneath the
search icon. Playwright then spent thirty seconds retrying a click and failed
with a message naming **search** as the interceptor, which points at the wrong
element entirely.

Nothing else could have caught it. Every text assertion passed. The screenshot
looked correct. The button was visible, enabled and stable; it simply could not
be clicked.

`ClientTopBar` now publishes its measured width as `--client-topbar-w` via a
`ResizeObserver`, and `.studio-bar` reserves
`calc(var(--client-topbar-w, 300px) + 24px + var(--s4))`. So the next control
added to that bar costs nobody an afternoon.

`drive-studio.mjs` also has an explicit geometry guard now: it intersects every
`.studio-bar` button and link against the fixed bar's rectangle and names what
overlaps. Reverting the CSS to `300px` fails it with
`Export at 1049..1128 under the bar at 1084..1416` instead of a stack trace.

**If you add anything to `ClientTopBar`, run `drive-studio.mjs`.** It is the only
screen that puts its own controls in that corner.

## A tenant's legal identity, and the settings field that reached nothing (2 Jan 2027)

October's company number, VAT registration and registered address were string
literals in `pdfService.js`, `emailService.js`, `proposals.js` and
`ProposalDocument.jsx`. On a licensee's report or proposal that is not a
branding slip: it states that October Communications Ltd is the contracting
party. They now live on the `organisations` row (migration 282) and are read
through `services/organisationIdentity.js`.

**The rule, which matches the provider keys: a tenant that has filled none of
it in prints NOTHING.** Never a fallback to October's details. An unconfigured
tenant is inert rather than borrowing ours, and a proposal with no legal strip
is better than one naming the wrong company.

### Two things this turned up that the audit did not predict

**The hardcoded strings disagreed with each other.** `pdfService.js` and
`emailService.js` printed *85 Great Portland Street, First Floor, London W1W
7LT*; `ProposalDocument.jsx` printed *167-169 Great Portland Street, 5th Floor,
London, W1W 5PF*. Daniel confirms 167-169 is current, so every PDF footer and
all three email footers had been printing a stale registered address **for
October itself**, before tenancy came into it. Migration 282 seeds the correct
one and `organisation-identity.db.test.js` asserts the old one cannot come
back.

**A Settings field can exist and reach nothing.** Report footer lines have been
editable in Settings → Report Appearance for a long time, which made this look
solved. It was not. Every caller read `process.env.REPORT_FOOTER_LINE_*`
directly, and that variable is hydrated from `platform_settings` at boot
(`index.js:53`) and again on save (`routes/settings.js:267`). One Node process
serves every tenant, so one footer printed for all of them.

So: **`/platform-keys` writes to `platform_settings` and mirrors into
`process.env`, whatever the key.** Several keys in its `SETTINGS_KEYS` array are
not in `PLATFORM_KEYS` — `PIPELINE_FROM`, `PIPELINE_REPLY_TO`,
`OUTREACH_SENDING_DOMAIN`, `REPORT_FOOTER_LINE_*` — so they are tenant keys
being saved through a platform route. `getSetting` reads them correctly
(organisation-scoped, no env fallback) so a licensee cannot inherit October's
value, but there is **no UI that writes them per tenant yet**. Splitting that
route is outstanding.

**If you are making something per-tenant, grep for `process.env.<KEY>` as well
as `getSetting('<KEY>')`.** The two do not agree, and the env read is the one
that silently serves every tenant the same answer.

### Outbound mail is half-done on purpose

`senderAddress()` now puts the tenant's name on the From line, so a licensee's
mail is not signed in October's name. **The address is still the platform's
authenticated account.** That is not an oversight: Gmail rewrites the From
header back to `GMAIL_USER` unless the address is a verified alias, and SES
rejects an unverified one, so an address chosen in a field alone is silently
undone. Per-tenant sending needs each licensee's own SMTP or SES credentials,
and a tenant without them must fail to send rather than send as October. That
is the next piece of work, and `emailService.js` carries the same note.

`getSenderAddress()` was renamed to `senderAddress()` when it became async,
deliberately: a missed call site is then a `ReferenceError` at load rather than
`[object Promise]` in a From header at send time. Thirty call sites were
rewritten. If you make a widely-called helper async, rename it.

### The vendor landing page is not a tenant surface

`HomePage.jsx` still carries October's company number, and should. It is the
public page where October sells Corbel+; no tenant is logged in and October is
genuinely the vendor. Do not "fix" it.

## Do not touch the tree while the plain suite runs (2 Jan 2027)

`tests/mutation-restore.test.js` deliberately mutates a tracked file
(`shared/compositionFx.mjs`, flipping `H/2` to `W/2` in the radial alpha ramp),
kills the runner, and asserts that `git status` comes back clean. That is the
point of the test: it guards the signal handler that restores a mutated file
when a mutation run is interrupted.

It also means the suite is **not safe to run while you are editing files or
committing.** Twice in one session this ended with `compositionFx.mjs` left
mutated in the working tree:

- once because a background run was SIGKILLed mid-mutation;
- once because a sweep ran while docs were being edited in another command, and
  the test reported a failure that was entirely my own concurrency.

The second time the suite reported `174 passed, 1 failed` and the suite in
question passed in isolation immediately afterwards. If exactly
`mutation-restore` fails and nothing else does, **suspect yourself before the
code**: check `git status`, and if `compositionFx.mjs` is modified, the fix is

```bash
git checkout HEAD -- dev/platform/shared/compositionFx.mjs
```

and then re-run the sweep on a quiet tree. Do not commit that diff. It is a
deliberate one-character regression and committing it ships a gradient that
renders an ellipse as a circle.

## Internal and new-business time, and why its test cannot prove its own claim (2 Jan 2027)

`time_entries.client_id` was `NOT NULL`, so every hour had to belong to a
client. Answering a licensee's question, writing a proposal, interviewing, any
internal work: none of it could be recorded, and retainer burn was measured
against a denominator that silently excluded all of it. Migration 283 adds
`kind` (`client` | `internal` | `new_business`) and makes `client_id` nullable.

### The trap it had to avoid

`time_entries` had **no `organisation_id`**. It was scoped entirely through
`client_id IN (SELECT id FROM clients)`. Dropping `NOT NULL` alone would have
made every internal entry invisible to every reader, its own author included,
because `NULL IN (...)` is never true. That is the same null-parent failure
`scripts/rls-null-parents.sql` exists to find, and it would have been
introduced deliberately.

So 283 adds `organisation_id`, backfills it from the owning client, and moves
the policy onto it. Stricter, not looser: a client and its time entries are in
the same tenant by construction, and an entry with no client still has an owner.

### Measured as a plain role, because the suite cannot see it

| as `app_rls`, `app.organisation_id` = October | `organisation_id` policy | old `client_id` policy |
|---|---|---|
| insert an internal entry | succeeds | **refused: "new row violates row-level security policy"** |
| read it back | **1 row** | **0 rows** |

**`tests/time-internal.db.test.js` passes under both policies.** The db harness
connects as `postgres`, a superuser, which bypasses RLS even on a `FORCE`d
table, so every RLS claim in every `.db` suite is unproven by that suite. When
a change turns on an isolation property, falsify it as a plain role or you have
not tested it. The recipe is in the RLS section above.

This was caught by falsifying: reverting the policy left all 11 assertions
green, which is the signal that an assertion is passing for the wrong reason.

### Two things that were already right

`burn()` joins `WHERE t.client_id = c.id`, so internal hours can never count
against a retainer. No change was needed and none was made.

`recentForPanel`'s recent list filters `client_id IS NOT NULL`. That stays:
"what was I last working on" is a question about clients, and the non-client
kinds sit below it in the panel.

### Two things that were not

`running()` and `entries()` both used an **inner** join to `clients`, so an
internal entry disappeared from the timer and from the Time section's list.
Both are `LEFT JOIN` now. `entryLabel()` gives the row a name when there is no
client.

And a parameter index: `updateEntry`'s ownership guard was `AND user_id = $6`,
and `kind` took `$6`. Left alone that compares `user_id` to a kind string and
lets anyone edit anyone's hours, undoing the fix in `69854f7`. It is `$7` now,
with a comment saying why, and a test that fails if it moves back.

## A borrowed tenant lapses after two hours (2 Jan 2027)

The session cookie lasts 24 hours. An act-as claim now lasts 2, carried as
`act_as_exp` in the token and checked by `actAsLive()` in `src/authToken.js`.
A lapsed claim takes exactly the path a revoked one already took: back to the
admin's own tenant, no error. Daniel chose the two hours on 2 January.

Why it matters: a browser left open overnight would wake up still inside a
licensee's tenant, and the next thing typed into it would be filed against
their data. Being inside someone else's tenant should always be a deliberate,
recent act.

### Two suites that drifted, and what fixed them

Both failures were the guard working, and both had the same cause: **a test
that keeps its own copy of something production defines.**

`tests/platform-act-as.db.test.js` hand-rolled `jwt.sign({..., act_as})`. The
moment the real claim gained a field, every act-as assertion went red at once,
because the middleware read a deadline-less claim as lapsed. It mints through
`issueToken` now, so it cannot disagree with production about what a claim
contains.

`tests/time-tracking.db.test.js` builds its own schema by hand and reads
`268_time_tracking.sql` from disk — deliberately, so the constraints under test
are the real ones. It read only 268, so migration 283's `kind` column was
missing and the suite threw. It reads 283 too now, and its hand-built schema
gained the `organisations` table and `clients.organisation_id` that 283
references. A note: running that suite against a database DROPS and rebuilds
those tables, so do not point it at one you still want.

A third, in the same family: `tests/time-tracking.test.js` (the stubbed suite,
not the db one) rebuilt an inserted row from `params[0..3]` by position.
Adding `kind` as the second column shifted `user_id` and `minutes` along, and
two assertions began reading a user id as a duration — it reported
`1.5 hours is 90 minutes u1`. The stub now parses the statement's own column
list and maps `$N` placeholders onto it, splitting the VALUES list on top-level
commas so `COALESCE(...)` survives. The next column added costs nothing there.

**The pattern across all three: a test that keeps its own copy of a shape
production owns will drift, and it fails late, loudly, and somewhere
misleading.** Mint through the real function, read the real migration, parse
the real column list.

The time-tracking work also surfaced something real: **the service never sets
`organisation_id` explicitly.** Every tenant-scoped INSERT takes it from the column default,
which reads `app.organisation_id`. In production `requestContext` sets that per
request. A suite with no request has to set it itself, on the database, or the
service's own inserts fail the NOT NULL — again, the constraint working.

### One assertion that does not prove what it looks like

`act-as-expiry.test.js` asserts that a legacy claim with no `act_as_exp` reads
as lapsed. **Deleting the explicit guard in `actAsLive` leaves it green**,
because `Number(undefined) * 1000` is `NaN` and `NaN > now` is already false.
The assertion pins the behaviour, not the guard. The guard stays anyway: an
authorisation decision resting on NaN comparison semantics is not a property
anyone should have to rediscover. Both the test and the function say so.

### And a CI rule worth remembering

A new non-`.db` suite needs a `node tests/<name>.test.js` step in
`.github/workflows/platform-checks.yml` or the suite-coverage guard fails the
build. `.db.test.js` files and frontend `tests/*.test.mjs` are auto-discovered
and need nothing. Check with:

```bash
for t in tests/*.test.js; do case "$t" in *.db.test.js) continue;; esac
  grep -q "node $t" ../../../.github/workflows/platform-checks.yml || echo "MISSING: $t"; done
```

## The act-as band, and the six rules that size against the window (2 Jan 2027)

A platform admin's tenant picker is a **36px band fixed at y=0**, not a row in
the nav. The nav scrolls, collapses to icons, and is hidden on the focus
screens; a state whose cost is writing into someone else's data cannot live
somewhere it can be scrolled away.

At home it is `--surface-raised` with dark text and says "Platform admin".
While a tenant is borrowed it flips to `--text` with white text. Measured in
the drive: **17.40:1** for its own text, background luminance **0.010**. A tint
measures 1.51:1, below the 3:1 WCAG asks of a meaningful non-text boundary, so
it would read as decoration.

### `--act-as-h`, and why it is set from JavaScript

`0px` normally, `36px` while the band renders. `ActAsBand` sets it on
`document.documentElement`, the same way `ClientTopBar` publishes
`--client-topbar-w`, so the band's height and the space reserved for it cannot
disagree and every rule sees it wherever it sits in the DOM.

**Six rules read it, and five fail silently without it.** The ux-critic report
named four; two more turned up by grepping for full-height and fixed-top rules:

| rule | without the variable |
|---|---|
| `.app-shell` padding-top | content starts under the band |
| `.app-nav` top + height | **900px nav in a 900px window**, overflows by 36 |
| `.section-panel` top + height | same, on every screen that has one |
| `.app-main.is-focus` height | the focus screen scrolls by 36px |
| `.client-topbar` top | **covered by 18px: search and the timer are inside the band** |
| `.client-switcher` top | same |

Measured by falsifying, not asserted. Reverting the `.client-topbar` rule put
the bar at y=18 under a band ending at 36, with **all six of its controls
covered**; reverting the nav rule gave `nav 900px, window 900px`. This is the
identical failure to the Studio export button in December, and again nothing
threw. `drive-actas.mjs` intersects the band against every `button, a, input`
inside the fixed bar, and asserts the bar moves down by exactly 36px and no
more. Drives are auto-discovered by `for f in drive-*.mjs`, so it needed no CI
wiring; `tests/drives-portable.test.js` and `tests/drive-fixtures.test.js`
police it and both pass.

### Three hazards the band had to deal with

1. **Every tab switches at once.** The claim rides an httpOnly cookie on
   `path: '/'`, so switching tenant in one tab switches them all while they
   keep their stale band. The switch writes `actAsTenant` to `localStorage`
   and other tabs reload on the `storage` event. A reload beats a band that
   lies.
2. **`lastClientPath` was one global key.** After acting as a licensee,
   October's own Workspace row and global search pointed at the licensee's
   client id (`Layout.jsx`, written at :83, read at :94 and passed to
   `GlobalSearch` at :522). RLS refused it, so it showed as an empty screen
   rather than as their data, but the id had crossed over and the next borrowed
   tenant would have inherited it. Keyed `lastClientPath:<acting_as|home>` now.
   `/me` does not send `organisation_id`, so `'home'` is the deliberate key for
   the admin's own tenant, not a fallback that happens to work.
3. **The claim lapses mid-session.** The band counts down and reloads when it
   passes, so a lapsed session lands at home rather than on a screen whose data
   it can no longer read.

The stub grew two cookie roles alongside `stubrole=client`: `platform` (admin
at home) and `actas` (admin inside Caro, with a deadline 94 minutes out so the
countdown renders something real).

### The uiPrefs leak: reported, then measured, then fixed

`routes/uiPrefs.js` read and wrote the user's own `ui_prefs` through
`db.query`. `users` is tenant-scoped, so while a platform admin acts as a
licensee the statement is keyed on the admin's id but scoped to the licensee's
tenant.

Measured as a plain role: **1 row at home, 0 while acting as.** The read lost
the admin's type scale; the UPDATE reported success and changed nothing. Both
go through `identityQuery` now — a person's own account record is a "who is
this" question, and it is keyed on the authenticated id, so it reads one row.

`tests/tenant-scoped-reads.test.js` guards it **at source level on purpose**: a
`.db` suite cannot prove it, because the harness connects as a superuser and
the wrong connection passes there exactly like the right one. It also sweeps
`src/` for any other `db.query` against `users` keyed on `WHERE id = $1`, and
carries a third assertion proving the sweep can actually match a violation, so
it cannot pass by finding nothing it understands. Falsified: putting the read
back on `db.query` fails both.

While fixing it, a **false invariant in `src/db.js`** came out. Its comment said
`grep -rn identityQuery src/` "should stay in single figures". It was 23. The
number was not something anyone was holding to, and a false invariant is worse
than none: the next person either ignores the whole comment or loses a session
honouring it. It now says to judge each hit by what it reads.

## The db-tests job gives a suite four variables, and your shell gives it seven (2 Jan 2027)

`tenant-settings-save.db.test.js` passed here and failed in CI, and the shape
of the failure is worth knowing because it does not look like a missing
variable. Assertions 1, 2, 5 and 8 failed; 3, 4, 6 and 7 passed. That reads
like a tenancy bug, because the positive assertions ("the key lands under this
tenant", "the tenant reads it back") were the ones down, while the negative
ones ("not in platform_settings", "not in process.env", "the other tenant
reads null") were green. A 500 satisfies every negative assertion.

The cause: the `db-tests` job sets `DB_HOST`, `DB_PORT`, `DB_USER` and
`DB_PASSWORD`, and nothing else. No `ENCRYPTION_KEY`. `setOrgSetting` encrypts,
`encryption.js` throws `ENCRYPTION_KEY not set`, the route returns 500. Four
suites already knew this and open with

```js
process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY
  || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
```

so the convention was there to follow. Any db suite that encrypts, signs a
token, or builds a link needs its own default for `ENCRYPTION_KEY`,
`JWT_SECRET` or `PLATFORM_URL`.

What actually hid it was the local run, not the test. The instructions in this
guide for running the plain suites export all three, and that export leaks into
the db runner in the same shell, so the suite found a key here and not there.
`tests/run-db-tests.sh` now `unset`s those three before the loop, which makes a
local run match the job. If a suite starts failing locally after this, it is
missing a default, not broken.

The general lesson, which has now cost two sessions: when a suite passes here
and fails in CI, compare the two ENVIRONMENTS before reading the diff. The
runner swallows a suite's output, so the useful move is to reproduce the job's
variables exactly (`env -u ENCRYPTION_KEY -u JWT_SECRET -u PLATFORM_URL ...`)
and then run the suite file directly to see the real error.

## A migration cannot write its own backfill under FORCE (2 Jan 2027)

This cost a half-applied production deploy and two failed migrations. Read it
before writing any migration that touches data.

`deploy.sh` creates the app role as the **owner** of every table and not a
superuser. Migration 275 sets `FORCE ROW LEVEL SECURITY`, and FORCE is exactly
the flag that stops an owner bypassing its own policies. Every policy reads
`app.organisation_id`. `migrations/run.js` never set it.

So **from 275 onward, an `UPDATE` inside a migration matched nothing.** Not an
error. Not a warning. A report of zero rows changed, which on an empty test
database is indistinguishable from a backfill with nothing to do.

Migration 278 applied cleanly on production and left
`outreach_contacts.organisation_id` NULL across 20,335 rows. 279 then died on
`contains null values`, at step 2 of `update.sh`'s 8, so the backend was never
restarted and the old code went on querying a database that now answered every
question with zero rows. 283 failed identically on `time_entries`, and 284
would have been third.

Measured as a non-superuser owner, on a FORCEd table of two rows with no
tenant set:

| | |
|---|---|
| plain `SELECT` | sees 0 of 2 |
| `SET row_security = off` | **ERROR**, hinting at `NO FORCE` |
| `ALTER TABLE ... NO FORCE` | sees 2 of 2 |

`row_security = off` only helps a role with `BYPASSRLS`, and granting that to
the app role would defeat the whole model, since the app connects as the same
role. `NO FORCE` is the only route, and Postgres's own hint says so.

`run.js` now lifts FORCE on whatever is forced, applies the migration, and
restores exactly that list, inside the migration's existing transaction so a
rollback restores FORCE too.

**The part worth internalising.** This guide already recorded that a superuser
bypasses FORCE, complete with the measured table. I wrote that, and then ran
every migration as `postgres` anyway, because that is what the `.db` harness
does and what the local recipe in this guide does. Knowing a fact and testing
in the environment where it matters are different things. When a claim depends
on *who is connecting*, test it as that role:

```bash
psql -h 127.0.0.1 -U postgres -d <db> -q <<'SQL'
CREATE ROLE appowner LOGIN PASSWORD 'appowner';   -- not a superuser
GRANT ALL ON SCHEMA public TO appowner;
ALTER SCHEMA public OWNER TO appowner;
SQL
# extensions first, as a superuser, the way deploy.sh does
psql -h 127.0.0.1 -U postgres -d <db> -q -c 'CREATE EXTENSION IF NOT EXISTS "uuid-ossp";' -c 'CREATE EXTENSION IF NOT EXISTS pg_trgm;'
DB_USER=appowner DB_PASSWORD=appowner DB_NAME=<db> node migrations/run.js
```

`tests/migration-owner-rls.db.test.js` now does this automatically, and its
first assertion checks the bug still reproduces, so it fails loudly rather than
passing vacuously if the database stops matching production.

**Recovering a box stuck mid-migration.** Lift FORCE across the database as
`postgres`, recording the list in a table; run `update.sh`; restore from that
list; then check for stragglers. The null report is one statement:

```sql
SELECT * FROM (
  SELECT c.table_name,
         (xpath('/row/c/text()',
                query_to_xml(format('SELECT count(*) AS c FROM public.%I WHERE organisation_id IS NULL',
                                    c.table_name), false, true, '')))[1]::text::bigint AS null_rows
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_name = c.table_name AND t.table_schema = c.table_schema
   WHERE c.table_schema = 'public' AND c.column_name = 'organisation_id'
     AND t.table_type = 'BASE TABLE'
) q WHERE null_rows > 0 ORDER BY null_rows DESC;
```

## Four names for one product, and which ones are wrong (2 Jan 2027)

Five weeks after the rename, production still showed a licensee **four** names
on one screen:

| Where | Said | Should say |
|---|---|---|
| Sidebar | Marketing Intelligence | Corbel+ |
| Browser tab | October MI | Corbel+ |
| Installed home-screen icon | October Marketing Intelligence | Corbel+ |
| Page title, every Open Graph tag | Corbel | Corbel+ |

None of it breaks a test or a build. It is only visible to a person looking at
the screen, which is exactly what a licensee is. The fourth row is the subtle
one: "Corbel" without the plus is not a survivor of the OMI rename, it is a
survivor of the *previous* decision, superseded on 1 January 2027.

**The rule, and its exception.** Anything a **person** reads says `Corbel+`.
Anything a **parser** reads stays `corbel`. The plus is illegal or unsafe in
package names, environment variables, CSS classes, database identifiers and URL
slugs. Do not "fix" a `corbel` symbol, and do not drop the plus from a string
beside it.

**Do not touch these, whatever a sweep suggests:**

- `october-marketing-intelligence` — the WordPress plugin slug. WordPress
  installs into a folder named after it and looks for `{slug}/{slug}.php`.
  Every paired site in the wild polls and self-updates by it. Renaming it
  breaks the updater on every site at once, silently.
- `dev/october-mi-wp/` — the directory the slug is built from.
- `X-OMI-*` headers — still accepted alongside `X-Corbel-*` by
  `compatHeader.js`, for the Gmail add-on pasted into Apps Script by hand.
- Comments recording that the product used to be OMI. That is history, not
  drift, and `compat-headers.test.js` is nothing but that.

`tests/product-name.test.js` guards both halves: it sweeps user-facing strings
for the stale names, checks the tab, manifest and share card, rejects a
spelled-out "Corbel Plus" or a `<sup>` plus, **and** asserts the plugin slug has
not been renamed. It strips comments before scanning, so history survives.

**Still October-branded, and a decision rather than a sweep:** the WordPress
plugin's own PHP header reads `Plugin Name: October Marketing Platform`, which
is a fifth name, and `wpPluginPackage.js` already calls the same plugin
`Corbel`. Changing the header changes what appears in the plugins list on every
client site that updates, so it needs Daniel's nod rather than an agent's.

## A mode bit is in git, not on the box (2 Jan 2027)

Daniel ran `./update.sh` on production and got `Permission denied`. The obvious
fix is `chmod +x` on the server. It is the wrong fix, and it reverts itself.

`update.sh` ends with `git reset --hard origin/main`. That sets every tracked
file's mode from the repository. Both `update.sh` and `deploy.sh` were committed
`100644`, so the execute bit was never there to lose, and a `chmod +x` on the box
survives exactly until the next deploy. The error then comes back looking new.
`backend/tests/run-db-tests.sh` is `100755`, so these two were the odd ones out,
not a convention.

**Fixing it has its own trap, which cost two pushes.** `git update-index
--chmod=+x` sets the mode in the *index*, and `git ls-files -s` then reports
`100755`, which looks like success. But `core.fileMode` is true here, so
`git add` stages the file's real filesystem mode — and a later `git add` in the
same commit read the still-`rw-r--r--` files and put `100644` straight back.
The index said fixed, the commit carried broken, and only CI could tell, because
CI checks out the tree and never sees an index.

So: **`chmod +x` the file, then add.** To verify, read the tree, not the index:

```
git ls-tree HEAD dev/platform/update.sh dev/platform/deploy.sh
```

Guarded in `tests/nginx-hosts.test.js` assertion 6, which requires `100755` in
git *and* the execute bit on disk, so the half-fixed state fails locally rather
than two pushes later.

## Substring where a structure was meant (2 Jan 2027)

Three separate faults in one afternoon, all the same shape. Worth naming,
because each looked like an unrelated bug:

| Guard | Matched | Should have matched |
|---|---|---|
| `product-name.test.js` (assertion 7, earlier) | `<rect>` attributes, after the mark became polygons | the `points` list |
| `deploy-visibility.test.js` | the first `location /` in the nginx file | the SPA's, inside the TLS block |
| `deploy-visibility.test.js` | `root.includes('Content-Security-Policy')` | `^\s*add_header Content-Security-Policy\s` |
| `nginx-hosts.test.js` (assertion 6) | the git index | the committed tree, and the disk mode |

The CSP one is the instructive one. The check had been unfalsifiable for some
time: the comment directly above the directive explains what the policy is for,
in those same words, so deleting the real `add_header` line left the guard green.
The live site could have lost its CSP entirely and nothing would have said a word.
Found only by deleting the directive to prove the guard still worked after an
unrelated fix, which is the argument for falsifying a guard you did not write.

The `location /` one is worse than a missed catch: it *reported something false*.
A one-line `location / { return 301 ...; }` added for `corbel.plus` sat above the
SPA's block, and the pattern needed a closing `\n    }` so it ran straight past
the one-liner and returned a span that was not the SPA block. The guard then
announced that `index.html` had lost its `no-cache` header and its CSP, neither
of which had been touched. A wrong guard is worse than no guard, because it
sends you to inspect the thing that is fine.

**When you write a guard, ask what it would match if the file were restructured
rather than edited.** A rect becoming a polygon, a second server block appearing,
a comment repeating the directive's own words: each of those passed.

## corbel.plus, and why the cutover is in phases (2 Jan 2027)

Daniel pointed `corbel.plus` at the box's IP before any code changed, which is
the right order: DNS has to resolve before certbot can prove the host.

**`platform.octobercomms.com` must keep serving, not redirect.** Every WordPress
plugin in the wild pairs through `OCTOBERMI_PLATFORM_URL`. Redirecting the old
host would break pairing on every client site at once, with nothing in any log
to say why. So `corbel.plus` redirects *to* `platform.octobercomms.com` for now,
not the other way round.

**Why certbot changed from `--nginx` to `certonly --webroot`.** The `--nginx`
plugin rewrites the config it finds, which fights `update.sh`, and that matters
more than it sounds: `update.sh` syncs `nginx/platform.conf` over
`/etc/nginx/sites-available/`, runs `nginx -t`, and **restores the backup and
warns on failure**. So a 443 block naming a certificate that does not exist yet
does not fail loudly. It rolls back the *entire* config, including whatever else
that deploy changed.

That is the whole reason the cutover is staged:

1. Port-80 blocks for all three hostnames, each with an ACME location rooted at
   `/var/www/certbot`. No 443 block for `corbel.plus` yet.
2. Deploy, then issue the certificate.
3. Only then add the 443 block, together with its entry in the test's `ISSUED`
   list.

`tests/nginx-hosts.test.js` pins the invariant: no 443 block may name a
certificate for a host not in `ISSUED`. That is what stops step 3 landing before
step 2.

**Two things worth knowing when testing nginx in this container.** It has real
nginx 1.24, so `nginx -t` against the actual config works, with certificate and
root paths redirected to a temporary tree. And when the ACME probe 403s, read
`error.log` before touching the config: the first run failed because the
scratchpad's parents are `drwx------ root`, so the `www-data` worker could not
traverse in. `namei -l` shows it in one line. The config was never at fault.

## A change to update.sh itself lands one deploy late (2 Jan 2027)

The guide already says the deploy lives inside `main()` so that `git reset --hard`
cannot corrupt the script while bash reads it by byte offset. The consequence was
not written down, and it cost a cutover step:

**bash parses the whole file before executing any of it.** `main()` is parsed at
invocation, then `git reset --hard origin/main` (line 30, *inside* main) replaces
the file on disk, then the rest of the already-parsed `main()` runs. So the body
that executes on any given deploy is the body from *before* that deploy's pull.

A change to `update.sh` therefore does nothing on the deploy that merges it. It
takes effect on the next one.

This bit when `mkdir -p /var/www/certbot` was added ahead of the nginx sync
(line 126). The merge deployed green, nginx picked up the new `platform.conf`
(the sync reads the file from disk *after* the reset, so config changes do land
immediately), but the webroot was never created, because that line was in the
new body and the old body was running. `nginx -t` passes happily with a `root`
pointing at a directory that does not exist, so nothing complained.

**So when a deploy step is added to `update.sh`, run that step by hand once on
the box as well.** Config and code that `update.sh` merely *reads* land on the
same deploy. Changes to `update.sh`'s own instructions do not.

## The corbel.plus cutover, and what it cost to learn (2 Jan 2027)

corbel.plus and www.corbel.plus are served by the same nginx block as
platform.octobercomms.com, on one certificate covering all three. Verified on
the box:

    subject=CN = platform.octobercomms.com
    X509v3 Subject Alternative Name:
        DNS:corbel.plus, DNS:platform.octobercomms.com, DNS:www.corbel.plus

platform.octobercomms.com SERVES, it does not redirect. Every WordPress plugin
in the wild pairs through OCTOBERMI_PLATFORM_URL, and so does the Shopify app
(`OMI_PLATFORM_BASE_URL`, defaulting to that host). It is a live integration
endpoint, not an alias awaiting retirement.

### `certbot certonly --expand` can silently do nothing

Adding the two names appeared to fail:

    Certificate not yet due for renewal; no action taken.

The certificate had in fact already been expanded, so certbot was right.
`--expand` is not a force: it widens the name set when certbot decides to
issue, and a certificate with 89 days left is not due. Worse, certbot stores
the original issuance flags in
`/etc/letsencrypt/renewal/<name>.conf` and replays them, so a lineage first
issued with `--keep-until-expiring` carries that flag into every later run.

**Read `certbot certificates` before reaching for `--force-renewal`.** It
prints the name set per lineage, which answers "did the expand happen" in one
command. Forcing would have spent one of Let's Encrypt's five weekly
duplicate-certificate allowances to reissue a correct certificate.

Prove what nginx actually serves for a hostname, without DNS or a browser:

    echo | openssl s_client -connect 127.0.0.1:443 -servername corbel.plus 2>/dev/null \
      | openssl x509 -noout -subject -ext subjectAltName -enddate

That is the only check that distinguishes "the certificate on disk is right"
from "the running nginx is serving it" — a reload can be missing.

### An unclaimed TLS hostname lands on whatever holds default_server

Before the 443 block named corbel.plus, loading it showed the Shopify
connector's install page, headed "Corbel". Nothing was misrouted: nginx hands
an unmatched TLS hostname to the default server, which on this box is the
Shopify app's own site config, outside this repository. `platform.conf`
declares no `default_server`.

With the wildcard `*.corbel.plus` A record, **every** unmatched subdomain still
reaches that app. Making our block the default is the candidate fix, but two
sites both declaring `default_server` on 443 stop nginx starting, so check
`/etc/nginx/sites-enabled/` first.

### Two certificates on this box are expired

    omi.octobercomms.com          expired 2026-09-07
    shopify-app.octobercomms.com  expired 2026-09-07

The second is why a browser struck through `https` on that fall-through page:
the certificate behind that app has been dead since September, independently of
the name mismatch. The first is the pre-rename hostname and wants removing
rather than renewing. Neither is monitored; nothing alerted on either.

There is also a redundant standalone `corbel.plus` lineage. Our block reads the
platform one. `certbot certificates` shows both, so check which the config
names before assuming.

### One server block, not two

The TLS block is ~200 lines of upload ceilings, proxy timeouts and streaming
settings, nearly all carrying the comment explaining the outage each prevents.
A second block for a new hostname forks all of it, and the fork is invisible
until the copy someone forgot is the one serving. Adding a hostname is a word
on `server_name` plus a `-d` in deploy.sh's certbot call.

`nginx-hosts.test.js` assertion 4 enforces the pair: it reads the covered names
from deploy.sh's own certbot invocation and fails if any `server_name` on a 443
block is not among them. It replaced a weaker check that compared only the
certificate's *name* against a hand-kept list, which passed the moment one
block served three hostnames and never asked whether the certificate covered
them.

## A check whose output contains the value it checks proves nothing (2 Jan 2027)

The chat transport rewrites bare hostnames as markdown links in both
directions. A command block containing `www.corbel.plus` can arrive in Daniel's
terminal as `[www.corbel.plus](https://www.corbel.plus)`, which is how a
mangled value first got into `.env`. That part is well known by now.

The part that cost an hour is the reverse. Output containing a bare hostname is
rendered as a link in what the agent reads back. So `grep TLS_MONITOR .env`
shows a markdown link whether the file holds one or not, and **a check whose
output contains the value being checked cannot distinguish a broken value from
a broken display.** Three rounds were spent "fixing" a file that had been
correct since the first `sed`, and the explanation given each time was wrong.

Check by fingerprint instead, so the value never appears in the output:

```bash
node -e "const h=(require('dotenv').config(),require('./src/services/tlsMonitor').hostsFromEnv()); console.log('count:',h.length,' longest:',Math.max(...h.map(s=>s.length)),' brackets:',h.some(s=>/[\[\]()]/.test(s)))"
```

Clean reads `count: 3  longest: 25  brackets: false`. Mangled reads
`longest: 42  brackets: true`. Counts, lengths and booleans survive the
transport; the strings themselves do not.

## A comment that explains an ordering does not enforce it (2 Jan 2027)

The dependency audit has to be the last step of the `backend` job: a plain `run:`
step that fails makes Actions skip everything after it, and that step fails
permanently on an upstream problem. It was moved to the end once. Then it was
moved again, and the first copy was never removed, so the job carried two
identical audit steps with the long comment explaining why it must be last
sitting **between** them.

That comment ends "Adding a step after this one puts it back behind the same
wall, so add it above instead." Followed literally, it would have put the new
step directly after the first copy, which is exactly the position it warns
about. Both copies read correctly in isolation, which is why six sessions of
reading the file did not catch it; what caught it was a job summary showing
step 194 failed and step 195 skipped with the same name.

The guard is now two lines inside the existing `Every suite in tests/ is
actually run above` step: the audit must appear exactly once, and no `- name:`
step may follow it inside the job. Both were falsified before being trusted.

The general rule, which has now cost time twice in this repo: **when a comment
asserts an invariant about the file it sits in, something should check the
invariant.** Prose describing an ordering is not an ordering, in the same way
the tenancy section's "All converted as of 1 Jan 2027" was not a conversion.

## Look for the mechanism before building one (2 Jan 2027)

Fixing the public-route outage above, the first move was a new migration, a new
`db.tokenQuery()` escape, a new `utils/publicToken.js` with a six-entry
table of token sources, and five routers rewired. It worked. It was then
deleted unused, because `src/tenantScope.js` had held `runForToken` since
1 January and ten of the eleven public routers already called it.

Worse, the parallel version was broader than the problem: it added
`FOR SELECT` escape policies to nine tables. Measurement afterwards showed
**eight of those nine needed nothing at all** — their policies read
`client_id IN (SELECT id FROM clients)`, and opening `clients` opens the whole
chain behind it. The real fix was one policy, on `proposals`, the single table
whose policy compares `app.organisation_id` directly and so chains to nothing.

Two habits would have caught it before the code:

- `grep -rln tenantScope src/routes/` before writing a tenancy helper. It
  returns eleven files. The one absence in that list *is* the bug, and it
  points straight at the fix rather than away from it.
- Verify each policy you are about to add is load-bearing by dropping it and
  re-measuring. Eight of nine were not. The one that was stayed.

A bug that reproduces does not license a design. Reproduce it, then find out
what already exists to handle it.
