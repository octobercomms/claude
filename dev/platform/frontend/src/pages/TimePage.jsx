import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../utils/api';
import { useToast } from '../context/ToastContext';
import { useScreen } from '../hooks/useScreen';
import useDocumentTitle from '../hooks/useDocumentTitle';
import { parseRetainers } from '../utils/retainerPaste';

// Time tracking, for retainer burn.
//
// Three screens, one job each. Burn is the default: the log is what you do and
// burn is what you came to find out.
//
// The timer bar sits above all three rather than inside Log, because a running
// timer is a fact about right now and you should see it whichever screen you
// are reading. It is also the only way to notice one you forgot.
export default function TimePage() {
  // Returns [tab, setTab]. Taking it as a bare value made every comparison
  // below false and silently rendered the last branch on every URL.
  const [screen] = useScreen('time');
  useDocumentTitle('Time');
  const toast = useToast();

  const [clients, setClients] = useState([]);
  const [live, setLive] = useState(null);

  const loadClients = useCallback(async () => {
    try { setClients(await api.get('/clients')); }
    catch (e) { toast(`Could not load clients: ${e.message}`, 'error'); }
    // eslint-disable-next-line
  }, []);

  const loadTimer = useCallback(async () => {
    try { setLive(await api.get('/time/timer')); }
    catch { /* a missing timer is not an error worth a toast */ }
  }, []);

  useEffect(() => { loadClients(); loadTimer(); }, [loadClients, loadTimer]);

  return (
    <div className="stack" style={{ gap: 'var(--s5)' }}>
      <div>
        <div className="kicker"><span className="pip" />Time</div>
        <h1 className="h1 mt-2">
          {screen === 'burn' ? 'Retainer burn' : screen === 'log' ? 'Log time' : 'Retainers'}
        </h1>
      </div>

      <TimerBar live={live} clients={clients} onChange={loadTimer} />

      {screen === 'burn' && <Burn />}
      {screen === 'log' && <LogScreen clients={clients} onTimerChange={loadTimer} />}
      {screen === 'retainers' && <Retainers clients={clients} />}
    </div>
  );
}

/* ─── The timer ───────────────────────────────────────────────────────────── */

