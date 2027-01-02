// Where the browser extension lands.
//
// The extension reads an article's own published data in the tab you are
// looking at and opens this screen with it in the URL fragment. You pick the
// client, check it is the right piece, and log it.
//
// Why a fragment: the extension holds no credential and never talks to the
// API. A fragment is not sent to any server, so the capture goes from the
// extension to this page and nowhere else, and the POST happens from here with
// the session cookie the browser already has. Nothing to store in an extension
// profile, nothing to leak, nothing new to authenticate.
//
// Why the extension exists at all: Corbel can read most of the design press from
// a pasted link. It fails on two things, and neither is a paywall. A Cloudflare
// rule or a WAF returns 403 to a datacentre IP, and a JS-rendered page returns
// a shell with no article in it. Both happen on free pieces as much as walled
// ones. The browser you are already using is not blocked and has already run
// the JavaScript.

import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../utils/api';
import { useToast } from '../context/ToastContext';
import useDocumentTitle from '../hooks/useDocumentTitle';
import PageShell from '../components/shells/PageShell';
import { CaptureCard, ProvenanceLine, RawCaptureDisclosure } from '../components/CoverageCapture';

const IDENTIFYING = [
  ['publication', 'Publication'],
  ['journalist', 'Journalist'],
  ['title', 'Headline'],
  ['date', 'Date'],
];

const STATUS_WORDS = {
  pitched: 'Pitched', pending: 'Pending', no_response: 'No response',
  confirmed: 'Confirmed', interview_prep: 'Interview prep', new: 'New',
};

