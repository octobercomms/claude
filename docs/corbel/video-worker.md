# Corbel Video Worker (auto-edit pipeline — slice 2)

The dedicated worker that drains `video_jobs` and runs the Video Studio
auto-edit pipeline. Code lives in `dev/platform/worker/`. It runs on its **own
box** (editing is CPU/IO-heavy and the media is untrusted — kept off the app
server), talks to the platform **only over HTTPS** with a shared `WORKER_TOKEN`,
and needs no database access or shared disk.

Pipeline: **ingest → roughcut → caption → grade → export**, with a QA grade loop
(score < 85 → tighten & re-cut, capped at 2 re-edits) before export.

## Worker API (platform side)
Mounted at `/api/video/worker` (in `backend/src/routes/videoWorker.js`), before
the global rate limiter and the session-authed `/api/video` router. Every call
carries `X-Worker-Token: <WORKER_TOKEN>` (constant-time checked; the API refuses
all requests until `WORKER_TOKEN` is set in the backend env).

- `POST /claim` → claims the next queued job (`FOR UPDATE SKIP LOCKED`) and
  returns it with the project + ordered clips.
- `GET /clips/:clipId` → stream a raw clip.
- `GET /projects/:id/brandkit` → fonts (with usage role) + palette for
  deterministic caption typography; `GET /brand-asset/:id/file` streams a font.
- `POST /clips/:clipId/probe` → ingest reports duration/dimensions.
- `POST /jobs/:id/complete` → advance the queue; for `stage:'grade'` it carries
  the score and the platform decides loop-back vs. export.
- `POST /jobs/:id/fail` → mark failed.
- `POST /projects/:id/output` → upload the finished master (the AM downloads it
  from the session-authed `GET /api/video/projects/:id/output`).

## Stages
- **ingest** — download each clip, `ffprobe`, report duration/dimensions.
- **roughcut** — trim dead air (`silencedetect`), normalise every kept segment
  to vertical 1080×1920, concat.
- **caption** — transcribe (OpenAI Whisper) → brand-styled ASS captions. Font =
  the client's uploaded brand font (body role), resolved by its real family name
  from the font's `name` table; colour = the brand palette. **Typography is
  deterministic from the brand kit, never model-chosen.** Skipped cleanly with
  no `OPENAI_API_KEY`.
- **grade** — sample frames + transcript → Claude scores 0–100. Under 85 (and
  under the re-edit cap) loops back to roughcut; else advances to export. Passes
  ungraded (85) with no `ANTHROPIC_API_KEY`.
- **export** — burn captions, encode the delivery master, upload, clean up.

A minimal box (just ffmpeg, no API keys) still produces a trimmed vertical cut;
add the keys for captions + the QA loop.

## Box setup
1. **System deps:** `ffmpeg` + `ffprobe` (`apt-get install -y ffmpeg`), Node ≥ 18.
2. **Platform:** set `WORKER_TOKEN` (any long random string) in the backend env.
3. **Worker:**
   ```bash
   cd dev/platform/worker
   npm install
   cp .env.example .env   # PLATFORM_URL, WORKER_TOKEN, optional API keys
   npm start
   ```
4. Keep it up with pm2: `pm2 start ecosystem.config.js`, which names the
   process `video-worker` and pins `TZ` to Europe/London — without it a Node
   process on cloud Linux logs every timestamp an hour out during BST. Run
   several with distinct `WORKER_ID` to scale; claims are SKIP LOCKED so
   workers never collide.

## Deploying it

**On the app box**, `update.sh` handles it: a step guarded on this directory's
`.env` installs the dependencies and reloads `ecosystem.config.js`. Pointed at
the file rather than the process name, so it starts the worker on a box that
has never run it.

**On its own box, nothing in this repo reaches it.** There is no `.env` on the
app box to find, so the deploy skips it and says so. That box needs its own
pull and reload:

```bash
cd /opt/october-source && git fetch origin main && git reset --hard origin/main
cd dev/platform/worker && npm install --omit=dev
pm2 reload ecosystem.config.js --update-env
```

Until that runs, a merge updates the source and the worker goes on running the
old code. That is exactly what used to happen on every deploy: a fix to a stage
appeared to ship and had not.

**Composition renders do not run here.** They drain inside the backend process
(`services/compositionRenderRunner.js`). The queue is `FOR UPDATE SKIP LOCKED`
so a drainer on this box could join it without changing anything, but this
worker reaches the platform over the `WORKER_TOKEN` API rather than Postgres,
so it has no way to claim a `composition_renders` row. Until it does, a batch
of thirty encodes shares the app box's CPU with the web app.

## Status / next
- Slice 1 (#641): platform-side data model, project/clip/job queue, upload UI.
- Slice 2 (this): worker API + the worker box + all five stages, brand-kit
  typography, the QA re-edit loop, master upload + download.
- Smarter re-edit loop: the grade stage returns structured feedback
  (`{notes, adjust:{tighten, drop_intro}}`) stored on the project; the next
  roughcut acts on it (cut more dead air / drop a slow open) instead of a blunt
  re-trim. See `stages/{grade,roughcut}.js`.
- Delivery: when a project reaches `done`, the team is emailed (QA score +
  links to the Studio / direct download) — recipients = the client's report
  recipients ∪ `ALERT_EMAIL`. Projects with `output_target='drive'` also upload
  the master to the client's `video_drive_folder` (Google Drive, reusing the
  existing Google connector token + `drive.file` scope) and surface the Drive
  link in the UI + email. Projects with `output_target='social'` publish the
  master to the client's Instagram as a Reel (reusing the social publisher's
  Meta creds; a short-lived signed `/api/video/public/:id/master.mp4` URL lets
  Meta fetch the otherwise-private file). Dropbox delivery is the next slice.
- Retention: a daily sweep (03:15) deletes raw clips + finished masters older
  than `VIDEO_RETENTION_DAYS` (default 7) so large files don't fill the app
  server's disk; a purged master's `output_url` is cleared (the delivered Drive/
  IG link stays). See `services/videoCleanup.js`.
- Later: motion-graphics (Remotion) intro/outro + lower-thirds. (S3-backed
  storage intentionally deferred — local disk + 7-day retention is enough at
  current scale.)
