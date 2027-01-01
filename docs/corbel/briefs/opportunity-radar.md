# Opportunity Radar: awards, open calls and submission deadlines

**Source:** Daniel's brief of 10 December 2026, written after RIBA announced an
Architecture in India showcase that Studio Saar, a Caro client, was not in. The
open call went to RIBA members and did not reach Carolyn's inbox. Nobody at Caro
or at the client was watching RIBA bulletins, so the opportunity was lost without
anyone knowing it existed. Everything in the "What was actually checked" section
below is this session's own probing of the live sources on 10 December 2026, not
Daniel's brief, and where the two disagree the probe is what the code follows.

**Where an implementation plan or a roadmap item disagrees with this file, this file wins**
until Daniel says otherwise.

**Status: phases 1 to 4 built, including the screens, 10 December 2026.** The
engine polls 13 sources, detects change against a region hash, extracts
structured fields, matches against client profiles with stored reasoning, alerts
the account lead, chases at 30, 14 and 3 days, sweeps missed deadlines and sends
the Monday digest. It runs on Corbel's own scheduler and is driveable by hand
through `POST /api/opportunities/poll`. The working surface is **Open calls** in
the rail, admin-only: Radar, This week, Clients & owners, Sources. What is not
built: Slack alerts, one-click decisions from the email, and per-client scoping
so a non-admin could be let in. Five decisions are still open with Daniel, at
the end of this brief.

---

## Why this exists

One person's membership inbox is not a system. The failure is not that Carolyn
missed an email; it is that the agency had no way to know an open call had
opened. That repeats across every body in the list below, and it is silent: a
missed deadline produces no error, no ticket and no record. The only evidence is
an announcement, months later, naming someone else.

So the module's job is not to watch pages. A page watcher tells you RIBA posted
something. This has to tell you RIBA posted something **Studio Saar qualifies
for**, and who needs to act. That is the part worth building rather than buying.

---

## What was actually checked

The brief says to check each source for a feed before writing a parser. Done on
10 December 2026, against the live sites. The results changed the source list.

| Source | Feed | What was found |
|---|---|---|
| Architects' Journal | **yes** | `architectsjournal.co.uk/feed`, WordPress, 10 items. Declared in the page head. |
| Architecture Foundation | **yes** | `architecturefoundation.org.uk/news.rss`, 15 items. Declared in the page head. |
| Dezeen | **yes** | `dezeen.com/feed/`, 50 items. robots sets `Crawl-delay: 1`, which the fetcher honours. |
| Architecture Today | **yes** | `architecturetoday.co.uk/feed/`, WordPress, 10 items. |
| RIBA awards | no | `/feed` and `/rss` both 404. Scrape. |
| RIBA competitions | no | As above. |
| RIBA exhibitions | no | As above. |
| RIBA what's on | no | As above. |
| Design Museum | no | `designmuseum.org/whats-on` serves 200 with no feed declared. Scrape. |
| London Design Festival | no | 200, no feed declared. Scrape. |
| World Architecture Festival | no | Redirects to a per-year path (`/WAF2026/en/page/home`), which the source config has to carry rather than assume. |
| Civic Trust Awards | no | Apex redirects to `www`. Scrape. |
| **RIBA Journal** | **blocked** | `ribaj.com` answers **403 to any bot**, site-wide, homepage and both feed paths. It cannot be polled. |

Three things in that table are worth keeping in front of whoever works on this
next, because each one is a wrong assumption waiting to be made again.

**The RIBA paths in the brief do not exist.** `architecture.com` now redirects
to `riba.org`, and `riba.org/awards-and-competitions` is a 404. The live pages
are `riba.org/explore/awards/`, `/explore/competitions/` and
`/explore/exhibitions/`, plus `riba.org/whats-on/`. A parser written against the
paths as briefed would have returned nothing and looked like a working scraper
finding no news, which is the failure mode this module exists to prevent.

