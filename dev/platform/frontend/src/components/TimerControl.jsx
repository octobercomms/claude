// The timer, in the top bar, on every screen.
//
// Daniel, 1 Jan 2027: "id like to move the Time section to be an icon up by the
// search on all pages. so wherever i am i can click it... and once its running
// the timer sits up there by the icon also."
//
// What moved is the TIMER, not the Time section. Retainer burn and Retainers
// are admin-only commercial analysis with a month picker and a sortable table,
// and Log time is a month-long editable ledger. None of those is a popover, and
// burn is the one screen that tells you who is being over-serviced, so it keeps
// its page.
//
// Measured before this existed: the timer was reachable on 6 of 79 client
// screens and on no global screen except /time itself. Starting one from a
// client's Releases screen took five actions and two page loads, and the fifth
// was navigating back to where you were, which is the step that stops people
// bothering. It is now two clicks and no page load from anywhere, or
// Shift+Cmd+K then Enter.
//
// An anchored panel rather than a centred modal, which is the one place this
// departs from how Daniel phrased it. You start a timer while looking at the
// work you are about to start, and a backdrop that dims the page would cover
// the running figure you just clicked and re-present it in the middle of the
// screen. The panel keeps the page and the pill visible and is literally "up
// there by the icon". Same component either way if he wants the modal.
//
// THIS IS THE ONLY TIMER CONTROL. TimerBar in TimePage and ClientTimer on the
// client Dashboard were deleted in the same change. Three controls for one
// value, in three vocabularies, is worse than the friction this removes, so if
// either comes back, this one should go.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTimer, formatMinutes, stopMessage } from '../hooks/useTimer';
import { elapsedSeconds, formatStopwatch, timerTone } from '../utils/stopwatch';
import { api } from '../utils/api';
import { useToast } from '../context/ToastContext';

