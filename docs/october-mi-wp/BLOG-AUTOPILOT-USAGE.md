# Blog Autopilot — operator guide

How to run the Blog Autopilot capability of the **October Marketing Platform** plugin
(`dev/october-mi-wp`). This covers the standalone (own-key) flow; connected mode adds
central oversight and platform-run research once the Corbel side is built
(`Corbel-CONNECTION-BRIEF.md`).

## 1. Install & enable

1. Install/activate the plugin. A top-level **October Marketing** menu appears.
2. **Settings → Capabilities:** tick **Blog Autopilot**. (Untick anything you don't want —
   disabled capabilities add nothing.)
3. **Settings → Content engine (Claude):** choose **Use my own Claude API key** and paste
   it (stored encrypted, shown only as a mask afterwards). Optionally set a **Monthly cost
   cap (USD)** as a safety rail (0 = unlimited).

The order below is enforced by the code, not merely recommended: planning is refused
before the site has been learned. The **Autopilot** panel at the top of the screen shows
the same steps as a checklist and ticks them off.

## 2. Teach it your business

**Company knowledge → Learn my business.** It reads your own published pages and posts and
builds a profile: positioning, products, ICP, brand voice, themes, an internal-link map,
and author hints. Re-learn any time your site changes. Until this is done autopilot skips
every scheduled run.

## 3. Plan topics

**Schedule → Plan topics.** It builds a pillar/cluster plan of specific topics grounded in
what it learned (no invented search volumes). Autopilot works through it one topic per
cycle, and tops it up automatically before it runs out. "Add more topics" extends it by
hand.

## 4. Set the brief

**Content brief:** topics/focus, audience, tone of voice, the **attributed author** (a real
person — this is the byline), how often, **category**, target length, and what happens when
a post is written (**wait as a draft for your author to approve** — recommended — or go live
immediately).

**Category** is a fallback, not an instruction. Each post is filed under whichever of your
existing categories fits it best, chosen by the writer from the list your site already has.
This setting is where a post goes when none of them fit. Autopilot never creates a category
on its own: one that invented taxonomy weekly would make a mess nobody is watching for.
Section 4b is the one route to a new category, and it is a button you press.

Saving the brief does not move your next post. Only changing **how often** reschedules it.

## 4b. Categories

Autopilot files posts; it does not invent taxonomy. A category shows in your URLs, your
menus and your archive, and Google keeps what it has indexed, so creating one is always a
button somebody presses. There are two moments when that button appears, and never both at
once.

**A site with no categories.** Everything lands in Uncategorized however well the post is
written, so the Autopilot screen offers the pillars your content plan is already organised
around. One field per pillar, above the two columns. Edit a name, or clear a field to leave
that one out, then create them. The names are written as planning labels, so shorten any
that would read oddly as an archive heading.

This is offered once. Creating anything makes the site a site with categories, so the panel
goes for good and the rest are yours to add under **Posts → Categories**. **We do not use
categories** closes it for good too, and that one is permanent rather than snoozed: not
using categories is a decision about the site, not an observation that ages. Posts keep
going to Uncategorized, and you can still add categories by hand whenever you want.

While the panel is showing, the **Turn autopilot on** button is deliberately not the loud
one, and the line beside it says to set the categories up first: switching on writes the
first post within a couple of minutes, and on a site with no categories the only thing that
guarantees is another article in Uncategorized. Switch it on anyway and the panel says so
there too, while there is still time to act on it.

**A site that already has categories** keeps the scheme it has. Nothing proposes more. A
tool that asks "what categories are you missing?" answers every time it is asked, whether or
not anything is missing, and a year of saying yes to that leaves an archive of eleven
categories with two posts each.

Instead a missing category has to prove itself. When a post is written, offered every
category you have, and matches none of them, that is recorded. After four of those, the
**Content brief** card lists the posts and offers one category, named from the pillar most
of them were planned under. The posts are the evidence, so you can read them and judge.

- The record is kept whether or not the post was caught by the **Category** fallback. Where
  a post ends up is a different question from whether something is missing. The panel says
  which category they went to, so nothing reads as broken when it is not.
- **Do not add one** clears the record and holds the question for three months. It is not
  permanent: content drifts, and a gap still there in a quarter is worth raising again. When
  it does come back it says when you last dismissed it, because every post behind it was
  written after that date.