**RIBA Journal cannot be monitored, and that is not a bug to fix in code.** It
refuses every request that is not a browser. Getting at it means either Daniel's
member session, which is a credential this module deliberately does not hold, or
a change on RIBA's side. It stays in the source table marked inactive with the
reason recorded, so nobody adds it again believing it works. See open question 3.

**`dezeenawards.com` is not a separate site to poll.** It does not answer; Dezeen
Awards is a section of `dezeen.com`, so the Dezeen feed plus the `/awards/` page
covers it.

### RIBA's robots.txt makes a statement the module has to answer

`riba.org/robots.txt` carries Cloudflare Content Signals:

```
User-agent: *
Content-Signal: search=yes,ai-train=no,use=reference
Allow: /
```

and then disallows every named AI crawler, `ClaudeBot`, `anthropic-ai`,
`Claude-Web`, `GPTBot`, `CCBot`, `Google-Extended` and a dozen more.

Read it exactly as written:

- A generic agent is **allowed** (`User-agent: *`, `Allow: /`), with no
  crawl-delay set.
- `ai-train=no` forbids training or fine-tuning on the content. Nothing here
  trains on anything.
- `use=reference` permits using the content as a reference, which is what a
  deadline, a link and an eligibility line are.
- `ai-input` is **not set**, and the spec RIBA quotes in its own file says an
  omitted signal "neither grants nor restricts permission". So passing a changed
  page region to Claude to pull a deadline out of it is neither permitted nor
  forbidden by RIBA. It is Daniel's call, and the module is built so the call can
  change without a rewrite.

What that produces in code:

| Rule | Where it lives |
|---|---|
| Fetch under an honest descriptive UA, never a named AI crawler's | `opencalls/http.js` |
| Never impersonate a browser to get past a block | Why RIBA Journal stays inactive rather than being worked around |
| Read robots before polling, cache it, honour `Crawl-delay` | `opencalls/robots.js` |
| Record the `Content-Signal` per source and store it | `opp_sources.content_signal` |
| A source may be polled with no Claude call at all | `opp_sources.allow_ai_extract`, false means keyword-only |
| Never train on fetched content | No fetched content leaves the box except to the extraction call |

`allow_ai_extract` exists for the source that eventually says `ai-input=no`. Set
it false and that source still gets polled, hashed and alerted on by keyword; it
just loses structured extraction. Without that flag the only options would have
been to ignore the signal or to drop the source, and both are worse.

---

## The five open questions, and the answer taken

Daniel asked five. Four are answered here by construction, which means the code
already assumes an answer and changing it is work. The fifth is his.

**1. Caro-only, or an October module sold across clients? Answered: multi-client
from the start, because Corbel already is.** `opp_client_profiles` is keyed on
`clients(id)`, the table every other Corbel suite hangs off. So profiles are
per-client inside one deployment on day one, and no migration is needed to serve
more clients. Caro runs as its own deployment (see `caro-agency.md`), so
"multi-tenant" in the sense of one database serving two agencies is not what this
needs, and inventing a `client_name` text column as the brief's data model does
would have created a second, divergent list of clients.

**2. Who owns triage? Answered: the client profile names the owner, and a client
with no owner gets no alerts.** `opp_client_profiles.owner_email` is required for
alerting; `owner_user_id` carries in-app ownership. An alert with no named owner
is the inbox problem in a new place, so the module refuses to create one: the
weekly digest lists every active client whose profile has no owner, which turns a
silent gap into a visible line. The shared address is `ALERT_EMAIL`, the
convention the rest of Corbel already uses, overridable per deployment in
`opp_settings.shared_recipients`.

**3. Do any sources sit behind a member login? Answered, and it is worse than
expected for one source.** None of the twelve working sources needs a login. RIBA
Journal refuses bots outright. **This one is Daniel's:** the module will not hold
his RIBA member credentials, and it will not pretend to be a browser, so RIBA
Journal stays off until he decides otherwise. The practical alternative is that
the RIBA member bulletin he already receives gets forwarded to an address the
module reads, which turns the thing that failed into a source. That is a change
of approach rather than a parser, so it is not built.

