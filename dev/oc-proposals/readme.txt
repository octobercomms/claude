=== October Proposals ===
Contributors: octobercomms
Requires at least: 6.0
Tested up to: 6.5
Requires PHP: 8.3
Stable tag: 0.13.2
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Generate October's client proposals as an on-brand web page (video + animated
process + accept/e-sign/pay) and a matching downloadable PDF, from one source —
built as a wizard.

== Description ==

October Proposals is an in-house tool for octobercomms.com. It builds each
proposal from a reusable block library plus a pricing page, then publishes it as
a standalone on-brand web page and a print-ready PDF.

This is the foundation build. It establishes the installable, self-updating
plugin: database schema, settings (Corbel design tokens, company details,
integration keys) and the admin shell. Feature builds add the block library and
CRM, the proposal wizard and pricing builder, the public portal with terms
e-sign, the mPDF PDF, payments (GoCardless + Stripe) with a client-controlled
pause, and the analytics + Claude layer.

== Updates ==

Installed once, updated in place. A GitHub Action publishes a release
(`ocp-v<version>`) whenever a new version lands on `main`; the built-in
self-updater surfaces it on the WordPress Updates screen. Add a fine-grained
GitHub token (Contents: read) under Proposals → Settings to enable updates.

== Changelog ==

= 0.13.2 =
* Release zip down from 12.7MB to 5.0MB. mPDF shipped eleven font families;
  a proposal render reaches three. The Free* families were 10.3MB that no
  document could use: they sit behind mPDF's `backupSubsFont` chain, which only
  runs when `useSubstitutions` is on, and it is off by default and never
  enabled here. Measured, not assumed: a render with Japanese, Kannada and
  Khmer pasted into a section embeds exactly the same fonts as one without.
* What ships now is DejaVu Sans Condensed, Serif Condensed and Sans Mono, four
  styles each, which is what `font-family: sans-serif`, `<pre>` and a family
  pasted from Word actually resolve to.
* PDF generation no longer throws if proposal content names a font the zip does
  not carry. mPDF's font table listed forty families and raised "Cannot find
  TTF TrueType font file" for any whose file was absent; it is now pruned to
  the files shipped, so an unknown family falls back the way any other unknown
  family does. A brand font in assets/fonts behaves exactly as before.

= 0.13.1 =
* Release zip down from 47.4MB to 12.7MB. No plugin code changed: the build now
  strips the dependencies' own test suites and sample files, which
  `composer install --no-dev` leaves in place because they ship inside packages
  the plugin genuinely requires. For a PDF library those fixtures are PDFs —
  36MB of samples in pdfparser and 30MB of test PDFs in fpdi, one of them 15MB.
  A 47MB zip was slow for the self-updater to fetch and unpack, and shared hosts
  hit memory or time limits doing it, so an update could silently fail to land.

= 0.13.0 =
* Backend layout pass: every admin screen goes full-width, with a comfortable
  reading measure for edit forms (data tables/boards/analytics use the full
  width).
* Tabs redesigned to the house system — a white segmented control with an
  accent-filled active tab, replacing the grey WP nav-tabs.
* Settings reorganised into a responsive card grid (Brand, Company, Commercial,
  Rate card, Automation, Integrations) instead of one long column.

= 0.12.0 =
* Backend adopts the October Design System: a portable october-ui.css snapshot
  (tokens + primitives + depth/polish) drives the admin — warm canvas wash, soft
  elevation on cards, hover lift, accent buttons with sheen, two-tone discipline.
  The core WP controls (buttons, inputs, tabs) are house-styled, scoped to this
  plugin's screens only. The client-facing proposal page stays re-skinnable per
  brand via the settings tokens.

= 0.11.0 =
* Claude pricing agent in the wizard: "Suggest pricing with Claude" on the
  Pricing step, grounded by a rate card (hourly rate + per-cadence min/max bands
  in Settings) and hard-clamped so it can't propose out-of-range fees.
* "Book a kickoff call" CTA on the portal (scheduler URL in Settings), tracked.
* ROI anchor: stats from the proposal's first proof case study render beside the
  price on the live page and in the PDF.
* Deposit / milestone schedule for project work (e.g. 40/40/20) — set per
  proposal, shown on the page + PDF, and the Stripe "pay to start" uses the
  deposit.