- Creating a category clears the record too, and lifts any earlier dismissal.
- A post on a site with no categories is never counted. There was nothing to choose from.

**If it stops:** tick **Email** and give an address. Leave the address blank and it goes
to the site's admin email. See section 7.

## 5. Switch it on

**Autopilot → Turn autopilot on.** This is the master switch and it lives on that panel,
beside the sentence describing what it will do.

**The first post is written straight away**, within a couple of minutes, on a site that has
never produced one. Every post after it follows the cadence, so a weekly site gets its
second one seven days later. This used to wait a full cadence, which meant switching
autopilot on produced nothing for a week and left you unable to tell a working system from
a broken one. A post you wrote yourself with **Write one now** counts, so a site that has
already seen output goes straight onto the cadence.

## 6. Watch it

The **Autopilot** panel states what is actually going to happen, worked out from the same
checks the scheduler makes rather than from the switch alone. It has eight states, one of which is worded two ways:

| It says | It means |
|---|---|
| Not set up yet | No API key, or the site has never been learned. A checklist shows what is left. |
| Off | The switch is off. Nothing will be written. |
| On but it cannot write | The next run will be skipped: cost cap reached, rate limited, or the capability switched off in Settings. The reason and the date of the last post are given. |
| On but no run is scheduled | The cron event has gone. Save the brief to schedule one. |
| Overdue | A scheduled run is more than twelve hours late. WP-Cron fires on site visits, so this happens on quiet sites. |
| The last run failed | With the error and the date. The topic goes back into the plan automatically. |
| The first post is being written now | On, nothing produced yet, and the run is within the hour. What you see straight after switching it on. |
| The first post is due… | On and scheduled, nothing produced yet, and the run is further off than an hour. |
| Running | On, scheduled, producing. Only this state prints "You do not need to do anything", and only when the stop alert is on and posts publish themselves. |

Drift of under twelve hours is normal and is not reported.

In every state but the checklist, the panel also says what the alert is doing: where a stop
email would go while it is running, whether one has already gone after a stop, or why one
is not coming when the state is not an emailable stop. With the alert switched off it says
nothing is watching, offers a one-click switch in place, and drops the "you do not need to
do anything" line, because without it you do. That line is also dropped when posts wait as
drafts, since somebody has to approve them.

## 7. If it stops

The screen above is only read by somebody who opens it. The alert is for the
rest of the time. One email when autopilot stops writing, one line when it
starts again, and nothing in between.

### What it will email about

| Cause | What happened |
|---|---|
| The content engine is not set up | No API key, or one rotated or revoked somewhere else. |
| The monthly cost cap is spent | Generation is blocked until the cap is raised or the month rolls over. The cap is set in US dollars. |
| The next post is not booked in | The WordPress scheduled task has gone. Usually a caching or optimisation plugin clearing them. |
| The next post is overdue | Nothing has run for three days, or half the cadence if that is longer. A monthly site gets two weeks before this counts. |
| No posts are being written | The outcome rather than the mechanism: two cadence periods have passed with nothing published. This is what arrives when a fault lasts. |
| The last run failed | A scheduled run errored. Headed differently from the rest, because it will try again on the cadence with the topic back in the plan. |

Every email names the site, how long it has been down, how many posts that
works out to, the date of the last one and what state it is in, and what to do
about it. A draft waiting for review is said to be waiting for review, because
"last post 3 December" reads as healthy when the post is still sitting in the
queue.

### What it will not email about

- **Autopilot switched off.** That is a decision, not a fault.
- **A site that was never set up.** Same reason.
- **A run less than three days late** (or less than half the cadence). WordPress
  runs scheduled tasks when somebody visits the site, so a quiet week makes
  every site late. The screen calls it overdue after twelve hours, which is
  right for somebody reading it and far too eager for an inbox.
- **The per-hour limit on manual generation.** It clears itself within the hour
  and no scheduled run was missed.
- **A "Write one now" that failed.** You were watching when it did, and the
  error is on the screen. Only a failed *scheduled* run is emailed about.

In each of those cases the Autopilot panel says so in as many words, rather
than telling you an email is on its way.

### How often