**4. Entry fees: track budget against awards spend? Answered: capture, do not
budget.** `opportunities.entry_fee` and `currency` are extracted and shown, and
`opp_matches` records what was entered, so the quarterly review can total actual
spend per client from real decisions. A budget ceiling with approvals is a
different feature and would need a figure per client that nobody has set. Fees
are quoted in whatever currency the body states, never converted.

**5. Press opportunities and editorial callouts too? Not in v1, and the schema
does not block it.** `opportunities.type` is a text column with four values
today. Adding `press_callout` is one classifier prompt change and one filter
chip. It stays out now because the eligibility test for an award entry is a
property of the practice, while the test for an editorial callout is a property
of a specific project, and the matching prompt for the second is a different
problem. Worth doing second, not first.

---

## Where this departs from the brief, and why

**Polling runs in Corbel's own scheduler, not in n8n.** The brief's reason for n8n
is to keep polling outside the main app. Corbel's backend already registers 60-odd
crons in `services/scheduler.js` and already polls external sources from them,
the Tender Agent among them. Putting this one job in n8n would mean the only
unversioned, untested, unmonitored part of the module is the part that decides
whether it runs at all, and a silently stopped poller is indistinguishable from a
quiet week. In-process it gets the repo's own tests, the deploy and the error
digest.

Nothing is lost if Daniel still wants n8n driving it: `POST /api/opportunities/poll`
runs the same job, so an n8n cron can call the endpoint and the logic stays in one
place either way.

**This reuses the Tender Agent's shape, deliberately.** `services/tender/` already
solves most of this for public-sector tenders: a source registry, a polite
throttled fetcher, hash-based change detection, Claude classification, a scored
verdict with a written reason, and a digest email. Opportunity Radar is the same
machine pointed at award bodies and matched against many client profiles instead
of October's one bid profile. Read `services/tender/ingest.js` before changing
ingest here; the two are close enough that a lesson learned in one applies to the
other, and far enough apart that merging them would serve neither.

The one thing not shared is the HTTP client. `tender/http.js` puts a contact email
address in its user agent, which is a reasonable thing for a crawler to do and is
Daniel's own address to offer. `opencalls/http.js` carries no personal data,
because this module fetches from a dozen publishers rather than a handful of
government portals, and a crawler UA is a public broadcast. Both are defensible;
they are just different calls, so the code is separate and says so.

**Table names are prefixed.** The brief's `sources`, `matches` and `alerts` are
too generic for a database with 269 migrations and no schema namespacing. Built as
`opp_sources`, `opportunities`, `opp_client_profiles`, `opp_matches`, `opp_alerts`,
`opp_settings`.

---

## Data model as built

| Table | Carries |
|---|---|
| `opp_sources` | name, issuing body, url, `parser_type` (`rss` or `page`), `parser_config` JSONB, `check_frequency`, `active`, `last_checked`, `last_status`, `last_hash`, and the robots state: `robots_allowed`, `robots_crawl_delay`, `content_signal`, `allow_ai_extract` |
| `opportunities` | source, `external_ref`, title, type, issuing body, url, `opened_at`, `deadline`, eligibility text, `entry_fee`, currency, `first_seen`, `status`, `raw_content`, `content_hash`, `needs_manual_check`, `extracted_at` |
| `opp_client_profiles` | keyed on `clients(id)`: sectors, project types, regions, memberships, practice size, eligible awards, notes, `owner_email`, `owner_user_id` |
| `opp_matches` | opportunity, client, `match_score`, `match_reason`, `scored_hash`, `owner_user_id`, `status`, `outcome`, `decided_at` |
| `opp_alerts` | match, channel, `sent_at`, recipient, `reminder_stage`, unique on (match, stage, recipient) |
| `opp_settings` | `match_threshold` default 0.6, `shared_recipients`, `digest_day` |

