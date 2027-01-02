const express = require('express');
const pool = require('../db');
const assets = require('../services/assets');
const captions = require('../services/captions');
const socialCaptionRender = require('../services/socialCaptionRender');
const { authenticate } = require('../middleware/auth');
const {
  loadVisibleClientIds, requireClientAccess, assertClientAccess,
} = require('../middleware/clientAccess');
const social = require('../services/social');
const replicate = require('../connectors/replicate');
const ideogram = require('../connectors/ideogram');
const adobe = require('../connectors/adobe');
const arcads = require('../connectors/arcads');
const elevenlabs = require('../connectors/elevenlabs');
const crypto = require('crypto');
const meta = require('../connectors/meta');
const productionBrief = require('../services/productionBrief');
const remotionRender = require('../services/remotionRender');

function signBriefToken(postId, expiresAtSec) {
  const sig = crypto.createHmac('sha256', process.env.JWT_SECRET).update(`${postId}.${expiresAtSec}`).digest('hex');
  return `${expiresAtSec}.${sig}`;
}
function verifyBriefToken(postId, token) {
  if (!token || typeof token !== 'string') return false;
  const [expStr, sig] = token.split('.');
  if (!expStr || !sig) return false;
  const exp = parseInt(expStr, 10);
  if (!exp || exp < Math.floor(Date.now() / 1000)) return false;
  const expected = crypto.createHmac('sha256', process.env.JWT_SECRET).update(`${postId}.${exp}`).digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(sig, 'hex'));
  } catch { return false; }
}
const users = require('../services/users');

const router = express.Router();

/**
 * Save a produced asset against its post AND into the client's library.
 *
 * One helper rather than four call sites, because the library is only worth
 * having if everything lands in it: before this, Shared's production wrote to
 * social_post_media alone, which carries no client_id, so a reel made here was
 * reachable only by opening the post that made it. Nothing else in Corbel could
 * offer it.
 *
 * The post row stays the record of the production run. The library row is the
 * index, and it never fails the request: see services/assets.js.
 */
async function savePostMedia(post, { kind, provider, url, duration_sec: durationSec, metadata = {} }) {
  const { rows } = await pool.query(
    `INSERT INTO social_post_media (post_id, kind, provider, url, duration_sec, metadata)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [post.id, kind, provider, url, durationSec ?? null, JSON.stringify(metadata)],
  );
  const media = rows[0];
  await assets.record({
    client_id: post.client_id,
    // 'motion' and 'video' are both video once they are files on disk; the
    // distinction belongs to the pipeline that made them, not to a library
    // someone is browsing.
    kind: kind === 'audio' ? 'audio' : 'video',
    source: 'social_media', source_id: media.id,
    title: metadata.on_screen_text || metadata.script?.slice(0, 80)
      || `${kind === 'audio' ? 'Voiceover' : 'Video'} for a social post`,
    url, duration_s: durationSec ?? null,
    metadata: { ...metadata, provider, post_id: post.id, media_kind: kind },
  });
  return media;
}



// Public, signed media proxy for the social autopilot. Meta's publish
// endpoints (image_url / video_url) need a URL they can fetch from the
// open web, but Drive files aren't public. This route streams the file
// from Drive after verifying an HMAC signature scoped to (planId, fileId,
// expiry). Lives above the auth middleware so Meta can hit it without a
// Bearer token.
router.get('/media-proxy/:planId/:fileId', async (req, res) => {
  const socialPublisher = require('../services/socialPublisher');
  try {
    const { planId, fileId } = req.params;
    const { exp, sig } = req.query;
    if (!socialPublisher.verifyMediaToken(planId, fileId, exp, sig)) {
      return res.status(403).send('Invalid or expired media token');
    }
    const { rows } = await pool.query(
      `SELECT client_id, drive_folder_url FROM social_post_plans WHERE id = $1`,
      [planId]
    );
    if (!rows.length) return res.status(404).send('Plan not found');
    if (!rows[0].drive_folder_url) return res.status(404).send('Plan has no Drive folder');

    // Defence in depth: the HMAC already binds planId + fileId, but if
    // JWT_SECRET ever leaks an attacker could mint tokens for ANY Drive
    // file the connected Google account can see — across every client.
    // List the plan's folder and confirm fileId is actually in it,
    // limiting the blast radius of a leaked secret to whatever's
    // currently in this one folder.
    const socialDrive = require('../services/socialDrive');
    const files = await socialDrive.listFolder(rows[0].client_id, rows[0].drive_folder_url);
    if (!files.some(f => f.id === fileId)) {
      return res.status(404).send('File is not in this plan\'s Drive folder');
    }

    const upstream = await socialDrive.downloadFile(rows[0].client_id, fileId);
    if (upstream.headers['content-type']) res.setHeader('Content-Type', upstream.headers['content-type']);
    if (upstream.headers['content-length']) res.setHeader('Content-Length', upstream.headers['content-length']);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    upstream.data.pipe(res);
  } catch (err) {
    console.error('[social media-proxy] failed:', err.message);
    res.status(500).send('Media proxy error');
  }
});

// Public-style printable brief — accepts a short-lived signed token via
// query string so window.open works from the AM's browser. Lives above
// router.use(authenticate) so the route handler runs without a Bearer
// header.
router.get('/brief/:id.html', async (req, res) => {
  try {
    if (!verifyBriefToken(req.params.id, req.query.token)) {
      return res.status(403).send('Invalid or expired token');
    }
    const { rows } = await pool.query(
      `SELECT p.*, c.name AS client_name FROM social_posts p JOIN clients c ON c.id = p.client_id WHERE p.id = $1`,
      [req.params.id]
    );
    if (!rows.length) return res.status(404).send('Post not found');
    const html = productionBrief.buildBriefHtml(rows[0], { name: rows[0].client_name });
    res.type('html').send(html);
  } catch (err) { res.status(500).send(err.message); }
});

// Public tracked-link redirect for DM links — recipients click these from
// their Instagram inbox, so it must run above authenticate (no Bearer header).
// The code is an unguessable short id; resolve() counts the click and 302s.
router.get('/r/:code', async (req, res) => {
  try {
    const dest = await require('../services/dmLinks').resolve(req.params.code);
    if (!dest) return res.status(404).send('Link not found');
    res.redirect(302, dest);
  } catch (err) { res.status(500).send('Error'); }
});

router.use(authenticate);
router.use(loadVisibleClientIds);
router.use(requireClientAccess({ paramNames: ['clientId'] }));

// Per-post and per-batch UUIDs resolve to a client; reuse the pattern
// from outreach.js so a viewer can't reach into another tenant's batch.
router.param('id', async (req, res, next, id) => {
  try {
    const path = req.path;
    let q;
    if (path.startsWith('/batches/')) q = 'SELECT client_id FROM social_batches WHERE id = $1';
    else if (path.startsWith('/posts/')) q = 'SELECT client_id FROM social_posts WHERE id = $1';
    if (q) {
      const { rows } = await pool.query(q, [id]);
      if (rows.length && !users.canAccessClient(req.visibleClientIds, rows[0].client_id)) {
        return res.status(403).json({ error: 'Not authorised for this client' });
      }
    }
    next();
  } catch (err) {
    next(err);
  }
});

// ─── BATCHES + POSTS ──────────────────────────────────────────────────────

// Download a batch to post by hand: one zip holding posts.csv and every
// piece of media, named so a row in the sheet and a file on disk match
// without opening either.
//
// "Do we just remove all of that, and allow me to download the assets and
// schedule? like we did for Paid?" This is the download half, built first
// because it takes nothing away.
//
// `posts` is an optional comma-separated list of post ids. The review step
// lets the account lead untick posts, and exporting all nine when they ticked
// four would ignore the one decision made on that screen. The ids are
// filtered against this batch rather than trusted, so a id from somebody
// else's batch selects nothing instead of reading across clients.
//
// The counts go in headers as well as the zip, so the page can say what came
// back without unzipping and a short download is visible immediately.
router.get('/clients/:clientId/batches/:id/export', async (req, res) => {
  try {
    const socialExport = require('../services/socialExport');
    const loaded = await socialExport.loadBatch(req.params.id);
    if (!loaded || loaded.batch.client_id !== req.params.clientId) {
      return res.status(404).json({ error: 'Batch not found for this client.' });
    }
    let only = null;
    if (req.query.posts) {
      const asked = new Set(String(req.query.posts).split(',').map(x => x.trim()).filter(Boolean));
      only = new Set(loaded.posts.filter(p => asked.has(p.id)).map(p => p.id));
      if (!only.size) return res.status(400).json({ error: 'None of those posts are in this batch.' });
    }
    const out = await socialExport.exportBatch(req.params.id, { only });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`);
    res.setHeader('X-Export-Posts', String(out.counts.posts));
    res.setHeader('X-Export-Assets', String(out.counts.assets));
    res.setHeader('X-Export-Missing', String(out.counts.missing));
    res.setHeader('Access-Control-Expose-Headers', 'X-Export-Posts, X-Export-Assets, X-Export-Missing');
    res.send(out.buffer);
  } catch (err) {
    console.error('[social-export] failed:', err);
    res.status(500).json({ error: err.message });
  }
});

