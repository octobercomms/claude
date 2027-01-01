// Social → Swipe file. Paste a reel/video URL; the worker downloads it
// (yt-dlp), transcribes it (Whisper), and Claude turns it into a reusable idea
// card. Result is saved here and emailed back. See your morning reel routine,
// automated.

import React, { useEffect, useRef, useState } from 'react';
import { api } from '../utils/api';
import { useToast } from '../context/ToastContext';
import { useIsMobile } from '../hooks/useIsMobile';

const STATUS = {
  queued:     { label: 'Queued',       cls: 'chip-neutral' },
  processing: { label: 'Transcribing…', cls: 'chip-accent' },
  done:       { label: 'Ready',        cls: 'chip-success' },
  failed:     { label: 'Failed',       cls: 'chip-warning' },
};

// Build a brainstorm brief from a swipe-file idea card so the AM can make
// posts in the style of a reel they liked.
function ideaToBrief(it, card = {}) {
  const lines = [`Make posts inspired by this reel (${it.title || it.url}).`];
  if (card.hook) lines.push(`Its hook: "${card.hook}".`);
  if (card.summary) lines.push(`What it does: ${card.summary}`);
  if (card.why_it_works) lines.push(`Why it works: ${card.why_it_works}`);
  if (Array.isArray(card.angles) && card.angles.length) lines.push(`Angles to adapt: ${card.angles.join('; ')}.`);
  return lines.join('\n');
}

// The name shown for a reel. A real title (Claude's label, or one the user
// typed) wins; we only fall back to the idea-card hook when the stored title is
// missing or still the scraped "Video by @handle" placeholder — so renames and
// AI titles both show, and old reels never read as "Video by …".
function displayName(it, card) {
  const t = (it.title || '').trim();
  if (t && !/^video by\b/i.test(t)) return t;
  return card?.title || card?.hook || t || it.url;
}

