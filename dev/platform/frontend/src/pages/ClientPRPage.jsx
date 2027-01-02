import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { api } from '../utils/api';
import { useScreen } from '../hooks/useScreen';
import { useOpenOnce, useOpenState, useViewParam } from '../hooks/useOpenRecord';
import PressReleaseEditor from '../components/PressReleaseEditor';
import MatchPanel from '../components/MatchPanel';
import WritingStandardDrawer from '../components/WritingStandardDrawer';
import { usePrompt } from '../context/PromptContext';
import PillarMeasure from '../components/PillarMeasure';
import { useToast } from '../context/ToastContext';
import PageShell from '../components/shells/PageShell';
import SideDrawer from '../components/ui/SideDrawer';
import CoverageFromUrlModal from '../components/CoverageFromUrlModal';
import ProfileModal from '../components/ProfileModal';
import { CaptureCard, CaptureThumb, ProvenanceLine, RawCaptureDisclosure, accessLabel } from '../components/CoverageCapture';
import PressCampaignWizard from '../components/PressCampaignWizard';
import useDocumentTitle from '../hooks/useDocumentTitle';
import PressCampaignDetail from '../components/PressCampaignDetail';
import PrBacklinkTotal from '../components/PrBacklinkTotal';
import OpenCallsForClient from '../components/OpenCallsForClient';
import { roWrite } from '../utils/readOnly';
import { useAuth } from '../context/AuthContext';

// The campaign detail's two views, hoisted so the view hooks get one stable
// array rather than a new one on every render.
const CAMPAIGN_VIEWS = ['setup', 'results'];

// Ordered by importance for the AM: won first, in-motion next, dead last.
const STATUSES = [
  ['published', 'Published'], ['confirmed', 'Confirmed'], ['pending', 'Pending'],
  ['interview_prep', 'Interview Prep'], ['pitched', 'Pitched'], ['download', 'Download'],
  ['declined', 'Declined'], ['no_response', 'No Response'],
];

// Colour map so the coverage rows are scannable at a glance. Only the three
// milestones that matter get a colour — Published (won) green, Confirmed
// yellow, Pending orange; everything else is a neutral grey chip.
const STATUS_PILL = {
  published: { bg: '#e6f4ea', fg: '#1f7a3d', border: '#9bcfa8' },   // green — won
  confirmed: { bg: '#fef9c3', fg: '#7a5c00', border: '#efdc57' },   // yellow — locked in
  pending:   { bg: '#ffedd5', fg: '#9a3412', border: '#fdba74' },   // orange — in motion
};
function StatusPill({ status, label }) {
  const s = STATUS_PILL[status];
  const style = s
    ? { background: s.bg, color: s.fg, border: `1px solid ${s.border}`, fontWeight: 700 }
    : { background: '#f1f1f1', color: '#595959', border: '1px solid #d4d4d4', fontWeight: 600 };
  return (
    <span className="chip" style={{ ...style, padding: 'var(--s1) var(--s3)', fontSize: 'var(--fs-caption)', letterSpacing: 0.2, whiteSpace: 'nowrap' }}>
      {label || status}
    </span>
  );
}
const BLANK = {
  story_title: '', press_contact: '', publication: '', country: '',
  status: 'pitched', issue_date: '', story_url: '', notes_outcome: '',
  pitch_request: '', request_date: '', interview_date: '',
  attachment_url: '', attachment_filename: '',
  standfirst: '', hero_image_url: '', access: '',
};

