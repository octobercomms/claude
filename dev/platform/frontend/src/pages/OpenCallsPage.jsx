import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api } from '../utils/api';
import { useToast } from '../context/ToastContext';
import { useScreen } from '../hooks/useScreen';
import useDocumentTitle from '../hooks/useDocumentTitle';
import ListDetail from '../components/shells/ListDetail';

// Open calls — the Opportunity Radar's working surface.
//
// The module exists because RIBA announced an Architecture in India showcase,
// Studio Saar was not in it, and the open call reached a membership inbox
// nobody was reading. So the screens answer one question daily ("what arrived,
// and who should enter it?") and one weekly ("is anything passing us by?").
//
// Rules the design pass set, and what the layout is for:
//
//   1. The stored reason gets its own line. A score tells you nothing you can
//      act on; the sentence saying why this client qualifies is the product.
//      There is no score pill anywhere, because a coloured score invites
//      deciding by colour, which is what the written reason prevents.
//   2. Declining is cheaper than entering. Entering costs a person a day and
//      switches on three reminder emails, so it lives beside the reason and the
//      published eligibility. Declining costs nothing and is one click from the
//      row, with six seconds to undo, because expensive declines are how
//      everything stays at "new" for ever.
//   3. A count and the rows beneath it are in the same unit, always, and the
//      label says which unit. The first build counted "Closing soon" per match
//      and filtered per call, so a chip read (4) above one row.
//   4. Every degraded state has a route out: an unknown call says so, a
//      selection the filter excludes can be reached or dismissed, and "no owner
//      set" is a link to the form that sets one.
//
// Keyboard: j/k to move, Enter to open, e to mark entering, d to decline, u to
// undo, ? for the list. Copied from VideoBatchReviewPage, which is Corbel's other
// twenty-at-a-time triage screen and had keys before this one did. Two triage
// screens in one app with different keys is worse than either choice.
export default function OpenCallsPage() {
  const [screen] = useScreen('opencalls');
  useDocumentTitle('Open calls');

  const title = screen === 'week' ? 'This week'
    : screen === 'clients' ? 'Clients & owners'
      : screen === 'sources' ? 'Sources' : 'Radar';

  return (
    <div className="stack">
      <div>
        <div className="kicker"><span className="pip" />Open calls</div>
        <h1 className="h1 mt-2">{title}</h1>
      </div>

      {screen === 'radar' && <Radar />}
      {screen === 'week' && <ThisWeek />}
      {screen === 'clients' && <ClientsAndOwners />}
      {screen === 'sources' && <Sources />}
    </div>
  );
}

/* ─── shared reading of a deadline ─────────────────────────────────────────── */

// 14 and 3, the two thresholds the chase itself fires on. The engine had three
// numbers for one idea at one point (7 in the digest, 14 in the summary,
// 30/14/3 in the chase), which is how a screen and an email end up disagreeing
// about what is urgent.
function daysUntil(deadline) {
  if (!deadline) return null;
  const d = new Date(deadline);
  if (isNaN(d)) return null;
  const a = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const now = new Date();
  const b = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((a - b) / 86400000);
}

const DATE = { day: 'numeric', month: 'short', year: 'numeric' };
const shortDate = (v) => (v ? new Date(v).toLocaleDateString('en-GB', DATE) : '');

// Both forms, always. A relative count with no date cannot be checked against a
// calendar, and a date alone asks a person to count days in their head while
// triaging twenty items.
function Deadline({ deadline, flagged }) {
  const days = daysUntil(deadline);
  if (!deadline) {
    return (
      <span style={{ color: 'var(--warning)', fontSize: 'var(--fs-caption)', fontWeight: 600 }}>
        No deadline stated
      </span>
    );
  }
  const colour = days == null ? 'var(--text-muted)'
    : days < 0 ? 'var(--text-subtle)'
      : days <= 3 ? 'var(--negative)'
        : days <= 14 ? 'var(--warning)' : 'var(--text-muted)';
  const weight = days != null && days <= 14 && days >= 0 ? 700 : 400;
  return (
    <span style={{ textAlign: 'right', display: 'inline-block' }}>
      <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--text)' }}>{shortDate(deadline)}</span>
      <br />
      <span className="num-tabular" style={{ fontSize: 'var(--fs-caption)', color: colour, fontWeight: weight }}>
        {days < 0 ? `closed ${Math.abs(days)}d ago` : days === 0 ? 'closes today' : `${days} day${days === 1 ? '' : 's'}`}
      </span>
      {flagged && (
        <>
          <br />
          <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--warning)' }}>deadline unread</span>
        </>
      )}
    </span>
  );
}

// Three different facts, never collapsed into one. A null fee is not free.
function fee(amount, currency) {
  if (amount == null) return 'Fee not stated';
  if (Number(amount) === 0) return 'Free';
  return `${currency ? `${currency} ` : ''}${Number(amount).toLocaleString('en-GB')}`;
}

// Fees are totalled per currency and never converted. A single number across
// GBP and EUR is a fiction, and this module reports what bodies quote.
function feeTotals(rows) {
  const by = new Map();
  for (const r of rows) {
    const amt = Number(r.entry_fee);
    if (!r.entry_fee || !amt) continue;
    const cur = r.currency || '—';
    by.set(cur, (by.get(cur) || 0) + amt);
  }
  return [...by.entries()].map(([cur, amt]) => `${cur} ${amt.toLocaleString('en-GB')}`);
}

const STATUS_CHIP = {
  new: 'chip-neutral',
  reviewed: 'chip-neutral',
  entering: 'chip-warning',
  entered: 'chip-success',
  declined: 'chip-neutral',
  missed: 'chip-danger',
  awaiting_outcome: 'chip-warning',
  closed_before_seen: 'chip-neutral',
  not_pursued: 'chip-neutral',
};
const STATUS_WORD = {
  awaiting_outcome: 'result needed',
  closed_before_seen: 'closed before we saw it',
  not_pursued: 'below the line, not pursued',
};
const statusLabel = (s) => STATUS_WORD[s] || String(s || '').replace(/_/g, ' ');

function StatusChip({ status }) {
  if (!status) return null;
  return <span className={`chip ${STATUS_CHIP[status] || 'chip-neutral'}`}>{statusLabel(status)}</span>;
}

// A decision is terminal unless a person can take it back. These are the words
// the sweep or a person set that nothing would otherwise return to `new`.
const DECIDED = ['declined', 'entered', 'missed', 'not_pursued'];

/* ─── Radar: the daily triage ──────────────────────────────────────────────── */

// Four primary filters. Two are properties of the call and counted per call;
// two are properties of the (call, client) pair and counted per decision. The
// label says which, because "(4)" over one row is not honest.
const FILTERS = [
  { key: 'decide', label: 'Needs a decision', unit: 'match' },
  { key: 'entering', label: 'Entering', unit: 'match' },
  { key: 'soon', label: 'Closing soon', unit: 'call' },
  { key: 'person', label: 'Needs a person', unit: 'call' },
];
const LONG_TAIL = [
  { key: 'near', label: 'Near misses' },
  { key: 'declined', label: 'Declined' },
  { key: 'entered', label: 'Entered' },
  { key: 'result', label: 'Result needed' },
  { key: 'missed', label: 'Missed' },
  { key: 'notpursued', label: 'Below the line' },
  { key: 'all', label: 'Everything' },
];

