# Davidson Prize Collaborators Board

A public directory where multidisciplinary teams for The Davidson Prize find the
people they are missing, and where individuals list what they offer. It doubles
as the prize's register-your-interest step and the route to the brief.

Code: `dev/davidson-collaborators/`
Prototype: `dev/davidson-collaborators/prototype/collaborators-board.html` (open in a browser)

## Status

Clickable front-end prototype complete. No backend yet.

## The problem it solves

Every Davidson Prize team must include an architect registered with ARB (UK) or
RIAI (Ireland), plus other disciplines. The Foundation already reaches
architects. It does not reach the filmmakers, art directors, copywriters,
climate engineers and lived-experience contributors those teams need, and the
2027 deliverables (a billboard poster, a 9:16 social advert, three short films)
lean heavily on exactly those skills.

The board is therefore a casting directory that architects shop in, not a
mutual-matching app. Recruitment effort goes entirely to non-architects.

## 2027 cycle

- Theme: The Responsive Home, Living Well In A Changing Climate (working title)
- Registration closes 18:00 GMT, late January 2027 (exact date to confirm)
- Stage 1 closes late February 2027
- Three finalists receive £5,000 each plus a Hayes Davidson workshop
- Winner receives £10,000, announced June 2027

Team registration closes in January, but members can still be added at Stage 1
submission, so collaborator recruitment keeps running into February.

## Decisions taken

| Decision | Resolution |
|---|---|
| Framing | Casting board, not dating. No swiping, likes, ranking or mutual-match gate. |
| Name | Collaborators Board, at `teams.thedavidsonprize.com` |
| Signup | Four fields: name, email, discipline, region. Card is created and published immediately. |
| Publication | On by default, with a "hold it private" toggle. The brief downloads either way. |
| Photos | Work samples lead. Portraits optional, off by default, never required. |
| Accounts | Magic link, no passwords. One screen: edit, hide, delete. |
| Messaging | None in v1. Relayed invites and "request an introduction" only; emails hidden both sides. |
| Team cards | Always visible, never archived, year stamped. Permanent record of who went in together. |
| Person cards | Grey out and stamp "On a team for 2027" when joined. Stay visible, sort last. |
| Bulk add | Leads list the full team including people who never log in. Each named person with an email gets one confirm-or-remove link. Unconfirmed shows as pending. |
| Annual cycle | Cards reset to unconfirmed each cycle. One email to reconfirm. No confirmation means dormant, not deleted. |
| Retention | Records kept across years. Deleted after three consecutive dormant cycles, or on request. |
| Age | 18+ only, to stay clear of the ICO Children's Code. |

## Discipline groups

Seven groups, each mapped to a brand colour, derived from what the 2027 brief
actually requires:

| Group | Colour |
|---|---|
| Architecture (ARB/RIAI) | `#1D1D1B` |
| Film & motion | `#685BC7` |
| Communication craft | `#F2A900` |
| Climate & engineering | `#00BF6F` |
| Landscape & urban | `#78E6D0` |
| Health, people & lived experience | `#FE5000` |
| Product, housing & delivery | `#FDC843` |

## Brand system

Read from the live site's stylesheet (`thedavidsonprize.com/assets/styles/build/style.css`).

- **Type**: FK Grotesk Regular, single weight 400, base 18px. The prototype uses
  Space Grotesk as a stand-in (same designer, free licence). Drop the licensed
  `FKGrotesk-Regular.woff2` into `/fonts` for production.
- **Fluid scale**: large 12.5vw mobile / 4.5vw desktop; medium 5vw / 2vw;
  small 4.375vw / 1.4166vw.
- **Colour**: flat fields, black text, one colour per page type. Mint `#78E6D0`
  default, purple `#685BC7` awards, amber `#F2A900` about, green `#00BF6F`
  stories, grey `#D9D9D9` index and utility pages, orange `#FE5000` notices,
  yellow `#FDC843` scrolled header.
- **Buttons**: 1px solid black, uppercase, tight padding, invert on hover.
- **Zero border radius** anywhere.
- **Spacing**: 1/16 viewport grid. 6.25vw base unit, 2.5vw gutter.
- **Section dividers**: `skewY` slants, around -9 to -18 degrees.
- **Captions**: prefixed with a bullet.

Board pages use grey `#D9D9D9` because the site treats index and listing pages
that way. Signup is purple, detail pages mint, team registration green.

## Stack

All free tier, no monthly cost.

| Layer | Service |
|---|---|
| App | Cloudflare Pages (Pages Functions) |
| Database | Cloudflare D1, primary in Western Europe |
| Images | Cloudflare R2, resized on upload, max 3 per person |
| Spam | Cloudflare Turnstile |
| Campaigns | Mailchimp (already in use): brief delivery, weekly digest, annual reconfirmation |
| Transactional | Separate sender for magic links, invites and claim links |

Pages rather than Workers because Pages custom domains accept a CNAME while the
DNS zone stays elsewhere. Craft CMS on the apex is untouched.

**Caching rule, not optional:** cache the board listing at the edge for 60
seconds and paginate at 48 cards. Querying D1 per visitor on a 600-card board
burns the 5 million daily row reads. Serve R2 images through a cached custom
domain.

## Data protection

- **Controller**: The Alan Davidson Foundation
- **Processor**: Caro Communications (PR, handles entries and data)
- **Processor**: October Communications (build and hosting)
- **Sub-processors**: Cloudflare, Mailchimp, transactional sender

Two direct Article 28 agreements from the Foundation, rather than a chain
through Caro.

| Purpose | Basis |
|---|---|
| Publishing a card on a directory someone asked to join | Legitimate interests, with clear notice at the point of signup |
| Sending the brief, administering registration | Legitimate interests |
| Prize and future-edition emails | Consent (PECR), separate tick |
| Equality monitoring, if adopted | Explicit consent, separate form, stored apart, aggregate reporting only, never public, never used for matching |

Still to produce: board-specific privacy notice, short DPIA, ROPA entry, code of
conduct, the confirm-or-remove email wording for bulk-added members.

## Prototype

Single self-contained HTML file, no build step. Seven views via hash routing:

| Route | View |
|---|---|
| `#/board` | Collaborator grid, filters, counters, card states |
| `#/teams` | Team cards for 2027 plus previous years |
| `#/person/:id` | Collaborator detail, invite and introduction actions |
| `#/team/:id` | Team detail, members, pending members, open roles |
| `#/join` | Four-field signup with live card preview |
| `#/newteam` | Team registration with bulk member add |
| `#/mycard` | Self-service edit, status, annual reconfirmation banner |

Data is mock, held in `PEOPLE` and `TEAMS` at the top of the script block. All
names are invented.

## Open questions

1. Exact 2027 registration and Stage 1 deadlines
2. Whether Cloudflare and Mailchimp accounts sit with the Foundation or Caro
3. Who owns the weekly brokerage and digest
4. DNS: CNAME only, or the whole zone moving to Cloudflare

## Note on the draft brief

The 2027 brief document reviewed on 9 December 2026 carries 2025 dates
throughout, a "20275 theme" typo, a duplicated "In 2027 The", an unfinished
sentence running from "disproportionately affects low-income households and i"
into the following paragraph, and a stray "selling xxxclearly communicating".
Sponsor and jury are TBC.
