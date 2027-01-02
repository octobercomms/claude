# Tender Agent — stack, discovery & build status

A background agent that finds public-sector tenders matching October's niche
(arts/culture/design/heritage/destination **PR & communications** work),
deduplicates and normalises them, then (later phases) scores, briefs, emails and
drafts. Build brief: the Corbel Tender Agent brief (18 Aug 2026).

---

## 0. Discovery (brief §0) — the brief assumed Next.js; Corbel is not

The brief was written stack-agnostic but defaulted to a Next.js/Prisma/Vercel
world. Corbel is different, so everything is translated onto its real stack:

| # | Brief asks | Corbel reality (what we build on) |
|---|------------|--------------------------------|
| 1 | Next.js version / router / TS | **Not Next.js.** Node + **Express** (CommonJS) backend, **React 18 + Vite** frontend. Hosted on a Hetzner VPS (PM2 + nginx), SSH auto-deploy on merge to `main`. |
| 2 | Prisma / Drizzle / Mongoose | **None** — raw **`pg` Pool** + numbered, forward-only SQL migrations (`backend/migrations/NNN_*.sql`). Data model = `144_tender_agent.sql`. |
| 3 | Auth / tenancy | JWT httpOnly cookie; multi-tenant per client. The tender agent is **org-level** (October bids for itself) → agency-staff only (`authenticate` + `agencyOnly`, blocking the read-only `client` role), no `client_id`. |
| 4 | Existing email | **nodemailer** via `services/emailService.js`. Reuse for the Phase-2 digest. |
| 5 | LLM client | `@anthropic-ai/sdk` via `services/claude.js` `callClaude({feature})`, routed per-feature by `aiModels.js`. Phase-2 scoring/drafting register as features (`tender_score`, `tender_draft`) rather than hardcoding model IDs. |
| 6 | Job runner (brief §15 Q1) | **In-process node-cron** (`services/scheduler.js`, `TZ=Europe/London`). **Not** Vercel Cron. |

## Product decisions (brief §15, from Daniel)

- **Markets, day one:** UK + Canada + EU + US (all four).
- **Minimum contract value:** no hard minimum — surface everything that fits the
  niche, sorted by value; value-less notices come through flagged.
- **`watch`-tier (score 50–74):** in-app list only, not in the email.

---

## Data model (Phase 1)

`migrations/144_tender_agent.sql`:

- **`tender_sources`** — one row per feed/endpoint (`kind` rss|api|scrape,
  `market`, `endpoint`, `config` JSONB, `enabled`, `last_polled_at`,
  `last_status`). Seeded with the four sources below.
- **`tender_notices`** — one row per notice, **UNIQUE (source_id, external_ref)**.
  `content_hash` over title+description+closing date distinguishes a genuine
  amendment (re-score later) from an identical re-publish (skip). `closing_at`
  is a real timestamp or NULL; NULL + `needs_manual_check = true` means "deadline
  couldn't be parsed — a human should look", never a guess.

Later phases add `tender_scores`, `tender_briefs`, `opportunities`,
`bid_documents`, `tender_chat_messages`, `org_profile`, `profile_facts`,
`rejected_notices`, `tender_llm_usage` (brief §4).

## Sources

