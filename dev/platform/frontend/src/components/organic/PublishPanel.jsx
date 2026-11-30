import React, { useEffect, useState } from 'react';
import { api } from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { roWrite } from '../../utils/readOnly';
import PipelineStep from './PipelineStep';
import AutopilotPanel from './AutopilotPanel';

// Pipeline → Publish. Pick a saved draft → choose destination (WordPress,
// Shopify blog, clipboard, DOCX export) → publish now or schedule. Every
// publish goes through the connectors we already hold, no new credentials
// to ask the client for. Auto-publishing is gated on an explicit AM click
// — no silent posting from the generator (that's the "scaled content
// abuse" Google penalises).
export default function PublishPanel({ clientId, onNext }) {
  const { readOnly } = useAuth();
  const [drafts, setDrafts] = useState([]);
  const [connectors, setConnectors] = useState([]);
  const [activeDraft, setActiveDraft] = useState(null);
  const [platform, setPlatform] = useState('wordpress');
  const [connectorId, setConnectorId] = useState('');
  const [scheduledAt, setScheduledAt] = useState('');
  const [statusOverride, setStatusOverride] = useState('draft');
  const [publishing, setPublishing] = useState(false);
  const [err, setErr] = useState(null);
  const [lastResult, setLastResult] = useState(null);

  useEffect(() => {
    api.get(`/seo/clients/${clientId}/drafts`).then(r => setDrafts(r.drafts || [])).catch(() => {});
    api.get(`/connectors/client/${clientId}`).then(setConnectors).catch(() => {});
  }, [clientId]);

  // The WordPress plugin connector publishes via the plugin's draft route
  // (bypasses the WAF) alongside the classic WooCommerce REST connector.
  // (Shopify stays on the custom-OAuth connector — the public app's token is
  // read-only, so it can't create blog articles.)
  const wpConnectors = connectors.filter(c => ['woocommerce', 'wordpress_plugin'].includes(c.connector_type) && c.status === 'active');
  const shopifyConnectors = connectors.filter(c => c.connector_type === 'shopify' && c.status === 'active');

  // When platform changes, reset connector selection.
  useEffect(() => {
    if (platform === 'wordpress') setConnectorId(wpConnectors[0]?.id || '');
    else if (platform === 'shopify') setConnectorId(shopifyConnectors[0]?.id || '');
    else setConnectorId('');
    /* eslint-disable-next-line */
  }, [platform, connectors.length]);

  async function publishNow() {
    if (!activeDraft) return;
    if ((platform === 'wordpress' || platform === 'shopify') && !connectorId) {
      setErr(`No ${platform} connector available — connect one on the Setup tab first.`);
      return;
    }
    setPublishing(true);
    setErr(null);
    setLastResult(null);
    try {
      const result = await api.post(`/drafts/${activeDraft.id}/publish`, {
        platform,
        connector_id: connectorId || null,
        scheduled_at: scheduledAt || null,
        status_override: statusOverride,
      });
      setLastResult(result);
    } catch (e) { setErr(e.message); }
    finally { setPublishing(false); }
  }

  async function copyToClipboard() {
    if (!activeDraft) return;
    try {
      const md = await fetch(`/api/seo/drafts/${activeDraft.id}/export/md`, {
        credentials: 'include',
      }).then(r => r.text());
      await navigator.clipboard.writeText(md);
      setLastResult({ status: 'copied', platform: 'clipboard' });
      // Record the export as a publication so the AM has a record.
      await api.post(`/drafts/${activeDraft.id}/publish`, { platform: 'clipboard' }).catch(() => {});
    } catch (e) { setErr(e.message); }
  }

  function downloadDocx() {
    if (!activeDraft) return;
    const url = `/api/seo/drafts/${activeDraft.id}/export/docx`;
    fetch(url, { credentials: 'include' })
      .then(r => r.blob())
      .then(blob => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `${(activeDraft.title || 'draft').replace(/[^a-z0-9-]+/gi, '-')}.docx`;
        document.body.appendChild(a); a.click();
        document.body.removeChild(a); URL.revokeObjectURL(a.href);
      });
  }

  return (
    <PipelineStep
      num={4} title="Publish" onNext={onNext} nextLabel="Promote it"
      tagline="Push the draft to WordPress or Shopify directly — schedule for later, or publish now. Squarespace and others: copy plain markdown to the clipboard or download as DOCX."
    >
      {/* Above the empty-state branch, not inside it. The moment you most want
          to switch the autopilot on is when there are no drafts yet, and a
          control that disappears exactly then is a control nobody finds. */}
      <AutopilotPanel clientId={clientId} />

      {!drafts.length ? (
        <div style={{ color: 'var(--text-subtle)', padding: 'var(--s5)', fontSize: 'var(--fs-body)' }}>
          No drafts yet. Generate one on the Draft step first.
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: '320px 1fr', gap: 'var(--s6)' }}>
          <div>
            <div className="caption mb-3">Pick a draft</div>
            {drafts.map(d => (
              <div key={d.id} className="card"
                style={{ padding: 'var(--s3)', marginBottom: 'var(--s2)', cursor: 'pointer',
                  background: d.id === activeDraft?.id ? 'var(--accent-soft)' : 'var(--surface)' }}
                onClick={() => { setActiveDraft(d); setLastResult(null); }}>
                <div style={{ fontWeight: 600, fontSize: 'var(--fs-body)' }}>{d.title}</div>
                <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', marginTop: 'var(--s1)' }}>
                  {d.word_count?.toLocaleString() || 0} words · {d.status}
                </div>
                {(d.publications || []).length > 0 && (
                  <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--positive)', marginTop: 'var(--s1)' }}>
                    ✓ {d.publications.map(p => `${p.platform}${p.status === 'failed' ? ' (failed)' : ''}`).join(', ')}
                  </div>
                )}
              </div>
            ))}
          </div>

          <div>
            {!activeDraft ? (
              <div style={{ color: 'var(--text-subtle)', padding: 'var(--s5)' }}>Pick a draft on the left.</div>
            ) : (
              <div className="card">
                <div className="caption mb-3">Publish "{activeDraft.title}"</div>

                <div style={{ marginBottom: 'var(--s4)' }}>
                  <div className="caption mb-2" style={{ fontSize: 'var(--fs-caption)' }}>Destination</div>
                  <div style={{ display: 'flex', gap: 'var(--s2)', flexWrap: 'wrap' }}>
                    {[
                      { k: 'wordpress', label: 'WordPress', disabled: !wpConnectors.length, reason: 'connect WooCommerce' },
                      { k: 'shopify',   label: 'Shopify blog', disabled: !shopifyConnectors.length, reason: 'connect Shopify' },
                      { k: 'clipboard', label: 'Copy to clipboard' },
                      { k: 'docx',      label: 'Download .docx' },
                    ].map(p => (
                      <button key={p.k}
                        onClick={() => !p.disabled && setPlatform(p.k)}
                        disabled={p.disabled}
                        title={p.disabled ? `Unavailable — ${p.reason}` : ''}
                        className={`btn btn-sm ${platform === p.k && !p.disabled ? 'btn-primary' : 'btn-secondary'}`}
                        style={p.disabled ? { opacity: 0.4, cursor: 'not-allowed' } : {}}>
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                {platform === 'wordpress' && wpConnectors.length > 1 && (
                  <div style={{ marginBottom: 'var(--s4)' }}>
                    <div className="caption mb-2" style={{ fontSize: 'var(--fs-caption)' }}>WordPress site</div>
                    <select className="select" value={connectorId} onChange={e => setConnectorId(e.target.value)}>
                      {wpConnectors.map(c => <option key={c.id} value={c.id}>{c.store_label || c.id}</option>)}
                    </select>
                  </div>
                )}

                {(platform === 'wordpress' || platform === 'shopify') && (
                  <>
                    <div style={{ marginBottom: 'var(--s4)' }}>
                      <div className="caption mb-2" style={{ fontSize: 'var(--fs-caption)' }}>How</div>
                      <div style={{ display: 'flex', gap: 'var(--s2)' }}>
                        {[
                          { k: 'draft',    label: 'Save as draft (recommended)' },
                          { k: 'publish',  label: 'Publish live now' },
                        ].map(o => (
                          <button key={o.k} onClick={() => setStatusOverride(o.k)}
                            className={`btn btn-sm ${statusOverride === o.k ? 'btn-primary' : 'btn-secondary'}`}>
                            {o.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div style={{ marginBottom: 'var(--s4)' }}>
                      <div className="caption mb-2" style={{ fontSize: 'var(--fs-caption)' }}>Or schedule for later (optional)</div>
                      <input className="input" type="datetime-local" value={scheduledAt}
                        onChange={e => setScheduledAt(e.target.value)} />
                    </div>
                  </>
                )}

                <div style={{ marginTop: 'var(--s4)' }}>
                  {platform === 'docx' ? (
                    <button onClick={downloadDocx} className="btn btn-primary">Download .docx</button>
                  ) : platform === 'clipboard' ? (
                    <button onClick={copyToClipboard} className="btn btn-primary">Copy markdown to clipboard</button>
                  ) : (
                    <button className="btn btn-primary" {...roWrite(readOnly, { onClick: publishNow, disabled: publishing })}>
                      {publishing ? 'Publishing…' : scheduledAt ? 'Schedule publish' : (statusOverride === 'publish' ? 'Publish live now' : 'Save as draft')}
                    </button>
                  )}
                </div>

                {err && <div className="callout callout-danger" style={{ marginTop: 'var(--s3)' }}>{err}</div>}
                {lastResult && (
                  <div className="callout" style={{ marginTop: 'var(--s3)', background: 'var(--positive-soft)', color: 'var(--positive)', padding: 'var(--s3)', borderRadius: 'var(--r-sm)' }}>
                    {lastResult.status === 'copied' ? '✓ Markdown copied to clipboard.' :
                     lastResult.status === 'scheduled' ? `✓ Scheduled for ${new Date(lastResult.scheduled_at).toLocaleString('en-GB')}` :
                     lastResult.status === 'published' ? <>✓ Published.{lastResult.external_url && <> <a href={lastResult.external_url} target="_blank" rel="noreferrer">View live post →</a></>}</> :
                     `✓ ${lastResult.status}`}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </PipelineStep>
  );
}
