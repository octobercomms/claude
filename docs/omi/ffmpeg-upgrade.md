# Upgrading ffmpeg on the platform box

> **Already done on the current box, on 31 October 2026.** `/opt/ffmpeg` holds
> the build and `backend/.env` carries `FFMPEG_PATH` / `FFPROBE_PATH`. Check
> before you start:
>
> **23 December 2026, two things changed.** `platform.octobercomms.com` had its
> `/opt/ffmpeg` overwritten with an `n8.1.4-43` snapshot, and it went straight
> from install to switch without step 2 below. That proving step has not been
> run against the build now serving there, which matters because the Cues work
> was sensitive to exactly this. `node scripts/ffmpeg-check.js` is the quickest
> way to close it. A duplicate `FFMPEG_PATH` pair may also have been appended
> to that box's `.env`; dotenv takes the last and the values match, so it is
> cosmetic. Caro's box was set up the same day, on the same build, from scratch.
>
> ```bash
> grep -n 'FFMPEG_PATH\|FFPROBE_PATH' /opt/october-source/dev/platform/backend/.env
> stat -c '%n modified %y' /opt/ffmpeg /opt/ffmpeg/ffmpeg
> node scripts/ffmpeg-check.js
> ```
>
> If the grep finds the lines and the check passes 9 of 9, there is nothing to
> do here. **Step 1's `cp` overwrites an existing `/opt/ffmpeg` without
> comment**, and on 2 November a session that trusted a stale line in the agent
> guide replaced a working build that way before noticing the switch was
> already thrown. This runbook is for a new box, a rollback, or a deliberate
> version change.

**Why:** the system package is ffmpeg 4.4 (libavformat 58.76).
`-cues_to_front` arrived in ffmpeg 6.0, so every WebM remux on 4.4 writes its
seek index at the tail. Measured on a 5-minute capture: with the flag the Cues element sits at
byte 465, without it at byte 16,329,148. A viewer dragging the scrubber then
costs a range request to the end of the file.

Three recordings are still in that state, because the remux ran before the
version was known:

| id | title |
|----|-------|
| `13464815` | Adding Captions to Blog post images |
| `1b82dce3` | Falcon Asset Bank |
| `b7f3d0c4` | Your Architect Tutorial |

`services/recordingRemux.js` now probes the binary and drops the flag when it
is unsupported, so nothing fails any more. That is the floor, not the fix: on
4.4 those files get no usable index at all.

## What this changes, and what it does not

ffmpeg is used by eleven services: remux, export, the editor, swipe import,
captions, scenes, example reels, b-roll, silence cut, social captions and
transcription. Until this change only four of them honoured `FFMPEG_PATH`; the
rest spawned the bare name. They all read `services/ffmpegBin.js` now, so one
variable moves the whole backend and `tests/ffmpeg-bin.test.js` fails if a new
service goes back to spawning `'ffmpeg'`.

That matters here because it makes the switch a single reversible line rather
than a system-wide package change. **Nothing is replaced on the box.** The new
build lives in `/opt`, the system's 4.4 stays exactly where it is, and the
switch is two lines in `backend/.env` plus a reload. Rolling back is deleting
those two lines.

It also means no `pm2 kill`: `pm2 reload october-platform --update-env` picks
up the new env with no downtime, and `october-mi-shopify` is never touched. (It
does not use ffmpeg at all.)

**The real risk is not the download, it is eleven services jumping three major
versions.** Between 4.4 and 8.x, filter defaults change, filters get renamed,
and a static build may be compiled without libass (captions) or libmp3lame
(transcription and swipe audio). None of that fails at startup. It fails later,
in a background render, where the only symptom is a job that never finishes.
That is what `scripts/ffmpeg-check.js` is for, and why step 2 is not optional.

## 1. Install a build, changing nothing live

List what is published rather than trusting a URL written down here, because
the version lines move. On 31 Oct 2026 this returned 8.1 and 9.0, and no 7.x at
all:

```bash
curl -sL https://api.github.com/repos/BtbN/FFmpeg-Builds/releases/tags/latest \
  | grep -o '"browser_download_url": *"[^"]*linux64-gpl[^"]*\.tar\.xz"' \
  | cut -d'"' -f4
```

Three rules for picking out of that list:

- **A version in the name, not `master-latest`.** A master snapshot is whatever
  was committed that day.
- **Not `-shared`.** The shared builds need their `lib/` directory beside them
  and an `LD_LIBRARY_PATH`; the plain ones are static and self-contained, which
  is the whole reason this lives in `/opt` instead of being a package.
- **Not the newest major, unless the newest is all there is.** One line back
  (8.1 when 9.0 exists) has had longer in the field, and the jump from 4.4 is
  already three majors. Any 6.0 or later has `-cues_to_front`, so the newest
  buys nothing here.

That gave `ffmpeg-n8.1-latest-linux64-gpl-8.1.tar.xz`:

