# October Proposals

In-house WordPress plugin for octobercomms.com that generates October's client proposals as
an on-brand **web page** (video + animated process + accept/e-sign/pay) and a matching
**downloadable PDF**, from a single source — built with a Hillcroft-style **wizard**.

Code lives in `dev/oc-proposals/` (not yet started). Docs:

- **[PROPOSAL-AUDIT.md](PROPOSAL-AUDIT.md)** — audit of the current October proposal template
  (SG/D, Studio Seilern, IndieWalls) and the target proposal shape the plugin produces.
- **[PLUGIN-SCOPE.md](PLUGIN-SCOPE.md)** — full plugin scope: architecture, wizard, pricing
  page, web page, PDF, phases. (Open decisions in §9 are now resolved — see DECISIONS.md.)
- **[DECISIONS.md](DECISIONS.md)** — round-2 decisions + answers: client branding (no logos),
  landscape A4/Letter, mPDF confidence, GoCardless vs Stripe, the Claude pricing agent, the
  public "create your own proposal" builder, native CRM (from the Sales Leads Tracker), and
  subscription pause.
- **[AI-PERSONALISATION-AND-ANALYTICS.md](AI-PERSONALISATION-AND-ANALYTICS.md)** — round-3:
  Claude per-proposal rewriting, case-study library from file uploads, two-tier current-state
  diagnostics (DataForSEO + Corbel API), and engagement analytics (Clarity + Loom events) with a
  Claude monthly/annual feedback report.
- **[DESIGN-SYSTEM.md](DESIGN-SYSTEM.md)** — the plugin copies the **Corbel design system** by
  default (Brockmann, warm off-white, thick borders, gold accent) — full token table.
- **[mockups/pricing-table.html](mockups/pricing-table.html)** — clearer pricing-table concept,
  re-skinned to the Corbel design system
  (Plan-of-Work rail + two buckets + ROI anchor + pause note). Open in a browser; prints A4
  landscape.

**Status:** Built. The plugin lives in `dev/oc-proposals/` (v0.7.0, feature-complete across
the planned scope). See **[BUILD-STATUS.md](BUILD-STATUS.md)** for what shipped, the
install-once/update-forever mechanism, and the per-site setup checklist.
