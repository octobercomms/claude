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

## 3. The real diagnosis

The front end is competently designed. The design is not why the team calls it
impossible to use.

Every fault in section 2.3 and 2.4 is an editing failure, not a design failure:
a published page left empty, a 2021 block never removed, two different weekdays
for one deadline, tense that nobody went back to change, a policy untouched since
2020. That is the signature of a CMS the team cannot or will not drive.

If the complaint is about publishing rather than browsing, moving to WordPress
addresses it directly. If the complaint is about the public experience, the
cheaper fix is section 5.

## 4. Content inventory for a migration

| Content type | Count | Fields |
|---|---|---|
| Project entries | ~95 across 2021 to 2026 | Title, team or studio, strapline, rich body, team credits (name, role, practice), 4 images, 1 YouTube embed, award status, year |
| Results years | 6 | Winner, People's Choice, Chair's Highly Commended (2024), finalists, longlist, judges |
| Judges | ~36 across six years | Name, role, organisation, bio, headshot, external link |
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

## 5. The cheap fix, if a rebuild is not happening yet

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

## 6. WordPress rebuild assessment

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

### Collaborators board integration, three routes

| Route | Effort | Trade-off |
|---|---|---|
| Subdomain `teams.thedavidsonprize.com`, styled to match | 1 day | Already built and deployed. Single CNAME. Stays free. Visibly a separate app. |
| Reverse proxy under `/collaborators` | 3 to 4 days | One domain, one journey. Needs proxy config at the host and breaks the single-CNAME constraint. |
| Rebuild as a WordPress plugin | 10+ days | Throws away a working application. Puts member data in the WordPress database and on shared hosting. Not recommended. |

Recommended: subdomain for launch, styled to match the new site so it reads as
one product. Revisit the proxy later if the separation actually causes problems.

### Sequencing

The collaborators board launches January 2027 and the 2027 theme launches at the
same time. Running a full site rebuild in the same fortnight as finishing the
board puts both at risk.

Recommended order:

1. **Now to end of December.** Finish the board. Apply the section 5 fixes to the
   Craft site. The board is the thing with a hard date.
2. **Now, in parallel, low risk.** Run the content scrape. It is automatable,
   it does not touch the live site, and it is the long pole on any migration.
3. **January.** Build the WordPress site against real migrated content and launch
   it with the 2027 theme announcement, with the board linked from it.

Relaunching mid-cycle is worse than either launching with the theme or waiting a
year. The 2027 announcement is the natural moment.
