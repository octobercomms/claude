# Backend dependency audit

**Where it stands (2 Dec 2026): zero findings of any severity in the
production tree, and zero in the whole tree including dev.** It was 59 —
1 critical, 53 high, 5 moderate — on the morning of the Node 22 upgrade, zero
high or critical from 31 October, back to 8 in production on 2 December as new
advisories landed on versions already installed, and zero again since.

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
`docs/omi/agent-guide.md` for exactly this reason, and a file named
`dependency-audit.md` is one `ls` away.

## If a new finding appears

1. `node scripts/audit-check.js --all` — is it in the production tree?
2. `npm audit fix`, never `--force`.
3. Still there? Read what the fix actually is. A major bump or a downgrade is a
   decision, not a formality: find the call sites, upgrade deliberately, and
   exercise them the way the table above did.
4. An `overrides` entry is the right tool when a transitive dependency is
   pinned by a parent you cannot move. Check the overridden package still
   works with its consumer before trusting it.