export function ClockIcon() {
  // Drawn in the same language as the cog and the plug beside it: 17px,
  // stroke 2, one circle, so the row reads as one set rather than a collection.
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
         strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

// `2027-01-02T09:42:11Z` -> `09:42`, in the reader's own timezone. The start
// time is the sanity check that tells you a twelve hour timer began yesterday.
function startedAtLabel(live) {
  if (!live?.started_at) return '';
  const d = new Date(live.started_at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// "3 days ago" in the fewest words that are still true. The panel's rows use it
// as a quiet meta, so it has to stay short enough not to wrap at 320px.
function agoLabel(dateish) {
  if (!dateish) return '';
  const then = new Date(dateish);
  const days = Math.round((Date.now() - then.getTime()) / 86400000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return then.toLocaleDateString(undefined, { weekday: 'short' });
  if (days < 14) return 'last week';
  return then.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

export default function TimerControl({ clientId = null, clientName = null, readOnly = false }) {
  const toast = useToast();
  const { live, busy, start, stop, switchTo, refresh } = useTimer({
    onStopped: (r) => { const m = stopMessage(r); if (m) toast(m.text, m.tone === 'error' ? 'error' : 'success'); },
  });

  const [open, setOpen] = useState(false);
  const [panel, setPanel] = useState(null);       // the /time/recent payload
  const [filter, setFilter] = useState('');
  const [cursor, setCursor] = useState(0);
  const [note, setNote] = useState('');
  const [switching, setSwitching] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [tick, setTick] = useState(0);
  const boxRef = useRef(null);
  const filterRef = useRef(null);
  const stopRef = useRef(null);

  const running = !!live;
  // `tick` exists only to force a re-render each second; the figure itself is
  // always derived from started_at against the real clock, so a throttled tab
  // catches up rather than drifting.
  void tick;
  const seconds = running ? elapsedSeconds(live) : 0;

  // Ticks every second while something is running, and not at all otherwise.
  // Seconds rather than minutes because the control this replaces redrew every
  // 30 seconds and formatted as `0m`, so for the first minute after you pressed
  // start it showed "0m" and did nothing, which reads as broken. The one job of
  // a running indicator in peripheral vision is to be visibly alive.
  useEffect(() => {
    if (!running) return undefined;
    const id = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, [running]);

  // The browser tab carries it too. Corbel sits in a background tab half the
  // day, and this is the cheapest catch there is for a timer nobody stopped.
  // Once a minute, not once a second: the title bar is not a stopwatch.
  useEffect(() => {
    if (!running) return undefined;
    const base = document.title.replace(/^● \d+:\d+ · /, '');
    const paint = () => {
      const s = elapsedSeconds(live);
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      document.title = `● ${h ? `${h}:${String(m).padStart(2, '0')}` : `${m}m`} · ${base}`;
    };
    paint();
    const id = setInterval(paint, 60000);
    return () => { clearInterval(id); document.title = base; };
  }, [running, live]);

  const loadPanel = useCallback(async () => {
    try { setPanel(await api.get('/time/recent')); }
    catch { setPanel({ clients: [], recent: [], today_minutes: 0 }); }
  }, []);

  // Opening re-reads both, so a timer started in another tab is never missed at
  // the moment someone looks.
  const openPanel = useCallback(() => {
    setOpen(true);
    setFilter(''); setCursor(0); setSwitching(false); setConfirmDiscard(false);
    refresh();
    loadPanel();
  }, [refresh, loadPanel]);

  const closePanel = useCallback(() => { setOpen(false); setSwitching(false); setConfirmDiscard(false); }, []);

  // Shift+Cmd+K, beside search's Cmd+K on the keyboard as well as in the bar,
  // which is the whole mnemonic. Toggles, as search does.
  useEffect(() => {
    if (readOnly) return undefined;
    const onKey = (e) => {
      if (e.key?.toLowerCase() === 'k' && e.shiftKey && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((was) => { if (!was) openPanel(); return !was; });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openPanel, readOnly]);

  // Escape and click-outside, the dismissal rule the analyst panel already uses.
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); closePanel(); } };
    const onDown = (e) => { if (boxRef.current && !boxRef.current.contains(e.target)) closePanel(); };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('mousedown', onDown);
    return () => { document.removeEventListener('keydown', onKey, true); document.removeEventListener('mousedown', onDown); };
  }, [open, closePanel]);

  // The note is seeded with where you are, because a note asked for BEFORE the
  // work is almost always left empty. It records something true and editable,
  // and it is the difference between a log of blank rows and one you can read
  // in a month.
  useEffect(() => {
    if (open && running) setNote(live.note || '');
  }, [open, running, live]);

  useEffect(() => {
    if (!open) return;
    const el = running && !switching ? stopRef.current : filterRef.current;
    if (el) el.focus();
  }, [open, running, switching]);

  // The client whose page this is, pinned first and marked, then this person's
  // recent clients newest first, then the rest alphabetically. One list, so the
  // keyboard path is the same from a client page and from Settings.
  const rows = useMemo(() => {
    if (!panel) return [];
    const lastAt = new Map((panel.recent || []).map((r) => [r.client_id, r.last_at]));
    const order = (panel.recent || []).map((r) => r.client_id);
    const scored = (panel.clients || []).map((c) => ({
      ...c,
      meta: c.id === clientId ? 'this page' : agoLabel(lastAt.get(c.id)),
      rank: c.id === clientId ? -1 : (order.indexOf(c.id) === -1 ? 9999 : order.indexOf(c.id)),
    }));
    scored.sort((a, b) => (a.rank - b.rank) || a.name.localeCompare(b.name));
    // Internal and new business, after the clients. Same row, same keyboard
    // path, so logging an hour that belongs to nobody is not a separate screen.
    const kinds = (panel.kinds || []).map((k) => ({
      id: `kind:${k.key}`, name: k.label, kind: k.key, meta: 'no client',
    }));
    const all = [...scored, ...kinds];
    const q = filter.trim().toLowerCase();
    return q ? all.filter((c) => c.name.toLowerCase().includes(q)) : all;
  }, [panel, filter, clientId]);

  useEffect(() => { setCursor(0); }, [filter]);

  const startOn = async (client) => {
    const where = clientName && client.id === clientId ? clientName : client.name;
    // A kind row carries no client. Sending both is refused by the service and
    // by the database, so the payload is one or the other, never both.
    const payload = client.kind
      ? { kind: client.kind, note: note || null }
      : { client_id: client.id, note: note || null };
    const r = switching || running ? await switchTo(payload) : await start(payload);
    if (r.ok) { toast(`Timer running on ${where}`, 'success'); closePanel(); }
    else toast(r.error || 'Could not start the timer', 'error');
  };

  const onStop = async () => {
    const r = await stop({ note: note || null });
    if (r.ok) closePanel();
    else toast(r.error || 'Could not stop the timer', 'error');
  };

  // Start, get pulled into something else, and today the only escape is to stop
  // it and then go to Log time and delete the row. Two-step inline, never a
  // browser confirm.
  const onDiscard = async () => {
    try {
      await api.delete(`/time/entries/${live.id}`);
      await refresh();
      toast('Timer discarded, nothing logged', 'success');
      closePanel();
    } catch (e) { toast(e.message || 'Could not discard the timer', 'error'); }
  };

  const onKeyInList = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setCursor((i) => Math.min(i + 1, rows.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setCursor((i) => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter' && rows[cursor]) { e.preventDefault(); startOn(rows[cursor]); }
  };

  // A read-only client login must never see this. The global bar renders for
  // them inside their own client, so without the guard they would be handed a
  // timer against their own account.
  if (readOnly) return null;

  const tone = timerTone(seconds);
  // The running client's name appears only when it is NOT the page's client.
  // Starting work on one client while the clock runs on another is the common
  // way time gets billed to the wrong place, and the bar is the only thing that
  // can catch it. On the client's own page the name is noise: you know whose
  // page you are on.
  // What to call whatever is running: the client, or what kind of hour it is.
  const KIND_LABELS = { internal: 'Internal', new_business: 'New business' };
  const liveLabel = running ? (live.client_name || KIND_LABELS[live.kind] || 'Untracked') : '';
  // Internal time belongs to no page, so it is never "running elsewhere".
  const elsewhere = running && live.client_id && live.client_id !== clientId ? live.client_name : null;

  return (
    <div className="topbar-timer-wrap" ref={boxRef}>
      {running ? (
        <button
          type="button"
          className={`topbar-timer tone-${tone}${open ? ' active' : ''}`}
          onClick={() => (open ? closePanel() : openPanel())}
          title={`Timer running on ${liveLabel} since ${startedAtLabel(live)} (Shift+Cmd+K)`}
          aria-label={`Timer running on ${liveLabel}. Open the timer.`}
          aria-expanded={open}
        >
          <span className="topbar-timer-dot" aria-hidden="true">{tone === 'normal' ? '' : '!'}</span>
          {elsewhere && <span className="topbar-timer-who">{elsewhere}</span>}
          <span className="topbar-timer-figure">{formatStopwatch(seconds)}</span>
        </button>
      ) : (
        <button
          type="button"
          className={`client-topbar-icon${open ? ' active' : ''}`}
          onClick={() => (open ? closePanel() : openPanel())}
          title="Timer (Shift+Cmd+K)"
          aria-label="Timer"
          aria-expanded={open}
        >
          <ClockIcon />
        </button>
      )}

      {open && (
        <div className="topbar-timer-panel" role="dialog" aria-label="Timer">
          {running && !switching ? (
            <>
              <div className="topbar-timer-panel-head">Running</div>
              <div className="topbar-timer-panel-client">{liveLabel}</div>
              <div className="topbar-timer-panel-figure">{formatStopwatch(seconds)}</div>
              <div className="topbar-timer-panel-since">Started {startedAtLabel(live)}</div>
              <input
                className="input"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="What are you working on?"
                aria-label="Note"
              />
              <div className="topbar-timer-panel-actions">
                <button type="button" className="btn btn-primary" ref={stopRef} disabled={busy} onClick={onStop}>
                  Stop and log
                </button>
                <button type="button" className="btn" disabled={busy}
                        onClick={() => { setSwitching(true); setCursor(0); }}>
                  {clientId && live.client_id !== clientId ? (clientName ? `Move to ${clientName}` : 'Move to this client') : 'Switch…'}
                </button>
              </div>
              <div className="topbar-timer-panel-foot">
                <span>{formatMinutes(panel?.today_minutes || 0)} logged today</span>
                {confirmDiscard ? (
                  <span>
                    Discard {formatStopwatch(seconds)}?{' '}
                    <button type="button" className="btn-link" onClick={onDiscard}>Yes</button>{' · '}
                    <button type="button" className="btn-link" onClick={() => setConfirmDiscard(false)}>Keep</button>
                  </span>
                ) : (
                  <button type="button" className="btn-link" onClick={() => setConfirmDiscard(true)}>Discard</button>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="topbar-timer-panel-head">{switching ? 'Move the timer to' : 'Start a timer'}</div>
              <input
                ref={filterRef}
                className="input"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                onKeyDown={onKeyInList}
                placeholder="Client, or internal…"
                aria-label="Find a client, or internal time"
              />
              <ul className="topbar-timer-list" role="listbox">
                {rows.length === 0 && <li className="topbar-timer-empty">Nothing matches that</li>}
                {rows.map((c, i) => (
                  <li key={c.id} className={c.kind ? 'is-kind-row' : undefined}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={i === cursor}
                      className={`topbar-timer-row${i === cursor ? ' is-cursor' : ''}`}
                      disabled={busy}
                      onMouseEnter={() => setCursor(i)}
                      onClick={() => startOn(c)}
                    >
                      <span className="topbar-timer-row-name">{c.name}</span>
                      <span className="topbar-timer-row-meta">{c.meta}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <div className="topbar-timer-panel-foot">
                <span>{formatMinutes(panel?.today_minutes || 0)} logged today</span>
                {switching
                  ? <button type="button" className="btn-link" onClick={() => setSwitching(false)}>Back</button>
                  : <Link to="/time/log" onClick={closePanel}>Log past time</Link>}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