// Liveness colour for a coverage story link. NULL = never checked, render as
// a normal link. 'broken' = high-confidence dead (404/410/DNS) — red, so the
// AM hunts for the new URL. 'uncertain' = anti-bot or transient (403/429/5xx)
// — amber, to flag without crying wolf. 'ok' = 2xx, normal link.
function linkStyleFor(status) {
  if (status === 'broken') return { color: '#a32020', textDecoration: 'line-through' };
  if (status === 'uncertain') return { color: '#8c5a00' };
  return null;
}
function linkTitleFor(status, code, checkedAt, finalUrl) {
  if (!status) return null;
  const when = checkedAt ? new Date(checkedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '';
  const label = status === 'broken' ? 'Broken' : status === 'uncertain' ? 'Uncertain (may be anti-bot)' : 'OK';
  const codeStr = code ? ` · HTTP ${code}` : '';
  const finalStr = finalUrl ? ` · final: ${finalUrl}` : '';
  return `${label}${codeStr} · checked ${when}${finalStr}`;
}

function fmtDate(d) {
  if (!d) return '—';
  const t = new Date(d);
  return isNaN(t) ? d : t.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}
const dateInput = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');

// The one date that means something for this row, and what it is.
//
// Three date columns were mostly em dashes: a pitched entry has a request date
// and nothing else, a published one has an issue date and nothing else. One
// column showing the date that matters, labelled, says more in a third of the
// width. Labelled because an unlabelled date standing for three is a guess.
function rowDate(r) {
  if (r.issue_date) return { value: r.issue_date, label: 'Issued' };
  if (r.interview_date) return { value: r.interview_date, label: 'Interview' };
  if (r.request_date) return { value: r.request_date, label: 'Requested' };
  return { value: null, label: '' };
}

// Humanise an ETA in seconds → "~15h 20m", "~45m", "~2m", "under a minute".
function fmtEta(secs) {
  if (secs == null || secs <= 0) return null;
  const m = Math.round(secs / 60);
  if (m < 1) return 'under a minute';
  if (m < 60) return `~${m}m`;
  const h = Math.floor(m / 60), rem = m % 60;
  return rem ? `~${h}h ${rem}m` : `~${h}h`;
}

export default function ClientPRPage() {
  useDocumentTitle('Press');
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { readOnly } = useAuth();
  const fileRef = useRef(null);
  const combinedRef = useRef(null);
  const [client, setClient] = useState(null);
  // Remember the active tab (and any open campaign) across a refresh, per
  // client, so a reload lands you back where you were instead of Overview.
  // Wrapped in try/catch — localStorage can throw in private mode.
  const lsGet = (k) => { try { return localStorage.getItem(`omi.earned.${id}.${k}`); } catch { return null; } };
  // The tab is the URL. It used to be component state restored from
  // localStorage, which meant a section-panel row changed the address bar and
  // this page carried on showing whatever it had remembered — the row looked
  // dead. Remembering the last tab per client made sense when the only way
  // back was a strip on this page; with the panel it just puts the URL and
  // the screen into disagreement.
  //
  // 'overview' (a tab deleted in Oct 2026) and anything else unknown resolve
  // to Coverage rather than to a blank page.
  const [tab, setTab] = useScreen('earned');
  // Which Health / Build accordion sections are open. A real toggle Set (like
  // Owned's) so clicking an open header collapses it — the tab-derived open
  // state used before could never close the one open section.
  const ask = usePrompt();
  const [shareOpen, setShareOpen] = useState(false);
  // The writing standard opens from the page header, not from inside a
  // release, so the page holds the state.
  const [standardOpen, setStandardOpen] = useState(false);
  const [stats, setStats] = useState(null);
  const [log, setLog] = useState([]);
  // Journalist / publication card opened in place from a table cell (no nav).
  const [profileTarget, setProfileTarget] = useState(null);
  const [journalists, setJournalists] = useState([]);
  const [warmJournalists, setWarmJournalists] = useState([]);
  // Journalist Discovery Scout — new journalists proposed for review.
  const [suggestions, setSuggestions] = useState([]);
  const [scoutBusy, setScoutBusy] = useState(false);
  const [selSugg, setSelSugg] = useState(() => new Set());
  // Press campaigns live here in Earned → Pitch (the front door). The full
  // send/preview/autopilot/results view is the PressCampaignDetail component.
  const [pressReleases, setPressReleases] = useState([]);
  const [pressContacts, setPressContacts] = useState([]);
  // Which campaign is open, and which half of it, both live in the URL.
  //
  // This was component state mirrored into localStorage. Two things were
  // wrong with that, and this file's own comment on the tab (just above)
  // already describes having fixed the same thing once: a campaign you were
  // looking at had no address, so it could not be sent to anyone or
  // bookmarked, and a refresh restored it from a different source than the
  // address bar. The id is not an instruction here the way it is for a modal
  // — opening a campaign replaces the screen — so it stays in the URL for as
  // long as the campaign is open, and goes when you leave it.
  const [openPressCampaign, setOpenPressCampaign] = useOpenState();
  const [campaignView, setCampaignView] = useViewParam(CAMPAIGN_VIEWS, 'setup');
  const [pressAutoBuild, setPressAutoBuild] = useState(false); // auto-build audience on land (fresh campaigns only)
  const [showPressWizard, setShowPressWizard] = useState(false);
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [editing, setEditing] = useState(null); // null | {id?, ...form}
  const [urlModal, setUrlModal] = useState(false); // "log coverage from a link"
  const [saving, setSaving] = useState(false);
  const [combinedResult, setCombinedResult] = useState(null);
  // Coverage tab — status filter + sort. Defaults to "all" / newest first
  // because the table is already sorted by issue/request date on the server.
  const [coverageFilter, setCoverageFilter] = useState('all');
  const [coverageSort, setCoverageSort] = useState('date_desc');
  const [coverageQuery, setCoverageQuery] = useState('');
  const [checkingLinks, setCheckingLinks] = useState(false);
  // What the last verification found, kept on screen rather than in a toast.
  const [linkResult, setLinkResult] = useState(null);
  const [importOpen, setImportOpen] = useState(false); // Import ▾ dropdown
  const importMenuRef = useRef(null);
  useEffect(() => {
    if (!importOpen) return;
    const away = (e) => { if (importMenuRef.current && !importMenuRef.current.contains(e.target)) setImportOpen(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [importOpen]);
  const [showReports, setShowReports] = useState(false);
  const [reports, setReports] = useState({ alert_email: '', report_cadence: 'off' });
  const [savingReports, setSavingReports] = useState(false);
  const [searches, setSearches] = useState([]);
  const [serperOn, setSerperOn] = useState(true);
  const [queue, setQueue] = useState([]);
  const [queueSel, setQueueSel] = useState(() => new Set()); // bulk-select in the review queue
  const [bulkBusy, setBulkBusy] = useState(false);
  const [newSearch, setNewSearch] = useState({ query: '', src_serper: true, src_alerts: false, alerts_rss: '', cadence: 'daily' });
  const [thanks, setThanks] = useState([]);
  const [thankDraft, setThankDraft] = useState(null); // null | { entryId, to, subject, body, tone, confidence, edited }
  const [drafting, setDrafting] = useState(false);
  const [sendingThank, setSendingThank] = useState(false);
  const [thankSettings, setThankSettings] = useState(null); // { thank_stage, stages, record }
  const [releases, setReleases] = useState([]);
  const [pr, setPr] = useState(null); // null | release row being edited
  const [prSaving, setPrSaving] = useState(false);

  useEffect(() => { api.get(`/clients/${id}`).then(setClient).catch((e) => toast(e.message, 'error')); }, [id]);

  function loadReleases() {
    api.get(`/pr/clients/${id}/press-releases`).then((r) => setReleases(r.items || [])).catch(() => {});
  }
  useEffect(() => { if (tab === 'press') loadReleases(); }, [tab, id]);

  async function newRelease() {
    try {
      const row = await api.post(`/pr/clients/${id}/press-releases`, { title: '', brand: client?.name || '' });
      setPr(row);
    } catch (e) { toast(e.message, 'error'); }
  }
  async function openRelease(rid) {
    try { setPr(await api.get(`/pr/press-releases/${rid}`)); } catch (e) { toast(e.message, 'error'); }
  }
  // `quiet` is for the saves nobody asked for: the detector, the brief and the
  // claim check all read body_html from the database, so each has to flush the
  // editor first, and a "Saved" toast before every one of them is noise.
  async function savePR(extra, { quiet = false } = {}) {
    if (!pr) return;
    setPrSaving(true);
    try {
      // status, embargo_at and url are no longer edited here: the client
      // sign-off step is gone and the columns are left alone rather than
      // overwritten with whatever the form last held.
      const body = {
        title: pr.title, brand: pr.brand, angle: pr.angle, key_facts: pr.key_facts,
        body_html: pr.body_html, brief_json: pr.brief_json || null, ...(extra || {}),
      };
      const row = await api.patch(`/pr/press-releases/${pr.id}`, body);
      setPr(row);
      if (!extra && !quiet) { toast('Saved', 'success'); loadReleases(); }
      return row;
    } catch (e) { toast(e.message, 'error'); }
    finally { setPrSaving(false); }
  }
  // The prose generator that used to live here is gone from the UI. A Claude
  // draft was flagged 100% AI and flagged again after hand editing, so the
  // only lever is where the sentences start. The backend /draft route is kept
  // for releases written before this change.
  async function deletePR(row) {
    if (!window.confirm('Delete this press release?')) return;
    try { await api.delete(`/pr/press-releases/${row.id}`); if (pr && pr.id === row.id) setPr(null); loadReleases(); }
    catch (e) { toast(e.message, 'error'); }
  }
  async function createPitchCampaign() {
    if (!pr) return;
    if (pr.campaign_id) { navigate(`/clients/${id}/convert/campaigns`); return; }
    try {
      const r = await api.post(`/pr/press-releases/${pr.id}/create-campaign`, {});
      if (r.error) { toast(r.error, 'error'); return; }
      setPr((p) => ({ ...p, campaign_id: r.campaign_id }));
      toast('Pitch campaign created — opening Email', 'success');
      navigate(`/clients/${id}/convert/campaigns`);
    } catch (e) { toast(e.message, 'error'); }
  }

  function loadThanks() {
    api.get(`/pr/clients/${id}/thank-opportunities`).then((r) => setThanks(r.items || [])).catch(() => {});
    api.get(`/pr/clients/${id}/thank-settings`).then(setThankSettings).catch(() => {});
  }
  // Thank-yous have their own screen now, so they load when it opens rather
  // than every time the contact book is read.
  useEffect(() => { if (tab === 'thanks') loadThanks(); }, [tab, id]);

  async function setThankStage(stage) {
    try {
      await api.patch(`/pr/clients/${id}/thank-settings`, { thank_stage: stage });
      setThankSettings((s) => ({ ...(s || {}), thank_stage: stage }));
      toast('Auto-send stage updated', 'success');
    } catch (e) { toast(e.message, 'error'); }
  }

  async function openDraft(row) {
    setDrafting(true);
    setThankDraft({ entryId: row.id, journalist: row.journalist, outlet: row.outlet, to: '', subject: '', body: '', tone: '', confidence: 0, edited: false });
    try {
      const d = await api.post(`/pr/editorial-log/${row.id}/thank-draft`, {});
      if (d.error) { toast(d.error, 'error'); setThankDraft(null); return; }
      setThankDraft((t) => ({ ...t, to: d.to || '', subject: d.subject || '', body: d.body || '', tone: d.tone || '', confidence: d.confidence || 0 }));
    } catch (e) { toast(e.message, 'error'); setThankDraft(null); }
    finally { setDrafting(false); }
  }
  async function sendThank() {
    if (!thankDraft) return;
    setSendingThank(true);
    try {
      const r = await api.post(`/pr/editorial-log/${thankDraft.entryId}/thank-send`, {
        subject: thankDraft.subject, body: thankDraft.body, tone: thankDraft.tone,
        confidence: thankDraft.confidence, edited: thankDraft.edited,
      });
      if (r.error) { toast(r.error, 'error'); return; }
      toast('Thank-you sent', 'success');
      setThankDraft(null);
      loadThanks();
    } catch (e) { toast(e.message, 'error'); }
    finally { setSendingThank(false); }
  }
  async function skipThank(row) {
    try { await api.post(`/pr/editorial-log/${row.id}/thank-skip`, {}); loadThanks(); }
    catch (e) { toast(e.message, 'error'); }
  }

  function loadMonitor() {
    api.get(`/pr/clients/${id}/searches`).then((r) => { setSearches(r.items || []); setSerperOn(r.serper_configured !== false); }).catch(() => {});
    api.get(`/pr/clients/${id}/review-queue`).then((r) => { setQueue(r.items || []); setQueueSel(new Set()); }).catch(() => {});
  }
  useEffect(() => { if (tab === 'monitor') loadMonitor(); }, [tab, id]);

  async function addSearch() {
    try {
      const sources = [newSearch.src_serper && 'serper', newSearch.src_alerts && 'alerts'].filter(Boolean);
      await api.post(`/pr/clients/${id}/searches`, { query: newSearch.query, sources, alerts_rss: newSearch.alerts_rss, cadence: newSearch.cadence });
      setNewSearch({ query: '', src_serper: true, src_alerts: false, alerts_rss: '', cadence: 'daily' });
      loadMonitor();
    } catch (e) { toast(e.message, 'error'); }
  }
  async function runSearchNow(sid) {
    try {
      const r = await api.post(`/pr/searches/${sid}/run`, {});
      if (r.found > 0) toast(`Found ${r.found} new item(s)`, 'success');
      else if (r.uses_serper && r.serper_configured === false) toast('No results — add a Serper API key in Settings → October Outreach to enable Google News.', 'error');
      else toast('No new items found for this query.', 'warning');
      loadMonitor();
    } catch (e) { toast(e.message, 'error'); }
  }
  async function deleteSearch(sid) {
    if (!window.confirm('Delete this search?')) return;
    try { await api.delete(`/pr/searches/${sid}`); loadMonitor(); } catch (e) { toast(e.message, 'error'); }
  }
  function toggleQueueSel(entryId) {
    setQueueSel((prev) => { const n = new Set(prev); if (n.has(entryId)) n.delete(entryId); else n.add(entryId); return n; });
  }
  function toggleQueueSelAll() {
    setQueueSel((prev) => (prev.size === queue.length ? new Set() : new Set(queue.map((r) => r.id))));
  }
  async function bulkReview(status) {
    const ids = Array.from(queueSel);
    if (!ids.length) return;
    const verb = status === 'published' ? 'Confirm' : 'Dismiss';
    if (!window.confirm(`${verb} ${ids.length} item${ids.length === 1 ? '' : 's'}?${status === 'published' ? ' (Bulk confirm logs them as published without emailing the client per item.)' : ''}`)) return;
    setBulkBusy(true);
    try {
      const r = await api.patch(`/pr/clients/${id}/review-queue/bulk`, { ids, status });
      toast(`${verb === 'Confirm' ? 'Confirmed' : 'Dismissed'} ${r.updated} item${r.updated === 1 ? '' : 's'}.`, 'success');
      loadMonitor(); loadData();
    } catch (e) { toast(e.message, 'error'); }
    finally { setBulkBusy(false); }
  }
  async function reviewItem(entryId, status) {
    try { await api.patch(`/pr/editorial-log/${entryId}`, { status }); loadMonitor(); loadData(); }
    catch (e) { toast(e.message, 'error'); }
  }
  useEffect(() => { api.get(`/pr/clients/${id}/report-settings`).then(setReports).catch(() => {}); }, [id]);

  async function saveReports() {
    setSavingReports(true);
    try { await api.patch(`/pr/clients/${id}/report-settings`, reports); toast('Report settings saved', 'success'); }
    catch (e) { toast(e.message, 'error'); } finally { setSavingReports(false); }
  }
  async function sendReportNow() {
    try {
      const r = await api.post(`/pr/clients/${id}/send-report`, {});
      toast(r.sent ? `Report sent (${r.count} items)` : (r.skipped ? 'Nothing new to report' : 'Done'), r.sent ? 'success' : 'info');
    } catch (e) { toast(e.message, 'error'); }
  }

  function loadData() {
    setLoading(true);
    Promise.all([
      api.get(`/pr/clients/${id}/stats`).then(setStats),
      api.get(`/pr/clients/${id}/editorial-log`).then((r) => setLog(r.items || [])),
      api.get(`/pr/clients/${id}/journalists`).then((r) => setJournalists(r.items || [])),
      api.get(`/pr/clients/${id}/warm-journalists`).then((r) => setWarmJournalists(r.items || [])).catch(() => {}),
      api.get(`/press/clients/${id}/releases`).then((r) => setPressReleases(Array.isArray(r) ? r : (r.items || []))).catch(() => {}),
      api.get(`/outreach/contacts?client_id=${id}&kind=media`).then((r) => setPressContacts(Array.isArray(r) ? r : (r.items || r.contacts || []))).catch(() => {}),
      api.get(`/pr/clients/${id}/journalist-suggestions`).then((r) => setSuggestions(r.items || [])).catch(() => {}),
    ]).catch((e) => toast(e.message, 'error')).finally(() => setLoading(false));
  }
  function loadSuggestions() {
    api.get(`/pr/clients/${id}/journalist-suggestions`).then((r) => setSuggestions(r.items || [])).catch(() => {});
  }
  async function runScout() {
    setScoutBusy(true);
    try {
      const r = await api.post(`/pr/clients/${id}/scout-journalists`, {});
      toast(r.added ? `Found ${r.found}, added ${r.added} new to review.` : `Scanned the web — nothing new to add right now (checked ${r.found}).`, r.added ? 'success' : 'info');
      loadSuggestions();
    } catch (e) { toast(e.message, 'error'); }
    finally { setScoutBusy(false); }
  }
  async function approveSuggestion(sid) {
    try {
      await api.post(`/pr/journalist-suggestions/${sid}/approve`, {});
      setSuggestions((prev) => prev.filter((s) => s.id !== sid));
      setSelSugg((prev) => { const n = new Set(prev); n.delete(sid); return n; });
      api.get(`/pr/clients/${id}/journalists`).then((r) => setJournalists(r.items || [])).catch(() => {});
      toast('Added to your journalists.', 'success');
    } catch (e) { toast(e.message, 'error'); }
  }
  async function dismissSuggestion(sid) {
    try {
      await api.post(`/pr/journalist-suggestions/${sid}/dismiss`, {});
      setSuggestions((prev) => prev.filter((s) => s.id !== sid));
      setSelSugg((prev) => { const n = new Set(prev); n.delete(sid); return n; });
    } catch (e) { toast(e.message, 'error'); }
  }
  async function bulkSuggestions(action, idList) {
    const ids = idList || [...selSugg];
    if (!ids.length) return;
    try {
      const r = await api.post(`/pr/clients/${id}/journalist-suggestions/bulk`, { action, ids });
      const set = new Set(ids);
      setSuggestions((prev) => prev.filter((s) => !set.has(s.id)));
      setSelSugg(new Set());
      if (action === 'approve') api.get(`/pr/clients/${id}/journalists`).then((r) => setJournalists(r.items || [])).catch(() => {});
      toast(`${action === 'approve' ? 'Added' : 'Dismissed'} ${r.done}.`, 'success');
    } catch (e) { toast(e.message, 'error'); }
  }
  function toggleSugg(sid) {
    setSelSugg((prev) => { const n = new Set(prev); n.has(sid) ? n.delete(sid) : n.add(sid); return n; });
  }
  function toggleAllSugg() {
    setSelSugg((prev) => prev.size === suggestions.length ? new Set() : new Set(suggestions.map((s) => s.id)));
  }
  function reloadPress() {
    api.get(`/press/clients/${id}/releases`).then((r) => setPressReleases(Array.isArray(r) ? r : (r.items || []))).catch(() => {});
  }
  async function deletePressCampaign(r) {
    if (!confirm(`Delete the press campaign "${r.display_name || r.title || 'untitled'}"? This removes the release, its sequence and all queued sends. Emails already sent aren't recalled.`)) return;
    try {
      await api.delete(`/press/releases/${r.id}`);
      toast('Campaign deleted.', 'success');
      if (openPressCampaign && r.campaign_id === openPressCampaign) setOpenPressCampaign(null);
      reloadPress();
    } catch (e) { toast(e.message, 'error'); }
  }
  // Inline rename: which release is being renamed + its draft text.
  // A search result opens the record, not the list it is in: `?open=<id>` on
  // this screen's URL, read once and then dropped. Four of the screens here
  // have a view of one record, and which one the id means is settled by the
  // path, since a screen holds one kind.
  //
  // Each is held back until its own tab is showing: this page renders four
  // screens and only one of them owns the parameter at a time.
  useOpenOnce(openRelease, tab === 'press');
  // No useOpenOnce for campaigns: the id in the URL IS the open campaign, so
  // a search result lands on it with nothing left to do.
  useOpenOnce(
    useCallback((jid) => setProfileTarget({ type: 'journalist', id: jid }), []),
    tab === 'contacts');
  // Coverage is the one that needs the row rather than an id: startEdit builds
  // its form from the fields the list already carries, and there is no GET for
  // a single entry. `missingCoverage` is what the screen says when the row is
  // not there — past the 500 the list loads, or deleted since.
  const [missingCoverage, setMissingCoverage] = useState(false);
  useOpenOnce(
    useCallback((eid) => {
      const row = log.find(x => String(x.id) === String(eid));
      if (row) startEdit(row); else setMissingCoverage(true);
    }, [log]),
    tab === 'coverage' && log.length > 0);

  const [renamingPR, setRenamingPR] = useState(null); // release id
  const [renameText, setRenameText] = useState('');
  function startRename(r) { setRenamingPR(r.id); setRenameText(r.display_name || r.title || ''); }
  async function saveRename(r) {
    const next = renameText.trim();
    setRenamingPR(null);
    if (next === (r.display_name || '')) return; // no change
    // Optimistic: update the row locally, then persist.
    setPressReleases((list) => list.map((x) => x.id === r.id ? { ...x, display_name: next || null } : x));
    try { await api.patch(`/press/releases/${r.id}`, { display_name: next }); }
    catch (e) { toast(e.message, 'error'); reloadPress(); }
  }
  async function togglePausePR(r) {
    if (!r.campaign_id) return;
    const paused = r.campaign_status === 'paused';
    const verb = paused ? 'resume' : 'pause';
    setPressReleases((list) => list.map((x) => x.id === r.id ? { ...x, campaign_status: paused ? 'active' : 'paused' } : x));
    try {
      await api.post(`/outreach/campaigns/${r.campaign_id}/${verb}`, {});
      toast(paused ? 'Sending resumed.' : 'Sending paused — nothing further goes out until you resume.', 'success');
    } catch (e) { toast(e.message, 'error'); reloadPress(); }
  }
  useEffect(() => { loadData(); }, [id]);
  // Persist the active tab + open campaign so a refresh restores your place.
  useEffect(() => { try { localStorage.setItem(`omi.earned.${id}.tab`, tab); } catch { /* private mode */ } }, [tab, id]);
  // The open campaign used to be mirrored here. The URL holds it now, so a
  // refresh restores it from the address bar — one source, nothing to drift.
  // Clear the old key so a stale value from before this change cannot be read
  // by anything that still looks for it.
  useEffect(() => {
    try { localStorage.removeItem(`omi.earned.${id}.campaign`); } catch { /* private mode */ }
  }, [id]);
  // Live sending: while any campaign is actively draining, re-poll the list
  // every 15s so the progress bar, counts and ETA tick up on their own. Stops
  // as soon as nothing is going out (keyed on that boolean so it doesn't reset
  // the timer on every poll).
  const anySending = pressReleases.some((r) => r.campaign_status === 'active' && (r.stat_pending || 0) > 0);
  useEffect(() => {
    if (!anySending || openPressCampaign) return undefined; // pause polling while a campaign detail is open
    const t = setInterval(() => reloadPress(), 15000);
    return () => clearInterval(t);
  }, [anySending, openPressCampaign]); // eslint-disable-line react-hooks/exhaustive-deps
  // ESC closes whichever modal is open. Skip while a save is mid-flight so
  // the AM can't accidentally cancel an in-progress request.
  useEffect(() => {
    function onKey(e) {
      if (e.key !== 'Escape') return;
      if (editing && !saving) setEditing(null);
      else if (thankDraft && !sendingThank) setThankDraft(null);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editing, saving, thankDraft, sendingThank]);
  // Load the secondary queues once on open so the Overview "needs attention"
  // badges are populated regardless of which tab is active.
  useEffect(() => { loadThanks(); loadMonitor(); loadReleases(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [id]);

  const quietCount = journalists.filter((j) => j.gone_quiet).length;
  const warmCount = warmJournalists.length;
  const awaitingSignoff = releases.filter((r) => r.status === 'in_review').length;

  async function doImport(e, combined) {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    setImporting(true);
    setCombinedResult(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      if (combined) {
        const r = await api.postForm('/pr/import', fd);
        toast(`Imported ${r.imported} rows · ${r.skipped} skipped`, 'success');
        if (r.unmatched && r.unmatched.length) setCombinedResult(r);
      } else {
        const r = await api.postForm(`/pr/clients/${id}/import`, fd);
        toast(`Imported ${r.imported} rows`, 'success');
      }
      loadData();
    } catch (err) { toast(err.message, 'error'); }
    finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = '';
      if (combinedRef.current) combinedRef.current.value = '';
    }
  }

  function startEdit(row) {
    setEditing(row ? {
      id: row.id, story_title: row.story_title || '', press_contact: row.journalist || '',
      publication: row.outlet || '', country: row.country || '', status: row.status || 'pitched',
      issue_date: dateInput(row.issue_date), story_url: row.story_url || '', notes_outcome: row.notes_outcome || '',
      pitch_request: row.pitch_request || '',
      request_date: dateInput(row.request_date),
      interview_date: dateInput(row.interview_date),
      attachment_url: row.attachment_url || '',
      attachment_filename: row.attachment_filename || '',
      standfirst: row.standfirst || '',
      hero_image_url: row.hero_image_url || '',
      access: row.access || '',
      captured_at: row.captured_at || null,
      has_capture: !!row.has_capture,
    } : { ...BLANK });
    setRecapture(null);
  }

  // Read the piece again from its own link. Shows what the page says now
  // against what is stored; nothing is written until it is applied, because a
  // publisher who has since rewritten their standfirst or lost their JSON-LD
  // in a redesign should not overwrite a good record on one click.
  const [recapture, setRecapture] = useState(null);
  const [recapturing, setRecapturing] = useState(false);
  async function doRecapture() {
    if (!editing?.id) return;
    setRecapturing(true);
    try {
      setRecapture(await api.post(`/pr/editorial-log/${editing.id}/recapture`));
    } catch (err) { toast(err.message, 'error'); }
    finally { setRecapturing(false); }
  }
  async function applyRecapture() {
    if (!editing?.id || !recapture) return;
    setRecapturing(true);
    try {
      await api.patch(`/pr/editorial-log/${editing.id}/capture`, { fields: recapture.fields });
      const f2 = recapture.fields;
      setEditing((prev) => ({
        ...prev,
        standfirst: f2.standfirst || prev.standfirst,
        hero_image_url: f2.heroImage || prev.hero_image_url,
        access: f2.access || prev.access,
        has_capture: true,
      }));
      setRecapture(null);
      toast('Capture updated from the page.', 'success');
      loadData();
    } catch (err) { toast(err.message, 'error'); }
    finally { setRecapturing(false); }
  }

  async function saveEntry() {
    setSaving(true);
    try {
      const body = { ...editing };
      if (editing.id) await api.patch(`/pr/editorial-log/${editing.id}`, body);
      else await api.post(`/pr/clients/${id}/editorial-log`, body);
      toast('Saved', 'success');
      setEditing(null);
      loadData();
    } catch (err) { toast(err.message, 'error'); }
    finally { setSaving(false); }
  }

  const attachRef = useRef(null);
  const [attaching, setAttaching] = useState(false);
  async function uploadAttachment(e) {
    const file = e.target.files && e.target.files[0];
    if (!file || !editing?.id) return;
    setAttaching(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const r = await api.postForm(`/pr/editorial-log/${editing.id}/attachment`, fd);
      setEditing((cur) => ({ ...cur, attachment_url: r.attachment_url, attachment_filename: r.attachment_filename }));
      toast('Attachment uploaded', 'success');
      loadData();
    } catch (err) { toast(err.message, 'error'); }
    finally {
      setAttaching(false);
      if (attachRef.current) attachRef.current.value = '';
    }
  }
  async function removeAttachment() {
    if (!editing?.id) return;
    if (!window.confirm('Remove the attached PDF?')) return;
    try {
      await api.delete(`/pr/editorial-log/${editing.id}/attachment`);
      setEditing((cur) => ({ ...cur, attachment_url: '', attachment_filename: '' }));
      toast('Attachment removed', 'success');
      loadData();
    } catch (err) { toast(err.message, 'error'); }
  }

  // Verifying coverage: HEAD every story URL and report what is still live.
  // It was called "Check links", which says what it does to the machine and
  // nothing to the person: a publication moving or killing a piece is the
  // thing you want to know, so the result leads with how many survived.
  async function verifyCoverage() {
    setCheckingLinks(true);
    try {
      const r = await api.post(`/pr/clients/${id}/check-links`, {});
      const checked = Number(r.checked || 0);
      const broken = Number(r.broken || 0);
      const uncertain = Number(r.uncertain || 0);
      const live = Math.max(0, checked - broken - uncertain);
      setLinkResult({ checked, live, broken, uncertain });
      const parts = [`${live} of ${checked} live`];
      if (broken) parts.push(`${broken} dead`);
      if (uncertain) parts.push(`${uncertain} unreachable`);
      toast(parts.join(' · '), broken ? 'error' : 'success');
      loadData();
    } catch (err) { toast(err.message, 'error'); }
    finally { setCheckingLinks(false); }
  }

  // "Copy coverage link" put a URL on the clipboard that you then had to
  // paste somewhere to find out what was on it. Opening it is the same click
  // and you see what you are about to send.
  async function openCoverageReport() {
    try {
      const { token } = await api.get(`/pr/clients/${id}/portal`);
      const url = `${window.location.origin}/coverage/${token}`;
      const w = window.open(url, '_blank', 'noopener');
      // A blocked popup must not look like a dead button, so fall back to the
      // clipboard and say so.
      if (!w) {
        try { await navigator.clipboard.writeText(url); toast('Popup blocked — the coverage link is on your clipboard', 'warning'); }
        // window.prompt was the old last resort and is inert in an embedded
        // view, so the link disappeared. Show it instead.
        catch { await ask({ title: 'Client coverage report', detail: 'Copy this link.', defaultValue: url, confirmLabel: 'Done' }); }
      }
    } catch (err) { toast(err.message, 'error'); }
  }

  async function deleteEntry(row) {
    if (!window.confirm('Delete this entry?')) return;
    try { await api.delete(`/pr/editorial-log/${row.id}`); loadData(); }
    catch (err) { toast(err.message, 'error'); }
  }

  const f = editing || {};
  const setF = (k, v) => setEditing((e) => ({ ...e, [k]: v }));

  const renderShare = () => (
        <div className="card">
          <h3 className="h3 mb-2">Automated reports &amp; alerts</h3>
          <p style={{ color: 'var(--text-subtle)', fontSize: 'var(--fs-body)', marginBottom: 'var(--s3)' }}>Email the client a coverage digest on a schedule, and a "you've been featured" alert when a piece is marked published.</p>
          <div style={{ display: 'flex', gap: 'var(--s3)', flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <label className="field" style={{ flex: 1, minWidth: 220, marginBottom: 0 }}><span className="field-label">Report / alert email</span><input className="input" value={reports.alert_email || ''} onChange={(e) => setReports((r) => ({ ...r, alert_email: e.target.value }))} placeholder="client@example.com" /></label>
            <label className="field" style={{ marginBottom: 0 }}><span className="field-label">Cadence</span><select className="input" value={reports.report_cadence || 'off'} onChange={(e) => setReports((r) => ({ ...r, report_cadence: e.target.value }))}><option value="off">Off</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></label>
            <button className="btn btn-primary" disabled={savingReports} onClick={saveReports}>{savingReports ? 'Saving…' : 'Save'}</button>
            <button className="btn btn-secondary" {...roWrite(readOnly, { onClick: sendReportNow })}>Send report now</button>
          </div>
          <div style={{ marginTop: 'var(--s4)', borderTop: '1px solid var(--card-border, #e5e7eb)', paddingTop: 'var(--s4)' }}>
            <button className="btn-link" onClick={openCoverageReport}>Open the client coverage report ↗</button>
            <p style={{ color: 'var(--text-subtle)', fontSize: 'var(--fs-caption)', marginTop: 'var(--s2)', marginBottom: 0 }}>A public, read-only page of this client's published coverage — no login needed.</p>
          </div>
        </div>
  );

  const renderReleases = () => (
        <div>
          {/* "All releases" sits above the box, not inside it.
              It is the way out of this screen, and a way out drawn inside
              the thing it leaves reads as part of the record you are
              editing. Above the card it is where a back arrow goes. */}
          {pr && (
            <button type="button" className="btn-link"
              onClick={() => { setPr(null); loadReleases(); }}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--s1)', marginBottom: 'var(--s2)' }}>
              ← All releases
            </button>
          )}
          <div className="card">
          {pr ? (
            <PressReleaseEditor
              pr={pr} setPr={setPr} clientId={id} readOnly={readOnly} saving={prSaving}
              onSave={(opts) => savePR(null, opts)}
              onCancel={() => { setPr(null); loadReleases(); }}
              onCreateCampaign={createPitchCampaign}
            />
          ) : (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 'var(--s3)', flexWrap: 'wrap', gap: 'var(--s2)' }}>
                <p style={{ color: 'var(--text-subtle)', fontSize: 'var(--fs-body)', margin: 0 }}>Claude builds the fact sheet and the questions. You write the sentences.</p>
                <button className="btn btn-primary" onClick={newRelease}>+ New press release</button>
              </div>
              <table className="table">
                <thead><tr><th>Title</th><th>Brand</th><th>Created</th><th></th></tr></thead>
                <tbody>
                  {releases.map((r) => (
                    <tr key={r.id}>
                      <td>
                        {/* Badged wherever it appears. An example that cannot
                            be told apart from real work is worse than no
                            example, because somebody eventually sends it. */}
                        {r.is_example && <span className="chip chip-accent" style={{ marginRight: 'var(--s2)' }}>Example</span>}
                        <button className="row-trigger" onClick={() => openRelease(r.id)}>{r.title || '(untitled)'}</button>
                      </td>
                      <td>{r.brand || '—'}</td>
                      <td>{fmtDate(r.created_at)}</td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <button className="btn btn-secondary btn-sm" onClick={() => openRelease(r.id)}>Edit</button>{' '}
                        <button className="btn btn-danger btn-sm" onClick={() => deletePR(r)}>Delete</button>
                      </td>
                    </tr>
                  ))}
                  {!releases.length && <tr><td colSpan={4} style={{ color: 'var(--text-subtle)', padding: 'var(--s6)' }}>No press releases yet. Start one and build its fact sheet.</td></tr>}
                </tbody>
              </table>
            </div>
          )}
          </div>
        </div>
  );

  // Pitch was six jobs on one screen: the campaign list, two different AI
  // matchers, journalist discovery, the contact book and thank-yous. Each is
  // now its own row. The campaign detail view still takes over the Campaigns
  // screen, because opening a campaign is a mode rather than a destination.
  // The campaign list.
  //
  // "This is a really messy design." It was, and the mess was structural
  // rather than cosmetic. In one row:
  //
  //  - Five columns, three of them with no header.
  //  - The whole <tr> was clickable, and then four of its cells called
  //    stopPropagation to cancel that. A row that is a link except in four
  //    places is not a link, and nothing on screen said which parts were
  //    which.
  //  - Three ways to open the same campaign: the row, the underlined name,
  //    and an "Open full results" button inside an expanded strip.
  //  - The same send figures in three places: a progress bar under the name,
  //    "12/40 · 30% ▾" in the Sending column, and the accordion that button
  //    opened.
  //  - Pause and Delete each took a column of their own.
  //
  // Now: four labelled columns, no row click, one progress bar, and two ways
  // in that say where they go. Build opens the five-step flow; Results opens
  // the analytics, and each writes both the record and the view to the URL, so
  // each is a link you can send — a results view was not addressable at all
  // before. The send figures live in Results, which is what Results is for.
  const renderCampaigns = () => {
    // A press campaign open? Show its full send/preview/autopilot/results view.
    if (openPressCampaign) {
      return (
        <PressCampaignDetail clientId={id} campaignId={openPressCampaign} contacts={pressContacts} autoBuild={pressAutoBuild}
          view={campaignView} onView={setCampaignView}
          onExit={() => { setOpenPressCampaign(null); setPressAutoBuild(false); reloadPress(); }} />
      );
    }
    // Both params, set one after the other. I first wrote a combined hook for
    // this, on the theory that two navigate(replace) calls in one handler would
    // clobber each other because each reads window.location.search fresh and a
    // navigate does not land synchronously. A mutation showed the combined
    // version was not doing anything the two plain calls do not: both params
    // arrive, and the view holds. The theory was wrong and the hook was code
    // that earned nothing, so it is gone.
    const openOn = (r, view) => { setPressAutoBuild(false); setCampaignView(view); setOpenPressCampaign(r.campaign_id); };
    return (
        <div>
          {/* Press campaigns — the front door: pitch a release to journalists. */}
          <div className="card" style={{ marginBottom: 'var(--s4)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 'var(--s3)' }}>
              <div>
                <h3 className="h3 mb-2">Press campaigns</h3>
                <p style={{ color: 'var(--text-subtle)', fontSize: 'var(--fs-body)', margin: 0 }}>Pitch a release to journalists — paste a URL, ✨ auto-build the audience, personalise every email, then send and watch who’s interested.</p>
              </div>
              <button className="btn btn-primary" {...roWrite(readOnly, { onClick: () => setShowPressWizard(true) })}>+ New press campaign</button>
            </div>
            {!pressReleases.length ? (
              <p style={{ color: 'var(--text-subtle)', fontSize: 'var(--fs-body)', margin: 0 }}>No press campaigns yet — start one from a downloadfor.press URL.</p>
            ) : (
              <table className="table">
                <thead><tr>
                  <th>Campaign</th>
                  <th>Created</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Open</th>
                </tr></thead>
                <tbody>
                  {pressReleases.map((r) => {
                    const paused = r.campaign_status === 'paused';
                    const sent = r.stat_sent || 0, firstTotal = r.stat_first_total || 0;
                    const pending = r.stat_pending || 0, failed = r.stat_failed || 0;
                    const pct = firstTotal ? Math.round((sent / firstTotal) * 100) : 0;
                    const num = (n) => (n || 0).toLocaleString();
                    const live = !!r.campaign_id && firstTotal > 0;
                    const sending = live && !paused && pending > 0;
                    const complete = live && pending === 0 && sent > 0;
                    return (
                    <tr key={r.id} data-open-id={r.id}>
                      <td>
                        {renamingPR === r.id ? (
                          <input className="input" autoFocus value={renameText}
                            onChange={(e) => setRenameText(e.target.value)}
                            onBlur={() => saveRename(r)}
                            onKeyDown={(e) => { if (e.key === 'Enter') saveRename(r); if (e.key === 'Escape') setRenamingPR(null); }}
                            style={{ minWidth: 260, padding: 'var(--s1) var(--s2)', fontSize: 'var(--fs-body)' }} />
                        ) : (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--s2)' }}>
                            {/* The name opens Build, the same as the button, so
                                the obvious click is not a dead one. */}
                            <button className="row-trigger" title="Open this campaign"
                              disabled={!r.campaign_id}
                              onClick={() => openOn(r, 'setup')}
                              style={{ textDecoration: r.campaign_id ? 'underline' : 'none', fontWeight: r.display_name ? 600 : 400 }}>
                              {r.display_name || r.title || '(untitled release)'}
                            </button>
                            <button className="btn-icon btn-icon-sm" title="Rename campaign"
                              aria-label={`Rename ${r.display_name || r.title || 'this campaign'}`}
                              {...roWrite(readOnly, { onClick: () => startRename(r) })}>✎</button>
                          </span>
                        )}
                        {r.display_name && renamingPR !== r.id && (
                          <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', marginTop: 'var(--s1)' }}>{r.title}</div>
                        )}
                        {/* The one live signal a list needs: how far through the
                            send it is. The numbers behind it are in Results. */}
                        {live && (
                          <div style={{ marginTop: 'var(--s2)', maxWidth: 620 }}>
                            <div style={{ height: 7, background: 'var(--accent-soft, #eee)', borderRadius: 'var(--r-pill)', overflow: 'hidden' }}>
                              <div style={{ width: `${pct}%`, height: '100%', background: paused ? 'var(--warning)' : 'var(--positive)', borderRadius: 'var(--r-pill)', transition: 'width .4s' }} />
                            </div>
                            <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', marginTop: 'var(--s1)' }}>
                              {num(sent)} of {num(firstTotal)} emailed
                              {pending > 0 ? ` · ${num(pending)} to go` : ''}
                              {sending && fmtEta(r.stat_eta_seconds) ? ` · ${fmtEta(r.stat_eta_seconds)} left` : ''}
                              {failed > 0 ? <span style={{ color: 'var(--negative)' }}>{` · ${num(failed)} failed`}</span> : null}
                            </div>
                          </div>
                        )}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(r.created_at)}</td>
                      {/* Status in words. It was a percentage you clicked to see
                          a percentage. */}
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {!r.campaign_id ? <span className="chip">Draft</span>
                          : paused ? <span className="chip" style={{ color: 'var(--warning)' }}>Paused</span>
                          : sending ? <span className="chip" style={{ color: 'var(--positive)' }}>
                              <span className="spinner" style={{ width: 10, height: 10, borderWidth: 2, marginRight: 'var(--s1)' }} />Sending
                            </span>
                          : complete ? <span className="chip chip-success">Sent</span>
                          : <span className="chip">Ready</span>}
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', gap: 'var(--s2)', alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                          <button className="btn btn-secondary btn-sm" disabled={!r.campaign_id}
                            title="The audience, the emails and the send"
                            onClick={() => openOn(r, 'setup')}>Build</button>
                          {/* Disabled rather than absent while nothing has gone
                              out, so the column keeps its shape down the list
                              and the reason is on the control itself. */}
                          <button className="btn btn-secondary btn-sm" disabled={!live}
                            title={live ? 'Opens, clicks, replies and backlink attribution'
                                        : 'Nothing has been sent yet, so there are no results'}
                            onClick={() => openOn(r, 'results')}>Results</button>
                          {r.campaign_id && (
                            <button className="btn-icon" title={paused ? 'Resume sending' : 'Pause sending'}
                              aria-label={paused ? 'Resume sending' : 'Pause sending'}
                              {...roWrite(readOnly, { onClick: () => togglePausePR(r) })}>{paused ? '▶' : '⏸'}</button>
                          )}
                          <button className="btn-icon danger" title="Delete campaign"
                            aria-label={`Delete ${r.display_name || r.title || 'this campaign'}`}
                            {...roWrite(readOnly, { onClick: () => deletePressCampaign(r) })}>✕</button>
                        </div>
                      </td>
                    </tr>
                  );})}
                </tbody>
              </table>
            )}
          </div>
        </div>
    );
  };

  // Both blocks answer "who do I send this story to", from a pasted story and
  // from the contact book respectively.
  // One card, one list. The two that used to be here asked the same question
  // with two boxes to paste the same release into; /pitch-match runs both
  // engines and merges them. See components/MatchPanel.jsx.
  const renderMatch = () => (
    <MatchPanel clientId={id} clientName={client?.name} releases={releases} readOnly={readOnly}
      onOpenJournalist={(jid) => setProfileTarget({ type: 'journalist', id: jid })} />
  );

  const renderFind = () => (
        <div>
          <div className="card" style={{ marginBottom: 'var(--s4)' }}>
            <div style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', marginBottom: suggestions.length ? 12 : 0 }}>
              <div style={{ flex: 1, minWidth: 240 }}>
                <h3 className="h3 mb-2">🔭 Find new journalists</h3>
                <p style={{ color: 'var(--text-subtle)', fontSize: 'var(--fs-body)', margin: 0 }}>
                  Claude researches the web for journalists who cover {client?.name || 'this client'}’s beats and aren’t on your list yet. Nothing’s added until you approve it.
                </p>
              </div>
              <button className="btn btn-primary" {...roWrite(readOnly, { onClick: runScout, disabled: scoutBusy })}>
                {scoutBusy ? 'Scanning…' : '✦ Find new journalists'}
              </button>
            </div>
            {suggestions.length > 0 && (
              <>
                {/* "Add" does two things, and only one of them was obvious.
                    Approving a suggestion writes the journalist into the
                    shared media database (reusing the row if that email is
                    already in it) AND attaches them to this client. The
                    buttons now say both, because an AM adding forty names
                    is entitled to know they are adding them to everyone's
                    database as well as to this account. */}
                <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center', marginBottom: 'var(--s2)', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-muted)' }}>{suggestions.length} to review{selSugg.size ? ` · ${selSugg.size} selected` : ''}</span>
                  <button className="btn btn-primary btn-sm" {...roWrite(readOnly, { onClick: () => bulkSuggestions('approve', suggestions.map((s) => s.id)) })}>Add all {suggestions.length} to DB + client</button>
                  {selSugg.size > 0 && <>
                    <button className="btn btn-secondary btn-sm" {...roWrite(readOnly, { onClick: () => bulkSuggestions('approve') })}>Add selected to DB + client</button>
                    <button className="btn btn-secondary btn-sm" onClick={() => bulkSuggestions('dismiss')}>Dismiss selected</button>
                  </>}
                </div>
                <table className="table">
                  <thead><tr><th style={{ width: 28 }}><input type="checkbox" checked={selSugg.size === suggestions.length} onChange={toggleAllSugg} /></th><th>Journalist</th><th>Outlet</th><th>Beat</th><th>Why</th><th style={{ width: 210 }}></th></tr></thead>
                  <tbody>
                    {suggestions.map((s) => (
                      <tr key={s.id}>
                        <td><input type="checkbox" checked={selSugg.has(s.id)} onChange={() => toggleSugg(s.id)} /></td>
                        <td>
                          <div style={{ fontWeight: 600 }}>
                            {s.name}
                            {s.source === 'rss' && <span className="chip" style={{ fontSize: 'var(--fs-caption)', marginLeft: 'var(--s2)' }} title="Discovered from this outlet's RSS feed">🛰 via feed</span>}
                          </div>
                          {s.email
                            ? <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>{s.email}</div>
                            : s.guessed_email
                              ? <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--danger, #c62828)', fontWeight: 600 }} title="Guessed from this outlet's email pattern — NOT confirmed">{s.guessed_email} <span style={{ fontWeight: 400 }}>· guess</span></div>
                              : <span className="chip" style={{ fontSize: 'var(--fs-caption)' }}>no email</span>}
                        </td>
                        <td>{s.outlet || '—'}</td>
                        <td style={{ fontSize: 'var(--fs-caption)' }}>{s.beat || '—'}</td>
                        <td style={{ fontSize: 'var(--fs-caption)' }}>
                          {s.why || '—'}
                          {s.source_url && <> · <a href={s.source_url} target="_blank" rel="noopener noreferrer">source ↗</a></>}
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          <button className="btn btn-secondary btn-sm" {...roWrite(readOnly, { onClick: () => approveSuggestion(s.id) })} title="Adds this journalist to the shared media database and attaches them to this client">Add to DB + client</button>
                          <button className="btn btn-secondary btn-sm" style={{ marginLeft: 'var(--s1)' }} onClick={() => dismissSuggestion(s.id)} title="Dismiss">✕</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
          </div>
        </div>
  );

  // The contact book and the thank-yous owed are one record of the same
  // relationships, so they stay together.
  // The contact book. One job: who you know, how warm, when last featured.
  //
  // Thank-yous used to sit under it on the same screen. They are a queue you
  // work through, not a record you consult, and they belong after the
  // campaign that earned them — which is where the 31 Oct review put them:
  // "move thank-yous to a new page after campaigns".
  const renderContacts = () => (
        <div>
          <div className="card" style={{ marginBottom: 'var(--s4)' }}>
            <table className="table">
              <thead><tr><th>Journalist</th><th>Outlet</th><th>Tier</th><th>Published</th><th>Hit rate</th><th>Last featured</th><th>Relationship</th></tr></thead>
              <tbody>
                {journalists.map((j) => (
                  <tr key={j.id}>
                    <td><button type="button" className="row-trigger" onClick={() => setProfileTarget({ type: 'journalist', id: j.id })}>{j.name}</button></td>
                    <td>{j.outlet || '—'}</td>
                    <td>{j.tier ? <span className="chip">T{j.tier}</span> : '—'}</td>
                    <td>{j.published}</td>
                    <td>{j.hit_rate == null ? '—' : Math.round(j.hit_rate * 100) + '%'}</td>
                    <td>{fmtDate(j.last_featured)}</td>
                    <td><span className="chip chip-accent">{j.strength} · {j.strength_label}</span>{j.warm ? <span className="chip chip-warm" style={{ marginLeft: 'var(--s2)' }} title={j.warm_reason || 'engaging with a live campaign'}>🔥 warm</span> : null}{j.gone_quiet ? <span className="chip" style={{ marginLeft: 'var(--s2)' }}>quiet</span> : null}</td>
                  </tr>
                ))}
                {!journalists.length && <tr><td colSpan={7} style={{ color: 'var(--text-subtle)', padding: 'var(--s6)' }}>No journalists have covered {client?.name || 'this client'} yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
  );

  // Thank-yous. A queue, on its own screen, after Campaigns.
  const renderThanks = () => (
        <div>
          <div className="card">
            <div style={{ display: 'flex', gap: 'var(--s3)', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', marginBottom: 'var(--s3)' }}>
              <div style={{ flex: 1, minWidth: 240 }}>
                <h3 className="h3 mb-2">Thank-yous</h3>
                <p style={{ color: 'var(--text-subtle)', fontSize: 'var(--fs-body)', margin: 0 }}>
                  Journalists who featured {client?.name || 'this client'} and have a real email on file but haven't been thanked yet. Claude drafts a fresh, never-repeating note — review and send.
                </p>
              </div>
              {thankSettings && (
                <label className="field" style={{ minWidth: 280 }}>
                  <span className="field-label">Auto-send</span>
                  <select className="input" value={thankSettings.thank_stage || 'assist'} onChange={(e) => setThankStage(e.target.value)}>
                    {Object.entries(thankSettings.stages || { assist: 'Assisted — I approve every send' }).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </label>
              )}
            </div>
            {thankSettings && thankSettings.record && (thankSettings.record.approved + thankSettings.record.edited + thankSettings.record.rejected + thankSettings.record.auto > 0) && (
              <p style={{ color: 'var(--text-subtle)', fontSize: 'var(--fs-caption)', marginBottom: 'var(--s3)' }}>
                Track record: {thankSettings.record.approved} approved · {thankSettings.record.edited} edited · {thankSettings.record.auto} auto-sent · {thankSettings.record.rejected} skipped.
                {thankSettings.thank_stage === 'assist' ? ' Once the approvals build up, switch on supervised or auto sending above.' : ''}
              </p>
            )}
            <table className="table">
              <thead><tr><th>Journalist</th><th>Publication</th><th>Story</th><th>Date</th><th></th></tr></thead>
              <tbody>
                {thanks.map((r) => (
                  <tr key={r.id}>
                    <td>{r.journalist || '—'}</td>
                    <td>{r.outlet || '—'}</td>
                    <td>{r.story_url ? <a href={r.story_url} target="_blank" rel="noreferrer">{(r.story_title || 'View').slice(0, 60)}</a> : (r.story_title || '—')}</td>
                    <td>{fmtDate(r.issue_date)}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <button className="btn btn-primary btn-sm" {...roWrite(readOnly, { onClick: () => openDraft(r) })}>Draft thank-you</button>{' '}
                      <button className="btn btn-secondary btn-sm" onClick={() => skipThank(r)}>Skip</button>
                    </td>
                  </tr>
                ))}
                {!thanks.length && <tr><td colSpan={5} style={{ color: 'var(--text-subtle)', padding: 'var(--s6)' }}>No thank-yous waiting. They appear here once a piece is marked Published and the journalist has an email on file.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
  );

  // Track splits in two. Logging what you have won and watching for what
  // you have not noticed yet are different jobs on different cadences: the
  // log is where you add and verify entries, the monitor is a triage queue
  // of what the saved searches found. They shared a screen because Track
  // used to be one tab.
  const renderCoverage = () => (
        <div>
          {/* What press has earned in links, across every campaign. This was
              Earned → Measure → Reports, a screen holding a per-campaign
              table; per-campaign attribution now lives on each campaign's own
              Results, so all the screen had left was the total, and a screen
              for one total is a screen nobody opens. */}
          {/* Open calls against this client: the second door the section never
              had. Earned is where somebody sits when they are thinking about
              this client's profile, so it is where an award deadline is worth
              knowing about. */}
          <OpenCallsForClient clientId={id} />
          <PrBacklinkTotal clientId={id} />
          {/* A search result whose row is not here. The list loads the most
              recent 500, so an old entry can be addressed and not present —
              and saying nothing would read as the link being broken. */}
          {missingCoverage && (
            <div className="notice-missing" role="status">
              That entry is not in this list. The list holds the most recent 500,
              so it may be older than those, or it may have been deleted.
              <button type="button" className="btn-link" onClick={() => setMissingCoverage(false)}>Dismiss</button>
            </div>
          )}
          {/* One primary action, one secondary; the CSV imports fold into a
              single menu and the utilities become quiet links, so the row
              reads as a clear hierarchy rather than six equal pills. */}
          <input ref={fileRef} type="file" accept=".csv" onChange={(e) => doImport(e, false)} style={{ display: 'none' }} />
          <input ref={combinedRef} type="file" accept=".csv" onChange={(e) => doImport(e, true)} style={{ display: 'none' }} />
          <div className="row between center wrap" style={{ gap: 'var(--s3)', marginBottom: 'var(--s4)' }}>
            <div className="row wrap" style={{ gap: 'var(--s2)', alignItems: 'center' }}>
              <button className="btn btn-primary" onClick={() => startEdit(null)}>+ Add entry</button>
              <button className="btn btn-secondary" onClick={() => setUrlModal(true)} title="Paste a coverage URL — Corbel reads the publication's own article data (headline, byline, date, standfirst, lead image), then asks to merge with a pending pitch or log as new">From a link</button>
              <div className="menu-anchor" ref={importMenuRef}>
                <button className="btn btn-secondary" disabled={importing} aria-haspopup="menu" aria-expanded={importOpen}
                  onClick={() => setImportOpen(o => !o)}>{importing ? 'Importing…' : '↑ Import ▾'}</button>
                {importOpen && (
                  <div className="menu-panel" role="menu">
                    <button role="menuitem" className="menu-item" disabled={importing}
                      onClick={() => { setImportOpen(false); fileRef.current && fileRef.current.click(); }}>
                      This client
                      <span className="menu-item-sub">Import a CSV editorial log for {client?.name || 'this client'}</span>
                    </button>
                    <button role="menuitem" className="menu-item" disabled={importing}
                      onClick={() => { setImportOpen(false); combinedRef.current && combinedRef.current.click(); }}>
                      Combined — all clients
                      <span className="menu-item-sub">Routes each row to the matching client by the CSV's Client column</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
            <div className="row" style={{ gap: 'var(--s4)', alignItems: 'center' }}>
              <button className="btn btn-secondary btn-sm" onClick={openCoverageReport}
                title="Open the read-only coverage report the client sees, in a new tab">Coverage Report ↗</button>
              <button className="btn-link" disabled={checkingLinks} onClick={verifyCoverage}
                title="Request every story URL and report which are still live, so a piece that was moved or pulled does not sit in the log looking fine">
                {checkingLinks ? 'Verifying…' : 'Verify coverage'}</button>
              {/* The result, where you can read it. A toast says it once and
                  goes; the number you want to look at twice belongs on screen. */}
              {linkResult && (
                <span className="body-xs text-subtle">
                  {linkResult.live} of {linkResult.checked} live
                  {linkResult.broken ? ` · ${linkResult.broken} dead` : ''}
                  {linkResult.uncertain ? ` · ${linkResult.uncertain} unreachable` : ''}
                </span>
              )}
            </div>
          </div>

          {/* Two rows, not one that wraps.
              Status chips, search and sort were a single flex row with
              flexWrap, so the sort dropped onto a line of its own as soon as
              the status counts grew — which reads as a layout fault rather
              than a deliberate break. Filtering above, searching and sorting
              below, each row keeping its own shape at any width. */}
          <div className="card" style={{ marginBottom: 'var(--s4)', display: 'grid', gap: 'var(--s3)' }}>
            <div style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'center', flexWrap: 'wrap' }}>
              <span className="caption" style={{ marginRight: 'var(--s1)' }}>Status</span>
              <div className="filter-bar">
                {[['all', 'All'], ...STATUSES].map(([v, l]) => {
                  const count = v === 'all' ? log.length : log.filter(r => r.status === v).length;
                  return (
                    <button key={v} type="button" onClick={() => setCoverageFilter(v)}
                      className={`filter-tab ${coverageFilter === v ? 'active' : ''}`}>
                      {l}<span className="tab-count">{count}</span>
                    </button>
                  );
                })}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'center', flexWrap: 'wrap' }}>
              <input
                className="input"
                style={{ flex: '1 1 220px', minWidth: 0 }}
                value={coverageQuery}
                onChange={(e) => setCoverageQuery(e.target.value)}
                placeholder="Search coverage…"
                aria-label="Search coverage"
              />
              <span className="caption">Sort</span>
              <select className="input" style={{ width: 'auto' }} value={coverageSort} onChange={(e) => setCoverageSort(e.target.value)}
                aria-label="Sort coverage">
                <option value="date_desc">Newest first</option>
                <option value="date_asc">Oldest first</option>
                <option value="outlet">Publication A→Z</option>
                <option value="journalist">Journalist A→Z</option>
              </select>
            </div>
          </div>

          {combinedResult && (
            <div className="card" style={{ marginBottom: 'var(--s4)', borderLeft: '3px solid var(--accent)' }}>
              <strong>{combinedResult.skipped} rows skipped.</strong> Unmatched client names (no platform client with that name):
              <div style={{ marginTop: 'var(--s2)', color: 'var(--text-subtle)', fontSize: 'var(--fs-body)' }}>{combinedResult.unmatched.join(', ')}</div>
            </div>
          )}

          <div className="card" style={{ marginBottom: 'var(--s4)' }}>
            <table className="table">
              {/* Six columns, not nine. The old table gave the headline the
                  narrowest column on the screen: Story was 176px while three
                  date columns took 265px between them and were mostly em
                  dashes, and Country was empty on every row logged from a
                  link. Country folds under Publication, the three dates
                  collapse into the one that matters for that row's status, and
                  the 248px that frees up goes to the piece itself. */}
              <thead><tr>
                <th>Publication</th><th>Journalist</th><th>Status</th>
                <th>Date</th><th>Story</th><th></th>
              </tr></thead>
              <tbody>
                {(() => {
                  const q = coverageQuery.trim().toLowerCase();
                  const filtered = log.filter(r => {
                    if (coverageFilter !== 'all' && r.status !== coverageFilter) return false;
                    if (!q) return true;
                    return [r.outlet, r.journalist, r.story_title, r.story_url, r.country, r.notes_outcome, r.status_label]
                      .some(v => v && String(v).toLowerCase().includes(q));
                  });
                  const sorted = [...filtered].sort((a, b) => {
                    if (coverageSort === 'date_asc') return new Date(a.issue_date || 0) - new Date(b.issue_date || 0);
                    if (coverageSort === 'outlet') return (a.outlet || '').localeCompare(b.outlet || '');
                    if (coverageSort === 'journalist') return (a.journalist || '').localeCompare(b.journalist || '');
                    return new Date(b.issue_date || 0) - new Date(a.issue_date || 0);
                  });
                  if (!sorted.length) return (
                    <tr><td colSpan={6} style={{ color: 'var(--text-subtle)', padding: 'var(--s6)' }}>
                      {log.length ? (q ? `No coverage matches “${coverageQuery.trim()}”.` : `No coverage matches "${coverageFilter}".`) : 'No coverage yet. Add an entry, or import your editorial log CSV.'}
                    </td></tr>
                  );
                  return sorted.map((r) => (
                    <tr key={r.id}>
                      <td title={r.outlet || ''}>
                        {r.outlet_id && r.outlet ? <button type="button" className="row-trigger" onClick={() => setProfileTarget({ type: 'outlet', id: r.outlet_id })}>{r.outlet}</button> : (r.outlet || '—')}
                        {r.country ? <span className="cc-sub">{r.country}</span> : null}
                      </td>
                      <td title={r.journalist || ''}>{r.contact_id && r.journalist ? <button type="button" className="row-trigger" onClick={() => setProfileTarget({ type: 'journalist', id: r.contact_id })}>{r.journalist}</button> : (r.journalist || '—')}</td>
                      <td style={{ whiteSpace: 'nowrap' }}><StatusPill status={r.status} label={r.status_label || r.status} /></td>
                      <td style={{ whiteSpace: 'nowrap' }}>{(() => {
                        const d = rowDate(r);
                        if (!d.value) return '—';
                        return <>{fmtDate(d.value)}<span className="cc-date-label">{d.label}</span></>;
                      })()}</td>
                      <td>
                        <div className="cc-story">
                          <CaptureThumb src={r.hero_image_url} alt="" />
                          <div className="cc-story-text">
                            <span>
                              {r.story_url
                                ? <a
                                    href={r.story_url} target="_blank" rel="noreferrer"
                                    style={linkStyleFor(r.link_status) || undefined}
                                    title={linkTitleFor(r.link_status, r.link_status_code, r.link_checked_at, r.link_final_url) || r.story_title || r.story_url}
                                  >{r.story_title || 'View'}{r.link_status === 'broken' ? ' ⚠' : r.link_status === 'uncertain' ? ' ?' : ''}</a>
                                : (r.story_title || '—')}
                              {accessLabel(r.access) ? <span className="capture-access"> · {accessLabel(r.access)}</span> : null}
                              {r.attachment_url ? <> · <a href={r.attachment_url} target="_blank" rel="noreferrer" title={r.attachment_filename || 'Attached PDF'}>📎 PDF</a></> : null}
                            </span>
                            {r.standfirst ? <span className="cc-story-standfirst">{r.standfirst}</span> : null}
                          </div>
                        </div>
                      </td>
                      <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                        <button className="btn btn-secondary btn-sm" onClick={() => startEdit(r)}>Open</button>{' '}
                        <button type="button" title="Delete this coverage entry" aria-label="Delete" onClick={() => deleteEntry(r)}
                          className="btn-icon btn-icon-sm danger">✕</button>
                      </td>
                    </tr>
                  ));
                })()}
              </tbody>
            </table>
          </div>
        </div>
  );

  const renderMonitor = () => (
        <div>
          <div className="card">
            <h3 className="h3 mb-2">Coverage monitor</h3>
            <p style={{ color: 'var(--text-subtle)', fontSize: 'var(--fs-body)', marginBottom: 'var(--s3)' }}>
              Saved searches check Google News (via Serper) and your Google Alerts RSS on a schedule (twice daily). New hits land in the review queue below for you to confirm or dismiss.
            </p>
            {!serperOn && (
              <div className="card" style={{ background: 'var(--warning-soft)', color: 'var(--warning)', fontSize: 'var(--fs-body)', marginBottom: 'var(--s3)', padding: 'var(--s3) var(--s3)' }}>
                <strong>Google News is off.</strong> No Serper API key is set, so News searches return nothing — add one in <strong>Settings → October Outreach</strong>. Google Alerts RSS searches still work without it.
              </div>
            )}
            {/* A grid, not a flex row. The two fields had the wrong priorities:
                the query grew and the RSS field, which holds a ~90-character
                Google Alerts URL, was the fixed one, so the URL was always the
                truncated field. And flex-wrap dropped "Add search" onto a line
                of its own at mid widths with three fields still on the row
                above it. Columns now give the URL twice the query's share and
                keep the button on the fields' baseline. */}
            <div className="monitor-add">
              <label className="field"><span className="field-label">Google News query</span><input className="input" value={newSearch.query} onChange={(e) => setNewSearch((s) => ({ ...s, query: e.target.value }))} placeholder='e.g. "Northgate Studio" architecture' /></label>
              <label className="field"><span className="field-label">Google Alerts RSS (optional)</span><input className="input" value={newSearch.alerts_rss} onChange={(e) => setNewSearch((s) => ({ ...s, alerts_rss: e.target.value }))} placeholder="https://www.google.com/alerts/feeds/…" /></label>
              <label className="field"><span className="field-label">Frequency</span><select className="input" value={newSearch.cadence} onChange={(e) => setNewSearch((s) => ({ ...s, cadence: e.target.value }))}><option value="daily">Daily</option><option value="weekly">Weekly</option></select></label>
              <button className="btn btn-primary" onClick={addSearch}>Add search</button>
            </div>
            <table className="table" style={{ marginBottom: 'var(--s6)' }}>
              <thead><tr><th>Query</th><th>Sources</th><th>Frequency</th><th>Last run</th><th></th></tr></thead>
              <tbody>
                {searches.map((s) => (
                  <tr key={s.id}>
                    <td>{s.query || '—'}</td>
                    <td>{(s.sources || '').replace('serper', 'News').replace('alerts', 'Alerts')}</td>
                    <td>{s.cadence}</td>
                    <td>{s.last_run_at ? fmtDate(s.last_run_at) : 'never'}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <button className="btn btn-secondary btn-sm" {...roWrite(readOnly, { onClick: () => runSearchNow(s.id) })}>Run now</button>{' '}
                      <button className="btn btn-danger btn-sm" onClick={() => deleteSearch(s.id)}>Delete</button>
                    </td>
                  </tr>
                ))}
                {!searches.length && <tr><td colSpan={5} style={{ color: 'var(--text-subtle)', padding: 'var(--s6)' }}>No saved searches. Add one above — it checks Google News + your Alerts feed on a schedule.</td></tr>}
              </tbody>
            </table>

            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s3)', flexWrap: 'wrap', marginBottom: 'var(--s2)' }}>
              <h3 className="h3" style={{ margin: 0 }}>Review queue {queue.length ? `(${queue.length})` : ''}</h3>
              {queueSel.size > 0 && (
                <span style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center' }}>
                  <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>{queueSel.size} selected</span>
                  <button className="btn btn-primary btn-sm" disabled={bulkBusy} onClick={() => bulkReview('published')}>Confirm selected</button>
                  <button className="btn btn-secondary btn-sm" disabled={bulkBusy} onClick={() => bulkReview('dismissed')}>Dismiss selected</button>
                </span>
              )}
            </div>
            <table className="table">
              <thead><tr>
                <th style={{ width: 28 }}><input type="checkbox" title="Select all" checked={queue.length > 0 && queueSel.size === queue.length} onChange={toggleQueueSelAll} /></th>
                <th>Publication</th><th>Story</th><th>Date</th><th>Source</th><th></th>
              </tr></thead>
              <tbody>
                {queue.map((r) => (
                  <tr key={r.id} style={queueSel.has(r.id) ? { background: 'var(--accent-soft)' } : undefined}>
                    <td><input type="checkbox" checked={queueSel.has(r.id)} onChange={() => toggleQueueSel(r.id)} /></td>
                    <td>{r.outlet || '—'}</td>
                    <td>{r.story_url ? <a href={r.story_url} target="_blank" rel="noreferrer">{(r.story_title || 'View').slice(0, 70)}</a> : (r.story_title || '—')}</td>
                    <td>{fmtDate(r.issue_date)}</td>
                    <td>{r.source === 'alerts' ? 'Alerts' : 'News'}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <button className="btn btn-primary btn-sm" onClick={() => reviewItem(r.id, 'published')}>Confirm</button>{' '}
                      <button className="btn btn-secondary btn-sm" onClick={() => reviewItem(r.id, 'dismissed')}>Dismiss</button>
                    </td>
                  </tr>
                ))}
                {!queue.length && <tr><td colSpan={6} style={{ color: 'var(--text-subtle)', padding: 'var(--s6)' }}>Nothing awaiting review. Run a search or wait for the scheduled check.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
  );

  return (
    <div className="suite-client-pr">
      <PageShell
        title="Earned"
        subtitle={client?.name}
        tabActions={(
          /* Share stopped being a section you scroll past on the way to the
             coverage log. It is something you do when a report is due, so it
             opens over the page and closes again.

             The writing standard joins it on the Releases screen. It was a
             button under the release title, which put a rule about how all
             releases are written inside one record, below the fold of the
             card it governs. Up here it reads as what it is, and it is
             reachable from the list as well as from a release. */
          <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center', flexWrap: 'wrap' }}>
            {tab === 'press' && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setStandardOpen(true)}>
                The writing standard
              </button>
            )}
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShareOpen(true)}>
              Share
            </button>
          </div>
        )}
      >
      {/* What this pillar actually drove, and its share of the account. The
          whole Measure panel on four pages would put refund rate on the PR
          page; this is the three headline numbers filtered to this pillar's
          own GA4 channels, which is the version that answers "is this
          working". */}
      <PillarMeasure clientId={id} pillar="earned" />

      {loading && <div className="card"><p style={{ color: 'var(--text-subtle)', padding: 'var(--s6)' }}>Loading…</p></div>}

      {/* Track is the page. It was the only thing behind a "Health" tab, and
          then the first section of an accordion inside it, so reaching the
          coverage log — the reason anyone opens Earned — took two clicks
          through containers that held one useful thing each. */}
      {!loading && tab === 'coverage' && renderCoverage()}
      {!loading && tab === 'monitor' && renderMonitor()}
      {!loading && tab === 'journalists' && renderCampaigns()}
      {!loading && tab === 'contacts' && renderContacts()}
      {!loading && tab === 'thanks' && renderThanks()}
      {!loading && tab === 'find' && renderFind()}
      {!loading && tab === 'match' && renderMatch()}
      {!loading && tab === 'press' && renderReleases()}

      {/* Share — the client digest and the live coverage report. */}
      <SideDrawer
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        kicker="Earned"
        title="Share with the client"
        width={860}
      >
        {renderShare()}
      </SideDrawer>

      <WritingStandardDrawer open={standardOpen} onClose={() => setStandardOpen(false)} />

      {editing && (
        <div className="modal-backdrop" onClick={() => !saving && setEditing(null)}>
          <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
            {/* The headline, not "Edit entry". This modal is the one door to a
                coverage row: the capture it holds, the fields, the PDF. A
                second overlay showing an overlapping subset of the same record
                would leave the question of which one to open to fix a wrong
                publication, and the answer has to be one of them. */}
            <div className="modal-head">
              <h2 style={{ fontSize: 'var(--fs-title)', fontWeight: 700, margin: 0 }}>
                {editing.id ? (editing.story_title || 'Coverage entry') : 'New entry'}
              </h2>
              <button type="button" onClick={() => setEditing(null)} className="modal-close" aria-label="Close">×</button>
            </div>

            {editing.id && (editing.has_capture || editing.standfirst || editing.hero_image_url || editing.story_url) && (
              <div style={{ marginBottom: 'var(--s4)' }}>
                <CaptureCard hideHeadline fields={{
                  title: editing.story_title, publication: editing.publication,
                  journalist: editing.press_contact, date: editing.issue_date,
                  standfirst: editing.standfirst, heroImage: editing.hero_image_url,
                  access: editing.access,
                }}>
                  {editing.has_capture ? (
                    <>
                      <CaptureProvenance id={editing.id} at={editing.captured_at} url={editing.story_url} />
                    </>
                  ) : (
                    <p className="capture-provenance">
                      <span className="capture-dot" style={{ background: 'var(--text-subtle)' }} aria-hidden="true" />
                      Nothing was captured for this entry.
                      {editing.story_url ? ' Read it from its link below.' : ' It has no link to read.'}
                    </p>
                  )}
                  {editing.story_url && (
                    <p style={{ margin: 'var(--s2) 0 0' }}>
                      <button type="button" className="btn-link" disabled={recapturing} onClick={doRecapture}>
                        {recapturing ? 'Reading the page…' : (editing.has_capture ? 'Re-capture from the link' : 'Capture from the link')}
                      </button>
                    </p>
                  )}
                </CaptureCard>

                {recapture && (
                  <div className="card" style={{ marginTop: 'var(--s3)' }}>
                    <div className="caption" style={{ marginBottom: 'var(--s2)' }}>What the page says now</div>
                    <CaptureCard fields={recapture.fields}>
                      <ProvenanceLine capture={recapture.fields.capture} />
                    </CaptureCard>
                    <RecaptureDiff current={recapture.current} next={recapture.fields} />
                    <div className="row" style={{ gap: 'var(--s2)', marginTop: 'var(--s3)' }}>
                      <button className="btn btn-primary btn-sm" disabled={recapturing} onClick={applyRecapture}>Use this</button>
                      <button className="btn btn-secondary btn-sm" disabled={recapturing} onClick={() => setRecapture(null)}>Keep what is stored</button>
                    </div>
                  </div>
                )}
              </div>
            )}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--s3)' }}>
              <label className="field"><span className="field-label">Story title</span><input className="input" value={f.story_title} onChange={(e) => setF('story_title', e.target.value)} /></label>
              <label className="field"><span className="field-label">Status</span><select className="input" value={f.status} onChange={(e) => setF('status', e.target.value)}>{STATUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
              <label className="field"><span className="field-label">Journalist</span><input className="input" value={f.press_contact} onChange={(e) => setF('press_contact', e.target.value)} placeholder="Journalist name" /></label>
              <label className="field"><span className="field-label">Publication</span><input className="input" value={f.publication} onChange={(e) => setF('publication', e.target.value)} /></label>
              <label className="field"><span className="field-label">Country</span><input className="input" value={f.country} onChange={(e) => setF('country', e.target.value)} /></label>
              <label className="field"><span className="field-label">Issue date</span><input className="input" type="date" value={f.issue_date} onChange={(e) => setF('issue_date', e.target.value)} /></label>
              <label className="field"><span className="field-label">Request date</span><input className="input" type="date" value={f.request_date} onChange={(e) => setF('request_date', e.target.value)} /></label>
              <label className="field"><span className="field-label">Interview date</span><input className="input" type="date" value={f.interview_date} onChange={(e) => setF('interview_date', e.target.value)} /></label>
              <label className="field" style={{ gridColumn: '1/-1' }}><span className="field-label">Story URL</span><input className="input" value={f.story_url} onChange={(e) => setF('story_url', e.target.value)} placeholder="https://…" /></label>
              {/* A publisher's standfirst reaches the client's own coverage
                  report, and it can be wrong, unflattering, or about the wrong
                  project. A captured field nobody can correct is worse than a
                  blank one. */}
              <label className="field" style={{ gridColumn: '1/-1' }}>
                <span className="field-label">Standfirst (shown to the client)</span>
                <textarea className="input" rows={2} value={f.standfirst} onChange={(e) => setF('standfirst', e.target.value)}
                  placeholder="The publication's own summary of the piece" />
              </label>
              <label className="field">
                <span className="field-label">Lead image URL</span>
                <input className="input" value={f.hero_image_url} onChange={(e) => setF('hero_image_url', e.target.value)} placeholder="https://…" />
              </label>
              <label className="field">
                <span className="field-label">Access</span>
                <select className="input" value={f.access || ''} onChange={(e) => setF('access', e.target.value)}>
                  <option value="">Not recorded</option>
                  <option value="free">Free to read</option>
                  <option value="paywalled">Subscribers only</option>
                  <option value="unknown">Publisher does not say</option>
                </select>
              </label>
              <label className="field" style={{ gridColumn: '1/-1' }}><span className="field-label">Pitch / request</span><textarea className="input" rows={2} value={f.pitch_request} onChange={(e) => setF('pitch_request', e.target.value)} placeholder="What the journalist asked for, or your original pitch angle" /></label>
              <label className="field" style={{ gridColumn: '1/-1' }}><span className="field-label">Notes / outcome (internal)</span><textarea className="input" rows={2} value={f.notes_outcome} onChange={(e) => setF('notes_outcome', e.target.value)} /></label>
              <div className="field" style={{ gridColumn: '1/-1' }}>
                <span className="field-label">Attachment (PDF — magazine scan, cutout, advance copy)</span>
                {editing.id ? (
                  <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center', flexWrap: 'wrap' }}>
                    {f.attachment_url ? (
                      <>
                        <a href={f.attachment_url} target="_blank" rel="noreferrer" className="btn btn-secondary btn-sm">📎 {f.attachment_filename || 'View PDF'}</a>
                        <button className="btn btn-secondary btn-sm" type="button" onClick={removeAttachment}>Remove</button>
                      </>
                    ) : (
                      <>
                        <input ref={attachRef} type="file" accept="application/pdf,.pdf" onChange={uploadAttachment} style={{ display: 'none' }} />
                        <button className="btn btn-secondary btn-sm" type="button" disabled={attaching} onClick={() => attachRef.current && attachRef.current.click()}>{attaching ? 'Uploading…' : '↑ Attach PDF'}</button>
                        <span style={{ color: 'var(--text-subtle)', fontSize: 'var(--fs-caption)' }}>For coverage that only exists in print.</span>
                      </>
                    )}
                  </div>
                ) : (
                  <span style={{ color: 'var(--text-subtle)', fontSize: 'var(--fs-caption)' }}>Save the entry first, then re-open to attach a PDF.</span>
                )}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 'var(--s2)', marginTop: 'var(--s4)', justifyContent: 'flex-end' }}>
              <button className="btn btn-secondary" onClick={() => setEditing(null)}>Cancel</button>
              <button className="btn btn-primary" disabled={saving} onClick={saveEntry}>{saving ? 'Saving…' : 'Save'}</button>
            </div>
          </div>
        </div>
      )}

      {thankDraft && (
        <div className="modal-backdrop" style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50, padding: 'var(--s4)' }} onClick={() => !sendingThank && setThankDraft(null)}>
          <div className="card" style={{ maxWidth: 560, width: '100%', maxHeight: '90vh', overflow: 'auto' }} onClick={(e) => e.stopPropagation()}>
            <h3 className="h3 mb-2">Thank {thankDraft.journalist || 'journalist'}{thankDraft.outlet ? ` · ${thankDraft.outlet}` : ''}</h3>
            {drafting ? (
              <p style={{ color: 'var(--text-subtle)', padding: 'var(--s6)' }}>Drafting…</p>
            ) : (
              <>
                {thankDraft.tone || thankDraft.confidence ? (
                  <p style={{ color: 'var(--text-subtle)', fontSize: 'var(--fs-caption)', marginBottom: 'var(--s3)' }}>
                    {thankDraft.tone ? <>Tone: <strong>{thankDraft.tone}</strong>. </> : null}
                    {thankDraft.confidence ? <>Claude confidence: <strong>{Math.round(thankDraft.confidence * 100)}%</strong></> : null}
                  </p>
                ) : null}
                {!thankDraft.to && <div className="card" style={{ borderLeft: '3px solid var(--accent)', marginBottom: 'var(--s3)', fontSize: 'var(--fs-body)' }}>No real email on file for this journalist — can't send.</div>}
                <label className="field" style={{ marginBottom: 'var(--s3)' }}><span className="field-label">To</span><input className="input" value={thankDraft.to} readOnly placeholder="—" /></label>
                <label className="field" style={{ marginBottom: 'var(--s3)' }}><span className="field-label">Subject</span><input className="input" value={thankDraft.subject} onChange={(e) => setThankDraft((t) => ({ ...t, subject: e.target.value, edited: true }))} /></label>
                <label className="field" style={{ marginBottom: 'var(--s3)' }}><span className="field-label">Message</span><textarea className="input" rows={8} value={thankDraft.body} onChange={(e) => setThankDraft((t) => ({ ...t, body: e.target.value, edited: true }))} /></label>
                <div style={{ display: 'flex', gap: 'var(--s2)', justifyContent: 'flex-end' }}>
                  <button className="btn btn-secondary" disabled={sendingThank} onClick={() => setThankDraft(null)}>Cancel</button>
                  <button className="btn btn-primary" {...roWrite(readOnly, { onClick: sendThank, disabled: sendingThank || !thankDraft.to || !thankDraft.subject || !thankDraft.body })}>{sendingThank ? 'Sending…' : 'Send thank-you'}</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {urlModal && (
        <CoverageFromUrlModal clientId={id} onClose={() => setUrlModal(false)} onSaved={() => { loadData(); }} />
      )}

      <ProfileModal target={profileTarget} onClose={() => setProfileTarget(null)} onChanged={() => { loadData(); }} />

      {showPressWizard && (
        <PressCampaignWizard
          clientId={id}
          onClose={() => setShowPressWizard(false)}
          onCreated={(saved) => {
            setShowPressWizard(false);
            reloadPress();
            // Fresh campaign → land on it and auto-build the audience.
            if (saved?.campaign_id) { setTab('journalists'); setPressAutoBuild(true); setOpenPressCampaign(saved.campaign_id); }
          }}
        />
      )}
      </PageShell>
    </div>
  );
}

// The provenance sentence for a stored capture, plus the raw capture behind a
// disclosure.
//
// The capture is fetched when the entry is opened rather than carried in the
// list: the list returns up to 500 rows and a JSON blob on each of them is
// weight nobody asked for. The list says only whether a capture exists.
function CaptureProvenance({ id, at, url }) {
  const [capture, setCapture] = useState(null);
  useEffect(() => {
    let live = true;
    api.get(`/pr/editorial-log/${id}/capture`)
      .then((r) => { if (live) setCapture(r.capture || null); })
      .catch(() => {});
    return () => { live = false; };
  }, [id]);

  return (
    <>
      <ProvenanceLine capture={(capture || {}).capture} at={at} />
      <RawCaptureDisclosure capture={capture} at={at} url={url} />
    </>
  );
}

// What a re-capture would change, field by field. Only the fields that differ,
// because a list of six rows reading "no change" is a list nobody reads, and
// the decision is about what moves.
function RecaptureDiff({ current, next }) {
  const rows = [
    ['Headline', current.title, next.title],
    ['Publication', current.publication, next.publication],
    ['Standfirst', current.standfirst, next.standfirst],
    ['Access', accessWord(current.access), accessWord(next.access)],
    ['Lead image', current.heroImage, next.heroImage],
  ].filter(([, a, b]) => String(a || '') !== String(b || ''));

  if (!rows.length) {
    return <p className="body-sm text-subtle" style={{ marginTop: 'var(--s3)', marginBottom: 0 }}>Nothing has changed since the last capture.</p>;
  }

  return (
    <div style={{ marginTop: 'var(--s3)', display: 'grid', gap: 'var(--s2)' }}>
      {rows.map(([label, was, now]) => (
        <div key={label} style={{ fontSize: 'var(--fs-caption)' }}>
          <div className="caption">{label}</div>
          <div style={{ color: 'var(--text-subtle)', textDecoration: 'line-through' }}>{truncate(was) || '(empty)'}</div>
          <div>{truncate(now) || '(empty)'}</div>
        </div>
      ))}
    </div>
  );
}

function accessWord(a) {
  return { free: 'Free to read', paywalled: 'Subscribers only', unknown: 'Publisher does not say' }[a] || '';
}
function truncate(v) {
  const s = String(v || '');
  return s.length > 160 ? `${s.slice(0, 160)}…` : s;
}
