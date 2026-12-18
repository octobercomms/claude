# thedavidsonprize.com, captured 18 December 2026

Raw HTML of the live Craft CMS site as it stood on 18 December 2026, taken
during the audit in `../../site-audit.md`.

## Why this exists

`the-prize.html` is the page the team overwrites each cycle. It currently holds
the 2026 theme, key dates, Stage 1 and Stage 2 entry requirements, the jury and
the creative partner. When the site rolls to 2027 that content is replaced and
there is no archive copy of it anywhere on the site.

The results pages are a proper archive and survive the roll-over, so they are
here for migration convenience rather than because they are at risk.

## What is here

| File | Source URL |
|---|---|
| `home.html` | `/` |
| `the-prize.html` | `/the-prize` (at risk) |
| `faq.html` | `/faq` (empty on the live site, captured as evidence) |
| `stories.html` | `/stories` |
| `results.html` | `/results` |
| `results-2021.html` | `/results/2021-results` |
| `results-2022.html` | `/results/2022-results` |
| `results-2023.html` | `/results/2023-results` |
| `results-2024.html` | `/results/2024-results` |
| `results-2025.html` | `/results/2025` |
| `results-2026.html` | `/results/2026` |
| `awards-2025.html` | `/awards/2025` |
| `awards-2026.html` | `/awards/2026` |
| `awards-2026-playdeck.html` | `/awards/2026/playdeck`, one project page as a sample of the content model |
| `about-alan.html` | `/about-alan` |
| `privacy-policy.html` | `/privacy-policy` |
| `terms-and-conditions.html` | `/terms-and-conditions` |

`text/` holds a plain-text extraction of each page, for reading without a
browser and for diffing against a migrated version later.

## What is not here

- Images, fonts, CSS and JavaScript. Only the HTML was captured.
- The other 11 project pages under `/awards/2026/`, and every project page for
  2021 to 2025. The results pages list and link them all, so a later scrape can
  find them from here.
- Individual story pages. `stories.html` holds the index of all 34.

These were left out deliberately: the full content scrape is held until January
at Daniel's instruction. This capture only protects the content that the
2027 roll-over would destroy.

## Note on reading these files

Captured from `https://www.thedavidsonprize.com/`. Internal links in the markup
point at the apex domain without `www`, which is one of the faults recorded in
the audit, not a transcription error.