| Source | Market | Access | Status |
|--------|--------|--------|--------|
| Find a Tender (UK) | UK-wide (all portals' above-threshold + UK4) | Official OCDS API firehose (`ocdsReleasePackages?stages=tender&updatedFrom=…`), paged to `links.next` exhaustion + filtered locally | **Live** |
| Contracts Finder (UK) | England (+ below-threshold) | Official OCDS API keyword search (`OCDS/Search?keyword=…`), filtered locally | **Live** |
| Public Contracts Scotland | Scotland | OCDS API `/v1/Notices?dateFrom=mm-yyyy&outputType=0`, filtered locally | **Live** |
| Sell2Wales | Wales | OCDS API `/v1/Notices?dateFrom=mm-yyyy&outputType=0&locale=2057`, filtered locally | **Live** |
| D3 Tenders | UK mirror | (retired — JS SPA search can't be scraped; superseded by the official APIs) | Off |

All UK portals D3 aggregated are now covered directly by their own official OCDS
APIs. `sources/ukPortals.js` handles all four: Find a Tender + Contracts Finder
(GOV.UK) and Public Contracts Scotland + Sell2Wales (same Scottish Government
`/v1/Notices` API — `windowParam:'dateFrom'`, `windowFormat:'dd-mm-yyyy'`).

**Windowed paging.** When the endpoint filters server-side by an update/date
window (`updatedFrom` for Find a Tender, `dateFrom` for PCS/Sell2Wales) the
adapter trusts that window and pages `links.next` to exhaustion (up to
`maxPages`) — it does **not** early-stop on `release.date`, because a notice
updated inside the window can carry an older publication date and would wrongly
truncate the feed (this was hiding the Venice Biennale notice). If a windowed
call returns nothing (a portal that rejects our date format), the adapter falls
back to the unwindowed `/v1/Notices` batch so a daily poll still gets the
current open notices.
| **Web search (Claude)** | Global (UK+CA+EU+US) | Anthropic `web_search` tool — Claude searches the open web + portal pages and returns open notices as JSON | **Live** |
| TED | EU | v3 notices search API by CPV | **Live** (field names to confirm against the live API on first deploy) |
| CanadaBuys | Canada | Official open-data CSV (`openTenderNotice…csv`), parsed + filtered locally | **Live** |
| SAM.gov | US | Opportunities API (needs free `SAM_API_KEY`) | Adapter built, **disabled**; low-yield per the 17 Aug scan |

**Provenance ("how it found this").** Each web-search notice carries a
`source_url` — the page Claude actually retrieved to find it — captured from the
`web_search`/`web_fetch` tool-result blocks and kept only if the model's reported
source is one Claude really retrieved (or on the same host), so it can't be a
fabricated link. The `url` column stays the official notice page (never an
aggregator; null when unverified). The row links `url` → else `source_url`
("where Claude found this") → else a title+buyer web search, so it's never a
dead end and always traceable.

**Recall (per-market + page-fetch).** `webSearch.js` runs one focused pass per
market (UK/CA/EU/US), each with its own budget, the named portals, and concrete
below-threshold example patterns. Each pass uses **`web_fetch`** to read the
portal search-result pages directly (e.g. Find a Tender / Contracts Finder /
Public Contracts Scotland keyword search) — so it extracts *every* current notice
including the small ones that rank too low for general web search — **plus**
`web_search` to widen coverage. If `web_fetch` isn't enabled on the account the
call falls back to search-only. `external_ref` is the notice host+path (+ a
recognised id query param) so re-runs dedupe.

**Why web search matters (the below-threshold gap).** UK procurement only *requires* UK-wide publication above a value threshold (~£214k for services). The small jobs October wants — a £20k Venice Biennale PR brief, a River Tweed brand project — are **below threshold**, so the tidy OCDS API feeds either omit them or hide them behind a low-value flag; the direct API adapters therefore can't see them (and some portals block/cap our server-side fetch). `sources/webSearch.js` closes that gap the way a person does: Claude uses the `web_search` tool (the same capability `services/claude.js` `researchBriefing` already uses) to search portals + the open web, read the notice pages, and return open opportunities as JSON — small ones included. The search runs at Anthropic's end, so it isn't subject to the portal firewalls. Results flow through the same normalise → classify → dedupe → store → email pipeline; `external_ref` is the notice's host+path so re-runs dedupe. Cost is logged as the `tender_web_search` feature.

**D3 ingest = keyword search, not category RSS.** `sources/d3.js` defaults to
`fetchSearch`: for each of ~14 PR/comms/creative service terms it GETs D3's
search results and harvests every `/contract/` link (robust to SERP markup),
dedupes the OCIDs, and enriches each via `/contract/{OCID}.json`. This pulls
exactly the notices we want — current and still-open historical (the broad
category RSS feeds only carry recent items, so notices published before we
started polling, like the Venice Biennale, were missed). Legacy RSS is kept
behind `config.mode = 'rss'`.

All fetches go through `services/tender/http.js`: descriptive user agent, ≥1
request/second per host, exponential backoff, public records only (never a login
or paywall) — the brief's guardrails, enforced in one place. Enable a disabled
source by flipping `tender_sources.enabled`.

## Ingest (Phase 1)

`services/tender/ingest.js` → `run()`:
1. For each enabled source, resolve its adapter (`config.resolveAdapter`) and
   `fetch()` → normalised notices.
2. Per notice: **drop if already closed** (`closing_at` in the past — the brief's
   hard rule); else upsert on `(source_id, external_ref)` — insert new, update on
   changed `content_hash`, skip on identical.
3. Record `last_polled_at` + a `last_status` line per source; return a run
   summary (scanned / relevant / inserted / updated / skipped / expired per
   source). `last_status` reads e.g. `ok: 58 scanned, 0 relevant — 0 new, …` so
   a working-but-quiet feed (many scanned, none in the niche) is distinguishable
   from a broken one (nothing fetched). Adapters report the raw pre-filter count
   via `stats.scanned`.

- **Cron:** daily at 06:30 (`services/scheduler.js`). We poll daily even though
  the digest is twice weekly, so a mid-week notice with a short window isn't
  missed.
- **Manual run:** `POST /api/tender/ingest/run` (optionally `{ source_id }`).
- **Admin API:** `GET /api/tender/sources`, `GET /api/tender/notices`
  (filters: `market`, `upcoming`, `needs_check`, `limit`/`offset`).
- **UI:** Settings → Templates & tools → **Tenders** (next to Leads —
  org-level, agency-staff only). `components/TendersPanel.jsx`: source feeds +
  last-poll status + "Run scan now"; the open notices with a relevance selector
  (Creative-sector PR / All PR-comms / Everything) and market filter; per-notice
  **Dismiss** (hides it for good) and **Start with Claude**; an **Email alerts**
  block; and a **SAM.gov key** field. Also reachable at `/tenders`.
- **Add by URL:** `POST /notices/add-url { url }` — the guaranteed path for a
  notice you already found (esp. small below-threshold ones web search can miss).
  `services/tender/addByUrl.js` has Claude read the page (Anthropic-side
  `web_fetch`, with a server-fetch + text-parse fallback), extract
  title/buyer/country/closing/value, and upsert it under the `Added by URL`
  source (migration 154; `enabled=false` so ingest never polls it). Surfaced as a
  paste box in the Tenders panel.
- **Dismiss:** `POST /notices/:id/dismiss` sets `tender_notices.dismissed`;
  `GET /notices` hides dismissed by default, and the digest never emails them.
- **Bid workspace (Start / Continue with Claude):** a persistent per-tender page
  at `/tenders/:id` (`pages/TenderWorkspacePage.jsx`) — not a modal. The list
  button reads **Continue with Claude** once there's history (`has_chat` on
  `GET /notices`). `services/tender/chat.js` judges fit, runs the go/no-go test,
  plans the bid and **produces the deliverables** (capability statement, draft
  responses, cover letter) in markdown. It grounds on: the notice, uploaded
  **files** (`tender_bid_files`, disk under `uploads/tenders/<id>/` — PDFs +
  images read natively, text inlined) and the shared **October bid profile**
  (`tender_org_profile`, one row) which carries cross-bid memory, plus a digest
  of the other live notices. Any produced reply exports to **Word/PDF**
  (`chatExport`). Migration `155`. Routes: `GET|POST /notices/:id/chat`,
  `GET /notices/:id/chat/:mid/export?format=docx|pdf`, `GET /notices/:id`,
  `GET|PUT /profile`, `GET|POST /notices/:id/files`, `GET /files/:id/download`,
  `DELETE /files/:id`.
  - **Full-width** page. **One-click deliverable generators** (go/no-go memo,
    capability statement, answers to questions, cover letter, bid plan) — each
    sends a crafted prompt through the chat so the produced document is
    downloadable like any reply. **Editable closing date** (fill in a
    "deadline?" or correct a moved deadline) via `PUT /notices/:id/closing`, in
    both the workspace header and the notices list. **Learn from this bid** —
    `POST /notices/:id/profile-suggestion` asks Claude for durable, reusable
    additions to the October profile (skipping one-off/known/invented); the lead
    accepts them via `POST /profile/append`, so the profile compounds.
- **Email alerts (auto-run digest):** `services/tender/digest.js` emails the new
  `match`-tier notices first-seen since the last digest to the address in
  `tender_settings` — run from the scheduler right after each daily scan, gated
  by a toggle. `GET|PUT /settings`, and `POST /digest/run` sends now (test).
- **US (SAM.gov):** enabled (migration 147); needs a free `SAM_API_KEY`, pasted
  in the Tenders panel (stored via `/settings/platform-keys` → `platform_settings`
  + `process.env`). Canada (CanadaBuys) is also on.

## Auto go/no-go qualifier (list-shrinker)

The feeds surface ~5 new notices/day, so the list grows unmanageable. After each
scan, `services/tender/score.js` `scoreUnscored()` runs October's go/no-go test
(grounded in the bid profile) on every not-yet-scored notice and tags it
`go` / `review` / `nogo` with a one-line reason (bounded to 60/run so the backlog
clears over a run or two; a changed notice is re-scored — ingest nulls its
verdict on a content-hash change). `GET /notices?verdict=` filters: **shortlist**
(go + review + not-yet-scored — the default working list), **go**, **nogo** (the
rejected pile, kept not deleted), **all**. Nothing is thrown away — a wrong reject
is one dropdown away. Columns `verdict` / `verdict_reason` / `verdict_at`
(migration 157).

## Relevance prefilter (brief §6 Stage 1 — shipped early)

The feeds carry the whole of CPV div 79/92, so the raw list is mostly noise
(fit-out, CCTV, resurfacing, catering, fireworks…). `services/tender/classify.js`
`prefilter(notice)` is the cheap deterministic Stage-1 pass: it needs a
comms/PR/marketing **service** term AND a **creative-sector** signal, minus an
exclusion list, and returns a tier — `match` (creative-sector PR, the default
view), `maybe` (PR/comms, sector not yet visible), or `noise`. `GET /notices`
classifies in-process and filters by `?relevance=match|comms|all`, returning
per-tier counts. Term lists live in `classify.js` for now (they move to a config
table so Daniel can tune them without a deploy). The LLM Stage-2 scorer (grounded
in the golden set) is still to come and refines the `maybe`/`match` set.

Note: buyer/value/closing columns come from the OCDS enrichment, which needs
live-feed validation on the box — until then many rows show only the RSS title
(and so land in `maybe`/`noise` when the sector lives only in the buyer name).

Adapters normalise via `services/tender/normalise.js` (content hash, date
parsing incl. ISO + RFC-822, value parsing, expired check). Keyword/CPV config in
`services/tender/config.js` (moves to a config table in Phase 2 so Daniel can
tune it without a deploy).

## Golden set

`services/tender/fixtures/golden-set.json` — the six reference cases from the
brief (3 true positives, 3 near-misses to reject). Phase 2 runs this as the
scorer regression on every prompt change; if any of the six flips, it doesn't
ship.

---

## Build order & acceptance (brief §13)

- **Phase 1 — ingest (this PR).** Poll ≥ the two D3 feeds + TED, correct
  `closing_at` on ~95% of rows, re-run produces zero duplicates. _Live-run
  acceptance validates on deploy (external feeds aren't reachable from the CI
  sandbox); the parsers are unit-checked against sample OCDS/TED payloads._
- **Phase 2 — score & brief & email.** Two-stage scoring (deterministic
  prefilter → LLM classify with the golden set as few-shot), the rewritten brief
  (brief §7), and the twice-weekly digest (brief §8; `watch` in-app only, no
  value floor).
- **Phase 3 — profile & draft.** Guided intake, document ingestion, draft
  generation with every claim traced to a `profile_facts` row.
- **Phase 4 — chat & learning.** Per-opportunity chat that writes approved
  updates back into the profile.
- **Phase 5 — verification.** Weekly self-check (ingested / rejected / pursued /
  emailed / silent sources).

## Guardrails (brief §12)

Sending email is the only outbound write (Phase 2+). The agent never submits a
tender, registers on a portal, or contacts a buyer. Respect `robots.txt` /
published access policy; rate-limit and cache; log LLM cost per call.

_Last verified: 2026-08-18 (Phase 1 ingest)._