* Automation: a daily job expires past-due proposals, emails one follow-up to
  un-accepted proposals after N days, and emails the studio a monthly/annual
  engagement report. All toggle in Settings.

= 0.10.0 =
* Upload PDFs (and Word .docx / text) for AI drafting: the case-study drafter
  and the discovery chat now extract text server-side via Smalot PdfParser, so
  results reports and call transcripts can be dropped in as PDFs.

= 0.9.0 =
* Preview links on the proposals list and wizard — open the live page (works in
  Draft) in one click.
* Pipeline readability: columns cap at 8 cards with a searchable full-list view
  per stage (so hundreds of Closed-lost leads are usable); "Select One" noise
  hidden.
* Admin data screens go full-width; edit forms stay at a readable width.
* Case studies can be drafted with Claude from pasted or uploaded (.txt/.md)
  material, then edited.
* Terms + library rich-text editors forced to dark text (some admin themes bled
  white into TinyMCE).
* Dashboard tiles now link to the real screens.

= 0.8.0 =
* Wizard Content step is now a Claude discovery chat: paste a call transcript or
  client email, talk it through, then one-click draft the Situation and
  Objectives & strategy into editable fields that feed the live page and PDF.
* Chat history + source material are saved on the proposal; everything stays
  editable before Save & continue.

= 0.7.0 =
* Claude layer (OCP_Claude): per-proposal re-angle of boilerplate, case-study
  drafting from raw material, band-clamped pricing suggestions, and the
  engagement report — grounded and guard-railed; every output editable.
* Engagement analytics screen aggregating first-party events (views, sections,
  accept rate), complementing Microsoft Clarity.
* Current-state diagnostics (DataForSEO) with a one-click snapshot into the
  wizard's situation step; Claude re-angle button on objectives.
* Public "create your own proposal" builder ([oc_proposal_builder]):
  options-first indicative ranges, scoped chat agent (Haiku) behind Turnstile +
  email unlock + per-IP rate limit + monthly budget cap, non-binding disclaimer,
  seeds the CRM.

= 0.6.0 =
* Payments abstraction: Stripe Checkout for one-off / project / deposit, and
  GoCardless Direct Debit redirect flow for the monthly retainer; webhooks
  confirm both; invoice-on-request supported.
* Client-controlled pause with the 14-day notice rule — pausing inside the
  window still takes the committed next payment, then nothing after; resume any
  time; GoCardless mandate paused via API where configured.
* Portal gains pay + Direct-Debit + pause/resume controls after acceptance.

= 0.5.0 =
* Server-side PDF via mPDF from the same content model, through an mPDF-safe
  template — A4 landscape (global) / US Letter landscape (US).
* Token-gated download (?ocp_pdf=<token>), portal + admin download links, and
  the signed PDF attached to the acceptance email.
* Build prunes mPDF's bundled fonts to keep the release zip small; brand font
  embedding supported via assets/fonts.

= 0.4.0 =
* Public client portal: standalone Corbel-styled page at ?ocp_proposal=<token>,
  rendering cover → intro → situation → proof → process (animated Plan of Work)
  → investment → terms/accept, with Loom embeds and view tracking.
* Versioned Terms with an admin editor; proposals snapshot the version at send.
* Accept & e-sign (agree + signature) with an audit trail (name, email, time,
  IP, UA, terms version, document hash) and an emailed record to client + studio.
* First-party engagement events (section views, video intent, CTA) + optional
  Microsoft Clarity embed.

= 0.3.0 =
* Proposal model (token-addressable, status lifecycle, sections, pricing line
  items with cadence/stage and currency/VAT-aware totals).
* Stepped wizard: details → content → proof (auto-filtered by sector) →
  pricing builder → review & publish, with a private portal link and mark-as-sent.

= 0.2.0 =
* Reusable content library (case studies with sector/service tags, testimonials,
  services, awards, showcase clients) with a generic admin.
* CRM pipeline modelled on the Sales Leads Tracker — board by stage, lead
  add/edit, and a CSV importer that maps tracker statuses to the pipeline.
* Proposal-type presets (retainer, website, event) and shared section/cadence
  vocabulary for the wizard and renderer.

= 0.1.0 =
* Foundation: plugin scaffold, full database schema, Corbel-tokened settings,
  admin shell, and the GitHub-powered self-updater + release workflow.
