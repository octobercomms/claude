/**
 * The client asset library.
 *
 * Every tool in Produce, and every production step in Shared, Earned and Paid,
 * records what it made here. The producing tables stay the record of each
 * production run; this is the index that makes them findable, and the only
 * thing in Corbel that can answer "what have we made for this client".
 *
 * Recording is deliberately forgiving. An asset that fails to index is a
 * findability problem, not a production failure, and a render that threw away
 * a finished video because the library was briefly unreachable would be a far
 * worse bug than one missing row. So `record` never throws at its caller.
 */
const pool = require('../db');

const KINDS = ['video', 'image', 'audio', 'document'];
const SOURCES = ['recording', 'video_project', 'social_media', 'ad_creative',
  'design', 'caption_render', 'scene_render', 'upload', 'edit_job',
  // A render of a Composition. Separate from `scene_render`, which is the
  // scene-template feature: both wrote into one source, so the Library
  // labelled every composition render "Scene template" and
  // `archiveBySource` could not target either without hitting the other.
  'composition'];

/** Guess a kind from a mime type or a filename, so callers rarely pass one. */
function kindOf({ kind, mime, url, storage_key: key }) {
  if (KINDS.includes(kind)) return kind;
  const m = String(mime || '').toLowerCase();
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('audio/')) return 'audio';
  const path = String(url || key || '').toLowerCase().split('?')[0];
  if (/\.(mp4|mov|webm|m4v|avi)$/.test(path)) return 'video';
  if (/\.(png|jpe?g|webp|gif|svg|avif)$/.test(path)) return 'image';
  if (/\.(mp3|wav|m4a|aac|ogg|flac)$/.test(path)) return 'audio';
  return 'document';
}

/**
 * Index one asset. Idempotent on (source, source_id), so a producer that runs
 * twice updates the row rather than adding a second one: re-rendering a project
 * should replace what the library knows about it, not leave the old output
 * sitting there looking current.
 */
async function record(asset) {
  try {
    const {
      client_id: clientId, source, source_id: sourceId,
      title = '', url = null, storage_key: storageKey = null,
      mime = null, width = null, height = null,
      duration_s: durationS = null, bytes = null,
      metadata = {}, created_by: createdBy = null,
    } = asset || {};

    if (!clientId) throw new Error('an asset without a client cannot be found again');
    if (!SOURCES.includes(source)) throw new Error(`unknown asset source "${source}"`);
    if (!sourceId) throw new Error('an asset needs its producer\'s own id');
    if (!url && !storageKey) throw new Error('an asset needs a url or a storage key');

    const { rows } = await pool.query(
      `INSERT INTO client_assets
         (client_id, kind, source, source_id, title, url, storage_key, mime,
          width, height, duration_s, bytes, metadata, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       ON CONFLICT (source, source_id) DO UPDATE SET
         title = EXCLUDED.title, url = EXCLUDED.url, storage_key = EXCLUDED.storage_key,
         mime = EXCLUDED.mime, width = EXCLUDED.width, height = EXCLUDED.height,
         duration_s = EXCLUDED.duration_s, bytes = EXCLUDED.bytes,
         metadata = client_assets.metadata || EXCLUDED.metadata,
         archived_at = NULL
       RETURNING *`,
      [clientId, kindOf(asset), source, String(sourceId), title, url, storageKey, mime,
        width, height, durationS, bytes, JSON.stringify(metadata || {}), createdBy],
    );
    return rows[0];
  } catch (err) {
    // Loud in the log, silent to the caller. See the note at the top.
    console.error('[assets] could not index an asset:', err.message, {
      source: asset?.source, source_id: asset?.source_id,
    });
    return null;
  }
}

/** What exists for a client. Archived rows stay out unless asked for. */
async function list(clientId, { kind = null, source = null, limit = 200,
  offset = 0, includeArchived = false, search = null } = {}) {
  const where = ['client_id = $1'];
  const args = [clientId];
  if (!includeArchived) where.push('archived_at IS NULL');
  if (kind) { args.push(kind); where.push(`kind = $${args.length}`); }
  if (source) { args.push(source); where.push(`source = $${args.length}`); }
  if (search) { args.push(`%${search}%`); where.push(`title ILIKE $${args.length}`); }
  args.push(Math.min(500, Math.max(1, Number(limit) || 200)));
  args.push(Math.max(0, Number(offset) || 0));
  const { rows } = await pool.query(
    `SELECT * FROM client_assets WHERE ${where.join(' AND ')}
      ORDER BY created_at DESC LIMIT $${args.length - 1} OFFSET $${args.length}`, args);
  return rows;
}

/** What the library holds, by kind. Cheap enough to put on any screen. */
async function counts(clientId) {
  const { rows } = await pool.query(
    `SELECT kind, COUNT(*)::INT AS n FROM client_assets
      WHERE client_id = $1 AND archived_at IS NULL GROUP BY kind`, [clientId]);
  const out = { video: 0, image: 0, audio: 0, document: 0, total: 0 };
  for (const r of rows) { out[r.kind] = r.n; out.total += r.n; }
  return out;
}

async function get(id) {
  const { rows } = await pool.query('SELECT * FROM client_assets WHERE id = $1', [id]);
  return rows[0] || null;
}

/**
 * Archive rather than delete. An asset referenced by a scheduled post must not
 * vanish from under it, and "we made this and then dropped it" is itself worth
 * knowing when the same idea comes round again.
 */
async function archive(id, archived = true) {
  const { rows } = await pool.query(
    `UPDATE client_assets SET archived_at = ${archived ? 'NOW()' : 'NULL'}
      WHERE id = $1 RETURNING *`, [id]);
  return rows[0] || null;
}


