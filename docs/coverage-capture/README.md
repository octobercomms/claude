# October Coverage Capture

A Chrome extension that logs the article in your current tab to an Corbel client's
editorial log, using the publisher's own published metadata.

Code: `dev/coverage-capture/`. It has no build step; load it unpacked.

---

## What problem this solves

Corbel already logs coverage from a pasted link. On most of the design press that
works: the extractor reads the page's `NewsArticle` block and fills in the
outlet, byline, headline, date, standfirst, lead image and whether the piece is
free to read.

It fails on two things, and neither is a paywall.

1. **Bot blocking.** A Cloudflare rule or a WAF returns 403 to a request from a
   datacentre IP. The page is public; we are the problem.
2. **A JS-rendered shell.** The server returns a page with no article in it,
   because the article is written in by the page's own JavaScript after load.

Both happen on free pieces as often as on walled ones. A browser you are
already using is not blocked and has already run the JavaScript, so the same
data is sitting there in the tab.

## What it reads, and what it does not

It reads the page's `<script type="application/ld+json">` blocks and its
`<meta>` tags. That is the data publishers emit so Google News, aggregators and
social cards can describe the piece without being logged in, which is why it is
served to everyone.

**It does not read the article text.** Some publishers put `articleBody` in
that JSON-LD, or the full text in a page payload, while showing a wall on
screen. A coverage log records that a piece ran, who wrote it, and what the
publisher's own standfirst says it said. Reading the piece is what the link is
for.

One rule for free and paywalled pieces alike, so nothing reintroduces the
question later by relaxing a flag. It is enforced in three places, and the
first is the one that matters:

| Where | What it does |
|---|---|
| `dev/coverage-capture/reader.js` | Deletes the body keys **in the page**, before anything is sent anywhere |
| `backend/src/utils/articleJsonLd.js` | Never returns a body, whatever it was given |
| `backend/src/routes/pr.js` (`CAPTURE_KEEP`) | Allow-list on the way into the database |
| `backend/migrations/269_coverage_capture.sql` | There is no column to put one in |

## How it works

```
  toolbar button
        │
        ▼
  reader.js runs in the tab (activeTab, only on click)
    reads ld+json + meta tags, strips body keys
        │
        ▼
  opens  https://<your-omi>/coverage-capture#<the capture>
        │
        ▼
  Corbel's capture screen parses it server-side, shows you the piece,
  you pick the client and log it
```

**The extension holds no credential and never calls the API.** The capture
travels in the URL fragment, which browsers never send to a server, so it goes
from the extension to the Corbel page and nowhere else. The POST happens from that
page with the session cookie the browser already has. Nothing to store in an
extension profile, nothing to leak, nothing new to authenticate. The page clears
the fragment from the address bar as soon as it has read it.

It is not a parser. Which field wins, which `@type` counts as an article, how a
co-byline reads: all of that is in the backend, once, shared with the pasted-link
route, so the two cannot drift apart.

## Installing it

1. Chrome → `chrome://extensions` → switch on **Developer mode**.
2. **Load unpacked** → choose `dev/coverage-capture`.
3. It opens its options page on first install. Put in your Corbel address
   (`https://omi.octobercomms.com` unless you are pointing it at a local
   instance) and save.
4. Pin it to the toolbar.

Be signed in to Corbel in the same browser. If you are not, the capture screen
sends you to the login page and back.

## Using it

Open the article. Press the button. A new tab opens on Corbel's capture screen
with the piece already read. Pick the client, check it is the right article,
press **Log as published**.

If the publisher's data is short of something, the screen shows inputs for
exactly the missing fields and nothing else. **Correct these details** opens the
full set for the rare case where the page is wrong.

### When it says something else

| What you see | What it means |
|---|---|
| "Open the article first" | You pressed it on a `chrome://` page, the Web Store or a new tab. Chrome does not let any extension read those. |
| "Nothing to capture on this page" | The page gave no URL. Rare; usually a `view-source:` or a PDF viewer. |
| "This page carries too much data to hand over" | The page's structured data is over the fragment limit. Log it from its link in Corbel instead. |
| The capture screen says "Nothing was handed over" | You opened `/coverage-capture` directly rather than through the button. |

## Testing it

```bash
cd dev/coverage-capture
node reader.browser.test.js
```

Runs `reader.js` in a real Chromium against a walled Yoast page, a page that
writes its own article data after load, and a page with nothing, then feeds
each result through the backend's `extractFromCapture()`. 25 checks. It needs
Playwright and skips with a message when there is none, because it is not part
of the platform's CI suite; the parsing it feeds is covered there without a
browser by `backend/src/services/prCoverageExtract.test.js`.

The guard that matters is `the body never leaves the tab`. It has been mutation
tested: emptying `BODY_KEYS` leaves the file parsing cleanly and fails that
check by name.

## Files

| File | What it is |
|---|---|
| `manifest.json` | MV3. Permissions are `activeTab`, `scripting`, `storage`. No host permissions, so it has no standing access to any site. |
| `background.js` | The service worker. Injects the reader on click, builds the capture URL, opens the tab. |
| `reader.js` | What runs in the page. Defines one function with nothing closed over, because `executeScript({func})` serialises the source and sends it to the tab. |
| `options.html` / `options.js` | The Corbel address, and nothing else. |
| `reader.browser.test.js` | The browser test above. |

## What is on the Corbel side

| Path | What it does |
|---|---|
| `POST /api/pr/clients/:id/coverage/capture` | Parses what the extension sent. Same precedence rules as the pasted-link route. |
| `POST /api/pr/clients/:id/coverage/log` | Writes the row. `source` is `extension`. |
| `frontend/src/pages/CoverageCapturePage.jsx` | The capture screen at `/coverage-capture`. |
| `frontend/src/components/CoverageCapture.jsx` | The card, the provenance line and the raw-capture disclosure, shared with the editorial log. |

## If you ever publish it

It is loaded unpacked by the people who work here, which is the right shape for
a tool used by three people. Putting it in the Chrome Web Store would mean a
privacy policy, a review that asks why it wants `scripting`, and a listing that
has to say what it reads. The answer to the last one is already written above.