/** What the extension put in the fragment, or null. */
function readFragment() {
  const raw = (window.location.hash || '').replace(/^#/, '');
  if (!raw) return null;
  try {
    const parsed = JSON.parse(decodeURIComponent(raw));
    if (!parsed || typeof parsed !== 'object' || !parsed.url) return null;
    return parsed;
  } catch (e) { return null; }
}

export default function CoverageCapturePage() {
  useDocumentTitle('Log coverage');
  const toast = useToast();
  const navigate = useNavigate();

  // Read once, on mount, and then clear it from the address bar. The capture
  // is in hand; leaving it in the URL means a bookmark or a shared link
  // carrying a stale copy of somebody's page.
  const [payload] = useState(readFragment);
  useEffect(() => {
    if (window.location.hash) {
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, []);

  const [clients, setClients] = useState([]);
  const [clientId, setClientId] = useState('');
  const [fields, setFields] = useState(null);
  const [matches, setMatches] = useState([]);
  const [choice, setChoice] = useState('new');
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(null);
  const [correcting, setCorrecting] = useState(false);

  useEffect(() => {
    api.get('/clients')
      .then((rows) => setClients((rows || []).filter((c) => c.active !== false)))
      .catch((e) => toast(e.message, 'error'));
  }, [toast]);

  const missing = useMemo(
    () => (fields ? IDENTIFYING.filter(([k]) => !String(fields[k] || '').trim()) : []),
    [fields]
  );

  async function read(id) {
    if (!id || !payload) return;
    setReading(true);
    try {
      const r = await api.post(`/pr/clients/${id}/coverage/capture`, payload);
      setFields({ ...r.fields });
      setMatches(r.matches || []);
      setChoice('new');
    } catch (e) { toast(e.message, 'error'); }
    finally { setReading(false); }
  }

  function pickClient(id) {
    setClientId(id);
    setFields(null);
    setMatches([]);
    read(id);
  }

  async function save() {
    if (!fields || !clientId) return;
    if (!fields.publication && !fields.title) { toast('Need at least a publication or headline.', 'error'); return; }
    setSaving(true);
    try {
      const body = { fields, source: 'extension' };
      if (choice !== 'new') body.merge_id = choice;
      const r = await api.post(`/pr/clients/${clientId}/coverage/log`, body);
      setSaved({ merged: r.merged, clientId });
    } catch (e) { toast(e.message, 'error'); }
    finally { setSaving(false); }
  }

  const setF = (k, v) => setFields((prev) => ({ ...prev, [k]: v }));
  const client = clients.find((c) => c.id === clientId);

  // Nothing in the fragment: somebody opened this screen directly, or the
  // extension could not hand anything over. Say so and point at the route
  // that does not need it.
  if (!payload) {
    return (
      <PageShell title="Log coverage">
        <div className="card">
          <h3 className="h3 mb-2">Nothing was handed over</h3>
          <p className="body-sm text-muted" style={{ marginTop: 0 }}>
            This screen opens when you press the October Coverage Capture button on an article.
            Open the article, press the button, and it lands here with the page's own data.
          </p>
          <p className="body-sm text-muted">
            To log a piece from its link instead, open the client, go to PR → Coverage, and use <strong>From a link</strong>.
          </p>
          <button className="btn btn-secondary" onClick={() => navigate('/clients')}>Go to clients</button>
        </div>
      </PageShell>
    );
  }

  if (saved) {
    return (
      <PageShell title="Logged">
        <div className="card">
          <h3 className="h3 mb-2">{saved.merged ? 'Merged and marked published' : 'Logged as published'}</h3>
          <p className="body-sm text-muted" style={{ marginTop: 0 }}>
            {fields.title ? `“${fields.title}” is` : 'The piece is'} on {client ? client.name : 'the client'}’s editorial log.
          </p>
          <div className="row" style={{ gap: 'var(--s2)' }}>
            <button className="btn btn-primary" onClick={() => navigate(`/clients/${saved.clientId}/pr/coverage`)}>
              Open the editorial log
            </button>
            <button className="btn btn-secondary" onClick={() => window.close()}>Close this tab</button>
          </div>
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell title="Log coverage from the page">
      <div className="card" style={{ maxWidth: 640 }}>
        <label className="field" style={{ marginBottom: 'var(--s4)' }}>
          <span className="field-label">Client</span>
          <select className="input" value={clientId} onChange={(e) => pickClient(e.target.value)} autoFocus>
            <option value="">Which client is this coverage for?</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>

        {reading && <p className="body-sm text-subtle">Reading what the page sent…</p>}

        {fields && (
          <div style={{ marginTop: 'var(--s4)' }}>
            <CaptureCard fields={fields}>
              <ProvenanceLine capture={fields.capture} />
              <RawCaptureDisclosure capture={fields} url={fields.url} />
            </CaptureCard>

            {missing.length > 0 && (
              <p className="body-sm" style={{ color: 'var(--warning)', marginTop: 'var(--s3)', marginBottom: 0 }}>
                {missing.length === 1
                  ? `The ${missing[0][1].toLowerCase()} is not in the page's own data. Fill it in below.`
                  : `${missing.length} fields are not in the page's own data. Fill them in below.`}
              </p>
            )}

            {(correcting || missing.length > 0) && (
              <div className="stack stack-sm" style={{ marginTop: 'var(--s3)' }}>
                {(correcting ? IDENTIFYING : missing).map(([k, label]) => (
                  <label className="field" key={k}>
                    <span className="field-label">{label}</span>
                    <input className="input" type={k === 'date' ? 'date' : 'text'}
                      value={fields[k] || ''} onChange={(e) => setF(k, e.target.value)} />
                  </label>
                ))}
              </div>
            )}

            {!correcting && (
              <p style={{ marginTop: 'var(--s3)', marginBottom: 0 }}>
                <button type="button" className="btn-link" onClick={() => setCorrecting(true)}>Correct these details</button>
              </p>
            )}

            {matches.length > 0 && (
              <div style={{ marginTop: 'var(--s4)' }}>
                <div className="callout callout-warning" style={{ marginBottom: 'var(--s2)' }}>
                  {client ? client.name : 'This client'} already has {matches.length} open {matches.length === 1 ? 'entry' : 'entries'} on this outlet. Merge into one, or log as new?
                </div>
                <label style={radioRow}>
                  <input type="radio" name="merge" checked={choice === 'new'} onChange={() => setChoice('new')} />
                  <span><strong>Log as a new published entry</strong></span>
                </label>
                {matches.map((m) => (
                  <label key={m.id} style={radioRow}>
                    <input type="radio" name="merge" checked={choice === m.id} onChange={() => setChoice(m.id)} />
                    <span>
                      <strong>Merge into:</strong> {m.story_title || '(untitled)'} ·{' '}
                      <span className="text-subtle">
                        {m.outlet}{m.contact ? ` · ${m.contact}` : ''} · {STATUS_WORDS[m.status] || m.status}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            )}

            <div className="row" style={{ gap: 'var(--s2)', marginTop: 'var(--s4)' }}>
              <button className="btn btn-primary" disabled={saving} onClick={save}>
                {saving ? 'Saving…' : (choice === 'new' ? 'Log as published' : 'Merge & mark published')}
              </button>
            </div>
          </div>
        )}

        {!fields && !reading && (
          <p className="body-sm text-subtle" style={{ margin: 0 }}>
            {payload.url}
          </p>
        )}
      </div>
    </PageShell>
  );
}

const radioRow = { display: 'flex', alignItems: 'center', gap: 'var(--s3)', padding: 'var(--s2) var(--s1)', cursor: 'pointer' };