```bash
VER=ffmpeg-n8.1-latest-linux64-gpl-8.1        # whatever you picked, minus .tar.xz
cd /tmp
# Take the owner from the URL the listing above printed, not from this line.
# On 23 Dec 2026 the listing returned FFmpeg-Builds/FFmpeg-Builds, not BtbN:
# the project moved. GitHub still redirects the old path, but the listing is
# the authority and this line is a copy of it that can go stale again.
curl -LO "https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/latest/$VER.tar.xz"
tar xf "$VER.tar.xz"
sudo mkdir -p /opt/ffmpeg
sudo cp "$VER/bin/ffmpeg" "$VER/bin/ffprobe" /opt/ffmpeg/
sudo chmod +x /opt/ffmpeg/ffmpeg /opt/ffmpeg/ffprobe
/opt/ffmpeg/ffmpeg -version | head -1
/usr/bin/ffmpeg -version | head -1      # still 4.4, untouched
```

If GitHub is unreachable from the box, `https://johnvansickle.com/ffmpeg/`
publishes amd64 static releases in the same shape. Either source is fine: step
2 decides, not the source's reputation.

## 2. Prove it before the platform uses it

```bash
cd /opt/october-source/dev/platform/backend
FFMPEG_PATH=/opt/ffmpeg/ffmpeg FFPROBE_PATH=/opt/ffmpeg/ffprobe \
  node scripts/ffmpeg-check.js
```

Nine checks. It only reads and writes temporary files, so it is safe to run
against production at any time, and it exercises the binary with the services'
own argument builders:

- both binaries run, and are the same build
- `-cues_to_front` is supported
- a real WebM remux lands Cues **before** the first Cluster (walking the EBML
  structure, not grepping for the id, which finds the SeekHead pointer at byte
  ~102 and reports success on a file indexed at the tail)
- an MP4 export lands `moov` before `mdat`
- libass burns a caption using the platform's own fonts directory
- all 14 filters the video services build are present
- a `zoompan` + `xfade` graph actually renders, because listing a filter is not
  running one
- an mp3 extract works (libmp3lame)
- ffprobe reads a duration back

Run it with no env first for a baseline. On the current 4.4 the two Cues checks
fail, which is the whole reason for this upgrade. **If anything else fails on
the candidate, stop here.** Nothing has changed yet.

## 3. Switch

```bash
cd /opt/october-source/dev/platform/backend
printf 'FFMPEG_PATH=/opt/ffmpeg/ffmpeg\nFFPROBE_PATH=/opt/ffmpeg/ffprobe\n' >> .env
grep -c '^FFMPEG_PATH\|^FFPROBE_PATH' .env     # expect 2
pm2 reload october-platform --update-env
pm2 logs october-platform --lines 20           # no startup errors
```

`.env` is gitignored and survives `git reset --hard`, so a deploy will not undo
this. The reload is what matters: `recordingRemux` caches its capability probe
for the life of the process, so a running backend keeps the old answer until it
restarts.

Then confirm the running process agrees:

```bash
node scripts/ffmpeg-check.js    # no env now: reads .env, so it should pass 9 of 9
```

## 4. Redo the three recordings

First find out whether they still need it. **Do not use
`media-store-status.js` for this**: it counts `play_key IS NOT NULL`, so it
reports that a remux happened, not that the remux produced a usable index.
All three tail-indexed recordings already have a `play_key` — which is exactly
why `--force` is needed below — so its "8 of 8 playback copies" was already
true while three of the eight were still broken. It read as finished and cost
a session.

```bash
node scripts/cues-audit.js
```

That opens each playback copy and reports whether its index is at the front,
naming any that are not. It exits non-zero while any are, so it also serves as
the check that the backfill worked. It asks the right question per container:
Cues before the first Cluster for a WebM, `moov` before `mdat` for the MP4
copies that a non-WebM capture produces.

**Run on 2 November 2026 it came back clean: all eight front-indexed**, so the
three recordings below were already redone on 31 October and the backfill is
not owed on this box. The commands are kept for a future one.

```bash
node scripts/remux-backfill.js --commit --force
node scripts/cues-audit.js               # expect every copy front-indexed
```

`--force` is needed because those three already have a `play_key`; without it
they are skipped as done. Then open one of the three in the platform and drag
the scrubber: that is the only check that proves the point to a human.

## Rolling back

```bash
cd /opt/october-source/dev/platform/backend
sed -i '/^FFMPEG_PATH=/d;/^FFPROBE_PATH=/d' .env
pm2 reload october-platform --update-env
```

Back on 4.4 in seconds, with the system package never having been altered. The
remuxed files stay valid either way: 4.4 reads a progressive WebM perfectly
well, it just cannot write one.

## Optional, later: put it on PATH

`yt-dlp` runs ffmpeg itself for swipe audio extraction.
`services/swipeProcessor.js` passes `--ffmpeg-location` when `FFMPEG_PATH` is
set, so that path is covered. Anything else on the box that calls ffmpeg from a
shell still gets 4.4. If that becomes a problem:

```bash
sudo ln -sf /opt/ffmpeg/ffmpeg /usr/local/bin/ffmpeg
sudo ln -sf /opt/ffmpeg/ffprobe /usr/local/bin/ffprobe
hash -r && which ffmpeg
```

Do this only after the platform has run on the new build for a while. A symlink
in `/usr/local/bin` is a system-wide change you have to remember to remove,
where the `.env` lines are not.
