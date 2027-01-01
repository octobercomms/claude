// In-platform processor for the Swipe file (reel → ideas). The dedicated video
// worker can also drain this queue, but on a single-box install (no worker
// running) the platform processes swipe items itself: yt-dlp pulls the audio,
// OpenAI Whisper transcribes it, then swipeFile.saveTranscript builds the Claude
// idea card + emails it. Lightweight (audio only, one Whisper + one Claude call).
//
// Gated on an OpenAI key (settings store or env) and yt-dlp being installed.
// Claims are atomic (SKIP LOCKED) so the worker and the platform never collide.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const swipeFile = require('./swipeFile');
const { recordApiCost } = require('./costLog');
const { getSetting } = require('../utils/settings');

const YTDLP = process.env.YTDLP_PATH || 'yt-dlp';
const { FFMPEG, ffmpegLocationArgs } = require('./ffmpegBin');
const WHISPER_USD_PER_MIN = 0.006; // OpenAI whisper-1 pricing
let _running = false;

function run(bin, args) {
  return new Promise((resolve, reject) => {
    let p;
    try { p = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (e) { return reject(e); }
    let out = '', err = '';
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { err += d; });
    p.on('error', reject);
    p.on('close', code => code === 0 ? resolve(out) : reject(new Error(`${bin} exited ${code}: ${(err || out).slice(-300)}`)));
  });
}

// Instagram (and some other sites) require a logged-in session to download.
// If the AM has pasted their Instagram session cookie in Settings, write a
// minimal Netscape cookies.txt yt-dlp can use; returns the --cookies args (or []).
function cookieArgs(dir, sessionId) {
  const sid = String(sessionId || '').trim();
  if (!sid) return [];
  const file = path.join(dir, 'cookies.txt');
  // Netscape format: domain  includeSub  path  secure  expiry  name  value
  fs.writeFileSync(file, `# Netscape HTTP Cookie File\n.instagram.com\tTRUE\t/\tTRUE\t2147483647\tsessionid\t${sid}\n`);
  return ['--cookies', file];
}

