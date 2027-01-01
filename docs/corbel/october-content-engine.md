# October's content engine: programmatic answers at scale

Written 30 November 2026. The live project, replacing the Falcon programmatic
scope (`programmatic-seo-scope.md`), which is parked until the January site
rebuild.

Daniel's goal, in his words: more clients and more money, a real test of
programmatic SEO he can then sell to others, and "content production on
autopilot once Corbel has what it needs". Plus a reason to clean up the existing
site, since old posts get absorbed into the new structure.

Target: around 1,000 pages at 30 to 50 a week, revenue-weighted so the pages
that produce enquiries are written first. Impact expected at 6 to 12 months,
which Daniel has accepted.

---

## Why this one works when the usual agency version does not

Programmatic SEO works when each row is a real-world entity that exists whether
or not you publish a page about it. A flight route exists. A house for sale
exists. "Architecture PR in Manchester" does not — it is a search string
someone hopes people type, and that is the doorway pattern Google enforces
against.

The entity set here is **questions people actually ask**, taken from People
Also Ask, multiplied by **the sectors October serves**. Every row is real on
both axes: Google recorded the question, and the sector is a market October
works in.

The test each row has to pass is not just "does this page answer the search" —
a page can pass that and still be one of six near-identical pages. The second
half is "would someone who read two of these feel they learned different
things". Where the answer is no, the page is written once and not multiplied.

---

## Phase 0 — audit and migrate, before a single new page

Running this first will shrink the plan, which is the point. Some of the 1,000
already exist in worse form.

`contentAudit.js` already fetches a URL, grades it (thin-content score 1–5,
readability, missing sub-topics, a recommendation and a priority), stores the
result, and can push the page into Pipeline → Draft for a rewrite. That is the
per-page judgement already built.

**What is missing, and it is the part that prevents a disaster.** Corbel pulls
Search Console for reporting but does not store impressions and clicks per URL.
So today it can tell which pages are thin, not which are quietly earning. Those
are different questions and only one of them should govern a delete.

The decision, per existing post:

| What it is | What to do |
|---|---|
| Ranks, no equivalent in the new set | Leave it |
| Ranks, but thin | **Keep the URL**, rewrite it as the new page |
| Several thin posts on one topic | Merge into one, 301 the rest to it |
| No traffic, but has backlinks | 301 to the nearest new page |
| No traffic, no links | 410. Do not redirect noise |

Keeping the URL where a page already ranks inherits its age and links instead
of starting from zero. Redirecting everything to the homepage is treated as a
soft 404 and throws away whatever the old page had.

**The harvest.** Each audited post yields two things: what to do with the URL,
and what to keep out of it. The old posts hold October's actual numbers and
opinions, which is exactly the material the new pages need to be worth citing.

**Build:** page-level GSC storage, and a redirect map recording old URL → new
URL that outputs the list for the site. About 1.5 days.

---

## Where the pages live in WordPress

**A custom post type, not blog posts in a category.** Four reasons:

1. **They would bury the blog.** 40 real posts against 1,000 generated ones
   makes the blog useless to a human reader, and the posts Daniel actually
   wrote disappear.
2. **URLs read better.** `/answers/architects/where-do-architects-advertise/`
   over `/blog/where-do-architects-advertise/`.
3. **Taxonomies build the link graph automatically.** Sector and question type
   as taxonomies means every page links to its siblings and up to its hub
   without anyone maintaining it. Orphan pages do not rank, and this is the
   part most programmatic builds skip.
4. **Archives become hubs.** `/answers/architects/` is itself a page worth
   ranking, and it is where internal link equity concentrates.

Proposed shape:

| | |
|---|---|
| Post type | `omi_answer`, public, with archive, slug `answers` |
| Taxonomy 1 | `omi_sector` — architects, interior designers, furniture brands, hospitality design, retail, cultural |
| Taxonomy 2 | `omi_question_type` — cost, symptom, channel, comparison, landscape, general |

**The plugin already supports this cleanly.** `includes/class-octobermi-modules.php`
defines an abstract `OctoberMI_Module` with `id()`, `label()`, `boot()`,
`activate()` and a registry. A new module registers the post type, the
taxonomies and the archive templates, and it switches on and off like Blog
Autopilot does.

**And the push route already half-works.** `class-octobermi-rest.php` reads a
`type` parameter and honours it when `post_type_exists()` passes, so Corbel can
target `omi_answer` the day the module ships. What it cannot do yet is set
taxonomy terms, so the route needs `sector` and `question_type` accepted and
applied.

**Build:** plugin module (post type, taxonomies, archive template), route
extension for taxonomy terms, plugin release. About 2 days.

---

## The knowledge base: 30 facts, not 1,000 answers

This is the part that decides whether the pages are worth anything.

Every agency answers "what does PR cost for an architecture practice" with
"it depends, get in touch". October's position is the opposite, and that is the
information gain that makes these pages citable rather than filler.

But Daniel cannot write 1,000 answers. He does not have to. He writes **about
30 facts once** and the generator uses them across the set:

- fee bands by service and sector, with the year they apply to
- realistic timelines: enquiry to first coverage, launch to first ranking
- what a campaign actually produced, anonymised where it has to be
- the opinions he would defend in a meeting
- the objections he hears and the honest answers

