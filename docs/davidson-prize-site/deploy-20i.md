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
SQLite-specific anywhere in the theme, plugins or tools.

**It did show, in phase 3, exactly where this said it would.** `wp_posts.guid`
is `varchar(255)` and holds the whole upload URL. Two of the Prize's images
carry studio credits long enough to pass that, at 272 and 258 characters, and
`wp_insert_attachment` refused both with "Could not insert attachment into the
database". SQLite does not enforce a varchar length, so all 284 imported
cleanly against the development database and only MySQL rejected them. Fixed
by capping the stored name; recorded here because the lesson generalises. A
development database that is more permissive than the real one does not find
this class of bug, and the only cure is to run against the real engine.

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

**No SSH needed.** 20i's **Web Tools → Scheduled Tasks** runs a command on
demand with a Test Command button that returns the output in the page, which
is both easier than a terminal and easier to read. That is how the first real
deploy was done.

Two rules for that box. It runs without a shell, so `&&`, `>` and `2>&1`
become arguments to the first command and it dies with "too many arguments":
one command only, with every path absolute. And use **Test Command**, not Save
Task, for anything that should happen once.

Upload the bundle through the 20i File Manager to the home directory, the
level that holds `public_html`, so the scrapers do not sit anywhere the web
can reach. Then, one at a time:

```
php ~/davidson-import/tools/import.php ~/public_html ~/davidson-import/content/content.json --dry-run
php ~/davidson-import/tools/import.php ~/public_html ~/davidson-import/content/content.json
php ~/davidson-import/tools/import-years.php ~/public_html ~/davidson-import/content/years.json
php ~/davidson-import/tools/fix-alt-text.php ~/public_html
```

Write out `~` in full: the box takes no shortcuts.

Images are the exception and the one place Save Task earns its keep. 227
downloads will outlast any dialog, so save this on **every 5 minutes** and let
it work through the queue unattended, about an hour:

```
php ~/davidson-import/tools/import-images.php ~/public_html --limit=20
```

**Delete the task when the queue empties.** It is idempotent, so it does no
harm, but it keeps running for nothing.

A note for whoever watches it finish: the staging host returns **HTTP 429**
if you poll it quickly. Pages that suddenly report no images are being
throttled, not broken. Leave 15 to 20 seconds between requests.

Expect, and this is what the first real deploy returned: 6 prize years, 96
projects, 34 stories, 0 skipped, 227 project images queued, then 34 judges,
33 jury seats, 1 advisor seat and 34 photos.

`import-images.php` is the long one. It pulls ~447 MB from the live site and
rebuilds every size as WebP. Run it inside `screen` or `tmux`, or in chunks
with `--limit=50`, so a dropped connection does not kill it. It is idempotent
on `davidson_source_url`, so re-running skips what is already there.

Every importer takes `--dry-run`. Use it first on `import.php`, which is the
one that creates posts.

Then delete the bundle: `rm -rf tools content davidson-import.zip`. It has no
secrets in it, but there is no reason to leave scrapers on a web server.

## Phase 3a: the settings the import does not touch

Content alone leaves `/stories/` returning 404 and the front page rendering as
the blog index, because the posts page and the static front page are
configuration rather than content.

1. **Pages → Add New**, title `Home`, publish. Leave it empty; the theme's
   front page template fills it.
2. **Pages → Add New**, title `Stories`, publish. Also empty.
3. **Settings → Reading** → A static page → Homepage `Home`, Posts page
   `Stories`.

This was missing from the first version of this document and cost a round trip
on the first real deploy.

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
