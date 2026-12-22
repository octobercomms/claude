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
| `plugins/davidson-core/` | The content model: post types, taxonomies, meta. In a plugin, not the theme, so the content survives a change of theme. |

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