Stored per sector, injected into every generation, and cited in the prose. It is
the same mechanism as the illustration style brief: written once, conditions
everything, so the set is consistent rather than re-invented per page.

**Build:** a knowledge-base store and its injection into the brief. About 1 day.
**Daniel's input:** roughly half a day of writing, once.

---

## The question matrix

| Axis | Example | Pages |
|---|---|---|
| Cost × service × sector | "What does PR cost for an architecture practice?" | 36 |
| Symptom × sector | "Why has my practice stopped getting enquiries?" | 90 |
| Comparison × sector | "PR vs paid ads for interior designers" | 60 |
| Channel × sector | "Does LinkedIn work for furniture brands?" | 72 |
| Core questions × sector | "Where do architects advertise?" | 360 |
| Universal questions | "What are the five main marketing strategies?" | 40 |
| Press landscape × project type | "Which publications cover retrofit?" | 20 |
| Awards landscape × sector | "Which awards should a furniture brand enter?" | 6 |
| | | **684** |

Practice stage (sole practitioner, small studio, established firm) takes it past
900, but only about 20 of the core questions are genuinely stage-sensitive —
social media habits do not change with headcount. It is the weakest axis and the
one to use only if the stronger ones are exhausted.

**Written in this order.** Cost and symptom pages first: somebody searching
"why has my practice stopped getting enquiries" is a lead, not a reader. The
core 360 are mostly researchers, students and other agencies, and they earn
authority rather than enquiries. Writing them last means that if the first 126
produce nothing by March, the lesson cost 126 pages instead of 1,000.

**Build:** PAA extraction (Corbel pulls SERPs but does not parse the questions
out), and a matrix generator that expands question × sector into the queue with
a page type and taxonomy terms attached. About 2 days.

---

## Running it: what is automatic, what is Daniel's

Everything below the line already exists and is live on main.

| Step | State |
|---|---|
| Harvest questions from PAA | **Build** (half a day) |
| Expand question × sector into a queue | **Build** |
| Decide page type per row | Built (`pageTypes.js`) |
| Write the draft | Built (`contentDraft.js`) |
| Inject the knowledge base | **Build** |
| Score against Yoast's real thresholds | Built (`yoastScore.js`) |
| Rewrite once against named failures | Built |
| Check it is quotable by an answer engine | Built (`citationStructure.js`) |
| Internal links to siblings and hub | **Build** (taxonomy-driven) |
| Push to WordPress on a schedule | Built (`contentAutopilot.js`) |
| Record what happened, per run | Built |

**Daniel's input, total:** the knowledge base (half a day, once), approving the
question set before 1,000 pages get written, and reading drafts — or not, since
auto-publish now exists as a two-switch opt-in.

---

## Triggering and rate

The autopilot today caps at **5 articles per run** on a weekly, fortnightly or
monthly cadence. That is 5 a week. The target is 30 to 50.

**Build:** a daily cadence and a higher per-run cap, with the cap driven by the
budget rather than a magic number. The per-article budget check already exists
and is the right gate — at 40 pages a week the AI spend is the thing worth
watching, not the page count.

Triggering stays as it is: the cron asks who is due each morning, and Run Once
Now does the same thing by hand for testing.

**Do not publish 1,000 pages at once.** A site going from 40 pages to 1,040 in a
week is the shape that triggers scaled-content review regardless of quality.
30–50 a week over six months is both safer and more useful, because by week four
there is data on what is working.

---

## Total build

| | Days |
|---|---|
| Audit and migrate tooling | 1.5 |
| WordPress module and route | 2 |
| Knowledge base | 1 |
| Question matrix and PAA | 2 |
| Internal linking | 1 |
| Rate and cadence | 0.5 |
| **Total** | **8** |

---

## Risks

**1. The core 360 are the thin end.** Cost, symptom and comparison pages are
strong. The core question set is where sector differentiation gets strained.
Mitigated by writing them last, when there is evidence about what works.

**2. Traffic will grow on pages that never convert.** Informational queries
bring students, other agencies and the curious. Expect the analytics curve to
climb while enquiries lag, and do not read that as failure in month three.

**3. The knowledge base goes stale.** Fee bands carry a year. A 2026 figure on
a page in 2028 is worse than no figure. Needs an annual review, and the pages
should carry the year visibly.

**4. This is not the near-term revenue lever.** Six to twelve months, accepted.
The faster ones are the existing outreach engine and the research study, and
they should run alongside rather than after.

**5. Publishing October's method.** These pages teach practices how to do some
of this themselves. The ones who then do it were not going to retain October;
the ones who read it and recognise a standing job are the buyers. Judged worth
it, but it is a real trade.

---

## What it proves commercially

The point is not only October's own traffic. It is a demonstration Daniel can
sell, and the thing he has found hard is that clients do not understand
programmatic SEO when it is explained.

The fix is not a bigger number. It is three artefacts, shown in 90 seconds: the
spreadsheet of rows, one row becoming a live page, and the traffic curve. The
1,000 is the proof that follows, not the explanation.

And the honest version — around 1,000 pages that survive, rather than 5,000 that
get deindexed — is a differentiator in a market full of the latter, provided it
can be shown. Corbel already pulls competitor rankings and domain intersections, so
measuring how many of a rival's programmatic pages actually rank for the queries
they were built for is a research note, a sales asset and a proof of method in
one.