export default function SwipeFilePanel({ clientId, onUseAsBrief }) {
  const toast = useToast();
  const isMobile = useIsMobile();
  const [items, setItems] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [url, setUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState({}); // id → transcript expanded
  const [openCard, setOpenCard] = useState({}); // id → card expanded
  const [editing, setEditing] = useState(null); // id being renamed
  // The note field, on a phone. It is optional and used rarely, and on a
  // phone it is the difference between a one-field form and a three-row one,
  // so it waits behind a link rather than taking a row of its own.
  const [showNote, setShowNote] = useState(false);
  const [editVal, setEditVal] = useState('');
  const pollRef = useRef(null);
  // Every reel starts collapsed to a compact title row (on desktop too) so the
  // saved list stays a scannable index — click ▾ to reveal its idea card. On
  // phones the list also scrolls inside a capped box rather than growing the page.
  const cardOpen = (id) => !!openCard[id];

  async function load() {
    try { const r = await api.get(`/swipe-file/clients/${clientId}/swipe`); setItems(r.items || []); }
    catch (e) { toast(e.message, 'error'); }
    finally { setLoaded(true); }
  }
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [clientId]);

  // Poll while anything is still being worked.
  useEffect(() => {
    const pending = items.some(i => i.status === 'queued' || i.status === 'processing');
    clearInterval(pollRef.current);
    if (pending) pollRef.current = setInterval(load, 5000);
    return () => clearInterval(pollRef.current);
    /* eslint-disable-next-line */
  }, [items]);

  async function add() {
    if (!url.trim()) { toast('Paste a reel or video URL.', 'error'); return; }
    setBusy(true);
    try {
      const it = await api.post(`/swipe-file/clients/${clientId}/swipe`, { url: url.trim(), notes: notes.trim() });
      setItems(prev => [it, ...prev]);
      setUrl(''); setNotes('');
      toast('Added — transcribing in the background. You\'ll get an email when it\'s ready.', 'success');
    } catch (e) { toast(e.message, 'error'); }
    finally { setBusy(false); }
  }
  async function remove(id) {
    if (!window.confirm('Delete this saved idea?')) return;
    try { await api.delete(`/swipe-file/clients/${clientId}/swipe/${id}`); setItems(prev => prev.filter(i => i.id !== id)); }
    catch (e) { toast(e.message, 'error'); }
  }
  async function retry(id) {
    try { const it = await api.post(`/swipe-file/clients/${clientId}/swipe/${id}/retry`, {}); setItems(prev => prev.map(i => i.id === id ? it : i)); }
    catch (e) { toast(e.message, 'error'); }
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); toast('Copied.', 'success'); }
    catch { toast('Copy failed.', 'error'); }
  }
  function startRename(it, name) { setEditVal(name); setEditing(it.id); }
  async function saveTitle(id) {
    const t = editVal.trim();
    setEditing(null);
    try {
      const updated = await api.patch(`/swipe-file/clients/${clientId}/swipe/${id}`, { title: t });
      setItems(prev => prev.map(i => (i.id === id ? { ...i, ...updated } : i)));
    } catch (e) { toast(e.message, 'error'); }
  }
  function toggleCard(id) { setOpenCard(p => ({ ...p, [id]: !p[id] })); }

  if (!loaded) return <div className="text-subtle" style={{ padding: 'var(--s5)' }}>Loading…</div>;

  return (
    <div>
      {/* The explainer is a screenful on a phone, and this is the screen
          Daniel uses most on one: he has read it. It collapses to a line
          there and stays open on desktop, where it costs nothing and is
          still the first thing a new AM needs. */}
      {isMobile ? (
        <details className="callout" style={{ marginBottom: 'var(--s4)' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 700 }}>Reel → ideas</summary>
          <p className="body-sm" style={{ margin: 'var(--s2) 0 0' }}>
            Paste a reel or video URL — Corbel downloads it, transcribes it, and turns it into a reusable idea card (hook, why it works, angles to steal). Saved here and emailed back. Works with Instagram, TikTok, YouTube and more.
          </p>
        </details>
      ) : (
        <div className="callout" style={{ marginBottom: 'var(--s5)' }}>
          <strong>Reel → ideas.</strong> Paste a reel or video URL — Corbel downloads it, transcribes it, and turns it into a reusable idea card (hook, why it works, angles to steal). Saved here and emailed back. Works with Instagram, TikTok, YouTube and more.
        </div>
      )}

      {/* Three fields in a row wrap to three rows on a phone, which puts the
          button below the fold on a small handset. One field, one full-width
          button, and the note behind a link. */}
      <div className="card" style={{ marginBottom: isMobile ? 'var(--s4)' : 'var(--s5)' }}>
        {isMobile ? (
          <div className="stack stack-sm">
            <input className="input" type="url" inputMode="url" autoCapitalize="none" autoCorrect="off"
              placeholder="Paste a reel / video URL…"
              value={url} onChange={e => setUrl(e.target.value)} onKeyDown={e => e.key === 'Enter' && add()} />
            {showNote ? (
              <input className="input" autoFocus placeholder="Why you saved it"
                value={notes} onChange={e => setNotes(e.target.value)} />
            ) : (
              <button className="btn btn-ghost btn-sm" style={{ alignSelf: 'flex-start' }}
                onClick={() => setShowNote(true)}>+ Add a note</button>
            )}
            <button className="btn btn-primary" style={{ width: '100%' }} onClick={add} disabled={busy}>
              {busy ? 'Adding…' : 'Save & transcribe'}
            </button>
          </div>
        ) : (
          <div className="row" style={{ gap: 'var(--s2)', flexWrap: 'wrap' }}>
            <input className="input" style={{ flex: '3 1 320px' }} placeholder="Paste a reel / video URL…"
              value={url} onChange={e => setUrl(e.target.value)} onKeyDown={e => e.key === 'Enter' && add()} />
            <input className="input" style={{ flex: '2 1 200px' }} placeholder="Optional note (why you saved it)"
              value={notes} onChange={e => setNotes(e.target.value)} />
            <button className="btn btn-primary" onClick={add} disabled={busy}>{busy ? 'Adding…' : 'Save & transcribe'}</button>
          </div>
        )}
      </div>

      {!items.length ? (
        <p className="body-sm text-subtle">No saved reels yet — paste a URL above to capture your first idea.</p>
      ) : (
        // No capped scroll box on a phone. A 58vh pane inside a page that
        // also scrolls means a flick either moves the list or moves the page
        // depending on where your thumb landed, and you cannot tell which
        // until it has happened. The page is the scroller.
        <div className="stack stack-sm">
          <div className="body-xs text-subtle" style={{ marginBottom: 'var(--s1)' }}>
            {items.length} saved · open a reel to see its idea card
          </div>
          {items.map(it => {
            const st = STATUS[it.status] || STATUS.queued;
            const card = it.idea_card || null;
            const name = displayName(it, card);
            const label = name.length > 90 ? name.slice(0, 89) + '…' : name;
            // On a phone every row opens, because rename, open-original and
            // delete now live inside it rather than crowded into the header.
            // A queued reel has no idea card yet and would otherwise have no
            // way to be deleted.
            const canExpand = isMobile || !!(card || it.error);
            const isEditing = editing === it.id;
            return (
              <div key={it.id} className="card" style={{ padding: 'var(--s4)' }}>
                {/* Click anywhere on the header row to expand the idea card
                    (buttons, links and the rename field stop the bubble). The
                    expanded body below isn't clickable, so acting inside it
                    won't collapse the card. */}
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 'var(--s3)', alignItems: 'baseline', flexWrap: 'wrap', cursor: canExpand && !isEditing ? 'pointer' : 'default' }}
                  onClick={canExpand && !isEditing ? () => toggleCard(it.id) : undefined}>
                  <div style={{ minWidth: 0, flex: '1 1 0' }}>
                    {isEditing ? (
                      <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center' }} onClick={e => e.stopPropagation()}>
                        <input className="input" autoFocus value={editVal} style={{ flex: 1, minWidth: 0, fontWeight: 700 }}
                          onChange={e => setEditVal(e.target.value)}
                          onKeyDown={e => { if (e.key === 'Enter') saveTitle(it.id); if (e.key === 'Escape') setEditing(null); }} />
                        <button className="btn btn-primary btn-sm" onClick={() => saveTitle(it.id)}>Save</button>
                        <button className="btn btn-ghost btn-sm" onClick={() => setEditing(null)}>Cancel</button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'baseline', flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: 700, overflowWrap: 'anywhere' }} title={it.url}>{label}</span>
                        {/* Two 16px icon targets beside a wrapping title is a
                            desktop affordance. On a phone they are inside the
                            card as labelled buttons, which is also where a
                            mis-tap stops costing you a deletion. */}
                        {!isMobile && (
                          <>
                            <button className="btn btn-ghost btn-sm" title="Rename" style={{ padding: '0 var(--s1)', lineHeight: 1 }}
                              onClick={e => { e.stopPropagation(); startRename(it, name); }}>✎</button>
                            <a href={it.url} target="_blank" rel="noreferrer" title="Open original reel"
                              onClick={e => e.stopPropagation()} style={{ fontSize: 'var(--fs-caption)', color: 'var(--text)' }}>↗</a>
                          </>
                        )}
                      </div>
                    )}
                    <div className="body-xs text-subtle" style={{ marginTop: 'var(--s1)', overflowWrap: 'anywhere' }}>
                      {it.platform || 'video'}{it.notes ? ` · ${it.notes}` : ''}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s2)', flex: '0 0 auto' }} onClick={e => e.stopPropagation()}>
                    <span className={`chip ${st.cls}`} style={{ fontSize: 'var(--fs-caption)' }}>{st.label}</span>
                    {!isMobile && it.status === 'failed' && <button className="btn btn-secondary btn-sm" onClick={() => retry(it.id)}>Retry</button>}
                    {!isMobile && <button className="btn btn-ghost btn-sm" onClick={() => remove(it.id)} title="Delete">✕</button>}
                    {canExpand && (
                      <button className="btn btn-ghost btn-sm" aria-expanded={cardOpen(it.id)}
                        onClick={() => toggleCard(it.id)}
                        title={cardOpen(it.id) ? 'Hide idea card' : 'Show idea card'}>
                        {cardOpen(it.id) ? '▴' : '▾'}
                      </button>
                    )}
                  </div>
                </div>

                {/* What you can do with this reel, on a phone: full-size,
                    labelled, and inside the card you deliberately opened.
                    Delete sits last and apart from the rest. */}
                {isMobile && cardOpen(it.id) && !isEditing && (
                  <div style={{ display: 'flex', gap: 'var(--s2)', flexWrap: 'wrap', marginTop: 'var(--s3)' }}>
                    <a className="btn btn-secondary btn-sm" href={it.url} target="_blank" rel="noreferrer">Open reel ↗</a>
                    <button className="btn btn-secondary btn-sm" onClick={() => startRename(it, name)}>Rename</button>
                    {it.status === 'failed' && <button className="btn btn-secondary btn-sm" onClick={() => retry(it.id)}>Retry</button>}
                    <button className="btn btn-ghost btn-sm" style={{ marginLeft: 'auto', color: 'var(--negative)' }}
                      onClick={() => remove(it.id)}>Delete</button>
                  </div>
                )}

                {cardOpen(it.id) && it.status === 'failed' && it.error && (
                  <div className="callout callout-warning" style={{ marginTop: 'var(--s3)', fontSize: 'var(--fs-body)' }}>{it.error}</div>
                )}

                {cardOpen(it.id) && card && (
                  <div style={{ marginTop: 'var(--s3)', padding: 'var(--s3) var(--s4)', background: 'var(--surface-sunken)', borderRadius: 'var(--r-sm)' }}>
                    {card.hook && <p className="body-sm" style={{ margin: '0 0 var(--s2)' }}><strong>Hook:</strong> {card.hook}</p>}
                    {card.summary && <p className="body-sm" style={{ margin: '0 0 var(--s2)' }}><strong>Summary:</strong> {card.summary}</p>}
                    {card.why_it_works && <p className="body-sm" style={{ margin: '0 0 var(--s2)' }}><strong>Why it works:</strong> {card.why_it_works}</p>}
                    {card.format && <p className="body-sm" style={{ margin: '0 0 var(--s2)' }}><strong>Format:</strong> {card.format}</p>}
                    {Array.isArray(card.angles) && card.angles.length > 0 && (
                      <div style={{ margin: 'var(--s2) 0' }}>
                        <div className="body-sm"><strong>Angles to steal:</strong></div>
                        <ul style={{ margin: 'var(--s1) 0 0', paddingLeft: 'var(--s5)' }}>{card.angles.map((a, i) => <li key={i} className="body-sm">{a}</li>)}</ul>
                      </div>
                    )}
                    {Array.isArray(card.tags) && card.tags.length > 0 && (
                      <div style={{ marginTop: 'var(--s2)', display: 'flex', gap: 'var(--s2)', flexWrap: 'wrap' }}>
                        {card.tags.map((t, i) => <span key={i} className="chip chip-outline" style={{ fontSize: 'var(--fs-caption)' }}>{t}</span>)}
                      </div>
                    )}
                    {onUseAsBrief && (
                      <button className="btn btn-primary btn-sm" style={{ marginTop: 'var(--s3)' }}
                        onClick={() => onUseAsBrief(ideaToBrief(it, card))}>
                        ✦ Use as brief</button>
                    )}
                  </div>
                )}

                {cardOpen(it.id) && it.transcript && (
                  <div style={{ marginTop: 'var(--s3)' }}>
                    <button className="btn btn-ghost btn-sm" onClick={() => setOpen(p => ({ ...p, [it.id]: !p[it.id] }))}>
                      {open[it.id] ? '▴ Hide transcript' : '▾ Transcript'}
                    </button>
                    <button className="btn btn-ghost btn-sm" onClick={() => copy(it.transcript)}>Copy transcript</button>
                    {open[it.id] && (
                      <div className="body-sm" style={{ marginTop: 'var(--s2)', whiteSpace: 'pre-wrap', color: 'var(--text-muted)', maxHeight: 260, overflow: 'auto' }}>{it.transcript}</div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
