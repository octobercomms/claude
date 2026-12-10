import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
// nobody was reading. So the screens are built around one question, asked daily
// ("what arrived, and who should enter it?") and one asked weekly ("is anything
// passing us by?"). Everything else is plumbing and is treated as such.
//
// Two rules the design pass set, and they are what the layout is for:
//
//   1. The stored reason gets its own line. A score tells you nothing you can
//      act on; the sentence saying why this client qualifies is the product,
//      and burying it as a trailing fragment in the title cell (which is what
//      the Tender screen does) makes it read as a footnote.
//   2. Declining is cheaper than entering. Entering costs a person a day and
//      switches on three reminder emails, so it lives in the detail pane beside
//      the reason and the published eligibility. Declining costs nothing and is
//      one click from the row, because expensive declines are how everything
//      stays at "new" for ever and the status column stops meaning anything.
//
// Deliberately absent: tiles, charts, sparklines and a score pill. Counts live
// in one line of standing above the list, and the score is printed as a number,
// because a coloured score invites deciding by colour, which is exactly the
// behaviour the stored reason is there to prevent.
export default function OpenCallsPage() {
  const [screen] = useScreen('opencalls');
  useDocumentTitle('Open calls');

  const title = screen === 'week' ? 'This week'
    : screen === 'clients' ? 'Clients & owners'
      : screen === 'sources' ? 'Sources' : 'Radar';

  return (
    <div className="stack" style={{ gap: 'var(--s5)' }}>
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
// different numbers for one idea at one point (7 in the digest, 14 in the
// summary, 30/14/3 in the chase), which is how a screen and an email end up
// disagreeing about what is urgent.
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

const STATUS_CHIP = {
  new: 'chip-neutral',
  reviewed: 'chip-neutral',
  entering: 'chip-warning',
  entered: 'chip-success',
  declined: 'chip-neutral',
  missed: 'chip-danger',
  awaiting_outcome: 'chip-warning',
  closed_before_seen: 'chip-neutral',
};
const STATUS_WORD = {
  awaiting_outcome: 'result needed',
  closed_before_seen: 'closed before we saw it',
};
const statusLabel = (s) => STATUS_WORD[s] || String(s || '').replace(/_/g, ' ');

function StatusChip({ status }) {
  if (!status) return null;
  return <span className={`chip ${STATUS_CHIP[status] || 'chip-neutral'}`}>{statusLabel(status)}</span>;
}

/* ─── Radar: the daily triage ──────────────────────────────────────────────── */

const FILTERS = [
  { key: 'decide', label: 'Needs a decision' },
  { key: 'entering', label: 'Entering' },
  { key: 'soon', label: 'Closing soon' },
  { key: 'check', label: 'Check the page' },
];
const LONG_TAIL = [
  { key: 'near', label: 'Near misses (below the threshold)' },
  { key: 'declined', label: 'Declined' },
  { key: 'entered', label: 'Entered' },
  { key: 'result', label: 'Result needed' },
  { key: 'missed', label: 'Missed' },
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
  const [clientFilter, setClientFilter] = useState('');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  // Bumped by every decision, and handed to the detail pane as a refetch
  // trigger. Without it, declining in the pane left the pane sitting on the
  // pre-decision row with its Entering and Not for them buttons still live,
  // so the obvious next action was to press one of them again.
  const [version, setVersion] = useState(0);

  // Selection is in the URL so the alert email can open one item with the list
  // still around it. A query param rather than a path segment: a selection is
  // not a screen, and a section route that takes two segments fights the nav
  // guards for nothing.
  const selected = new URLSearchParams(location.search).get('call') || null;
  const select = (id) => {
    const p = new URLSearchParams(location.search);
    if (id) p.set('call', id); else p.delete('call');
    navigate({ pathname: location.pathname, search: p.toString() ? `?${p}` : '' }, { replace: true });
  };

  const load = useCallback(async () => {
    setLoading(true);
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
    setVersion(v => v + 1);
    // eslint-disable-next-line
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    api.get('/clients').then(setClients).catch(() => { /* the client filter is a convenience */ });
  }, []);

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

  const counts = useMemo(() => {
    const c = { decide: 0, entering: 0, soon: 0, check: 0 };
    for (const g of groups) {
      const days = daysUntil(g.deadline);
      const live = days == null || days >= 0;
      if (g.needs_manual_check || (!g.deadline && g.extracted_at)) c.check += 1;
      for (const m of g.matches) {
        if (m.status === 'new' && Number(m.match_score) >= threshold && live) c.decide += 1;
        if (m.status === 'entering') c.entering += 1;
        if (days != null && days >= 0 && days <= 14 && !['declined', 'missed'].includes(m.status)) c.soon += 1;
      }
    }
    return c;
  }, [groups, threshold]);

  // Which of an opportunity's client matches the current filter is about.
  // Kept beside the list filter deliberately: when the two disagree, the chip
  // counts one thing and the rows offer another.
  const relevant = useMemo(() => {
    switch (filter) {
      case 'decide': return m => m.status === 'new' && Number(m.match_score) >= threshold;
      case 'entering': return m => m.status === 'entering';
      case 'near': return m => m.status === 'new' && m.match_score != null && Number(m.match_score) < threshold;
      case 'declined': return m => m.status === 'declined';
      case 'entered': return m => m.status === 'entered';
      case 'result': return m => m.status === 'awaiting_outcome';
      case 'missed': return m => m.status === 'missed';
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
        case 'soon': return days != null && days >= 0 && days <= 14 && has(m => !['declined', 'missed'].includes(m.status));
        case 'check': return g.needs_manual_check || (!g.deadline && !!g.extracted_at);
        case 'near': return live && has(m => m.status === 'new' && m.match_score != null && Number(m.match_score) < threshold);
        case 'declined': return has(m => m.status === 'declined');
        case 'entered': return has(m => m.status === 'entered');
        case 'result': return has(m => m.status === 'awaiting_outcome');
        case 'missed': return has(m => m.status === 'missed') || g.opportunity_status === 'missed';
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

  async function decide(matchId, status) {
    setBusy(true);
    try {
      await api.patch(`/opportunities/matches/${matchId}`, { status });
      await load();
      toast(status === 'declined' ? 'Marked not for them.' : `Marked ${statusLabel(status)}.`, 'success');
    } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  }

  async function setDeadline(id, date) {
    try {
      await api.patch(`/opportunities/${id}/deadline`, { deadline: date });
      await load();
      toast('Deadline recorded.', 'success');
    } catch (e) { toast(e.message, 'error'); }
  }

  async function pollNow() {
    setBusy(true);
    toast('Reading every source now. This takes a minute.', 'info');
    try { await api.post('/opportunities/poll', {}); await load(); }
    catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  }

  async function saveThreshold(v) {
    try {
      const r = await api.patch('/opportunities/settings/current', { match_threshold: v });
      setSettings(r.settings);
    } catch (e) { toast(e.message, 'error'); }
  }

  return (
    <div className="stack" style={{ gap: 'var(--s4)' }}>
      <StandingLine summary={summary} threshold={threshold} onPoll={pollNow} busy={busy} />

      <div style={{ display: 'flex', gap: 'var(--s2)', flexWrap: 'wrap', alignItems: 'center' }}>
        {FILTERS.map(f => (
          <button
            key={f.key}
            onClick={() => setFilter(f.key)}
            className={filter === f.key ? 'btn-primary' : 'btn-ghost'}
            style={{ fontSize: 'var(--fs-caption)' }}
          >
            {f.label}{counts[f.key] != null ? ` (${counts[f.key]})` : ''}
          </button>
        ))}
        <select
          value={LONG_TAIL.some(t => t.key === filter) ? filter : ''}
          onChange={e => e.target.value && setFilter(e.target.value)}
          style={{ fontSize: 'var(--fs-caption)' }}
        >
          <option value="">More…</option>
          {LONG_TAIL.map(t => <option key={t.key} value={t.key}>{t.label}</option>)}
        </select>
        <select value={clientFilter} onChange={e => setClientFilter(e.target.value)} style={{ fontSize: 'var(--fs-caption)' }}>
          <option value="">All clients</option>
          {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <input
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="Search titles and bodies…"
          style={{ fontSize: 'var(--fs-caption)', minWidth: 200 }}
        />
        {/* The threshold lives here rather than in a settings screen, because
            what tunes it is the gap between what OMI alerts on and what the
            team acts on, and that gap is only visible beside the near misses. */}
        <label style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', marginLeft: 'auto' }}>
          Threshold{' '}
          <input
            type="number" min="0" max="1" step="0.05" defaultValue={threshold}
            onBlur={e => saveThreshold(Number(e.target.value))}
            className="num-tabular"
            style={{ width: 70, fontSize: 'var(--fs-caption)' }}
          />
        </label>
      </div>

      {hasMore && (
        <p style={{ fontSize: 'var(--fs-caption)', color: 'var(--warning)', margin: 0 }}>
          More than 800 client matches exist and this list is cut. Narrow it with a client or a filter.
        </p>
      )}

      <ListDetail
        list={(
          <div className="stack" style={{ gap: 'var(--s3)' }}>
            {loading && <p style={{ color: 'var(--text-subtle)' }}>Reading…</p>}
            {!loading && !shown.length && (
              <EmptyRadar filter={filter} counts={counts} summary={summary} threshold={threshold}
                onNear={() => setFilter('near')} onAll={() => setFilter('all')} onPoll={pollNow} />
            )}
            {!!shown.length && (
              <div className="card" style={{ padding: 0 }}>
                {shown.map((g, i) => (
                  <Band
                    key={g.id} item={g} threshold={threshold} relevant={relevant}
                    first={i === 0} selected={g.id === selected}
                    onSelect={() => select(g.id === selected ? null : g.id)}
                    onDecline={(mid) => decide(mid, 'declined')}
                    busy={busy}
                  />
                ))}
              </div>
            )}
          </div>
        )}
        detail={(
          <Detail
            id={selected} version={version} onDecide={decide}
            onDeadline={setDeadline} busy={busy}
          />
        )}
      />
    </div>
  );
}

// One line of standing, above everything. Not tiles: six counts at the top of a
// triage screen push the first undecided item below the fold, and the counts
// that matter are already on the filter chips. This line carries the thing
// nothing else can tell you, which is whether the radar is actually running.
function StandingLine({ summary, threshold, onPoll, busy }) {
  const s = summary?.sources;
  const last = s?.last_checked ? new Date(s.last_checked) : null;
  const stale = last ? (Date.now() - last.getTime()) > 48 * 3600 * 1000 : true;
  const gaps = summary?.uncovered_clients?.length || 0;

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
          {!s.unhappy && !gaps && <span>· all reporting</span>}
          <span>· matching at {threshold}</span>
        </>
      )}
      <button onClick={onPoll} disabled={busy} className="btn-link" style={{ fontSize: 'var(--fs-caption)' }}>
        Run a poll now
      </button>
    </p>
  );
}

// The row. Two lines for the opportunity, then one indented line per matched
// client carrying the stored reason, which is the whole point of the screen.
function Band({ item, threshold, relevant, first, selected, onSelect, onDecline, busy }) {
  const flagged = item.needs_manual_check || (!item.deadline && !!item.extracted_at);
  const unread = !item.extracted_at;

  // A band shows the clients the active filter is about, and counts the rest on
  // one line. Showing every match on every row put two live decision buttons
  // under a chip that said one decision was waiting, and the second was a
  // client OMI had already scored below the line. The count keeps the others
  // discoverable; the detail pane shows all of them.
  const shownMatches = item.matches.filter(relevant);
  const hidden = item.matches.length - shownMatches.length;

  return (
    <div
      style={{
        borderTop: first ? 'none' : '1px solid var(--card-border)',
        borderLeft: flagged ? '2px solid var(--warning)' : '2px solid transparent',
        background: selected ? 'var(--surface-sunken)' : 'transparent',
        padding: 'var(--s3)',
        opacity: unread ? 0.65 : 1,
      }}
    >
      <div style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'flex-start' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <button
            onClick={onSelect}
            className="btn-link"
            style={{ fontSize: '14px', fontWeight: 600, textAlign: 'left', padding: 0 }}
          >
            {item.title || 'Untitled'}
          </button>
          <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', marginTop: 2 }}>
            {item.issuing_body || 'Unknown body'}
            {item.type && ` · ${statusLabel(item.type)}`}
            {` · ${fee(item.entry_fee, item.currency)}`}
          </div>
          {unread && (
            <span className="chip chip-neutral" style={{ marginTop: 'var(--s1)' }}>Not read yet</span>
          )}
          {flagged && !unread && (
            <span className="chip chip-warning" style={{ marginTop: 'var(--s1)' }}>Check the page</span>
          )}
        </div>
        <Deadline deadline={item.deadline} flagged={flagged && !!item.deadline} />
      </div>

      {!unread && !!hidden && (
        <button
          onClick={onSelect} className="btn-link"
          style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', paddingLeft: 'var(--s4)', marginTop: 'var(--s2)' }}
        >
          {hidden} other client{hidden === 1 ? '' : 's'} scored against this
        </button>
      )}

      {!unread && shownMatches.map(m => (
        <div key={m.match_id} style={{ display: 'flex', gap: 'var(--s3)', marginTop: 'var(--s3)', paddingLeft: 'var(--s4)' }}>
          <div style={{ minWidth: 150 }}>
            <div style={{ fontSize: 'var(--fs-caption)', fontWeight: 600 }}>{m.client_name}</div>
            <div className="num-tabular" style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
              {m.match_score != null ? Number(m.match_score).toFixed(2) : 'not scored'}
              {m.match_score != null && Number(m.match_score) < threshold && ' · below the line'}
            </div>
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <p style={{
              margin: 0, fontSize: '13px', color: 'var(--text)',
              display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden',
            }}>
              {m.match_reason || 'No reason recorded.'}
            </p>
            <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center', marginTop: 'var(--s1)' }}>
              <StatusChip status={m.status} />
              {m.status === 'new' && (
                <button onClick={() => onDecline(m.match_id)} disabled={busy} className="btn-link"
                  style={{ fontSize: 'var(--fs-caption)' }}>
                  Not for them
                </button>
              )}
              {m.status === 'new' && (
                <button onClick={onSelect} className="btn-link" style={{ fontSize: 'var(--fs-caption)' }}>
                  Read it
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
          {c ? `${c.actionable} calls are classified, ${counts.entering} marked entering, ${c.closing_soon} closing within a fortnight.` : ''}
          {c?.needs_check ? ` ${c.needs_check} need a deadline read off the page.` : ''}
        </p>
        <div style={{ display: 'flex', gap: 'var(--s2)', justifyContent: 'center', marginTop: 'var(--s3)' }}>
          <button onClick={onAll} className="btn-ghost">See everything</button>
          <button onClick={onNear} className="btn-ghost">Show near misses</button>
          <button onClick={onPoll} className="btn-ghost">Run a poll now</button>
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
      <button onClick={onAll} className="btn-ghost" style={{ marginTop: 'var(--s3)' }}>See everything</button>
    </div>
  );
}

/* ─── the detail pane ─────────────────────────────────────────────────────── */

function Detail({ id, version, onDecide, onDeadline, busy }) {
  const [full, setFull] = useState(null);
  const [showStored, setShowStored] = useState(false);
  const [date, setDate] = useState('');

  useEffect(() => {
    if (!id) { setFull(null); setShowStored(false); setDate(''); return; }
    api.get(`/opportunities/${id}`).then(setFull).catch(() => setFull(null));
    // `version` is in here on purpose: a decision changes the match this pane
    // is showing, and the pane has to read it back. The reset above is skipped
    // on a refetch so a re-read does not collapse the stored page text a
    // person just opened.
  }, [id, version]);

  if (!id) {
    return (
      <div className="card">
        <p style={{ margin: 0, fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
          Pick a call to read the published eligibility, what OMI made of it, and what has been sent.
        </p>
      </div>
    );
  }
  if (!full) return <div className="card"><p style={{ margin: 0 }}>Reading…</p></div>;

  const o = full.opportunity;
  const matches = full.matches || [];
  const alerts = full.alerts || [];

  return (
    <div className="stack" style={{ gap: 'var(--s3)' }}>
      <div className="card">
        {!o.extracted_at && (
          <p style={{ margin: '0 0 var(--s2)', fontSize: 'var(--fs-caption)', color: 'var(--warning)' }}>
            Not read yet. This title and these fields come from the listing and may be wrong.
          </p>
        )}
        <h2 style={{ fontSize: '18px', fontWeight: 600, margin: 0 }}>{o.title || 'Untitled'}</h2>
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
            {o.deadline ? `${shortDate(o.deadline)} (${daysUntil(o.deadline)} days)` : 'Not stated'}
            <div style={{ display: 'flex', gap: 'var(--s2)', marginTop: 'var(--s1)', alignItems: 'center' }}>
              <input type="date" value={date} onChange={e => setDate(e.target.value)} style={{ fontSize: 'var(--fs-caption)' }} />
              <button onClick={() => date && onDeadline(o.id, date)} disabled={!date} className="btn-link"
                style={{ fontSize: 'var(--fs-caption)' }}>
                {o.deadline ? 'Correct it' : 'Set the deadline'}
              </button>
            </div>
          </dd>
          <dt style={{ color: 'var(--text-subtle)' }}>Entry fee</dt>
          <dd style={{ margin: 0 }}>{fee(o.entry_fee, o.currency)}</dd>
          <dt style={{ color: 'var(--text-subtle)' }}>First seen</dt>
          <dd style={{ margin: 0 }}>{shortDate(o.first_seen)}</dd>
        </dl>
      </div>

      {/* OMI's read sits above the published eligibility: the reason is the
          claim and the eligibility is the evidence, and a person reads the
          claim then verifies it. The two must not look alike, or a model's
          thirty words acquire the authority of the body's own rules. */}
      {matches.map(m => (
        <div key={m.id} className="card" style={{ background: 'var(--surface-sunken)' }}>
          <p style={{
            margin: '0 0 var(--s1)', fontSize: 'var(--fs-caption)', letterSpacing: '0.4px',
            textTransform: 'uppercase', color: 'var(--text-subtle)',
          }}>
            OMI&apos;s read · {m.client_name}
            {m.match_score != null && <span className="num-tabular"> · {Number(m.match_score).toFixed(2)}</span>}
          </p>
          <p style={{ margin: '0 0 var(--s2)', fontSize: '13px' }}>{m.match_reason || 'No reason recorded.'}</p>
          <p style={{ margin: '0 0 var(--s3)', fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
            {m.owner_email ? `Owner: ${m.owner_name || m.owner_email}` : 'No owner set for this client, so no alerts are sent.'}
          </p>

          <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center', flexWrap: 'wrap' }}>
            <StatusChip status={m.status} />
            {m.status === 'new' && (
              <>
                <button
                  onClick={() => onDecide(m.id, 'entering')}
                  disabled={busy || !m.owner_email}
                  className="btn-primary"
                  title={m.owner_email ? '' : 'Set an owner for this client first'}
                >
                  {m.owner_email ? 'Entering' : 'No owner set'}
                </button>
                <button onClick={() => onDecide(m.id, 'declined')} disabled={busy} className="btn-ghost">
                  Not for them
                </button>
              </>
            )}
            {m.status === 'entering' && (
              <>
                <button onClick={() => onDecide(m.id, 'entered')} disabled={busy} className="btn-primary">We entered</button>
                <button onClick={() => onDecide(m.id, 'declined')} disabled={busy} className="btn-ghost">We did not</button>
              </>
            )}
            {m.status === 'awaiting_outcome' && (
              <>
                <button onClick={() => onDecide(m.id, 'entered')} disabled={busy} className="btn-primary">We entered</button>
                <button onClick={() => onDecide(m.id, 'missed')} disabled={busy} className="btn-ghost">We missed it</button>
              </>
            )}
          </div>

          {/* What happens next is the one thing the screen can say that the
              email cannot: the email reports what was sent, this says what is
              coming. */}
          {m.status === 'entering' && o.deadline && (
            <p style={{ margin: 'var(--s2) 0 0', fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
              Reminders at 30, 14 and 3 days before {shortDate(o.deadline)}.
            </p>
          )}
          {m.status === 'entering' && !o.deadline && (
            <p style={{ margin: 'var(--s2) 0 0', fontSize: 'var(--fs-caption)', color: 'var(--negative)', fontWeight: 600 }}>
              No deadline, so nothing will be chased. Set one above.
            </p>
          )}
        </div>
      ))}

      {!matches.length && (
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
              <li key={i}>{a.reminder_stage === 'new' ? 'New match' : `${a.reminder_stage.slice(1)} days`} · {a.recipient} · {shortDate(a.sent_at)}</li>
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

/* ─── This week: the Monday read ──────────────────────────────────────────── */

// Built from JSON, not from the digest email's HTML. The email's inline styles
// are built for Outlook and would look like an email inside the app, and a page
// rendered from it could not carry the two decisions below, which are the
// reason to look at it rather than read the email.
function ThisWeek() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [d, list] = await Promise.all([
        api.get('/opportunities/digest/data'),
        api.get('/opportunities?limit=800'),
      ]);
      setData(d);
      setRows(list.opportunities || []);
    } catch (e) { toast(`Could not build this week: ${e.message}`, 'error'); }
    // eslint-disable-next-line
  }, []);
  useEffect(() => { load(); }, [load]);

  const awaiting = rows.filter(r => r.match_status === 'awaiting_outcome');
  const resultsOut = rows.filter(r => r.match_status === 'entered' && !r.outcome);

  async function mark(matchId, patch) {
    setBusy(true);
    try { await api.patch(`/opportunities/matches/${matchId}`, patch); await load(); }
    catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  }

  async function emailItNow() {
    setBusy(true);
    try { await api.post('/opportunities/digest', {}); toast('Digest sent.', 'success'); }
    catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  }

  if (!data) return <p style={{ color: 'var(--text-subtle)' }}>Building…</p>;

  return (
    <div className="stack" style={{ gap: 'var(--s4)' }}>
      <p style={{ margin: 0, fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
        {new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })} ·{' '}
        {data.open.length} open above {data.threshold} · {data.open.filter(o => o.status === 'entering').length} entering ·{' '}
        {data.missed.length} missed last week
      </p>

      <Section title={`Open, by deadline (${data.open.length})`}>
        {!data.open.length && <p style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>Nothing open above the threshold.</p>}
        {!!data.open.length && (
          <div className="md-table-wrap">
            <table>
              <thead><tr><th>Opportunity</th><th>Deadline</th><th>Client</th><th>Status</th><th>Why them</th><th>Fee</th></tr></thead>
              <tbody>
                {data.open.map((r, i) => (
                  <tr key={i}>
                    <td>
                      <strong style={{ fontSize: 'var(--fs-caption)' }}>{r.title || 'Untitled'}</strong>
                      <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
                        {r.issuing_body}{r.url && <> · <a href={r.url} target="_blank" rel="noreferrer">open</a></>}
                      </div>
                    </td>
                    <td><Deadline deadline={r.deadline} flagged={r.needs_manual_check} /></td>
                    <td style={{ fontSize: 'var(--fs-caption)' }}>{r.client_name}</td>
                    <td><StatusChip status={r.status} /></td>
                    <td style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-muted)' }}>{r.match_reason}</td>
                    <td className="num-tabular" style={{ fontSize: 'var(--fs-caption)' }}>{fee(r.entry_fee, r.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {/* Without this band the engine's own honesty has nowhere to land: a
          commitment whose deadline passed is held as a question, and the
          question has to actually get asked or `entered` and `won` read zero
          for ever. */}
      {!!awaiting.length && (
        <Section title={`Closed. Did we enter? (${awaiting.length})`} tone="warning">
          {awaiting.map(r => (
            <div key={r.match_id} style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center', padding: 'var(--s2) 0', fontSize: 'var(--fs-caption)' }}>
              <span style={{ flex: 1 }}>{r.title} · {r.client_name} · closed {shortDate(r.deadline)}</span>
              <button onClick={() => mark(r.match_id, { status: 'entered' })} disabled={busy} className="btn-ghost">We entered</button>
              <button onClick={() => mark(r.match_id, { status: 'missed' })} disabled={busy} className="btn-ghost">We did not</button>
            </div>
          ))}
        </Section>
      )}

      {!!resultsOut.length && (
        <Section title={`Results outstanding (${resultsOut.length})`}>
          {resultsOut.slice(0, 8).map(r => (
            <div key={r.match_id} style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center', padding: 'var(--s2) 0', fontSize: 'var(--fs-caption)' }}>
              <span style={{ flex: 1 }}>{r.title} · {r.client_name}</span>
              <button onClick={() => mark(r.match_id, { outcome: 'won' })} disabled={busy} className="btn-ghost">Won</button>
              <button onClick={() => mark(r.match_id, { outcome: 'shortlisted' })} disabled={busy} className="btn-ghost">Shortlisted</button>
              <button onClick={() => mark(r.match_id, { outcome: 'lost' })} disabled={busy} className="btn-ghost">Lost</button>
            </div>
          ))}
        </Section>
      )}

      {!!data.missed.length && (
        <Section title={`Missed last week (${data.missed.length})`} tone="negative">
          <ul style={{ margin: 0, paddingLeft: 'var(--s4)', fontSize: 'var(--fs-caption)' }}>
            {data.missed.map((r, i) => <li key={i}>{r.title} · {r.client_name} · closed {shortDate(r.deadline)}</li>)}
          </ul>
        </Section>
      )}

      {!!data.gaps.length && (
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

      {!!data.trouble.length && (
        <Section title={`Sources not reporting cleanly (${data.trouble.length})`} tone="warning">
          <ul style={{ margin: 0, paddingLeft: 'var(--s4)', fontSize: 'var(--fs-caption)' }}>
            {data.trouble.map(s => (
              <li key={s.id || s.name}>
                <strong>{s.name}</strong> — {s.active ? (s.last_status || 'never polled') : `off: ${s.inactive_reason}`}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <p style={{ margin: 0 }}>
        <button onClick={emailItNow} disabled={busy} className="btn-ghost">Email this to me now</button>
        <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', marginLeft: 'var(--s3)' }}>
          Sent every {data.digest_day || 'monday'} at 08:20.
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

// Clients with no profile are pinned above the alphabetical list, out of order
// and deliberately so: an uncovered client is the failure this module exists to
// make impossible to ignore, and a row in its alphabetical place is a row
// nobody reads.
function ClientsAndOwners() {
  const toast = useToast();
  const [profiles, setProfiles] = useState([]);
  const [report, setReport] = useState([]);
  const [editing, setEditing] = useState(null);

  const load = useCallback(async () => {
    try {
      const [p, q] = await Promise.all([
        api.get('/opportunities/profiles/all'),
        api.get('/opportunities/report/quarterly?months=3'),
      ]);
      setProfiles(p.profiles || []);
      setReport(q.rows || []);
    } catch (e) { toast(`Could not load profiles: ${e.message}`, 'error'); }
    // eslint-disable-next-line
  }, []);
  useEffect(() => { load(); }, [load]);

  const counts = useMemo(() => {
    const by = new Map();
    for (const r of report) by.set(r.client_name, r);
    return by;
  }, [report]);

  const ordered = useMemo(() => {
    const bad = profiles.filter(p => p.missing || !p.owner_email);
    const good = profiles.filter(p => !p.missing && p.owner_email);
    return [...bad, ...good];
  }, [profiles]);

  return (
    <ListDetail
      list={(
        <div className="md-table-wrap">
          <table>
            <thead>
              <tr>
                <th>Client</th><th>Profile</th><th>Owner</th>
                <th>Entered</th><th>Won</th><th>Declined</th><th>Missed</th><th>Result needed</th>
              </tr>
            </thead>
            <tbody>
              {ordered.map(p => {
                const c = counts.get(p.client_name) || {};
                return (
                  <tr key={p.client_id} style={{ cursor: 'pointer' }} onClick={() => setEditing(p)}>
                    <td style={{ fontSize: 'var(--fs-caption)', fontWeight: 600 }}>{p.client_name}</td>
                    <td>{p.missing ? <span className="chip chip-warning">No profile</span> : <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>{(p.sectors || []).join(', ') || '—'}</span>}</td>
                    <td>{p.owner_email ? <span style={{ fontSize: 'var(--fs-caption)' }}>{p.owner_name || p.owner_email}</span> : <span className="chip chip-warning">No owner</span>}</td>
                    <td className="num-tabular" style={{ fontSize: 'var(--fs-caption)' }}>{c.entered || 0}</td>
                    <td className="num-tabular" style={{ fontSize: 'var(--fs-caption)' }}>{c.won || 0}</td>
                    <td className="num-tabular" style={{ fontSize: 'var(--fs-caption)' }}>{c.declined || 0}</td>
                    <td className="num-tabular" style={{ fontSize: 'var(--fs-caption)', color: c.missed ? 'var(--negative)' : 'inherit' }}>{c.missed || 0}</td>
                    <td className="num-tabular" style={{ fontSize: 'var(--fs-caption)' }}>{c.awaiting_outcome || 0}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      detail={<ProfileForm profile={editing} onSaved={() => { setEditing(null); load(); }} />}
    />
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

  const split = (v) => String(v || '').split(',').map(s => s.trim()).filter(Boolean);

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
    <div className="card stack" style={{ gap: 'var(--s3)' }}>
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
      <button onClick={save} disabled={busy} className="btn-primary">Save profile</button>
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
      setLogs({ ...logs, [id]: r.result ? JSON.stringify(r.result) : 'done' });
      await load();
    } catch (e) { setLogs({ ...logs, [id]: e.message }); }
    setBusy(null);
  }

  async function toggle(s) {
    setBusy(s.id);
    try { await api.patch(`/opportunities/sources/${s.id}`, { active: !s.active }); await load(); }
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
    <div className="stack" style={{ gap: 'var(--s4)' }}>
      <p style={{ margin: 0, fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
        A source is a URL, a parser type and a parsing rule, so adding a body is configuration rather
        than a deploy. Feeds are read as feeds where a body publishes one; scraping is the fallback.
      </p>

      <div className="md-table-wrap">
        <table>
          <thead>
            <tr><th>Source</th><th>Read</th><th>Last status</th><th>Stored</th><th>Signal</th><th /></tr>
          </thead>
          <tbody>
            {sources.map(s => (
              <tr key={s.id} style={{ opacity: s.active ? 1 : 0.6 }}>
                <td>
                  <strong style={{ fontSize: 'var(--fs-caption)' }}>{s.name}</strong>
                  <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
                    {s.issuing_body} · {s.parser_type}
                    {!s.active && <> · <span style={{ color: 'var(--warning)' }}>off: {s.inactive_reason}</span></>}
                  </div>
                </td>
                <td style={{ fontSize: 'var(--fs-caption)' }}>{s.last_checked ? shortDate(s.last_checked) : 'never'}</td>
                <td style={{ fontSize: 'var(--fs-caption)', color: /^ok:/.test(s.last_status || '') ? 'var(--text-muted)' : 'var(--warning)', maxWidth: 280 }}>
                  {s.last_status || '—'}
                  {logs[s.id] && <div style={{ color: 'var(--text-subtle)' }}>just now: {logs[s.id]}</div>}
                </td>
                <td className="num-tabular" style={{ fontSize: 'var(--fs-caption)' }}>{s.stored}</td>
                <td style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', maxWidth: 200 }}>
                  {s.content_signal || '—'}
                  {s.allow_ai_extract === false && <div style={{ color: 'var(--warning)' }}>extraction not permitted</div>}
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button onClick={() => pollOne(s.id)} disabled={busy === s.id || !s.active} className="btn-link" style={{ fontSize: 'var(--fs-caption)' }}>
                    Poll now
                  </button>
                  <button onClick={() => toggle(s)} disabled={busy === s.id} className="btn-link" style={{ fontSize: 'var(--fs-caption)', marginLeft: 'var(--s2)' }}>
                    {s.active ? 'Switch off' : 'Switch on'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {!adding && <button onClick={() => setAdding(true)} className="btn-ghost">Add a source</button>}
      {adding && (
        <div className="card stack" style={{ gap: 'var(--s2)' }}>
          <input value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} placeholder="Name, e.g. RIBA — competitions" />
          <input value={draft.issuing_body} onChange={e => setDraft({ ...draft, issuing_body: e.target.value })} placeholder="Issuing body, e.g. RIBA" />
          <input value={draft.url} onChange={e => setDraft({ ...draft, url: e.target.value })} placeholder="https://…" />
          <select value={draft.parser_type} onChange={e => setDraft({ ...draft, parser_type: e.target.value })}>
            <option value="rss">rss — the body publishes a feed</option>
            <option value="page">page — read the listing HTML</option>
          </select>
          <textarea
            value={draft.parser_config} onChange={e => setDraft({ ...draft, parser_config: e.target.value })} rows={3}
            placeholder={'{"selector": "main", "link_pattern": "/awards/"}'}
          />
          <div style={{ display: 'flex', gap: 'var(--s2)' }}>
            <button onClick={add} disabled={busy === 'new'} className="btn-primary">Add it</button>
            <button onClick={() => setAdding(false)} className="btn-ghost">Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
