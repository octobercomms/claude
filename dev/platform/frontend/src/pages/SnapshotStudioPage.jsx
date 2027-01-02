import React, { useEffect, useRef, useState } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { SECTIONS, slugForTab } from '../nav/sections';
import { api } from '../utils/api';
import { useToast } from '../context/ToastContext';
import useDocumentTitle from '../hooks/useDocumentTitle';

// Snapshot Studio cockpit — draft on the left (live preview), curate on the
// right (lead fields · asset tray · refine chat). Admin-only.
export default function SnapshotStudioPage() {
  useDocumentTitle('Snapshot Studio');
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [params, setParams] = useSearchParams();

  const [lead, setLead] = useState(null);
  const [busy, setBusy] = useState(null);      // 'gather' | 'refine' | null
  const [bust, setBust] = useState(0);          // force preview reload
  const [msg, setMsg] = useState('');
  const [log, setLog] = useState([]);
  const fileRef = useRef(null);
  const gatheredOnce = useRef(false);

  useEffect(() => { load(); /* eslint-disable-line */ }, [id]);

  async function load() {
    try {
      const l = await api.get(`/leads/${id}`);
      setLead(l);
      if (params.get('gather') === '1' && !gatheredOnce.current && l.status === 'new') {
        gatheredOnce.current = true;
        setParams({}, { replace: true });
        gather(l);
      }
    } catch (e) { toast(e.message, 'error'); }
  }

  function refreshPreview() { setBust(b => b + 1); }

  async function gather(current = lead) {
    setBusy('gather');
    try {
      const l = await api.post(`/leads/${id}/gather`, {});
      setLead(l); refreshPreview();
      toast('Snapshot drafted.', 'success');
    } catch (e) { toast(`Draft failed: ${e.message}`, 'error'); }
    finally { setBusy(null); }
  }

  async function refine() {
    const text = msg.trim();
    if (!text || busy) return;
    setBusy('refine'); setMsg('');
    setLog(prev => [...prev, { role: 'you', text }]);
    try {
      const l = await api.post(`/leads/${id}/refine`, { message: text });
      setLead(l); refreshPreview();
      setLog(prev => [...prev, { role: 'claude', text: 'Updated the draft.' }]);
    } catch (e) {
      setLog(prev => [...prev, { role: 'claude', text: `Couldn't apply that: ${e.message}` }]);
    } finally { setBusy(null); }
  }

  async function patch(fields) {
    try { setLead(await api.patch(`/leads/${id}`, fields)); }
    catch (e) { toast(e.message, 'error'); }
  }

  async function toggleFeatured(img) {
    try {
      await api.patch(`/leads/images/${img.id}`, { featured: !img.featured });
      setLead(l => ({ ...l, images: l.images.map(x => x.id === img.id ? { ...x, featured: !x.featured } : x) }));
      refreshPreview();
    } catch (e) { toast(e.message, 'error'); }
  }

  async function uploadImage(file) {
    if (!file) return;
    try {
      const fd = new FormData(); fd.append('file', file);
      await api.postForm(`/leads/${id}/images`, fd);
      await load();
      toast('Image added — tick it to feature.', 'success');
    } catch (e) { toast(`Upload failed: ${e.message}`, 'error'); }
  }

  async function deleteImage(img) {
    try {
      await api.delete(`/leads/images/${img.id}`);
      setLead(l => ({ ...l, images: l.images.filter(x => x.id !== img.id) }));
      refreshPreview();
    } catch (e) { toast(e.message, 'error'); }
  }

  async function removeLead() {
    if (!confirm('Delete this lead and its snapshot?')) return;
    try { await api.delete(`/leads/${id}`); navigate(`${SECTIONS.bizdev.base()}/${slugForTab(SECTIONS.bizdev, 'leads')}`); }
    catch (e) { toast(e.message, 'error'); }
  }

  function downloadPdf() {
    let filename = 'growth-snapshot.pdf';
    fetch(`/api/leads/${id}/pdf`, { credentials: 'include' })
      .then(r => {
        if (!r.ok) return r.json().then(j => Promise.reject(new Error(j.error || 'PDF failed')));
        // Honour the server's filename ("October Communications Growth Snapshot
        // for <company>.pdf"); prefer the RFC 5987 filename* if present.
        const cd = r.headers.get('Content-Disposition') || '';
        const star = cd.match(/filename\*=UTF-8''([^;]+)/i);
        const plain = cd.match(/filename="([^"]+)"/i);
        if (star) { try { filename = decodeURIComponent(star[1]); } catch { /* keep default */ } }
        else if (plain) filename = plain[1];
        return r.blob();
      })
      .then(blob => {
        const u = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = u; a.download = filename;
        document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(u);
      })
      .catch(e => toast(e.message, 'error'));
  }

  if (!lead) return <div className="text-subtle" style={{ padding: 'var(--s5)' }}>Loading…</div>;
  const host = (() => { try { return new URL(lead.url).hostname.replace(/^www\./, ''); } catch { return lead.url; } })();
  const hasDraft = !!lead.draft;

  return (
    <div>
      {/* /biz-dev/leads, not /leads. There is a leads/:id route but no
          /leads one, so this button navigated to nothing and the page came
          back blank. Built off the section table, the way SectionPanel and
          GlobalSearch do, so moving the screen moves this link with it
          rather than leaving another literal to rot. */}
      <button className="btn btn-ghost btn-sm"
        onClick={() => navigate(`${SECTIONS.bizdev.base()}/${slugForTab(SECTIONS.bizdev, 'leads')}`)}
        style={{ marginBottom: 'var(--s3)' }}>All leads</button>
      <div className="row between center wrap" style={{ gap: 'var(--s3)', marginBottom: 'var(--s4)' }}>
        <div style={{ minWidth: 0 }}>
          <div className="kicker"><span className="pip" />Snapshot Studio</div>
          <h1 className="h1 mt-2">{lead.company_name || host}</h1>
          <a className="body-sm text-muted" href={lead.url} target="_blank" rel="noreferrer">{host} ↗</a>
        </div>
        <div className="row wrap" style={{ gap: 'var(--s2)' }}>
          <button className="btn btn-secondary" onClick={() => gather()} disabled={busy === 'gather'}>
            {busy === 'gather' ? 'Drafting…' : (hasDraft ? '↻ Re-draft' : '⚡ Draft')}
          </button>
          <button className="btn btn-secondary" onClick={downloadPdf} disabled={!hasDraft}>PDF</button>
          {['new', 'drafted'].includes(lead.status) && <button className="btn btn-primary" onClick={() => patch({ status: 'sent' })} disabled={!hasDraft}>Mark sent</button>}
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.35fr) minmax(300px, 1fr)', gap: 'var(--s5)', alignItems: 'start' }}>
        {/* Preview */}
        <div className="card" style={{ padding: 'var(--s2)', position: 'sticky', top: 12 }}>
          {busy === 'gather' ? (
            <div className="text-subtle" style={{ padding: 'var(--s8)', textAlign: 'center' }}>Reading {host} and drafting the snapshot… (~15s)</div>
          ) : hasDraft ? (
            <iframe key={bust} title="preview" src={`/api/leads/${id}/preview.html?t=${bust}`}
              style={{ width: '100%', height: '78vh', border: 'none', borderRadius: 'var(--r-sm)' }} />
          ) : (
            <div className="text-subtle" style={{ padding: 'var(--s8)', textAlign: 'center' }}>No draft yet — hit <strong>⚡ Draft</strong> to read their site and generate the snapshot.</div>
          )}
        </div>

        {/* Cockpit */}
        <div className="stack" style={{ gap: 'var(--s4)' }}>
          <SendCard lead={lead} onLead={setLead} hasDraft={hasDraft} />

          <PipelineCard lead={lead} onLead={setLead} patch={patch} />

          <div className="card">
            <div className="caption mb-3">Lead</div>
            <Field label="Email"><input className="input" defaultValue={lead.email || ''} placeholder="—"
              onBlur={e => e.target.value !== (lead.email || '') && patch({ email: e.target.value })} /></Field>
            <Field label="Instagram handle"><input className="input" defaultValue={lead.ig_handle || ''} placeholder="@handle"
              onBlur={e => e.target.value !== (lead.ig_handle || '') && patch({ ig_handle: e.target.value })} /></Field>
            <Field label="Notes"><textarea className="textarea" rows={2} defaultValue={lead.notes || ''}
              onBlur={e => e.target.value !== (lead.notes || '') && patch({ notes: e.target.value })} /></Field>
            <button className="btn btn-ghost btn-sm" style={{ color: 'var(--negative)', marginTop: 'var(--s1)' }} onClick={removeLead}>Delete lead</button>
          </div>

          <div className="card">
            <div className="row between center mb-3">
              <div className="caption">Images — tick to feature</div>
              <button className="btn btn-secondary btn-sm" onClick={() => fileRef.current?.click()}>Upload</button>
              <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }}
                onChange={e => { uploadImage(e.target.files?.[0]); e.target.value = ''; }} />
            </div>
            {!lead.images?.length ? (
              <div className="body-sm text-subtle">No images yet. Re-draft to pull from their site, or upload an Instagram screen-grab.</div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(84px, 1fr))', gap: 'var(--s2)' }}>
                {lead.images.map(img => (
                  <div key={img.id} style={{ position: 'relative', borderRadius: 'var(--r-sm)', overflow: 'hidden', border: '2px solid ' + (img.featured ? 'var(--accent)' : 'var(--card-border)'), cursor: 'pointer', aspectRatio: '1' }}
                    onClick={() => toggleFeatured(img)} title={img.featured ? 'Featured — click to remove' : 'Click to feature'}>
                    <img src={img.url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                    {img.featured && <span style={{ position: 'absolute', top: 3, left: 3, background: 'var(--accent)', color: 'var(--accent-on)', fontSize: 'var(--fs-caption)', fontWeight: 800, borderRadius: 'var(--r-sm)', padding: '0 var(--s1)' }}>✓</span>}
                    {img.kind !== 'site' && <span style={{ position: 'absolute', bottom: 3, left: 3, background: 'rgba(0,0,0,.6)', color: '#fff', fontSize: 'var(--fs-caption)', fontWeight: 700, borderRadius: 'var(--r-sm)', padding: '0 var(--s1)' }}>UP</span>}
                    <button onClick={e => { e.stopPropagation(); deleteImage(img); }} className="btn-icon btn-icon-sm danger" style={{ position: 'absolute', top: 2, right: 2 }}>×</button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {hasDraft && (
            <div className="card">
              <div className="caption mb-3">Refine with Claude</div>
              {log.length > 0 && (
                <div className="stack" style={{ gap: 'var(--s2)', marginBottom: 'var(--s3)', maxHeight: 180, overflowY: 'auto' }}>
                  {log.map((m, i) => (
                    <div key={i} className="body-xs" style={{ padding: 'var(--s2) var(--s3)', borderRadius: 'var(--r-sm)', background: m.role === 'you' ? 'var(--accent-soft)' : 'var(--surface-raised)' }}>
                      <strong>{m.role === 'you' ? 'You' : 'Claude'}:</strong> {m.text}
                    </div>
                  ))}
                </div>
              )}
              <textarea className="textarea" rows={2} value={msg} onChange={e => setMsg(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) refine(); }}
                placeholder="e.g. 'lean into listed buildings', 'punchier PR angle', 'drop the paid section'" />
              <button className="btn btn-primary btn-sm mt-2" onClick={refine} disabled={busy === 'refine' || !msg.trim()}>
                {busy === 'refine' ? 'Rewriting…' : 'Apply (⌘↵)'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// What the first pass pulled out of the notes, for checking before a word is
// written. Two things here earn their place. The gap list, because four blocks
// now carry the whole weight of "he understood us" and being told what the call
// never established is worth more than a block filled confidently. And the
// withheld count, because a transcript holds things that must never reach a
// document the prospect can forward: a price objection, what they said about
// their last agency, an aside about someone's health.
function Facts({ facts }) {
  if (facts.failed) {
    return (
      <div className="body-sm mt-2" style={{ color: 'var(--warning)' }}>
        Could not read the notes this time, so drafting will work straight from them.
        You lose this check, not the proposal.
      </div>
    );
  }
  const block = (label, arr) => (arr?.length ? (
    <div style={{ marginTop: 'var(--s2)' }}>
      <em>{label}</em>
      <ul style={{ paddingLeft: 18, margin: '2px 0' }}>{arr.map((x, i) => <li key={i}>{x}</li>)}</ul>
    </div>
  ) : null);
  const line = (label, v) => (v ? <div style={{ marginTop: 'var(--s2)' }}><em>{label}:</em> {v}</div> : null);

  return (
    <div className="body-sm" style={{
      background: 'var(--surface-raised)', borderRadius: 'var(--r-sm)',
      padding: 'var(--s3)', margin: 'var(--s3) 0',
    }}>
      <strong>What the call gave us</strong>
      {block('Going wrong', facts.going_wrong)}
      {block('Proud of', facts.proudest_work)}
      {block('Already tried', facts.already_tried)}
      {line('Making it live now', facts.trigger)}
      {line('Who decides', facts.decision)}
      {line('Work they want', facts.target_work)}
      {block('Their own words', facts.quotes)}
      {facts.missing?.length > 0 && (
        <div style={{ marginTop: 'var(--s3)', color: 'var(--warning)' }}>
          <strong>Not established on the call:</strong> {facts.missing.join(', ')}.
          {' '}Add a line about any of these to the notes and read them again, or leave it:
          the proposal will not invent them.
        </div>
      )}
      {facts.withheld > 0 && (
        <div className="body-xs text-subtle mt-2">
          {facts.withheld} thing{facts.withheld === 1 ? '' : 's'} left out as having no place in a
          proposal. Nothing said in confidence goes into the document.
        </div>
      )}
    </div>
  );
}

function Field({ label, children }) {
  return (
    <div className="field">
      <label className="field-label">{label}</label>
      {children}
    </div>
  );
}

// Send the snapshot to the prospect who asked for it.
//
// Before this, the only route out was the PDF button and your own mail client,
// and "Mark sent" above recorded that you had done it by hand. The first real
// public submission is what made that cost obvious.
//
// Deliberately a review step rather than one click. The email is AI-drafted
// from the snapshot, then sits in editable fields until you press Send: a first
// email to a brand new lead is not the place for an unreviewed generation, and
// the draft is cheap to regenerate if it is wrong.
function SendCard({ lead, onLead, hasDraft }) {
  const toast = useToast();
  const [senders, setSenders] = useState([]);
  const [sendsFrom, setSendsFrom] = useState(null);
  const [senderId, setSenderId] = useState('');
  const [subject, setSubject] = useState(lead.email_draft?.subject || '');
  const [body, setBody] = useState(lead.email_draft?.body || '');
  const [busy, setBusy] = useState(null);

  useEffect(() => {
    api.get('/leads/email/senders')
      .then(r => {
        setSenders(r.senders || []);
        setSendsFrom(r.sends_from || null);
        setSenderId(prev => prev || r.senders?.[0]?.id || '');
      })
      .catch(e => toast(`Could not load senders: ${e.message}`, 'error'));
    // eslint-disable-next-line
  }, []);

  async function draft() {
    setBusy('draft');
    try {
      const d = await api.post(`/leads/${lead.id}/email/draft`, {});
      setSubject(d.subject);
      setBody(d.body);
      toast('Draft ready — read it before you send.', 'success');
    } catch (e) { toast(`Draft failed: ${e.message}`, 'error'); }
    setBusy(null);
  }

  async function send() {
    setBusy('send');
    try {
      const r = await api.post(`/leads/${lead.id}/email/send`, {
        sender_id: senderId, subject, body,
      });
      toast(`Sent to ${r.sent_to} as ${r.sent_as}.`, 'success');
      // Re-read rather than patching locally: the send moves status and stamps
      // sent_at server-side, and the header's buttons key off both.
      onLead(await api.get(`/leads/${lead.id}`));
    } catch (e) { toast(`Send failed: ${e.message}`, 'error'); }
    setBusy(null);
  }

  const sender = senders.find(s => s.id === senderId);
  const ready = hasDraft && !!lead.email && !!subject.trim() && !!body.trim() && !!senderId;

  return (
    <div className="card" style={{ borderColor: 'var(--accent)' }}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
        <div className="caption mb-3">Send snapshot</div>
        {lead.sent_at && (
          <div className="body-xs text-muted">
            Sent {new Date(lead.sent_at).toLocaleDateString('en-GB')}
            {lead.email_sent_as ? ` as ${lead.email_sent_as}` : ''}
          </div>
        )}
      </div>

      <Field label="From">
        <select className="input" value={senderId} onChange={e => setSenderId(e.target.value)}>
          {senders.map(s => <option key={s.id} value={s.id}>{s.name}{s.email ? ` (${s.email})` : ''}</option>)}
        </select>
      </Field>
      {/* Three facts that are not obvious from a dropdown. The mail leaves
          from the platform's verified sending identity, not from the person
          picked; a reply lands with them; and they get a BCC, which on SES is
          the only copy of the real message that exists anywhere. */}
      <div className="body-xs text-muted" style={{ marginTop: 'calc(-1 * var(--s2))' }}>
        {sendsFrom
          ? <>Sent from <strong>{sendsFrom}</strong>{sender?.name ? <> as “{sender.name}”</> : null}.</>
          : <>Sent from the platform’s configured address.</>}
        {sender?.email && <> Replies go to {sender.email}, and they get a copy by BCC.</>}
      </div>

      <div className="row" style={{ gap: 'var(--s2)', marginTop: 'var(--s3)' }}>
        <button className="btn btn-secondary" onClick={draft} disabled={!hasDraft || busy === 'draft'}>
          {busy === 'draft' ? 'Writing…' : (subject ? '↻ Re-write' : '✎ Write the email')}
        </button>
      </div>
      {!hasDraft && <div className="body-xs text-muted mt-1">Draft the snapshot first.</div>}

      {(subject || body) && (
        <div className="stack" style={{ gap: 'var(--s2)', marginTop: 'var(--s3)' }}>
          <Field label="Subject">
            <input className="input" value={subject} onChange={e => setSubject(e.target.value)} />
          </Field>
          <Field label="Body">
            <textarea className="textarea" rows={9} value={body} onChange={e => setBody(e.target.value)} />
          </Field>
          <div className="body-xs text-muted">
            The snapshot PDF is attached. “Hello {lead.contact_name?.split(/\s+/)[0] || 'there'},” and
            “{sender?.name || 'your name'}” are added around this.
          </div>
        </div>
      )}

      <div className="row" style={{ gap: 'var(--s2)', marginTop: 'var(--s3)' }}>
        <button className="btn btn-primary" onClick={send} disabled={!ready || busy === 'send'}>
          {busy === 'send' ? 'Sending…' : (lead.sent_at ? 'Send again' : 'Send')}
        </button>
      </div>
      {!lead.email && <div className="body-xs text-muted mt-1">Add their email in Lead below first.</div>}
    </div>
  );
}

// Sales pipeline controls (docs/corbel/sales-pipeline.md): who, how they found
// us, the call and its brief, the call notes, then the proposal.
function PipelineCard({ lead, onLead, patch }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [callAt, setCallAt] = useState(lead.call_at ? toLocalInput(lead.call_at) : '');
  const [busy, setBusy] = useState(null);
  const [proposals, setProposals] = useState([]);
  const [names, setNames] = useState(lead.contact_name || '');
  const [angle, setAngle] = useState('');
  const [methods, setMethods] = useState([]);
  const [currencies, setCurrencies] = useState([]);
  const [methodId, setMethodId] = useState('');
  const [currency, setCurrency] = useState('GBP');
  const [facts, setFacts] = useState(null);
  const brief = lead.call_brief;

  useEffect(() => { api.get(`/proposals/lead/${lead.id}`).then(setProposals).catch(() => {}); }, [lead.id]);
  useEffect(() => {
    api.get('/proposals/methods').then(d => {
      const live = (d.methods || []).filter(m => m.active);
      setMethods(live);
      setCurrencies(d.currencies || []);
      if (live.length) setMethodId(prev => prev || live[0].id);
    }).catch(() => {});
  }, []);

  // Pass one. Reads whatever is in the notes box, which may be two sentences or
  // a whole transcript, and shows what it found before anything is written. The
  // gap list is the point: four blocks now carry the whole weight of "he
  // understood us", so being told what the call never established beats the
  // blocks it would fill confidently. It also means the transcript is read once
  // rather than on every redraft.
  async function readNotes() {
    const notes = document.getElementById('pp-call-notes')?.value;
    if (!String(notes || '').trim()) { toast('Paste the notes or the transcript first.', 'error'); return; }
    setBusy('extract');
    try { setFacts(await api.post('/proposals/extract', { notes })); }
    catch (e) { toast(`Could not read the notes: ${e.message}`, 'error'); } finally { setBusy(null); }
  }

  async function book() {
    setBusy('book');
    try {
      await api.post(`/proposals/lead/${lead.id}/call`, { call_at: callAt ? new Date(callAt).toISOString() : null });
      onLead(await api.post(`/proposals/lead/${lead.id}/brief`, {}));
      toast('Call booked. Brief ready.', 'success');
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(null); }
  }
  async function regenBrief() {
    setBusy('brief');
    try { onLead(await api.post(`/proposals/lead/${lead.id}/brief`, {})); }
    catch (e) { toast(e.message, 'error'); } finally { setBusy(null); }
  }
  async function draftProposal() {
    setBusy('proposal');
    try {
      const notes = document.getElementById('pp-call-notes')?.value;
      const p = await api.post('/proposals', {
        lead_id: lead.id, recipient_names: names, recipient_email: lead.email,
        call_notes: notes, angle, method_id: methodId, currency,
        // Reuse the extraction Daniel has already looked at, so drafting does
        // not pay to read the transcript a second time.
        extraction: facts || undefined,
      });
      navigate(`/proposals/${p.id}`);
    } catch (e) { toast(`Draft failed: ${e.message}`, 'error'); setBusy(null); }
  }

  return (
    <div className="card" style={{ borderColor: 'var(--accent)' }}>
      <div className="caption mb-3">Pipeline</div>
      <Field label="Contact name"><input className="input" defaultValue={lead.contact_name || ''} placeholder="—"
        onBlur={e => e.target.value !== (lead.contact_name || '') && patch({ contact_name: e.target.value })} /></Field>
      <Field label="How they heard about us"><input className="input" defaultValue={lead.referral_source || ''} placeholder="ADF, referral, Google…"
        onBlur={e => e.target.value !== (lead.referral_source || '') && patch({ referral_source: e.target.value })} /></Field>

      <div className="row" style={{ gap: 'var(--s2)', alignItems: 'flex-end' }}>
        <div style={{ flex: 1 }}><Field label={lead.call_booked_at ? 'Call (booked)' : 'Call time'}>
          <input className="input" type="datetime-local" value={callAt} onChange={e => setCallAt(e.target.value)} /></Field></div>
        <button className="btn btn-secondary btn-sm" style={{ marginBottom: 'var(--s3)' }} onClick={book} disabled={!!busy}>
          {busy === 'book' ? 'Preparing…' : lead.call_booked_at ? 'Update' : 'Mark call booked'}</button>
      </div>

      {brief && (
        <div className="body-sm" style={{ background: 'var(--surface-raised)', borderRadius: 'var(--r-sm)', padding: 'var(--s3)', marginBottom: 'var(--s3)' }}>
          <div className="row between center"><strong>Call brief</strong>
            <button className="btn btn-ghost btn-sm" onClick={regenBrief} disabled={!!busy}>{busy === 'brief' ? '…' : '↻'}</button></div>
          <p className="mt-1"><em>Open with:</em> {brief.opener}</p>
          <ol style={{ paddingLeft: 18, margin: '6px 0' }}>
            {(brief.talking_points || []).map((t, i) => <li key={i}><strong>{t.point}</strong> <span className="text-muted">({t.evidence})</span></li>)}
          </ol>
          {brief.questions?.length > 0 && <><em>Ask:</em><ul style={{ paddingLeft: 18, margin: '4px 0' }}>{brief.questions.map((q, i) => <li key={i}>{q}</li>)}</ul></>}
          {brief.likely_objection && <p className="mt-1"><em>Likely objection:</em> {brief.likely_objection.objection} <span className="text-muted">→ {brief.likely_objection.answer}</span></p>}
        </div>
      )}

      <Field label="Call notes (type during the call, or paste the Meet notes/transcript)">
        <textarea id="pp-call-notes" className="textarea" rows={5} defaultValue={lead.call_notes || ''}
          placeholder="What they want, in their words. Budget, timeline, who decides, what they've tried."
          onBlur={e => e.target.value !== (lead.call_notes || '') && patch({ call_notes: e.target.value })} /></Field>
      <button className="btn btn-secondary btn-sm" onClick={readNotes} disabled={!!busy}>
        {busy === 'extract' ? 'Reading…' : facts ? 'Read the notes again' : 'Read the notes'}</button>

      {facts && <Facts facts={facts} />}

      <Field label="Address the proposal to"><input className="input" value={names} onChange={e => setNames(e.target.value)} placeholder="Shaun, Craig and Debbie" /></Field>
      <Field label="Your angle (optional, one line)"><input className="input" value={angle} onChange={e => setAngle(e.target.value)} placeholder="e.g. it's a positioning problem, not a press problem" /></Field>

      {/* The level and the market. Picked from the call, stated in the proposal
          rather than offered as a menu: a prospect choosing their own level
          turns the price into a comparison. Both are changeable on the draft
          afterwards without another generation. */}
      <div className="row" style={{ gap: 'var(--s3)', flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 240px' }}>
          <Field label="Level — what this proposal sells">
            <select className="input" value={methodId} onChange={e => setMethodId(e.target.value)}>
              {!methods.length && <option value="">No methods yet</option>}
              {methods.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </Field>
        </div>
        <div style={{ flex: '0 1 150px' }}>
          <Field label="Currency">
            <select className="input" value={currency} onChange={e => setCurrency(e.target.value)}>
              {currencies.map(c => <option key={c.code} value={c.code}>{c.symbol} {c.code}</option>)}
            </select>
          </Field>
        </div>
      </div>
      {(() => {
        const m = methods.find(x => x.id === methodId);
        if (!m) return null;
        const p = m.prices?.[currency];
        if (!p) return <div className="body-xs mt-1" style={{ color: 'var(--warning)' }}>
          No {currency} price on {m.name}. The proposal will say the price is to confirm. Set it in Settings → Proposals.
        </div>;
        if (!p.gocardless_url) return <div className="body-xs mt-1" style={{ color: 'var(--warning)' }}>
          No {currency} GoCardless link on {m.name}. They can still accept; you will be told to send the mandate by hand.
        </div>;
        return null;
      })()}

      <button className="btn btn-primary" onClick={draftProposal} disabled={!!busy || !lead.email || !methodId}>
        {busy === 'proposal' ? 'Drafting the proposal (about a minute)…' : 'Draft proposal'}</button>
      {!lead.email && <div className="body-xs text-muted mt-1">Add their email above first.</div>}
      {!methods.length && <div className="body-xs text-muted mt-1">Add a method in Settings → Proposals first.</div>}

      {proposals.length > 0 && (
        <div className="mt-3">
          {proposals.map(p => (
            <button key={p.id} className="btn btn-ghost btn-sm" onClick={() => navigate(`/proposals/${p.id}`)}>
              Proposal · {p.status}{p.open_count ? ` · opened ${p.open_count}×` : ''} →
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function toLocalInput(d) {
  const t = new Date(d);
  const pad = (n) => String(n).padStart(2, '0');
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}T${pad(t.getHours())}:${pad(t.getMinutes())}`;
}
