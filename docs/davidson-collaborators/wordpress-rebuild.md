# The board on WordPress

The Cloudflare version stays live and is the fallback. This is the same board
rebuilt on WordPress accounts, so the Prize can be presented as one site with
one admin rather than two systems with two logins.

## What WordPress replaces

The point of the rebuild is how much of the Cloudflare board turns out to be
machinery that WordPress already has.

| Cloudflare board | Here |
|---|---|
| `people` table | `wp_users` plus user meta |
| `email_key` column, for uniqueness | `wp_users` enforces it |
| `sessions` table | WordPress sessions and auth cookies |
| `auth_tokens` table | A hashed one-time token in a transient |
| Hand-written roles | A `collaborator` role and two capabilities |
| Its own subject access and erasure endpoints | Tools > Privacy, with the board registered as an exporter and an eraser |
| `settings` table | Options |
| Mandrill, with no sends at all until a key was set | `wp_mail`, with a provider as a setting rather than a precondition |

What does not move is `lib/validate.js`. Those rules are ported function for
function into `includes/fields.php`, so the two versions agree about what a
valid card is while both exist.

## The data model

A person is a user. Their card is user meta, prefixed `davidson_`.

A team is a post: it has an author (the lead), a title, a status and a life of
its own. Its members are a JSON list on the post rather than posts of their
own, because a membership has no life apart from its team and a team has at
most twelve.

The audit log is a table of its own. Those rows are append-only, there are
many, none is ever edited or shown in a loop, and keeping them out of
`wp_posts` means the board's own queries are not walking past them.

## Sign-in

No password. A member asks for a link, and gets one that works once and
expires in twenty minutes.

- Only the SHA-256 hash of the token is stored. A transient is an ordinary
  options row and is in every database backup, so whoever reads the stored
  value still cannot sign in with it.
- The token is deleted as it is redeemed, before the session is set, so a link
  forwarded or left in a mailbox works once.
- The response does not say whether an address has an account, so the form
  cannot be used to ask which of a list of people are members.
- Requests are limited per address and per address-and-IP pair. The address
  alone stops one mailbox being flooded from many machines; the pair stops one
  machine walking a list of addresses.
- The token is taken off the URL by a redirect, so it is not left in the
  address bar, the browser's history, or a `Referer` sent to a linked site.

## What a card shows

Three separate things decide whether a card is on the board, and they are
separate on purpose: the member can hold their own card back, a moderator can
hold or block it, and only the current cycle's cards are shown.

An address never reaches the public card. An introduction is relayed by the
site, so one member never learns another's address and scraping the board
gives a list of names rather than a mailing list.

## An invitation

A lead can name someone who has not joined the board. Until that person
confirms, their name is someone else's assertion that they are involved, so
nothing is shown publicly and the board holds the invitation.

Declining removes the row outright rather than marking it declined: a person
who says they are not involved should not leave a trace on someone else's team
saying they were asked. On confirming, the address and the token are dropped
from the team, because the account holds the address from then on.

## Erasure

The card and the account go. The log keeps that events happened with the
person's id removed, because the Foundation has to be able to show it acted on
a request without keeping the person it acted for.

A team led by the erased person is unpublished and detached, not deleted. Its
other members confirmed their own involvement and that record is theirs, not
the lead's.

## Tests

`php test/board-test.php <wordpress-dir>` drives the same functions the pages
will, in the order a member meets them, and cleans up after itself. 80 checks,
all passing.

Two bugs it caught, both real:

A card that has never been held has no meta row for `published` or
`moderation`, so the board query's equality test excluded every new card. The
read side defaults both; the query has to agree with the read side or the two
disagree about what exists.

`wp_delete_user` lives in `wp-admin` and is not loaded on the front end or in
CLI. The privacy tool runs in admin, so this was invisible there and fatal
anywhere else, including a delete-my-account button on a page. It also deletes
the user's posts unless they are reassigned, which was quietly destroying the
team and every other member's record with it.

## Not built yet

The pages: the board itself, the card editor, sign-in, sign-up, the team
pages. Introductions. The moderation screens. Turnstile on the public forms.