A source is a URL plus a parsing rule plus a frequency, in a row, so a new body is
config and not a deploy. `parser_type` is the only thing that needs code, and
there are two of them.

**The status vocabulary carries three words the brief did not name, and all three
exist to keep one number honest.** The missed count is what this module is judged
on, so anything that is not a miss must not be filed as one:

- `closed_before_seen`: the deadline had already passed the first time Corbel saw
  the page. The agency never had a chance at it.
- `awaiting_outcome`: the deadline passed while it was marked `entering`.
  Somebody committed to it and most likely entered it. Sweeping those into
  `missed` would report a good quarter as a catalogue of failures, so they are
  held as a question for a person instead: did we enter, and what happened.
- `not_pursued`: the deadline passed on a pair that scored below the threshold.
  Matching stores every scored pair, including the ones it rejected, so a call
  with four clients scored and one above the line has three rejected rows
  sitting behind it. The first version of the sweep had no score condition and
  turned all three into misses on the day the deadline passed, which put the
  module's headline number out by a factor of the client list. Below the line is
  a judgement Corbel already made and nobody was ever asked about. It is reported
  in its own column, never in the missed one.

`entered`, `declined` and the outcomes (`won`, `shortlisted`, `lost`) are only
ever set by a person. Nothing automatic writes them.

---

## Hard rules

These are the ones a later session would otherwise undo.

1. **A missing field is null, never a guess.** A wrong deadline is worse than no
   deadline, because a wrong one gets trusted. No parseable deadline sets
   `needs_manual_check` and the opportunity still appears, flagged.
2. **The match reason is stored, not recomputed.** The account lead reads why Corbel
   thinks a client qualifies before spending a day on an entry. A score with no
   reason is not actionable, and a reason regenerated later is not the one the
   decision was made on.
3. **Change detection hashes the configured region, not the page.** A cookie
   banner, a nav rebuild or a rotating "related stories" block must not read as a
   new open call. This is why `parser_config` carries a selector.
4. **One poll per source per day, and robots decides whether even that is allowed.**
   The fetcher throttles per host and backs off. Nothing here is worth being
   blocked over.
5. **Never impersonate a browser or a named crawler to get past a refusal.** A
   source that says no stays off, with the reason recorded.
6. **A reminder cannot send twice.** `opp_alerts` is unique on (match, stage,
   recipient), so a restart mid-run re-reads rather than re-sends.
7. **A client with no owner gets no alerts, and the digest says so.** Silence is
   never the answer to a missing owner.
8. **Every missed deadline is logged, and nothing else is.** The point is to put
   a number on what the gaps cost, which needs the misses recorded as data rather
   than noticed in conversation. It also needs the number to mean what it says:
   an entry the agency made is not a miss, a call that had closed before Corbel saw
   it is not a miss, and a pair Corbel scored below the threshold and never put in
   front of anybody is not a miss either. The sweep carries the threshold, and
   the tests pin the score condition in the SQL, because it is the one line that
   decides whether the number means anything.
9. **A flagged item must still be chaseable.** The extractor returns null rather
   than guessing, and the chase needs a deadline, so there has to be a way for a
   person to record the date they read off the page:
   `PATCH /api/opportunities/:id/deadline`. Without it the items Corbel was least
   sure about are the ones it would mechanically guarantee to miss.
10. **A commitment is per client, never per opportunity.** Marking a whole
    opportunity "entering" would switch on no chase and name nobody, so the API
    refuses it. `PATCH /api/opportunities/:id/status` takes `new`, `reviewed` or
    `declined` ("not for anybody"); everything else is
    `PATCH /api/opportunities/matches/:id`.
11. **Every email links back into Corbel.** An alert that asks for a decision and
    offers no way to record one becomes another unread message, which is the
    failure this module exists to end.
