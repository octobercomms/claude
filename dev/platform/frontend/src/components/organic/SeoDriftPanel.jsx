// SEO drift — Integration E. "Git for SEO": capture a baseline of the client's
// SEO signals (rankings, site-audit score/issues, backlinks, authority) before
// a risky change, then compare current signals against it and severity-code
// every regression. Reads tables Corbel already populates — no external API call.

import React, { useEffect, useState } from 'react';
import { api } from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { roWrite } from '../../utils/readOnly';

const SEV = {
  critical: { label: 'Critical', tone: 'var(--negative)', soft: 'var(--negative-soft)' },
  warning:  { label: 'Warning',  tone: 'var(--warning)',  soft: 'var(--warning-soft)' },
  info:     { label: 'Info',     tone: 'var(--text-muted)', soft: 'var(--surface-sunken)' },
};

export default function SeoDriftPanel({ clientId }) {
  const { readOnly } = useAuth();
  const [baselines, setBaselines] = useState([]);
  const [selected, setSelected] = useState('');
  const [label, setLabel] = useState('');
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  // Clear the previous client's state before loading this one's.
  //
  // The same shape that had Architourian's Strategist showing Falcon's
  // briefing: `selected` survived the client change, so the guard in `load`
  // kept the old client's baseline id. Here the consequences were a stale
  // drift report left on screen under the new client's name, and a Compare
  // that sends the wrong id and comes back "Baseline not found".
  //
  // Nothing leaked: `compareToBaseline` looks the baseline up with
  // `WHERE id = $1 AND client_id = $2`, so the wrong id finds nothing.
  useEffect(() => {
    setBaselines([]);
    setSelected('');
    setReport(null);
    setErr(null);
    load(true);
    /* eslint-disable-line */
  }, [clientId]);

  async function load(pick = false) {
    setLoading(true);
    try {
      const { baselines: b } = await api.get(`/seo/clients/${clientId}/drift/baselines`);
      setBaselines(b || []);
      // Functional, because on a client change this runs in the same tick as
      // the reset above and a value read from the closure is still the
      // previous client's.
      if (b && b.length) setSelected(cur => (pick || !cur) ? b[0].id : cur);
    } catch (e) { setErr(e.message); }
    finally { setLoading(false); }
  }

  async function capture() {
    setBusy(true); setErr(null);
    try {
      await api.post(`/seo/clients/${clientId}/drift/baselines`, { label: label.trim() || null });
      setLabel('');
      await load();
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  }

  async function compare() {
    setBusy(true); setErr(null); setReport(null);
    try {
      const q = selected ? `?baseline_id=${selected}` : '';
      setReport(await api.get(`/seo/clients/${clientId}/drift/compare${q}`));
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  }

  async function remove(id) {
    if (!confirm('Delete this baseline?')) return;
    try {
      await api.delete(`/seo/clients/${clientId}/drift/baselines/${id}`);
      if (selected === id) { setSelected(''); setReport(null); }
      await load();
    } catch (e) { setErr(e.message); }
  }

  const fmtDate = (d) => new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

  return (
    <div>
      <div className="mb-5">
        <div className="caption">SEO drift</div>
        <h2 className="h2 mt-2">Catch it when a change quietly hurts your SEO</h2>
        <p className="body-sm text-muted mt-2" style={{ maxWidth: 760 }}>
          A <strong>baseline</strong> is a saved snapshot of where the site's SEO stands right now — its keyword
          rankings, site-audit health, backlinks and domain authority. Think of it as a "before" photo.
        </p>
      </div>

      {/* Plain-language how-it-works, because "baseline / drift" isn't obvious. */}
      <div className="card mb-5" style={{ background: 'var(--surface-sunken)' }}>
        <div className="caption mb-3">How it works</div>
        <ol className="body-sm" style={{ margin: 0, paddingLeft: 'var(--s5)', display: 'grid', gap: 'var(--s2)', maxWidth: 820 }}>
          <li><strong>Capture a baseline before a risky change</strong> — a site migration, a redesign, or a big content rewrite. Give it a name like "Pre-migration" so you remember what it marks.</li>
          <li><strong>Make your change</strong> and let a week or two pass for rankings to settle.</li>
          <li><strong>Hit "Compare to now"</strong> — it checks today's rankings, audit health, backlinks and authority against the snapshot and flags anything that dropped, colour-coded by how serious it is.</li>
        </ol>
        <p className="body-xs text-subtle mt-3" style={{ maxWidth: 820 }}>
          The point: a migration or redesign can tank your rankings without anyone noticing for weeks. A baseline turns
          "did that change hurt us?" into a one-click answer. If you're not mid-change, there's nothing to do here yet.
        </p>
      </div>

      <div className="card mb-5">
        <div className="caption mb-2">Capture a baseline</div>
        <div className="row between center" style={{ gap: 'var(--s3)', flexWrap: 'wrap' }}>
          <div className="row" style={{ gap: 'var(--s2)', flex: 1, minWidth: 260 }}>
            <input className="input" value={label} onChange={e => setLabel(e.target.value)} placeholder="Name it — e.g. Pre-migration, Before redesign"
              style={{ flex: 1 }} />
            <button className="btn btn-primary" {...roWrite(readOnly, { onClick: capture, disabled: busy })}>
              {busy ? 'Working…' : '⦿ Capture baseline'}
            </button>
          </div>
        </div>
      </div>

      {err && <div className="callout callout-danger mb-3">{err}</div>}

      {loading ? (
        <div style={{ color: 'var(--text-subtle)', padding: 'var(--s5)' }}>Loading…</div>
      ) : !baselines.length ? (
        <div style={{ color: 'var(--text-subtle)', padding: 'var(--s5)', fontSize: 'var(--fs-body)' }}>
          No baselines yet. Capture one above — it takes a snapshot of the current SEO signals to compare against later.
        </div>
      ) : (
        <>
          <div className="row between center mb-4" style={{ gap: 'var(--s3)', flexWrap: 'wrap' }}>
            <div className="row center" style={{ gap: 'var(--s2)', flexWrap: 'wrap' }}>
              <span className="body-sm text-muted">Compare against</span>
              <select value={selected} onChange={e => setSelected(e.target.value)} className="input"
                style={{ minWidth: 260 }}>
                {baselines.map(b => (
                  <option key={b.id} value={b.id}>{b.label ? `${b.label} — ` : ''}{fmtDate(b.captured_at)}</option>
                ))}
              </select>
              <button className="btn btn-secondary" {...roWrite(readOnly, { onClick: compare, disabled: busy || !selected })}>
                {busy ? 'Comparing…' : 'Compare to now'}
              </button>
            </div>
            {selected && (
              <button onClick={() => remove(selected)} className="btn btn-ghost btn-sm" style={{ color: 'var(--negative)' }}>Delete baseline</button>
            )}
          </div>

          {report && (
            report.changes.length === 0 ? (
              <div className="card"><p className="body-sm text-subtle">No material changes since <strong>{report.baseline.label || fmtDate(report.baseline.captured_at)}</strong>. Steady. 🎉</p></div>
            ) : (
              <>
                <div className="grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)', gap: 'var(--s3)', marginBottom: 'var(--s4)', maxWidth: 420 }}>
                  {['critical', 'warning', 'info'].map(s => (
                    <div key={s} className="card" style={{ padding: 'var(--s3) var(--s3)' }}>
                      <div className="caption">{SEV[s].label}</div>
                      <div style={{ fontSize: 'var(--fs-section)', fontWeight: 800, marginTop: 'var(--s1)', color: SEV[s].tone }}>{report.summary[s] || 0}</div>
                    </div>
                  ))}
                </div>
                <p className="body-xs text-subtle mb-3">
                  vs <strong>{report.baseline.label || 'baseline'}</strong> captured {fmtDate(report.baseline.captured_at)}.
                </p>
                <div className="stack" style={{ gap: 'var(--s2)' }}>
                  {report.changes.map((c, i) => (
                    <div key={i} className="card" style={{ padding: 'var(--s3) var(--s3)', borderLeft: `3px solid ${SEV[c.severity].tone}` }}>
                      <div className="row between center" style={{ gap: 'var(--s3)' }}>
                        <div style={{ minWidth: 0 }}>
                          <span style={{ fontSize: 'var(--fs-caption)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: 'var(--text-subtle)' }}>{c.area}</span>
                          <div style={{ fontSize: 'var(--fs-body)', fontWeight: 600 }}>{c.metric}</div>
                        </div>
                        <div style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <span style={{ fontSize: 'var(--fs-body)', fontWeight: 700, color: c.direction === 'up' ? 'var(--positive)' : SEV[c.severity].tone }}>
                            {c.from ?? '—'} → {c.to ?? '—'} {c.direction === 'up' ? '↑' : '↓'}
                          </span>
                          {c.note && <div className="body-xs text-subtle">{c.note}</div>}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )
          )}
        </>
      )}
    </div>
  );
}