// Instagram's mobile share sheet hands out short /share/ links, and yt-dlp has
// no extractor for them — its Instagram pattern requires a /p/, /reel/ or /tv/
// segment, so a share link fails before the session cookie is ever consulted.
// Resolving it here also future-proofs the next short form Instagram invents.
//
// Two shapes, and only one of them needs the network:
//   /share/reel/<id>  → rewrite in place
//   /share/<token>    → follow the redirect Instagram serves
const SHARE_TYPED = /^https?:\/\/(?:www\.)?instagram\.com\/share\/(p|tv|reels?)\/([^/?#&]+)/i;
const SHARE_SHORT = /^https?:\/\/(?:www\.)?instagram\.com\/share\/[^/?#&]+/i;
const CANONICAL = /\/(p|tv|reels?)\/[^/?#&]+/i;

async function resolveShareUrl(url, sessionId) {
  const typed = SHARE_TYPED.exec(url || '');
  if (typed) return `https://www.instagram.com/${typed[1].toLowerCase()}/${typed[2]}/`;
  if (!SHARE_SHORT.test(url || '')) return url;

  // redirect:'manual' rather than 'follow' so we stop at the canonical address
  // instead of pulling down a page we never read.
  let current = url;
  for (let hop = 0; hop < 5; hop++) {
    let res;
    try {
      res = await fetch(current, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          // Instagram serves the redirect to something that looks like a phone;
          // a bare fetch gets the login wall instead.
          'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
          ...(sessionId ? { cookie: `sessionid=${String(sessionId).trim()}` } : {}),
        },
      });
    } catch (e) { throw Object.assign(new Error(`share link unresolved: ${e.message}`), { shareLink: true }); }
    const next = res.headers.get('location');
    if (!next) break;
    current = new URL(next, current).toString();
    if (CANONICAL.test(current)) return current.split('?')[0];
  }
  throw Object.assign(new Error('share link unresolved'), { shareLink: true });
}

// Best-effort title + duration (seconds) in one metadata call.
async function fetchMeta(url, extra = []) {
  try {
    const out = await run(YTDLP, [...extra, '--no-playlist', '--skip-download', '--print', '%(duration)s|%(title)s', url]);
    const line = out.split('\n').find(l => l.trim()) || '';
    const sep = line.indexOf('|');
    const durRaw = sep >= 0 ? line.slice(0, sep) : '';
    const title = sep >= 0 ? line.slice(sep + 1).trim().slice(0, 200) : null;
    const duration = Number(durRaw);
    return { title: title || null, duration: Number.isFinite(duration) ? duration : null };
  } catch { return { title: null, duration: null }; }
}

// Download the audio track as mp3. Prefer an audio-only stream (smaller, and
// dodges the "unable to obtain file audio codec" ffprobe error you get when a
// video-only stream is downloaded then asked for audio); fall back to the
// default best stream + extract if that specific postprocessing error hits.
async function downloadAudio(url, cookies, dir) {
  const audioPath = path.join(dir, 'audio.mp3');
  // `-x --audio-format mp3` makes yt-dlp run ffmpeg itself, and it finds one on
  // PATH. Without this it would use the system binary while the rest of the
  // backend uses FFMPEG_PATH — two versions inside one swipe import.
  const common = [...cookies, ...ffmpegLocationArgs(), '-q', '--no-playlist', '--no-warnings', '-o', path.join(dir, 'audio.%(ext)s'), '-x', '--audio-format', 'mp3'];
  try {
    await run(YTDLP, [...common, '-f', 'bestaudio/best', url]);
    if (fs.existsSync(audioPath)) return audioPath;
  } catch (e) {
    // Login / no-video-formats / private → surface as-is (a retry with a
    // different format won't help). Only fall back on the codec/postprocess case.
    if (!/audio codec|ffprobe|postprocess/i.test(e.message)) throw e;
  }
  // Fallback: download the full video, then extract audio with ffmpeg directly.
  // yt-dlp's own audio postprocessor probes the file with ffprobe to detect the
  // codec and errors ("unable to obtain file audio codec") on some IG reels;
  // a direct ffmpeg extract is far more tolerant.
  await run(YTDLP, [...cookies, '-q', '--no-playlist', '--no-warnings', '-f', 'best', '-o', path.join(dir, 'video.%(ext)s'), url]);
  const vid = fs.readdirSync(dir).find(f => f.startsWith('video.'));
  if (!vid) throw new Error('Could not download the video file.');
  // -vn drops video; mono 16 kHz mp3 is plenty for speech and keeps the file small.
  // If ffmpeg fails here it's almost always because the reel has no audio stream
  // (silent, or music added in-app that IG strips) — flag that so the caller can
  // fall back to the caption instead.
  try {
    await run(FFMPEG, ['-y', '-i', path.join(dir, vid), '-vn', '-ac', '1', '-ar', '16000', '-f', 'mp3', audioPath]);
  } catch (e) {
    const err = new Error('This video has no audio track.'); err.audioLess = true; throw err;
  }
  if (!fs.existsSync(audioPath) || fs.statSync(audioPath).size < 1024) {
    const err = new Error('This video has no audio track.'); err.audioLess = true; throw err;
  }
  return audioPath;
}

// Turn raw yt-dlp / pipeline noise into a short, actionable message for the AM.
function friendlyError(raw) {
  const m = String(raw || '').toLowerCase();
  if (/no video formats|no video could be found|there is no video|not a video/.test(m))
    return 'This looks like a photo post — there’s no video to transcribe. Paste a Reel or video URL instead.';
  if (/login required|logged.?in|--cookies|cookies-to-yt-dlp|rate.?limit|requested content is not available|main webpage is locked|empty media response/.test(m))
    return 'Instagram needs a logged-in session to fetch this one. Add or refresh your Instagram session cookie in Settings → AI, then hit Retry. (Public YouTube/TikTok links don’t need it.)';
  if (/does not contain any stream|no audio|ffmpeg exited/.test(m))
    return 'This reel has no audio (it’s silent, or the sound was added in-app), so there’s nothing to transcribe.';
  if (/audio codec|ffprobe|postprocessing/.test(m))
    return 'Couldn’t pull the audio from this video — it may have no sound or use an unusual format. Try Retry; if it keeps failing, the reel is likely audio-less.';
  if (/private|age.?restricted|sign in to confirm/.test(m))
    return 'This post is private or age-restricted, so it can’t be downloaded.';
  if (/share link unresolved/.test(m))
    return 'Instagram’s share link couldn’t be opened. Open the reel in Instagram and copy the address from the browser (it looks like instagram.com/reel/…), then save that instead.';
  if (/no speech/.test(m)) return String(raw);   // already clear
  return 'Couldn’t process this video. ' + String(raw || '').replace(/\s+/g, ' ').slice(0, 160);
}

// Photo / carousel posts have no audio. Best-effort: pull the caption so the
// post can still become an idea card. Returns '' if none is available.
async function fetchCaption(url, cookies = []) {
  try {
    // --ignore-no-formats-error lets extraction finish (and print the caption)
    // even when there's no downloadable video — the case for photo/silent posts.
    const out = await run(YTDLP, [...cookies, '--no-playlist', '--skip-download', '--ignore-no-formats-error', '--print', '%(description)s', url]);
    const cap = String(out || '').trim();
    return cap === 'NA' ? '' : cap;
  } catch { return ''; }
}

async function transcribe(audioPath, apiKey) {
  const buf = fs.readFileSync(audioPath);
  const form = new FormData();
  form.append('file', new Blob([buf]), 'audio.mp3');
  form.append('model', process.env.WHISPER_MODEL || 'whisper-1');
  form.append('response_format', 'json');
  const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  });
  if (!res.ok) throw new Error(`Whisper ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  return (data.text || '').trim();
}

async function processOne(item, apiKey) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `swipe-${item.id}-`));
  let cookies = [], title = null, url = item.url;
  try {
    const sid = (await getSetting('IG_SESSIONID')) || process.env.IG_SESSIONID;
    cookies = cookieArgs(dir, sid);
    url = await resolveShareUrl(item.url, sid);
    const meta = await fetchMeta(url, cookies);
    title = meta.title;
    const audioPath = await downloadAudio(url, cookies, dir);
    if (!fs.existsSync(audioPath)) throw new Error('Could not fetch this video (private, age-gated, or login required).');
    const transcript = await transcribe(audioPath, apiKey);
    if (!transcript) throw new Error('No speech could be transcribed from this video.');
    if (meta.duration) {
      recordApiCost({ provider: 'openai', feature: 'swipe_transcription', costUsd: (meta.duration / 60) * WHISPER_USD_PER_MIN, clientId: item.client_id || null, meta: { model: 'whisper-1', duration_s: Math.round(meta.duration) } });
    }
    await swipeFile.saveTranscript(item.id, { transcript, title });
    console.log(`[swipe] ✓ item ${item.id} transcribed (${transcript.length} chars)`);
  } catch (err) {
    // Posts with no usable video/audio — photo/carousel posts, or silent reels —
    // fall back to the post's caption so they still become an idea card.
    const noMedia = err.audioLess || /no video formats|there is no video|not a video|no video could be found/i.test(err.message);
    if (noMedia) {
      try {
        const caption = await fetchCaption(url, cookies);
        if (caption && caption.replace(/\s+/g, ' ').trim().length >= 20) {
          await swipeFile.saveTranscript(item.id, { transcript: caption, title, source: 'caption' });
          console.log(`[swipe] ✓ item ${item.id} idea card from caption (${caption.length} chars)`);
          return;
        }
      } catch (e2) { console.error(`[swipe] caption fallback failed for ${item.id}: ${e2.message}`); }
    }
    console.error(`[swipe] ✗ item ${item.id}: ${err.message}`);
    const friendly = err.audioLess
      ? 'This reel has no audio (it’s silent, or the sound was added in-app), so there’s nothing to transcribe — and no caption was available to use instead.'
      : friendlyError(err.message);
    await swipeFile.failItem(item.id, friendly).catch(() => {});
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// Drain the queued swipe items. Safe to call concurrently — a re-entrant call
// returns immediately, and claims are atomic across the worker too.
async function processQueue() {
  if (_running) return;
  const apiKey = (await getSetting('OPENAI_API_KEY')) || process.env.OPENAI_API_KEY;
  if (!apiKey) return; // no key → leave items queued; the AM sees "Queued" until one is set
  _running = true;
  try {
    for (let i = 0; i < 20; i++) { // cap per drain so we don't loop forever
      const item = await swipeFile.claimNext('platform-inline');
      if (!item) break;
      await processOne(item, apiKey);
    }
  } catch (e) {
    console.error('[swipe] queue error:', e.message);
  } finally {
    _running = false;
  }
}

// Fire-and-forget kick (used right after an item is created, for responsiveness).
function kick() { processQueue().catch(() => {}); }

module.exports = { processQueue, kick, resolveShareUrl };
