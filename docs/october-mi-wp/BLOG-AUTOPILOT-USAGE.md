# Blog Autopilot — operator guide

How to run the Blog Autopilot capability of the **October Marketing Platform** plugin
(`dev/october-mi-wp`). This covers the standalone (own-key) flow; connected mode adds
central oversight and platform-run research once the OMI side is built
(`OMI-CONNECTION-BRIEF.md`).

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
person — this is the byline), how often, target length, and what happens when a post is
written (**wait as a draft for your author to approve** — recommended — or go live
immediately).

Saving the brief does not move your next post. Only changing **how often** reschedules it.

**If it stops:** tick **Email me** and give an address. Leave the address blank and it goes
to the site's admin email. See section 7.

## 5. Switch it on

**Autopilot → Turn autopilot on.** This is the master switch and it lives on that panel,
beside the sentence describing what it will do.

## 6. Watch it

The **Autopilot** panel states what is actually going to happen, worked out from the same
checks the scheduler makes rather than from the switch alone. It has eight states:

| It says | It means |
|---|---|
| Not set up yet | No API key, or the site has never been learned. A checklist shows what is left. |
| Off | The switch is off. Nothing will be written. |
| On but it cannot write | The next run will be skipped: cost cap reached, rate limited, or the capability switched off in Settings. The reason and the date of the last post are given. |
| On but no run is scheduled | The cron event has gone. Save the brief to schedule one. |
| Overdue | A scheduled run is more than twelve hours late. WP-Cron fires on site visits, so this happens on quiet sites. |
| The last run failed | With the error and the date. The topic goes back into the plan automatically. |
| The first post is due… | On and scheduled, nothing produced yet. |
| Running | On, scheduled, producing. Only this state prints "You do not need to do anything", and only when the stop alert is switched on. |

Drift of under twelve hours is normal and is not reported.

While it is running, the panel also says where a stop alert would go. With the alert off it
says nothing is watching, and drops the "you do not need to do anything" line, because
without it you do.

## 7. If it stops

The screen above is only read by somebody who opens it. The alert is for the rest of the
time. One email when autopilot stops writing, one line when it starts again, and nothing in
between.

### What it will email about

| Cause | What happened |
|---|---|
| The content engine is not configured | No API key, or one rotated or revoked somewhere else. |
| The monthly cost cap is full | Generation is blocked until the cap is raised or the month rolls over. The cap is set in US dollars. |
| No run is scheduled | The WordPress scheduled task has gone. Usually a caching or optimisation plugin clearing them. |
| Scheduled runs have stopped firing | Nothing has run for three days or more. |
| Could not write the last post | A scheduled run errored. Headed differently from the rest, because it will try again on the cadence with the topic back in the plan. |

### What it will not email about

- **Autopilot switched off.** That is a decision, not a fault.
- **A site that was never set up.** Same reason.
- **A run less than three days late.** WordPress runs scheduled tasks when somebody visits
  the site, so a quiet week makes every site late. The screen calls it overdue after twelve
  hours, which is right for somebody reading it and far too eager for an inbox.
- **The per-hour limit on manual generation.** It clears itself within the hour and no
  scheduled run was missed.
- **A "Write one now" that failed.** You were watching when it did, and the error is on the
  screen. Only a failed *scheduled* run is emailed about.
- **The capability switched off in Settings.** Switching it off stops the watchdog too.
  Nothing is left running to send the email, which is the right outcome for a switch
  somebody has just thrown.

### How often

A cause has to be there on two checks at least six hours apart before anything is sent, so
a deploy or a key swapped and swapped back passes quietly. After that it is one email for
that cause, however long it lasts: a cost cap full for a month sends one, not sixty. When it
recovers you get a single all-clear, and only if an alert went out first.

The watchdog runs on its own twice-daily schedule, plus an hourly check whenever somebody
opens wp-admin. It is deliberately not the autopilot's own schedule: a check riding on that
could never report that schedule having stopped, which is the most common way this breaks.

**The one case nothing can report:** deactivating the plugin itself. Nothing is left running
to send an email. Everything short of that is covered.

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
`OMI-CONNECTION-BRIEF.md`.
