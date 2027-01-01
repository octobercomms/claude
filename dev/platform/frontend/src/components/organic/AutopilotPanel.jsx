import React, { useEffect, useState } from 'react';
import { api } from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';

// Organic → Publish, above the manual controls. Fills the client's WordPress
// Drafts queue on a schedule, and holds the moodboard the illustrations are
// drawn from.
//
// Not a sixth pipeline step: this is not a thing you do after Promote, it is a
// setting that runs steps 3 to 5 for you. Putting it at the top of Publish
// keeps the pipeline's five-step story intact and puts the switch where
// someone is already thinking about getting articles onto the site.
//
// The screen's job, beyond the fields, is to be honest about a scheduled job
// that nobody watches: what it will do next, what it did last, and the two
// reasons it will quietly do nothing — no WordPress connection, and no planned
// topics left.

const DAYS = [
  { v: 1, label: 'Monday' }, { v: 2, label: 'Tuesday' }, { v: 3, label: 'Wednesday' },
  { v: 4, label: 'Thursday' }, { v: 5, label: 'Friday' }, { v: 6, label: 'Saturday' }, { v: 7, label: 'Sunday' },
];

function when(ts) {
  if (!ts) return 'never';
  try { return new Date(ts).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }); }
  catch { return String(ts); }
}