12. **Below the line is not a miss.** Daniel's call, 11 December 2026. A pair
    scored under the threshold and never put in front of anybody is `not_pursued`
    when its deadline passes, counted in its own column. The missed count is
    reserved for what the agency saw, could have entered, and let go. Reading it
    the other way makes the headline figure scale with the length of the client
    list rather than with anything the agency did.
13. **A source cannot be switched off silently.** `PATCH /sources/:id` refuses
    `active: false` without an `inactive_reason`, and the reason is printed on
    the Sources screen and in the weekly digest. A dark source is a hole in the
    coverage the digest claims, and the original failure here was a channel
    nobody was watching.

---

## Open with Daniel after the design pass

`ux-critic` reviewed the screens before they were built and again before they
shipped, and found five things in the engine that were wrong; those are fixed and
the fixes are in the hard rules above. One question it raised went to Daniel
because it moves the headline figure, and he answered it on 11 December: below
the line is not a miss. That is rule 12 now, and settled. What is left is his to
call, not an agent's:

| Question | Where it stands |
|---|---|
| One name, or two? The rail will read **Open calls** because "Opportunity Radar" is 154px against a 150px lane, while the emails say Opportunity Radar. Rename the emails to match? | Measured, not guessed. Two names for one thing on day one is the cost of leaving it. |
| One-click decisions from the alert email, so the easy cases never need the app | Wanted, but it mutates state from a link, so it needs a single-use signed token and a confirmation page that posts. Not slipped in quietly. |
| Cut `reviewed` from the UI? | Effectively already answered: nothing in the engine or the screens ever writes `reviewed`. Two decisions read better than three, and a status meaning "seen it, did nothing" is how an item leaves triage without a decision. The column stays either way, because the sweep reads it. |
| Who gets the door? The API admits any non-client role; every other global section is admin-only, and the account leads who receive the alerts may be viewers. | Also worth a look at per-client scoping before non-admins are let in: the routes do not filter by `user_clients`, so a viewer assigned to one client can read every client's matches. |
| Is there a sketch for the screens? | There is no mockup in the repo for this module, so the design pass is taste plus the brief. A sketch would outrank it. |

---

## Phasing

| Phase | Scope | State |
|---|---|---|
| 1 | Poll the sources daily, hash, store, alert on a keyword hit | Built |
| 2 | Tables, Claude extraction into structured fields, status tracking | Built |
| 3 | Client profiles, matching with reasoning, targeted alerts | Built |
| 4 | Weekly digest, 30/14/3 reminders, quarterly reporting | Built |
| 5 | Add sources, tune the threshold against what the team acts on | Ongoing, and deliberately not a code change: a source is a URL plus a parsing rule, added on the Sources screen, and the threshold is editable beside the near misses |

The screens came after the engine on purpose: the brief says ship phase 1 before
anything else is designed, and an alert that arrives is worth more than a list
nobody has opened yet. They are built now, at `/open-calls`, as four screens:
**Radar** (the decision queue, with the match reasoning beside each pair),
**This week** (the Monday digest as a page, which is the artefact that goes to
client account meetings), **Clients & owners** (the coverage gaps and the
quarterly figures) and **Sources** (a body added as config).

Two things about them are load-bearing rather than decoration. Every selection
is in the URL (`?call=<id>`, `?client=<id>`), so a row can be sent to the person
who has to decide, and a per-client view of This week is a link rather than a
screenshot. And the queue is drivable from the keyboard: `j`/`k` to move,
`Enter` to open, `e` to mark entering, `d` to decline, `u` to undo, `?` for the
list. Triage is a Monday morning job done in a few minutes, not a browsing
session.

Phase 5 is the one that decides whether this is worth having. The threshold
starts at 0.6 because a number had to be chosen, not because 0.6 is right. What
tunes it is the gap between what Corbel alerts on and what the team acts on, which
only exists once the thing has been running, so the quarterly review reports
entered, won, declined and missed per client specifically so that gap is legible.
