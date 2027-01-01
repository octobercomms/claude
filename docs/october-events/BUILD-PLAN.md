# Build plan: get the reference tenant fully native, then refine

Status: **active build scope**. Owner: Daniel. Plugin: `dev/october-events`.

The one ordered engineering backlog. It unifies the de-Jet phases
([`DE-JET-MIGRATION.md`](DE-JET-MIGRATION.md)), the capability-pack model
([`EVENT-MODEL.md`](EVENT-MODEL.md)), the field mapping and structured fields
([`FIELD-MAPPING.md`](FIELD-MAPPING.md)), the roles/access model
([`CREW-MODULE.md`](CREW-MODULE.md)), and the housekeeping build items from the
brief into a single sequence. Those docs hold the detail; this one holds the
order and the "done" line.

## Sequencing decision (build kick-off)

M0 and the M1 core (pack framework + event-details metabox + the second-tenant
base fields) are the shared spine, built first. **After M1 the build runs two
tracks in parallel** (owner decision): push ADF toward the native cutover
(M2 → M4) while standing up the Concrete Communities checkout slice (brand colour
+ external-link / native checkout + section tokens + Elementor dynamic tags) for
new-client value sooner. Keep each track's PRs self-contained so the parallelism
does not muddy either.

**Status:** M0 started — `adoption_mode` and the `entitlement_tier` stub added to
Settings (read, not enforced); per-site feature flags already existed in
`Features.php`.

## The goal of this build

The reference tenant (the festival and its tours) running **natively on the
plugin, off JetEngine / Crocoblock / Elementor-for-data**, refined across a full
cycle. Not selling to others yet. The sell-to-others plumbing is scoped and
parked in [`SCOPE-GAPS.md`](SCOPE-GAPS.md); do not start it here.

Two rules hold throughout, because they are cheap now and expensive to retrofit:

- **Tenant-aware.** Every new feature keeps each entity's data self-contained.
  The reference tenant is tenant one, never baked in as the product.
- **Flag, don't fork.** Adoption mode keeps the live site untouched until each
  surface has a native replacement and the site is opted over deliberately.

---

## Master sequence

| M | Milestone | Maps to | What it unblocks | Safe on live ADF? |
|---|---|---|---|---|
| 0 | Foundation | de-Jet Phase 0 + entitlements stub | Safe toggling; nothing to retrofit later | Yes (no behaviour change) |
| 1 | Own the data | de-Jet A + B + pack framework + structured fields | A plain install can hold and edit a real event; ADF's switchers become native packs | Yes (additive; adoption mode on) |
| 2 | Front end | de-Jet C + D | Fresh install looks good with zero design; 200-event filterable archive; past-tours archive | Yes (templates ship off on Jet sites) |
| 3 | Elementor bridge | de-Jet Phase E | ADF's bespoke pages render without JetEngine, so JetEngine can actually come off | Yes (widgets load only with Elementor) |
| 4 | Cut ADF over | migrators + adoption_mode off + retirements | ADF is fully native; Check & Log Email and the staff SPA retired | The cutover itself; staged + reversible |
| 5 | Refine | Track A wins + housekeeping UX + CRM/access | The "iron out the detail" pass across a live cycle | Yes |
| 6 | Messaging completeness | transactional email/SMS gap-fill | Every money/membership/schedule/waitlist/privacy event has a message | Yes (additive templates) |
| 7 | Reporting & insight | end-of-event report + demographics + survey + pool | Organiser reads one report, surveys, keeps a volunteer pool | Yes |
| F | Self-serve forms | de-Jet Phase F | Organizer signup / edit-own-event (leans Track B) | Parallel, not required for ADF native |
| G | Ads module | de-Jet Phase G | Folds `oc-ad-manager` in; independent track | Parallel |