function TimerBar({ live, clients, onChange }) {
  const toast = useToast();
  const [clientId, setClientId] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  // Ticks only to redraw the elapsed figure; the duration that gets stored is
  // computed server-side from NOW(), so this clock is cosmetic and a wrong one
  // cannot invent hours.
  const [, setTick] = useState(0);
  const timerRef = useRef(null);

  useEffect(() => {
    if (!live) { clearInterval(timerRef.current); return undefined; }
    timerRef.current = setInterval(() => setTick(t => t + 1), 1000);
    return () => clearInterval(timerRef.current);
  }, [live]);

  async function start() {
    if (!clientId) { toast('Pick a client first.', 'error'); return; }
    setBusy(true);
    try { await api.post('/time/timer/start', { client_id: clientId, note: note || null }); setNote(''); await onChange(); }
    catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  }

  async function stop() {
    setBusy(true);
    try {
      const r = await api.post('/time/timer/stop', {});
      await onChange();
      if (r.capped) {
        // Never silently file a forgotten timer as 24 hours.
        toast(`That timer ran ${(r.elapsed_minutes / 60).toFixed(1)} hours. Recorded 24h — correct it in Log time.`, 'error');
      } else if (r.needs_review) {
        toast(`Recorded ${(r.entry.minutes / 60).toFixed(1)} hours. Worth checking that is right.`, 'error');
      } else {
        toast(`Recorded ${formatMinutes(r.entry.minutes)}.`, 'success');
      }
    } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  }

  if (live) {
    const mins = Math.max(0, Math.round((Date.now() - new Date(live.started_at).getTime()) / 60000));
    return (
      <div className="card" style={{ borderColor: 'var(--accent)' }}>
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 'var(--s3)' }}>
          <div style={{ minWidth: 0 }}>
            <div className="caption">Running</div>
            <div className="h3" style={{ marginTop: 4 }}>{live.client_name} · {formatMinutes(mins)}</div>
            {live.note && <div className="body-xs text-muted">{live.note}</div>}
          </div>
          <button className="btn btn-primary" onClick={stop} disabled={busy}>
            {busy ? 'Stopping…' : 'Stop'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="card">
      <div className="caption mb-3">Start a timer</div>
      <div className="row wrap" style={{ gap: 'var(--s2)', alignItems: 'flex-end' }}>
        <select className="input" value={clientId} onChange={e => setClientId(e.target.value)} style={{ maxWidth: 240 }}>
          <option value="">Client…</option>
          {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <input className="input" placeholder="What are you doing? (optional)" value={note}
          onChange={e => setNote(e.target.value)} style={{ flex: 1, minWidth: 180 }} />
        <button className="btn btn-secondary" onClick={start} disabled={busy || !clientId}>Start</button>
      </div>
    </div>
  );
}

/* ─── Burn ────────────────────────────────────────────────────────────────── */

function Burn() {
  const toast = useToast();
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [data, setData] = useState(null);

  useEffect(() => {
    api.get(`/time/burn?month=${month}`).then(setData)
      .catch(e => toast(`Could not load burn: ${e.message}`, 'error'));
    // eslint-disable-next-line
  }, [month]);

  if (!data) return <div className="card text-subtle">Loading…</div>;

  // Worst first. A table sorted by name buries the row you opened this for.
  const rows = [...data.clients].sort((a, b) => {
    if (a.percent_used == null && b.percent_used == null) return b.hours_logged - a.hours_logged;
    if (a.percent_used == null) return 1;
    if (b.percent_used == null) return -1;
    return b.percent_used - a.percent_used;
  });

  return (
    <div className="stack" style={{ gap: 'var(--s4)' }}>
      <div className="row" style={{ gap: 'var(--s2)', alignItems: 'center' }}>
        <input className="input" type="month" value={month} onChange={e => setMonth(e.target.value)} style={{ maxWidth: 180 }} />
      </div>

      {/* One total per currency and no grand total. October bills in GBP, USD
          and EUR, and a figure that adds them looks like an answer. */}
      <div className="row wrap" style={{ gap: 'var(--s3)' }}>
        {data.totals_by_currency.map(t => (
          <div key={t.currency} className="card" style={{ flex: '1 1 200px' }}>
            <div className="caption">{t.currency}</div>
            <div className="h2" style={{ marginTop: 4 }}>{t.hours_logged}h <span className="text-muted body-sm">of {t.retainer_hours}h</span></div>
            <div className="body-xs text-muted">
              {t.percent_used}% across {t.clients} client{t.clients === 1 ? '' : 's'}
              {t.over > 0 && <> · <strong>{t.over} over</strong></>}
            </div>
          </div>
        ))}
        {data.unpriced_hours > 0 && (
          <div className="card" style={{ flex: '1 1 200px', borderColor: 'var(--accent)' }}>
            <div className="caption">No retainer</div>
            <div className="h2" style={{ marginTop: 4 }}>{data.unpriced_hours}h</div>
            <div className="body-xs text-muted">logged against clients nobody priced</div>
          </div>
        )}
      </div>

      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr className="caption">
              <th style={th}>Client</th>
              <th style={{ ...th, textAlign: 'right' }}>Logged</th>
              <th style={{ ...th, textAlign: 'right' }}>Retainer</th>
              <th style={{ ...th, textAlign: 'right' }}>Left</th>
              <th style={{ ...th, textAlign: 'right' }}>Used</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.client_id} style={{ borderTop: '1px solid var(--card-border)' }}>
                <td style={td}>
                  {r.client_name}
                  {r.unpriced && <span className="body-xs text-muted"> · no retainer set</span>}
                </td>
                <td style={{ ...td, textAlign: 'right' }}>{r.hours_logged}h</td>
                <td style={{ ...td, textAlign: 'right' }}>
                  {r.retainer ? `${r.retainer.hours}h` : <span className="text-muted">—</span>}
                </td>
                <td style={{ ...td, textAlign: 'right', color: r.over ? 'var(--danger, #c0392b)' : undefined }}>
                  {r.hours_remaining == null ? <span className="text-muted">—</span> : `${r.hours_remaining}h`}
                </td>
                <td style={{ ...td, textAlign: 'right', fontWeight: r.over ? 700 : 400,
                  color: r.over ? 'var(--danger, #c0392b)' : undefined }}>
                  {/* Not capped at 100. A client at 140% is the row worth
                      seeing, and clamping it would hide exactly that. */}
                  {r.percent_used == null ? <span className="text-muted">—</span> : `${r.percent_used}%`}
                </td>
              </tr>
            ))}
            {!rows.length && (
              <tr><td style={td} colSpan={5}><span className="text-subtle">No active clients.</span></td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ─── Log ─────────────────────────────────────────────────────────────────── */

function LogScreen({ clients, onTimerChange }) {
  const toast = useToast();
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [rows, setRows] = useState([]);
  const [form, setForm] = useState({ client_id: '', hours: '', entry_date: new Date().toISOString().slice(0, 10), note: '' });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setRows(await api.get(`/time/entries?month=${month}`)); }
    catch (e) { toast(`Could not load entries: ${e.message}`, 'error'); }
    // eslint-disable-next-line
  }, [month]);

  useEffect(() => { load(); }, [load]);

  async function add() {
    setBusy(true);
    try {
      await api.post('/time/log', form);
      setForm(f => ({ ...f, hours: '', note: '' }));
      await load();
      await onTimerChange();
      toast('Logged.', 'success');
    } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  }

  async function remove(id) {
    try { await api.delete(`/time/entries/${id}`); await load(); }
    catch (e) { toast(e.message, 'error'); }
  }

  async function correct(row, hours) {
    const h = Number(hours);
    if (!Number.isFinite(h) || h <= 0) return;
    try { await api.patch(`/time/entries/${row.id}`, { hours: h }); await load(); }
    catch (e) { toast(e.message, 'error'); }
  }

  const total = rows.reduce((n, r) => n + (r.minutes || 0), 0);

  return (
    <div className="stack" style={{ gap: 'var(--s4)' }}>
      <div className="card">
        <div className="caption mb-3">Log time that has already happened</div>
        <div className="row wrap" style={{ gap: 'var(--s2)', alignItems: 'flex-end' }}>
          <select className="input" value={form.client_id} style={{ maxWidth: 220 }}
            onChange={e => setForm(f => ({ ...f, client_id: e.target.value }))}>
            <option value="">Client…</option>
            {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          {/* Hours, because that is how people say it. The server takes either
              and stores minutes. */}
          <input className="input" placeholder="Hours, e.g. 1.5" value={form.hours} style={{ maxWidth: 130 }}
            onChange={e => setForm(f => ({ ...f, hours: e.target.value }))} />
          <input className="input" type="date" value={form.entry_date} style={{ maxWidth: 160 }}
            onChange={e => setForm(f => ({ ...f, entry_date: e.target.value }))} />
          <input className="input" placeholder="Note (optional)" value={form.note} style={{ flex: 1, minWidth: 160 }}
            onChange={e => setForm(f => ({ ...f, note: e.target.value }))} />
          <button className="btn btn-secondary" onClick={add} disabled={busy || !form.client_id || !form.hours}>Add</button>
        </div>
      </div>

      <div className="row" style={{ gap: 'var(--s2)', alignItems: 'center' }}>
        <input className="input" type="month" value={month} onChange={e => setMonth(e.target.value)} style={{ maxWidth: 180 }} />
        <div className="body-sm text-muted">{formatMinutes(total)} this month</div>
      </div>

      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr className="caption">
              <th style={th}>Date</th>
              <th style={th}>Client</th>
              <th style={{ ...th, textAlign: 'right' }}>Hours</th>
              <th style={th}>Note</th>
              <th style={th} />
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.id} style={{ borderTop: '1px solid var(--card-border)' }}>
                <td style={td}>{String(r.entry_date).slice(0, 10)}</td>
                <td style={td}>{r.client_name}</td>
                <td style={{ ...td, textAlign: 'right' }}>
                  <input className="input" defaultValue={(r.minutes / 60).toFixed(2).replace(/\.00$/, '')}
                    style={{ width: 70, textAlign: 'right' }}
                    onBlur={e => {
                      const was = (r.minutes / 60).toFixed(2).replace(/\.00$/, '');
                      if (e.target.value !== was) correct(r, e.target.value);
                    }} />
                </td>
                <td style={td}>
                  <span className="body-sm">{r.note || <span className="text-muted">—</span>}</span>
                  {r.source === 'timer' && <span className="body-xs text-muted"> · timer</span>}
                </td>
                <td style={{ ...td, textAlign: 'right' }}>
                  <button className="btn btn-ghost body-xs" onClick={() => remove(r.id)}>Delete</button>
                </td>
              </tr>
            ))}
            {!rows.length && (
              <tr><td style={td} colSpan={5}><span className="text-subtle">Nothing logged this month.</span></td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ─── Retainers ───────────────────────────────────────────────────────────── */

// Setting retainers one at a time is right for a change and wrong for the
// first afternoon, when every client needs one. Paste the lot, see what was
// understood, then apply.
//
// The preview is not a nicety. Nothing is written until the matched client and
// the parsed numbers are on screen, because a retainer is the denominator of
// every burn figure after it: a line attached to the wrong client, or a fee
// read as 2 instead of 2000, is not a mistake anything downstream will catch.
function BulkRetainers({ clients, onDone }) {
  const toast = useToast();
  const [text, setText] = useState('');
  const [from, setFrom] = useState(new Date().toISOString().slice(0, 10));
  const [busy, setBusy] = useState(false);
  const parsed = parseRetainers(text, clients);

  async function apply() {
    const good = parsed.rows.filter(r => !r.error);
    if (!good.length) return;
    setBusy(true);
    let done = 0;
    const failed = [];
    // One PUT per client, reusing the guarded single-set route rather than a
    // bulk path: that route closes the outgoing retainer the day before the new
    // one inside a transaction, and a second way of writing these would be a
    // second place for that to be got wrong.
    for (const r of good) {
      try {
        await api.put(`/time/retainers/${r.client_id}`, {
          hours_per_month: r.hours, fee_amount: r.fee, currency: r.currency, effective_from: from,
        });
        done += 1;
      } catch (e) { failed.push(`${r.client_name}: ${e.message}`); }
    }
    setBusy(false);
    if (failed.length) toast(`${done} set, ${failed.length} failed. ${failed[0]}`, 'error');
    else { toast(`${done} retainer${done === 1 ? '' : 's'} set.`, 'success'); setText(''); }
    if (onDone) onDone();
  }

  return (
    <div className="card">
      <div className="caption mb-3">Paste several</div>
      <textarea className="textarea" rows={6} value={text} onChange={e => setText(e.target.value)}
        placeholder={'Falcon Enamelware, 10, 2000, GBP\nHillcroft Gardens, 20, 4000, GBP\nArchitourian, 5, 900, EUR'} />
      <div className="body-xs text-muted mt-1">
        One per line: client, hours a month, fee (optional), currency (optional, GBP).
        A spreadsheet paste works too. Nothing is written until you press Apply.
      </div>

      {!!parsed.rows.length && (
        <div className="card mt-3" style={{ padding: 0, overflow: 'hidden' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr className="caption">
                <th style={th}>Client</th>
                <th style={{ ...th, textAlign: 'right' }}>Hours</th>
                <th style={{ ...th, textAlign: 'right' }}>Fee</th>
                <th style={th} />
              </tr>
            </thead>
            <tbody>
              {parsed.rows.map((r, i) => (
                <tr key={i} style={{ borderTop: '1px solid var(--card-border)' }}>
                  <td style={td}>
                    {r.error
                      ? <span className="body-sm text-muted">{r.line}</span>
                      : r.client_name}
                  </td>
                  <td style={{ ...td, textAlign: 'right' }}>{r.error ? '' : `${r.hours}h`}</td>
                  <td style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {r.error ? '' : (r.fee == null ? <span className="text-muted">—</span> : `${r.currency} ${r.fee.toLocaleString()}`)}
                  </td>
                  <td style={td}>
                    {r.error
                      ? <span className="chip chip-danger">{r.error}</span>
                      : <span className="body-xs text-muted">ready</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="row" style={{ gap: 'var(--s2)', alignItems: 'flex-end', marginTop: 'var(--s3)' }}>
        <div className="field">
          <label className="field-label">Effective from</label>
          <input className="input" type="date" value={from} onChange={e => setFrom(e.target.value)} style={{ maxWidth: 160 }} />
        </div>
        <button className="btn btn-primary" onClick={apply} disabled={busy || !parsed.valid}>
          {busy ? 'Applying…' : `Apply ${parsed.valid || ''}`.trim()}
        </button>
        {!!parsed.errors && (
          <div className="body-xs text-muted">
            {parsed.errors} line{parsed.errors === 1 ? '' : 's'} will be skipped.
          </div>
        )}
      </div>
    </div>
  );
}

function Retainers({ clients }) {
  const toast = useToast();
  const [clientId, setClientId] = useState('');
  const [history, setHistory] = useState([]);
  const [form, setForm] = useState({ hours_per_month: '', fee_amount: '', currency: 'GBP', effective_from: new Date().toISOString().slice(0, 10), note: '' });

  useEffect(() => {
    if (!clientId) { setHistory([]); return; }
    api.get(`/time/retainers/${clientId}`).then(r => setHistory(r.history || []))
      .catch(e => toast(`Could not load retainers: ${e.message}`, 'error'));
    // eslint-disable-next-line
  }, [clientId]);

  async function save() {
    try {
      await api.put(`/time/retainers/${clientId}`, form);
      const r = await api.get(`/time/retainers/${clientId}`);
      setHistory(r.history || []);
      toast('Retainer set.', 'success');
    } catch (e) { toast(e.message, 'error'); }
  }

  return (
    <div className="stack" style={{ gap: 'var(--s4)' }}>
      <BulkRetainers clients={clients} onDone={() => { if (clientId) setClientId(clientId); }} />

      <div className="card">
        <div className="caption mb-3">Set a retainer</div>
        <div className="row wrap" style={{ gap: 'var(--s2)', alignItems: 'flex-end' }}>
          <select className="input" value={clientId} onChange={e => setClientId(e.target.value)} style={{ maxWidth: 220 }}>
            <option value="">Client…</option>
            {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <input className="input" placeholder="Hours a month" value={form.hours_per_month} style={{ maxWidth: 140 }}
            onChange={e => setForm(f => ({ ...f, hours_per_month: e.target.value }))} />
          <input className="input" placeholder="Fee (optional)" value={form.fee_amount} style={{ maxWidth: 140 }}
            onChange={e => setForm(f => ({ ...f, fee_amount: e.target.value }))} />
          {/* Per client, never converted. A burn table that adds currencies
              would be a number that looks right and is not. */}
          <select className="input" value={form.currency} style={{ maxWidth: 110 }}
            onChange={e => setForm(f => ({ ...f, currency: e.target.value }))}>
            <option value="GBP">GBP</option>
            <option value="USD">USD</option>
            <option value="EUR">EUR</option>
          </select>
          <input className="input" type="date" value={form.effective_from} style={{ maxWidth: 160 }}
            onChange={e => setForm(f => ({ ...f, effective_from: e.target.value }))} />
          <button className="btn btn-secondary" onClick={save} disabled={!clientId || !form.hours_per_month}>Save</button>
        </div>
        <div className="body-xs text-muted mt-2">
          Setting one from a date closes the previous one the day before, so a past month keeps
          being measured against the retainer that was actually in force.
        </div>
      </div>

      {!!history.length && (
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr className="caption">
                <th style={th}>From</th>
                <th style={th}>To</th>
                <th style={{ ...th, textAlign: 'right' }}>Hours</th>
                <th style={{ ...th, textAlign: 'right' }}>Fee</th>
              </tr>
            </thead>
            <tbody>
              {history.map(h => (
                <tr key={h.id} style={{ borderTop: '1px solid var(--card-border)' }}>
                  <td style={td}>{String(h.effective_from).slice(0, 10)}</td>
                  <td style={td}>{h.effective_to ? String(h.effective_to).slice(0, 10) : <span className="text-muted">current</span>}</td>
                  <td style={{ ...td, textAlign: 'right' }}>{Number(h.hours_per_month)}h</td>
                  <td style={{ ...td, textAlign: 'right' }}>
                    {h.fee_amount == null ? <span className="text-muted">—</span> : `${h.currency} ${Number(h.fee_amount).toLocaleString()}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* ─── bits ────────────────────────────────────────────────────────────────── */

const th = { padding: 'var(--s2) var(--s3)', textAlign: 'left' };
const td = { padding: 'var(--s2) var(--s3)', verticalAlign: 'middle' };

function formatMinutes(mins) {
  const m = Math.max(0, Math.round(mins || 0));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (!h) return `${r}m`;
  return r ? `${h}h ${r}m` : `${h}h`;
}
