# Backend dependency audit

**Where it stands (1 Jan 2027): the production tree is red and `audit-check.js`
exits 1, as it has since 23 December.** Six are the `domutils` advisories, which
are **accepted, not fixed**: the patched `domutils@4.1.2` cannot be taken,
because `cheerio@1.2.0` breaks against it (tried and reverted on 23 December;
see that entry). Most of the rest go when
[#2222](https://github.com/octobercomms/claude/pull/2222) merges, which is open
and carries the 23 December work. That PR takes it to five HIGH, and five is
the floor until cheerio publishes.

**Do not treat the count as a fixture; it moves without the tree moving.** CI
reported **16** (11 high, 5 moderate) on this PR's head at 16:09 UTC on 1
January; a local run an hour either side reported **18**, the two extra being
`archiver` and `archiver-utils` flagged as dependents of the same `glob` and
`minimatch` moderates. Same lockfile, same `npm ci`, same node v22.24.0,
checked both ways. `npm audit` asks the registry at query time, so the answer
is partly the registry's mood about dependents. Quote the run, not a number.

**A red audit step used to silence most of the job, and no longer does.** The
step sat mid-job at number 55 of 187 with no `continue-on-error`, so from 23
December to 1 January the `backend` job ran 56 steps, failed 1 and **skipped
130** on every PR — including every guard added since. It now runs last, so a
red audit fails the job with every other guard already reported. The habit is
still worth keeping: check a new guard actually ran before believing it guards
anything.

It was zero on 22 December, and the regression since arrived the usual way:
the versions stood still and the advisories moved. It was 59 —
1 critical, 53 high, 5 moderate — on the morning of the Node 22 upgrade, zero
high or critical from 31 October, back to 8 in production on 2 December as new
advisories landed on versions already installed, zero again, and back to 7 on
22 December the same way. Both of those regressions arrived without anything
being installed, on a lockfile nobody had touched. That is the normal failure
mode of this page, not an unusual one: the versions stand still and the
advisories move.

```bash
cd /opt/october-source/dev/platform/backend
node scripts/audit-check.js --all
```

That is the check, and `platform-checks.yml` runs it on every PR. It reads the
tree `npm install --omit=dev` produces, because that is what reaches the box,
and **fails on a finding of any severity** there. It failed only on high and
critical until 2 December; see that section for why that could not hold the
standard this page states.

## Why not just `npm audit fix`

Two reasons, both of which cost time here.

**Its suggested fix is sometimes a downgrade.** For `jimp` it proposed
0.22.12, three years and one major behind our 1.6.1, which would have broken
both call sites: `visualise.js` and `adResize.js` use the v1 ESM API
(`(await import('jimp')).Jimp`). Never run `npm audit fix --force` here.

**It counts packages, not problems.** 38 of the 53 highs were one advisory —
`zod < 4.6.6`, vulnerable to memory exhaustion on oversized collections —
reached through jimp's own subpackages, each of which bundles it.

## What was actually done

| Change | Findings cleared | How it was checked |
|---|---|---|
| `npm audit fix` ×2, lockfile only | 15, including the critical `proxy-addr` IP-spoofing advisory (CVSS 9.1) | the suite |
| `overrides: { "zod": "^4.6.6" }` | 31 | jimp read/composite/resize/write exercised on the new zod |
| `nodemailer` 9 → 10 | 12 advisories on one package | a real SMTP send against a stub: auth, envelope, html, attachment |
| `puppeteer` 22 → 25 | 8 | a real PDF render, plus the Buffer fix below |
| `overrides: { "image-size": "^2.0.3" }` | 1 | an html-to-docx export with an embedded image |

The `zod` override is global and deliberately so: the jimp tree carried 3.23.8
and the remotion tree 4.3.6, and the whole 3.x line is in the advisory range
with no fix published. jimp works on 4.6.7 — exercised, not assumed — so one
override settles both trees rather than two scoped ones settling half.

## The one that would have bitten quietly

puppeteer 24 changed `page.pdf()` to resolve a **Uint8Array** rather than a
Buffer. Every caller of `generatePDFBuffer` passes the result to `res.send()`,
and Express treats only a real `Buffer` as binary: a bare Uint8Array falls
through to its object branch and is JSON-stringified. Every downloaded
report — PR portal, overview, AI visibility, chat export — would have arrived
as `{"0":37,"1":80,...}` under an `application/pdf` content-type. Nothing
thrown, nothing logged.

`pdfService.generatePDFBuffer` now returns `Buffer.from(buffer)`, one
conversion covering all six call sites, and `tests/pdf-buffer.test.js` guards
it. That test measures the Express behaviour itself rather than asserting it,
so the reason the conversion exists cannot decay into folklore.

## archiver, 9 November 2026

`archiver` went in at `^8.0.0` on 8 November with the extension-download
route. It brought the whole of the `[G1]` finding with it — the production
tree's only three moderate advisories were `minimatch ← readdir-glob ←
archiver` — and it had never worked for a second reason: **archiver 8 is
ESM-only**, exporting `Archiver`, `JsonArchive`, `TarArchive` and
`ZipArchive` with no callable default, while the route is CommonJS and calls
`archiver('zip', …)`. Every request threw `archiver is not a function`. Five
500s in twenty-four hours, in the error digest, on a button nobody had
clicked in testing.

**Both majors carry a vulnerable `minimatch`, by different routes**, so
`npm audit fix --force` flips between them for ever:

| | chain | production moderate |
|---|---|---|
| archiver 8 | readdir-glob → minimatch | 3 |
| archiver 7 | archiver-utils → glob → minimatch | 5 |

So the version is the thing that stays and the transitive dependencies are
what move. `archiver` is pinned to `^7.0.1`, the line whose API this codebase
actually calls, and a **scoped** override under it takes glob past
GHSA-3g3m-2fjr-6pw4 (9.0.0 – 14.0.1) and minimatch past GHSA-g3hv-75wg-m249
(7.0.0 – 11.0.0):

```json
"overrides": { "archiver": { "glob": "^14.0.2", "minimatch": "^11.0.1" } }
```

Scoped rather than global on purpose. It reaches the nested copies under
`archiver-utils` (glob 10.5.0 → 14.0.4, minimatch 9.0.9 → 11.0.5) and leaves
nodemon's own minimatch alone, which is dev-only and already accepted below.
The zod override had to be global because both trees carried the bad range;
this one does not, and the narrower tool is the right one when it reaches.

**Production tree: 0 critical, 0 high, 0 moderate, 0 low.**

Checked the way this table asks for: `archiver-utils/file.js:65` calls
`glob.sync(pattern, options)`, which glob 14 still exports, and
`tests/archiver-contract.test.js` zips a real nested directory both ways the
code touches — `directory()`, which is what the route calls, and `glob()`,
which is the path that actually reaches the overridden glob — then reads the
result back with `zipinfo` and `unzip -t` rather than trusting archiver's own
report of success.

## Accepted, not fixed

Nothing, as of 2 December. `nodemon` and its `minimatch` lived here until then;
that entry and why it moved are in the 2 December section below.

Nothing else is excused. `audit-check.js` has no allowlist on purpose — the
moment a finding is permanently waved through in code, the check stops meaning
anything. A finding that genuinely cannot be fixed gets written down here,
with a date and a reason, and the check stays red until someone decides.

## 2 December 2026

Settings → Security reported `[G1]` at critical 1, high 5, moderate 2. Those
are production-tree numbers, because that is what G1 measures, and they
reproduced exactly against the committed lockfile. The whole tree including dev
was 25.

Both are now zero. Why it had regressed since 9 November: nothing had been
installed or changed: new advisories were published against versions already in
the lockfile, and no PR had touched `dev/platform/**` in between, so
`platform-checks.yml` had not run `audit-check.js` since. The check was working;
it simply had not been asked.

**A dead `jest`, carrying most of the count.** `jest` and `@jest/globals`
appeared nowhere in this repository except the devDependencies block declaring
them: no config file, no import, no invocation, nothing in another
`package.json`. The backend suite is 150 hand-rolled `node tests/*.test.js`
guards. Removing the two dropped 289 transitive packages and took the whole-tree
count from 25 to 9. `supertest` stays — `design-routes.db.test.js` uses it.

| Change | Findings cleared | How it was checked |
|---|---|---|
| removed the dead `jest` + `@jest/globals` | 16 whole-tree | all 150 backend guards still pass |
| `npm audit fix`, lockfile only | the critical `cross-spawn` command-injection advisory, plus `terser` → 5.51.4 and puppeteer's `ws` → 8.23.1 | the suite |
| `archiver.glob` `^14.0.2` → `^14.0.7`, `archiver.minimatch` `^11.0.1` → `^11.0.8` | 2 production moderate | `tests/archiver-contract.test.js`, which already zips and reads back both code paths |
| new `@remotion/renderer: { ws: ^8.23.1 }` | 4 high, production | a real render: bundle, `selectComposition`, headless Chromium over the CDP WebSocket, a 40,590-byte MP4 out |
| new `nodemon: { minimatch: ^11.0.8 }` | 2 dev moderate | nodemon 3.1.14 starts, watches and restarts on minimatch 11.0.10 |

The floor bumps matter more than they look. The two `archiver` entries already
said `^14.0.2` and `^11.0.1`, which still *allowed* the versions the lockfile had
pinned, so the advisory sat inside a range the override appeared to have settled.
A floor is only as good as the advisory it was written against.

`@remotion/renderer` pins `ws` at exactly `"8.21.0"`, so nothing but an override
moves it, and `npm audit fix --force` offered `@remotion/renderer` 3.0.23 — a
major downgrade from 4.x that would take the composition pipeline with it. It
re-exports the standard `ws` default export from one file, which is why a patch
bump inside major 8 was plausible; the render is why it is more than plausible.

**`nodemon`'s `minimatch` has moved out of "accepted, not fixed".** That entry
was right about the alternative it was offered: nodemon 1.0.2 is a downgrade of
eleven majors and not worth it for a glob DoS in a local file watcher. It did
not consider the third option. A scoped `nodemon: { minimatch: ^11.0.8 }` keeps
nodemon on 3.1.14 and takes only the transitive dependency forward, which is the
same tool this page already reaches for elsewhere. Verified by watching it
restart, not assumed. The reasoning that put it in that section was sound; the
option it did not weigh is the one that worked.

**The check's bar changed, because it could not hold this page's standard.**
`FAIL_AT` was `['critical', 'high']`. The two production moderates in this
finding — glob GHSA-qxr8-q827-836c and a terser sourcemap-content leak — are
findings `audit-check.js` would have printed in its counts line and then exited
0 on. This page has always stated the standard as zero findings of any severity
in the production tree, so the production bar is now any severity. The dev tree
is untouched: still reported under `--all`, still never failed on.

Mutation tested, which is the only reason to believe the line does anything: the
same production-moderate tree exits 0 under the old bar and 1 under the new one,
and the same advisory dev-only still exits 0.

One thing worth recording because it wasted effort: the first version of this
work added a second guard, `tests/dependency-audit.test.js`, on the stated basis
that nothing in CI had ever run `npm audit`. That was false — `audit-check.js`
and its `platform-checks.yml` step have been here since before this page, and
this page names them. It shipped in a merged PR before the duplicate was
noticed and removed. Grep the workflow for an existing step before concluding a
guard is missing, and read this page first: `CLAUDE.md` points at
`docs/corbel/agent-guide.md` for exactly this reason, and a file named
`dependency-audit.md` is one `ls` away.

## 22 December 2026

`platform-checks.yml` went red on a PR that touched nothing but a test
workflow: 7 findings in the production tree, 1 critical 0, high 4, moderate 3.
Nothing had been installed. New advisories had landed on versions already in
the lockfile, the same way 2 December happened, and the lockfile had not
changed since 10 December. Confirmed before anything else by running
`audit-check.js --all` against a clean `origin/main` checkout, which failed
with the identical 7 — worth doing, because "it is not my change" is cheap to
say and one command to actually show.

Both are now zero again.

| Change | Findings cleared | How it was checked |
|---|---|---|
| `overrides: { "semver": "^7.8.6" }` | 3 — the semver ReDoS GHSA-rfgr-cjwv-66j6 and the two `@remotion/*` moderates that reached it | the suite; the override also dedupes `@remotion/studio`'s nested 7.5.3 away |
| `overrides: { "cheerio": { parse5, tree-adapter, parser-stream } }` to 8 | 4 — parse5 GHSA-wp8c-jm64-5g84 and the three packages flagged through it | `tests/cheerio-parse5-contract.test.js`, below |

**`npm audit fix` was the wrong tool here, and not for the usual reason.** It
does clear the three moderates, and it suggests no downgrade. What it also
does, in the same breath, is move **remotion 4.0.481 → 4.0.551 across fifteen
packages and mediabunny 1.47.0 → 1.66.8**. Both are in range of `^4.0.0` and
`^1.47.0`, so npm treats them as the fix rather than as a change, and the
lockfile diff came to 767 insertions. That is seventy releases through a
production dependency, riding along with a `semver` patch. The remotion bump
may well be fine and may well be worth taking; it is not something to take
unexamined on its way past. A `semver` override clears the same three findings
and moves nothing else.

**Correcting what this entry first claimed about that, on the same day.** It
said the bump went through "the video rendering stack that
`compositionRenderRunner`, every template and the whole Produce pipeline sit
on". That is wrong, and the wording went into a merged commit message and
PR #2212's description before it was checked. Remotion is imported in exactly
two places under `src/` — `services/remotionRender.js` and the `routes/social.js`
that calls it — plus the five files under `backend/remotion/`, and it renders
the A/C/G storyboard reels only. **The Produce composition pipeline
(`compositionRenderRunner`, `compositionBatches`, the templates,
`composition-fx-pixels`, `template-render-pixels`) is raw ffmpeg through
`child_process.spawn` and does not import remotion at all.** The decision not
to take the bump unexamined stands on its own; the reason given for it
overstated the blast radius, and one `grep -rn "require('@remotion"` would
have caught it before it was written down. Which it now has, under
"22 December, part two" below.

So: check what `npm audit fix` moved before keeping it. `git diff` on the
lockfile is unreadable by design, but a twenty-line script comparing
`packages{}` by version between the old and new lockfile is not, and it is
what caught this.

### The seam the parse5 override opens

cheerio 1.2.0 is the latest published release and pins `parse5 ^7.3.0`, so
there is no version of cheerio that takes the fix (npm's own suggestion,
`cheerio@0.22.0`, is a 2016 downgrade). The override has to move all three of
cheerio's parse5 packages together — `parse5` 8.1.1,
`parse5-htmlparser2-tree-adapter` 8.0.2, `parse5-parser-stream` 8.1.1 —
because moving only `parse5` would leave two adapters declaring `^7` talking
to a major they were not built against.

The catch is one layer down. **`parse5-htmlparser2-tree-adapter@8` requires
`domhandler ^6`; cheerio builds its selection and serialisation layer
(`cheerio-select`, `domutils`, `dom-serializer`) on `domhandler ^5`.** npm
nests the 6.0.1 copy under the adapter and leaves 5.0.3 hoisted, so the tree
adapter now hands cheerio nodes built by a different major of the node library
than the one doing the selecting. Nineteen service files require cheerio. A
broken seam there does not throw: it returns an empty selection, and a scraper
reports a page with nothing on it.

Scoped under `cheerio` rather than global, for the reason the archiver entry
gives: nothing else in the tree carries parse5, so the narrower tool reaches.

`tests/cheerio-parse5-contract.test.js` covers it, and its second check is the
one that makes the rest mean anything: spec HTML5 tree construction inserts a
`tbody` that is nowhere in the source, and htmlparser2 does not, so
`cheerio.load('<table><tr><td>cell')` finding one `tbody` proves parse5 is
genuinely the engine on the default path. Without it the whole file could pass
on an htmlparser2 fallback while the override was broken. The rest exercises
what `src/` actually calls — `attr`, `first`, `text`, `remove`, `each`,
`find`, `replaceWith`, `map`, `contents`, `closest`, `toArray`, `removeAttr`,
`nextAll`, `html`, `get`, counted out of the call sites rather than guessed —
then mutation through the seam and back out through serialisation, the
advisory's own subject (an unpaired low surrogate must parse, finish inside
five seconds and not take the surrounding text with it), entity decoding now
that parse5's `entities` has gone 6 → 9, and `xmlMode` still reaching
htmlparser2, which the RSS paths depend on.

Proved in both directions, because a guard that has only ever passed is not a
guard: with the override rolled back to `^7`, the contract test fails
("parse5 is 7.3.0, not 8.x — the advisory is back") and `audit-check.js`
returns the same 4 HIGH findings; restored, both are clean.

Also exercised: all eleven existing suites that reach a cheerio-backed service
(`citation-structure`, `opportunity-radar`, `pitch-match`, `press-segments`,
`press-unsubscribe`, `tenders-empty`, `yoast-scoring`, `prCoverageExtract`,
`budget-gating`, `cache-report`, `search-loop-caching`), and then all 178
non-`.db` backend suites.

One note for whoever runs that full sweep next, because it cost twenty minutes
here: running the suites four-way parallel with `xargs -P 4` fails
`caption-match`, `structure-label`, `composition-fx-pixels` and
`template-render-pixels`. They pass sequentially, on this branch and on main.
They are not isolated from each other, and CI never notices because it runs
each as its own step. The first read of that was "my change broke four
suites"; it had not. Re-run a failure sequentially before you believe a
parallel sweep.

Going sequential has its own trap, hit on the same day. `cues-audit.test.js`
reads stdin, so inside a `while read -r t; do node "$t"; done < list` it eats
a byte of the list and the next suite runs as `eadline-inference.test.js` —
a module-not-found that reads like a broken test. Redirect per command:
`node "$t" </dev/null`. Both of these cost real time, and both produced a
confident wrong answer rather than an obvious error.

## 22 December 2026, part two: taking the remotion bump deliberately

The bump the entry above refused to take as a passenger, taken on its own and
exercised. `package.json` is untouched — the range stays `^4.0.0` and only the
lockfile moves, which is exactly what `npm audit fix` would have done. **No
advisory is involved; the production tree was already at zero.** This is a
dependency moving because it was going to move on the next install anyway, and
better to move it where someone is watching.

| | from | to |
|---|---|---|
| remotion and its 15 sibling packages | 4.0.481 | 4.0.551 |
| mediabunny (transitive) | 1.47.0 | 1.66.8 |
| the bundler `@remotion/bundler` uses | webpack | **rspack 2.3.0** |

28 versions changed, 47 packages added, 11 removed.

### The surface is three functions in one file

`bundle()` from `@remotion/bundler`, `selectComposition()` and `renderMedia()`
from `@remotion/renderer`, all called from `src/services/remotionRender.js`,
with the four compositions under `backend/remotion/`. Nothing else in `src/`
imports remotion.

Checked at the type level first, against the installed `.d.ts` rather than
release notes — the official changelog host is not on this environment's
allowlist, and GitHub's releases page only shows the most recent ten, so 60 of
the 70 releases could not be read. The types settle it anyway:

- `bundle(...)` still resolves to `Promise<string>` and still takes
  `webpackOverride`, now joined by an optional `bundlerOverride`.
- `renderMedia` still destructures `imageFormat` and `concurrency`. The worry
  worth naming: `imageFormat` splitting into
  `videoImageFormat`/`stillImageFormat`. It has not, and `videoImageFormat`
  does not appear.
- `selectComposition` still resolves to a `VideoConfig`, so
  `{...composition, durationInFrames: n}` still works. Its options moved from
  an inline type to the named `SelectCompositionOptions` and gained
  `cancelSignal`; `inputProps` now arrives through `RequiredInputPropsInV5`,
  a name worth remembering when v5 lands.

### What actually changed, which the types do not tell you

All four compositions render, before and after, at 1080x1920, h264, 30fps,
with identical frame counts (90/45/120/90) and identical values returned to
the caller. The frames are right: styleA shows its text, styleG carries the
brand colour through to the rule above the CTA, and storyboardReel at frame 40
shows the second scene's word, which is where the `Series` says it should be.

**The output files are 61–84% smaller, and that is entirely a silent audio
track going away.**

| | 4.0.481 | 4.0.551 |
|---|---|---|
| streams | h264 + **AAC at 317 kbps** | h264 only |
| video bitrate | 202,890 bps | **202,890 bps** |
| container duration (90 frames at 30fps) | 3.051s | 3.000s |
| styleA on disk | 202,280 B | 78,505 B |

The video stream is bit-for-bit the same rate and both encode at crf 18. The
old renders muxed in a silent AAC track for compositions that have no audio,
and that track is also why the container read 3.051s when the video was
3.000s. **One thing downstream did need it, and the first version of this entry
said nothing did.** `renderQc` is clear: it is called only from the ffmpeg
Produce pipeline and the reference analysers, never from this path, and it
branches on `hasAudio` anyway. `brollRender` does not touch these files. But
`socialCaptionRender.captionForPost` does, and when it is given no words it
extracts the audio for Whisper with `ffmpeg -vn`, which against a file with no
audio stream fails with "Output file does not contain any stream". So
captioning an A/C/G clip without supplying words went from transcribing a
silent track to an ffmpeg error quoted at the operator.

The gap predates the bump — any silent upload hit it — but remotion made
silent clips the normal output, so it went from unlikely to likely. Fixed with
the audio probe `captions.js` already had one file away, which now refuses a
silent clip with a reason and tells the operator to supply the words. Guarded
in `tests/social-captions.db.test.js`, which sets a placeholder key so it
reaches the audio check rather than stopping at the missing-key guard above
it; without the probe that test reports ffmpeg's own wording.

Worth generalising from: "nothing downstream reads it" was checked by grepping
for the obvious consumers and not by asking what every caller does with the
file. The caller that cared did not mention audio anywhere near the call.

The remaining consequence is external — a clip an AM downloads and posts now
has no audio track at all, where before it had a silent one.

**The cost: bundling is 3–4x slower.** Two runs each, and the ranges do not
overlap: 1,030 ms and 4,653 ms on 4.0.481, against 15,509 ms and 18,078 ms on
4.0.551. That is the rspack switch. `ensureBundle()` caches the result for the
life of the process, so this is paid once per boot, by whoever renders first
after a deploy, and the service comment already calls first-render cost the
price of admission. It is a real regression in that one moment and it is worth
knowing before someone reports the first render as hanging.

### Rendering it yourself

Remotion fetches its own Chrome Headless Shell from `remotion.media`, which
this environment blocks. The container already has a Chrome, so point remotion
at it rather than widening the network — note `chrome-for-testing` mode,
because `/opt/pw-browsers/chromium` is a full Chrome and not a headless-shell
binary:

```js
browserExecutable: '/opt/pw-browsers/chromium', chromeMode: 'chrome-for-testing'
```

Injecting that around the service needs `Object.defineProperty`: the
`@remotion/renderer` exports are getters with no setter, so a plain
`renderer.renderMedia = ...` is a silent no-op, which cost a round of
confusing "it still downloads" output here.

### The guard

`tests/remotion-contract.test.js`, in the `backend` job. It reads the option
keys the service actually passes out of `remotionRender.js` and asserts the
installed renderer still accepts every one, so adding an option to the service
puts it under guard for free. It also pins the three remotion packages to one
version (a mismatch there fails a long way from its cause) and checks every
composition id the service names is registered in `remotion/index.jsx`.

Proved by breaking it both ways: make the service pass `videoImageFormat` and
the option check fails; rename `styleG` in the entry and the composition check
fails.

What it does not do is render. That needs a browser and about fifty seconds,
and the measured before and after are above instead. Stated plainly because
the alternative is a reader assuming the render is covered on every PR.

Two parser bugs in the test are worth the warning, since both made it *pass*
while checking less than it looked: one regex over the whole options object
consumes the comma the next key needs as a delimiter, so it finds every other
key; and a per-line parse misses `{ serveUrl, id, inputProps }` on one line.
Hence the length assertion at each call site. A parser that silently finds
fewer keys than the code passes is worse than no test.

## 1 January 2027: a size cap on every remote response

Every scraper here reads an externally controlled document into a string and
hands it to cheerio. A timeout bounds how **long** a fetch takes. Nothing
bounded how **big** it was, so one source could decide how much of a 4 GB
Hetzner CX23 a single poll used. `src/utils/httpLimits.js` now holds one cap,
the measurement behind it, and the predicate that classifies an over-cap error.

**Start here, because the brief that asked for this work had it wrong.** This
was requested as a follow-on to "six `domutils` advisories cleared on 23
December by moving to the patched 4.1.x line", on the understanding that those
advisories were already closed and this was belt-and-braces on top.

**They are open, and the 4.1.x move is the one thing already proven not to
work.** `npm audit` in `dev/platform/backend` reports `domutils <=4.0.2` with
exactly the six the brief described:

| Advisory | Severity | What it is |
|---|---|---|
| [GHSA-42h4-gpjh-8xhf](https://github.com/advisories/GHSA-42h4-gpjh-8xhf) | high | `removeSubsets()` burns CPU on many nodes from deep or wide documents |
| [GHSA-67qx-9g9r-35qr](https://github.com/advisories/GHSA-67qx-9g9r-35qr) | high | nested feed items multiply media objects in `getFeed()` |
| [GHSA-qx47-vpjg-465w](https://github.com/advisories/GHSA-qx47-vpjg-465w) | moderate | `find()` / `findAll()` go quadratic on depth |
| [GHSA-f3vc-4w2g-4762](https://github.com/advisories/GHSA-f3vc-4w2g-4762) | moderate | text extraction overflows the call stack |
| [GHSA-5pwf-qwq7-cwxj](https://github.com/advisories/GHSA-5pwf-qwq7-cwxj) | moderate | `findOne()` / `existsOne()` / `getElementById()` overflow it too |
| [GHSA-pvqx-4ghw-x6gp](https://github.com/advisories/GHSA-pvqx-4ghw-x6gp) | moderate | comparing positions of deep nodes goes quadratic |

The tree has `domutils 3.2.2` under cheerio and `domutils 1.7.0` under
`html-to-docx → html-to-vdom → htmlparser2@3`. There is no `domutils` entry in
`overrides` on `main`, no merged commit mentions it, and `npm audit` reports
`fixAvailable: false`.

**Correcting two things this entry first said, on the same day.** It said there
was no 23 December entry and that the remedy was an `overrides` entry to
`^4.1.2`. Both are wrong, and the second is the dangerous one.

The 23 December entry exists. It is in
[#2222](https://github.com/octobercomms/claude/pull/2222), **open and
unmerged**, which is why none of it is on `main` — not because the work never
happened. And that entry's conclusion is the opposite of the brief's: **the
`^4.1.2` override was tried on 23 December and it breaks cheerio.** The audit
went to zero findings in both trees and the lockfile moved two versions, then
`tests/cheerio-parse5-contract.test.js` failed all seven checks with
`adapter.isTag is not a function`, because `cheerio@1.2.0`'s parse5 tree adapter
calls an API `domutils@4` removed. A clean audit and broken HTML parsing in all
nineteen services. Reverted there, and **do not try it again here**: the five
are recorded under "Accepted, not fixed" precisely because there is no action
available while `cheerio@1.2.0` declares `domutils ^3.2.2`. One upstream cheerio
release clears all five. `htmlparser2@12` and `css-select@7` have moved to
`^4.0.2`, but those are not the majors cheerio depends on, which is what
`fixAvailable: false` is reporting.

So the brief's diagnosis was right and its remedy was not. The size cap was
already named in that same 23 December entry as worth adding on its own merits
and explicitly "not a substitute for the version fix", which is this change and
this framing.

**Sixteen to eighteen here against their five** is not a regression: #2222
is what takes it to five. It deletes `html-to-docx`, a dependency nothing
imports — `chatExport.js` was rewritten against `docx` and the package was never
removed — which takes `html-to-vdom`, `htmlparser2@3`, the unreachable nested
`domutils@1.7.0` and 46 packages with it, and it bumps
`postcss-selector-parser`. None of that is on `main`. **Merging #2222 is the
available work here; the override is not.**

The same brief also put the exposure at "10 of the 19 cheerio consumers in
`src/services/`"; counted here, **all nineteen fetch what they parse**, every
one from a source somebody else controls — arbitrary client and competitor
sites, the design press, government portals, and in `mediaAssistant.js` any
public URL a user pastes. There is no half of this surface that only reads
documents we produced.

**The size cap is not a mitigation for any of those six, and the gap is wider
than "partial".** Depth is not size. Measured here, cheerio on the installed
stack, one `<div>` nested N deep and then `$('body').text()`:

| Nesting depth | Document size | Result |
|---|---|---|
| 1,000 | 11 KB | parsed and extracted, 33 ms |
| 5,000 | 55 KB | `RangeError: Maximum call stack size exceeded`, 83 ms |
| 20,000 | 220 KB | `RangeError`, 272 ms |
| 50,000 | 550 KB | `RangeError`, 1,057 ms |

A 55 KB page breaks it. That is **0.6% of the 8 MiB cap**, so no byte limit
reachable from here touches this class of bug. Do not read the cap as cover for
the advisories, and do not let its presence justify deferring the version bump.
What is true, and is why the stack overflow is survivable today: it throws
synchronously out of `cheerio.load()` rather than hanging, and the callers that
matter already wrap parsing — `opencalls/ingest.js` catches per source, so one
hostile page fails one source and the poll continues.

### What the cap does do, and where the figure came from

It bounds bytes into memory, which is a different and real exposure: a gzip
bomb. axios applies `maxContentLength` to **decompressed** bytes and to a
chunked response with no `Content-Length`, so a lying header does not get past
it. Verified against axios 1.21.0: a 4 MiB body sent as 4,098 bytes of gzip
(1,024x) is refused by a 1 MiB cap.

Measured 1 January 2027, 25 fetches, uncompressed bytes:

| Sample | Range |
|---|---|
| all 13 configured `opp_sources` URLs | 8,364 B – 1,628,207 B |
| smallest: `architecturefoundation.org.uk/news.rss` | 8,364 B |
| largest of those: `dezeen.com/feed/`, full-content RSS | 1,628,207 B |
| `architectsjournal.co.uk` articles (4) | 104,990 B – 114,419 B |
| `architecturetoday.co.uk` articles (4) | 1,676,779 B – 1,698,451 B |
| heaviest single fetch: `architecturetoday.co.uk` homepage | 2,044,150 B |

So real pages in this corpus top out just under 2 MiB, and Architecture Today
serves 1.7 MiB for an ordinary article — its normal weight, not an outlier.
**8 MiB**, about 4x the heaviest measured, and deliberately not tighter: a cap
a legitimate page hits drops real opportunities silently, which costs more here
than the memory does. It is also what `rssIngest.js` already used, so the two
feed paths agree. `robots.txt` gets its own 512 KiB cap in both places that
fetch one — `siteAudit.js` and `opencalls/robots.js`, the latter by passing
`maxBytes` to override `http.get`'s default. It is directives, not a document,
and Google itself stops reading at 500 KiB.

Three files already had a cap, at three different figures — `rssDiscover.js`
5 MiB, `rssIngest.js` 8 MiB, `snapshotStudio.js` 4 MiB. Those are left as they
are: each already bounds its fetch, and loosening a working bound to tidy the
numbers is the wrong trade. New work should take the constant.

### Two traps, both of which bite silently

**An over-cap response carries no `err.response`.** axios reports it as
`ERR_BAD_RESPONSE` with `err.response === undefined`. Both polite fetchers
decide whether to retry with `const status = err.response?.status`, so they
read `undefined`, fall through to the retry branch, and download the page they
are refusing **three more times** — the cap making things worse, not better.
`opencalls/http.js` and `tender/http.js` now break out explicitly before that
check. `tests/response-size-cap.test.js` counts requests, so "refused" and
"refused once" are separate assertions.

**`validateStatus: () => true` does not suppress it.** Five of these services
pass that to inspect non-2xx responses themselves, which makes it easy to
assume nothing throws. An over-cap response throws regardless.

And one consequence worth knowing in `utils/fetchHtml.js`:
`needsStealthFetch()` returns `true` for `status === 0`, which is what a soft
failure reports. Without an explicit guard an over-cap page goes to the
FlareSolverr sidecar, which fetches the same oversized document and renders it
— a fetch spent defeating our own cap. It short-circuits with
`fallbackSkipped: 'response_too_large'` before the code that asks whether a
solver is even configured, which is what the test asserts on, so the check
cannot pass merely because no sidecar is running.

### Where the caps are

`utils/fetchHtml.js` is the one that buys the most: `siteAudit` page fetches,
`competitorPages`, `citationStructure` and the `opencalls` render path all go
through it. `opencalls/http.js` and `tender/http.js` cover their own adapters.
The rest set it on the call: `agentReadiness`, `aiSeo`, `brandVoice`,
`contentAudit`, `keywordClusters`, `prEngage`, `prMonitor`, `prTarget`,
`pressRelease`, `siteAudit` (sitemap and robots).

`contentAudit`, `brandVoice`, `keywordClusters`, `prEngage`, `prTarget`,
`pressRelease` and `tender/http.js` were not in the brief's list. They have the
same shape, they fetch from the same kind of source, and `tender/http.js` is
named in `opencalls/http.js`'s own header as solving the same problem for
government portals. A list of fetchers maintained by hand is the thing that
went wrong with the `.db` suites; the guard below is maintained by the check
rather than by the list.

### The guard

`tests/response-size-cap.test.js`, in the `backend` job. Thirteen checks over
local HTTP servers, no network. The structural one bracket-matches each
`axios.get(` call and requires `maxContentLength` **in that call's own
options** — a file-wide grep would pass a service whose second fetch forgot it,
which is how the gap appeared in the first place. Its complement checks the
services behind the three shared fetchers hold no axios of their own.

The load-bearing check is the first: `isResponseTooLarge()` matches axios's own
message string, because the error carries no status and `ERR_BAD_RESPONSE` also
means "JSON did not parse". An axios upgrade that rewords it would silently
turn every caller's size handling back into a generic error — retries back on,
solver fallback back on. That check fails against the installed axios if the
wording moves. **If it fails, fix the matcher; do not delete the check.**

Proved by mutation, eight ways: drop `maxContentLength` (4 checks fail), remove
the no-retry break (3), remove the solver short-circuit (1), reword the matcher
(6), loosen the cap to 1 GiB (1), drop the cap from one service (1, naming the
file and line), and let either `robots.txt` fetch fall back to the document cap
(1 each).

### While in here: axios itself has a finding

[GHSA-26pv-57r2-4g6r](https://github.com/advisories/GHSA-26pv-57r2-4g6r),
moderate, `allowAbsoluteUrls` bypass redirecting requests from a slash-only
`baseURL`. Installed 1.21.0, vulnerable `>=1.0.0 <1.22.0`, `fixAvailable: true`,
and no code here sets a slash-only `baseURL`. Not taken in this change, because
bumping the library these caps are measured against belongs in its own PR with
`tests/response-size-cap.test.js` run against the new version.

### The guard did not run at first, and the audit step moved so it would

There is no separate `audit` job: `audit-check.js` was **step 55 of the
`backend` job**, and `response-size-cap` step 59. So on the first runs of the
PR that added it the audit step failed and the new guard was **skipped**, along
with 129 other steps. Confirmed on three runs, 53163099488, 53163584459 and
53166153705: 56 success, 1 failure, 130 skipped, each time, failing at step 55
each time.

It was wired in correctly — the suite-coverage loop was satisfied and the suite
passed locally, 13 checks against a real axios — but "has a step" and "runs"
are different claims, and only the first was true while a red gate sat ahead of
it.

The fix, taken on 1 January: `audit-check.js` now runs **last in the `backend`
job**, after the suite-coverage loop. A red audit still fails the job, and it
no longer takes 130 steps with it. What the audit reports is a property of the
lockfile rather than of the diff, which is what makes it the one step whose
failure should cost nothing else; the comment above it in the workflow says so,
to stop it drifting back up. The trade is that a red `backend` now means what
it says on every PR, instead of meaning "something broke and a third of the
job never ran".

This is the same shape as §22 of the agent guide, "A feature can be fully built
and still never run", arriving in the job that is supposed to catch it.

## If a new finding appears

1. `node scripts/audit-check.js --all` — is it in the production tree?
2. `npm audit fix`, never `--force`.
3. Still there? Read what the fix actually is. A major bump or a downgrade is a
   decision, not a formality: find the call sites, upgrade deliberately, and
   exercise them the way the table above did.
4. An `overrides` entry is the right tool when a transitive dependency is
   pinned by a parent you cannot move. Check the overridden package still
   works with its consumer before trusting it.
