# Your Architect — Meta Retargeting Brief

_Companion to the agency tracking brief (Meta dataset `1089693123902587`). For the
Meta ads agent. Written 10 Dec 2026._

See `meta-pixel-events.md` in this folder for the exact event taxonomy and the
guarantees/caveats behind each event.

---

## 1. Where we are (as of 10 Dec 2026)

- Spend ≈ **£79 / month**, ≈ **395 visits**, **15 chat starts**, **0 completed submissions**.
- Two funnel leaks: **395 → 15** (3.8% start rate) and **15 → 0** (completion).
- Email deliverability has been verified clean (SPF + DKIM + DMARC all pass). It is
  **not** a factor — leads genuinely receive the emails.
- Caution: some in-funnel "engagement" has been competitors doing recon, not real
  prospects. At these tiny numbers, don't over-read individual engagement signals.

## 2. Events available (plugin v0.7.40+, already live)

| Event | Type | Fires when | Params |
|-------|------|-----------|--------|
| `PageView` | standard | every page | — |
| `ArchieStart` | custom | visitor starts the chat | `page_path` |
| `ArchieProgress` | custom | visitor advances a step | `step`, `total` |
| `ArchieComplete` | custom | visitor submits a project | `value`, `currency=GBP` |
| `Lead` | standard | fires with `ArchieComplete` on submit | `value`, `currency=GBP` |
| `Purchase` | standard | deposit paid in portal | `value`, `currency`, dedup `eventID` |

All events are consent-gated (Complianz) and fire once per session. No PII in params.

## 3. Custom Audiences to build (180-day windows)

1. **All visitors** — `PageView`, 180d. _Pool ≈ 2,000–2,500. The only one big enough to run today._
2. **Started, didn't finish** — `ArchieStart`, EXCLUDE `Lead` + `ArchieComplete`. _Pool ≈ 90. Warmest, but too small to run alone yet._
3. **Progressed, didn't finish** — `ArchieProgress`, EXCLUDE `Lead`. _Smaller again. Build now, use later._
4. **Completers** — `Lead` OR `ArchieComplete`. _Use as an EXCLUSION everywhere, and as the future lookalike seed._
5. **Purchasers** — `Purchase`. _Exclude; future value-based lookalike seed._

## 4. Audience-size reality (read before building ad sets)

- Meta needs **~1,000+ people** in an audience to deliver efficiently.
- **Only audience #1 clears that today.** #2 and #3 are too small to run as standalone
  ad sets — **create them now so they accumulate**, but don't point budget at them yet.
- **Lookalikes are not viable yet.** They need ~100 seed conversions; there are ≈ 0
  `Lead` events so far. Lookalike scaling is phase 2, and it depends on first fixing the
  completion leak so `Lead` volume exists. (This is the whole reason the `Lead`/submit
  event was built — but it needs volume behind it.)

## 5. Campaign structure (at the current budget)

- **One retargeting campaign, one ad set.** Don't fragment £79.
- **Audience:** All visitors (#1), EXCLUDE Completers (#4) + Purchasers (#5).
- **Optimisation: Landing Page Views, _not_ Conversions.** The pixel can't optimise for
  `Lead` until there's volume (~15–50 `Lead`/week to exit learning); there's ≈ 0 now, so
  conversion-optimised delivery would stall. LPV keeps CPMs sane and pulls people back
  into the chat.
- **Frequency cap:** ~2–3 impressions / 7 days. Small warm pool — don't burn it.
- **Creative angle:** re-entry, mobile-first (most traffic is mobile).
  - "You started your fixed price — pick up where you left off."
  - "See your extension's fixed cost in 2 minutes. No obligation."
- **Landing:** send back to the page with Archie; deep-link to open/scroll to the chat
  if the page supports it.

## 6. Phase plan

- **Phase 1 (now):** retarget the broad visitor pool → lift starts & completes; fix the
  two funnel leaks (mobile capture UX + quote→submit). Goal: manufacture `Lead` volume.
- **Phase 2 (once ≈ 50–100 `Lead`s exist):** build a 1% value-based lookalike from
  Completers/Purchasers; shift budget to lookalike prospecting to scale cheap, qualified
  cold traffic.

## 7. Honest note on budget

£79/month at ≈ 395 visits is a very small base. Retargeting improves **efficiency**, it
can't **manufacture volume** — the warm pools only grow as fast as cold traffic feeds
them. To get Tiam the results they want, expect to either (a) raise budget once the
funnel converts, or (b) accept a slow build while conversion is fixed first. **Fix the
leaks before scaling spend**, or you scale a leaky funnel.
