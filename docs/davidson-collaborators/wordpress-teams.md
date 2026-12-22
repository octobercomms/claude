# Teams

One page and one shortcode, not a page per team. A team is not a public post
type: it has no permalink, stays out of the sitemap and does not turn up in a
site search. The page shows the index, one team, the form to start one, or an
invitation to answer, by what is in the query.

## What a team is

A post, because it has an author (the lead), a title, a status and a life of
its own. Its members are a JSON list on the post rather than posts of their
own: a membership has no life apart from its team and a team has at most
twelve.

Every entry needs an architect registered with ARB or RIAI, so a team cannot
be created without one named. The registration is recorded as given and never
verified here. Checking it is the Foundation's job at entry, not a form's.

One person may lead two teams. A person can honestly be part of more than one
entry, and a limit stops one account filling the board with teams nobody is
in.

## The invitation

A lead can name someone who has not joined the board. Until that person
confirms, their name is someone else's assertion that they are involved, so
nothing about them is shown publicly and the board holds the invitation.

- The link carries the token and nothing else. The team id would add nothing
  and would name the team to anything that sees the URL before the person
  opens it.
- Both answers are POSTs with a nonce. A GET that confirms a membership would
  be followed by every link checker and mail scanner between the lead and the
  person they asked.
- Saying no removes the row outright rather than marking it declined. Someone
  who says they are not involved should not leave a trace on another person's
  team saying they were asked.
- On confirming, the address and the token are dropped from the team: the
  account holds the address from then on.
- Answering does not require an account. Someone named in a team should not
  have to join the board to say whether they are in it.

## What the public sees

The team's name, lead, angle, confirmed members, open roles, and when it is
closing to new members. Not the ARB or RIAI number, which identifies a named
professional and which the board has no reason to publish: that is shown to
the team and to the Foundation only. Not an unconfirmed name, and never an
address.

A team marked complete leaves the index but keeps its page, so a link already
sent still works.

## Four bugs the tests caught

**A folded form swallowed its own errors.** The create-team form sits in a
`<details>`, which reopened only when the error was on the name field. An
error anywhere else and the form folded shut with the message hidden inside
it, so the page looked like it had done nothing.

**A failed introduction discarded what was written.** Someone writes a few
sentences they have thought about, the send fails, and it is gone. The message
now comes back with the error, in the right card, already open.

**The decline button rendered as a second black button.** A class alone loses
to `button[type="submit"]`, so "no, take my name off" came out styled as a
button with an underline through it. Two answers that look equally weighted is
the wrong shape: saying yes joins a public team, saying no only removes a
name.

**Every unfilled grid cell was painted black.** The grid drew its hairlines as
a black background behind 1px gaps, which is the usual trick and fails as soon
as a row is not full: nine cards in four columns ended in three black boxes,
and one team filled a quarter of the row and painted the rest. Each card now
draws its own hairline with a shadow that lands in the gap, so neighbours
share one line and an empty cell draws nothing.

A fifth was in the tests rather than the code, and worth recording because it
hides real failures: `innerText` returns text as rendered, so anything under
`text-transform: uppercase` comes back uppercased. A check for a lowercase
string against a styled element fails whatever the data says.

The suites also changed shared data and then asserted on it, so one failed
whenever another had run first. Each now re-seeds.

## Tests

| What | Covers |
|---|---|
| `test/team-verify.js` | The lifecycle: create, invite, accept, decline, limits, someone else's team, completing. |
| `test/team-shots.js` | Screenshots, contrast, labels, phone overflow and tap targets. |
| `test/grid-check.js` | That an unfilled grid cell paints nothing, and that cards still draw hairlines. |

Measured on the team pages: contrast 14.03:1 on teal and 21:1 on white, every
field labelled, no tap target under 24px, no overflow at 390.

Tap targets apply WCAG 2.5.8's inline exemption, which covers a target "in a
sentence or otherwise constrained by the line-height of non-target text". An
inline link's box is its font's content box, so line-height cannot lift it to
24px; only padding or `inline-block` can, and either distorts the text it sits
in. The exemption is applied rather than the typography bent to pass a check
it was never meant to fail.