**Cheap festival wins ship anytime.** The Track A queue (comp flag + reporting
exclusion, end-of-event report, customer dashboard) has no dependency on this
sequence. Keep shipping it in parallel so near-term value never stalls behind the
refactor. Detail and ordering in
[`POST-FESTIVAL-ROADMAP.md`](POST-FESTIVAL-ROADMAP.md).

---

## M0 — Foundation

- de-Jet **Phase 0**: feature-flag hardening (`Features.php`, `Plugin.php::init`
  early-returns) + an explicit **`adoption_mode`** setting (auto-detected from
  JetEngine / `post_type_exists('events')`, overridable).
- **Entitlements flag (stub).** Add a per-install pack-tier/entitlement record the
  plugin can read. Read it; do not enforce. This is the single cheap hook that
  stops A2 in [`SCOPE-GAPS.md`](SCOPE-GAPS.md) becoming a retrofit.

Done when: features can be switched per install with no behavioural change on the
live site, and the entitlement record exists and is read.

---

## M1 — Own the data (the core of the build)

Three strands, built together because they share the metabox and the migrator.

### 1.1 Capability-pack framework
The mechanism behind [`EVENT-MODEL.md`](EVENT-MODEL.md). One `event` type, packs
switched on per event.
- A pack **registry** (id, label, enable-toggle meta `_oe_pack_{id}_enabled`,
  field set, conditional-reveal rules).
- Base event fields always present; pack fields reveal when the pack is on.
- Replaces ADF's ad-hoc switchers (`tickets-section-onoff`,
  `conference-page-switcher`, `exhibition-page-switcher`) with one consistent
  model, and fixes the broken conditional logic noted in FIELD-MAPPING (tickets
  and schedule wired to the wrong switch; `virtual-event` never matching).

### 1.2 Event-details metabox (de-Jet Phase B, the headline blocker)
The one thing that stops a plain install holding an event. Writes `_oe_plan_*`
(name / start / end / price / location / organizer / description) and, in
self-contained mode, becomes the source of truth. In adoption mode it is additive
and never overwrites JetEngine meta.
- Carries the **structured fields** from FIELD-MAPPING, built here so the data is
  clean from day one: **link-aware credits** (`{name, url}` per credit, including
  the new `realtor`), **availability** (Saturday / Sunday / Both / Specific,
  retiring `sat_only` / `sun_only`), and the **preset-first status badge**
  (`{text, preset}`, dropdown not raw color picker, custom color as escape hatch
  only). No pasted HTML in any field.
- **Second-tenant base fields (Concrete Communities parity).** Add the three
  fields CC/ADF already run in ACF that the single-tenant model missed: a
  **per-listing brand colour + image** (distinct from the category colour and the
  status preset; CC paints the whole page from it), a **reference number**
  (`event_number`), and a **ticketing external-link mode** on the Tickets pack
  (`ticket_link` + link text) so a listing can link out (EventBrite today) instead
  of selling natively, and switch to native later. Exposed as Elementor dynamic
  tags in M3 so bespoke templates bind to them.

### 1.3 Own CPT + migrator (de-Jet Phase A)
- Mode-aware own registration for `events` / `volunteer` (reuse
  `register_owned()`), identical slug and rewrite so permalinks and Elementor
  templates do not move.
- `wp oe migrate-cpts`: JetEngine keys to `_oe_plan_*` / pack fields, **idempotent,
  dry-runnable, opt-in**, with the FIELD-MAPPING cleanups baked in (city trim,
  2025 volunteer dates to a real date, Day 1 / Day 2 schedule normalization,
  hyphen/underscore key reconciliation, Directory `_description`).

### Pack coverage for ADF parity (ordered inside M1)
ADF runs these switchers live, so each needs a native pack before ADF can leave
JetEngine. Field sets are already captured in [`reference/`](reference/); no
further owner input needed.

1. **Base + Tickets (display) + Volunteers + Tour** — core. Tickets display is
   price text only; the real orders/QR/checkout engine already exists and is not
   touched. Volunteers is mostly built (shifts + `oe_volunteer_signups`); the pack
   is the toggle + the metabox wiring. Tour reuses `GuidedTours` + the
   city/year-taxonomy locations link ([`TOURS-RATIONALIZATION.md`](TOURS-RATIONALIZATION.md)).
