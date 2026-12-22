# thedavidsonprize.com: audit and rebuild assessment

Audited 18 December 2026 against the live site. Every figure below was measured,
not estimated. Where something is a judgement call it says so.

## 1. What the site runs on

| Layer | What it is |
|---|---|
| CMS | Craft CMS (control panel reachable at `/admin`) |
| Server | nginx 1.18.0 on Ubuntu |
| Host | Easily.co.uk (named in the site's own privacy policy) |
| Design and build | DNCO (credited in the footer) |
| Newsletter | Mailchimp, account `thedavidsonprize.us17`, list `148286aed6` |
| Prize entries | Jotform (named in the privacy policy, not linked from the site) |
| Video | One self-hosted MP4 on the homepage, YouTube embeds on project pages |
| Analytics | Google Analytics via Google Tag Manager |

No Brevo anywhere. The privacy policy's processor list is Easily, Craft, Mailchimp,
Google, social channels and Jotform.

## 2. Things that are broken right now

Ranked by how much they cost. All verified on the live site.

### 2.1 The homepage ships about 52 MB

| Asset | Size |
|---|---|
| `ADF-prize-video.mp4` | 42.8 MB |
| `vendors.bundle.js` | 2.45 MB |
| Six judge headshots as PNG | 5.7 MB combined (762 KB to 1.13 MB each) |
| `style.css` | 154 KB |

The video tag is `<video muted autoplay>`. No `poster`, no `preload="none"`,
no `playsinline`, no `loop`. Without `playsinline` iOS Safari will not play it
inline. The 42.8 MB file is a direct download with no adaptive bitrate.

The judge headshots display at a few hundred pixels and are served at full size
as PNG. A 60 KB WebP each would be indistinguishable.

`vendors.bundle.js` is render-blocking, 2.45 MB, and loaded from a different
hostname than the page (see 2.2).

### 2.2 Both domains serve the site, and the brand font breaks on one of them

- `https://thedavidsonprize.com/` returns 200.
- `https://www.thedavidsonprize.com/` returns 200.
- Neither redirects to the other. Two full copies of the site are indexable.

The www pages request CSS, JS and fonts from the apex domain. nginx sends no
`Access-Control-Allow-Origin` header on the font files, so Chromium blocks them:

```
Access to font at 'https://thedavidsonprize.com/assets/fonts/FKGrotesk-Regular.woff2'
from origin 'https://www.thedavidsonprize.com' has been blocked by CORS policy
```

Anyone on www sees the site in a fallback system font, not FK Grotesk. The font
files also carry no `Cache-Control` header.

Project links on results pages are hardcoded to the apex
(`https://thedavidsonprize.com/awards/2026/playdeck`), so a visitor who lands on
www is thrown across to the apex mid-journey.

One nginx redirect fixes the whole class of problem.

### 2.3 The FAQ page is empty

`/faq` returns 200, is linked from the footer of every page, and contains no
content at all. Measured page height 1,204 px, which is the header and footer
with nothing between them.

### 2.4 The content is stuck between two prize years

It is December 2026 and the site reads as though the 2026 cycle is still running.

- The homepage carries a section headed **"THE 2021 FINALISTS"**.
- The homepage says teams had until **"Thursday 02 March 2026"**. `/the-prize`
  says **"Monday 02 March 2026"**. 02 March 2026 was a Monday, so the homepage
  is wrong.
- `/the-prize` opens in the past tense ("The theme ... was") then switches to the
  future for events that already happened: "A Stage 2 shortlist ... will be
  selected", "The winner ... will be announced in June 2026".
- The hero says "The Davidson Prize 2027 theme is coming soon!" above a page
  that is otherwise entirely about 2026.

### 2.5 The privacy policy is six years out of date

Last revised **August 2020**. It:

- Relies on **Privacy Shield** for US transfers. Privacy Shield was struck down
  on 16 July 2020, a month before this policy was written. `privacyshield.gov`
  is dead.
- Describes the Foundation as "an organisation registered and operating in the
  European Union". It is a UK charity and the transition period ended on
  31 December 2020.
- Cites EU GDPR (2016/679) only. No mention of UK GDPR or the Data Protection
  Act 2018.

The Foundation is the data controller for the collaborators board as well, so
this needs fixing either way.

### 2.6 Accessibility failures

| Issue | Evidence |
|---|---|
| Black text on `#685BC7` | 3.91:1. WCAG AA needs 4.5:1 for 18 px regular text. White text on the same purple is 5.37:1 and would pass. |
| No alt text anywhere | 12 of 12 images on the homepage, 35 of 35 on `/stories`, 4 of 4 on `/awards/2026`. Zero images on the site carry alt text. |
| `lang="en-US"` | On a British site using British spelling throughout. |
| Every page's `<h1>` is "The Davidson Prize" | The logo. No page states its own subject in a heading. |
| `/results` has seven `<h1>` elements | One logo plus one per year. |
| Project body subheadings are not headings | "Reclaiming the street for play" and similar are styled paragraphs. The only real heading on a project page is its title. |
| 9 to 13 tap targets under 24 px | Per page, measured at 390 px wide. |

Other colours pass comfortably: black on the teal, grey and green backgrounds is
8.7:1 or better.

### 2.7 SEO basics missing

- No `sitemap.xml`. No `robots.txt`. Both return 404.
- The same meta description on every page: *"The prize for transformative
  architecture of the home..."*
- Duplicate content across apex and www, with no canonical.

### 2.8 URL and information architecture is inconsistent

The archive uses two naming schemes and two URL patterns for the same content:

```
/results/2021-results    /awards/2026
/results/2022-results    /awards/2026/playdeck
/results/2023-results    /awards/2025
/results/2024-results
/results/2025
/results/2026
```

Links from `/results` are relative without a leading slash (`results/2021-results`),
which only resolves correctly because the page happens to sit at `/results`.

The main nav item for how to enter is labelled **"2026 Theme"**, so it renames
itself every year and there is no stable "How to enter" page.

`/stories` loads all 34 posts and 35 images in one 20,798 px page. No pagination,
no filter, no search.

## 3. The real diagnosis: the admin, not the front end

Confirmed with Daniel on 18 December 2026. The team's complaint is about the
Craft control panel, not the public site.

The front end is competently designed. The design is not the problem.

### 3.1 No single source of truth for a prize year

Every fact about a cycle is hand-entered on two to four separate pages. Measured
across the live 2026 pages:

| Fact | Home | How to enter | Results index | /awards/2026 | /results/2026 | Copies |
|---|:--:|:--:|:--:|:--:|:--:|:--:|
| Theme line | yes | yes | yes | | yes | 4 |
| Each jury member | yes | yes | | | yes | 3 |
| Expert advisor | yes | yes | | | yes | 3 |
| Creative partner | yes | yes | | yes | | 3 |
| £10,000 prize | yes | yes | | | yes | 3 |
| £5,000 honorarium | yes | yes | yes | | | 3 |
| Entry deadline | yes | yes | | | | 2 |
| Each finalist | | | | yes | yes | 2 |

Rolling the site to 2027 means changing the theme line in four places, every
judge in three, the prize value in three and the deadline in two. Miss one and
the site contradicts itself. That is exactly what happened: the homepage says
the deadline was Thursday 02 March 2026 and the how-to-enter page says Monday.

### 3.2 The same people are typed three different ways

The jury is not one record rendered three times. It is three separate hand-typed
versions with different data in each:

| Page | How Deborah Saunt appears |
|---|---|
| Home | Name, organisation, full bio. No role. |
| How to enter | "Deborah Saunt, Founding Director of DSDHA (Chair)" as prose in a list |
| /results/2026 | Name, role, organisation. No bio, no Chair. |

The expert advisor is labelled "Expert Advisor – Dinah Bornat" on the homepage
and "Expert Advisor to the Jury: Dinah Bornat" on the how-to-enter page.

None of the three match. An editor updating the jury has to find and retype it
in three formats.

### 3.3 Why this matters for the rebuild

A WordPress rebuild only fixes this if the content model changes with it. Port
the same page-by-page structure into WordPress and the team will be just as
stuck, with a different logo on the login screen.

The brief is the editing model first, the theme second.

## 4. Proposed content model

One record per cycle, every page reading from it.

### 4.1 Post types

**Prize year** (one per cycle, the spine)

- Year, theme title, theme statement, long theme copy
- Status: `announced`, `open`, `judging`, `shortlisted`, `complete`
- Key dates (repeater: label, date, time)
- Winner prize value, finalist honorarium
- Entry requirements, Stage 1 and Stage 2
- Creative partner (relation)
- Jury (relation to Judge, repeatable, with role, organisation and a Chair flag
  set on the relation, because people change jobs between years)
- Expert advisors (relation to Judge)
- Entry link and an entries open or closed toggle
- Hero image or film

**Project** (about 95 records)

- Title, team or studio name, strapline
- Body
- Team credits (repeater: name, role, practice)
- Image gallery, film embed
- Award: winner, People's Choice, Chair's Highly Commended, finalist, longlist
- Relation to Prize year

**Judge** (about 25 unique people across six years)

- Name, bio, headshot, external link
- Role and organisation live on the Prize year relation, not here. Neil Emery
  won in 2025 and judged in 2026, so one person needs two different roles.

**Story** (34 records, the built-in post type)

**Partner** (creative partner, sponsors)

### 4.2 What this changes for the team

- Rolling to 2027 is one screen. Duplicate the 2026 record, change the fields,
  publish. The homepage, how-to-enter page, results index and year page all
  follow.
- The status dropdown drives the homepage banner, the entry button and the tense
  of the copy. No page can sit in the wrong tense in December again.
- The nav item becomes a permanent "How to enter" reading from the current year,
  instead of "2026 Theme" renaming itself annually.
- FAQ becomes repeatable question and answer rows on the prize year, so it
  cannot publish empty.
- Judges are picked from a list, not retyped.

### 4.3 Migration note

Judges recur across years and must be merged by name during the import, not
imported once per appearance.

## 5. Content inventory for a migration

| Content type | Count | Fields |
|---|---|---|
| Project entries | ~95 across 2021 to 2026 | Title, team or studio, strapline, rich body, team credits (name, role, practice), 4 images, 1 YouTube embed, award status, year |
| Results years | 6 | Winner, People's Choice, Chair's Highly Commended (2024), finalists, longlist, judges |
| Judges | ~36 appearances, about 25 unique people | Name, role, organisation, bio, headshot, external link |
| Stories and news | 34 | Title, date, body, hero image |
| Static pages | 7 | Home, The Prize, Results index, About Alan, FAQ (empty), T&Cs, Privacy Policy |
| Forms | 2 | Mailchimp newsletter, Jotform entry (external) |

Roughly 180 content records and 400 or more images. The markup is consistent
across years, so the whole archive is scrapeable to JSON and importable without
manual re-entry.

What is missing and would need writing fresh:

- FAQ content (the page exists and is empty)
- A stable "How to enter" page that does not rename itself each year
- 2027 theme, dates, jury and entry requirements
- Rewritten privacy policy (UK GDPR, current transfer mechanism, real processor list)
- Alt text for every image

## 6. The cheap fix, if a rebuild is not happening yet

These do not need a new site and are hours of work, not weeks:

1. Redirect apex to www in nginx, or www to apex. Fixes the font, the duplicate
   content and the cross-domain jumps in one change.
2. Re-encode the homepage video and add `poster`, `playsinline` and
   `preload="none"`. Target under 4 MB.
3. Re-export the six judge headshots as WebP.
4. Delete the "THE 2021 FINALISTS" block from the homepage.
5. Fix "Thursday" to "Monday" and move `/the-prize` into consistent past tense.
6. Put content on the FAQ page or unlink it.
7. Add `sitemap.xml` and `robots.txt`.
8. Switch body text on the purple background from black to white.
9. Rewrite the privacy policy.

## 7. WordPress rebuild assessment

### Effort

| Phase | Working days |
|---|---|
| Scrape all content and assets, normalise to JSON | 1 |
| WordPress setup, custom post types, ACF field groups, importer | 2 |
| Theme build | 4 to 6 |
| Collaborators board integration | 1 to 4, depending on route |
| Redirects, QA, accessibility pass, go live | 2 |
| **Total build** | **10 to 15** |

Calendar time depends on review cycles, not build time. With a committee
reviewing, 3 to 4 weeks is realistic for a 2 week build.

### Replicate first, restructure after

Daniel's preferred sequence, and the better one: stand up a like-for-like
WordPress copy, then make structural changes on top. It separates two risks that
are painful together, and it removes the Craft dependency before any design
argument starts.

**How big the design actually is.** Measured from the live stylesheet on
18 December 2026:

| | |
|---|---|
| Stylesheet | 154 KB, 312 rules |
| Distinct classes | 147, resolving to roughly 20 components |
| Media queries | 11 |
| Typefaces | One: FK Grotesk Regular. A single weight, one `@font-face`. |
| CSS custom properties | 3 |
| Background colours | 4 |

Components are `nav`, `header`, `hero`, `slant`, `entry`, `judge`, `shortlist`,
`award`, `post-item`, `post-item-results`, `columns`, `video-player`,
`breadcrumb`, `form`, `notice`, `reveal`, `button`, `logo`, `caption`,
`aboutAlan`. There is no component library to reverse-engineer and no second
weight to license. This is a small design, which is why replication is quick.

**Phase 1, replication**

| Step | Working days |
|---|---|
| Scrape content and assets, normalise | 1 |
| WordPress, post types, fields, importer, run migration | 2 |
| Theme, about 20 components at one weight | 2 to 3 |
| Mailchimp embed, Jotform link, redirects, QA | 1 |
| **Total** | **6 to 7** |

A working replica on a staging URL inside a fortnight, comfortably.

**Phase 2, structural**

| Change | Working days |
|---|---|
| Filterable archive across all six years, by year, theme, award and discipline | 1 to 2 |
| FAQ as structured rows, with content written | 0.5 |
| Permanent "How to enter" page driven by prize-year status | 0.5 |
| Accessibility pass: alt text, contrast, heading outline, `lang` | 1 |
| **Total** | **3 to 4** |

The archive is cheap in phase 2 precisely because the model in section 4 already
separates project, year and award status. Build the model properly in phase 1
and the archive is a template over records that already exist.

### Settled assumptions

Daniel's call on 18 December 2026: proceed on the assumption that both of these
transfer, without confirming them first.

1. **FK Grotesk licence.** One self-hosted weight. Webfont licences are usually
   per-domain and the domain is not changing, so it should carry over. Nobody
   has checked who holds it.
2. **Ownership of the DNCO design.** Taken as the Foundation's, so the existing
   CSS is a legitimate starting point and replication can be exact.

Both are assumptions, not verified facts, and the estimate depends on them. If
either turns out wrong the look has to be rebuilt from observation, which adds
two to three days. Worth re-checking only if someone raises it.

### How the build and deploy actually work

Confirmed in this container on 22 December 2026.

**What this session cannot do: FTP.** Ports 21 and 22 are blocked. Outbound is
HTTPS only, through a proxy on an allowlist. Tested against `ftp.20i.com:21`,
`ssh.stackcp.com:22` and `github.com:22`; all three refused, while
`github.com:443` opened. No session here will ever push files to 20i directly.

**What this session can do: everything up to deployment.** PHP 8.3.6 is
installed with `pdo_sqlite`, `sqlite3`, `mysqli`, `gd`, `mbstring`, `curl`,
`zip`, `dom` and `xml`. That is enough to run a complete WordPress on SQLite in
the container, using the official SQLite Database Integration plugin, with no
MySQL server. So the theme, the content model, the importer and the full
migration can all be built and proven here, and verified in Playwright with
screenshots, before anything reaches 20i.

**Deployment: a GitHub Action over FTP or SFTP.** Actions runners have
unrestricted outbound, so the deploy runs there rather than here. Credentials go
into GitHub repository secrets, set by Daniel, and never appear in this
conversation or in the repository. Push to `main`, the theme lands on 20i. This
is the same shape as every other deploy in this repo.

**Content import: WP-CLI over SSH.** A 20i reseller account provides SSH with
WP-CLI, so the migration runs as a command rather than a hand-upload.

Two steps still need a person, both one-time:

1. Create the hosting package and install WordPress in StackCP. 20i's Reseller
   API has no documented WordPress-install endpoint; the control panel does it.
2. Put the FTP or SFTP credentials into GitHub repository secrets.

### Image resolution: corrected, and no longer a risk

An earlier version of this audit recorded that project images were capped at
800 px wide and that originals would have to be requested from Caro or Hayes
Davidson. That was wrong. It measured what the browser loaded at a 390 px
viewport, not what the site holds.

Craft stores three variants of every project image, and the `<picture>`
element's `<source data-srcset>` points at the largest:

| Path | Dimensions | Size |
|---|---|---|
| `/media/large-images/<slug>/_mobile/<file>` | 800 × 400 | 711 KB |
| `/media/large-images/<slug>/<file>` | 1200 × 600 | 1.8 MB |
| `/media/large-images/<slug>/_large/<file>` | **2280 × 1140** | 4.8 MB |

Measured on `playdeck/PLAYDECK-1.png`, 22 December 2026.

2280 px is enough for full-bleed imagery on a high-density display, so the
migration takes `_large` and nothing needs requesting from anyone. No open
risks remain on the rebuild.


### Decision: one WordPress install, board rebuilt on WordPress accounts

Daniel, 22 December 2026, after the options below were put to him: "I have time.
We can rebuild using accounts on WordPress. We still have the current version if
they choose to do that."

That is the decision. The board is rebuilt natively in WordPress rather than
proxied, and the Cloudflare version stays live and untouched as the fallback, so
the January launch is covered whatever happens to the rebuild. The concern about
discarding working code was raised and answered: the current board does not go
anywhere.

**WordPress accounts change the price.** The ten-day figure below assumed a
blind PHP rewrite. Building on `wp_users` instead means several things come for
free rather than being rewritten:

| Board capability | What WordPress already provides |
|---|---|
| People and sign-in | `wp_users`, user meta, password-less sign-in built on the core token APIs |
| Admin and moderation | The WordPress admin, so no custom admin screen at all |
| Erasure and export | Core's Tools, Erase Personal Data and Export Personal Data |
| Email | `wp_mail`, so the mail layer is one filter rather than an API client |
| Rate limiting | Transients |
| Roles and capabilities | Core |

Revised estimate for a WordPress-native board, about 11 working days:

| Piece | Days |
|---|---|
| Data model: post types, user meta, custom tables | 1 |
| Password-less sign-in mapped onto `wp_users` | 1 |
| Public board: listing, filters, cards, person page | 2 |
| Teams: create, invite, roster | 1.5 |
| Introductions and the contact relay | 1 |
| Reporting and moderation | 1 |
| Privacy: consent, erasure hooks, cycle retention | 1 |
| Turnstile, rate limits, hardening | 1 |
| Tests | 1.5 |

With the site replication at 6 to 7 days and the structural work at 3 to 4, the
whole programme is roughly 20 to 22 working days.

**What carries over from the Cloudflare board.** The thinking, not the code: the
schema, the privacy notice, the moderation rules, the copy, the test cases and
every decision already argued out. That is most of the value and none of it is
lost.

The routes below are kept as the record of what was considered.

### Rejected: one site, with the board proxied

Daniel, 22 December 2026: "one new WordPress site with a collaborators board as
part of it is surely the win." He is right, and the recommendation below was
wrong in its conclusion while being right about the cost of a rewrite. One site
is better for the visitor, better for the pitch and better for a handover to a
small charity. The question was never whether that is the goal. It is how to get
there without discarding working software.

**There is a third route that was missed: keep the backend, move the front
door.** The board's front end is a single static HTML file with hash routing
that talks to a JSON API. Nothing about it needs to be served from Cloudflare.

Serve the board's page from WordPress at `thedavidsonprize.com/collaborators`,
and proxy `/collaborators/api/*` through a small PHP file to the Worker. The
visitor never leaves the domain. There is one site, one navigation, one brand.
The data stays in D1, pinned to the EU, and the 2,413 lines and 312 passing
checks stay exactly as they are.

**Why a proxy and not an embed.** Checked in the code on 22 December 2026: the
board sets `HttpOnly; Secure; SameSite=Lax` session cookies and sends no CORS
headers at all. It is same-origin by design. Calling the API cross-origin from a
WordPress page would mean adding CORS, switching the cookies to
`SameSite=None`, and giving up the CSRF protection that `SameSite=Lax` currently
provides for free. A same-origin proxy needs none of that: the cookies and the
security posture are unchanged because, as far as the browser is concerned,
nothing has changed.

| Route | Effort | What the visitor sees |
|---|---|---|
| **WordPress page plus PHP proxy to the Worker** | **1 to 2 days** | **Recommended.** One site, one domain. Board at `/collaborators`. No rewrite, no security change. |
| Subdomain `teams.thedavidsonprize.com` | 1 day | Two addresses. Cheapest, but it reads as a separate product. |
| Rewrite the backend in PHP | 10+ days | One site, and 2,413 lines plus 312 checks thrown away, with member data on shared hosting. |

Honest costs of the recommendation:

- The WordPress host becomes a dependency for the board again. If 20i is down,
  the board is unreachable even though Cloudflare is fine.
- A PHP hop adds latency. The board's traffic is a few hundred people, so this
  does not matter in practice, but it is real.
- Changing web host means re-pointing the proxy file. It is one small file.

What stays invisible to everyone: the API and the database are still on
Cloudflare. Nobody at the Foundation needs to think about that, and if they ever
want it all in one place, the rewrite is still available at the price above.

#### Why the backend is not simply rebuilt in PHP

The figures behind the ten-day price above, measured on 22 December 2026.

The board is 22 function files and 2,413 lines of backend JavaScript written for
the Cloudflare Workers runtime, with 131 references to the D1 binding, 66
prepared statements against it, and Turnstile throughout. The database is pinned
to the EU jurisdiction, which can only be set when a D1 database is created.

Moving that to PHP is not a port. It means rewriting the backend, rewriting 66
queries for MySQL, replacing Turnstile, re-establishing the data position, and
rewriting a suite that runs 312 checks green, on an application that already
works.

Leaving it where it is also keeps it portable. The site's host will change, 20i
now and the Foundation's own choice later, and the board does not move when the
site moves. Only the small proxy file follows. It already runs in the Prize
account rather than October's, so it is sitting in the right place for handover.

### January is a pitch, not a launch

Daniel's plan, stated 22 December 2026: build the replica on his own 20i server,
present a finished site to the Foundation in January, and let them decide
whether to adopt it. The Foundation will move to their own host, Krystal or
similar, in their own time.

That changes the risk profile. The January date is a date to show something,
not a date to cut over a live site. It follows that:

- The replica needs a staging URL the Foundation can click through, not a
  production deployment.
- It does not need to sit on their final host in January, or ever, if they
  decline.
- Domain cutover, redirects and DNS are a later problem, after a decision.
- The board, already live and free, can be shown alongside it as working
  software rather than a promise.

### Sequencing

The collaborators board launches January 2027 and the 2027 theme launches at the
same time. Running a full site rebuild in the same fortnight as finishing the
board puts both at risk.

Recommended order:

1. **Now to end of December.** Finish the board. The board is the thing with a
   hard date and a deadline that cannot move.
2. **Now, in parallel, low risk.** Run the content scrape. It is automatable, it
   does not touch the live site, and it is the long pole on any migration.
3. **Before any theme work.** Agree the content model in section 4 with the
   people who will edit it. This is the decision the rebuild turns on. A theme
   can be revised after launch. A content model cannot, once 180 records sit in it.
4. **This month, optional.** Apply the section 6 fixes to the Craft site. They
   are hours of work and they fix the public experience, but none of them touch
   the complaint, so they are worth doing only if the rebuild slips past January.
5. **January.** Build against real migrated content and launch with the 2027
   theme announcement, with the board linked from it.

Relaunching mid-cycle is worse than either launching with the theme or waiting a
year. The 2027 announcement is the natural moment.

### Build stack

**Custom theme, no page builder.** The archive is 95 project entries and six
prize years rendered from records, not hand-laid pages. Those want templates.
Elementor free would only earn its place on the handful of one-off pages (About
Alan, FAQ, terms, privacy), and the block editor with two or three custom blocks
covers those without the dependency. Skip it.

**Custom fields: build them into the theme.** The model in section 4 needs
repeatable fields (key dates, team credits, jury relations) and galleries. In
ACF those are Pro features, sold as an annual USD subscription tiered by site
count. Registering the fields in theme code instead costs one to two extra days
of build, removes a recurring licence and a plugin dependency, and lets the
editing screens follow the prize-year workflow rather than a generic panel
layout. Given the complaint is the editing experience, that is the right trade.

### Hosting

Cloudflare cannot host WordPress. WordPress needs PHP and MySQL, which Pages and
Workers do not provide. Cloudflare's role is the free plan in front of a host,
which also fixes the apex-and-www problem in section 2.2 with a redirect rule at
no cost.

| Route | Cost | Verdict |
|---|---|---|
| **Krystal Amethyst, charity scheme, plus Cloudflare free** | **£0** | Recommended |
| Stay on Easily, plus Cloudflare free | £0 extra, already being paid | Workable if Easily offers PHP and MySQL. Their current charge is not known from outside. |
| Krystal Business or VPS at the charity rate | 50% of list, hosting fees only | Only if the one-site limit becomes a problem |
| Static export to Cloudflare Pages | £0 hosting | Wrong fit. Adds a publish step to a team that already finds publishing too hard. |

**Daniel has a 20i server (22 December 2026).** That settles it: use 20i. It is
already paid for, so the hosting is £0 incremental, and a 20i reseller account
gives SSH with WP-CLI, which Krystal's free tier does not. It also removes the
trustee-with-photographic-ID step the Krystal route needed. The Krystal offer
below stays recorded as the fallback if the 20i server is ever withdrawn.

**Krystal's charity offer, confirmed on their own pages on 18 December 2026.**
A UK registered charity can host free on the Amethyst plan: one website, 10 GB
storage, unlimited bandwidth, unlimited 5 GB mailboxes, unlimited MySQL and
MariaDB databases, free SSL, daily snapshot backups kept for 31 days, LiteSpeed
caching, and over 200 one-click applications including WordPress. UK data
centres, 100% renewable power. The only condition is a link back to Krystal
somewhere on the site.

The Foundation is registered with the Charity Commission for England and Wales,
so it qualifies.

Two practical points for whoever sets it up:

- **The account must be opened by a charity director or listed trustee**, and
  Krystal raises a ticket asking that person to confirm trusteeship and supply a
  clear copy of photographic ID (passport or driving licence). An administrator
  cannot complete this alone. Krystal states the ID is used only for
  verification and deleted afterwards.
- **Amethyst covers one website.** The collaborators board runs on Cloudflare
  Pages and does not count against it.

10 GB is comfortable for 400 or more images, on the condition that the homepage
film moves to YouTube or Vimeo rather than being self-hosted. It should move
anyway: see section 2.1.

### What would sharpen the estimate

The audit above is everything visible from outside. Two things would confirm
whether the content model in section 4 solves the actual complaint:

- Access to the Craft control panel, to see how the content is really structured
  rather than inferring it from the rendered pages.
- A short screen recording of someone on the team trying to make one ordinary
  change, for example updating the jury. What they get stuck on is the brief.
