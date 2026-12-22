# The Davidson Prize: WordPress build

Code for the WordPress replica of thedavidsonprize.com, with the collaborators
board rebuilt on WordPress accounts.

Docs, including the site audit and the content model, are in
`docs/davidson-prize-site/`. See `CLAUDE.md` at the repo root for why code and
docs are split.

## Layout

| Path | What it is |
|---|---|
| `tools/discover.py` | Crawls the live site and lists every content URL. Does not guess URLs: a page is visited only because another linked to it. |
| `tools/extract.py` | Pulls structured content out of those pages into JSON. Text only; image URLs are recorded, not downloaded. |
| `tools/import.php` | Loads that JSON into WordPress. Idempotent, matched on the source URL kept in meta. |
| `tools/import-images.php` | Downloads the queued images and attaches them. Separate from the content import so a failed download cannot leave content half-written. |
| `tools/fix-alt-text.php` | Describes the hero images, flags the rest for a person, writes the worklist to `docs/davidson-prize-site/alt-text-worklist.csv`. |
| `tools/regenerate-images.php` | Rebuilds every resized image after the output format changes. |
| `tools/extract-years.py` | Pulls each year's theme, jury, prize money, key dates and creative partner. |
| `tools/import-years.php` | Loads those into the `prize_year` records and creates the judge posts. |
| `plugins/davidson-core/` | The content model: post types, taxonomies, meta, image handling. In a plugin, not the theme, so the content survives a change of theme. |
| `themes/davidson/` | The theme. The design CSS is the live stylesheet at the same relative path, so its font URLs resolve unrewritten. |

## Running the tools

```
python3 -I tools/discover.py urls.json
python3 -I tools/extract.py urls.json content.json
```

`discover.py` finds the year pages from `/results`, then every project from
each year page, then every story from `/stories`. `extract.py` reads award
status from the year pages rather than the project pages, because only 2026
project titles carry it.

## Local WordPress

The build runs on WordPress with the SQLite Database Integration plugin, so no
MySQL server is needed. `wp-config.php` for a local build needs `DB_NAME` as
well as `DB_DIR` and `DB_FILE`: the SQLite driver emulates MySQL's information
schema and refuses to start without a database name.

## Three credit formats

Project team credits are entered three different ways across the six years, all
confirmed in the live markup on 22 December 2026:

| Years | Format |
|---|---|
| 2026 | A `Team` heading, then one paragraph per person: `Name, Role, Practice` |
| 2022-2025 | One paragraph holding everyone, `<br>` between them: `<strong>Name</strong>, Role` |
| 2021 | One paragraph per credit, practice first: `<strong>Practice</strong><br>Name` |

`extract.py` handles all three and normalises them to `{name, role, practice}`.
2021 pages also carry judge quotes under a `The judges said:` heading, which are
kept as their own field rather than flattened into the body.

## Image sizes

Craft stores several variants. The migration takes the largest that exists:

| Asset folder | Largest variant | Dimensions |
|---|---|---|
| `large-images` | `_large` | 2280 × 1140 |
| `small-images` | `_small` | 1200 × 1200 |

The `<picture>` element's `<source data-srcset>` points at the right one, so the
scraper reads it from the markup rather than constructing paths.

## The import, in order

```
python3 -I tools/discover.py urls.json
python3 -I tools/extract.py urls.json content.json
php tools/import.php <wordpress-dir> content.json
php tools/import-images.php <wordpress-dir>
php tools/fix-alt-text.php <wordpress-dir>
php tools/regenerate-images.php <wordpress-dir>

python3 -I tools/extract-years.py <captures-dir> years.json
php tools/import-years.php <wordpress-dir> years.json
php tools/regenerate-images.php <wordpress-dir>
```

Every step is idempotent and safe to re-run as the live site changes before
any cutover.

## Images

Resized images are generated as WebP. The originals are PNGs, and WordPress
keeps whatever format it is given, so a rebuild that left this alone would
reproduce the weight problem the audit found. Measured on a 2280 x 1140
render:

| Width | PNG | WebP | Saving |
|---|---|---|---|
| 1024 | 1118.5 KB | 119.5 KB | 9.4x |
| 1536 | 2302.7 KB | 210.6 KB | 10.9x |
| 2048 | 3762.9 KB | 313.7 KB | 12.0x |

The uploaded original is untouched; only the generated sizes, which are what
the srcset serves, become WebP.

## Alt text

The live site ships none: 0 of 47 images checked carry it. The import
describes each post's hero image from the project title and studio, which is
genuine orientation, and flags the rest rather than inventing descriptions of
architectural visualisations it cannot see. The flagged images are listed in
`docs/davidson-prize-site/alt-text-worklist.csv` for an editor.

## Judges

Judges are their own posts, referenced by each year rather than copied into
it, because the same person sits on more than one jury and their seat
changes: Neil Emery won in 2025 and judged in 2026. The Chair flag therefore
lives on the seat, not the person.

The live site marks the Chair four different ways across six years, so the
extractor checks each: inside the name span after the post-nominals (2023),
only in prose further up the page (2024), only on `/the-prize` (2026), and
not at all (2021, 2022, 2025). An expert advisor sits in the same list as
the jury, told apart only by a prefix typed into the name.

## Body classes

The design keys its page colours off a class on `<body>`, one per page type:
`results`, `finalist`, `resultsByYear`, `stories`, `stories-index`,
`thePrize`, `aboutAlan`, `termsConditions`, `privacyPolicy`, `faq`. Six of
them share one rule that paints the background grey. `finalist` is the live
site's name for a project page and is not the award: `body.winner` and
`body.longlist` carry no rules at all, so keying it off the award would
leave every winner unstyled.
