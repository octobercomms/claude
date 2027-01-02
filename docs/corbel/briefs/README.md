# Briefs

A brief is what was **agreed** before a build started. A plan is how the build
intends to get there. They are different documents with different authority,
and they are kept apart here because conflating them has already cost this
project a week of work.

## The rule

1. **A brief outranks a plan.** Where an implementation plan in `docs/corbel/`
   departs from the brief it serves, the plan is wrong until Daniel says
   otherwise.
2. **A departure is written down.** A plan that knowingly diverges says so, in
   the plan, naming the brief and the reason, and carries sign off. Silently
   superseding a brief is the failure this folder exists to stop.
3. **An agreed decision has to land here as a file.** A conversation, a chat
   message or a claude.ai artifact link is invisible to every session after
   the one that heard it. Each session starts with no memory; what it reads is
   the repository plus the message in front of it. A link is neither.
4. **A brief names its source.** Artifact URL, conversation date, whatever it
   was. The file is the copy sessions read; the source is where it came from.

## Why

`produce-studio.md` is the worked example. The studio layout was agreed and
mocked, then production shipped six co-equal nav rows instead. Nobody
overruled it. The mockup existed only as an artifact link, so the one session
that had read it extracted the three data-model fields it needed, wrote those
into `video-batch-plan.md`, and left the IA behind. From then on the plan was
the brief, and the plan said nothing about consolidation. Four sessions built
against it.

The same mechanism is why `CLAUDE.md` points at `agent-guide.md`: a wrong line
in that file survived six sessions unnoticed, because nothing loaded it and
nothing tested it.

## The design side of the same problem

A brief stops the *decision* getting lost. It does nothing about the slower
failure, which is a decision that survives into a build nobody judged as an
experience. Code gets reviewed here; screens did not.

So `.claude/agents/ux-critic.md` is a standing agent with the remit to hold
the UX and UI bar and to argue against the easy route. Any screen, flow or IA
change goes past it before being built and again before shipping. On design
its view outranks the engineering agent's convenience; it never approves or
merges, and Daniel decides.

Brief it to bring design rather than to audit a plan. The first time it ran it
answered exactly what it was asked, priced every item, and said nothing about
how the screen feels to use. That is what happens when an engineer writes the
brief, and it is recorded in the agent's own definition so it is not repeated.

## Current briefs

| File | Covers | Status |
|---|---|---|
| `produce-studio.md` | Produce → Studio, the four-panel editor and the consolidation | Partly built. Nav renamed 9 November. Daniel then decided the full consolidation (Studio, Design, Library) and a dark theme, superseding two pushbacks; Batch and Visualise are open, and the client-login and phone collisions are being checked |
| `xero-write-freeze.md` | Why Corbel reads Xero and does not write to it: the 236 fictional transactions the pre-coding job wrote into the live org, the eight hard rules, the one write that survives and the shape that keeps it narrow | Done and enforced 7 December 2026. The cron is deleted, the write primitives refuse, `tests/xero-read-only.test.js` guards all of it. Development of the accounts section is stopped; five recommendations from the design review are recorded in the brief and deliberately unbuilt. Open: narrowing the OAuth scopes, which is a reconnect rather than a code change |
| `opportunity-radar.md` | Awards, open calls and submission deadlines: the sources and which of them actually publish a feed, RIBA's content signals and what they permit, matching opportunities to client profiles with stored reasoning, the chase at 30/14/3 days, and the missed-deadline log | Built 10 December 2026, after a RIBA open call for an Architecture in India showcase passed Studio Saar by. Four sources have feeds, eight are scraped, and RIBA Journal refuses bots so it stays off. Open: whether the RIBA member bulletin gets forwarded to an address the module reads, which is the only route to that source |
| `caro-agency.md` | Caro Communications on Corbel: separate deployment, the agency tier, section toggles in Settings, several social accounts per client, analytics-first phasing, the activity report anatomised, the sign-off pipeline, the coverage tracker and the Mailchimp replacement | Scoped and agreed 11 November 2026, **deployment model superseded 1 January 2027** by the single-platform tenancy model: one install on `corbel.plus`, separation by row-level security rather than by separate servers. The rest of the brief stands and is not started. Analytics and the Mailchimp/SES track run in parallel as phase 1; TikTok is phase 4. Open: the six sign-off specifics, and whether targets get a table or a column |