export default function AutopilotPanel({ clientId }) {
  const { readOnly } = useAuth();
  const toast = useToast();
  const [data, setData] = useState(null);
  const [style, setStyle] = useState(null);
  const [refs, setRefs] = useState([]);
  const [busy, setBusy] = useState(null);
  const [notes, setNotes] = useState('');

  async function load() {
    try {
      const [a, s] = await Promise.all([
        api.get(`/seo/clients/${clientId}/autopilot`),
        api.get(`/seo/clients/${clientId}/image-style`),
      ]);
      setData(a);
      setStyle(s.style);
      setRefs(s.references || []);
      setNotes(s.style?.notes || '');
    } catch (e) { toast(e.message, 'error'); }
  }
  useEffect(() => { load(); /* eslint-disable-line */ }, [clientId]);

  const cfg = data?.config || {};

  async function save(patch) {
    setBusy('save');
    try {
      const next = await api.put(`/seo/clients/${clientId}/autopilot`, { ...cfg, ...patch });
      setData(d => ({ ...d, config: next }));
    } catch (e) { toast(e.message, 'error'); }
    finally { setBusy(null); }
  }

  async function runNow() {
    setBusy('run');
    try {
      const r = await api.post(`/seo/clients/${clientId}/autopilot/run`, {});
      toast(r.status === 'ok'
        ? `${r.drafted} written, ${r.pushed} to WordPress${r.published ? `, ${r.published} published live` : ' as drafts'}.`
        : (r.detail || 'Nothing to do.'), r.status === 'failed' ? 'error' : 'success');
      load();
    } catch (e) { toast(e.message, 'error'); }
    finally { setBusy(null); }
  }

  async function upload(files) {
    if (!files?.length) return;
    setBusy('upload');
    try {
      const form = new FormData();
      for (const f of files) form.append('files', f);
      await api.postForm(`/seo/clients/${clientId}/image-style/references`, form);
      const s = await api.get(`/seo/clients/${clientId}/image-style`);
      setRefs(s.references || []);
    } catch (e) { toast(e.message, 'error'); }
    finally { setBusy(null); }
  }

  async function derive() {
    setBusy('derive');
    try {
      const s = await api.post(`/seo/clients/${clientId}/image-style/derive`, {});
      setStyle(s);
      toast(s.skipped
        ? `Style written from ${s.used} images. ${s.skipped} could not be read.`
        : `Style written from ${s.used} images.`, 'success');
    } catch (e) { toast(e.message, 'error'); }
    finally { setBusy(null); }
  }

  async function removeRef(id) {
    try {
      await api.delete(`/seo/clients/${clientId}/image-style/references/${id}`);
      setRefs(r => r.filter(x => x.id !== id));
    } catch (e) { toast(e.message, 'error'); }
  }

  if (!data) return null;

  // Both are reasons the schedule will run and produce nothing, so they are
  // said here rather than discovered from an empty Drafts queue a fortnight on.
  const blockers = [];
  if (!data.wordpress_ready) {
    blockers.push('No October MI WordPress plugin is paired for this client, so there is nowhere to put a draft. Connect it under the client’s Integrations.');
  }
  if (!data.planned_topics) {
    blockers.push('There are no planned topics left on the topic map. Add some in Topic map and the next run will pick them up.');
  }

  return (
    <div className="card" style={{ marginBottom: 'var(--s5)' }}>
      <div className="row between" style={{ alignItems: 'flex-start', gap: 'var(--s4)' }}>
        <div>
          <h3 className="h3">Autopilot</h3>
          <p className="body-sm text-muted" style={{ maxWidth: 640, marginTop: 4 }}>
            Writes the next topics off the topic map on a schedule and puts them in this client&rsquo;s
            WordPress Drafts queue. It never publishes: someone still opens wp-admin and presses Publish.
          </p>
        </div>
        <label className="row" style={{ gap: 8, alignItems: 'center', flex: '0 0 auto' }}>
          <input
            type="checkbox"
            checked={!!cfg.enabled}
            disabled={readOnly || busy === 'save'}
            onChange={e => save({ enabled: e.target.checked })}
          />
          <span className="body-sm" style={{ fontWeight: 600 }}>{cfg.enabled ? 'On' : 'Off'}</span>
        </label>
      </div>

      {blockers.map((b, i) => (
        <div key={i} className="callout" style={{ marginTop: 'var(--s4)' }}>
          <p className="body-sm">{b}</p>
        </div>
      ))}

      <div className="row" style={{ gap: 'var(--s4)', flexWrap: 'wrap', marginTop: 'var(--s5)' }}>
        <label className="body-xs" style={{ display: 'grid', gap: 4 }}>
          How often
          <select className="input" value={cfg.cadence || 'weekly'} disabled={readOnly}
                  onChange={e => save({ cadence: e.target.value })}>
            <option value="weekly">Every week</option>
            <option value="fortnightly">Every fortnight</option>
            <option value="monthly">Every month</option>
          </select>
        </label>
        <label className="body-xs" style={{ display: 'grid', gap: 4 }}>
          On
          <select className="input" value={cfg.day_of_week || 1} disabled={readOnly}
                  onChange={e => save({ day_of_week: Number(e.target.value) })}>
            {DAYS.map(d => <option key={d.v} value={d.v}>{d.label}</option>)}
          </select>
        </label>
        <label className="body-xs" style={{ display: 'grid', gap: 4 }}>
          Articles per run
          <select className="input" value={cfg.posts_per_run || 1} disabled={readOnly}
                  onChange={e => save({ posts_per_run: Number(e.target.value) })}>
            {[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <label className="row body-xs" style={{ gap: 6, alignItems: 'center', alignSelf: 'end', paddingBottom: 9 }}>
          <input type="checkbox" checked={cfg.with_image !== false} disabled={readOnly}
                 onChange={e => save({ with_image: e.target.checked })} />
          Illustrate each one
        </label>
        <button className="btn btn-secondary btn-sm" style={{ alignSelf: 'end' }}
                disabled={readOnly || busy === 'run'} onClick={runNow}>
          {busy === 'run' ? 'Running…' : 'Run once now'}
        </button>
      </div>

      {/* Publishing live. Its own row, below the schedule, because it is a
          different kind of decision from how often to run: everything above
          fills a queue somebody reads, and this one puts work on a client's
          public site under their name. */}
      <div style={{ marginTop: 'var(--s4)' }}>
        <label className="row body-xs" style={{ gap: 6, alignItems: 'center' }}>
          <input
            type="checkbox"
            checked={cfg.publish_mode === 'auto'}
            disabled={readOnly}
            onChange={e => save({ publish_mode: e.target.checked ? 'auto' : 'draft' })}
          />
          Publish straight to the site, without review
        </label>
        <p className="body-xs text-muted" style={{ marginTop: 4, maxWidth: 640 }}>
          {cfg.publish_mode === 'auto' ? (
            <>
              Articles go live under the client&rsquo;s name with nobody reading them first.
              The site has to allow it too: switch on &ldquo;Allow the platform to publish&rdquo;
              in the plugin&rsquo;s Settings, or they will keep arriving as drafts.
            </>
          ) : (
            <>Articles arrive in the client&rsquo;s Drafts queue for someone to read and publish.</>
          )}
        </p>
      </div>

      <p className="body-xs text-muted" style={{ marginTop: 'var(--s3)' }}>
        {data.planned_topics} planned {data.planned_topics === 1 ? 'topic' : 'topics'} waiting. Last run {when(cfg.last_run_at)}.
      </p>

      {/* ── the moodboard ──────────────────────────────────────────────── */}
      <div style={{ borderTop: '1px solid var(--card-border)', marginTop: 'var(--s5)', paddingTop: 'var(--s5)' }}>
        <h4 className="h3" style={{ fontSize: 'var(--fs-body)' }}>Illustration style</h4>
        <p className="body-sm text-muted" style={{ maxWidth: 640, marginTop: 4 }}>
          Drop in reference images and Corbel writes a style brief from them, which is then used for every
          illustration on this client&rsquo;s blog. Without one, articles are drafted with no picture rather
          than a generic one.
        </p>

        <div className="row" style={{ gap: 'var(--s3)', flexWrap: 'wrap', marginTop: 'var(--s4)' }}>
          {refs.map(r => {
            const isAnchor = style?.anchor_id === r.id;
            return (
              // The thumbnail is the control. A first cut put "Use as anchor"
              // and "Remove" as text links under each 104px image; neither
              // wraps, so they overflowed the column and collided with the
              // next thumbnail's links. Clicking the image sets the anchor and
              // a corner button removes it, which fits the space and needs no
              // labels at all.
              <div key={r.id} style={{ position: 'relative', width: 104 }}>
                <button
                  type="button"
                  disabled={readOnly}
                  title={isAnchor ? 'This is the visual anchor' : 'Use as the visual anchor'}
                  onClick={() => api.put(`/seo/clients/${clientId}/image-style`, { notes, anchor_id: r.id })
                    .then(setStyle).catch(e => toast(e.message, 'error'))}
                  style={{
                    padding: 0, border: 'none', background: 'none',
                    cursor: readOnly ? 'default' : 'pointer', display: 'block',
                  }}
                >
                  <img
                    src={r.file_path}
                    alt={r.caption || 'Reference'}
                    style={{
                      width: 104, height: 104, objectFit: 'cover', display: 'block',
                      borderRadius: 'var(--r-sm)',
                      border: `2px solid ${isAnchor ? 'var(--text)' : 'var(--card-border)'}`,
                    }}
                  />
                </button>
                {isAnchor && (
                  <span className="body-xs" style={{
                    position: 'absolute', left: 4, bottom: 4, padding: '1px 6px',
                    background: 'var(--text)', color: 'var(--surface)',
                    borderRadius: 'var(--r-pill)', fontWeight: 600,
                  }}>Anchor</span>
                )}
                {!readOnly && (
                  <button
                    type="button"
                    aria-label={`Remove ${r.caption || 'reference image'}`}
                    title="Remove"
                    onClick={() => removeRef(r.id)}
                    style={{
                      position: 'absolute', top: -6, right: -6, width: 22, height: 22,
                      borderRadius: '50%', border: '1px solid var(--card-border)',
                      background: 'var(--surface)', color: 'var(--text)',
                      cursor: 'pointer', lineHeight: 1, fontSize: 13,
                    }}
                  >&times;</button>
                )}
              </div>
            );
          })}
          {!readOnly && (
            <label className="body-xs" style={{
              width: 104, height: 104, display: 'grid', placeItems: 'center', cursor: 'pointer',
              border: '1px dashed var(--card-border)', borderRadius: 'var(--r-sm)', color: 'var(--text-muted)',
            }}>
              {busy === 'upload' ? 'Adding…' : '+ Add images'}
              <input type="file" accept="image/png,image/jpeg,image/webp" multiple hidden
                     onChange={e => upload(Array.from(e.target.files || []))} />
            </label>
          )}
        </div>

        <label className="body-xs" style={{ display: 'grid', gap: 4, marginTop: 'var(--s4)', maxWidth: 640 }}>
          Your own direction (outranks anything read from the board)
          <textarea className="input" rows={2} value={notes} disabled={readOnly}
                    placeholder="e.g. keep it to two colours, never show people"
                    onChange={e => setNotes(e.target.value)}
                    onBlur={() => api.put(`/seo/clients/${clientId}/image-style`, { notes, anchor_id: style?.anchor_id || null })
                      .then(setStyle).catch(e => toast(e.message, 'error'))} />
        </label>

        <div className="row" style={{ gap: 'var(--s3)', alignItems: 'center', marginTop: 'var(--s4)' }}>
          <button className="btn btn-secondary btn-sm" disabled={readOnly || busy === 'derive' || !refs.length}
                  onClick={derive}>
            {busy === 'derive' ? 'Reading the board…' : (style?.style_brief ? 'Read the board again' : 'Write the style brief')}
          </button>
          {!refs.length && <span className="body-xs text-muted">Add at least one reference image first.</span>}
        </div>

        {style?.style_brief && (
          <div className="callout" style={{ marginTop: 'var(--s4)', maxWidth: 760 }}>
            <p className="body-xs text-muted" style={{ marginBottom: 6 }}>
              Written {when(style.derived_at)}. This is what every illustration is briefed against.
            </p>
            <p className="body-sm" style={{ whiteSpace: 'pre-wrap' }}>{style.style_brief}</p>
          </div>
        )}
      </div>

      {/* ── what it actually did ───────────────────────────────────────── */}
      {!!data.runs?.length && (
        <div style={{ borderTop: '1px solid var(--card-border)', marginTop: 'var(--s5)', paddingTop: 'var(--s4)' }}>
          <h4 className="h3" style={{ fontSize: 'var(--fs-body)', marginBottom: 'var(--s3)' }}>Recent runs</h4>
          <table className="table" style={{ width: '100%' }}>
            <thead><tr><th>When</th><th>Result</th><th>Written</th><th>Pushed</th><th>Live</th></tr></thead>
            <tbody>
              {data.runs.map(r => (
                <tr key={r.id}>
                  <td className="body-xs">{when(r.started_at)}</td>
                  <td className="body-xs">
                    {r.status}
                    {/* The reason a run did nothing is the whole value of this
                        table. A row that says only "skipped" sends someone to
                        the logs. */}
                    {r.detail && <span className="text-muted"> — {r.detail}</span>}
                  </td>
                  <td className="body-xs">{r.drafted}</td>
                  <td className="body-xs">{r.pushed}</td>
                  {/* Separate from "pushed" on purpose: a run can ask to
                      publish and get drafts back because the site has not
                      opted in. One number for both would hide that. */}
                  <td className="body-xs">{r.published || 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
