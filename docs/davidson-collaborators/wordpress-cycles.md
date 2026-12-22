# Prize years and the dormant sweep

The privacy notice makes a specific promise:

> **Your entry:** until you delete it. We will ask you once a cycle whether
> you still want to be listed. If you do not confirm for three cycles in a
> row, we delete it.

Three obligations, and none of them existed on either board. `dormant_cycles`
and `confirmed_at` were written and never read, nobody was ever asked, and
nothing was ever deleted.

## The bug this turned up first

**Saving a card cleared the dormant counter and never moved the card into the
open cycle.** `davidson_card_is_visible` tests the cycle, so a member carried
over from last year could sign in, save, be told it worked, and still not
appear anywhere. They would have done exactly what the email asked and stayed
invisible, with nothing on the page explaining why.

Confirming is the act of saying *list me this year*, so it now sets the cycle.

## Counting

Derived from the cycle on the card, not read from `dormant_cycles`.

Confirming sets the cycle, so `open - cycle` is already the number of cycles
missed, and it is the same field the board query tests. Two stored numbers
meaning the same thing disagree eventually, and the one that decides a
deletion should be the one the rest of the board already trusts.
`dormant_cycles` is kept in step for the screens and the subject access
export; nothing decides anything from it.

## Opening a year is a deliberate act

Not a cron. The Foundation decides when a prize year begins, and a scheduled
job that quietly deletes people's records on a day nobody chose is the wrong
default for something that cannot be undone.

The screen shows a dry run first: who would be deleted, by name, with how many
cycles they have missed and when they last confirmed. Then the year has to be
typed to confirm. A single button for something that deletes people's records
is one mis-click; typing `2027` is a sentence somebody has to mean.

Order within the run matters. Deletions happen first and the asking happens
last, so nobody is invited to confirm a card the same run has just deleted.

| Step | What |
|---|---|
| Delete | Entries that have missed three cycles |
| Carry | Everyone else, counter brought up to date, off the board until they confirm |
| Clear | Unanswered invitations from the closing cycle |
| Ask | Everyone still here, by email |

## One deletion path

`davidson_erase_member` is shared by the privacy tool and the sweep. There are
two ways a card leaves for good, the person asks or three cycles pass, the
notice promises the same outcome for both, and two code paths doing "the same"
deletion drift until one of them forgets the team rosters.

The deletion is logged **after** the account is gone, so the row carries no
subject id: what is kept is that a deletion happened on that date, which is
what the notice says.

## The annual email

No sign-in link in it. Minting a live token for every member at once, in a
mail nobody asked for, is a lot of working keys sitting in a lot of inboxes
for one administrative round. The mail points at the sign-in page, where they
ask for their own.

Someone on their last cycle is told so plainly. Everyone else is not, because
a deletion warning sent to someone with two years left is just alarming.

## The 60-day invitation limit

The notice says an invitation link stops working after 60 days. It did not:
`invited_at` was stored and never read, so a token minted for a team that
never formed stayed live indefinitely.

An expired invitation is now simply not found, which is the same answer a
wrong token gets. The claim page already says the link is no longer good, and
saying more would tell whoever holds an old link that it was once real and
which team it was for.

Checked in two places: where the invitation is looked up, and again in the
function that writes, so a caller that found the row some other way cannot
spend an expired token.

An invitation with no `invited_at` is treated as live, rather than silently
voiding somebody's pending invitation on upgrade.

## Tests

| What | Covers |
|---|---|
| `test/cycle-test.php` | 48 checks: counting, the dry run, deletion at the limit, invitations, the 60-day expiry, the email, and that confirming puts a card back |
| `test/cycle-verify.js` | The screen: the dry run, a mistyped year, an empty confirmation, what a member cannot reach, and the whole round trip off the board and back |

A fourth test bug, after rendered case, shared data and the rate limit. This
suite set the board to the year 2100 so it would not collide with the seeded
board. That made every seeded card 74 cycles dormant and **deleted the entire
board on its first real run**. It now works relative to the open cycle, where
a current card has missed one when the next opens and is carried, and it puts
the install back as it found it.

## Still open

- Whether the Foundation wants the substance of a report disclosed on request.
- The notice says what survives a deletion includes the discipline and the
  cycle. The board keeps less than that: the event and the date, with no id.
  Keeping less than promised is not a breach, but the notice could be made
  accurate.
