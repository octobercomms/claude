# Your Architect — Meta Retargeting Brief

_Companion to the agency tracking brief (Meta dataset `1089693123902587`). For the
Meta ads agent. Written 10 Dec 2026; parked 10 Dec 2026._

See `meta-pixel-events.md` in this folder for the exact event taxonomy and the
guarantees/caveats behind each event.

---

## STATUS: PARKED (Dec 2026) — not viable at the current budget

Decision taken with the ads agent on the real account numbers: **do not build
retargeting yet.** Meta needs an audience of ~1,000 before it will serve ads to
it, and at current traffic (£100/mo) the "visited but didn't finish" audience
reaches only **~850 after six months**. Roughly **£175/mo** would hit 1,000 in
about three months. Until the budget supports that, retargeting isn't worth
building — the effort goes to fixing the quote→submit leak instead.

This brief stays as the playbook for **when it's un-parked** (budget rises, or the
funnel starts converting and the pools fill faster). The event wiring is already
live, so nothing is lost by waiting.

> **Correction to the first draft of this brief:** it estimated the broad
> visitor pool at ~2,000–2,500 and called it "big enough to run today." That was
> wrong. Meta Custom Audiences only include visitors Meta can match to a
> logged-in Facebook user — roughly half of raw traffic — so the usable audience
> is far smaller than the visit count. The ads agent's ~850-in-six-months figure
> (from the real account) supersedes the estimate below.

---

## 1. Where we are (as of 10 Dec 2026)

- Spend ≈ **£100 / month**, ≈ **222 visits** in the last 4 weeks, static ad at
  **20p/visit** (beat the carousel at 29p).
- Funnel: **11–12 of 12** chat-starters reach a quote; **~0 submit**. One £790
  project converted in October, nothing since.
- The leak is **quote → submit**, not traffic. Leading hypothesis: the "from
  £450" ad anchor vs a realistic extension quote of £1,590+ (see
  `../your-architect-archie` pricing: planning £690 + building-regs £900).
- Deliverability verified clean (SPF + DKIM + DMARC all pass) — not a factor.
- Caution: some in-funnel "engagement" was competitors doing recon. At these
  tiny numbers, don't over-read individual engagement signals.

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

## 3. Audiences to build WHEN UN-PARKED (180-day windows)

1. **All visitors** — `PageView`, 180d. The broadest pool, but still gated by
   Meta's match rate (~half of visits), so size it off the account, not the
   raw visit count.
2. **Started, didn't finish** — `ArchieStart`, EXCLUDE `Lead` + `ArchieComplete`.
   Warmest, smallest.
3. **Progressed, didn't finish** — `ArchieProgress`, EXCLUDE `Lead`.
4. **Completers** — `Lead` OR `ArchieComplete`. Use as an EXCLUSION everywhere,
   and as the future lookalike seed.
5. **Purchasers** — `Purchase`. Exclude; future value-based lookalike seed.

## 4. Audience-size reality

- Meta needs **~1,000+ matchable people** to deliver, and only counts visitors it
  can tie to a logged-in Facebook user (~half of traffic).
- At £100/mo none of the pools clear that inside a useful timeframe (~850 even for
  the broad pool at six months). This is why it's parked.
- **Lookalikes are not viable yet** either — they need ~100 seed conversions, and
  there are ≈ 0 `Lead`s. Lookalike scaling is the phase that depends on fixing the
  completion leak first.

## 5. Campaign structure (for when it runs)

- One retargeting campaign, one ad set. Don't fragment the budget.
- Audience: broad visitors, EXCLUDE Completers + Purchasers.
- Optimise for **Landing Page Views**, not Conversions, until there's `Lead`
  volume (~15–50/week to exit learning).
- Frequency cap ~2–3 / 7 days.
- Creative: re-entry, mobile-first — "pick up where you left off" / "see your
  fixed cost in 2 minutes".

## 6. Phase plan

- **Now:** fix the quote→submit leak (the "from £450" anchor + quote framing).
  Generate `Lead` volume. Retargeting stays parked.
- **When budget ≥ ~£175/mo and pools clear 1,000:** un-park retargeting against
  the broad pool.
- **Once ~50–100 `Lead`s exist:** build a 1% value-based lookalike from
  Completers/Purchasers and scale cold prospecting from it.
