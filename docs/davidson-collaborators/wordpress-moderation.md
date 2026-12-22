# Moderation

Caro administers the board for the Foundation. The people doing it are not
developers and will not read a database, so a decision has to be makeable from
one screen: the card as the board shows it, what was said about it, what has
happened to this person before, and the buttons.

## What was missing

**A card could be reported and nothing could take it down.** The `moderation`
field was read by `davidson_card_is_visible` and written by nothing. There was
no hold, no release, no screen.

**Nothing on any page offered the report.** `davidson_do_report` existed, with
a rate limit and a nonce, and no form anywhere pointed at it. A card could not
be reported at all.

**A report existed only in an email.** It was sent to the alert address and
not stored. Whoever opened that email was the only person who could act on it,
the text was gone if it was deleted, and the link went to WordPress's user
editor, which shows neither the card nor what was said.

**The Teams screen was unreachable.** The post type is registered with
`show_in_menu => 'davidson-board'`, and no menu by that name existed.

## The report, on the card

Folded away on every card but your own, quieter than "Get in touch": grey
rather than black, at the card's own small size. A report control with the
same weight as the card's primary action invites a mis-click, and a
mis-clicked report is somebody's afternoon.

Open to anyone, signed in or not. Someone treated badly by a person on this
board should not have to make an account to say so, and the person they would
be reporting may be the reason they do not want one. Signed-out reporters get
the spam check, which the handler now actually makes rather than showing a
field it ignores.

It says what it does: *this does not hide the card. It tells the people who
run the board, and they decide.* A reported card stays up until someone
decides, which is both true and the only honest thing to say.

## Where a report goes

A table of its own, not the event log. The log is deliberately free of free
text, and these rows hold a sentence one person wrote about another.

| State | Means |
|---|---|
| `open` | Nobody has looked at it yet |
| `held` | Looked at, and the card came off the board |
| `cleared` | Looked at, and there was nothing in it |

Reports settle per person, not per report. Three reports about one card are
one decision, and making a moderator click three times only invites them to
leave the third. Reading them together is also how you tell a real problem
from one person with a grievance.

A settled report is deleted after a year, by a daily task. A sentence about
somebody, kept after it has been dealt with, is a liability rather than a
record. What happened stays in the event log, which names no words.

## Holding a card

The card comes off the board, the account is untouched, nothing is deleted,
and the member is emailed: their card is being looked at, they can still sign
in, and they can reply if they think it is a mistake. They are not told what
was said about them, which would hand them the reporter.

Releasing puts it back and tells them so.

## The screens

| Screen | For |
|---|---|
| Reports | The queue, with a count in the menu like comments |
| Held cards | What is currently off the board, and putting it back |
| Activity | The whole event log, newest first |
| Teams | The post type, now that it has a menu to hang off |

Every decision is a POST through `admin-post.php` with its own nonce, not a
link: a screen that acts on its own GET gets actioned by anything that
prefetches.

## Two layers keep a member out

A collaborator signed into the board never reaches the handler:
`davidson_block_admin_access` redirects them on `admin_init`, which runs before
`admin_post_*`. The handler checks the capability anyway, and that check is
tested directly rather than assumed, because it is all that would be left if
that redirect were ever narrowed.

## Data protection

A subject access request returns that a report was made, when, and what came
of it. **Not the words and not who wrote them.**

A report is personal data about the person reported, so its existence has to
be disclosed. The text is also personal data about whoever wrote it, and two
or three sentences about an incident usually identify their author to the
person they are about, name attached or not. Disclosing the fact and the
outcome answers the request. Handing over the text would expose a second
person who has no say in it, and would make reporting unsafe.

Where a request asks specifically for the substance, that is the Foundation's
call case by case, not a default the code should take for them. Worth putting
in front of them before launch.

On erasure: reports about the person go with their card. Reports they made
about somebody else stay, with their account taken off them. What was said
about another person is not theirs to withdraw, and the Foundation may still
have to act on it.

## Tests

| What | Covers |
|---|---|
| `test/moderation-test.php` | 59 checks: the store, holding, releasing, the log, export, erasure, the purge, and the handler's own capability guard |
| `test/moderation-verify.js` | The whole journey in a browser: report, queue, hold, the public board, release, activity, and what a member cannot do |

A third test bug worth recording, after `innerText` returning rendered case
and the suites sharing data. The report rate limit counts ten an hour against
the client IP and does not reset between runs, so the suite passed, passed,
passed and then failed on the fourth run with every later check cascading off
one rejected report. Clearing it by key did not work either: the helper runs
on the CLI, where there is no `REMOTE_ADDR`, so a key computed there never
matches the one the browser's request made. It is cleared from the options
table instead.

## Still open

- The dormant-cycle sweep. `dormant_cycles` and `confirmed_at` are stored and
  nothing acts on them.
- Whether the Foundation wants the substance of a report disclosed on request.
