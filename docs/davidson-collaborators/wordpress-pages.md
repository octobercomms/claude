# The board's pages

Four pages, created on activation and remembered by id, not by slug, so the
Foundation can rename them, move them under a parent or rewrite their wording
and the board still finds them.

| Page | Path | What it does |
|---|---|---|
| Collaborators | `/collaborators/` | The directory, with filters |
| Join the board | `/collaborators/join/` | Sign up |
| Sign in | `/collaborators/sign-in/` | Ask for a link |
| Your card | `/collaborators/your-card/` | Edit your own card |

They are shortcodes rather than templates, so each is an ordinary WordPress
page: the Foundation can write their own words above the board and reorder the
menu without touching the plugin. That is the point of the rebuild, so the
board should not be the one part of the site only a developer can rearrange.

Sign-in, join and your-card are kept out of search results and out of the
sitemap. The board itself stays indexed.

## The layout

The theme's page template is a two-column layout: a sticky heading on the
left, prose on the right. That is right for a policy page and wrong for a
directory, which was being squeezed into half the width with the type still
set for a prose column.

Board pages use a template of their own: the heading keeps its place and the
board runs full width underneath. A page's content is split at the shortcode,
so the editor's intro stays in the narrow prose column where it belongs.

A `page-board.php` in the theme overrides the plugin's, so the Foundation's
own developer can change the layout without touching this code.

## What the pages do about privacy

An address never reaches a public card. An introduction is relayed: the sender
writes a message, the site emails it, and the sender's address goes in
Reply-To. One member never learns another's address, and scraping the board
gives a list of names rather than a mailing list.

Asking for a sign-in link answers the same way whether or not the address has
an account, so the form cannot be used to ask who is on the board. So does
reporting a card. Joining with an address that already has an account sends a
sign-in link rather than saying the address is taken.

Every form posts and is answered with a redirect, so a refresh never sends it
twice and no token stays in the address bar. What to show next is held in a
transient named by a random id, not in the URL: a validation error quotes what
the member typed, and that is their own writing, which does not belong in a
URL that the server logs, the browser keeps and the next site is handed.

Turnstile is on the public forms when its keys are set, and the board works
without them rather than refusing every form. A missing key should not be able
to lock the Foundation out of its own sign-up page.

## Five bugs the tests caught

**A new card was invisible on the board.** A card that has never been held has
no meta row for `published` or `moderation`, so the query's equality test
excluded it. It could be created, saved, and read back correctly while being
absent.

**`wp_delete_user` is not loaded outside admin**, and deletes the user's posts.
The privacy tool runs in admin, so this was invisible there and fatal anywhere
else. With no reassignment it was destroying the team and every other member's
record of their own involvement.

**The board's stylesheet was printed before the theme's.** A plugin's enqueue
hook runs before the theme's, so every class the two share took the theme's
prose sizes: the card put the role in larger type than the name and ran to
about four words a line. It now depends on the theme's handles.

**A long page title widened the whole layout.** "COLLABORATORS" at the design's
12.5vw is wider than the column on a phone, and an overflowing heading does not
just clip: it widens the layout viewport, so the page rendered at 451px on a
390px screen and everything else was pushed sideways. Board pages size that
heading down; the theme gained a break rule as the safety net for a title
longer still.

**The bio was a single clipped line.** The theme sets `textarea { height:
1.2em }`, which is right for the newsletter field it was written for and
cannot be beaten by the `rows` attribute.

## Tests

| What | How |
|---|---|
| `test/board-test.php <wp-dir>` | The model, sign-in, teams, the log, GDPR. 80 checks. |
| `test/board-verify.js` | The public pages, filters, labels, and what a stranger cannot post. |
| `test/member-verify.js` | The whole member journey, including what the relayed email contains. |
| `test/shots.js` | Screenshots, contrast measured rather than estimated, tap targets. |
| `test/overflow.js` | Horizontal overflow on three phones. |
| `test/seed.php <wp-dir>` | Nine believable cards. `--clear` removes them. |

The browser tests need a WordPress serving the plugin and the seed data. They
also need mail to go somewhere: this container has no transport, so `wp_mail`
returns false and every flow that depends on mail reports a failure that is
the container's and not the board's. A mail catcher as an mu-plugin writes
each send to a file, which is also what lets the tests check that an
introduction reached the right person with the sender in Reply-To and the
recipient's address nowhere in the body.

Contrast measured on the board: all text 21:1, black on white. Tap targets:
none under 24px. Viewports: no horizontal overflow at 320, 390 or 412.