function Radar() {
  const toast = useToast();
  const location = useLocation();
  const navigate = useNavigate();

  const [rows, setRows] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [summary, setSummary] = useState(null);
  const [settings, setSettings] = useState(null);
  const [clients, setClients] = useState([]);
  const [filter, setFilter] = useState('decide');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [keyHelp, setKeyHelp] = useState(false);
  const [undo, setUndo] = useState(null);
  const [say, setSay] = useState('');
  const undoTimer = useRef(null);

  // Selection and the client filter both live in the URL. The selection so the
  // alert email can open one item with the list still round it; the client so a
  // per-client radar is linkable, which nav/sections.js already promises as
  // `?client=<id>` and the first build did not deliver.
  const params = new URLSearchParams(location.search);
  const selected = params.get('call') || null;
  const clientFilter = params.get('client') || '';

  const setParam = useCallback((k, v) => {
    const p = new URLSearchParams(location.search);
    if (v) p.set(k, v); else p.delete(k);
    navigate({ pathname: location.pathname, search: p.toString() ? `?${p}` : '' }, { replace: true });
  }, [location.search, location.pathname, navigate]);

  const select = useCallback((id) => setParam('call', id), [setParam]);

  // `quiet` refetches without the loading flag. A decision on item nine of
  // twenty used to replace the list with "Reading…", losing the scroll position
  // and your place in the list, twenty times over.
  const load = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) setLoading(true);
    try {
      const [list, sum, set] = await Promise.all([
        api.get('/opportunities?limit=800'),
        api.get('/opportunities/status/summary'),
        api.get('/opportunities/settings/current'),
      ]);
      setRows(list.opportunities || []);
      setHasMore(!!list.has_more);
      setSummary(sum);
      setSettings(set.settings);
    } catch (e) { toast(`Could not load open calls: ${e.message}`, 'error'); }
    setLoading(false);
    // eslint-disable-next-line
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    api.get('/clients').then(setClients).catch(() => { /* the client filter is a convenience */ });
  }, []);
  useEffect(() => () => clearTimeout(undoTimer.current), []);

  const threshold = Number(settings?.match_threshold ?? 0.6);

  // One row per (opportunity, client) pair comes back; the list groups them, so
  // the same RIBA call does not appear four times with no explanation.
  const groups = useMemo(() => {
    const by = new Map();
    for (const r of rows) {
      const g = by.get(r.id) || { ...r, matches: [] };
      if (r.match_id) {
        g.matches.push({
          match_id: r.match_id, client_id: r.client_id, client_name: r.client_name,
          match_score: r.match_score, match_reason: r.match_reason,
          status: r.match_status, outcome: r.outcome,
        });
      }
      by.set(r.id, g);
    }
    for (const g of by.values()) g.matches.sort((a, b) => (b.match_score || 0) - (a.match_score || 0));
    return [...by.values()];
  }, [rows]);

  // Needs a person: Corbel could not read a deadline, or has not read the page at
  // all. The unextracted case used to be in no filter but "Everything", so the
  // item Corbel understood least was the one it hid best.
  const needsPerson = (g) => !g.extracted_at || g.needs_manual_check || (!g.deadline && !!g.extracted_at);

  // Counted in the unit each filter selects in, which is the only way a chip
  // and the rows under it can agree.
  const counts = useMemo(() => {
    const c = { decide: 0, entering: 0, soon: 0, person: 0, decideCalls: 0 };
    for (const g of groups) {
      if (clientFilter && !g.matches.some(m => m.client_id === clientFilter)) continue;
      const days = daysUntil(g.deadline);
      const live = days == null || days >= 0;
      if (needsPerson(g)) c.person += 1;
      if (days != null && days >= 0 && days <= 14
          && g.matches.some(m => !['declined', 'missed', 'not_pursued'].includes(m.status))) c.soon += 1;
      let decidable = 0;
      for (const m of g.matches) {
        if (m.status === 'new' && Number(m.match_score) >= threshold && live) decidable += 1;
        if (m.status === 'entering') c.entering += 1;
      }
      c.decide += decidable;
      if (decidable) c.decideCalls += 1;
    }
    return c;
  }, [groups, threshold, clientFilter]);

  // Which of an opportunity's client matches the active filter is about. Kept
  // beside the list filter deliberately: when the two disagree, the chip counts
  // one thing and the rows offer another.
  const relevant = useMemo(() => {
    switch (filter) {
      case 'decide': return m => m.status === 'new' && Number(m.match_score) >= threshold;
      case 'entering': return m => m.status === 'entering';
      case 'near': return m => m.status === 'new' && m.match_score != null && Number(m.match_score) < threshold;
      case 'declined': return m => m.status === 'declined';
      case 'entered': return m => m.status === 'entered';
      case 'result': return m => m.status === 'awaiting_outcome';
      case 'missed': return m => m.status === 'missed';
      case 'notpursued': return m => m.status === 'not_pursued';
      default: return () => true;
    }
  }, [filter, threshold]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return groups.filter((g) => {
      if (clientFilter && !g.matches.some(m => m.client_id === clientFilter)) return false;
      if (q && !`${g.title || ''} ${g.issuing_body || ''}`.toLowerCase().includes(q)) return false;
      const days = daysUntil(g.deadline);
      const live = days == null || days >= 0;
      const has = (fn) => g.matches.some(fn);
      switch (filter) {
        case 'decide': return live && has(m => m.status === 'new' && Number(m.match_score) >= threshold);
        case 'entering': return has(m => m.status === 'entering');
        case 'soon': return days != null && days >= 0 && days <= 14
          && has(m => !['declined', 'missed', 'not_pursued'].includes(m.status));
        case 'person': return needsPerson(g);
        case 'near': return live && has(m => m.status === 'new' && m.match_score != null && Number(m.match_score) < threshold);
        case 'declined': return has(m => m.status === 'declined');
        case 'entered': return has(m => m.status === 'entered');
        case 'result': return has(m => m.status === 'awaiting_outcome');
        case 'missed': return has(m => m.status === 'missed') || g.opportunity_status === 'missed';
        case 'notpursued': return has(m => m.status === 'not_pursued') || g.opportunity_status === 'not_pursued';
        default: return true;
      }
    }).sort((a, b) => {
      // Nulls first. An item with no readable deadline is the one most likely
      // to be lost, which is the whole reason the flag exists; sorting it to
      // the bottom is how it gets lost again.
      if (!a.deadline && b.deadline) return -1;
      if (a.deadline && !b.deadline) return 1;
      if (a.deadline !== b.deadline) return new Date(a.deadline) - new Date(b.deadline);
      return (b.matches[0]?.match_score || 0) - (a.matches[0]?.match_score || 0);
    });
  }, [groups, filter, clientFilter, query, threshold]);

  // A selection the filter excludes. The first build showed the detail pane
  // with nothing in the list pointing at it and no way to clear it, because
  // deselecting was only reachable from the selected row's own toggle.
  const inList = shown.some(g => g.id === selected);
  const orphan = !!selected && !inList;

  useEffect(() => { setCursor(0); }, [filter, clientFilter, query]);

  const announce = (msg) => { setSay(msg); setTimeout(() => setSay(''), 1500); };

  const decide = useCallback(async (matchId, status, { undoable = false, label = '' } = {}) => {
    setBusy(true);
    // Locally first, so a decision on a list of 800 is instant and keeps your
    // place; the server is the truth and the quiet refetch reconciles.
    setRows(rs => rs.map(r => (r.match_id === matchId ? { ...r, match_status: status } : r)));
    try {
      await api.patch(`/opportunities/matches/${matchId}`, { status });
      if (undoable) {
        clearTimeout(undoTimer.current);
        setUndo({ matchId, label });
        undoTimer.current = setTimeout(() => setUndo(null), 6000);
      } else {
        toast(`Marked ${statusLabel(status)}.`, 'success');
      }
      announce(`${label || 'Match'} marked ${statusLabel(status)}.`);
      await load({ quiet: true });
    } catch (e) {
      toast(e.message, 'error');
      await load({ quiet: true });
    }
    setBusy(false);
  }, [load, toast]);

  const undoDecision = useCallback(async () => {
    if (!undo) return;
    clearTimeout(undoTimer.current);
    const { matchId } = undo;
    setUndo(null);
    try {
      await api.patch(`/opportunities/matches/${matchId}`, { status: 'new' });
      await load({ quiet: true });
      announce('Decision undone.');
    } catch (e) { toast(e.message, 'error'); }
  }, [undo, load, toast]);

  async function setDeadline(id, date) {
    try {
      await api.patch(`/opportunities/${id}/deadline`, { deadline: date });
      await load({ quiet: true });
      toast('Deadline recorded.', 'success');
    } catch (e) { toast(e.message, 'error'); }
  }

  // Not for anybody. PATCH /:id/status takes new, reviewed or declined, exists
  // for exactly this, and nothing called it. Triage's commonest verdict on a
  // Design Museum listing is that it is for none of our clients, and that cost
  // one click per client, or was impossible on an item with no matches.
  async function declineWhole(id, title) {
    setBusy(true);
    try {
      await api.patch(`/opportunities/${id}/status`, { status: 'declined' });
      await load({ quiet: true });
      toast(`"${title}" is not for any client.`, 'success');
      announce('Marked not for any client.');
    } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  }

  async function pollNow() {
    setBusy(true);
    toast('Reading every source now. This takes a minute.', 'info');
    try { await api.post('/opportunities/poll', {}); await load({ quiet: true }); }
    catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  }

  // Keys, as on VideoBatchReviewPage. A twenty-item triage without them is
  // ninety clicks.
  const atCursor = shown[cursor] || null;
  useEffect(() => {
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) return;
      if (e.key === '?') { e.preventDefault(); setKeyHelp(v => !v); return; }
      if (e.key === 'Escape' && selected) { e.preventDefault(); select(null); return; }
      if (e.key === 'j' || e.key === 'ArrowDown') { e.preventDefault(); setCursor(c => Math.min(c + 1, shown.length - 1)); }
      else if (e.key === 'k' || e.key === 'ArrowUp') { e.preventDefault(); setCursor(c => Math.max(c - 1, 0)); }
      else if (e.key === 'Enter' && atCursor) { e.preventDefault(); select(atCursor.id); }
      else if (e.key === 'u' && undo) { e.preventDefault(); undoDecision(); }
      else if ((e.key === 'd' || e.key === 'e') && atCursor) {
        const top = atCursor.matches.filter(relevant).find(m => m.status === 'new');
        if (!top) return;
        e.preventDefault();
        if (e.key === 'd') decide(top.match_id, 'declined', { undoable: true, label: `Not for ${top.client_name}` });
        else decide(top.match_id, 'entering', { label: top.client_name });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [atCursor, shown.length, undo, relevant, decide, selected, select, undoDecision]);

  return (
    <div className="stack">
      <StandingLine summary={summary} threshold={threshold} onPoll={pollNow} busy={busy}
        clientName={clients.find(c => c.id === clientFilter)?.name} onClearClient={() => setParam('client', '')} />

      {/* A live region, so a decision taken with the keyboard is announced and
          not only coloured. */}
      <p aria-live="polite" style={{
        position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap',
      }}>{say}</p>

      <div className="filter-bar" role="group" aria-label="Filter open calls">
        {FILTERS.map(f => (
          <button
            key={f.key}
            onClick={() => setFilter(f.key)}
            aria-pressed={filter === f.key}
            className={'filter-tab' + (filter === f.key ? ' active' : '')}
          >
            {f.label}
            <span className="tab-count num-tabular">
              {counts[f.key]}{' '}
              {f.unit === 'match'
                ? (counts[f.key] === 1 ? 'client' : 'clients')
                : (counts[f.key] === 1 ? 'call' : 'calls')}
              {f.key === 'decide' && counts.decide > 1 ? ` · ${counts.decideCalls} call${counts.decideCalls === 1 ? '' : 's'}` : ''}
            </span>
          </button>
        ))}
      </div>

      {/* The long tail as one quiet line rather than a dropdown called More.
          Six filters behind an unlabelled select is where features go to die,
          and one of them was the only route to an item Corbel had not read. */}
      <p style={{ margin: 0, fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', display: 'flex', gap: 'var(--s2)', flexWrap: 'wrap', alignItems: 'baseline' }}>
        <span>Also:</span>
        {LONG_TAIL.map(t => (
          <button
            key={t.key} onClick={() => setFilter(t.key)} aria-pressed={filter === t.key}
            className="btn-link"
            style={{ fontSize: 'var(--fs-caption)', fontWeight: filter === t.key ? 700 : 400 }}
          >
            {t.label}
          </button>
        ))}
      </p>

      <div style={{ display: 'flex', gap: 'var(--s3)', flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <label style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
          Client<br />
          <select value={clientFilter} onChange={e => setParam('client', e.target.value)} style={{ fontSize: 'var(--fs-caption)' }}>
            <option value="">All clients</option>
            {/* Only clients that actually have a match. /api/clients returns
                inactive ones too, so most options used to yield "Nothing here." */}
            {clients
              .filter(c => rows.some(r => r.client_id === c.id))
              .map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
          Search<br />
          <input
            value={query} onChange={e => setQuery(e.target.value)}
            placeholder="Titles and bodies…" style={{ fontSize: 'var(--fs-caption)', minWidth: 200 }}
          />
        </label>
        <button onClick={() => setKeyHelp(v => !v)} className="btn-link" style={{ fontSize: 'var(--fs-caption)' }}>
          Keyboard shortcuts
        </button>
      </div>

      {keyHelp && (
        <div className="card" style={{ background: 'var(--surface-sunken)' }}>
          <p style={{ margin: 0, fontSize: 'var(--fs-caption)' }}>
            <strong>j</strong> / <strong>k</strong> move · <strong>Enter</strong> open ·{' '}
            <strong>e</strong> mark the top client entering · <strong>d</strong> decline the top client ·{' '}
            <strong>u</strong> undo · <strong>Esc</strong> close the pane · <strong>?</strong> this list
          </p>
        </div>
      )}

      {/* The threshold, shown where it means something. Its own place in the
          toolbar made it a spinner next to a search box that silently rewrote
          agency-wide alerting on a Tab keypress. */}
      {filter === 'near' && (
        <ThresholdControl
          threshold={threshold} settings={settings}
          onSaved={(s) => { setSettings(s); load({ quiet: true }); }}
        />
      )}

      {undo && (
        <p style={{
          margin: 0, fontSize: 'var(--fs-caption)', padding: 'var(--s2) var(--s3)',
          background: 'var(--surface-sunken)', borderRadius: 'var(--r-md)',
          display: 'flex', gap: 'var(--s3)', alignItems: 'center',
        }}>
          <span>{undo.label} recorded.</span>
          <button onClick={undoDecision} className="btn-link" style={{ fontSize: 'var(--fs-caption)', fontWeight: 700 }}>
            Undo
          </button>
        </p>
      )}

      {hasMore && (
        <p style={{ fontSize: 'var(--fs-caption)', color: 'var(--warning)', margin: 0 }}>
          More than 800 client matches exist and this list is cut. Narrow it with a client or a filter.
        </p>
      )}

      <ListDetail
        detailRight
        list={(
          <div className="stack">
            {loading && <p style={{ color: 'var(--text-subtle)' }}>Reading…</p>}

            {orphan && (
              <p style={{ margin: 0, fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
                The call you opened is not in this filter.{' '}
                <button onClick={() => setFilter('all')} className="btn-link" style={{ fontSize: 'var(--fs-caption)' }}>
                  Show it
                </button>{' '}
                ·{' '}
                <button onClick={() => select(null)} className="btn-link" style={{ fontSize: 'var(--fs-caption)' }}>
                  Close the pane
                </button>
              </p>
            )}

            {!loading && !shown.length && (
              <EmptyRadar filter={filter} counts={counts} summary={summary} threshold={threshold}
                onNear={() => setFilter('near')} onAll={() => setFilter('all')} onPoll={pollNow} />
            )}
            {!!shown.length && (
              <div className="card" style={{ padding: 0 }}>
                {shown.map((g, i) => (
                  <Band
                    key={g.id} item={g} threshold={threshold} relevant={relevant}
                    first={i === 0} selected={g.id === selected} cursored={i === cursor}
                    onSelect={() => { setCursor(i); select(g.id === selected ? null : g.id); }}
                    onDecline={(mid, name) => decide(mid, 'declined', { undoable: true, label: `Not for ${name}` })}
                    onDeclineWhole={() => declineWhole(g.id, g.title || 'this call')}
                    busy={busy}
                  />
                ))}
              </div>
            )}
          </div>
        )}
        detail={(
          <Detail
            id={selected} rows={rows} threshold={threshold} onDecide={decide}
            onDeadline={setDeadline} onClose={() => select(null)} busy={busy}
          />
        )}
      />
    </div>
  );
}

// Controlled, explicit, and it says what it does.
//
// The first version was an uncontrolled `defaultValue`, which rendered 0.6
// before settings arrived and never updated, so the box and the standing line
// disagreed on screen. Worse, it wrote on blur: focusing the field and pressing
// Tab, touching nothing, sent match_threshold 0.6 and changed what the whole
// agency gets alerted about, with no toast and no undo.
function ThresholdControl({ threshold, settings, onSaved }) {
  const toast = useToast();
  const [draft, setDraft] = useState(String(threshold));
  const [busy, setBusy] = useState(false);

  useEffect(() => { setDraft(String(threshold)); }, [threshold]);

  const dirty = draft !== '' && Number(draft) !== threshold;

  async function save() {
    const v = Number(draft);
    if (!(v > 0 && v <= 1)) { toast('The threshold is a score between 0 and 1.', 'error'); return; }
    setBusy(true);
    try {
      const r = await api.patch('/opportunities/settings/current', { match_threshold: v });
      onSaved(r.settings);
      toast(`Matching now alerts at ${v}. Nothing already sent is re-sent.`, 'success');
    } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  }

  return (
    <div className="card" style={{ background: 'var(--surface-sunken)' }}>
      <label style={{ fontSize: 'var(--fs-caption)', fontWeight: 600 }}>
        Alert threshold
        <input
          type="number" min="0.05" max="1" step="0.05" value={draft}
          onChange={e => setDraft(e.target.value)}
          className="num-tabular"
          style={{ width: 80, marginLeft: 'var(--s2)', fontSize: 'var(--fs-caption)' }}
        />
      </label>
      <button onClick={save} disabled={busy || !dirty} className="btn-primary" style={{ marginLeft: 'var(--s2)' }}>
        {dirty ? 'Save the threshold' : 'Saved'}
      </button>
      <p style={{ margin: 'var(--s2) 0 0', fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
        Currently {threshold}. This changes what the next nightly run alerts on, and what counts as a
        miss when a deadline passes. Nothing already sent is sent again, and nothing already decided
        is re-scored. Lower it to surface the near misses below.
      </p>
      {settings?.shared_recipients?.length ? (
        <p style={{ margin: 'var(--s1) 0 0', fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
          Alerts go to the account lead for each client, plus {settings.shared_recipients.join(', ')}.
        </p>
      ) : null}
    </div>
  );
}

// One line of standing, above everything. Not tiles: six counts at the top of a
// triage screen push the first undecided item below the fold, and the counts
// that matter are already on the filters. This line carries the one thing
// nothing else can tell you, which is whether the radar is actually running.
function StandingLine({ summary, threshold, onPoll, busy, clientName, onClearClient }) {
  const s = summary?.sources;
  const last = s?.last_checked ? new Date(s.last_checked) : null;
  const stale = last ? (Date.now() - last.getTime()) > 48 * 3600 * 1000 : true;
  const gaps = summary?.uncovered_clients?.length || 0;
  const unread = Number(summary?.pending_extraction || 0);

  return (
    <p style={{
      margin: 0, fontSize: 'var(--fs-caption)',
      color: stale ? 'var(--negative)' : 'var(--text-subtle)',
      display: 'flex', gap: 'var(--s2)', alignItems: 'center', flexWrap: 'wrap',
    }}>
      {!summary ? 'Checking the radar…' : stale ? (
        <strong>
          {last ? `Not read since ${shortDate(last)}. The poller may have stopped.` : 'Nothing read yet. The first read runs at 07:10.'}
        </strong>
      ) : (
        <>
          <span>{s.active} of {s.total} sources · last read {last.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span>
          {!!s.unhappy && <span style={{ color: 'var(--warning)' }}>· {s.unhappy} under-reporting</span>}
          {!!gaps && <span style={{ color: 'var(--warning)' }}>· {gaps} client{gaps === 1 ? '' : 's'} not covered</span>}
          {!!unread && <span style={{ color: 'var(--warning)' }}>· {unread} not read yet</span>}
          {!s.unhappy && !gaps && !unread && <span>· all reporting</span>}
          <span>· matching at {threshold}</span>
        </>
      )}
      {clientName && (
        <span>
          · showing <strong>{clientName}</strong> only{' '}
          <button onClick={onClearClient} className="btn-link" style={{ fontSize: 'var(--fs-caption)' }}>
            show all
          </button>
        </span>
      )}
      <button onClick={onPoll} disabled={busy} className="btn-link" style={{ fontSize: 'var(--fs-caption)' }}>
        Run a poll now
      </button>
    </p>
  );
}

// The row. Two lines for the opportunity, then one indented line per matched
// client carrying the stored reason, which is the whole point of the screen.
function Band({ item, threshold, relevant, first, selected, cursored, onSelect, onDecline, onDeclineWhole, busy }) {
  const flagged = item.needs_manual_check || (!item.deadline && !!item.extracted_at);
  const unread = !item.extracted_at;

  // A band shows the clients the active filter is about and counts the rest on
  // one line. Showing every match on every row put two live decision buttons
  // under a chip that said one decision was waiting, and the second was a
  // client Corbel had already scored below the line.
  const shownMatches = item.matches.filter(relevant);
  const hidden = item.matches.length - shownMatches.length;

  return (
    <div
      style={{
        borderTop: first ? 'none' : '1px solid var(--card-border)',
        borderLeft: cursored ? '3px solid var(--accent)' : flagged ? '3px solid var(--warning)' : '3px solid transparent',
        background: selected ? 'var(--surface-sunken)' : 'transparent',
        padding: 'var(--s3)',
      }}
    >
      <div style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'flex-start' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <button onClick={onSelect} className="row-trigger" style={{ fontSize: '14px', fontWeight: 600 }}>
            {item.title || 'Untitled'}
          </button>
          <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', marginTop: 2 }}>
            {item.issuing_body || 'Unknown body'}
            {item.type && ` · ${statusLabel(item.type)}`}
            {` · ${fee(item.entry_fee, item.currency)}`}
          </div>
          <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center', marginTop: 'var(--s1)', flexWrap: 'wrap' }}>
            {unread && <span className="chip chip-warning">Not read yet</span>}
            {flagged && !unread && <span className="chip chip-warning">Deadline unread</span>}
            {item.opportunity_status === 'declined' && <span className="chip chip-neutral">Not for any client</span>}
            {!DECIDED.includes(item.opportunity_status) && (
              <button onClick={onDeclineWhole} disabled={busy} className="btn-link" style={{ fontSize: 'var(--fs-caption)' }}>
                Not for anybody
              </button>
            )}
          </div>
        </div>
        <Deadline deadline={item.deadline} flagged={flagged && !!item.deadline} />
      </div>

      {!unread && !!hidden && (
        <button onClick={onSelect} className="btn-link"
          style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', paddingLeft: 'var(--s4)', marginTop: 'var(--s2)' }}>
          {hidden} other client{hidden === 1 ? '' : 's'} scored against this
        </button>
      )}

      {!unread && shownMatches.map(m => (
        <div key={m.match_id} style={{ display: 'flex', gap: 'var(--s3)', marginTop: 'var(--s3)', paddingLeft: 'var(--s4)' }}>
          <div style={{ minWidth: 140 }}>
            <div style={{ fontSize: 'var(--fs-caption)', fontWeight: 600 }}>{m.client_name}</div>
            <div className="num-tabular" style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
              {m.match_score != null ? Number(m.match_score).toFixed(2) : 'not scored'}
              {m.match_score != null && Number(m.match_score) < threshold && ' · below the line'}
            </div>
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <p style={{
              margin: 0, fontSize: '13px', color: 'var(--text)',
              display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden',
            }}>
              {m.match_reason || 'No reason recorded.'}
            </p>
            <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center', marginTop: 'var(--s1)' }}>
              <StatusChip status={m.status} />
              {m.status === 'new' && (
                <button onClick={() => onDecline(m.match_id, m.client_name)} disabled={busy} className="btn-link"
                  style={{ fontSize: 'var(--fs-caption)' }}>
                  Not for them
                </button>
              )}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

// The empty states carry the product's promise, so each names a number and
// offers a route onward. "Nothing new today" with no figures reads as broken.
function EmptyRadar({ filter, counts, summary, threshold, onNear, onAll, onPoll }) {
  const c = summary?.counts;
  if (filter === 'decide') {
    return (
      <div className="empty">
        <strong>Nothing waiting on a decision.</strong>
        <p style={{ margin: 'var(--s2) 0 0', fontSize: 'var(--fs-caption)' }}>
          {c ? `${c.actionable} calls are classified, ${counts.entering} marked entering, ${counts.soon} closing within a fortnight.` : ''}
          {counts.person ? ` ${counts.person} need a person to read the page.` : ''}
        </p>
        <div style={{ display: 'flex', gap: 'var(--s2)', justifyContent: 'center', marginTop: 'var(--s3)' }}>
          <button onClick={onAll} className="btn-secondary">See everything</button>
          <button onClick={onNear} className="btn-secondary">Show near misses</button>
          <button onClick={onPoll} className="btn-secondary">Run a poll now</button>
        </div>
      </div>
    );
  }
  if (filter === 'near') {
    return (
      <div className="empty">
        <strong>Nothing below the line either.</strong>
        <p style={{ margin: 'var(--s2) 0 0', fontSize: 'var(--fs-caption)' }}>
          No client was scored under {threshold} against anything open, so the threshold has nothing
          to tell you yet.
        </p>
      </div>
    );
  }
  return (
    <div className="empty">
      <strong>Nothing here.</strong>
      <p style={{ margin: 'var(--s2) 0 0', fontSize: 'var(--fs-caption)' }}>
        Nothing matches this filter. {c ? `${c.actionable} calls are stored in all.` : ''}
      </p>
      <button onClick={onAll} className="btn-secondary" style={{ marginTop: 'var(--s3)' }}>See everything</button>
    </div>
  );
}

/* ─── the detail pane ─────────────────────────────────────────────────────── */

function Detail({ id, rows, threshold, onDecide, onDeadline, onClose, busy }) {
  const [full, setFull] = useState(null);
  const [gone, setGone] = useState(false);
  const [showStored, setShowStored] = useState(false);
  const [showOthers, setShowOthers] = useState(false);
  const [editDate, setEditDate] = useState(false);
  const [date, setDate] = useState('');

  // `stamp` is in the dependency list so a decision taken in the list, with a
  // key or from a row, is read back by the pane. Without it the pane kept
  // offering Entering and Not for them for a decision already taken.
  const stamp = rows.filter(r => r.id === id).map(r => `${r.match_id}:${r.match_status}`).join(',');

  useEffect(() => {
    if (!id) { setFull(null); setGone(false); return; }
    let live = true;
    api.get(`/opportunities/${id}`)
      .then((r) => { if (live) { setFull(r); setGone(false); } })
      .catch(() => { if (live) { setFull(null); setGone(true); } });
    return () => { live = false; };
  }, [id, stamp]);

  useEffect(() => { setShowStored(false); setShowOthers(false); setEditDate(false); setDate(''); }, [id]);

  if (!id) {
    return (
      <div className="card">
        <p style={{ margin: 0, fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
          Pick a call to read the published eligibility, what Corbel made of it, and what has been sent.
        </p>
      </div>
    );
  }

  // An alert about a call since deleted, or a mistyped id, used to show
  // "Reading…" for ever. A permanent fake loading state is the worst possible
  // answer to a dead link.
  if (gone) {
    return (
      <div className="card">
        <p style={{ margin: '0 0 var(--s2)', fontSize: 'var(--fs-caption)', color: 'var(--warning)', fontWeight: 600 }}>
          That call is no longer here.
        </p>
        <p style={{ margin: '0 0 var(--s3)', fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
          It may have been removed from the source, or the link is wrong. Nothing has been lost from
          the log: a deadline that passed while Corbel was watching is still counted.
        </p>
        <button onClick={onClose} className="btn-secondary">Close</button>
      </div>
    );
  }
  if (!full) return <div className="card"><p style={{ margin: 0 }}>Reading…</p></div>;

  const o = full.opportunity;
  const all = full.matches || [];
  const alerts = full.alerts || [];
  const above = all.filter(m => m.match_score == null || Number(m.match_score) >= threshold);
  const below = all.filter(m => m.match_score != null && Number(m.match_score) < threshold);
  const days = daysUntil(o.deadline);

  return (
    <div className="stack">
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 'var(--s2)', alignItems: 'flex-start' }}>
          <h2 style={{ fontSize: '18px', fontWeight: 600, margin: 0 }}>{o.title || 'Untitled'}</h2>
          <button onClick={onClose} className="btn-link" style={{ fontSize: 'var(--fs-caption)' }} aria-label="Close the detail pane">
            Close
          </button>
        </div>
        {!o.extracted_at && (
          <p style={{ margin: 'var(--s2) 0 0', fontSize: 'var(--fs-caption)', color: 'var(--warning)' }}>
            Not read yet. This title and these fields come from the listing and may be wrong.
          </p>
        )}
        <p style={{ margin: 'var(--s1) 0 var(--s3)', fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
          {o.issuing_body || 'Unknown body'} · {statusLabel(o.type) || 'unclassified'} · Source: {o.source_name}
        </p>
        {o.url && (
          <p style={{ margin: '0 0 var(--s3)' }}>
            <a href={o.url} target="_blank" rel="noreferrer" style={{ fontSize: 'var(--fs-caption)' }}>
              Open the source page ↗
            </a>
          </p>
        )}

        <dl style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: 'var(--s1) var(--s3)', margin: 0, fontSize: 'var(--fs-caption)' }}>
          <dt style={{ color: 'var(--text-subtle)' }}>Deadline</dt>
          <dd style={{ margin: 0 }}>
            <Deadline deadline={o.deadline} />
            {!o.deadline && <span style={{ color: 'var(--text-subtle)' }}> · nothing will be chased without one</span>}
            {/* The field is revealed, not always open: a date picker on every
                call makes a confidently read deadline look provisional. */}
            {(!o.deadline || o.needs_manual_check || editDate) ? (
              <div style={{ display: 'flex', gap: 'var(--s2)', marginTop: 'var(--s1)', alignItems: 'center', flexWrap: 'wrap' }}>
                <input
                  type="date" value={date} onChange={e => setDate(e.target.value)}
                  aria-label="Deadline, day month year" style={{ fontSize: 'var(--fs-caption)' }}
                />
                <span style={{ color: 'var(--text-subtle)' }}>day / month / year</span>
                <button onClick={() => date && onDeadline(o.id, date)} disabled={!date} className="btn-link"
                  style={{ fontSize: 'var(--fs-caption)' }}>
                  {o.deadline ? 'Correct it' : 'Set the deadline'}
                </button>
              </div>
            ) : (
              <button onClick={() => setEditDate(true)} className="btn-link"
                style={{ fontSize: 'var(--fs-caption)', display: 'block', marginTop: 2 }}>
                Correct it
              </button>
            )}
          </dd>
          <dt style={{ color: 'var(--text-subtle)' }}>Entry fee</dt>
          <dd style={{ margin: 0 }}>{fee(o.entry_fee, o.currency)}</dd>
          <dt style={{ color: 'var(--text-subtle)' }}>First seen</dt>
          <dd style={{ margin: 0 }}>{shortDate(o.first_seen)}</dd>
        </dl>
      </div>

      {/* Corbel's read sits above the published eligibility: the reason is the
          claim and the eligibility is the evidence, and a person reads the
          claim then verifies it. The two must not look alike, or a model's
          thirty words acquire the authority of the body's own rules. */}
      {above.map(m => (
        <MatchCard key={m.id} m={m} o={o} days={days} onDecide={onDecide} busy={busy} />
      ))}

      {/* Below the line gets no card of its own until asked for. Giving a
          client scored 0.41 a card identical to one at 0.88 undoes what the row
          deliberately plays down, and its disabled yellow button was the most
          prominent control on the pane for the least relevant client. */}
      {!!below.length && (
        <div className="card">
          <button onClick={() => setShowOthers(v => !v)} className="accordion-trigger">
            {below.length} other client{below.length === 1 ? '' : 's'} scored, below the line
          </button>
          {showOthers && below.map(m => (
            <div key={m.id} style={{ marginTop: 'var(--s2)', fontSize: 'var(--fs-caption)' }}>
              <strong>{m.client_name}</strong>{' '}
              <span className="num-tabular" style={{ color: 'var(--text-subtle)' }}>
                {m.match_score != null ? Number(m.match_score).toFixed(2) : 'not scored'}
              </span>
              <p style={{ margin: '2px 0 0', color: 'var(--text-muted)' }}>{m.match_reason || 'No reason recorded.'}</p>
            </div>
          ))}
        </div>
      )}

      {!all.length && (
        <div className="card">
          <p style={{ margin: 0, fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
            No client has been scored against this yet. It is either unclassified, noise, or arrived
            since the last matching run.
          </p>
        </div>
      )}

      {o.eligibility_text && (
        <div className="card">
          <h3 style={{ fontSize: 'var(--fs-caption)', margin: '0 0 var(--s2)', color: 'var(--text-subtle)' }}>
            Eligibility, as published by {o.issuing_body || 'the body'}
          </h3>
          <blockquote style={{
            margin: 0, paddingLeft: 'var(--s3)', borderLeft: '3px solid var(--border-neutral)',
            fontSize: '13px', color: 'var(--text)',
          }}>
            {o.eligibility_text}
          </blockquote>
        </div>
      )}

      {!!alerts.length && (
        <div className="card">
          <h3 style={{ fontSize: 'var(--fs-caption)', margin: '0 0 var(--s2)', color: 'var(--text-subtle)' }}>
            What has been sent
          </h3>
          <ul style={{ margin: 0, paddingLeft: 'var(--s4)', fontSize: 'var(--fs-caption)' }}>
            {alerts.map((a, i) => (
              <li key={i}>
                {a.reminder_stage === 'new' ? 'New match' : `${String(a.reminder_stage).replace(/^d/, '')} days`}
                {' · '}{a.recipient}{' · '}{shortDate(a.sent_at)}
              </li>
            ))}
          </ul>
        </div>
      )}

      {o.raw_content && (
        <div className="card">
          <button onClick={() => setShowStored(v => !v)} className="accordion-trigger">
            What we stored from this page (not the article)
          </button>
          {showStored && (
            <pre style={{
              margin: 'var(--s2) 0 0', fontSize: 'var(--fs-caption)', whiteSpace: 'pre-wrap',
              color: 'var(--text-muted)', maxHeight: 320, overflow: 'auto',
            }}>
              {o.raw_content}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

function MatchCard({ m, o, days, onDecide, busy }) {
  const nextChase = days == null || days < 0 ? null
    : days > 30 ? `in ${days - 30} days`
      : days > 14 ? `in ${days - 14} days`
        : days > 3 ? `in ${days - 3} days` : 'already due';

  return (
    <div className="card" style={{ background: 'var(--surface-sunken)' }}>
      <p style={{
        margin: '0 0 var(--s1)', fontSize: 'var(--fs-caption)', letterSpacing: '0.4px',
        textTransform: 'uppercase', color: 'var(--text-subtle)',
      }}>
        Corbel&apos;s read · {m.client_name}
        {m.match_score != null && <span className="num-tabular"> · {Number(m.match_score).toFixed(2)}</span>}
      </p>
      <p style={{ margin: '0 0 var(--s2)', fontSize: '13px' }}>{m.match_reason || 'No reason recorded.'}</p>
      <p style={{ margin: '0 0 var(--s3)', fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
        {m.owner_email ? `Owner: ${m.owner_name || m.owner_email}` : (
          <>
            No owner set, so no alerts are sent for {m.client_name}.{' '}
            {/* A dead end otherwise: the fix was two rail clicks away on a
                screen with no addressable selection. */}
            <a href="/open-calls/clients" style={{ fontWeight: 600 }}>Set one</a>
          </>
        )}
      </p>

      <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center', flexWrap: 'wrap' }}>
        <StatusChip status={m.status} />
        {m.status === 'new' && (
          <>
            <button
              onClick={() => onDecide(m.id, 'entering', { label: m.client_name })}
              disabled={busy || !m.owner_email}
              className="btn-primary"
              title={m.owner_email ? '' : 'Set an owner for this client first'}
            >
              Entering
            </button>
            <button onClick={() => onDecide(m.id, 'declined', { undoable: true, label: `Not for ${m.client_name}` })}
              disabled={busy} className="btn-secondary">
              Not for them
            </button>
          </>
        )}
        {m.status === 'entering' && (
          <>
            <button onClick={() => onDecide(m.id, 'entered', { label: m.client_name })} disabled={busy} className="btn-primary">We entered</button>
            <button onClick={() => onDecide(m.id, 'declined', { undoable: true, label: `Not for ${m.client_name}` })} disabled={busy} className="btn-secondary">We did not</button>
          </>
        )}
        {m.status === 'awaiting_outcome' && (
          <>
            <button onClick={() => onDecide(m.id, 'entered', { label: m.client_name })} disabled={busy} className="btn-primary">We entered</button>
            <button onClick={() => onDecide(m.id, 'missed', { label: m.client_name })} disabled={busy} className="btn-secondary">We missed it</button>
          </>
        )}
        {DECIDED.includes(m.status) && (
          <button onClick={() => onDecide(m.id, 'new', { label: m.client_name })} disabled={busy} className="btn-link"
            style={{ fontSize: 'var(--fs-caption)' }}>
            Put it back to undecided
          </button>
        )}
      </div>

      {/* What happens next is the one thing the screen can say that the email
          cannot: the email reports what was sent, this says what is coming. */}
      {m.status === 'entering' && o.deadline && (
        <p style={{ margin: 'var(--s2) 0 0', fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
          Reminders at 30, 14 and 3 days before {shortDate(o.deadline)}
          {nextChase ? `, so the next one is ${nextChase}` : ''}.
        </p>
      )}
      {m.status === 'entering' && !o.deadline && (
        <p style={{ margin: 'var(--s2) 0 0', fontSize: 'var(--fs-caption)', color: 'var(--negative)', fontWeight: 600 }}>
          No deadline, so nothing will be chased. Set one above.
        </p>
      )}
    </div>
  );
}

/* ─── This week: the Monday read ──────────────────────────────────────────── */

// Built from JSON, not the digest email's HTML, so it can carry the two
// questions only a person can answer.
//
// It takes `?client=<id>`, because the brief calls this the artefact that goes
// to client account meetings. Without the filter, Carolyn sitting with Studio
// Saar had another client's missed deadline and the agency's crawler problems
// on screen. With a client chosen, the blind-spot and source sections are
// hidden: they are agency plumbing, not that client's business.
function ThisWeek() {
  const toast = useToast();
  const location = useLocation();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState(null);
  const [clients, setClients] = useState([]);
  const [busy, setBusy] = useState(false);

  const clientFilter = new URLSearchParams(location.search).get('client') || '';
  const setClient = (v) => {
    const p = new URLSearchParams(location.search);
    if (v) p.set('client', v); else p.delete('client');
    navigate({ pathname: location.pathname, search: p.toString() ? `?${p}` : '' }, { replace: true });
  };

  const load = useCallback(async () => {
    try {
      const [d, list, sum] = await Promise.all([
        api.get('/opportunities/digest/data'),
        api.get('/opportunities?limit=800'),
        api.get('/opportunities/status/summary'),
      ]);
      setData(d);
      setRows(list.opportunities || []);
      setSummary(sum);
    } catch (e) { toast(`Could not build this week: ${e.message}`, 'error'); }
    // eslint-disable-next-line
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { api.get('/clients').then(setClients).catch(() => {}); }, []);

  const clientName = clients.find(c => c.id === clientFilter)?.name || '';
  const mine = (r) => !clientFilter || r.client_id === clientFilter || (!!clientName && r.client_name === clientName);

  const open = (data?.open || []).filter(mine);
  const missed = (data?.missed || []).filter(mine);
  const awaiting = rows.filter(r => r.match_status === 'awaiting_outcome').filter(mine);
  const resultsOut = rows.filter(r => r.match_status === 'entered' && !r.outcome).filter(mine);

  async function mark(matchId, patch) {
    setBusy(true);
    try { await api.patch(`/opportunities/matches/${matchId}`, patch); await load(); }
    catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  }

  async function emailTheTeam() {
    setBusy(true);
    try {
      const r = await api.post('/opportunities/digest', {});
      toast(`Digest sent to ${r.sent} recipient${r.sent === 1 ? '' : 's'}.`, 'success');
    } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  }

  if (!data) return <p style={{ color: 'var(--text-subtle)' }}>Building…</p>;

  // The week, not today. The digest goes out on a Monday and "missed" is seven
  // days back from it, so a page that printed today's date reported a different
  // week from the email in the reader's inbox.
  const now = new Date();
  const monday = new Date(now);
  monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  const period = `Week of ${monday.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} to ${sunday.toLocaleDateString('en-GB', DATE)}`;

  const s = summary?.sources;
  const committed = open.filter(r => r.status === 'entering');
  const totals = feeTotals(committed);

  return (
    <div className="stack">
      <div style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <label style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
          Client<br />
          <select value={clientFilter} onChange={e => setClient(e.target.value)} style={{ fontSize: 'var(--fs-caption)' }}>
            <option value="">Everything, across the agency</option>
            {clients
              .filter(c => rows.some(r => r.client_id === c.id))
              .map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <p style={{ margin: 0, fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
          {clientFilter
            ? 'One client, ready to put in front of them. The agency\'s blind spots are hidden on this view.'
            : 'The whole agency, blind spots included. Pick a client before a client meeting.'}
        </p>
      </div>

      {/* The evidence the module worked, which is what the digest exists to
          give. Without it a clean week reads as broken: a date, three zeroes
          and a button. */}
      <p style={{ margin: 0, fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
        <strong style={{ color: 'var(--text)' }}>{period}{clientName ? ` · ${clientName}` : ''}</strong>
        {s ? ` · ${s.active} of ${s.total} sources read${s.last_checked ? `, last at ${new Date(s.last_checked).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : ''}` : ''}
        {` · ${open.length} open above ${data.threshold}`}
        {` · ${committed.length} entering`}
        {` · ${missed.length} missed`}
        {!missed.length && !open.length && s && s.unhappy === 0 ? ' · no blind spots' : ''}
      </p>

      {!!totals.length && (
        <p style={{ margin: 0, fontSize: 'var(--fs-caption)' }}>
          <strong>{totals.join(' + ')}</strong> in entry fees committed on what is open.{' '}
          <span style={{ color: 'var(--text-subtle)' }}>Quoted as each body quotes it, never converted.</span>
        </p>
      )}

      <Section title={`Open, by deadline (${open.length})`}>
        {!open.length && (
          <p style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', margin: 0 }}>
            Nothing open above {data.threshold}
            {clientName ? ` for ${clientName}` : ''}. That is a result, not a gap: every source was
            read and nothing qualified.
          </p>
        )}
        {!!open.length && (
          <div className="md-table-wrap">
            <table className="table">
              <thead><tr><th>Opportunity</th><th>Deadline</th><th>Client</th><th>Status</th><th>Why them</th><th className="num">Fee</th></tr></thead>
              <tbody>
                {open.map((r, i) => (
                  <tr key={i}>
                    <td>
                      <strong style={{ fontSize: 'var(--fs-caption)' }}>{r.title || 'Untitled'}</strong>
                      <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
                        {r.issuing_body}{r.url && <> · <a href={r.url} target="_blank" rel="noreferrer">open</a></>}
                      </div>
                    </td>
                    <td>
                      <Deadline deadline={r.deadline} flagged={r.needs_manual_check} />
                      {/* The row that will silently fail, said rather than
                          left to be inferred from an amber label. */}
                      {r.status === 'entering' && !r.deadline && (
                        <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--negative)', fontWeight: 600 }}>
                          entering, but no deadline, so no reminders
                        </div>
                      )}
                    </td>
                    <td style={{ fontSize: 'var(--fs-caption)' }}>{r.client_name}</td>
                    <td><StatusChip status={r.status} /></td>
                    <td style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-muted)' }}>{r.match_reason}</td>
                    <td className="num num-tabular" style={{ fontSize: 'var(--fs-caption)' }}>{fee(r.entry_fee, r.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {/* Without this band the engine's own honesty has nowhere to land: a
          commitment whose deadline passed is held as a question, and the
          question has to actually get asked, or entered and won read zero for
          ever. */}
      {!!awaiting.length && (
        <Section title={`Closed. Did we enter? (${awaiting.length})`} tone="warning">
          {awaiting.map(r => (
            <div key={r.match_id} style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center', padding: 'var(--s2) 0', fontSize: 'var(--fs-caption)', flexWrap: 'wrap' }}>
              <span style={{ flex: 1, minWidth: 220 }}>{r.title} · {r.client_name} · closed {shortDate(r.deadline)}</span>
              <button onClick={() => mark(r.match_id, { status: 'entered' })} disabled={busy} className="btn-secondary">We entered</button>
              <button onClick={() => mark(r.match_id, { status: 'missed' })} disabled={busy} className="btn-secondary">We did not</button>
            </div>
          ))}
        </Section>
      )}

      {!!resultsOut.length && (
        <Section title={`Results outstanding (${resultsOut.length})`}>
          {resultsOut.map(r => (
            <div key={r.match_id} style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center', padding: 'var(--s2) 0', fontSize: 'var(--fs-caption)', flexWrap: 'wrap' }}>
              <span style={{ flex: 1, minWidth: 220 }}>{r.title} · {r.client_name}</span>
              <button onClick={() => mark(r.match_id, { outcome: 'won' })} disabled={busy} className="btn-secondary">Won</button>
              <button onClick={() => mark(r.match_id, { outcome: 'shortlisted' })} disabled={busy} className="btn-secondary">Shortlisted</button>
              <button onClick={() => mark(r.match_id, { outcome: 'lost' })} disabled={busy} className="btn-secondary">Lost</button>
            </div>
          ))}
        </Section>
      )}

      {!!missed.length && (
        <Section title={`Missed in the last seven days (${missed.length})`} tone="negative">
          <ul style={{ margin: 0, paddingLeft: 'var(--s4)', fontSize: 'var(--fs-caption)' }}>
            {missed.map((r, i) => <li key={i}>{r.title} · {r.client_name} · closed {shortDate(r.deadline)}</li>)}
          </ul>
          <p style={{ margin: 'var(--s2) 0 0', fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
            A miss is a call a client qualified for that passed undecided. Calls scored below{' '}
            {data.threshold} are not counted here: nobody was ever asked about them.
          </p>
        </Section>
      )}

      {/* Agency plumbing. Hidden on a client view, where it is nobody's
          business but ours. */}
      {!clientFilter && !!data.gaps.length && (
        <Section title={`Clients the radar is not covering (${data.gaps.length})`} tone="warning">
          <ul style={{ margin: 0, paddingLeft: 'var(--s4)', fontSize: 'var(--fs-caption)' }}>
            {data.gaps.map(g => (
              <li key={g.id || g.name}>
                {g.name} — {g.no_profile ? 'no profile, so nothing is matched against them' : 'profile has no owner, so no alerts are sent'}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {!clientFilter && !!data.trouble.length && (
        <Section title={`Sources not reporting cleanly (${data.trouble.length})`} tone="warning">
          <ul style={{ margin: 0, paddingLeft: 'var(--s4)', fontSize: 'var(--fs-caption)' }}>
            {data.trouble.map(t => (
              <li key={t.id || t.name}>
                <strong>{t.name}</strong> — {t.active ? (t.last_status || 'never polled') : `off: ${t.inactive_reason || 'no reason recorded'}`}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <p style={{ margin: 0 }}>
        <button onClick={emailTheTeam} disabled={busy} className="btn-secondary">Send the digest now</button>
        <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', marginLeft: 'var(--s3)' }}>
          Goes to each client&apos;s account lead and the shared address, agency-wide, whatever is
          filtered here. Sent automatically every {data.digest_day || 'monday'} at 08:20.
        </span>
      </p>
    </div>
  );
}

function Section({ title, tone, children }) {
  const colour = tone === 'negative' ? 'var(--negative)' : tone === 'warning' ? 'var(--warning)' : 'var(--text)';
  return (
    <div>
      <h3 style={{ fontSize: '13px', margin: '0 0 var(--s2)', color: colour }}>{title}</h3>
      {children}
    </div>
  );
}

/* ─── Clients & owners ────────────────────────────────────────────────────── */

// Clients with no profile or no owner are pinned above the alphabetical list,
// out of order and deliberately so: an uncovered client is the failure this
// module exists to make impossible to ignore, and a row in its alphabetical
// place is a row nobody reads.
function ClientsAndOwners() {
  const toast = useToast();
  const [profiles, setProfiles] = useState([]);
  const [report, setReport] = useState([]);
  const [months, setMonths] = useState(3);
  const [editing, setEditing] = useState(null);

  const load = useCallback(async (m) => {
    try {
      const [p, q] = await Promise.all([
        api.get('/opportunities/profiles/all'),
        api.get(`/opportunities/report/quarterly?months=${m}`),
      ]);
      setProfiles(p.profiles || []);
      setReport(q.rows || []);
    } catch (e) { toast(`Could not load profiles: ${e.message}`, 'error'); }
    // eslint-disable-next-line
  }, []);
  useEffect(() => { load(months); }, [load, months]);

  // Keyed by client id, not name. By name, two clients with similar names or a
  // rename between the two fetches printed one client's record against another,
  // on the screen whose entire job is per-client honesty.
  const counts = useMemo(() => {
    const by = new Map();
    for (const r of report) if (r.client_id) by.set(r.client_id, r);
    return by;
  }, [report]);

  const ordered = useMemo(() => {
    const bad = profiles.filter(p => p.missing || !p.owner_email);
    const good = profiles.filter(p => !p.missing && p.owner_email);
    return [...bad, ...good];
  }, [profiles]);

  const uncovered = profiles.filter(p => p.missing || !p.owner_email).length;

  return (
    <div className="stack">
      <div style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <p style={{ margin: 0, fontSize: 'var(--fs-caption)', color: uncovered ? 'var(--warning)' : 'var(--text-subtle)' }}>
          {uncovered
            ? `${uncovered} of ${profiles.length} clients cannot be alerted: no profile, or no account lead.`
            : `All ${profiles.length} clients have a profile and an account lead.`}
        </p>
        <label style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', marginLeft: 'auto' }}>
          Figures over<br />
          <select value={months} onChange={e => setMonths(Number(e.target.value))} style={{ fontSize: 'var(--fs-caption)' }}>
            <option value={3}>the last 3 months</option>
            <option value={6}>the last 6 months</option>
            <option value={12}>the last 12 months</option>
          </select>
        </label>
      </div>

      <ListDetail
        list={(
          <div className="md-table-wrap">
            <table className="table">
              <caption style={{ captionSide: 'top', textAlign: 'left', fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', paddingBottom: 'var(--s2)' }}>
                Entries, outcomes and misses over the last {months} months. A miss is a call the
                client qualified for that passed undecided; below the line was never a candidate.
              </caption>
              <thead>
                <tr>
                  <th>Client</th><th>Profile</th><th>Owner</th>
                  <th className="num">Entered</th><th className="num">Won</th><th className="num">Declined</th>
                  <th className="num">Missed</th><th className="num">Result needed</th><th className="num">Below the line</th>
                </tr>
              </thead>
              <tbody>
                {ordered.map(p => {
                  const c = counts.get(p.client_id) || {};
                  return (
                    <tr key={p.client_id}>
                      <td style={{ fontSize: 'var(--fs-caption)' }}>
                        {/* A button, not a <tr onClick>. The only route into
                            the form that closes the "no owner" gap used to be a
                            mouse click on a table row, on the screen whose
                            whole purpose is closing that gap. */}
                        <button onClick={() => setEditing(p)} className="row-trigger" style={{ fontWeight: 600 }}>
                          {p.client_name}
                        </button>
                      </td>
                      <td>{p.missing ? <span className="chip chip-warning">No profile</span> : <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>{(p.sectors || []).join(', ') || '—'}</span>}</td>
                      <td>{p.owner_email ? <span style={{ fontSize: 'var(--fs-caption)' }}>{p.owner_name || p.owner_email}</span> : <span className="chip chip-warning">No owner</span>}</td>
                      <td className="num num-tabular" style={{ fontSize: 'var(--fs-caption)' }}>{c.entered || 0}</td>
                      <td className="num num-tabular" style={{ fontSize: 'var(--fs-caption)' }}>{c.won || 0}</td>
                      <td className="num num-tabular" style={{ fontSize: 'var(--fs-caption)' }}>{c.declined || 0}</td>
                      <td className="num num-tabular" style={{ fontSize: 'var(--fs-caption)', color: c.missed ? 'var(--negative)' : 'inherit', fontWeight: c.missed ? 700 : 400 }}>{c.missed || 0}</td>
                      <td className="num num-tabular" style={{ fontSize: 'var(--fs-caption)' }}>{c.awaiting_outcome || 0}</td>
                      <td className="num num-tabular" style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>{c.not_pursued || 0}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        detail={<ProfileForm profile={editing} onSaved={() => { setEditing(null); load(months); }} />}
      />
    </div>
  );
}

const LIST_FIELDS = [
  ['sectors', 'Sectors', 'housing, civic, hospitality'],
  ['project_types', 'Project types', 'new build, retrofit, interiors'],
  ['regions', 'Regions', 'UK, India, Europe'],
  ['memberships', 'Memberships', 'RIBA, ARB'],
  ['eligible_awards', 'Awards they can enter', 'RIBA regional, Civic Trust'],
];

function ProfileForm({ profile, onSaved }) {
  const toast = useToast();
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!profile) { setForm(null); return; }
    setForm({
      sectors: (profile.sectors || []).join(', '),
      project_types: (profile.project_types || []).join(', '),
      regions: (profile.regions || []).join(', '),
      memberships: (profile.memberships || []).join(', '),
      eligible_awards: (profile.eligible_awards || []).join(', '),
      practice_size: profile.practice_size || '',
      notes: profile.notes || '',
      owner_name: profile.owner_name || '',
      owner_email: profile.owner_email || '',
    });
  }, [profile]);

  if (!profile || !form) {
    return (
      <div className="card">
        <p style={{ margin: 0, fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
          Pick a client to set what they are eligible for and who gets their alerts. A client with no
          owner is named in the digest and gets no email, which is the one thing worse than a wrong
          match.
        </p>
      </div>
    );
  }

  const split = (v) => String(v || '').split(',').map(x => x.trim()).filter(Boolean);

  async function save() {
    setBusy(true);
    try {
      await api.put(`/opportunities/profiles/${profile.client_id}`, {
        sectors: split(form.sectors),
        project_types: split(form.project_types),
        regions: split(form.regions),
        memberships: split(form.memberships),
        eligible_awards: split(form.eligible_awards),
        practice_size: form.practice_size || null,
        notes: form.notes || null,
        owner_name: form.owner_name || null,
        owner_email: form.owner_email || null,
        active: true,
      });
      toast(`${profile.client_name}'s profile saved. Matching picks it up on the next run.`, 'success');
      onSaved();
    } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  }

  return (
    <div className="card stack">
      <h2 style={{ fontSize: '16px', margin: 0 }}>{profile.client_name}</h2>
      {LIST_FIELDS.map(([k, label, hint]) => (
        <label key={k} className="field" style={{ display: 'block' }}>
          <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>{label}</span>
          <input
            value={form[k]} onChange={e => setForm({ ...form, [k]: e.target.value })}
            placeholder={hint} style={{ width: '100%' }}
          />
        </label>
      ))}
      <label className="field" style={{ display: 'block' }}>
        <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>Practice size</span>
        <input value={form.practice_size} onChange={e => setForm({ ...form, practice_size: e.target.value })} style={{ width: '100%' }} />
      </label>
      <label className="field" style={{ display: 'block' }}>
        <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>Account lead</span>
        <input value={form.owner_name} onChange={e => setForm({ ...form, owner_name: e.target.value })} placeholder="Name" style={{ width: '100%' }} />
        <input
          value={form.owner_email} onChange={e => setForm({ ...form, owner_email: e.target.value })}
          placeholder="Email for the alerts" style={{ width: '100%', marginTop: 'var(--s1)' }}
        />
      </label>
      <label className="field" style={{ display: 'block' }}>
        <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
          Notes the matching should know
        </span>
        <textarea
          value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} rows={4}
          placeholder="Built work in India, so RIBA international calls apply. No capacity before March."
          style={{ width: '100%' }}
        />
      </label>
      <button onClick={save} disabled={busy} className="btn-primary" style={{ alignSelf: 'flex-start' }}>
        Save profile
      </button>
    </div>
  );
}

/* ─── Sources ─────────────────────────────────────────────────────────────── */

// Thirteen rows edited a few times a year, so there is no form for
// parser_config: a JSON field and the log from a poll you just ran are worth
// more than any amount of field validation.
function Sources() {
  const toast = useToast();
  const [sources, setSources] = useState([]);
  const [logs, setLogs] = useState({});
  const [busy, setBusy] = useState(null);
  const [adding, setAdding] = useState(false);
  const [offing, setOffing] = useState(null);
  const [reason, setReason] = useState('');
  const [draft, setDraft] = useState({ name: '', issuing_body: '', url: '', parser_type: 'rss', parser_config: '{}' });

  const load = useCallback(async () => {
    try { setSources((await api.get('/opportunities/sources')).sources || []); }
    catch (e) { toast(`Could not load sources: ${e.message}`, 'error'); }
    // eslint-disable-next-line
  }, []);
  useEffect(() => { load(); }, [load]);

  async function pollOne(id) {
    setBusy(id);
    try {
      const r = await api.post(`/opportunities/sources/${id}/poll`, {});
      setLogs({ ...logs, [id]: r.report ? JSON.stringify(r.report) : 'done' });
      await load();
    } catch (e) { setLogs({ ...logs, [id]: e.message }); }
    setBusy(null);
  }

  // Switching a source off has to record why.
  //
  // digest.js sourceTrouble() lists an inactive source only when
  // inactive_reason is set, so a source switched off with a null reason was
  // absent from "Sources not reporting cleanly" until last_checked aged past 48
  // hours, and the row then rendered "off:" with nothing after it. In a module
  // whose entire purpose is that silence stops being reassuring, the UI offered
  // a one-click way to create silence.
  async function switchOff(id) {
    if (!reason.trim()) { toast('Say why, so the digest can report it.', 'error'); return; }
    setBusy(id);
    try {
      await api.patch(`/opportunities/sources/${id}`, { active: false, inactive_reason: reason.trim() });
      setOffing(null); setReason('');
      await load();
    } catch (e) { toast(e.message, 'error'); }
    setBusy(null);
  }

  async function switchOn(id) {
    setBusy(id);
    try { await api.patch(`/opportunities/sources/${id}`, { active: true, inactive_reason: null }); await load(); }
    catch (e) { toast(e.message, 'error'); }
    setBusy(null);
  }

  async function add() {
    let cfg;
    try { cfg = JSON.parse(draft.parser_config || '{}'); }
    catch { toast('The parsing rule is not valid JSON.', 'error'); return; }
    setBusy('new');
    try {
      await api.post('/opportunities/sources', { ...draft, parser_config: cfg });
      setDraft({ name: '', issuing_body: '', url: '', parser_type: 'rss', parser_config: '{}' });
      setAdding(false);
      await load();
      toast('Source added. Poll it now to see what it gives.', 'success');
    } catch (e) { toast(e.message, 'error'); }
    setBusy(null);
  }

  return (
    <div className="stack">
      <p style={{ margin: 0, fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
        A source is a URL, a parser type and a parsing rule, so adding a body is configuration rather
        than a deploy. Feeds are read as feeds where a body publishes one; scraping is the fallback.
      </p>

      <div className="md-table-wrap">
        <table className="table">
          <thead>
            <tr><th>Source</th><th>Read</th><th>Last status</th><th className="num">Stored</th><th>Signal</th><th /></tr>
          </thead>
          <tbody>
            {sources.map(s => (
              <tr key={s.id} style={{ opacity: s.active ? 1 : 0.6 }}>
                <td>
                  <strong style={{ fontSize: 'var(--fs-caption)' }}>{s.name}</strong>
                  <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
                    {s.issuing_body} · {s.parser_type}
                    {!s.active && <> · <span style={{ color: 'var(--warning)' }}>off: {s.inactive_reason || 'no reason recorded'}</span></>}
                  </div>
                </td>
                <td style={{ fontSize: 'var(--fs-caption)' }}>{s.last_checked ? shortDate(s.last_checked) : 'never'}</td>
                <td style={{ fontSize: 'var(--fs-caption)', color: /^ok:/.test(s.last_status || '') ? 'var(--text-muted)' : 'var(--warning)', maxWidth: 280 }}>
                  {s.last_status || '—'}
                  {logs[s.id] && <div style={{ color: 'var(--text-subtle)' }}>just now: {logs[s.id]}</div>}
                </td>
                <td className="num num-tabular" style={{ fontSize: 'var(--fs-caption)' }}>{s.stored}</td>
                <td style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', maxWidth: 200 }}>
                  {s.content_signal || '—'}
                  {s.allow_ai_extract === false && <div style={{ color: 'var(--warning)' }}>extraction not permitted</div>}
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button onClick={() => pollOne(s.id)} disabled={busy === s.id || !s.active} className="btn-link" style={{ fontSize: 'var(--fs-caption)' }}>
                    Poll now
                  </button>
                  {s.active ? (
                    <button onClick={() => { setOffing(s.id); setReason(''); }} disabled={busy === s.id} className="btn-link"
                      style={{ fontSize: 'var(--fs-caption)', marginLeft: 'var(--s2)' }}>
                      Switch off
                    </button>
                  ) : (
                    <button onClick={() => switchOn(s.id)} disabled={busy === s.id} className="btn-link"
                      style={{ fontSize: 'var(--fs-caption)', marginLeft: 'var(--s2)' }}>
                      Switch on
                    </button>
                  )}
                  {offing === s.id && (
                    <div style={{ marginTop: 'var(--s2)', whiteSpace: 'normal' }}>
                      <input
                        value={reason} onChange={e => setReason(e.target.value)}
                        placeholder="Why? e.g. blocks our user agent"
                        aria-label={`Why ${s.name} is being switched off`}
                        style={{ fontSize: 'var(--fs-caption)', width: '100%' }}
                      />
                      <p style={{ margin: 'var(--s1) 0', fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
                        The Monday digest reports switched-off sources, but only with a reason. Without
                        one this body goes quiet and nothing says so.
                      </p>
                      <button onClick={() => switchOff(s.id)} disabled={busy === s.id} className="btn-primary">Switch it off</button>
                      <button onClick={() => setOffing(null)} className="btn-link" style={{ fontSize: 'var(--fs-caption)', marginLeft: 'var(--s2)' }}>Cancel</button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {!adding && (
        <button onClick={() => setAdding(true)} className="btn-secondary" style={{ alignSelf: 'flex-start' }}>
          Add a source
        </button>
      )}
      {adding && (
        <div className="card stack">
          <input value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} aria-label="Source name" placeholder="Name, e.g. RIBA — competitions" />
          <input value={draft.issuing_body} onChange={e => setDraft({ ...draft, issuing_body: e.target.value })} aria-label="Issuing body" placeholder="Issuing body, e.g. RIBA" />
          <input value={draft.url} onChange={e => setDraft({ ...draft, url: e.target.value })} aria-label="Source URL" placeholder="https://…" />
          <select value={draft.parser_type} onChange={e => setDraft({ ...draft, parser_type: e.target.value })} aria-label="Parser type">
            <option value="rss">rss — the body publishes a feed</option>
            <option value="page">page — read the listing HTML</option>
          </select>
          <textarea
            value={draft.parser_config} onChange={e => setDraft({ ...draft, parser_config: e.target.value })} rows={3}
            aria-label="Parsing rule, as JSON"
            placeholder={'{"selector": "main", "link_pattern": "/awards/"}'}
          />
          <div style={{ display: 'flex', gap: 'var(--s2)' }}>
            <button onClick={add} disabled={busy === 'new'} className="btn-primary">Add it</button>
            <button onClick={() => setAdding(false)} className="btn-secondary">Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