2. **Conference** — `about`, speakers / past-speakers repeaters, sessions
   (per-day schedule, normalized), accommodation. Required for ADF, not optional.
3. **Exhibition** — `exhibitor` repeater. Required for ADF, not optional.
4. **Staff (non-shift roles)** — a role content page + apply-by-email form (the
   light entry into [`CREW-MODULE.md`](CREW-MODULE.md); full lifecycle later).

Done when: a plain WordPress + October Events install can create an event, switch
on any pack ADF uses, enter all its data through the metabox with structured
fields, and the migrator can dry-run ADF's and the tours' content into the model.

---

## M2 — Front end

- de-Jet **Phase C**: default templates (blocks + shortcodes) for listings /
  archive, single event, board, map (reuse `[oe_design_map]`), volunteer listing.
  A fresh install looks good with zero design. Templates ship **on** only for
  self-contained installs; never hijack `template_include` where Elementor is
  rendering. **Leave settings-driven branding hooks in** (brand color, logo, type)
  even though only the reference tenant's values are set, so A4 in SCOPE-GAPS is
  not a retrofit.
- **Section theming tokens (the "native, not an embed" contract).** Sections
  render presentation-light and inherit the theme (type, colour) with no plugin
  chrome. A small token set (accent + accent-text, font source, radius, border
  width, button style/shape, control height, spacing), set per-site and
  overridable per section, drives the functional parts (ticket rows, pay button)
  and **feeds the Stripe Elements appearance API** so the card iframe matches too.
  Part-classes (`.oe-ticket-row`, `.oe-checkout__pay`, …) are the Elementor-custom-
  CSS escape hatch. **No per-element CSS editor** in settings — Elementor owns the
  frame. Detail in [`UI-SPEC.md`](UI-SPEC.md) §4.
- de-Jet **Phase D**: own filtering / facets over the listing REST endpoints,
  replacing JetSmartFilters. Filter by category / type / year / city /
  past|upcoming; a filterable past archive (the ~200-event and past-tours case);
  scoped placements (a city tour page shows only that city's current-year
  locations). Same engine feeds the cross-site embeds
  (`oe/v1/embed/{volunteers|events|tours}`).

Done when: every public festival and tours surface has a native equivalent that
reads plugin data, and the archives filter at the real content volume.

---

## M3 — Elementor bridge

- de-Jet **Phase E**: Elementor-compatible widgets + dynamic tags exposing plugin
  data, loaded only when Elementor is active, never requiring JetEngine. The
  dynamic tags must include the second-tenant fields (brand colour/image, ticket
  link, reference number) so a bespoke template like Concrete Communities' can
  paint the page and wire the ticket button without JetEngine.

Done when: ADF's bespoke Elementor pages — and a second bespoke tenant like CC —
can be rebuilt against plugin data with no JetEngine present. This is the
technical precondition for the cutover.

---

## M4 — Cut the reference tenant over

The deliberate, staged, reversible switch from adoption mode to native.

- Run the migrators on the festival and on the tours site (dry-run, verify diff,
  commit).
- Confirm every surface from M2/M3 covers what Elementor + JetEngine rendered.
- Flip `adoption_mode` off per site.
- Retire **JetEngine / Crocoblock / JetSmartFilters** on ADF.
- **Retire the staff SPA** (`dev/october-platform`): remove the dashboard
  "Platform" link (`platform_url`) and CORS origin (`platform_origins`), redirect
  the domain, archive (do not delete), after confirming nothing one-of-a-kind is
  lost. **Do not touch `dev/platform` (Corbel).**
- **Retire Check & Log Email**: add the global `wp_mail` capture + an "Email log"
  admin screen (browse / search / resend) on the existing `Mail/EmailLog.php`
  engine; keep retention/prune and access control on.