A cause has to be there on two checks at least six hours apart before anything
is sent, so a deploy or a key swapped and swapped back passes quietly. After
that it is one email for that cause, however long it lasts.

A fault that persists produces two emails and then stops. The first names what
broke. Weeks later, once the missing posts add up, the second names the outcome
("no posts are being written") with the count. A cost cap full for a month
sends two, not sixty. When it recovers you get a single all-clear, and only if
an alert went out first.

"Recovers" means producing posts again. A state that is neither broken nor
writing, such as a run that is late but not late enough, or a "Write one now"
that failed, holds the alert open rather than closing it. Nothing is sent
either way until something is actually being written.

### What is watching, and what is not

The watchdog is its own twice-daily scheduled task, plus an hourly check
whenever somebody opens wp-admin. It is deliberately not the autopilot's own
schedule: a check riding on that could never report that schedule having
stopped, which is the most common way this breaks.

Four things it cannot report, and none of them is a bug:

- **WP-Cron itself stopping.** The watchdog is a WordPress scheduled task too.
  If the site gets no traffic at all, nothing runs, including this. Opening
  wp-admin triggers the check. A real server cron (`wp cron event run --due-now`)
  removes the gap entirely and is worth setting up on a low-traffic site.
- **A site that has never published through autopilot.** The outcome check
  measures from the last post, so it has nothing to measure from yet. The
  mechanism causes above still work.
- **The capability switched off in Settings.** Switching it off runs the
  module's teardown, which clears the watchdog with it. Nothing is left running
  to send the email, which is the right outcome for a switch somebody has just
  thrown.
- **Deactivating the plugin.** Same, and more so.

## 7b. Hero images

Each post gets a featured image if it can. Two routes, in order:

1. **Your media library.** The best existing image is scored against the article, and where
   the engine is available Claude picks the strongest match or rejects them all. Free.
2. **Generated**, if nothing fits. A paired site asks the platform first, because that is
   where the image key is meant to live. The platform has no image endpoint yet, so that
   call comes back empty and the site falls back to its own **Gemini image API key**
   (Settings → For each generated post). Without a key, nothing is generated.

Set the behaviour in Settings: library then generate, library only, or off.

A post with no featured image now writes a line to the log saying why, naming whether the
site is paired and whether a Gemini key is set. Before, it failed silently and the only
evidence was the post itself.

## 8. The Schedule

One table, not two. Planned topics with the date each is due, a line marking today, then
the posts that exist, newest first. A planned row shows no date when autopilot is off or
blocked, because there is none to show.

Dates are marked `~`. WordPress runs scheduled tasks when somebody visits the site, so a
post can arrive a few hours late; beyond about eight weeks the dates drop to the month
rather than naming a day the arithmetic cannot support.

One set of words covers the whole life of a topic:

`Planned` → `Next up` → `Writing now` → `In review` → `Published`

A written row links to the post and carries its real status. A row reading **Not written /
Did not run** is a topic a failed run claimed before the article existed; **Put back in the
queue** on that row returns it without touching anything else. **Clear unwritten topics**
removes the unwritten ones and leaves the record of what was published.

## 9. Writing one by hand

**Write a specific post** takes a topic and writes it now. Leave the field blank, or use
**Write one now** on the Autopilot panel, to take the next planned topic instead.

The work runs in the background (nothing blocks your site). Each post is bylined to your
author, with meta description, tags, FAQ, and JSON-LD schema (`BlogPosting` + `Person`
author + `FAQPage`).

## Safety & cost

- Model HTML is sanitised (`wp_kses`) before it's saved — never trusted as raw HTML.
- The API key is encrypted at rest and never sent to the browser or logged.
- The **monthly cost cap** blocks all generation (manual and scheduled) once reached; a
  **rate limit** caps on-demand generation at 12/hour. Autopilot skips (and logs) a run if
  either would be exceeded.
- Settings shows this month's estimated spend and call count. Prices are estimates; set real
  rates via the `octobermi_model_prices` filter.

## Connected mode (later)

Tick **Settings → Platform connection** and pair with a token to let October oversee the
site centrally, use a **managed key** (never stored on the site, revocable from the
dashboard), and pull heavier research. Requires the platform-side endpoints in
`Corbel-CONNECTION-BRIEF.md`.