/**
 * The library row one producing record made, by its own key.
 *
 * A caller that has just watched an edit job finish knows the job's id and
 * nothing else; this is how it reaches the asset without scanning the whole
 * library and guessing by timestamp, which is the kind of match that picks the
 * wrong row the moment two renders finish together.
 */
async function bySource(source, sourceId) {
  if (!source || sourceId == null) return null;
  const { rows } = await pool.query(
    'SELECT * FROM client_assets WHERE source = $1 AND source_id = $2',
    [source, String(sourceId)]);
  return rows[0] || null;
}

/**
 * Archive the library row for one producing record, by its own key.
 *
 * Callers that delete a thing know the (source, source_id) they recorded it
 * under, not the library row's id. Without this they would have to query for
 * it, which is the kind of step that gets skipped and leaves the library
 * offering something that no longer exists.
 *
 * Archive rather than delete, for the same reason the column exists: "we made
 * this and then removed it" is itself worth knowing, and a scheduled post that
 * references the asset must not find a hole where its row was.
 */
async function archiveBySource(source, sourceId) {
  if (!source || sourceId == null) return null;
  const { rows } = await pool.query(
    `UPDATE client_assets SET archived_at = NOW()
      WHERE source = $1 AND source_id = $2 AND archived_at IS NULL
      RETURNING *`, [source, String(sourceId)]);
  return rows[0] || null;
}

/**
 * Archive library rows whose file is no longer on disk.
 *
 * The library is a claim that something exists, and a claim it cannot keep is
 * worse than no claim at all: a row that looks usable, offers itself to the
 * scheduler, and answers "that clip could not be found on disk" when a tool
 * next to it is used. Files go missing through paths that have nothing to do
 * with the library: the Video Studio's own seven-day retention sweep deletes
 * masters, and deleting an edit removes its output.
 *
 * Only rows whose file this process can actually look at are judged. Two
 * things keep the rest out, and they are not the same thing:
 *
 *   - A storage_key with no url is resolved by the media store rather than by
 *     a path, so the query never selects it.
 *   - An external url belongs to a provider's CDN. localPath hands those back
 *     unchanged rather than returning null, so they read as present and are
 *     skipped. That, not the query's url filter, is what protects them; the
 *     filter narrows the scan and keeps a row with some other url shape from
 *     being judged on a path it never had.
 *
 * Judging either from here would archive assets that are perfectly fine.
 */
/**
 * Keep a clip that lives on somebody else's server.
 *
 * A library row whose `url` is a provider CDN link has one copy of the file
 * and no control over how long it lasts. This fetches the bytes into the
 * client's own upload folder, points `url` at that copy, and keeps the
 * provider link in `source_url` — the same shape as ad creative (223) and the
 * avatar reels (224), through the same service.
 *
 * Returns the updated row, or throws with what the provider said. A caller
 * that merely wants to read the file should prefer this over a download of its
 * own: the second click then costs nothing, and the clip stops depending on a
 * link nobody controls.
 */
async function keepRemote(asset, { check } = {}) {
  const generatedMedia = require('./generatedMedia');
  const remote = asset.source_url || asset.url;
  if (!/^https?:\/\//i.test(String(remote || ''))) {
    throw new Error('no provider link recorded to fetch from');
  }
  // `check` is the URL guard, injectable the same way generatedMedia.store and
  // readBytes take one, so a test can serve from loopback. Callers in the app
  // never pass it: the default refuses loopback, private ranges and
  // link-local, because a provider that answered with 169.254.169.254 would
  // otherwise have this box fetch its own cloud credentials and file them in a
  // client's folder as a video.
  const got = await generatedMedia.store({
    clientId: asset.client_id, url: remote, stem: 'clip', ...(check ? { check } : {}),
  });
  const { rows } = await pool.query(
    `UPDATE client_assets
        SET url = $2, source_url = COALESCE(source_url, $3), stored_bytes = $4
      WHERE id = $1 RETURNING *`,
    [asset.id, got.url, remote, got.bytes ?? null]);
  return rows[0];
}

/** This client's live assets that still point at somebody else's server. */
async function unstored(clientId, { limit = 50 } = {}) {
  const { rows } = await pool.query(
    `SELECT * FROM client_assets
      WHERE client_id = $1 AND archived_at IS NULL
        AND stored_bytes IS NULL AND url LIKE 'http%'
      ORDER BY created_at DESC LIMIT $2`, [clientId, limit]);
  return rows;
}

async function sweepMissingFiles({ dryRun = false } = {}) {
  const fs = require('fs');
  const socialCaptionRender = require('./socialCaptionRender');
  const { rows } = await pool.query(
    `SELECT id, client_id, source, url, title FROM client_assets
      WHERE archived_at IS NULL
        AND url IS NOT NULL
        AND url LIKE '/api/%'`);

  const missing = [];
  for (const row of rows) {
    // localPath returns null for anything it cannot resolve to a file that
    // exists, which is exactly the question being asked.
    if (socialCaptionRender.localPath(row.client_id, row)) continue;
    missing.push(row);
  }
  if (!dryRun) {
    for (const row of missing) {
      await pool.query('UPDATE client_assets SET archived_at = NOW() WHERE id = $1', [row.id]);
    }
  }
  const bySource = {};
  for (const row of missing) bySource[row.source] = (bySource[row.source] || 0) + 1;
  return { checked: rows.length, missing: missing.length, bySource, dryRun };
}

module.exports = { record, list, counts, get, bySource, archive, archiveBySource,
  sweepMissingFiles, keepRemote, unstored, kindOf, KINDS, SOURCES };