Done when: ADF and the tours run on the plugin natively, no Crocoblock stack, and
the two retirements are complete. **This is "working for ADF."**

---

## M5 — Refine (the iron-out-the-detail pass)

Across a live cycle, in any order as issues surface.

**Access-control primitive shipped (v1.211.0).** `OE\Access` + `[oe_gate]` give
one default-open entitlement check (any membership, a named tier, or
guest-only) that packages, member sections and supporter perks all gate through.

- **Track A cheap wins** (if not already shipped in parallel): comp flag +
  reporting exclusion, end-of-event report, customer account dashboard, the rest
  of the [`POST-FESTIVAL-ROADMAP.md`](POST-FESTIVAL-ROADMAP.md) queue.
- **People hub / CRM. Shipped (v1.218.0).** `OE\People` — a merged `oe_people`
  table keyed on email, from orders/tickets/volunteer/pool/contacts, with a
  "People" admin screen (search + live profile) and a Rebuild action + daily
  refresh. Per-install (each tenant a separate DB), so never merged across
  festival ↔ tours.
- **Dashboard access control. Shipped (v1.211.0).** `OE\Admin\SectionAccess` —
  one `oe_sec_*` capability per section, a "User access" grid mapping WordPress
  roles to sections, enforced on the menu and direct URLs. Administrators always
  see everything. (Chosen: per-role, not presets.)
- **Settings in context. Shipped (v1.217.0).** `OE\Admin\ContextSettings` — a
  collapsible per-page panel of that screen's own settings, saved merge-safe;
  complex settings stay on the Settings page. Starter registry covers
  Tickets/Volunteers/Contacts, extensible.
- **QR / scanner backlog**: batch/group check-in and the native `BarcodeDetector`
  speed-up are device-dependent and previously broke the camera (1.199.4) — build
  and test on a real phone before shipping.

Done when: the reference tenant has run a full cycle on the native stack with the
rough edges filed off. This is the gate to opening the parked
[`SCOPE-GAPS.md`](SCOPE-GAPS.md) sell-to-others project.

---

## M6 — Messaging completeness

Approved (owner: "emails/sms — yes add"). The transactional email/SMS lifecycle
was audited against the code: ~28 messages exist (order confirmations, volunteer
flow, submission approve/reject, password/account, membership basics). These are
the gaps to fill. All route through the existing engine
(`OE\Mail\Transactional::send()` → `wp_mail()` → `OE\Mail\Mailer`, SES → Brevo →
default; SMS via `Transactional::send_sms()` → `OE\Connectors\Sms`), so this is
wiring templates and triggers, not new infrastructure.

- **Paid-order receipt + PDF invoice.** Emailed receipt on every paid order, with
  the invoice PDF attached (invoice engine exists; wire it to the confirmation).
- **Failed-payment / dunning.** Minimal for tickets (one retry nudge on a failed
  attempt); full sequence for membership renewals.
- **Membership lifecycle. Shipped (v1.206.0).** Welcome, renewed, payment-failed
  (dunning) and cancelled emails now fire from the Stripe subscription webhook
  (`OE\Membership\Lifecycle`): it routes `invoice.paid` /
  `invoice.payment_succeeded` / `invoice.payment_failed` /
  `customer.subscription.deleted`, acts only on a configured membership price
  while membership is enabled, and is idempotent per (member, cycle) so retries
  never double-send. Four tenant-generic triggers/bodies in `Transactional`; a
  new `membership_manage_url` setting carries the dunning "update your card"
  link. **Staging:** subscribe the endpoint to those event types in Stripe and
  confirm the live sends. A renewal *reminder* (ahead of the charge) is still
  open — the renewed/failed confirmations after the charge are done.
- **De-festival the membership tiers (generalisation). Shipped (v1.209.0).**
  `[oe_members_list tier="…"]` renders any client-named tier; `[oe_friends_list]`
  / `[oe_patrons_list]` stay as back-compat aliases; a `member_tiers` setting
  defines custom tiers. The membership engine was already tenant-agnostic.