router.get('/clients/:clientId/batches', async (req, res) => {
  try {
    // brief = '__autopilot__' hides the sentinel batch that hosts
    // autopilot-published posts — it isn't a brainstorm batch and would
    // confuse the history view.
    const { rows } = await pool.query(
      `SELECT b.*,
              (SELECT COUNT(*)::int FROM social_posts p WHERE p.batch_id = b.id) AS post_count
       FROM social_batches b
       WHERE b.client_id = $1 AND (b.brief IS NULL OR b.brief <> '__autopilot__')
       ORDER BY b.created_at DESC LIMIT 50`,
      [req.params.clientId]
    );
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/clients/:clientId/posts', async (req, res) => {
  try {
    const { batch_id } = req.query;
    const params = [req.params.clientId];
    let where = 'client_id = $1';
    if (batch_id) { params.push(batch_id); where += ` AND batch_id = $${params.length}`; }
    const { rows } = await pool.query(
      `SELECT * FROM social_posts WHERE ${where} ORDER BY position ASC, created_at ASC`,
      params
    );
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ─── PRODUCTION BOARD ─────────────────────────────────────────────────────
// The "factory floor": every production item for the client, merged newest
// first — HeyGen avatar reels (with live queued/rendering status), rendered
// post media (video / voiceover / motion) and generated post images — so the
// AM can watch the whole line and pick up where they left off, whatever the
// media type.
router.get('/clients/:clientId/production', async (req, res) => {
  const cid = req.params.clientId;
  try {
    const [reels, media, images] = await Promise.all([
      pool.query(
        `SELECT id, title, script, status, video_url, error, created_at, updated_at
           FROM heygen_reels WHERE client_id = $1 ORDER BY created_at DESC LIMIT 100`, [cid]),
      pool.query(
        `SELECT m.id, m.post_id, m.kind, m.provider, m.url, m.created_at, p.hook, p.platform
           FROM social_post_media m JOIN social_posts p ON p.id = m.post_id
          WHERE p.client_id = $1 ORDER BY m.created_at DESC LIMIT 100`, [cid]),
      pool.query(
        `SELECT id, hook, platform, image_urls, created_at
           FROM social_posts
          WHERE client_id = $1 AND array_length(image_urls, 1) > 0
          ORDER BY created_at DESC LIMIT 100`, [cid]),
    ]);

    const snippet = (s, n = 80) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
    const reelStatus = s => ({ queued: 'queued', processing: 'processing', completed: 'ready', failed: 'failed' }[s] || 'ready');
    const items = [];
    for (const r of reels.rows) items.push({
      key: `reel-${r.id}`, kind: 'reel', label: 'Avatar reel',
      title: r.title || snippet(r.script) || 'Avatar reel', status: reelStatus(r.status),
      url: r.video_url || null, thumb: null, error: r.error || null,
      post_id: null, platform: null, ts: r.updated_at || r.created_at,
    });
    for (const m of media.rows) items.push({
      key: `media-${m.id}`, kind: m.kind || 'video',
      label: m.kind === 'audio' ? 'Voiceover' : m.kind === 'motion' ? 'Motion' : 'Video',
      title: snippet(m.hook) || '(post)', status: 'ready',
      url: m.url || null, thumb: null, error: null,
      post_id: m.post_id, platform: m.platform, provider: m.provider, ts: m.created_at,
    });
    for (const p of images.rows) items.push({
      key: `img-${p.id}`, kind: 'image', label: 'Image',
      title: snippet(p.hook) || '(post)', status: 'ready',
      url: (p.image_urls && p.image_urls[0]) || null, thumb: (p.image_urls && p.image_urls[0]) || null,
      error: null, post_id: p.id, platform: p.platform, ts: p.created_at,
    });
    items.sort((a, b) => new Date(b.ts) - new Date(a.ts));
    const producing = items.filter(i => i.status === 'queued' || i.status === 'processing').length;
    res.json({ items: items.slice(0, 80), producing });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/clients/:clientId/generate', async (req, res) => {
  const { brief, platforms, count, length } = req.body || {};
  try {
    const result = await social.generateBatch({ clientId: req.params.clientId, brief, platforms, count, length });
    res.status(201).json(result);
  } catch (err) {
    console.error('[social] generate failed:', err);
    res.status(502).json({ error: err.message });
  }
});

router.put('/posts/:id', async (req, res) => {
  const { hook, caption, hashtags, visual_concept, storyboard, status, notes,
    show_to_client } = req.body || {};
  try {
    const { rows } = await pool.query(
      `UPDATE social_posts SET
        hook = COALESCE($1, hook),
        caption = COALESCE($2, caption),
        hashtags = COALESCE($3, hashtags),
        visual_concept = COALESCE($4, visual_concept),
        storyboard = COALESCE($5::jsonb, storyboard),
        status = COALESCE($6, status),
        notes = COALESCE($7, notes),
        show_to_client = COALESCE($8, show_to_client)
       WHERE id = $9 RETURNING *`,
      [
        hook ?? null, caption ?? null,
        hashtags === undefined ? null : hashtags,
        visual_concept ?? null,
        storyboard === undefined ? null : JSON.stringify(storyboard),
        status ?? null,
        notes ?? null,
        // Only a real boolean sets it: `false` must reach the column, and
        // `?? null` would turn it into "leave alone" via COALESCE.
        typeof show_to_client === 'boolean' ? show_to_client : null,
        req.params.id,
      ]
    );
    if (!rows.length) return res.status(404).json({ error: 'Post not found' });
    res.json(rows[0]);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.delete('/posts/:id', async (req, res) => {
  try {
    await pool.query('DELETE FROM social_posts WHERE id = $1', [req.params.id]);
    res.status(204).end();
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.delete('/batches/:id', async (req, res) => {
  try {
    await pool.query('DELETE FROM social_batches WHERE id = $1', [req.params.id]);
    res.status(204).end();
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ─── IMAGE GENERATION ─────────────────────────────────────────────────────

router.post('/posts/:id/image', async (req, res) => {
  const { provider = 'replicate', style_brief, aspect_ratio, seed, reference_image } = req.body || {};
  try {
    const { rows } = await pool.query('SELECT * FROM social_posts WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Post not found' });
    const post = rows[0];

    // Compose the image prompt from the post's visual concept + the AM's
    // optional style brief (e.g. "Josef Müller-Brockmann style"). The
    // visual concept already came out of Claude as a one-paragraph
    // direction so we can hand it to Flux / Ideogram directly.
    const prompt = [
      post.visual_concept || `${post.kind} for ${post.platform}: ${post.hook || post.caption?.slice(0, 80) || ''}`,
      style_brief ? `Style: ${style_brief}` : '',
    ].filter(Boolean).join('\n');

    let result;
    if (provider === 'ideogram') {
      result = await ideogram.generate({ prompt, aspect_ratio: aspect_ratio || '1:1', seed });
    } else if (provider === 'adobe') {
      result = await adobe.generate({ prompt, aspect_ratio: aspect_ratio || '1:1', seed, reference_image });
    } else {
      result = await replicate.generate({ prompt, aspect_ratio: aspect_ratio || '1:1', seed, reference_image });
    }
    // Append the new URL to the post's image_urls array.
    const { rows: updated } = await pool.query(
      `UPDATE social_posts SET image_urls = array_append(image_urls, $1) WHERE id = $2 RETURNING *`,
      [result.url, req.params.id]
    );
    res.status(201).json({ post: updated[0], image: result, prompt });
  } catch (err) {
    console.error('[social] image generate failed:', err);
    res.status(502).json({ error: err.message });
  }
});

// ─── VIDEO + AUDIO ────────────────────────────────────────────────────────
//
// Per-post UGC video via Arcads. The script defaults to the storyboard's
// voiceover lines concatenated; the AM can override. Long-running — we
// keep the request open and let the page show a spinner.
router.post('/posts/:id/video', async (req, res) => {
  const { script, actor_id, aspect_ratio } = req.body || {};
  try {
    const { rows } = await pool.query('SELECT * FROM social_posts WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Post not found' });
    const post = rows[0];
    const finalScript = script || defaultScriptFromStoryboard(post) || post.caption;
    if (!finalScript) return res.status(400).json({ error: 'No script — either pass one or fill out the storyboard.' });

    const result = await arcads.generateVideo({
      script: finalScript, actor_id,
      aspect_ratio: aspect_ratio || (post.kind === 'reel' || post.kind === 'story' ? '9:16' : '1:1'),
    });
    const media = await savePostMedia(post, {
      kind: 'video', provider: 'arcads', url: result.url, duration_sec: result.duration_sec,
      metadata: { actor_id: result.actor_id, job_id: result.job_id, script: finalScript },
    });
    res.status(201).json({ media });
  } catch (err) {
    console.error('[social] arcads video failed:', err.message);
    res.status(502).json({ error: err.message });
  }
});

/**
 * Caption a video for this post, with the caption library.
 *
 * The source is anything already in the client's asset library, or a piece of
 * media already attached to this post. Which means a reel made by any tool in
 * Produce can be captioned here, in the client's own typeface and accent,
 * without leaving the pipeline the post lives in.
 *
 * The transcription comes back with the response. A second template over the
 * same video should not pay Whisper again, so the screen hands the words
 * straight back on the next call.
 */
router.post('/posts/:id/caption-render', async (req, res) => {
  const { asset_id: assetId, media_id: mediaId, template_id: templateId,
    format_id: formatId = 'vertical', words, apply_kit: applyKit = true } = req.body || {};
  try {
    const { rows } = await pool.query('SELECT * FROM social_posts WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Post not found' });
    const post = rows[0];
    assertClientAccess(req, post.client_id);
    if (!templateId) return res.status(400).json({ error: 'Pick a caption template.' });

    // Resolve the source, and refuse one belonging to another client rather
    // than rendering it: an asset id is guessable and a post is not a reason
    // to reach into a different account's library.
    let source = null;
    if (assetId) {
      const a = await assets.get(assetId);
      if (!a) return res.status(404).json({ error: 'No such asset' });
      if (a.client_id !== post.client_id) {
        return res.status(403).json({ error: 'That asset belongs to a different client.' });
      }
      if (a.kind !== 'video') return res.status(400).json({ error: 'That asset is not a video.' });
      source = a;
    } else if (mediaId) {
      const { rows: m } = await pool.query(
        'SELECT * FROM social_post_media WHERE id = $1 AND post_id = $2', [mediaId, post.id]);
      if (!m.length) return res.status(404).json({ error: 'No such media on this post' });
      source = m[0];
    } else {
      return res.status(400).json({ error: 'Pass an asset_id or a media_id to caption.' });
    }

    const out = await socialCaptionRender.captionForPost({
      post, source, templateId, formatId, words: words || null,
      applyKit: applyKit !== false, createdBy: req.user?.id || null,
    });
    res.status(201).json({ media: out.media, words: out.words });
  } catch (err) {
    console.error('[social] caption render failed:', err.message);
    res.status(err.status || 502).json({ error: err.message });
  }
});

// The templates and this client's kit, so the picker needs no second origin.
router.get('/posts/:id/caption-options', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT client_id FROM social_posts WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Post not found' });
    assertClientAccess(req, rows[0].client_id);
    res.json({
      templates: captions.templates(),
      formats: captions.formats(),
      kit: await socialCaptionRender.kitFor(rows[0].client_id),
    });
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

// Per-post voiceover via ElevenLabs. Same defaulting logic as video.
router.post('/posts/:id/voiceover', async (req, res) => {
  const { script, voice_id } = req.body || {};
  try {
    const { rows } = await pool.query('SELECT * FROM social_posts WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Post not found' });
    const post = rows[0];
    const finalScript = script || defaultScriptFromStoryboard(post) || post.caption;
    if (!finalScript) return res.status(400).json({ error: 'No script — either pass one or fill out the storyboard.' });

    const result = await elevenlabs.generateVoiceover({ text: finalScript, voice_id, client_id: post.client_id });
    const media = await savePostMedia(post, {
      kind: 'audio', provider: 'elevenlabs', url: result.url, duration_sec: result.duration_sec,
      metadata: { voice_id: result.voice_id, script: finalScript },
    });
    res.status(201).json({ media });
  } catch (err) {
    console.error('[social] elevenlabs voiceover failed:', err.message);
    res.status(502).json({ error: err.message });
  }
});

// Return all media (video + audio) for a post — used by the card to render
// the players inline.
router.get('/posts/:id/media', async (req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT * FROM social_post_media WHERE post_id = $1 ORDER BY created_at ASC',
      [req.params.id]
    );
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.delete('/media/:id', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT m.*, p.client_id FROM social_post_media m
       JOIN social_posts p ON p.id = m.post_id WHERE m.id = $1`,
      [req.params.id]
    );
    if (!rows.length) return res.status(204).end();
    if (!users.canAccessClient(req.visibleClientIds, rows[0].client_id)) {
      return res.status(403).json({ error: 'Not authorised' });
    }
    await pool.query('DELETE FROM social_post_media WHERE id = $1', [req.params.id]);
    res.status(204).end();
  } catch (err) { res.status(500).json({ error: err.message }); }
});

function defaultScriptFromStoryboard(post) {
  const frames = post.storyboard || [];
  return frames.map(f => f.voiceover).filter(Boolean).join(' ');
}

// ─── PRODUCTION BRIEF ─────────────────────────────────────────────────────
// Per-post shot list for filming, following October's Video Style System.
// Two formats from the same source: markdown for the API + HTML for a
// printable page the AM opens in a new tab.
router.get('/posts/:id/brief', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM social_posts WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Post not found' });
    res.json({ markdown: productionBrief.buildBriefMarkdown(rows[0]) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ─── REMOTION RENDER (A / C / G) ──────────────────────────────────────────
// Walks the storyboard, picks every frame tagged A, C or G, renders each
// via Remotion using the client's brand colour. Result lands as
// social_post_media rows with kind='motion' + provider='remotion' so the
// card shows the MP4s inline alongside any UGC video or voiceover.
router.post('/posts/:id/render-templates', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM social_posts WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Post not found' });
    const post = rows[0];

    const targets = (post.storyboard || []).filter(f => ['A', 'C', 'G'].includes(f.style));
    if (!targets.length) return res.status(400).json({ error: 'No A/C/G frames in this post — only reels with the Video Style System grammar can auto-render.' });

    const { rows: brandAssets } = await pool.query(
      'SELECT id, kind, metadata FROM brand_assets WHERE client_id = $1',
      [post.client_id]
    );

    const rendered = [];
    for (const frame of targets) {
      try {
        const result = await remotionRender.renderFrameForPost(post, frame, brandAssets);
        rendered.push(await savePostMedia(post, {
          kind: 'motion', provider: 'remotion', url: result.url, duration_sec: result.duration_sec,
          metadata: { style: frame.style, frame: frame.frame, on_screen_text: frame.on_screen_text },
        }));
      } catch (err) {
        console.error(`[remotion] frame ${frame.frame} (${frame.style}) failed:`, err.message);
        rendered.push({ style: frame.style, frame: frame.frame, error: err.message });
      }
    }
    res.status(201).json({ rendered });
  } catch (err) {
    console.error('[remotion] render-templates failed:', err);
    res.status(502).json({ error: err.message });
  }
});

// Stitch the whole storyboard (all A/C/G frames) into ONE vertical reel via the
// StoryboardReel Series composition. Lands as a single social_post_media row
// (kind='motion', provider='remotion', metadata.stitched=true) so the card
// shows one downloadable MP4 instead of a pile of clips.
router.post('/posts/:id/stitch-reel', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM social_posts WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Post not found' });
    const post = rows[0];

    const frames = (post.storyboard || []).filter(f => ['A', 'C', 'G'].includes(f.style));
    if (!frames.length) return res.status(400).json({ error: 'No A/C/G frames in this post — only reels with the Video Style System grammar can be stitched.' });

    const { rows: brandAssets } = await pool.query(
      'SELECT id, kind, metadata FROM brand_assets WHERE client_id = $1',
      [post.client_id]
    );

    const result = await remotionRender.renderStoryboardReel(post, brandAssets);
    const media = await savePostMedia(post, {
      kind: 'motion', provider: 'remotion', url: result.url, duration_sec: result.duration_sec,
      metadata: { stitched: true, frames: frames.length },
    });
    res.status(201).json({ media });
  } catch (err) {
    console.error('[remotion] stitch-reel failed:', err);
    res.status(502).json({ error: err.message });
  }
});

router.get('/posts/:id/brief-url', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT id FROM social_posts WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Post not found' });
    const expiresAt = Math.floor(Date.now() / 1000) + 300;     // 5 minutes
    const token = signBriefToken(req.params.id, expiresAt);
    res.json({ url: `/api/social/brief/${req.params.id}.html?token=${encodeURIComponent(token)}`, expires_at: expiresAt });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ─── PUBLISH + PERFORMANCE LOOP ───────────────────────────────────────────
//
// Mark a draft post as published. The AM pastes the live Instagram /
// TikTok / LinkedIn URL; we parse the platform-side id and fetch a
// first engagement snapshot so the loop kicks in immediately.
router.post('/posts/:id/publish', async (req, res) => {
  const { published_url } = req.body || {};
  if (!published_url) return res.status(400).json({ error: 'published_url required' });
  try {
    const parsed = meta.parseSocialUrl(published_url);
    if (!parsed) return res.status(400).json({ error: 'Could not recognise that URL. Supported: Instagram, TikTok, LinkedIn.' });
    const { rows: existing } = await pool.query('SELECT * FROM social_posts WHERE id = $1', [req.params.id]);
    if (!existing.length) return res.status(404).json({ error: 'Post not found' });

    const { rows } = await pool.query(
      `UPDATE social_posts SET
         status = 'published',
         published_url = $1,
         external_id = $2,
         external_platform = $3,
         published_at = COALESCE(published_at, NOW())
       WHERE id = $4 RETURNING *`,
      [published_url, parsed.external_id, parsed.platform, req.params.id]
    );
    const post = rows[0];

    // Best-effort first snapshot — never block the response on it.
    let firstSnapshot = null;
    try {
      const result = await social.refreshEngagement(post);
      firstSnapshot = result;
    } catch (err) {
      firstSnapshot = { skipped: true, reason: err.message };
    }
    res.json({ post, parsed, snapshot: firstSnapshot });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Pull a fresh engagement snapshot for a single post on demand.
router.post('/posts/:id/refresh-insights', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM social_posts WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Post not found' });
    const result = await social.refreshEngagement(rows[0]);
    if (result.skipped) return res.status(400).json({ error: result.reason });
    res.json(result);
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

// Latest engagement snapshot per published post for a client. Used by the
// Winners panel + by the post cards to render their numbers.
router.get('/clients/:clientId/engagement', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT DISTINCT ON (e.post_id)
         e.post_id, e.fetched_at, e.impressions, e.reach, e.views,
         e.likes, e.comments, e.shares, e.saves, e.watch_time_sec
       FROM social_post_engagement e
       JOIN social_posts p ON p.id = e.post_id
       WHERE p.client_id = $1
       ORDER BY e.post_id, e.fetched_at DESC`,
      [req.params.clientId]
    );
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/clients/:clientId/winners', async (req, res) => {
  try {
    const days = Math.min(parseInt(req.query.days) || 90, 365);
    const limit = Math.min(parseInt(req.query.limit) || 10, 50);
    const winners = await social.getRecentWinners(req.params.clientId, { days, limit });
    res.json(winners);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// AI Social Audit — Claude reads this account's own published performance
// (content mix, timing, what's working, competitor read) and returns a
// structured audit with recommendations. See services/socialAudit.js.
const socialAudit = require('../services/socialAudit');
router.get('/clients/:clientId/audit', async (req, res) => {
  try { res.json({ audit: await socialAudit.latestAudit(req.params.clientId) }); }
  catch (err) { res.status(500).json({ error: err.message }); }
});
router.post('/clients/:clientId/audit/run', async (req, res) => {
  try { res.status(201).json({ audit: await socialAudit.runAudit(req.params.clientId) }); }
  catch (err) { res.status(err.status || 502).json({ error: err.message }); }
});

// Instagram DM autoresponder — phase 1. Per-client bot persona + Claude-drafted
// reply templates + a live "draft a reply" tester. See services/dmBot.js.
const dmBot = require('../services/dmBot');
router.get('/clients/:clientId/dm-bot/persona', async (req, res) => {
  try { res.json(await dmBot.getPersona(req.params.clientId)); }
  catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});
router.put('/clients/:clientId/dm-bot/persona', async (req, res) => {
  try { res.json(await dmBot.savePersona(req.params.clientId, req.body?.persona || {})); }
  catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});
router.get('/clients/:clientId/dm-bot/templates', async (req, res) => {
  try { res.json({ templates: await dmBot.listTemplates(req.params.clientId) }); }
  catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});
router.post('/clients/:clientId/dm-bot/templates/generate', async (req, res) => {
  try { res.status(201).json({ templates: await dmBot.generateTemplates(req.params.clientId, req.body || {}) }); }
  catch (err) { res.status(err.status || 502).json({ error: err.message }); }
});
router.delete('/clients/:clientId/dm-bot/templates/:id', async (req, res) => {
  try { await dmBot.deleteTemplate(req.params.clientId, req.params.id); res.status(204).end(); }
  catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});
router.post('/clients/:clientId/dm-bot/draft', async (req, res) => {
  try { res.json(await dmBot.draftReply(req.params.clientId, req.body?.incoming)); }
  catch (err) { res.status(err.status || 502).json({ error: err.message }); }
});

// Tracked links — the bot auto-shortens URLs it sends, and the AM can pre-make
// one to paste into a template. Click totals come back with each link.
const dmLinks = require('../services/dmLinks');
router.get('/clients/:clientId/dm-bot/links', async (req, res) => {
  try { res.json({ links: await dmLinks.list(req.params.clientId) }); }
  catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});
router.post('/clients/:clientId/dm-bot/links', async (req, res) => {
  try { res.status(201).json({ link: await dmLinks.shorten(req.params.clientId, req.body?.destination, req.body?.label || null) }); }
  catch (err) { res.status(err.status || 400).json({ error: err.message }); }
});
router.delete('/clients/:clientId/dm-bot/links/:id', async (req, res) => {
  try { await dmLinks.remove(req.params.clientId, req.params.id); res.status(204).end(); }
  catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

// DM bot — phase 2 live config (Meta auto-send) + the activity log.
const metaMessaging = require('../services/metaMessaging');
router.get('/clients/:clientId/dm-bot/live', async (req, res) => {
  try {
    const [config, events] = await Promise.all([
      metaMessaging.getLiveConfig(req.params.clientId),
      metaMessaging.listEvents(req.params.clientId, 50),
    ]);
    res.json({ config, events, webhook_path: '/api/social/dm-webhook', verify_token_set: !!metaMessaging.verifyToken() });
  } catch (err) { res.status(500).json({ error: err.message }); }
});
router.put('/clients/:clientId/dm-bot/live', async (req, res) => {
  try { res.json(await metaMessaging.setLiveConfig(req.params.clientId, req.body || {})); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

// Subreddit research — suggest subreddits, run a deep-research pass, and the
// saved history. The run scrapes Reddit (Apify) + analyses with Claude, so it
// can take a couple of minutes; the frontend shows a spinner.
const subredditResearch = require('../services/subredditResearch');
router.get('/clients/:clientId/subreddit-research', async (req, res) => {
  try { res.json({ runs: await subredditResearch.list(req.params.clientId) }); }
  catch (err) { res.status(500).json({ error: err.message }); }
});
// What the checks said about each of this client's reels, keyed by post.
// A read of judgements already taken, so it is a GET and costs nothing.
router.get('/clients/:clientId/reel-checks', async (req, res) => {
  try {
    const reelOutcomes = require('../services/reelOutcomes');
    res.json({ byPost: await reelOutcomes.forClient(req.params.clientId) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// The downloadable social report. POST because it spends: one Claude call for
// the analysis section, and a live read of the connected Instagram account.
// The auth middleware blocks every non-GET for the read-only 'client' role,
// which is the one auditable guarantee a client login cannot spend.
router.post('/clients/:clientId/report', async (req, res) => {
  try {
    const socialReport = require('../services/socialReport');
    const pdfService = require('../services/pdfService');
    const days = Math.min(Math.max(parseInt(req.body?.days, 10) || 30, 1), 365);
    const data = await socialReport.reportData(req.params.clientId, { days });

    // Best-effort analysis: the report is worth sending without it, so a
    // Claude failure loses the section rather than the document.
    let summary = null;
    try { summary = await socialReport.summarise(req.params.clientId, data); }
    catch (err) { console.error('[social-report] summary failed:', err.message); }

    const html = socialReport.buildHtml({ data, summary });
    const pdf = await pdfService.generatePDFBuffer(html);
    const slug = String(data.client.name || 'client').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'client';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="social-${slug}-${String(data.generated_at).slice(0, 10)}.pdf"`);
    // The page says what the download covers without opening it: a report
    // that silently left out half an account is the failure mode here.
    res.setHeader('X-Report-Posts', String(data.totals.posts));
    res.setHeader('X-Report-Via-Corbel', String(data.totals.via_corbel));
    res.setHeader('X-Report-Connected', data.connected ? '1' : '0');
    res.setHeader('Access-Control-Expose-Headers', 'X-Report-Posts, X-Report-Via-Corbel, X-Report-Connected');
    res.send(pdf);
  } catch (err) {
    console.error('[social-report] failed:', err);
    res.status(err.status || 500).json({ error: err.message });
  }
});

// The stored list, which is the first thing the Reddit screen shows now.
// Suggest reads the table unless ?force=1, so reopening the screen is free.
router.get('/clients/:clientId/subreddits', async (req, res) => {
  try { res.json({ subreddits: await subredditResearch.listSubreddits(req.params.clientId) }); }
  catch (err) { res.status(500).json({ error: err.message }); }
});
router.post('/clients/:clientId/subreddits/suggest', async (req, res) => {
  try {
    const force = req.query.force === '1' || req.body?.force === true;
    res.json(await subredditResearch.suggestAndStore(req.params.clientId, { force }));
  } catch (err) { res.status(err.status || 502).json({ error: err.message }); }
});
router.post('/clients/:clientId/subreddits', async (req, res) => {
  try {
    const { name, why, focus, time_window } = req.body || {};
    res.status(201).json({ subreddit: await subredditResearch.addSubreddit(req.params.clientId, { name, why, focus, time_window }) });
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});
router.patch('/clients/:clientId/subreddits/:id', async (req, res) => {
  try {
    const { focus, time_window } = req.body || {};
    res.json({ subreddit: await subredditResearch.updateSubreddit(req.params.clientId, req.params.id, { focus, time_window }) });
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});
router.delete('/clients/:clientId/subreddits/:id', async (req, res) => {
  try { await subredditResearch.removeSubreddit(req.params.clientId, req.params.id); res.status(204).end(); }
  catch (err) { res.status(500).json({ error: err.message }); }
});
// The old /subreddit-research/suggest is gone with the chips it filled: it
// spent a Claude call on every press and stored nothing, so the same list
// cost money every time anyone wanted to see it. /subreddits/suggest above
// replaces it and reads the table unless forced.
router.post('/clients/:clientId/subreddit-research', async (req, res) => {
  try {
    const { subreddit, focus, sort, time } = req.body || {};
    res.status(201).json({ run: await subredditResearch.run(req.params.clientId, { subreddit, focus, sort, time }) });
  } catch (err) { res.status(err.status || 502).json({ error: err.message }); }
});
router.get('/clients/:clientId/subreddit-research/:id', async (req, res) => {
  try {
    const run = await subredditResearch.get(req.params.clientId, req.params.id);
    if (!run) return res.status(404).json({ error: 'Not found' });
    res.json({ run });
  } catch (err) { res.status(500).json({ error: err.message }); }
});
router.delete('/clients/:clientId/subreddit-research/:id', async (req, res) => {
  try { await subredditResearch.remove(req.params.clientId, req.params.id); res.status(204).end(); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

// DM inbox — conversations (one per counterparty), a thread, and a manual reply.
router.get('/clients/:clientId/dm-bot/inbox', async (req, res) => {
  try { res.json({ conversations: await metaMessaging.listConversations(req.params.clientId) }); }
  catch (err) { res.status(500).json({ error: err.message }); }
});
router.get('/clients/:clientId/dm-bot/inbox/:counterparty', async (req, res) => {
  try { res.json({ messages: await metaMessaging.listThread(req.params.clientId, req.params.counterparty) }); }
  catch (err) { res.status(500).json({ error: err.message }); }
});
router.post('/clients/:clientId/dm-bot/inbox/:counterparty/reply', async (req, res) => {
  try { res.json(await metaMessaging.sendManual(req.params.clientId, req.params.counterparty, req.body?.text)); }
  catch (err) { res.status(err.status || 502).json({ error: err.message }); }
});

// Daily reach + interactions sparkline for the Analytics summary chips.
router.get('/clients/:clientId/sparkline', async (req, res) => {
  try {
    const days = Math.min(parseInt(req.query.days) || 30, 365);
    const points = await social.getReachSparkline(req.params.clientId, { days });
    res.json(points);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Competitor Tracker — the latest scraped posts for this client's
// configured social_competitors handles. Sorted by view count desc.
router.get('/clients/:clientId/competitor-posts', async (req, res) => {
  try {
    const competitorTracker = require('../services/competitorTracker');
    const limit = Math.min(parseInt(req.query.limit) || 25, 100);
    const posts = await competitorTracker.getRecentCompetitorPosts(req.params.clientId, { limit });
    res.json(posts);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ─── Competitor LANDING-PAGE diff (Phase E — Opinly-substitute) ─────
//
// Sibling endpoints to the social scrape above. The AM curates a list
// of competitor URLs to watch; the weekly cron fetches each, extracts
// semantic content, and stores a diff vs the previous snapshot.

router.get('/clients/:clientId/competitor-pages', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, url, label, active, created_at FROM competitor_pages
        WHERE client_id = $1 ORDER BY created_at ASC`,
      [req.params.clientId]
    );
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/clients/:clientId/competitor-pages', async (req, res) => {
  const { url, label } = req.body || {};
  if (!url) return res.status(400).json({ error: 'url required' });
  try {
    const { rows } = await pool.query(
      `INSERT INTO competitor_pages (client_id, url, label) VALUES ($1, $2, $3)
       ON CONFLICT (client_id, url) DO UPDATE SET label = COALESCE(EXCLUDED.label, competitor_pages.label), active = true
       RETURNING *`,
      [req.params.clientId, url, label || null]
    );
    res.json(rows[0]);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.delete('/competitor-pages/:pageId', async (req, res) => {
  try {
    // Resolve to client + access check inline since this isn't under :clientId.
    const { rows } = await pool.query('SELECT client_id FROM competitor_pages WHERE id = $1', [req.params.pageId]);
    if (!rows.length) return res.status(404).end();
    if (!users.canAccessClient(req.visibleClientIds, rows[0].client_id)) {
      return res.status(403).json({ error: 'Not authorised' });
    }
    await pool.query('DELETE FROM competitor_pages WHERE id = $1', [req.params.pageId]);
    res.status(204).end();
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/clients/:clientId/competitor-page-changes', async (req, res) => {
  try {
    const competitorPages = require('../services/competitorPages');
    const changes = await competitorPages.getRecentChanges(req.params.clientId, { limit: 25 });
    res.json(changes);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/clients/:clientId/competitor-pages/refresh', async (req, res) => {
  try {
    const competitorPages = require('../services/competitorPages');
    const results = await competitorPages.scrapeClient(req.params.clientId);
    res.json({ results });
  } catch (err) {
    console.error('[social competitor-pages refresh] failed:', err);
    res.status(502).json({ error: err.message });
  }
});

// Manual trigger — runs the same code path as the Sunday cron for just
// this client. Useful when the AM adds a new competitor mid-week and
// wants the panel populated now rather than waiting.
router.post('/clients/:clientId/competitor-posts/refresh', async (req, res) => {
  try {
    const competitorTracker = require('../services/competitorTracker');
    const results = await competitorTracker.scrapeClient(req.params.clientId);
    res.json({ results });
  } catch (err) {
    console.error('[social competitor refresh] failed:', err);
    res.status(502).json({ error: err.message });
  }
});

// Hook Vault — every hook this client has used, deduplicated, ranked
// by the best engagement we've recorded for any usage. Filterable by
// framework + free-text search. Used by the Hook Vault drawer so the
// AM can reuse a proven opener as the seed for a new plan.
router.get('/clients/:clientId/hooks', async (req, res) => {
  try {
    const framework = req.query.framework || null;
    const search = req.query.q || null;
    const limit = Math.min(parseInt(req.query.limit) || 100, 500);
    const hooks = await social.getHookVault(req.params.clientId, { framework, search, limit });
    res.json(hooks);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/clients/:clientId/framework-breakdown', async (req, res) => {
  try {
    const days = Math.min(parseInt(req.query.days) || 90, 365);
    const breakdown = await social.getFrameworkBreakdown(req.params.clientId, { days });
    res.json(breakdown);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Trending TikTok sounds — list latest cached + on-demand refresh.
router.get('/clients/:clientId/trending-sounds', async (req, res) => {
  try {
    const sounds = await social.getRecentTrendingSounds(req.params.clientId, { limit: 25 });
    res.json({ sounds });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/clients/:clientId/trending-sounds/refresh', async (req, res) => {
  try {
    const region = (req.body?.region || 'GB').toUpperCase();
    const sounds = await social.refreshTrendingSounds({ clientId: req.params.clientId, region });
    res.json({ sounds, fetched_at: new Date().toISOString() });
  } catch (err) {
    console.error('[social] trending-sounds refresh failed:', err);
    res.status(502).json({ error: err.message });
  }
});

// Drop an image from a post (e.g. user didn't like a generation).
router.delete('/posts/:id/image', async (req, res) => {
  const { url } = req.body || {};
  if (!url) return res.status(400).json({ error: 'url required' });
  try {
    await pool.query('UPDATE social_posts SET image_urls = array_remove(image_urls, $1) WHERE id = $2', [url, req.params.id]);
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ─── COMPETITORS ─────────────────────────────────────────────────────────

router.get('/clients/:clientId/competitors', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT social_competitors FROM clients WHERE id = $1', [req.params.clientId]);
    res.json({ competitors: rows[0]?.social_competitors || [] });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.put('/clients/:clientId/competitors', async (req, res) => {
  const list = Array.isArray(req.body?.competitors) ? req.body.competitors.map(String).filter(Boolean).slice(0, 10) : [];
  try {
    await pool.query('UPDATE clients SET social_competitors = $1 WHERE id = $2', [list, req.params.clientId]);
    res.json({ competitors: list });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ─── Social Post Planner (conversational) ────────────────────────
// Per-client list of detailed plans + chat-based refinement. Replaces
// the batch flow above eventually — they run side-by-side for now.
const socialPlanner = require('../services/socialPlanner');
const chatExport = require('../services/chatExport');
const multer = require('multer');

// Same upload constraints as the report-template chat — 25MB cap on
// memoryStorage, PDF/image mime allowlist. Errors come back as JSON
// instead of express's HTML 500 default.
const PLAN_UPLOAD_MIME = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const planChatUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (PLAN_UPLOAD_MIME.has(file.mimetype)) return cb(null, true);
    cb(new Error(`Unsupported file type: ${file.mimetype}. Attach a PDF or image.`));
  },
});
function handlePlanChatUpload(req, res, next) {
  planChatUpload.single('attachment')(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message });
    next();
  });
}

router.get('/clients/:clientId/plans', async (req, res) => {
  try {
    // Enriched: for each plan, surface the per-platform publication
    // statuses + the latest engagement snapshot (per linked social_posts
    // row) so the AM sees what ran and how it did without opening every
    // plan. publications_summary is small (3 rows max per plan), and
    // engagement_summary aggregates likes/comments/reach across all the
    // platforms a single plan was published to.
    const { rows } = await pool.query(
      `SELECT p.id, p.title, p.status, p.scheduled_at, p.target_platforms,
              p.updated_at, p.created_at,
              COALESCE((
                SELECT json_agg(json_build_object(
                  'platform', pub.platform,
                  'status', pub.status,
                  'posted_url', pub.posted_url,
                  'posted_at', pub.posted_at,
                  'error_message', pub.error_message
                ) ORDER BY pub.platform)
                FROM social_post_publications pub
                WHERE pub.plan_id = p.id
              ), '[]'::json) AS publications,
              COALESCE((
                SELECT json_build_object(
                  'reach',     SUM(COALESCE(e.reach, e.impressions, e.views, 0)),
                  'likes',     SUM(COALESCE(e.likes, 0)),
                  'comments',  SUM(COALESCE(e.comments, 0)),
                  'shares',    SUM(COALESCE(e.shares, 0)),
                  'saves',     SUM(COALESCE(e.saves, 0)),
                  'fetched_at', MAX(e.fetched_at),
                  'post_count', COUNT(DISTINCT sp.id)
                )
                FROM social_posts sp
                LEFT JOIN LATERAL (
                  SELECT * FROM social_post_engagement
                   WHERE post_id = sp.id ORDER BY fetched_at DESC LIMIT 1
                ) e ON true
                WHERE sp.plan_id = p.id
              ), '{}'::json) AS engagement
         FROM social_post_plans p
        WHERE p.client_id = $1
        ORDER BY p.updated_at DESC`,
      [req.params.clientId]
    );
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/clients/:clientId/plans/:planId', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, client_id, title, plan, status, scheduled_at, drive_folder_url, target_platforms, updated_at
         FROM social_post_plans WHERE id = $1 AND client_id = $2`,
      [req.params.planId, req.params.clientId]
    );
    if (!rows.length) return res.status(404).json({ error: 'Plan not found' });
    res.json(rows[0]);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Chat endpoint accepts JSON or multipart. With multipart, `history`
// arrives as a JSON-encoded form field and `attachment` is the file —
// same pattern as the report-template chat upload.
router.post('/clients/:clientId/plans/chat', handlePlanChatUpload, async (req, res) => {
  let history, current_plan;
  if (typeof req.body?.history === 'string') {
    try { history = JSON.parse(req.body.history); } catch { return res.status(400).json({ error: 'history must be valid JSON' }); }
    if (typeof req.body?.current_plan === 'string') {
      try { current_plan = JSON.parse(req.body.current_plan); } catch { current_plan = null; }
    }
  } else {
    history = req.body?.history;
    current_plan = req.body?.current_plan;
  }
  if (!Array.isArray(history) || !history.length) return res.status(400).json({ error: 'history is required' });
  try {
    const c = (await pool.query('SELECT id, name, briefing_field, monthly_focus FROM clients WHERE id = $1', [req.params.clientId])).rows[0];
    if (!c) return res.status(404).json({ error: 'Client not found' });
    const attachment = req.file
      ? { buffer: req.file.buffer, mimeType: req.file.mimetype, filename: req.file.originalname }
      : null;
    const result = await socialPlanner.chatBuildPlan({ client: c, currentPlan: current_plan || null, history, attachment });
    res.json(result);
  } catch (err) {
    console.error('[social planner chat] failed:', err);
    res.status(500).json({ error: err.message });
  }
});

router.put('/clients/:clientId/plans/:planId', async (req, res) => {
  const { title, plan } = req.body || {};
  const err = socialPlanner.validatePlan(plan);
  if (err) return res.status(400).json({ error: err });
  try {
    const { rows } = await pool.query(
      `UPDATE social_post_plans SET title = $1, plan = $2, status = 'locked', updated_at = NOW()
       WHERE id = $3 AND client_id = $4 RETURNING id, title, plan, status, updated_at`,
      [title || plan.title || 'Untitled plan', JSON.stringify(plan), req.params.planId, req.params.clientId]
    );
    if (!rows.length) return res.status(404).json({ error: 'Plan not found' });
    res.json(rows[0]);
  } catch (err2) { res.status(500).json({ error: err2.message }); }
});

router.post('/clients/:clientId/plans', async (req, res) => {
  const { title, plan } = req.body || {};
  try {
    const { rows } = await pool.query(
      `INSERT INTO social_post_plans (client_id, title, plan, status)
       VALUES ($1, $2, $3, $4) RETURNING id, title, plan, status, updated_at`,
      [req.params.clientId, title || plan?.title || 'Untitled plan', JSON.stringify(plan || {}), plan ? 'locked' : 'draft']
    );
    res.json(rows[0]);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Bulk-schedule N brainstorm posts at once. The AM picks posts from a
// batch, a cadence (which days of the week, what time), and target
// platforms / Drive folder shared across all of them. We materialise
// one social_post_plans row per post and stagger scheduled_at across
// the cadence days starting from start_at.
router.post('/clients/:clientId/bulk-schedule', async (req, res) => {
  const {
    post_ids, target_platforms, drive_folder_url,
    start_at, days_of_week, time_of_day,
  } = req.body || {};
  if (!Array.isArray(post_ids) || !post_ids.length) {
    return res.status(400).json({ error: 'post_ids required' });
  }
  const ALLOWED = new Set(['instagram', 'facebook', 'linkedin']);
  const platforms = (target_platforms || []).filter(p => ALLOWED.has(p));
  if (!platforms.length) return res.status(400).json({ error: 'target_platforms must include at least one of instagram / facebook / linkedin' });
  if (!Array.isArray(days_of_week) || !days_of_week.length) {
    return res.status(400).json({ error: 'days_of_week (0=Sun..6=Sat) is required' });
  }
  const validDays = days_of_week.map(Number).filter(d => Number.isInteger(d) && d >= 0 && d <= 6);
  if (!validDays.length) return res.status(400).json({ error: 'days_of_week must be 0-6 integers' });
  const [hhStr, mmStr] = String(time_of_day || '10:00').split(':');
  const hh = Math.max(0, Math.min(23, parseInt(hhStr, 10) || 10));
  const mm = Math.max(0, Math.min(59, parseInt(mmStr, 10) || 0));
  const startDate = start_at ? new Date(start_at) : new Date(Date.now() + 24 * 60 * 60 * 1000);
  if (isNaN(startDate)) return res.status(400).json({ error: 'start_at must be a valid date' });

  try {
    // Pull the brainstorm posts. Reject any that don't belong to this client.
    const { rows: posts } = await pool.query(
      `SELECT id, kind, platform, hook, caption, hashtags, visual_concept, storyboard, framework
         FROM social_posts WHERE client_id = $1 AND id = ANY($2::uuid[])
         ORDER BY position ASC, created_at ASC`,
      [req.params.clientId, post_ids]
    );
    if (posts.length !== post_ids.length) {
      return res.status(400).json({ error: 'One or more post_ids do not belong to this client.' });
    }

    // Generate one slot per post, walking forward day-by-day and picking
    // the time on each day_of_week match. Time interpreted in server tz.
    const slots = [];
    const cursor = new Date(startDate);
    cursor.setHours(hh, mm, 0, 0);
    let safety = 0;
    while (slots.length < posts.length && safety < 365) {
      if (validDays.includes(cursor.getDay())) {
        slots.push(new Date(cursor));
      }
      cursor.setDate(cursor.getDate() + 1);
      cursor.setHours(hh, mm, 0, 0);
      safety++;
    }
    if (slots.length < posts.length) {
      return res.status(400).json({ error: 'Could not generate enough schedule slots — pick more days or a longer horizon.' });
    }

    // Materialise one plan per post inside a transaction so a partial
    // failure doesn't leave half a schedule on the books.
    const dbClient = await pool.connect();
    const created = [];
    try {
      await dbClient.query('BEGIN');
      for (let i = 0; i < posts.length; i++) {
        const post = posts[i];
        const planJson = brainstormToPlan(post);
        const title = (post.hook || post.caption || '(scheduled post)').slice(0, 80);
        const { rows } = await dbClient.query(
          `INSERT INTO social_post_plans
             (client_id, title, plan, status, scheduled_at, drive_folder_url, target_platforms)
           VALUES ($1, $2, $3, 'locked', $4, $5, $6)
           RETURNING id, title, scheduled_at, target_platforms`,
          [req.params.clientId, title, JSON.stringify(planJson), slots[i].toISOString(),
           drive_folder_url || null, platforms]
        );
        created.push(rows[0]);
        // Mark the brainstorm post itself as scheduled so the grid
        // shows the AM which ones have been queued.
        await dbClient.query(
          `UPDATE social_posts SET status = 'scheduled', updated_at = NOW() WHERE id = $1`,
          [post.id]
        );
      }
      await dbClient.query('COMMIT');
    } catch (err) {
      await dbClient.query('ROLLBACK');
      throw err;
    } finally {
      dbClient.release();
    }
    res.json({ plans: created });
  } catch (err) {
    console.error('[social bulk-schedule] failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// Map a brainstorm social_posts row into the plan JSON shape that the
// autopilot publisher + caption preview already understand.
function brainstormToPlan(post) {
  const scenes = Array.isArray(post.storyboard)
    ? post.storyboard.map((s, i) => ({
        number: s.frame || i + 1,
        name: s.style ? `Style ${s.style}` : `Scene ${i + 1}`,
        style_code: s.style || undefined,
        shot: s.shot || '',
        bullets: [s.on_screen_text, s.voiceover].filter(Boolean),
        duration_seconds: s.duration_sec || undefined,
      }))
    : [];
  return {
    version: 1,
    title: (post.hook || post.caption || '').slice(0, 120),
    platforms: [post.platform],
    framework: post.framework || undefined,
    hook: { text: post.hook || '' },
    caption: post.caption || '',
    hashtags: post.hashtags || [],
    visual_concept: post.visual_concept || undefined,
    scenes,
  };
}

// Autopilot config — schedule + Drive folder + which platforms. Once
// set, the publisher cron picks up the plan at scheduled_at, reads the
// Drive folder, generates per-platform captions, and posts. Phase 1
// stores the config only; publisher worker lands in Phase 2.
router.patch('/clients/:clientId/plans/:planId/schedule', async (req, res) => {
  const { scheduled_at, drive_folder_url, target_platforms } = req.body || {};
  const ALLOWED = new Set(['instagram', 'facebook', 'linkedin']);
  const platforms = Array.isArray(target_platforms) ? target_platforms.filter(p => ALLOWED.has(p)) : null;
  try {
    const { rows } = await pool.query(
      `UPDATE social_post_plans
          SET scheduled_at = COALESCE($1::timestamptz, scheduled_at),
              drive_folder_url = COALESCE($2, drive_folder_url),
              target_platforms = COALESCE($3, target_platforms),
              updated_at = NOW()
        WHERE id = $4 AND client_id = $5
        RETURNING id, title, scheduled_at, drive_folder_url, target_platforms`,
      [scheduled_at ?? null, drive_folder_url ?? null, platforms, req.params.planId, req.params.clientId]
    );
    if (!rows.length) return res.status(404).json({ error: 'Plan not found' });
    res.json(rows[0]);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Resolve the actual accounts the publisher will post to, so the AM
// can confirm which IG handle / FB Page / LinkedIn member will own each
// post before they hit Publish. Best-effort — surfaces a friendly note
// per platform rather than a hard error, since the AM may not have all
// three connectors set up.
router.get('/clients/:clientId/plans/:planId/publish-targets', async (req, res) => {
  const out = { instagram: null, facebook: null, linkedin: null };
  // Meta
  try {
    const { rows } = await pool.query(
      `SELECT c.credentials, ig.config AS ig_config
         FROM connectors c
         LEFT JOIN connectors ig
           ON ig.client_id = c.client_id AND ig.connector_type = 'instagram_insights'
         WHERE c.client_id = $1
           AND c.connector_type IN ('meta_ads', 'instagram_insights')
           AND c.credentials IS NOT NULL AND c.credentials != '{}'
         ORDER BY c.connector_type LIMIT 1`,
      [req.params.clientId]
    );
    if (rows.length) {
      const { decrypt } = require('../utils/encryption');
      const metaConn = require('../connectors/meta');
      const creds = decrypt(rows[0].credentials);
      const preferredIg = rows[0].ig_config?.value || null;
      const targets = await metaConn.pickPublishingTargets(creds, preferredIg);
      out.instagram = targets.igBusinessId
        ? { ok: true, label: targets.pageName + ' / IG ' + targets.igBusinessId }
        : { ok: false, label: 'No IG Business account attached to the chosen Page.' };
      out.facebook = { ok: true, label: targets.pageName + ` (Page ${targets.pageId})` };
    } else {
      out.instagram = { ok: false, label: 'No Meta connector.' };
      out.facebook = { ok: false, label: 'No Meta connector.' };
    }
  } catch (err) {
    out.instagram = { ok: false, label: err.message };
    out.facebook = { ok: false, label: err.message };
  }
  // LinkedIn
  try {
    const { rows } = await pool.query(
      `SELECT credentials FROM connectors
         WHERE client_id = $1 AND connector_type = 'linkedin_organic'
           AND credentials IS NOT NULL AND credentials != '{}' LIMIT 1`,
      [req.params.clientId]
    );
    if (rows.length) {
      const { decrypt } = require('../utils/encryption');
      const liCreds = decrypt(rows[0].credentials);
      out.linkedin = { ok: true, label: liCreds.member_name || 'LinkedIn member' };
    } else {
      out.linkedin = { ok: false, label: 'No LinkedIn connector.' };
    }
  } catch (err) {
    out.linkedin = { ok: false, label: err.message };
  }
  res.json(out);
});

// Phase 2 — preview what's in the Drive folder so the AM can confirm
// the right files are there before the scheduled publish time. Phase 9
// adds aspect-ratio guidance per file given the plan's target platforms,
// so the AM catches a 16:9 video before it ships as an IG Reel.
router.get('/clients/:clientId/plans/:planId/drive-files', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT drive_folder_url, target_platforms FROM social_post_plans WHERE id = $1 AND client_id = $2`,
      [req.params.planId, req.params.clientId]
    );
    if (!rows.length) return res.status(404).json({ error: 'Plan not found' });
    if (!rows[0].drive_folder_url) return res.json({ files: [], note: 'No Drive folder set on this plan.' });
    const socialDrive = require('../services/socialDrive');
    const files = await socialDrive.listFolder(req.params.clientId, rows[0].drive_folder_url);
    const targetPlatforms = rows[0].target_platforms || [];
    const enriched = files.map(f => ({ ...f, warnings: aspectWarningsFor(f, targetPlatforms) }));
    res.json({ files: enriched });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Per-platform aspect-ratio recommendations. Returns a list of human
// warnings (empty when the file fits). We're permissive — anything
// within 5% of an accepted ratio counts as a match, so a 1080x1080
// photo doesn't get nagged about being 1.001 instead of 1.000.
function aspectWarningsFor(file, targetPlatforms) {
  const warnings = [];
  if (!file.aspect_ratio || !targetPlatforms?.length) return warnings;
  const isVideo = (file.mimeType || '').startsWith('video/');
  const a = file.aspect_ratio;
  const near = (target) => Math.abs(a - target) / target < 0.05;
  const ranges = {
    'IG Reel (9:16)': 9 / 16,
    'IG square (1:1)': 1,
    'IG portrait (4:5)': 4 / 5,
    'IG landscape (1.91:1)': 1.91,
    'FB landscape (16:9)': 16 / 9,
    'LinkedIn landscape (1.91:1)': 1.91,
    'LinkedIn square (1:1)': 1,
  };
  if (targetPlatforms.includes('instagram')) {
    if (isVideo && !near(9 / 16) && !near(1) && !near(4 / 5)) {
      warnings.push(`Instagram Reels prefers 9:16 (this is ${a}).`);
    }
    if (!isVideo && !near(1) && !near(4 / 5) && !near(1.91)) {
      warnings.push(`Instagram feed prefers 1:1, 4:5, or 1.91:1 (this is ${a}).`);
    }
  }
  if (targetPlatforms.includes('facebook')) {
    if (isVideo && !near(16 / 9) && !near(1) && !near(9 / 16)) {
      warnings.push(`Facebook video prefers 16:9, 1:1, or 9:16 (this is ${a}).`);
    }
    if (!isVideo && !near(1.91) && !near(1)) {
      warnings.push(`Facebook image prefers 1.91:1 or 1:1 (this is ${a}).`);
    }
  }
  if (targetPlatforms.includes('linkedin')) {
    if (isVideo && !near(16 / 9) && !near(1) && !near(9 / 16)) {
      warnings.push(`LinkedIn video prefers 16:9, 1:1, or 9:16 (this is ${a}).`);
    }
    if (!isVideo && !near(1.91) && !near(1)) {
      warnings.push(`LinkedIn image prefers 1.91:1 or 1:1 (this is ${a}).`);
    }
  }
  return warnings;
}

// Phase 2 — preview the captions Claude will use per platform, so the
// AM can sanity-check before publish. Computed on demand, not stored
// (so the AM can iterate by editing the plan and re-previewing).
router.post('/clients/:clientId/plans/:planId/preview-captions', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT plan, target_platforms FROM social_post_plans WHERE id = $1 AND client_id = $2`,
      [req.params.planId, req.params.clientId]
    );
    if (!rows.length) return res.status(404).json({ error: 'Plan not found' });
    const { plan, target_platforms } = rows[0];
    if (!target_platforms?.length) return res.status(400).json({ error: 'No target platforms set on this plan.' });
    const socialCaptions = require('../services/socialCaptions');
    const captions = await socialCaptions.captionsForPlan(plan, target_platforms);
    res.json({ captions });
  } catch (err) {
    console.error('[social caption preview] failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// Phase 3 — manually trigger publish for a plan. Same code path as the
// cron; useful when the AM wants to push immediately without waiting for
// the next 5-minute cron tick. The endpoint returns once every platform
// has been attempted (sync), so the UI can show results straight away.
router.post('/clients/:clientId/plans/:planId/publish-now', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, client_id, title, plan, scheduled_at, drive_folder_url, target_platforms
         FROM social_post_plans
        WHERE id = $1 AND client_id = $2`,
      [req.params.planId, req.params.clientId]
    );
    if (!rows.length) return res.status(404).json({ error: 'Plan not found' });
    const plan = rows[0];
    if (!plan.target_platforms?.length) return res.status(400).json({ error: 'No target platforms set on this plan.' });
    // Treat the manual trigger as "schedule = now" so the publisher row's
    // scheduled_at is sensible. We don't overwrite the stored scheduled_at.
    if (!plan.scheduled_at) plan.scheduled_at = new Date().toISOString();
    const socialPublisher = require('../services/socialPublisher');
    await socialPublisher.publishPlan(plan);
    const { rows: pubs } = await pool.query(
      `SELECT platform, status, caption, posted_at, posted_url, error_message, attempts
         FROM social_post_publications WHERE plan_id = $1 ORDER BY platform`,
      [plan.id]
    );
    res.json({ publications: pubs });
  } catch (err) {
    console.error('[social publish-now] failed:', err);
    res.status(500).json({ error: err.message });
  }
});

router.get('/clients/:clientId/plans/:planId/publications', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, platform, scheduled_at, status, caption, posted_at, posted_url, error_message, attempts
         FROM social_post_publications
        WHERE plan_id = $1 AND client_id = $2
        ORDER BY scheduled_at ASC, platform ASC`,
      [req.params.planId, req.params.clientId]
    );
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.delete('/clients/:clientId/plans/:planId', async (req, res) => {
  try {
    await pool.query('DELETE FROM social_post_plans WHERE id = $1 AND client_id = $2', [req.params.planId, req.params.clientId]);
    res.status(204).end();
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/clients/:clientId/plans/:planId/export.:format(pdf|docx)', async (req, res) => {
  const { clientId, planId, format } = req.params;
  try {
    const { rows } = await pool.query(
      `SELECT p.title, p.plan, c.name AS client_name FROM social_post_plans p
       JOIN clients c ON c.id = p.client_id
       WHERE p.id = $1 AND p.client_id = $2`,
      [planId, clientId]
    );
    if (!rows.length) return res.status(404).json({ error: 'Plan not found' });
    const row = rows[0];
    const markdown = socialPlanner.planToMarkdown(row.plan);
    const safeSlug = (row.client_name + '-' + (row.title || 'plan')).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
    const filename = `${safeSlug}.${format}`;
    const opts = { title: row.title || 'Social Post Plan', clientName: row.client_name, generatedAt: new Date() };
    const buf = format === 'pdf'
      ? await chatExport.markdownToPdfBuffer(markdown, opts)
      : await chatExport.markdownToDocxBuffer(markdown, opts);
    res.setHeader('Content-Type', format === 'pdf'
      ? 'application/pdf'
      : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buf);
  } catch (err) {
    console.error('[social plan export] failed:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
