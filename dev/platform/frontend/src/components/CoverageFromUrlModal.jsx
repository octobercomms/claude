// PR → Coverage → "From a link". Paste a coverage URL; Corbel reads the
// publisher's own article data and shows you the piece. You check it is the
// right article and log it.
//
// It used to show four text inputs holding what an AI had guessed, and ask the
// operator to verify each one against a page he probably did not have open:
// four decisions and a click. Most pages now answer every field from their own
// NewsArticle block, so the common path is one decision, "is this the right
// article", and the form only appears for what is actually missing.
//
// The card and a full form together would be the same facts printed twice,
// thirty pixels apart, which reads as a draft. So: card always, inputs only
// for blanks, and a quiet link for the rare correction.

import React, { useMemo, useState } from 'react';
import { api } from '../utils/api';
import { useToast } from '../context/ToastContext';
import { CaptureCard, ProvenanceLine, RawCaptureDisclosure } from './CoverageCapture';

// The four that identify a piece. Anything blank here needs a person.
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

/** The hostname as a publication name, for a page we could not read at all. */
function hostAsPublication(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch (e) { return ''; }
}

export default function CoverageFromUrlModal({ clientId, onClose, onSaved }) {
  const toast = useToast();
  const [url, setUrl] = useState('');
  const [step, setStep] = useState('input'); // input → review
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fields, setFields] = useState({});
  const [matches, setMatches] = useState([]);
  const [choice, setChoice] = useState('new');
  // A fetch that failed is not a toast. The message says what to do next and
  // the toast gives it 3.5 seconds, so it stays on screen until the modal
  // closes, and the form opens underneath with the URL kept.
  const [failure, setFailure] = useState('');
  const [correcting, setCorrecting] = useState(false);

  const missing = useMemo(
    () => IDENTIFYING.filter(([k]) => !String(fields[k] || '').trim()),
    [fields]
  );
  const showForm = correcting || missing.length > 0;

  async function extract() {
    const u = url.trim();
    if (!/^https?:\/\//i.test(u)) { toast('Paste a full http(s) URL.', 'error'); return; }
    setLoading(true);
    setFailure('');
    try {
      const r = await api.post(`/pr/clients/${clientId}/coverage/extract`, { url: u });
      setFields({ ...r.fields });
      setMatches(r.matches || []);
      setChoice('new');
      setCorrecting(false);
      setStep('review');
    } catch (e) {
      // Straight into the manual form rather than back to an empty box: a
      // blocked publisher should cost one extra step, not the whole flow.
      setFailure(e.message || 'Could not read that page.');
      setFields({ url: u, publication: hostAsPublication(u), access: 'unknown' });
      setMatches([]);
      setChoice('new');
      setCorrecting(true);
      setStep('review');
    } finally { setLoading(false); }
  }

  async function save() {
    if (!fields.publication && !fields.title) { toast('Need at least a publication or headline.', 'error'); return; }
    setSaving(true);
    try {
      const body = { fields };
      if (choice !== 'new') body.merge_id = choice;
      const r = await api.post(`/pr/clients/${clientId}/coverage/log`, body);
      toast(r.merged ? 'Merged into the existing entry and marked published.' : 'Logged as published.', 'success');
      onSaved && onSaved();
      onClose();
    } catch (e) { toast(e.message, 'error'); }
    finally { setSaving(false); }
  }

  const setF = (k, v) => setFields(prev => ({ ...prev, [k]: v }));

  return (
    <div className="modal-backdrop" onClick={() => !saving && onClose()}>
      <div className="modal" onClick={e => e.stopPropagation()} style={{ width: 'min(620px, 100%)' }}>
        <div className="modal-head">
          <h2 style={{ fontSize: 'var(--fs-title)', fontWeight: 700, margin: 0 }}>Log coverage from a link</h2>
          <button type="button" onClick={onClose} className="modal-close" aria-label="Close">×</button>
        </div>

        {step === 'input' && (
          <>
            <p className="body-sm text-muted" style={{ marginTop: 0 }}>
              Paste the URL of a published article. Corbel reads the publication's own article data:
              headline, byline, date, standfirst and lead image.
            </p>
            <div className="row" style={{ gap: 'var(--s2)', flexWrap: 'wrap' }}>
              <input className="input" style={{ flex: 1 }} placeholder="https://…" value={url}
                onChange={e => setUrl(e.target.value)} onKeyDown={e => e.key === 'Enter' && extract()} autoFocus />
              <button className="btn btn-primary" onClick={extract} disabled={loading}>{loading ? 'Reading…' : 'Read page'}</button>
            </div>
            <p className="body-xs text-subtle" style={{ marginTop: 'var(--s2)' }}>
              A publication that blocks us returns nothing. Use the browser extension for those,
              or fill the fields in by hand.
            </p>
          </>
        )}

        {step === 'review' && (
          <>
            {failure ? (
              <div className="callout callout-warning" style={{ marginBottom: 'var(--s3)' }}>
                {failure}
              </div>
            ) : (
              <CaptureCard fields={fields}>
                <ProvenanceLine capture={fields.capture} />
                <RawCaptureDisclosure capture={fields.capture ? fields : null} url={fields.url} />
              </CaptureCard>
            )}

            {!failure && missing.length > 0 && (
              <p className="body-sm" style={{ color: 'var(--warning)', marginTop: 'var(--s3)', marginBottom: 0 }}>
                {missing.length === 1
                  ? `The ${missing[0][1].toLowerCase()} is not on the page. Fill it in below.`
                  : `${missing.length} fields are not on the page. Fill them in below.`}
              </p>
            )}

            {showForm && (
              <div className="stack stack-sm" style={{ marginTop: 'var(--s3)' }}>
                {(correcting ? IDENTIFYING : missing).map(([k, label]) => (
                  <label className="field" key={k}>
                    <span className="field-label">{label}</span>
                    <input className="input" type={k === 'date' ? 'date' : 'text'}
                      value={fields[k] || ''} onChange={e => setF(k, e.target.value)} />
                  </label>
                ))}
                {correcting && (
                  <label className="field">
                    <span className="field-label">Standfirst</span>
                    <textarea className="input" rows={2} value={fields.standfirst || ''}
                      onChange={e => setF('standfirst', e.target.value)}
                      placeholder="The publication's own summary of the piece" />
                  </label>
                )}
              </div>
            )}

            {!failure && !correcting && (
              <p style={{ marginTop: 'var(--s3)', marginBottom: 0 }}>
                <button type="button" className="btn-link" onClick={() => setCorrecting(true)}>Correct these details</button>
              </p>
            )}

            {matches.length > 0 && (
              <div style={{ marginTop: 'var(--s4)' }}>
                <div className="callout callout-warning" style={{ marginBottom: 'var(--s2)' }}>
                  This client already has {matches.length} open {matches.length === 1 ? 'entry' : 'entries'} on this outlet. Merge into one, or log as new?
                </div>
                <label style={radioRow}>
                  <input type="radio" name="merge" checked={choice === 'new'} onChange={() => setChoice('new')} />
                  <span><strong>Log as a new published entry</strong></span>
                </label>
                {matches.map(m => (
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
              <button className="btn btn-primary" onClick={save} disabled={saving}>
                {saving ? 'Saving…' : (choice === 'new' ? 'Log as published' : 'Merge & mark published')}
              </button>
              <button className="btn btn-secondary" onClick={() => { setStep('input'); setFailure(''); }} disabled={saving}>Back</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

const radioRow = { display: 'flex', alignItems: 'center', gap: 'var(--s3)', padding: 'var(--s2) var(--s1)', cursor: 'pointer' };
