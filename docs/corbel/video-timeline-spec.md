# A video timeline in Corbel: what it is, what it costs, what it replaces

> **HISTORICAL. The timeline this specifies was built and then replaced.**
> `shared/edl.mjs`, `edlPlay.mjs`, `overlays.mjs`, `Timeline.jsx` and
> `EdlPlayer.jsx` were all deleted in the November 2026 rewrite. The single
> video track this spec treats as a hard constraint is gone: tracks stack and
> composite in order now, and the multi-pass render is one filter graph and
> one encode.
>
> Kept for the costing, the option analysis and section 7's build log, which
> is where the frame-accuracy probe and the filmstrip and waveform findings
> live — and those two modules (`utils/filmstrip.js`, `utils/waveform.js`)
> the new editor inherited whole, so their traps still bite.
>
> For the current model read `editor-composition-model.md`.

Written 31 October 2026, against review item 7.2 ("Edit, and the CapCut
question"). Scoped first, then decided: **option C, build the timeline**, with
**WebCodecs** for the preview. Section 7 records what has been built and what
the build has already changed about the estimate; sections 1 to 6 are the
original scope, left as written so the estimate can be judged against it.

Read sections 1 and 6 if you read nothing else. Section 1 is what you already
have, which is more than the Edit page lets you see. Section 6 is the decision.

---

## 1 · What Corbel already does, today

This matters because the gap is not where it looks. The render pipeline is
real and multi-clip; what is missing is an interface over it.

**The data model already holds an edit, not a file.** `edit_jobs` (migrations
128 and 129) stores `clips` as an ordered list and `ops` as a set of choices:

| What is stored | Where | What it does |
|---|---|---|
| `clips[]` | `edit_jobs.clips` | An ordered list of sources. Two or more combine. |
| `ops.trim` | `edit_jobs.ops` | Keep segments, several per clip, on a single clip |
| `ops.aspect` | same | Reframe to 9:16, 1:1, 4:5 or original |
| `ops.clean_audio` | same | Denoise, high-pass, loudness normalise |
| `ops.captions` | same | Whisper to SRT, burned on, and the SRT offered as a file |
| `ops.caption_template`, `ops.caption_style` | same | How the burned captions look |
| `ops.stills_reel` | same | Build a reel from stills instead of footage |

**Everything renders server-side with ffmpeg**, in `services/editProcessor.js`,
on October's own box. No footage leaves it. Jobs queue, retry, and can be
reopened with changed `ops` so a tweak needs no re-upload.

**Three more services already do work a timeline would otherwise claim
credit for:** `silenceCut.js` (cut pauses and filler), `scenes.js` (the scene
template engine), `brollRender.js` (B-roll placement).

**The Edit page already combines clips.** `ClientEditPage.jsx` takes several
files, appends them in order, lets you remove and reorder, and renders. It
also does per-segment trimming, but only when there is exactly one clip:
`single && doTrim`.

So the honest statement of the gap is narrow: **you cannot see the edit, and
you cannot trim across more than one clip.** The review's own account of the
failure is consistent with that. "There is only a render button" is a page
that does not show its own state, and "it just generated the exact same
video" is the `nothingChosen` path, where no option was ticked and the render
was a re-encode of the input.

---

## 2 · What a timeline actually is

Not one feature. Seven, and the cheap ones are not the ones people picture.

### 2.1 The timeline surface · 3 to 4 sessions

Tracks as rows, clips as blocks on them. Drag a block to reorder, drag its
edge to trim, drag between tracks. A playhead that moves with playback and
can be scrubbed. Zoom, because a 90-second reel and a 20-minute recording
need different pixel-per-second scales.

DOM or canvas. DOM is faster to build and fine to about 50 blocks; canvas is
the right answer beyond that and costs roughly a session more. Either way
this is the part where the estimate is most reliable, because it is ordinary
interface work.

### 2.2 Frame-accurate preview · 2 to 3 sessions

This is the part that makes or breaks a timeline, and it is not a UI problem.

An HTML `<video>` seeks to keyframes, not frames. On a phone recording with a
two-second keyframe interval, asking for 00:04.20 lands you somewhere between
00:03 and 00:05. A timeline whose playhead and whose picture disagree is
worse than no timeline, because every trim is then a guess that only the
render settles.

Two ways out:

- **Proxy renders.** On upload, transcode each clip to a low-resolution,
  all-keyframe copy and scrub that. Correct, works everywhere, costs an extra
  ffmpeg pass per clip plus storage, and needs invalidating when the source
  changes. This is what desktop NLEs do.
- **WebCodecs.** Decode frames in the browser. No server cost, genuinely
  frame-accurate, and supported in current Chrome and Edge. Safari's support
  arrived recently enough that I would not rely on it for a client-facing
  tool without testing on the actual devices.

I would build proxies. Predictable beats clever on the thing that has to be
right.

### 2.3 Filmstrip thumbnails · 1 session

A row of stills along each block, so you can see where a cut lands without
scrubbing. ffmpeg extracts them at an interval on upload; the front end
places them. Cheap, and it is most of what makes a timeline feel like one.

### 2.4 Audio waveform · 1 session

Peaks extracted server-side on upload, drawn under each block. You cut on
speech, so this is not decoration: without it you are cutting blind in the
middle of a word. `silenceCut.js` already computes something adjacent and may
shorten this.

### 2.5 The edit decision list · 3 to 4 sessions

The model that replaces `ops.trim`. Per clip: in point, out point, position,
track, audio gain. Plus transitions between adjacent clips. A migration, and
then the part that is genuinely hard: **translating an EDL into one ffmpeg
filter graph.**

Concatenating clips that differ in resolution, frame rate, pixel format or
rotation requires normalising each input before the concat, and getting that
wrong produces output that plays on your machine and not on the client's
phone. The current processor sidesteps this because it combines whole clips
with a known path. An arbitrary EDL does not get to sidestep it.

### 2.6 Render queue changes · 1 to 2 sessions

A timeline render is longer than a trim, so it needs progress rather than a
spinner, cancellation, and a queue that does not block the three existing job
kinds behind one long render.

### 2.7 Text and overlays over time · 2 sessions

A timeline implies text that appears at 00:03 and leaves at 00:06, positioned
where you put it. Caption burn-in already exists but is whole-video and
template-driven. This is a different feature wearing the same word.

### Transitions · 1 to 2 sessions

Cross-fades at minimum, because a client will ask within a week of seeing a
timeline. Each one is an ffmpeg `xfade` with its own timing arithmetic
against the EDL.

---

## 3 · The total, and the honest uncertainty

**14 to 20 sessions for a first version somebody would use**, excluding
undo/redo, autosave, colour, speed ramps, keyframed anything, and any mobile
support. The spread is mostly 2.2 and 2.5: the preview approach and the
filter graph are where a plan meets a codec and loses.

Two things I would say out loud rather than bury:

**This is the first thing in Corbel that needs frame-level correctness.** Every
other output is a document, a number or a post, and an error is embarrassing.
A wrong frame in a client's reel is visible to their audience. That raises the
standard of testing from "does it run" to "is it right", which is slower work
than the session counts above suggest on their own.

**It is a project with an ongoing cost, not a build.** Browser codec support
moves, phones produce new container quirks, and a timeline is the component
people notice first when it drifts. Budget maintenance, not just
construction.

---

## 4 · What it replaces, and what it does not

**Replaces:**

- The Edit page's toggle list, for anything beyond a single trim
- `ops.trim` as a model, which becomes a special case of the EDL
- Guessing where a cut lands, which is the actual daily cost today

**Does not replace, and should not be sold as replacing:**

| Stays | Why |
|---|---|
| HeyGen avatar reels | A generator, not an edit |
| The Resize engine | Fixed-size composition, and carousels belong there |
| Caption burn-in templates | Whole-video styling, which a timeline does not do better |
| `silenceCut.js` | It decides *where* to cut; a timeline only shows you |
| `scenes.js`, `brollRender.js` | Both produce an edit; the timeline would then let you adjust it |

The last two rows are the interesting ones. A timeline makes the existing
automatic edits **adjustable** rather than take-it-or-leave-it, which is
arguably worth more than the timeline as a thing to type into.

---

## 5 · The cheaper thing, costed

Not a smaller timeline. A different fix for the actual complaint.

| Change | Sessions | What it fixes |
|---|---|---|
| The page says what it will produce before the render | 0.5 | "It generated the exact same video": `nothingChosen` becomes visible, with a line saying what will change |
| Clips as an ordered strip with thumbnails, reorderable | 1 | You can see the edit you have assembled |
| Trim segments across every clip, not only a single one | 1 to 1.5 | The one real capability gap, using the EDL idea without the surface |
| A waveform under the trim control | 0.5 | Stop cutting mid-word |

**3 to 3.5 sessions**, reusing the processor as it stands, and it leaves the
door open: the third row is the EDL by another name, so a timeline later
builds on it rather than replacing it.

What this does **not** give you: frame-accurate scrubbing, transitions,
positioned text over time, or anything a client watching over your shoulder
would call an editor.

---

## 6 · The decision

Three options, and I have a recommendation.

| Option | Cost | What you get |
|---|---|---|
| **A · The cheap fix** | 3 to 3.5 sessions | The Edit page stops lying about what it will do, and trimming works across clips. No timeline. |
| **B · Cheap fix now, timeline scoped later** | 3.5 now, decide again in a month | A working page, and the EDL groundwork laid, with the timeline decided on evidence of whether you still want it |
| **C · Build the timeline** | 14 to 20 sessions, plus upkeep | A browser editor, and the automatic edits become adjustable |

**I would do B.** Not because the timeline is a bad idea: making
`silenceCut`, `scenes` and `brollRender` adjustable is a genuinely good one.
Because of the order. The complaint that started this was that the Edit page
does not say what it does, and that is three sessions, not twenty. Fix that,
use it for a month on real client work, and the answer to "do we need a
timeline" will be obvious rather than argued.

The downside of B, stated plainly: if you already know you want the timeline,
B delays it by three sessions and the cheap fix's first two rows are work the
timeline throws away. That is a real cost, about a session and a half of
waste, and it buys a decision made on evidence.

**What I need from you:** A, B or C. Nothing is being built on this until you
say.

If C, one further answer before any code: proxy renders or WebCodecs for the
preview (section 2.2). I would take proxies, and the difference is an ffmpeg
pass and some storage against a dependency on Safari's codec support. It is
the one choice in here that is hard to reverse later.


---

## 7 · Build log, and what the build changed about the estimate

### Session 1 · the model and the surface

Built: **2.1 (the timeline surface)** and the model half of **2.5 (the edit
decision list)**.

| What | Where |
|---|---|
| The EDL, as a pure model | `dev/platform/shared/edl.mjs` |
| The surface | `dev/platform/frontend/src/components/video/Timeline.jsx` |
| Wired into the page | `frontend/src/pages/ClientEditPage.jsx` |
| Render across clips | `backend/src/services/editProcessor.js` → `cutEdl()` |
| Guards | `backend/tests/edl.test.js` (30), `edit-edl-render.test.js` (7), `edit-route-edl.test.js` (9), plus a 37-assertion browser drive |

The surface does: blocks on one track, drag to reorder, drag either edge to
trim, click the ruler to move the playhead, zoom with fit-to-width as the
default, split at the playhead, delete, and a keyboard equivalent for every
one of those. The preview follows the playhead and shows the clip it is over.

**The one real capability gap is closed.** Trimming used to work only when
there was exactly one clip (`single && doTrim` in the page,
`segs.length && paths.length === 1` in the processor). An EDL cuts across any
number of clips, and `cutEdl` renders it.

### What this changed about the estimate

**2.5 is cheaper than scoped: 1.5 to 2 sessions, not 3 to 4.** The scope
assumed an arbitrary EDL needs one ffmpeg filter graph, and that normalising
inputs that differ in resolution, frame rate, pixel format or rotation was the
hard part. Neither held. Cut each block, normalise it the way `combineClips`
already normalises a whole clip, and concatenate by stream copy: the
normalisation problem was solved in that function in migration 129's work and
is reused rather than rebuilt. The filter graph is still needed for
**transitions** (`xfade` has to overlap two inputs, which a concat cannot),
so that cost moves from 2.5 into the transitions line rather than disappearing.

**No migration was needed.** The EDL lives in the existing `edit_jobs.ops`
JSONB as `ops.edl`, so reopening a job already carries it and the scope's
"a migration, and then the hard part" is just the hard part. Jobs saved before
this read their old `ops.segments` or `ops.trim` back as blocks over clip 0, so
reopening an older edit keeps its cuts.

### What is deliberately not there

- **No second track.** Stacked tracks mean overlay compositing, which the
  processor cannot do. A track that renders to nothing is the page lying about
  its output, which is the complaint this work exists to answer.
- **No playback across a cut.** The preview seeks within the block the playhead
  is over and stops at its edge. Playing the assembled edit is 2.2, and a
  preview that stitched clips in the browser would be showing frames the render
  will not contain.
- **No filmstrip or waveform yet** (2.3, 2.4). Both are server-side extraction
  on upload plus placement on the block, and both are cheap; neither is built.

### Three bugs found while building, worth knowing about

1. **Float comparison deleted blocks.** `(5 + 0.05) - 5` is
   0.049999999999999822 in IEEE doubles, so an exact `>= MIN_ITEM` check
   rejected a block that was exactly the minimum length, and rejected it at 5s
   while accepting it at 1s. Every length test now goes through
   `atLeastMin()`, and times are pinned to the microsecond. This is the class
   of bug the scope warned about under "the first thing in Corbel that needs
   frame-level correctness", and it arrived in the first hour.
2. **`clipPaths` shifted every index after a missing clip.** The processor
   built its path list by pushing only files that existed, so a job whose
   second clip had gone from disk rendered the third clip's cuts from the
   second clip's footage. Harmless while clips were whole and in order;
   silently wrong the moment indices mean something. Now built with `map` and
   a null hole.
3. **Fit-to-width rescaled mid-drag.** A trim shortens the edit, fit stretches
   the edit back across the lane, so the edge being dragged chased the pointer
   and every trim landed short. The scale is now frozen for the duration of a
   drag, which is what desktop editors do and why their trims feel direct.

### Session 2 · the filmstrip

Built: **2.3 (filmstrip thumbnails)**.

| What | Where |
|---|---|
| Extraction, in the browser | `frontend/src/utils/filmstrip.js` |
| Placement, pure and tested | `frontend/src/utils/filmstripPlace.js` |
| Drawn on the block | `Timeline.jsx` |
| Guards | `frontend/tests/filmstripPlace.test.mjs` (12), plus a 66-assertion browser drive |

**The scope was wrong about where this runs, and the correction matters.** It
said "ffmpeg extracts them at an interval on upload; the front end places
them". On the Edit page a clip is a local `File` with a `blob:` URL from the
moment it is dropped and does not reach the server until Render is pressed, so
server-side extraction would leave the timeline blank for exactly as long as
the timeline is being used, filling in only for a job reopened later. The
filmstrip is most of what makes a timeline feel like one, so it has to be there
while the edit is being made.

A browser can do it: seek a `<video>`, draw the frame to a canvas, keep the
JPEG. Thumbnails are the one part of a timeline that does not need frame
accuracy, so seeking to a keyframe rather than a frame costs nothing here,
which is exactly why this is cheap when 2.2 is not. Twelve stills per clip at
44 CSS pixels tall, sampled at the middle of each slice rather than the start
because a still taken at 0 is often a black frame from a fade-in.

One strip per source clip serves any number of blocks over that clip. A trim
changes which stills are in range, a split changes which block each belongs to,
a reorder changes neither, and nothing is re-extracted for any of them. The
half-open interval matters: a still at exactly the cut point belongs to the
block starting there, or a split draws one frame twice.

**Still no server work, and no waveform yet.** 2.4 needs peaks, which a browser
*can* compute via `AudioContext.decodeAudioData`, but decoding a whole audio
track to float arrays is a different order of cost from twelve seeks. That one
is worth doing on the server, on upload, for remote clips, with the local case
honestly left blank until the first render. Decide that at the start of 2.4
rather than assuming either way.

### Two bugs in the extraction loop, both only findable by driving it

1. **A duration arriving tore down the extraction.** The hook keyed its effect
   on the clips array, and the page replaces that array whenever the browser's
   metadata probe lands a duration, which is within a second of every upload.
   The in-flight extraction was cancelled and never retried, because the cache
   already held a `working` entry for that clip. Every block said "reading
   frames" for the rest of the session. Keyed on the clip ids now.
2. **A mutex plus a teardown deadlocked.** With the first fix in, adding a
   second file still killed it: the loop reading the first clip was cancelled,
   and the replacement loop found the `running` mutex still held by the loop
   that had not finished unwinding, so it returned and nothing was read again.
   Replaced with one pump for the life of the component that takes another pass
   when the clip list changes, rather than being replaced.

Neither would have been caught by reading the code, and neither throws.

### Session 3 · the waveform

Built: **2.4 (audio waveform)**.

| What | Where |
|---|---|
| Decoding, in the browser | `frontend/src/utils/waveform.js` |
| Peaks, slicing and the drawn path, pure and tested | `frontend/src/utils/waveformPeaks.js` |
| Drawn under each block | `Timeline.jsx` |
| Guards | `frontend/tests/waveformPeaks.test.mjs` (20), plus a 45-assertion browser drive |

**The server-vs-browser decision, as promised, with the numbers.** ffmpeg does
this far more cheaply: `-ac 1 -ar 8000 -f f32le` is 32KB a second, so a
twenty-minute recording streams 38MB and buckets down to a few kilobytes, and
`silenceCut.js` already does something adjacent. If the clips were on the
server, the server would win outright.

They are not, which is the same wall 2.3 hit, and a waveform that appears only
after you have finished cutting is a waveform for a job you have already done.
So: the browser, with the cost stated rather than buried.
`decodeAudioData` into an `OfflineAudioContext` at 8kHz mono resamples on the
way in, bringing twenty minutes down to about 38MB of transient float data
instead of nearly half a gigabyte. The file read cannot be made cheap, so there
is a **300MB ceiling**: a 1080p phone clip runs 10 to 20 Mbps, so that covers
every reel and short clip and excludes the long screen recordings where reading
a two-gigabyte file into an ArrayBuffer would take the tab down. Above it the
block says "clip too large to read audio", because an absence that explains
itself is worth more than a blank strip.

### Three things the build changed

**Audio is drawn in decibels, not linearly, and that is not a detail.** A sine
tone through AAC measures about -18 dBFS, which is 0.13 of full scale: drawn
linearly that is a one-pixel bar in a sixteen-pixel strip, and real speech is
quieter. The first version was linear and the drive caught it as a flat line.
Linear peaks stay as the data, because that is what was measured; the curve
belongs to the drawing, with a -60 dBFS floor so a quiet room still reads
differently from true silence.

**A clip with no audio and a codec the browser cannot read throw the identical
error.** `decodeAudioData` on an mp4 with no audio track raises
`EncodingError: Unable to decode audio data`, exactly as an unreadable codec
does. Reporting "audio could not be read" for a screen recording made with no
microphone sends you looking for a fault that is not there, so the track is
probed first with `captureStream().getAudioTracks()`, which answers it: zero
tracks for a silent file, one for a file with sound. Chromium and Firefox have
it, Safari does not, which is what the third wording is for: there it says "no
audio, or a format this browser cannot read" rather than picking a cause.
Probing first also avoids reading a whole file to decode audio that is absent.

**Peaks, not averages.** An average over a few thousand samples of speech
trends towards silence and draws a flat line through the middle of a sentence.

### On testing a drawing

The assertion that matters is not that a waveform appears, it is that a loud
moment is drawn where it happens: an offset waveform moves a cut confidently to
the wrong place, which is worse than no waveform. So the drive uses a clip that
is ten seconds of silence apart from one second of tone at 6s, verified with
ffmpeg's own `volumedetect` (-91 dB either side, -17.9 dB inside), and checks
the loud columns land at 60 to 70 per cent of the block, with the right width.
After a trim it derives the expected position from the in and out points the
block itself reports, rather than from a number pasted into the test: a fixed
expectation would be either too loose to catch an offset or too brittle to
survive a good run.

That mattered. Three mutations of the slicing arithmetic passed the first
version of those assertions, and one of them drew the burst at 11 per cent of
the block instead of 22, which is a cut landing half a second early.

One mutation is left surviving and said so here: making each column sample a
single peak instead of the range it covers. It undersamples, so a very short
transient could be missed, but it does not move anything, and the waveform is
for cutting on speech rather than for finding clicks. Catching it would need a
clip built around a 20ms tick and would guard a property this feature does not
need.

### Session 4 · the render queue

Built: **2.6 (render queue changes)** — progress, cancellation, and a queue
that no longer blocks.

| What | Where |
|---|---|
| Progress, cancellation, concurrency | `backend/src/services/editProcessor.js` |
| The writes, scoped so they cannot revive a stopped job | `backend/src/services/editJobs.js` |
| `POST …/edit/:id/cancel` | `backend/src/routes/edit.js` |
| Columns | `backend/migrations/228_edit_job_progress.sql` |
| The bar and the Stop button | `frontend/src/pages/ClientEditPage.jsx` |
| Guards | `backend/tests/edit-queue.test.js` (20, in CI), plus a 20-assertion browser drive |

**Progress carries a stage, and that is the point.** A bare percentage on a
multi-pass render is a number nobody can check. "Cutting block 3 of 7" can be
read against the timeline on screen; "41%" cannot. The percentage exists to
move, the stage exists to be believed. Phases are weighted assemble 0–55,
render 55–90, captions 90–100, tested to tile with no gap and no overlap,
because a gap makes the bar jump forward between passes and an overlap makes
it jump back, which reads as a render that has restarted. Assembling gets the
largest share because every block is re-encoded there, which is where the
minutes go on a timeline render.

ffmpeg's own `-progress pipe:1` supplies the position. Two notes for whoever
touches it: `out_time_ms` is a misnomer and has been microseconds for years,
so both key names are read and both divided by a million; and a chunk can
split a line, so the remainder is carried over, or a progress line arriving in
two reads is dropped and the bar stalls then jumps.

**Stop had to work in two places at once.** Killing the current ffmpeg is not
enough, because the assembly loop starts the next cut a millisecond later, so
the job also carries a flag checked between passes. The order matters: the
database row changes first, then the processor is asked to kill, so a job
caught between invocations still stops at its next check rather than running
to completion and appearing in the client's asset library after the operator
asked for it not to. SIGKILL, not SIGTERM: ffmpeg handles SIGTERM by
finalising the output, which makes Stop appear to do nothing for several
seconds on a long render, and the output is discarded either way.

**Two ways a cancellation could have been reported as a failure.** ffmpeg
exits non-zero when killed, so a killed process is classified as a
cancellation rather than an error; and `fail()` and `setProgress()` are scoped
to `status = 'processing'`, so a write already in flight from an ffmpeg
callback cannot overwrite the cancellation or revive the row. Being told your
edit broke when you pressed Stop is the kind of thing that stops people
pressing Stop.

**The queue runs two renders at once** (`EDIT_WORKERS`, bounded 1 to 4).
One worker meant a twenty-second trim waited behind a five-minute timeline
render with nothing on screen to explain it. Two is deliberately modest:
ffmpeg at `-preset veryfast` already uses several cores, so a third mostly
takes time from the other two, and the box also serves the app. Each worker
claims its own row with `FOR UPDATE SKIP LOCKED`, which already existed.

**A cancelled edit can be run again.** Without that, Stop strands the edit and
becomes a button nobody presses.

### What the testing caught

The stills-reel path returns early and completed without checking for a
cancellation, so it was the one route where Stop could be pressed and ignored,
and the reel would still be indexed. Found by asserting that *every* path
reaching `complete()` has a check close before it, rather than checking the
one path I had in mind.

### Session 5 · transitions

Built: **Transitions** (the spec's last line before the totals), and with it the
ffmpeg filter graph both it and 2.7 needed.

| What | Where |
|---|---|
| The model, the offsets, the graph | `shared/edl.mjs` |
| The faded render | `backend/src/services/editProcessor.js` → `cutEdl` |
| The picker and the drawn overlap | `frontend/src/components/video/Timeline.jsx` |
| Guards | `tests/edl.test.js` (50), `edit-edl-render.test.js` (11), `edit-transitions.test.js` (6, renders real video), plus the browser drive at 59 |

Five types: cut, fade, via black, wipe, dissolve. Each is bounded between 0.1s
and 2s, and clamped to half the shorter of the two blocks it joins, because a
fade longer than either block makes `xfade` produce an output shorter than its
own offset and ffmpeg does not report it, it drops frames.

**A transition is stored on the block it fades INTO**, not in a list between
blocks. It belongs to the join on its left, and keeping it on the right-hand
block means a reorder, a split or a delete carries it or drops it with the
block it describes. A between-blocks list would need re-indexing on every one
of those, which is exactly the bookkeeping that silently puts a fade in the
wrong place.

**The hard part was not where the spec put it.** The scope said transitions
needed "an ffmpeg `xfade` with its own timing arithmetic against the EDL", and
the arithmetic is indeed where this goes wrong, but the input compatibility
problem was already solved: `xfade` requires its inputs to agree on
resolution, frame rate, pixel format and audio parameters, which is precisely
what `cutEdl`'s normalisation pass already guarantees. The work that made an
arbitrary concat safe made the filter graph safe too.

### The arithmetic, and why it is the whole risk

`xfade` takes an `offset`: the time **in its first input** at which the
transition begins. Chaining it is where this breaks, because each xfade's
first input is the *output* of the one before, already shorter than the blocks
that went into it by every fade so far. An offset computed from the blocks'
own start times puts every fade after the first late by the sum of the fades
before it, and ffmpeg renders it without complaint.

So the offsets are a running total of the chained output, they live in
`shared/edl.mjs` beside the arithmetic the surface draws from, and
`laidOut()` returns the same numbers. That equality is the property worth
having: a fade cannot land anywhere the timeline did not show it.

Audio uses `acrossfade`, which needs no offset at all: it always joins at the
end of its first input and shortens the result by the same `d`, so it stays in
step with the video chain without being told where to be.

A hard cut between two faded joins still goes through the chain, as a
one-frame fade, because a single pass cannot mix concatenation with xfade.
Stated rather than hidden, and the render test checks that one frame is
invisible: the colour either side of such a join is the block's own.

### Verified against ffmpeg, not reasoned about

`edit-transitions.test.js` renders real video and measures it. Three
solid-colour blocks, then the colour sampled out of the render at the instants
the model says each block occupies. A fade in the wrong place shows up as the
wrong colour at a known time. It checks:

- the rendered duration matches the model to within a frame (13.5s predicted,
  13.52s rendered, the difference being container and AAC padding)
- every block is where `laidOut` drew it
- the middle of a fade is a genuine blend of both blocks, not a hard cut at
  the right time
- a hard cut inside a faded edit is still a cut
- every type the picker offers actually renders
- a wipe is a wipe: mid-transition the two edges of the frame differ, where a
  fade's whole frame is one blend

That last one caught a mutation mapping every transition type to `fade`, which
nothing else could see: every xfade type produces the same output length.

### Two bugs found by driving it

1. **A fade alone was dropped before it reached the renderer.**
   `isWholeClipsInOrder` decides whether an edit needs the EDL at all, and an
   edit whose only change was a cross-fade read as "untouched", so the EDL was
   never sent and the render came back with hard cuts where the timeline drew
   fades. The same trap as gain in session one, and worse, because the page
   showed the fade.
2. **My own sampler smeared a wipe into a fade.** Scaling a 240-pixel frame
   down to two columns averages the whole width into both samples, so a real
   wipe read as a uniform blend and the assertion failed against correct code.
   Four columns, comparing the outer two.

### Session 6 · positioned text over time

Built: **2.7 (text and overlays over time)**. That is the last part before the
preview.

| What | Where |
|---|---|
| The compiler and the escaping | `shared/overlays.mjs` |
| The burn | `backend/src/services/editProcessor.js` → `burnOverlays` |
| Bounds at the route | `backend/src/routes/edit.js` → `overlayProblem` |
| The editor and the bands | `frontend/src/components/video/Timeline.jsx` |
| Guards | `tests/overlays.test.js` (30, of which 7 render real video), `edit-route-edl.test.js` (17), and the browser drive at 88 |

**ASS subtitles, not `drawtext`.** The caption pipeline already burns ASS
reliably through ffmpeg's `subtitles=` filter, ASS has absolute positioning and
per-event timing natively, and its escaping rules are narrow enough to state
exactly. `drawtext` would have meant a second text mechanism with its own font
handling and operator text interpolated into a filter string. One of those is
a known quantity.

**The escaping is the part that matters.** In ASS, `{` opens an override
block, so `{\pos(0,0)}` typed into a text box would move the text and
`{\c&HFF&}` would recolour it: an operator would have found a way to drive the
renderer by typing. Both braces are replaced rather than stripped, so the text
still reads as what was typed, and a backslash becomes a forward slash so it
cannot start an escape of its own. There is a test that renders the injection
attempt and checks the text stays where *it* was placed rather than where the
typed tag asked.

**Positions and sizes are fractions of the frame**, so the same overlay is in
the same place whether the edit renders 9:16, 1:1 or 4:5, and a size that
reads well on 1080×1920 is not tiny on a wider frame.

**Times are timeline times, which pins an overlay to a time and not to a
block.** Reordering the timeline therefore moves the footage underneath it.
That is right for what these are mostly for, a hook line over the first three
seconds of a reel, and wrong for a lower third naming whoever is on screen.
Pinning to a block is a later choice rather than an oversight, and the spec
should say so before somebody treats it as a bug.

**The cost, stated.** The overlay burn is a second encode of the whole video,
because it runs after the caption pass so text sits on top of everything the
edit produced. On a reel that is seconds; on a long render it is real. The fix,
when it is worth doing, is to chain two `subtitles=` filters inside the caption
pass so both burn together, which means reaching into `captions.burn` and is a
bigger change than this part needed.

### The float trap, for the third time

`1.2 - 1` is 0.19999999999999996, so an overlay repaired to exactly the minimum
shown length was then judged too short and dropped. That is the same trap as
`MIN_ITEM` in session one and the waveform's own assertions in session three.
`shownLongEnough()` now owns the comparison and both the module and its tests
go through it. **Any duration comparison in this codebase wants an epsilon**,
and that is now written in the agent guide as a rule rather than a story.

### Two more things the drive caught

- **Text alone was not counted as an edit**, so a set of untouched clips plus
  one line of text came back "nothing is set to change" while the text was
  plainly on the timeline. The same shape as the fade in session five and gain
  in session one: three instances now, each found by driving rather than
  reading.
- **An empty text row counted as an edit**, which would have let Render run on
  a row with nothing in it and return the same video. That is precisely the
  complaint this whole project exists to end.

### After session 6 · the sweep, and the bug it found

Everything buildable was green together: 244 frontend units, 178 backend
assertions across every file CI lists, and four browser drives.

Then one path that had been wired without ever being driven: reopening a saved
job whose stored edit carries trims, a cross-fade and an overlay. **It lost the
fade.** `normalise` did not copy the transition, and normalise runs on every
reopen *and* every time the clip list changes, so a fade set before a second
upload disappeared silently in ordinary use, with the overlap still drawn a
second earlier.

Both halves are now driven: a reopen that checks the trims, the fade, its
length and the overlay all came back and go out again in the payload; and an
upload mid-session that checks the fade survives it. That is also now a rule in
the agent guide, because it is the third rule of this shape: a new EDL field
must be carried through `normalise`.

One assertion in my own drive had to be rewritten rather than the code: it
expected an overlay band "about 30% along" from where the ruler was clicked,
but the lane scrolls, so a click at a fraction of its width is not a fraction
of the edit. It now derives the expectation from the overlay's own start
against the edit's length.

### Session 7 · playing the edit, and the probe that changed the plan

**2.2 is built, and not on WebCodecs.** The decision to use WebCodecs rested
on one claim in section 2.2: that an HTML `<video>` seeks to keyframes rather
than frames, so a playhead at 00:04.20 lands somewhere between 00:03 and
00:05. That claim is wrong for Chromium, and the probe that settled it took
twenty minutes.

**The probe.** Footage with its frame number burned into every frame as a
colour: the low nibble in red, the high nibble in green, a clip identifier in
blue, so reading one pixel gives the exact frame on screen. Then eleven seeks
per clip, deliberately mid-GOP, comparing the frame painted against the frame
asked for.

| Footage | Keyframe interval | Targets exact | One-frame step |
|---|---|---|---|
| 30fps, clean | 2.0s | 11 of 11 | exact |
| 29.97fps, B-frames, rotation metadata | 2.5s | 11 of 11 | exact |

`currentTime` does a precise seek; `fastSeek()` is the keyframe one. So
decoding frames by hand would have rebuilt, at the cost of a demuxer
dependency and two to three sessions, something the browser already does
correctly. **`driftFrames` keeps the question open at runtime**: the player
compares the painted frame's `mediaTime` against the time it asked for, and
where a browser does seek coarsely it says which frame is actually on screen
rather than letting the playhead and the picture disagree in silence.

**What got built instead.** `shared/edlPlay.mjs` is the playback model —
which clip is on screen and where inside it, when the next hand-off falls,
which clip to load before it arrives, what is on screen during a cross-fade,
and where one frame forward or back lands. `components/video/EdlPlayer.jsx`
is two stacked elements: one plays the current block while the other is
already loaded and seeked to the next block's in-point, so a cut is a swap
rather than a stall. Transport is play, pause, one frame either way, and the
arrow keys.

Cross-fades are drawn rather than skipped, because `laidOut` already computes
the overlap: during one, both elements play and the opacity ramp is the
transition. `fade` and `dissolve` are that ramp; `fadeblack` adds a veil that
dips through black at the midpoint; a wipe is **not** claimed, because the
easing would be the component guessing at ffmpeg, so it previews as a cut and
the player says which transition the render will apply.

### Three faults, each only findable by driving it

1. **The machine deadlocked at every clip's natural end.** It was driven from
   inside `requestVideoFrameCallback`, which is the right place to read the
   painted frame and the worst place to make decisions: the element stops
   painting when the clip ends, so the callback stops firing, and the
   hand-off that would have moved to the next clip lives inside the callback
   that is no longer running. The machine now runs on `requestAnimationFrame`
   and the frame callback only records. **An `ended` listener is the belt to
   that braces** — and the drive now asserts the playhead advances *within* a
   clip, because with only the listener the position jumps once per cut and
   is frozen in between, which every assertion about ordering still passes.

2. **A seek to a frame's exact boundary is a coin flip.** Stepping by `1/fps`
   from an arbitrary time lands on boundaries, and repeated steps showed the
   same frame twice and then skipped one. Steps now run on the *source's*
   frame grid and land in the middle of a frame, where there is only one
   frame it can be. The grid has to be the source's, not the timeline's:
   adding `1/fps` to a timeline time accumulates an offset belonging to no
   clip, and two clips in one edit need not share a rate.

3. **Pausing left the clock and the picture a frame apart.** The element's
   `currentTime` is where playback stopped; the picture is the last frame it
   painted, which can be the next one along. Invisible until you step, and
   then every step is out by one. `stop()` now settles the playhead onto the
   painted frame and seeks the element to the middle of it — but only off the
   back of playback, because a paused element paints nothing, so settling on
   its last report drags the playhead back to where play stopped and every
   subsequent step fights it.

The guards: `backend/tests/edl-play.test.js` (42 assertions, all ten
mutations caught) and `scratchpad/edl/drive-play.mjs` (61 assertions against
the frame-indexed footage). Two component faults survived the drive's first
version — no heartbeat, and no settle — and the two assertions added to catch
them are the ones that compare the readout to the painted pixel.

### Next session

**What remains of the spec.** Only 2.2's furthest edge: the preview does not
composite burned captions or the safe-zone guides into playback the way the
render will, and there is no audio gain node, so a block boosted above 100%
plays at the volume cap and says so rather than sounding right.

Everything else in sections 2.1 to 2.7 and the transitions line is built.

### Session 8 · the gain that nothing could set, and a dead end

**The audio gain node is built, and the control that makes it worth having.**

The gap as session 7 left it was that "a block boosted above 100% plays at the
volume cap and says so rather than sounding right". Looking at it again turned
up something worse: **nothing in the interface could set a gain at all.** The
EDL has carried `gain` since it was written, `normalise` clamps it to 0..4,
and `editProcessor` applies it with ffmpeg's `volume` filter — and no surface
ever wrote it. So the feature worked end to end and could only be reached by
hand-editing a saved EDL, and the player's warning described a state nothing
could produce.

Both halves shipped together, because either alone is pointless:

- `EDL.setGain` / `EDL.gainOf`, and a per-block volume slider on the selected
  block in the timeline. Per block, not per edit: the case it is for is one
  clip recorded quieter than the rest. 0 to 200%, although the model allows
  400%, because a boost past 2 on speech is distortion rather than volume.
- `components/video/audioGain.js` and `PLAY.levelFor`. An element's `volume`
  is clamped to 1, so exceeding it means element → `MediaElementAudioSourceNode`
  → `GainNode` → destination.

Three browser facts the design rests on, each measured in `drive-pr5.mjs`
rather than assumed:

| fact | why it shapes the code |
|---|---|
| `createMediaElementSource` throws on a second call for the same element | the node is cached on the element, and a *failed* attempt is cached too, as `null` |
| Setting `element.volume` above 1 **throws** in Chromium, it does not clamp | a gain put on the element would stop playback, not play quietly; `levelFor` keeps the element at 1 and the gain on the node |
| `AudioParam.value` is float32 — 1.6 reads back as 1.600000023841858 | nothing reads it back to compare |

The graph is built only for an edit that has a boosted block, and only from
inside the play gesture, because routing is irreversible and a suspended
context is silent — a player that routed every edit would risk the audio for
nothing. Both elements are routed or neither is. Where any of that fails,
`levelFor` degrades to exactly what `volumeFor` gave and the warning stays up.

**The caption overlay is a dead end with this toolchain.** The other half of
2.2's remaining edge was compositing a chosen caption template over the
preview, which draws nothing today: the plain captions have a CSS placeholder
and the template, the thing that sets the type, the size and the position,
has none.

The plan was to ask `previewFrame` for its own frame on a transparent ground
and lay that over the picture — same ASS, same fonts, same geometry. It does
not work. ffmpeg's `subtitles` filter draws libass output into the colour
planes and leaves alpha alone: over a `color=black@0.0` ground, measured
across `rgba`, `yuva420p` and `yuva444p`, **every one of 2,073,600 pixels came
back at alpha 0** — the type is in the file's RGB with nothing to show it
through. An overlay nobody can see is worse than no overlay, so it was taken
back out and the editor says the template is not drawn over the preview.

Two ways to close it, costed:

1. **Burn the sample captions over a real frame of the footage.** `previewFrame`
   already takes a `source`, so this is the engine's own compositing rather
   than a second implementation of it. The work is resolving the editor's
   current clip to a path the backend can read, and showing a still rather
   than a live overlay. Call it half a session.
2. **Re-implement the templates in CSS.** 31 of them, each with its own
   animation type, and every one a guess at what ffmpeg will do. This is the
   thing the wipe transition is deliberately not claimed for.

My read is (1), and only if "where will this template put its words" comes up
again. The swatch in the picker already answers what it looks like.
