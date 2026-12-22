# Deploying to 20i

A staging install, not a cutover. January is a pitch date: the Foundation
sees a finished site and decides. thedavidsonprize.com keeps running on Craft
until they say otherwise.

## What ships

| Piece | Size | How |
|---|---|---|
| `davidson.zip` (theme) | 156 KB | WP admin → Appearance → Themes → Add New → Upload |
| `davidson-core.zip` | 6.5 KB | WP admin → Plugins → Add New → Upload |
| `davidson-board.zip` | 60 KB | WP admin → Plugins → Add New → Upload |
| `davidson-import.zip` | 182 KB | scp to the server, run over SSH, then delete |

796 KB of code in total. The 730 MB of images do **not** get uploaded: the
importer fetches them on the server, straight from the live site.

## Requirements

| | |
|---|---|
| PHP | 8.1 or later (8.3 preferred) |
| Database | MySQL. The local build used SQLite for convenience only |
| Extensions | `gd`, `mbstring`, `curl`, `intl` |
| Disk | ~1 GB for uploads once the images land |

The plugin's SQL is plain parameterised ANSI through `dbDelta`, with nothing
SQLite-specific anywhere in the theme, plugins or tools. That is reasoned from
reading the code, not measured: there is no MySQL server in the build
container, so the first MySQL run is on 20i. Phase 3 is where it would show.

## Phase 1: the install

1. Subdomain, not the live domain. Something like `new.thedavidsonprize.com`
   or a 20i staging URL.
2. Fresh WordPress, PHP 8.1+, MySQL.
3. **Settings → Reading → discourage search engines.** A staging copy of a
   real charity's site, fully indexed, competes with the real one.
4. Settings → Permalinks → Post name. The theme's archives need it.

## Phase 2: the code

Install the theme and both plugins through WP admin, then activate in this
order:

1. `davidson-core` — registers the post types and taxonomies
2. `davidson` theme
3. `davidson-board` — creates its five pages and its tables

The board's activation makes the collaborators pages and flushes rewrites. If
the board pages 404, deactivate and reactivate it.

## Phase 3: the content

```
scp davidson-import.zip user@ssh.stackcp.com:~/
ssh user@ssh.stackcp.com
unzip davidson-import.zip
WP=/path/to/public_html

php tools/import.php       $WP content/content.json --dry-run
php tools/import.php       $WP content/content.json
php tools/import-years.php $WP content/years.json
php tools/import-images.php $WP
php tools/fix-alt-text.php $WP
```

Expect, from the local run: 6 prize years, 96 projects, 34 stories, 284
images, 318 attachments, 34 judges.

`import-images.php` is the long one. It pulls ~447 MB from the live site and
rebuilds every size as WebP. Run it inside `screen` or `tmux`, or in chunks
with `--limit=50`, so a dropped connection does not kill it. It is idempotent
on `davidson_source_url`, so re-running skips what is already there.

Every importer takes `--dry-run`. Use it first on `import.php`, which is the
one that creates posts.

Then delete the bundle: `rm -rf tools content davidson-import.zip`. It has no
secrets in it, but there is no reason to leave scrapers on a web server.

## Phase 4: configuration

| Setting | Where | Value |
|---|---|---|
| Alert address | Board settings | `tdp@carocommunications.com` |
| Prize year | Collaborators Board → Prize year | 2027 when the Foundation says so |
| Privacy policy | Settings → Privacy | Point at the board's notice |
| Mail | 20i SMTP or a transactional provider | See below |
| Turnstile | Board settings | Site key and secret, or neither |

**Mail is the one that will bite.** Every part of the board that matters runs
on email: sign-in links, team invitations, introductions, report alerts, the
annual confirmation. PHP `mail()` on shared hosting lands in spam often
enough that members will say the board is broken. Use SMTP or a transactional
provider, and send one test sign-in link to an outside address before anyone
else touches it.

This is the same thing blocking the Cloudflare board, which still cannot send
anything because no mail key is set.

## Phase 5: before anyone sees it

- [ ] Sign-in link arrives, and not in spam
- [ ] A card saves and appears on the board
- [ ] An introduction relays, with the sender's address as reply-to
- [ ] A team invitation arrives and the claim link works
- [ ] A report reaches the alert address and shows on the Reports screen
- [ ] `/awards/`, `/results/2026/`, a project page and `/stories/` all render
- [ ] Images are WebP and the fonts load
- [ ] The site is still noindex

## Keeping it updated

Rebuild the zips and upload again, or set up a release workflow on the
pattern `hillcroft-garden-designer-release.yml` already uses in this repo:
the Action builds the zip on merge and the plugin's self-updater offers it as
a one-click update. Worth doing if the site stays on 20i for long; not worth
it for a pitch.

## What the Foundation inherits

Nothing here is tied to October. The code is theirs, the content came from
their own site, and the hosting moves with them. The one thing to settle
before launch is who holds the hosting account, because the mail setup and the
alert address live with it.

## Carried over, unresolved

- Whether the substance of a report is disclosed on a subject access request.
- The notice says more survives a deletion than the board keeps. Harmless, but
  the wording could be corrected.
- 155 images still need alt text from an editor
  (`docs/davidson-prize-site/alt-text-worklist.csv`).
- WordPress's default "Hello world!" post is still in the importer's output.