- **Ticket-transfer notice** to the original holder when an order is transferred.
  *(Still open — small.)*
- **Event rescheduled / cancelled. Shipped (v1.208.0).** `OE\Ticketing\EventNotices`
  — a confirm-gated admin action on the event editor that emails all holders,
  never silently (`event_rescheduled` / `event_cancelled` triggers).
- **Waitlist offer.** The `waitlist_spot` subject bug is fixed; an opt-in
  waitlist-spot **SMS** ships alongside the email (v1.215.0). The personalised
  time-limited offer refinement is still open.
- **Admin-removed volunteer shift** notice to the volunteer when a shift they
  signed up for is pulled.
- **Crew / staff provisioning** emails (agreement, login, role email, renewal /
  offboarding) — tracked in [`CREW-MODULE.md`](CREW-MODULE.md), listed here for
  completeness.
- **Configurable double opt-in. Shipped (v1.214.0).** `[oe_subscribe]` marketing
  signup with list selection and a `double_optin` setting (confirm-link email);
  transactional captures are untouched.
- **GDPR. Shipped (v1.210.0).** `OE\Privacy` registers personal-data exporters
  and erasers with WP core (Tools → Export/Erase Personal Data): export returns
  the subject's orders, tickets, waitlist and marketing contact; erase
  anonymises the transactional records and deletes the rest. Core sends the
  confirmation emails. Survey responses are excluded (HMAC token, no PII).
- **Monthly digest.** Still off: `Cron::DIGEST_ENABLED` is deliberately `false`
  pending finalised newsletter content/design (an owner decision, not a code
  gap). Flip it once the newsletter is ready.
- **SMS beyond volunteers. Waitlist-spot shipped (v1.215.0)**, opt-in. Order-
  confirmation SMS deliberately not added (owner decision); no other SMS.

Done when: every money, membership, transfer, schedule-change, waitlist and
privacy event has a message, the `waitlist_spot` subject bug is fixed, and SMS is
opt-in beyond the volunteer flow.

---

## M7 — Reporting & insight

Approved as a phase (owner: end-of-event report / demographics / survey /
volunteer pool "sound like they are worth adding in to a phase"). Reads the data
the plugin already owns; no new capture beyond the survey and consented
demographics.

- **End-of-event report. Shipped (v1.204.0).** A read-only "Event report"
  metabox on the event editor (`OE\Reports\EventReport` + `ReportMetabox`):
  tickets sold vs comp, revenue net of discounts, check-in rate, promo
  breakdown, waitlist and cart conversion — and now (v1.205.1) the post-event
  survey outcome (completed / started, response rate against tickets issued).
- **Demographics.** Aggregate, consent-gated, from CRM fields — never per-person
  without consent. *(Still open.)*
- **Post-event survey.** The per-location survey toggle already generalises to
  any listing via `Survey\Config::post_type()`; **its results now feed the
  event report** (v1.205.1). The survey builder/sender were already in place.
- **Volunteer pool. Shipped (v1.212.0 + v1.219.0).** `OE\Volunteers\Pool` —
  recruitment windows (date × time × role × target), the public
  `[oe_volunteer_pool_signup]` form, and the admin board (step 2); plus
  **invite-to-pick + switch** (v1.219.0): opportunity shifts are window-tagged,
  `[oe_volunteer_pick]` lets the invited pool choose an open slot in their
  windows (ordered most-need-first for an even spread) or switch homes via
  `Volunteers::move()`. Per owner decision, the distance-sorted picker (step 1),
  cover pool and auto-match (step 4) are dropped — people always choose.

Done when: an organiser can read a single post-event report, send a survey, and
work from a persistent volunteer pool rather than re-recruiting each cycle.

---

## Parallel tracks (not gating ADF native)

- **F — Self-serve forms** (de-Jet Phase F): organizer signup + create/edit-own-event
  with a server-side ownership guard, approval-gated publish. The logged-in submit
  slice already ships (`[oe_submit_event]`, v1.188.0). The edit-own-event guard is
  small and useful to ADF organizers; full public signup leans Track B.
  - **Editable partner packages** (new entity; backbone of the organizer portal).
    **Entity + admin CRUD + comparison matrix + single-package detail + a buy
    path shipped (v1.205.0 → v1.207.0).** `oe_package`
    CPT (title = name, body = description) surfaced under October Events →
    Packages, behind a `packages` feature toggle. `OE\Packages\Package` holds the
    commercial fields in `_oe_pkg_*` meta: **price, +VAT flag, display order;
    entitlements (unlock_count + gated sections); tier type (standard vs
    subsidised — Charities / Launch Pad / managed-free-with-handling-fee, with a
    handling_fee); availability (stock, open/close dates, visible flag); Stripe
    price link; buy-more ceiling (max_qty); highlight flag.** `OE\Packages\Metabox`
    is the editor; `[oe_packages]` (`OE\Packages\Matrix`) renders the comparison
    matrix and `[oe_package]` (`OE\Packages\Single`) the single-package detail
    view the matrix links to (via `?oe_package=<id>`) — both native-not-embed,
    on-sale/dated/stock-aware, honouring +VAT and subsidised free/handling-fee
    pricing. The buy action opens the package's `buy_url` (a Stripe **Payment
    Link**, which handles VAT/tax in Stripe) so a tenant wires a tax-correct
    purchase with no developer and no bespoke charge code. Orders carry a new
    nullable `package_id` column (db v23) so paid-package stock maths reuses the
    ticketing orders table. **Ties into the entitlement / gating primitive** (the
    `entitlement_tier` stub added in M0): paying for a package unlocks the
    activities its `unlock_count` names, so packages and gating share one
    mechanism.
    **Remaining:** the optional native in-house wizard (server-side Stripe
    checkout against `stripe_price`, writing `package_id` on the order) and
    enforcement of unlocked entitlements. Because the Payment Link path sells
    off-site, package purchases are not yet captured in our DB — entitlement
    gating on a bought package needs that native wizard (or a webhook that writes
    the order) before it can resolve. Off the ADF-native critical path.
- **G — Ads module** (de-Jet Phase G): **folded in (v1.213.0).** `oc-ad-manager`
  is vendored verbatim under `dev/october-events/modules/ads/` and booted by
  `OE\Ads\Module` behind the `ads` feature toggle. It preserves everything —
  campaigns/rotation, click/impression tracking, the booking form + Stripe, the
  hub/partner syndication feed and the `[oc_ad]` shortcodes — because the code is
  unchanged; only the load path moves. The loader **stands down while the
  standalone plugin is active** (`class_exists('OCAD_Campaign')`), so a site
  running both never double-registers; it ensures the ad tables itself
  (idempotent, gated on `ocad_version`) since the plugin activation hook doesn't
  fire for a required module.
  **Staging + retirement:** on ADF production the standalone is still active, so
  the module stays dormant until someone deactivates it, at which point the
  folded module takes over seamlessly (same tables, same `ocad_version` option,
  same `[oc_ad]`). Verify ad rendering, the booking flow and the partner feed on
  staging, then deactivate and remove the standalone (`dev/oc-ad-manager`). Until
  retired, edit the vendored copy under `modules/ads/`, not `dev/oc-ad-manager`.
  The integration-flavour enhancement (conversions / audiences / wire-in) remains
  a separate owner decision, independent of this fold-in.

---

## Explicitly out of this build

Parked in [`SCOPE-GAPS.md`](SCOPE-GAPS.md), started only after M5: the generalized
any-tenant migrator, entitlement enforcement + licensing server, ticketing
hardening (refunds / tax / receipts), the branding override contract, the
provisioning runbook, billing the client, backups / SLA, email deliverability
infra, AI cost metering, and update governance.
