import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../utils/api';
import * as SB from '@shared/storyboard.mjs';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { useIsMobile } from '../hooks/useIsMobile';
import { roWrite, READ_ONLY_MSG } from '../utils/readOnly';
import SocialPlannerChat from '../components/SocialPlannerChat';
import PillarMeasure from '../components/PillarMeasure';
import SocialDecisions from '../components/SocialDecisions';
import Sparkline from '../components/Sparkline';
import SocialSuiteOverview from '../components/SocialSuiteOverview';
import StepRail from '../components/shells/StepRail';
import useDocumentTitle from '../hooks/useDocumentTitle';
import PageShell from '../components/shells/PageShell';
import { SocialPublishContent } from '../components/social/SocialPublishStep';
import SocialLearnStep from '../components/social/SocialLearnStep';
import RefineChat from '../components/RefineChat';
import { HookVaultList } from '../components/social/HookVaultList';
import HookVaultPanel from '../components/social/HookVaultPanel';
import SocialAuditPanel from '../components/SocialAuditPanel';
import SocialDmBotPanel from '../components/SocialDmBotPanel';
import IgOutreachPanel from '../components/IgOutreachPanel';
import SwipeFilePanel from '../components/SwipeFilePanel';
import SubredditResearchPanel from '../components/SubredditResearchPanel';
import HeygenReelsPanel from '../components/HeygenReelsPanel';
import { tickedIds, toggleTick, tickSummary } from '../utils/ticks';
import FeatureCost from '../components/FeatureCost';
import ReelCheckSummary from '../components/social/ReelCheckSummary';
import AutoEditPanel from '../components/AutoEditPanel';
import UiButton from '../components/ui/Button';
import SideDrawer from '../components/ui/SideDrawer';
import SocialFactoryMap from '../components/SocialFactoryMap';
import { useScreen } from '../hooks/useScreen';
import { palette as UiPalette } from '../styles/tokens';
import { fieldState, shouldCommit } from '../utils/fieldEdit';
const SUITE_ACCENT_SOCIAL = UiPalette.suite.social;

// Social Phase 1 — generate 9 posts at a time, grounded in the client's
// briefing + Google Trends signals. Each post has a hook, caption,
// hashtags, a visual concept, and a frame-by-frame storyboard. AM can
// generate images via Replicate (Flux) or Ideogram.
export default function ClientSocialPage() {
  useDocumentTitle('Social');
  const { id } = useParams();
  const toast = useToast();
  const { readOnly } = useAuth(); // client logins: view-only, no produce/build
  const [client, setClient] = useState(null);
  const [batches, setBatches] = useState([]);
  const [posts, setPosts] = useState([]);
  const [activeBatchId, setActiveBatchId] = useState(null);
  // Which of the batch's posts the steps after Review act on, per batch.
  // null — a batch with no entry — means all of them; see utils/ticks.js
  // for why that is not a full set.
  //
  // Persisted, because the alternative is quiet: untick three posts, hit
  // refresh, and the download hands you nine. A batch is worked over more
  // than one sitting.
  // The tick used to live here, in this browser, keyed by batch. That is why
  // it survived a reload for the AM and never reached the client: the
  // approval link is a different page, opened in a different browser, days
  // later. It is a column on the post now (`show_to_client`), and this
  // screen reads and writes that.
  const [competitors, setCompetitors] = useState([]);
  const [generating, setGenerating] = useState(false);
  const [brief, setBrief] = useState('');
  const [platforms, setPlatforms] = useState(['instagram', 'tiktok']);
  const [postCount, setPostCount] = useState(9);
  const [postLength, setPostLength] = useState('medium'); // caption length target
  const [reelDraft, setReelDraft] = useState(null);
  const [editReelId, setEditReelId] = useState(null); // reel to load into the editor from the Produce board
  const [createView, setCreateView] = useState(null); // null = factory steps | 'reels' = avatar-reel produce overlay
  function openReelEditor(id) { setReelDraft(null); setEditReelId(id); setCreateView('reels'); }
  const [winners, setWinners] = useState([]);
  const [sparkline, setSparkline] = useState([]);
  const [competitorPosts, setCompetitorPosts] = useState([]);
  const [refreshingCompetitors, setRefreshingCompetitors] = useState(false);
  const [competitorPages, setCompetitorPages] = useState([]);
  const [competitorChanges, setCompetitorChanges] = useState([]);
  const [refreshingPages, setRefreshingPages] = useState(false);
  const [engagement, setEngagement] = useState({});
  // What the seven reel checks said about each post's reel, keyed by post.
  // Recorded at render time, not recomputed here; see ReelCheckSummary.
  const [reelChecks, setReelChecks] = useState({});
  const [mediaByPost, setMediaByPost] = useState({});
  const [shareUrl, setShareUrl] = useState(null);
  const [frameworkBreakdown, setFrameworkBreakdown] = useState([]);
  const [trendingSounds, setTrendingSounds] = useState([]);
  const [refreshingSounds, setRefreshingSounds] = useState(false);
  const [plannerOpen, setPlannerOpen] = useState(null); // { planId } | null
  const [plansRefreshKey, setPlansRefreshKey] = useState(0);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [downloadingBatch, setDownloadingBatch] = useState(false);
  const [reportDays, setReportDays] = useState(30);
  const [downloadingReport, setDownloadingReport] = useState(false);

  // Download the batch and post it by hand. Fetched rather than linked: a
  // plain <a download> would authenticate fine, since the session is an
  // httpOnly cookie on the same origin, but it cannot read the response
  // headers, and those carry how many posts and files made it into the zip.
  // Same reasoning as Paid's Launch export, which this mirrors.
  async function downloadBatch() {
    if (!activeBatchId) return;
    // Only the ticked posts. The export route takes ?posts=, so a batch
    // with everything ticked asks for the whole thing and the zip is
    // byte-for-byte what it was before ticking existed.
    const only = tickedIds(ticked, posts);
    if (!only.size) { toast('Tick at least one post on Review to download.', 'error'); return; }
    const whole = only.size === posts.length;
    const qs = whole ? '' : `?posts=${[...only].map(encodeURIComponent).join(',')}`;
    setDownloadingBatch(true);
    try {
      const { blob, filename, posts: n, assets, missing } = await api.download(
        `/social/clients/${id}/batches/${activeBatchId}/export${qs}`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || 'social.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      // Said out loud rather than left in the zip. A short download is a
      // batch that will get scheduled with a gap nobody noticed.
      if (missing > 0) {
        toast(`${n} post${n === 1 ? '' : 's'} and ${assets} file${assets === 1 ? '' : 's'}, `
            + `${missing} missing — see MISSING.txt in the zip.`, 'warning');
      } else {
        toast(`Downloaded ${n} post${n === 1 ? '' : 's'} and ${assets} file${assets === 1 ? '' : 's'}.`, 'success');
      }
    } catch (e) {
      toast(e.message, 'error');
    } finally { setDownloadingBatch(false); }
  }
  // The monthly report the client gets. A POST, because it spends: one
  // Claude call for the analysis and a live read of the connected Instagram
  // account. Fetched rather than linked for the same reason the batch export
  // is: a plain link cannot read the headers that say what the report
  // covered, and "did it include the posts we did not publish" is the first
  // question worth answering about it.
  async function downloadReport() {
    setDownloadingReport(true);
    try {
      const { blob, filename, report } = await api.download(
        `/social/clients/${id}/report`, { days: reportDays });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || 'social-report.pdf';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      const elsewhere = report.posts - report.viaCorbel;
      toast(report.connected
        ? `${report.posts} post${report.posts === 1 ? '' : 's'} in the report`
          + `${elsewhere > 0 ? `, ${elsewhere} of them published outside Corbel.` : ', all published through Corbel.'}`
        : `${report.posts} post${report.posts === 1 ? '' : 's'}, from Corbel's own record only — Instagram is not connected.`,
        report.connected ? 'success' : 'warning');
    } catch (e) {
      toast(e.message, 'error');
    } finally { setDownloadingReport(false); }
  }

  // Top-level: overview / performance / pipeline / dm_bot (mirrors Organic).
  // Performance sub-tabs absorbed the old Insights group (winners +
  // competitors). Pipeline has 4 numbered steps. DM bot is its own
  // top-level tab (an always-on engagement automation, not a report).
  // 'loop' kept as alias for the renamed Performance landing so old deep
  // links resolve.
  // Overview deleted Oct 2026. Measure is the landing — the headline numbers,
  // not a description of the sections holding them. (SocialSuiteOverview is a
  // different thing entirely: the Review readout inside Measure, which stays.)
  // Swipe, the first row, not Measure. You come to Shared to make something;
  // the numbers are a row away when you want them.
  const [socialTab, setSocialTab] = useScreen('shared');
  // The Create group is now one factory spanning the whole pipeline
  // (Ideas → Brief → Workbench → Plan → Publish). Schedule is no longer a
  // separate section — Plan + Publish are the factory's last two steps — so its
  // the old 'plans' leaf tab resolves into that single experience too.
  const inCreate = ['brainstorm', 'refine', 'reels', 'video', 'produce', 'plans'].includes(socialTab);
  useEffect(() => { if (!inCreate) setCreateView(null); }, [inCreate]);

  // Redirect legacy deep links to their new homes. Client (read-only) logins
  // can't reach the Build/produce factory — bounce them to Overview.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socialTab]);
  // Lifted to page level so the SocialSuiteOverview can read it for
  // state-aware "where you are in the loop" detection. PlansList
  // receives the array as a prop instead of fetching its own.
  const [plans, setPlans] = useState([]);

  async function loadAll() {
    const [c, bs, comp, ws, eng, fb, ts, sp, cp, pl, cpages, cchanges, rc] = await Promise.all([
      api.get(`/clients/${id}`),
      api.get(`/social/clients/${id}/batches`),
      api.get(`/social/clients/${id}/competitors`),
      api.get(`/social/clients/${id}/winners?days=90&limit=5`).catch(() => []),
      api.get(`/social/clients/${id}/engagement`).catch(() => []),
      api.get(`/social/clients/${id}/framework-breakdown?days=90`).catch(() => []),
      api.get(`/social/clients/${id}/trending-sounds`).catch(() => ({ sounds: [] })),
      api.get(`/social/clients/${id}/sparkline?days=30`).catch(() => []),
      api.get(`/social/clients/${id}/competitor-posts?limit=10`).catch(() => []),
      api.get(`/social/clients/${id}/plans`).catch(() => []),
      api.get(`/social/clients/${id}/competitor-pages`).catch(() => []),
      api.get(`/social/clients/${id}/competitor-page-changes`).catch(() => []),
      api.get(`/social/clients/${id}/reel-checks`).catch(() => ({ byPost: {} })),
    ]);
    setPlans(pl || []);
    setReelChecks(rc?.byPost || {});
    setCompetitorPages(cpages || []);
    setCompetitorChanges(cchanges || []);
    setClient(c);
    setBatches(bs);
    setCompetitors(comp.competitors || []);
    setWinners(ws || []);
    setFrameworkBreakdown(fb || []);
    setTrendingSounds(ts.sounds || []);
    setSparkline(sp || []);
    setCompetitorPosts(cp || []);
    const eMap = {};
    for (const e of (eng || [])) eMap[e.post_id] = e;
    setEngagement(eMap);
    if (bs.length && !activeBatchId) {
      setActiveBatchId(bs[0].id);
      const p = await api.get(`/social/clients/${id}/posts?batch_id=${bs[0].id}`);
      setPosts(p);
    }
  }
  useEffect(() => { loadAll(); /* eslint-disable-line */ }, [id, plansRefreshKey]);

  // Derived from the posts themselves, so one tick drives both things it was
  // asked to drive: what the next step acts on, and what the client is shown.
  const ticked = useMemo(
    () => new Set((posts || []).filter(p => p.show_to_client !== false).map(p => p.id)),
    [posts],
  );

  // Written through to the server, optimistically. A failed write puts the
  // tick back rather than leaving the screen saying one thing and the
  // client's page showing another, which is the fault this replaces.
  const setTicked = useCallback(async (next) => {
    if (!activeBatchId) return;
    const want = next === null ? new Set((posts || []).map(p => p.id)) : next;
    const changed = (posts || []).filter(p => (p.show_to_client !== false) !== want.has(p.id));
    if (!changed.length) return;
    const before = posts;
    setPosts(prev => prev.map(p => (changed.some(c => c.id === p.id)
      ? { ...p, show_to_client: want.has(p.id) } : p)));
    try {
      await Promise.all(changed.map(p =>
        api.put(`/social/posts/${p.id}`, { show_to_client: want.has(p.id) })));
    } catch (err) {
      setPosts(before);
      toast('Could not save which posts the client sees. Nothing was changed.', 'error');
    }
  }, [activeBatchId, posts, toast]);

  async function selectBatch(batchId) {
    setActiveBatchId(batchId);
    const p = await api.get(`/social/clients/${id}/posts?batch_id=${batchId}`);
    setPosts(p);
    // Lazy-load media for the visible posts.
    const map = {};
    for (const post of p) {
      try {
        const mediaRows = await api.get(`/social/posts/${post.id}/media`);
        if (mediaRows.length) map[post.id] = mediaRows;
      } catch {}
    }
    setMediaByPost(map);
  }

  async function generateMedia(postId, kind) {
    try {
      const path = kind === 'video' ? 'video' : 'voiceover';
      const { media } = await api.post(`/social/posts/${postId}/${path}`, {});
      setMediaByPost(prev => ({ ...prev, [postId]: [...(prev[postId] || []), media] }));
      toast(`${kind === 'video' ? 'UGC video' : 'Voiceover'} ready.`, 'success');
    } catch (e) {
      toast(`${kind} failed: ${e.message}`, 'error');
    }
  }

  // Render every A / C / G frame in the storyboard via Remotion. Each
  // resolved frame writes a new social_post_media row of kind='motion';
  // we merge them into the per-post media map so the inline players
  // appear without a full refresh.
  async function renderTemplates(postId) {
    try {
      const { rendered } = await api.post(`/social/posts/${postId}/render-templates`, {});
      const success = rendered.filter(r => r.id);
      const errors = rendered.filter(r => r.error);
      setMediaByPost(prev => ({ ...prev, [postId]: [...(prev[postId] || []), ...success] }));
      if (success.length) toast(`Rendered ${success.length} A/C/G clip${success.length === 1 ? '' : 's'} via Remotion.`, 'success');
      if (errors.length) toast(`Some renders failed: ${errors.map(e => `${e.style}: ${e.error}`).join('; ')}`, 'error');
    } catch (e) {
      toast(`Template render failed: ${e.message}`, 'error');
    }
  }

  // Stitch the whole storyboard into ONE reel via Remotion. Returns a single
  // social_post_media row (kind='motion', stitched) — one downloadable MP4
  // instead of the separate A/C/G clips.
  async function stitchReel(postId) {
    try {
      const { media } = await api.post(`/social/posts/${postId}/stitch-reel`, {});
      setMediaByPost(prev => ({ ...prev, [postId]: [...(prev[postId] || []), media] }));
      toast(`Stitched ${media.metadata?.frames || ''} frames into one reel.`, 'success');
    } catch (e) {
      toast(`Stitch failed: ${e.message}`, 'error');
    }
  }

  async function deleteMedia(mediaId, postId) {
    try {
      await api.delete(`/social/media/${mediaId}`);
      setMediaByPost(prev => ({ ...prev, [postId]: (prev[postId] || []).filter(m => m.id !== mediaId) }));
    } catch (e) {
      toast(`Could not delete: ${e.message}`, 'error');
    }
  }

  async function refreshTrendingSounds() {
    setRefreshingSounds(true);
    try {
      const r = await api.post(`/social/clients/${id}/trending-sounds/refresh`, { region: 'GB' });
      setTrendingSounds(r.sounds || []);
      toast(`Pulled ${r.sounds?.length || 0} trending sounds.`, 'success');
    } catch (e) {
      toast(`Could not refresh sounds: ${e.message}`, 'error');
    } finally {
      setRefreshingSounds(false);
    }
  }

  async function shareBatchForApproval() {
    if (!activeBatchId) return;
    try {
      const { public_url } = await api.post(`/approvals/clients/${id}/links`, {
        scope: 'social_batch',
        scope_id: activeBatchId,
        title: `Social batch — ${client?.name || ''} ${new Date().toLocaleDateString('en-GB')}`,
        expires_days: 14,
      });
      setShareUrl(public_url);
    } catch (e) {
      toast(`Could not generate link: ${e.message}`, 'error');
    }
  }

  async function generate() {
    setGenerating(true);
    try {
      const { batch, posts: newPosts } = await api.post(`/social/clients/${id}/generate`, { brief, platforms, count: postCount, length: postLength });
      setBatches([batch, ...batches]);
      setActiveBatchId(batch.id);
      setPosts(newPosts);
      setBrief('');
      toast(`Generated ${newPosts.length} posts.`, 'success');
    } catch (e) {
      // Keep the brief so the AM can reopen Generate and retry without retyping.
      toast(`Generation failed: ${e.message}`, 'error');
    } finally {
      setGenerating(false);
    }
  }

  // Push a brainstorm post into the avatar-reel generator: use its storyboard
  // voiceover as the spoken script (falling back to hook + caption), then jump
  // to the Reels step pre-filled so the AM just picks a look + voice.
  function pushPostToReel(post) {
    const vo = (post.storyboard || []).map(f => (f.voiceover || '').trim()).filter(Boolean).join(' ');
    const script = vo || [post.hook, post.caption].filter(Boolean).join('\n\n');
    setReelDraft({ title: (post.hook || '').slice(0, 80), script, ts: Date.now() });
    setCreateView('reels');
  }

  async function updatePost(postId, patch) {
    try {
      const updated = await api.put(`/social/posts/${postId}`, patch);
      setPosts(prev => prev.map(p => p.id === postId ? updated : p));
    } catch (e) {
      toast(`Update failed: ${e.message}`, 'error');
    }
  }

  async function deletePost(postId) {
    if (!confirm('Delete this post?')) return;
    try {
      await api.delete(`/social/posts/${postId}`);
      setPosts(prev => prev.filter(p => p.id !== postId));
    } catch (e) {
      toast(`Delete failed: ${e.message}`, 'error');
    }
  }

  async function deleteBatch(batchId) {
    if (!confirm('Delete this entire batch and all its posts?')) return;
    try {
      await api.delete(`/social/batches/${batchId}`);
      const next = batches.filter(b => b.id !== batchId);
      setBatches(next);
      if (next[0]) selectBatch(next[0].id);
      else { setActiveBatchId(null); setPosts([]); }
    } catch (e) {
      toast(`Delete failed: ${e.message}`, 'error');
    }
  }

  async function saveCompetitors(next) {
    try {
      const r = await api.put(`/social/clients/${id}/competitors`, { competitors: next });
      setCompetitors(r.competitors || []);
    } catch (e) {
      toast(`Could not save: ${e.message}`, 'error');
    }
  }

  async function refreshCompetitorPosts() {
    setRefreshingCompetitors(true);
    try {
      await api.post(`/social/clients/${id}/competitor-posts/refresh`, {});
      const cp = await api.get(`/social/clients/${id}/competitor-posts?limit=10`);
      setCompetitorPosts(cp || []);
      toast('Competitor scrape refreshed.', 'success');
    } catch (e) {
      toast(`Refresh failed: ${e.message}`, 'error');
    } finally {
      setRefreshingCompetitors(false);
    }
  }

  async function refreshCompetitorPages() {
    setRefreshingPages(true);
    try {
      await api.post(`/social/clients/${id}/competitor-pages/refresh`, {});
      const cchanges = await api.get(`/social/clients/${id}/competitor-page-changes`);
      setCompetitorChanges(cchanges || []);
      toast('Landing-page diff refreshed.', 'success');
    } catch (e) {
      toast(`Refresh failed: ${e.message}`, 'error');
    } finally {
      setRefreshingPages(false);
    }
  }

  async function addCompetitorPage(url, label) {
    try {
      const page = await api.post(`/social/clients/${id}/competitor-pages`, { url, label });
      setCompetitorPages(prev => {
        if (prev.some(p => p.id === page.id)) return prev.map(p => p.id === page.id ? page : p);
        return [...prev, page];
      });
    } catch (e) {
      toast(`Could not add: ${e.message}`, 'error');
    }
  }

  async function removeCompetitorPage(pageId) {
    if (!confirm('Stop tracking this URL?')) return;
    try {
      await api.delete(`/social/competitor-pages/${pageId}`);
      setCompetitorPages(prev => prev.filter(p => p.id !== pageId));
      setCompetitorChanges(prev => prev.filter(c => c.page_id !== pageId));
    } catch (e) {
      toast(`Delete failed: ${e.message}`, 'error');
    }
  }

  async function toggleAutopilotPaused() {
    const next = !client?.social_autopilot_paused;
    try {
      const r = await api.patch(`/clients/${id}/social-autopilot-paused`, { paused: next });
      setClient(c => ({ ...c, social_autopilot_paused: r.social_autopilot_paused }));
      toast(next ? 'Autopilot paused — no plans will publish until you resume.' : 'Autopilot resumed.', 'success');
    } catch (e) {
      toast(`Could not toggle: ${e.message}`, 'error');
    }
  }

  async function publishPost(postId, url) {
    try {
      const { post } = await api.post(`/social/posts/${postId}/publish`, { published_url: url });
      setPosts(prev => prev.map(p => p.id === postId ? post : p));
      // Refetch engagement so the card shows the first snapshot
      const eng = await api.get(`/social/clients/${id}/engagement`);
      const eMap = {};
      for (const e of eng) eMap[e.post_id] = e;
      setEngagement(eMap);
      toast('Marked published — engagement will refresh daily.', 'success');
    } catch (e) {
      toast(`Could not publish: ${e.message}`, 'error');
    }
  }

  async function refreshInsights(postId) {
    try {
      await api.post(`/social/posts/${postId}/refresh-insights`);
      const eng = await api.get(`/social/clients/${id}/engagement`);
      const eMap = {};
      for (const e of eng) eMap[e.post_id] = e;
      setEngagement(eMap);
      toast('Insights refreshed.', 'success');
    } catch (e) {
      toast(`Refresh failed: ${e.message}`, 'error');
    }
  }

  // Capture / Engage / Measure are parallel tools & read-outs, not a numbered
  // sequence — so they're accordions (same primitive as Owned's Health), not a
  // ProcessRail. Section bodies are the former per-tab panels, rendered lazily.
  // Measure leads with the decisions, then the read-out underneath. The
  // read-out was the whole of it, which is why it had no daily use.
  const renderReview = () => (
    <div className="stack-lg">
      {/* The report, at the top of Measure, because it is the one thing on
          this screen a client ever sees. "I'd love to build a social media
          report I can download and send to clients" was four review items;
          this is the download, and it covers the account rather than only
          what Corbel published. */}
      <div className="card">
        <div className="caption">Monthly report</div>
        <h2 className="h2 mt-2">The report you send the client</h2>
        <p className="body-sm text-muted mt-2" style={{ maxWidth: 680, lineHeight: 1.6 }}>
          Every post on the account in the window, whoever published it, with
          what worked and what did not and three things to do next month. Where
          Instagram is connected it reads the account itself, so posts the
          client put up are counted alongside ours and named as theirs. Where it
          is not, the report says it covers Corbel&apos;s own posts only rather than
          passing off half a month as a whole one.
        </p>
        <div className="row wrap center mt-4" style={{ gap: 'var(--s3)' }}>
          <div className="field" style={{ marginBottom: 0 }}>
            <label className="field-label">Window</label>
            <select className="input" value={reportDays} onChange={e => setReportDays(Number(e.target.value))}
              disabled={downloadingReport}>
              <option value={7}>Last 7 days</option>
              <option value={30}>Last 30 days</option>
              <option value={90}>Last 90 days</option>
            </select>
          </div>
          <UiButton variant="primary"
            {...roWrite(readOnly, { onClick: downloadReport, disabled: downloadingReport })}>
            {downloadingReport ? 'Building…' : '↓ Download the report'}
          </UiButton>
          <FeatureCost feature="social_report_summary" />
        </div>
      </div>
      <SocialDecisions
        winners={winners}
        frameworks={frameworkBreakdown}
        onUseAsBrief={(text) => { setBrief(text); setSocialTab('brainstorm'); }}
      />
      {renderReviewOverview()}
    </div>
  );
  const renderReviewOverview = () => (
    <SocialSuiteOverview
      clientId={id} client={client} batches={batches} posts={posts} plans={plans}
      winners={winners} sparkline={sparkline}
      onGenerate={() => setSocialTab('brainstorm')}
      onBulkSchedule={() => setBulkOpen(true)} onOpenPlan={(pid) => setPlannerOpen({ planId: pid })}
      onOpenHookVault={() => setSocialTab('hooks')} />
  );
  const renderLearn = () => (
    <div className="stack-lg">
      <div><div className="caption">Learn</div><div className="h2 mt-2">What worked — and the hooks to reuse</div></div>
      <p className="body" style={{ maxWidth: 640 }}>Your best-performing published posts, ranked by reach and engagement, with the framework breakdown showing which hook styles land. Bank the winning hooks in the <strong>Vault</strong> below and reuse them across posts and clients.</p>
      {(winners?.length || frameworkBreakdown?.length) ? (
        <WinnersPanel winners={winners} frameworkBreakdown={frameworkBreakdown} sparkline={sparkline} />
      ) : (
        <ExampleBlock storageKey={`social_winners_example_${id}`} title="this is what a winner looks like once posts start performing"><ExampleWinners /></ExampleBlock>
      )}
      <div><div className="caption caption-muted mb-3">✦ Hook Vault — winning hooks, ready to reuse</div>
        <HookVaultList clientId={id} onUse={(hook) => setPlannerOpen({ planId: null, seedHook: hook })} /></div>

      {/* What to change next. This was its own screen called Improve, which
          made one report into two pages: Learn said what worked, Improve said
          what to do about it. Same reading, same month, same data. */}
      <div style={{ borderTop: 'var(--border-w) solid var(--card-border)', paddingTop: 'var(--s5)' }}>
        <SocialAuditPanel clientId={id} />
      </div>
    </div>
  );
  const renderCompare = () => (
    <div className="stack-lg">
      <div><div className="caption">Competitors</div><div className="h2 mt-2">Whose hooks to model against</div></div>
      <p className="body" style={{ maxWidth: 640 }}>Add 3–10 competitor handles. Each week we scrape their top-performing posts and pull regional trending sounds — both feed your next Brainstorm so Claude models against what's working in your niche.</p>
      <div id="competitor-editor-anchor"><CompetitorEditor competitors={competitors} onSave={saveCompetitors} /></div>
      {competitors.length > 0 ? (
        <CompetitorTrackerPanel posts={competitorPosts} refreshing={refreshingCompetitors} onRefresh={refreshCompetitorPosts} hasCompetitors={competitors.length > 0} />
      ) : (
        <ExampleBlock storageKey={`social_competitors_example_${id}`} title="this is what competitor tracking looks like once you add handles"><ExampleCompetitors /></ExampleBlock>
      )}
      <TrendingSoundsBar sounds={trendingSounds} onRefresh={refreshTrendingSounds} refreshing={refreshingSounds} />
    </div>
  );
  // Overlays are query params, not screens: the DM bot sits over whichever
  // Shared screen you are on, so it has no path of its own. Same shape as
  // ?analyst=1. The setup checklist links here, which is how it gets opened
  // from outside.
  const [dmBotOpen, setDmBotOpen] = useState(
    () => new URLSearchParams(window.location.search).get('drawer') === 'dm-bot');

  return (
    <div className="suite-social">
      {/* HERO — always visible across tabs. Tab-specific actions sit
          inside each tab's section head instead of a global toolbar. */}
      <PageShell
        title="Shared"
        subtitle={client?.name}
        tabActions={(
          /* The DM bot was a tab inside Engage, which made it a place you had
             to be rather than a thing you check on. Section-wide, so it is
             reachable from Capture through Measure and Discover is left with
             one job. */
          <UiButton variant="secondary" size="sm" onClick={() => setDmBotOpen(true)}>DM bot</UiButton>
        )}
      >
      {/* What this pillar actually drove, and its share of the account. The
          whole Measure panel on four pages would put refund rate on the PR
          page; this is the three headline numbers filtered to this pillar's
          own GA4 channels, which is the version that answers "is this
          working". */}
      <PillarMeasure clientId={id} pillar="shared" />

      {/* The Capture, Engage and Measure groups were a tab strip over a
          single-open accordion: two layers of container in front of six
          panels. Each is a row in the section panel now, with its own key. */}
      {socialTab === 'swipe' && <SwipeFilePanel clientId={id} onUseAsBrief={(text) => { setBrief(text); setSocialTab('brainstorm'); }} />}
      {socialTab === 'subreddit' && <SubredditResearchPanel clientId={id} onUseAsBrief={(text) => { setBrief(text); setSocialTab('brainstorm'); }} />}
      {socialTab === 'discover' && <IgOutreachPanel clientId={id} />}
      {socialTab === 'perf_insights' && renderReview()}
      {socialTab === 'performance' && renderLearn()}
      {/* The vault is a page now, not a modal on Learn. Same component, same
          "Use this" into the planner, with the explanation around it. */}
      {socialTab === 'hooks' && (
        <HookVaultPanel clientId={id} clientName={client?.name}
          onUse={(hook) => setPlannerOpen({ planId: null, seedHook: hook })} />
      )}
      {socialTab === 'competitors' && renderCompare()}
      {/* Improve is not a screen any more. "This is all the same report
          really" — it is the second half of Learn, and it renders there. */}

      {/* The DM bot, section-wide. */}
      <SideDrawer
        open={dmBotOpen}
        onClose={() => setDmBotOpen(false)}
        kicker="Shared"
        title="DM bot"
        width={860}
      >
        <SocialDmBotPanel clientId={id} />
      </SideDrawer>


      {/* PERFORMANCE → INSIGHTS — hero metrics, loop, next-up, recap. */}

      {/* CREATE — the social factory: Ideas → Brief → Workbench → Schedule.
          Reels are absorbed as a per-post "Produce" overlay (createView). */}
      {inCreate && (createView === 'reels' ? (
        <div>
          <button className="btn btn-ghost btn-sm" style={{ marginBottom: 'var(--s4)' }} onClick={() => setCreateView(null)}>Back to Make</button>
          <HeygenReelsPanel clientId={id} draft={reelDraft} editReelId={editReelId} onEditConsumed={() => setEditReelId(null)} onScheduled={() => { setCreateView(null); setSocialTab('plans'); }} />
        </div>
      ) : (
        <BrainstormTab
          clientId={id}
          batches={batches}
          posts={posts}
          activeBatchId={activeBatchId}
          onSelectBatch={selectBatch}
          onDeleteBatch={deleteBatch}
          onMakeReel={pushPostToReel}
          onOpenReels={() => { setReelDraft(null); setCreateView('reels'); }}
          onEditReel={openReelEditor}
          onReuseBrief={(b) => setBrief(b.brief || '')}
          onBulkSchedule={() => setBulkOpen(true)}
          onDownload={downloadBatch} downloading={downloadingBatch}
          ticked={ticked}
          onToggleTick={(postId) => setTicked(toggleTick(ticked, posts, postId))}
          onTickAll={(on) => setTicked(on ? null : new Set())}
          autopilotPaused={!!client?.social_autopilot_paused}
          onToggleAutopilot={toggleAutopilotPaused}
          onShareForApproval={shareBatchForApproval}
          generating={generating}
          shareUrl={shareUrl}
          onDismissShare={() => setShareUrl(null)}
          socialTab={socialTab}
          onNavTab={setSocialTab}
          briefContent={(
            <BriefForm clientId={id} brief={brief} setBrief={setBrief}
              platforms={platforms} setPlatforms={setPlatforms}
              count={postCount} setCount={setPostCount}
              length={postLength} setLength={setPostLength}
              onSubmit={generate} submitting={generating} />
          )}
          plansContent={(
            <PlansList key={plansRefreshKey} clientId={id} clientName={client?.name}
              onOpen={(planId) => setPlannerOpen({ planId })} />
          )}
          publishContent={(
            <SocialPublishContent plans={plans} client={client} onOpenPlan={(pid) => setPlannerOpen({ planId: pid })} />
          )}
          engagement={engagement}
          reelChecks={reelChecks}
          mediaByPost={mediaByPost}
          updatePost={updatePost}
          deletePost={deletePost}
          publishPost={publishPost}
          refreshInsights={refreshInsights}
          renderTemplates={renderTemplates}
          stitchReel={stitchReel}
          generateMedia={generateMedia}
          deleteMedia={deleteMedia}
        />
      ))}

      {/* PLAN + PUBLISH now render inside the Create factory as steps 4 & 5
          (see BrainstormTab) — no separate Schedule section. */}

      {/* PIPELINE → 4 LEARN — same WinnersPanel as Performance → Winners,
          framed as production feedback to close the loop. */}

      {/* LEARN — top posts, framework breakdown, and the Hook Vault inline so
          "spot a winner → reuse its hook" reads as one page. */}
      {generating && <GeneratingOverlay count={postCount} />}
      {plannerOpen && (
        <SocialPlannerChat
          clientId={id}
          clientName={client?.name}
          planId={plannerOpen.planId}
          seedHook={plannerOpen.seedHook}
          onClose={() => setPlannerOpen(null)}
          onSaved={() => setPlansRefreshKey(k => k + 1)}
        />
      )}
      {bulkOpen && (
        <BulkScheduleModal
          clientId={id}
          posts={posts.filter(p => ['instagram','facebook','linkedin'].includes(p.platform))}
          initialSelected={tickedIds(ticked, posts)}
          onClose={() => setBulkOpen(false)}
          onScheduled={() => { setBulkOpen(false); setPlansRefreshKey(k => k + 1); loadPostsAndStatus(); }}
        />
      )}
      </PageShell>
    </div>
  );

  async function loadPostsAndStatus() {
    if (!activeBatchId) return;
    try {
      const p = await api.get(`/social/clients/${id}/posts?batch_id=${activeBatchId}`);
      setPosts(p);
    } catch {}
  }
}

// Brainstorm tab — the 9-post idea generator. Past batches on the
// left, the active batch's post cards on the right, plus the
// brainstorm-only actions (Generate / Bulk schedule / Share for
// approval) in the section head.
function BrainstormTab({
  clientId, batches, posts, activeBatchId, onSelectBatch, onDeleteBatch, onReuseBrief, onMakeReel, onOpenReels, onEditReel,
  onBulkSchedule, onShareForApproval, onDownload, downloading, generating, shareUrl, onDismissShare,
  ticked, onToggleTick, onTickAll,
  autopilotPaused, onToggleAutopilot,
  socialTab, onNavTab, briefContent, plansContent, publishContent,
  engagement, reelChecks = {}, mediaByPost, updatePost, deletePost, publishPost,
  refreshInsights, renderTemplates, stitchReel, generateMedia, deleteMedia,
}) {
  const { readOnly } = useAuth();
  const isMobile = useIsMobile();
  const hasAutopilotSupported = activeBatchId && posts.some(p => ['instagram','facebook','linkedin'].includes(p.platform));
  const [refiningId, setRefiningId] = useState(null);
  const [refineErr, setRefineErr] = useState(null);
  const [producePostId, setProducePostId] = useState(null); // post being produced on the Produce step
  // The ticked posts are what Produce works on, the one you arrived from
  // first so it is not below the fold of a nine-post list.
  const producePosts = React.useMemo(() => {
    const ticks = tickedIds(ticked, posts);
    const mine = posts.filter(p => ticks.has(p.id));
    const first = mine.find(p => p.id === producePostId);
    return first ? [first, ...mine.filter(p => p !== first)] : mine;
  }, [posts, ticked, producePostId]);
  // "Produce →" on a post: jump to the Produce step with that post's
  // producer open. Producing a post you have unticked is a contradiction —
  // Produce only lists the ticked ones — so asking for it ticks it.
  function startProduce(post) {
    if (!tickedIds(ticked, posts).has(post.id)) onToggleTick?.(post.id);
    setProducePostId(post.id);
    goStep(3);
  }
  // Each pipeline stage owns its own tab so a refresh lands you back on the
  // exact step (no more Create → Review auto-jump just because a batch exists):
  //   1 Create   → 'brainstorm'    2 Refine → 'refine'
  //   3 Produce  → 'produce'       4 Schedule → 'plans'
  const STEP_TAB = { 1: 'brainstorm', 2: 'refine', 3: 'produce', 4: 'plans' };
  const stepForTab = (tab) =>
    tab === 'refine' ? 2
      : tab === 'produce' ? 3
      : tab === 'plans' ? 4
      : 1;
  const [step, setStep] = useState(() => stepForTab(socialTab));
  const refining = refiningId ? posts.find(p => p.id === refiningId) : null;
  const tickSet = tickedIds(ticked, posts);
  const ticks = tickSummary(ticked, posts);

  // Keep the stepper in sync when the tab changes from outside — deep links,
  // the Overview map, or buttons elsewhere.
  useEffect(() => {
    if (socialTab === 'refine') setStep(2);
    else if (socialTab === 'produce') setStep(3);
    else if (socialTab === 'plans') setStep(4);
    else if (socialTab === 'brainstorm') setStep(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socialTab]);

  // Advance to Review only on a FRESH generate (the generating flag going
  // true → false with a batch present), not when an existing batch loads on a
  // refresh — that's what used to yank you off Create.
  const wasGenerating = useRef(false);
  useEffect(() => {
    if (wasGenerating.current && !generating && activeBatchId) goStep(2);
    wasGenerating.current = generating;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [generating, activeBatchId]);

  const steps = [
    { title: 'Create', sub: 'Brief & generate' },
    { title: 'Refine', sub: 'Edit, tick and send for approval' },
    { title: 'Produce', sub: 'Make the assets' },
    { title: 'Schedule', sub: 'Calendar & autopilot' },
  ];
  // Review needs a batch; clamp back to Create when there isn't one. Schedule
  // is reachable anytime (it shows every scheduled plan, not just this batch).
  function goStep(n) {
    if (n === 2 && !activeBatchId) { setStep(1); if (onNavTab && socialTab !== 'brainstorm') onNavTab('brainstorm'); return; }
    setRefiningId(null); setRefineErr(null);
    setStep(n);
    if (onNavTab && STEP_TAB[n] && STEP_TAB[n] !== socialTab) onNavTab(STEP_TAB[n]);
  }

  const postGrid = refining ? (
    <div>
      <div className="row between center mb-3">
        <button onClick={() => { setRefiningId(null); setRefineErr(null); }} className="btn btn-ghost btn-sm">
          ← Back to all {posts.length} posts
        </button>
        <div className="caption">Refining: {refining.platform} · {refining.kind}{refining.framework ? ` · ${refining.framework}` : ''}</div>
      </div>
      {refineErr && <div className="callout callout-danger mb-3">{refineErr}</div>}
      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'minmax(0, 1fr) 380px', gap: 'var(--s4)' }}>
        <PostCard post={refining} clientId={clientId} engagement={engagement[refining.id]} media={mediaByPost[refining.id] || []}
          reelCheck={reelChecks[refining.id]}
          onChange={patch => updatePost(refining.id, patch)}
          onDelete={() => { setRefiningId(null); deletePost(refining.id); }}
          onPublish={(url) => publishPost(refining.id, url)}
          onRefreshInsights={() => refreshInsights(refining.id)}
          onRenderTemplates={() => renderTemplates(refining.id)}
          onStitchReel={() => stitchReel(refining.id)}
          onGenerateMedia={(kind) => generateMedia(refining.id, kind)}
          onMakeReel={() => onMakeReel && onMakeReel(refining)}
          onDeleteMedia={(mediaId) => deleteMedia(mediaId, refining.id)} />
        <RefineChat
          clientId={clientId}
          kind="social_post"
          artifact={renderPostForArtifact(refining)}
          artifactMeta={`${refining.platform} · ${refining.kind}${refining.framework ? ` · ${refining.framework}` : ''}`}
          onApplyRevision={(content) => {
            const partial = parsePostFields(content, refining);
            if (!partial) {
              setRefineErr('Could not parse revised post. Ask Claude to use the HOOK/CAPTION/HASHTAGS/STORYBOARD labels.');
              return;
            }
            const { _storyboardNotes: notes, ...fields } = partial;
            // Said rather than swallowed: a revision that numbers a frame
            // past the end of the storyboard adds one with no style, and no
            // reel will render it.
            setRefineErr(notes?.length ? notes.join('; ') : null);
            updatePost(refining.id, fields);
          }}
          onClose={() => setRefiningId(null)}
          compact
        />
      </div>
    </div>
  ) : (
    // Collapsed grid — all posts at a glance; click a tile to open the full
    // editor + Claude refine view (the `refining` branch above).
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 'var(--s3)' }}>
      {posts.map((p, i) => {
        const cap = (p.caption || '').trim();
        const media = mediaByPost[p.id] || [];
        const on = tickSet.has(p.id);
        return (
          // A div, not a button. The tile already held a nested "Produce →"
          // and now holds a checkbox too, and interactive elements inside a
          // button are invalid and unreliable to click. The batch rows above
          // use the same pattern: the card takes the click, the controls
          // inside stop it.
          <div key={p.id} onClick={() => setRefiningId(p.id)}
            className="card" style={{ textAlign: 'left', cursor: 'pointer', padding: 'var(--s4)', display: 'flex', flexDirection: 'column', gap: 'var(--s2)', minHeight: 140, opacity: on ? 1 : 0.55, borderColor: on ? 'var(--card-border)' : 'var(--border-neutral)' }}>
            <div className="row between center">
              <label className="row center" style={{ gap: 'var(--s2)', margin: 0, cursor: 'pointer' }}
                onClick={(e) => e.stopPropagation()}>
                <input type="checkbox" checked={on} onChange={() => onToggleTick?.(p.id)}
                  aria-label={`Include post ${i + 1} in the next step`} />
                <span className="caption">{p.platform} · {p.kind}</span>
              </label>
              <span className="body-xs text-subtle">#{i + 1}</span>
            </div>
            <div style={{ fontWeight: 700, fontSize: 'var(--fs-body)', lineHeight: 1.3, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
              {p.hook || cap.slice(0, 80) || '(no hook)'}
            </div>
            {cap && (
              <div className="body-xs text-subtle" style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{cap}</div>
            )}
            <div style={{ marginTop: 'auto', display: 'flex', gap: 'var(--s2)', flexWrap: 'wrap', alignItems: 'center' }}>
              {p.framework && <span className="chip chip-neutral" style={{ fontSize: 'var(--fs-caption)' }}>{p.framework}</span>}
              {media.length > 0 && <span className="chip chip-accent" style={{ fontSize: 'var(--fs-caption)' }}>{media.length} media</span>}
              {p.status === 'published' && <span className="chip chip-success" style={{ fontSize: 'var(--fs-caption)' }}>published</span>}
            </div>
            <div className="row between center" style={{ gap: 'var(--s2)' }}>
              <button type="button" className="btn-inline-link" style={{ fontSize: 'var(--fs-caption)' }}
                onClick={(e) => { e.stopPropagation(); setRefiningId(p.id); }}>Open to edit →</button>
              <button type="button" className="btn-inline-link" title="Produce this post"
                onClick={(e) => { e.stopPropagation(); startProduce(p); }}
                style={{ fontSize: 'var(--fs-caption)', fontWeight: 700 }}>✦ Produce →</button>
            </div>
          </div>
        );
      })}
    </div>
  );

  return (
    <div>
      <StepRail
        numbered
        activeKey={step}
        onStep={goStep}
        steps={steps.map((s, i) => ({
          key: i + 1,
          label: s.title,
          sub: s.sub,
          status: (i + 1) < step ? 'done' : 'todo',
        }))}
      />

      {/* STAGE 1 — CREATE (full-width brief-left / options-right; past batches
          now live on Review) */}
      {step === 1 && (
        <div className="panel-step">
          <div>
            <div className="h3">Create a batch of posts</div>
            <p className="body-sm text-muted" style={{ marginTop: 'var(--s1)', marginBottom: 'var(--s4)', maxWidth: 760 }}>
              Claude proposes a batch — hook, caption, hashtags, visual concept and a storyboard, grounded in the brand, Google Trends and what competitors shipped this week. Choose how many, then generate. Need a starting point? Grab a reel from <button className="btn-inline-link" onClick={() => onNavTab && onNavTab('swipe')}>Capture</button>.
            </p>
            {briefContent}
            {batches.length > 0 && (
              <p className="body-xs text-subtle" style={{ marginTop: 'var(--s4)' }}>
                Your {batches.length} past {batches.length === 1 ? 'batch lives' : 'batches live'} in <button className="btn-inline-link" onClick={() => goStep(2)}>Refine</button> — open one to edit or reuse its brief.
              </p>
            )}
            {batches.length === 0 && (
              <div style={{ marginTop: 'var(--s5)' }}>
                <ExampleBlock storageKey={`social_brainstorm_example_${clientId}`} title="this is what one of the 9 posts looks like — click Generate for real ones">
                  <ExamplePostCard />
                </ExampleBlock>
              </div>
            )}
          </div>
        </div>
      )}

      {/* STAGE 2 — REVIEW (batches, collapsible — the active one expands to its
          post grid; older batches sit collapsed. Open one to edit its posts). */}
      {step === 2 && (
        <div className="panel-step">
          <div className="row between center wrap" style={{ gap: 'var(--s4)', marginBottom: 'var(--s4)' }}>
            <div style={{ maxWidth: 520 }}>
              <div className="h3">Refine your batches</div>
              <p className="body-sm text-muted" style={{ marginTop: 'var(--s1)' }}>
                Open a batch to edit its posts or refine with Claude. Untick the ones you
                are not running — Schedule and the batch download only take the ticked posts.
                This step is Refine; the Review screen under Measure is the monthly read-out.
              </p>
            </div>
            <div className="row wrap center" style={{ gap: 'var(--s2)' }}>
              <UiButton variant="ghost" {...roWrite(readOnly, { onClick: onShareForApproval, disabled: !posts.length })}>{shareUrl ? 'New approval link' : 'Send for approval'}</UiButton>
              <UiButton variant="primary" onClick={() => goStep(3)} disabled={!posts.length}>Produce</UiButton>
            </div>
          </div>
          {shareUrl && <ShareLinkBanner url={shareUrl} onDismiss={onDismissShare} />}
          {!batches.length ? (
            <div className="empty" style={{ padding: 'var(--s7)' }}>
              <p className="body">No batches yet. <button className="btn-inline-link" onClick={() => goStep(1)}>Create a batch</button> to fill the workbench.</p>
            </div>
          ) : (
            <div className="stack" style={{ gap: 'var(--s3)' }}>
              {batches.map(b => {
                const open = b.id === activeBatchId;
                return (
                  <div key={b.id} className="card" style={{ padding: 0, overflow: 'hidden', borderColor: open ? 'var(--accent)' : 'var(--card-border)' }}>
                    <div onClick={() => { if (!open) onSelectBatch(b.id); }}
                      style={{ cursor: open ? 'default' : 'pointer', display: 'flex', alignItems: 'center', gap: 'var(--s3)', padding: 'var(--s3) var(--s4)' }}>
                      <span aria-hidden style={{ color: 'var(--text-subtle)', fontSize: 'var(--fs-caption)' }}>{open ? '▾' : '▸'}</span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 700, fontSize: 'var(--fs-body)', display: 'flex', alignItems: 'center', gap: 'var(--s2)' }}>
                          {/* Badged wherever it appears. An example that
                              cannot be told apart from real work is worse
                              than no example, because somebody eventually
                              schedules it. */}
                          {b.is_example && <span className="chip chip-accent">Example</span>}
                          <span>{new Date(b.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} · {b.post_count} posts</span>
                        </div>
                        {b.brief && <div className="body-xs text-subtle" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.brief}</div>}
                      </div>
                      <button className="btn-inline-link" style={{ fontSize: 'var(--fs-caption)', flex: '0 0 auto' }}
                        onClick={(e) => { e.stopPropagation(); onReuseBrief(b); goStep(1); }} title="Load this brief into a new batch">Reuse brief</button>
                      <button onClick={(e) => { e.stopPropagation(); if (window.confirm('Delete this batch and its posts?')) onDeleteBatch(b.id); }}
                        title="Delete batch" className="btn-icon btn-icon-sm danger" style={{ flex: '0 0 auto' }}>✕</button>
                    </div>
                    {open && (
                      <div style={{ padding: '0 var(--s4) var(--s4)' }}>
                        {!posts.length
                          ? <div className="body-sm text-subtle" style={{ padding: 'var(--s2) 0 var(--s3)' }}>Loading posts…</div>
                          : (
                            <>
                              <div className="row between center wrap" style={{ gap: 'var(--s2)', padding: 'var(--s2) 0 var(--s3)' }}>
                                <span className="body-sm">
                                  {ticks.none
                                    ? `Nothing ticked — Schedule and the download have no posts to take.`
                                    : `${ticks.count} of ${ticks.total} posts going forward.`}
                                </span>
                                <button type="button" className="btn-inline-link" style={{ fontSize: 'var(--fs-caption)' }}
                                  onClick={() => onTickAll?.(!ticks.all)}>
                                  {ticks.all ? 'Untick all' : 'Tick all'}
                                </button>
                              </div>
                              {postGrid}
                            </>
                          )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* STAGE 3 — PRODUCE. The posts you ticked on Review, each with its
          own production options, then the factory floor: every asset in or
          through production, newest first.

          This step used to offer an avatar reel or a schedule and no way to
          take a post idea into production: the only route in was the
          "Produce →" link on a Review tile, and arriving any other way you
          got the board and nothing to make. The ticked posts are the work,
          so the step opens with them. The one you arrived on has its
          options already open; the rest sit collapsed behind their own
          Produce button, because nine expanded cards is a page nobody
          reads. */}
      {step === 3 && (
        <div className="panel-step">
          <div style={{ marginBottom: 'var(--s6)' }}>
            <div style={{ maxWidth: 620, marginBottom: 'var(--s4)' }}>
              <div className="h3">Make the assets</div>
              <p className="body-sm text-muted" style={{ marginTop: 'var(--s1)' }}>
                {producePosts.length
                  ? <>The {producePosts.length} post{producePosts.length === 1 ? '' : 's'} you ticked on <button className="btn-inline-link" onClick={() => goStep(2)}>Refine</button>.
                      Open one and pick a format — a reel, an image, a voiceover, text cards. It starts rendering and
                      lines up in the board below, where you can leave it and come back.</>
                  : <>Nothing is ticked. <button className="btn-inline-link" onClick={() => goStep(2)}>Refine</button> is
                      where you choose which posts you are making; anything already rendering is in the board below.</>}
              </p>
            </div>
            <div className="stack" style={{ gap: 'var(--s4)' }}>
              {producePosts.map(p => (
                <div key={p.id} style={{ maxWidth: 620 }}>
                  <PostCard post={p} clientId={clientId} engagement={engagement[p.id]} media={mediaByPost[p.id] || []}
                    reelCheck={reelChecks[p.id]}
                    defaultProdOpen={p.id === producePostId}
                    onChange={patch => updatePost(p.id, patch)}
                    onDelete={() => { if (p.id === producePostId) setProducePostId(null); deletePost(p.id); }}
                    onPublish={(url) => publishPost(p.id, url)}
                    onRefreshInsights={() => refreshInsights(p.id)}
                    onRenderTemplates={() => renderTemplates(p.id)}
                    onStitchReel={() => stitchReel(p.id)}
                    onGenerateMedia={(kind) => generateMedia(p.id, kind)}
                    onMakeReel={() => onMakeReel && onMakeReel(p)}
                    onDeleteMedia={(mediaId) => deleteMedia(mediaId, p.id)} />
                </div>
              ))}
            </div>
            {producePosts.length > 0 && (
              <div style={{ borderTop: 'var(--border-w) solid var(--card-border)', margin: 'var(--s6) 0 0' }} />
            )}
          </div>
          <ProduceBoard clientId={clientId} onOpenReels={onOpenReels} onEditReel={onEditReel} onNext={() => goStep(4)} />
        </div>
      )}

      {/* STAGE 4 — SCHEDULE (Plan + Publish merged) */}
      {step === 4 && (
        <div className="panel-step">
          <div className="row between center wrap" style={{ gap: 'var(--s4)', marginBottom: 'var(--s4)' }}>
            <div style={{ maxWidth: 520 }}>
              <div className="h3">Schedule</div>
              <p className="body-sm text-muted" style={{ marginTop: 'var(--s1)' }}>
                Download the batch and post it yourself — one zip with every caption in a
                spreadsheet and every file beside it. Or lock posts onto the calendar and let
                the automatic publisher ship them; its queue is at the bottom. Both take the
                posts ticked on <button className="btn-inline-link" onClick={() => goStep(2)}>Refine</button>.
                {autopilotPaused
                  ? ' The automatic publisher is off for this client, which is the default — nothing posts until you turn it on.'
                  : ' The automatic publisher is on for this client: scheduled plans go out on their own.'}
              </p>
            </div>
            <div className="row wrap" style={{ gap: 'var(--s2)' }}>
              {/* Download the batch and post it yourself, which is the ask off
                  the 31 Oct review: "allow me to download the assets and
                  schedule? like we did for Paid?" Same shape as Paid's Launch
                  export — one zip with posts.csv and every file, named so a row
                  and a file match without opening either.

                  It is the primary, because posting by hand is the way this
                  page is actually used and the automatic publisher is the one
                  nobody has run. */}
              {/* `disabled` goes inside roWrite, not beside it: roWrite
                  returns disabled: false by default and the spread comes
                  second, so a sibling disabled prop is silently thrown
                  away. This button was never disabled at all. */}
              <UiButton variant="primary"
                {...roWrite(readOnly, { onClick: onDownload, disabled: !activeBatchId || downloading || ticks.none })}>
                {downloading ? 'Preparing…'
                  : ticks.all || !ticks.total ? '↓ Download the batch'
                  : `↓ Download ${ticks.count} of ${ticks.total} posts`}
              </UiButton>
              {/* This control lived in the page header, a group away from the
                  queue it governs. A switch that starts or stops a client's
                  posting belongs beside the posting, where you can see what
                  you are about to turn loose.

                  Off is the default for every client (migration 227). Turning
                  it on is a deliberate choice for that one client, so the
                  label says what it will do rather than "resume". */}
              <UiButton variant="secondary" {...roWrite(readOnly, { onClick: onToggleAutopilot })}>
                {autopilotPaused ? 'Let it post automatically' : '⏸ Stop it posting'}
              </UiButton>
              <UiButton variant="secondary" {...roWrite(readOnly, { onClick: onBulkSchedule, disabled: !hasAutopilotSupported })}>Bulk schedule</UiButton>
            </div>
          </div>
          {!hasAutopilotSupported && (
            <div className="callout callout-warning" style={{ marginBottom: 'var(--s4)' }}>Bulk scheduling needs Instagram, Facebook or LinkedIn posts in this batch — you can still lock individual posts onto the calendar below.</div>
          )}
          {plansContent}
          <div style={{ marginTop: 'var(--s7)', paddingTop: 'var(--s5)', borderTop: 'var(--border-w) solid var(--card-border)' }}>
            <div className="caption caption-muted mb-3">Autopilot queue — publishes to every channel on schedule</div>
            {publishContent}
          </div>
        </div>
      )}
    </div>
  );
}

// Produce — the factory floor. One live board of every asset in or through
// production for this client (avatar reels with live render status, plus
// rendered video / voiceover / images), newest first, auto-refreshing while
// anything is still rendering. Comes back to exactly where you left off.
const PROD_STATUS = {
  queued:     { label: 'Queued',     bg: 'var(--surface-sunken)', fg: 'var(--text-muted)' },
  processing: { label: 'Rendering…', bg: 'var(--accent-soft)',    fg: 'var(--accent)' },
  ready:      { label: 'Ready',      bg: 'var(--positive-soft)',  fg: 'var(--positive)' },
  failed:     { label: 'Failed',     bg: 'var(--negative-soft)',  fg: 'var(--negative)' },
};
const PROD_ICON = { reel: '🎬', video: '🎬', image: '🖼️', audio: '🎙️', motion: '✨' };

function ProdThumb({ it, onClick }) {
  const [broken, setBroken] = useState(false);
  const clickable = !!it.url && it.status === 'ready';
  return (
    <div onClick={clickable ? onClick : undefined}
      style={{ aspectRatio: '1 / 1', background: 'var(--surface-sunken)', display: 'grid', placeItems: 'center', overflow: 'hidden', cursor: clickable ? 'pointer' : 'default', position: 'relative' }}>
      {it.thumb && !broken
        ? <img src={it.thumb} alt="" onError={() => setBroken(true)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        : <span style={{ fontSize: 'var(--fs-display)' }}>{PROD_ICON[it.kind] || '📄'}</span>}
      {clickable && it.kind !== 'image' && (
        <span style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', fontSize: 'var(--fs-section)', color: 'rgba(0,0,0,0.55)' }}>▶</span>
      )}
    </div>
  );
}

function ProduceBoard({ clientId, onOpenReels, onEditReel, onNext }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [preview, setPreview] = useState(null);
  const pollRef = useRef(null);

  async function load() {
    try { const r = await api.get(`/social/clients/${clientId}/production`); setData(r); setErr(null); }
    catch (e) { setErr(e.message); }
  }
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [clientId]);
  // Keep polling only while something is still rendering.
  useEffect(() => {
    clearInterval(pollRef.current);
    if (data && data.producing > 0) pollRef.current = setInterval(load, 6000);
    return () => clearInterval(pollRef.current);
    /* eslint-disable-next-line */
  }, [data?.producing]);

  async function del(it) {
    if (!window.confirm('Delete this asset? This can’t be undone.')) return;
    try {
      if (it.kind === 'reel') await api.delete(`/heygen/clients/${clientId}/heygen/reels/${it.key.replace('reel-', '')}`);
      else if (it.kind === 'image') await api.delete(`/social/posts/${it.post_id}/image`, { url: it.url });
      else await api.delete(`/social/media/${it.key.replace('media-', '')}`);
      setData(d => d ? { ...d, items: d.items.filter(x => x.key !== it.key) } : d);
    } catch (e) { setErr(e.message); }
  }

  const items = data?.items || [];
  return (
    <div>
      <div className="row between center wrap" style={{ gap: 'var(--s4)', marginBottom: 'var(--s4)' }}>
        <div style={{ maxWidth: 560 }}>
          <div className="h3">Produce</div>
          <p className="body-sm text-muted" style={{ marginTop: 'var(--s1)' }}>
            Every asset you’ve sent to production — reels, images and voiceovers — in one line. Reels render in the background; check back any time to watch them land.
          </p>
        </div>
        <div className="row wrap center" style={{ gap: 'var(--s2)' }}>
          {onOpenReels && <UiButton variant="secondary" onClick={onOpenReels}>New avatar reel</UiButton>}
          <UiButton variant="primary" onClick={onNext}>Schedule</UiButton>
        </div>
      </div>
      {data?.producing > 0 && (
        <div className="body-xs text-subtle" style={{ marginBottom: 'var(--s3)' }}>● {data.producing} still rendering — this refreshes automatically.</div>
      )}
      {err && <div className="callout callout-warning" style={{ marginBottom: 'var(--s3)' }}>{err}</div>}
      {!data ? (
        <div className="body-sm text-subtle" style={{ padding: 'var(--s5)' }}>Loading production…</div>
      ) : !items.length ? (
        <div className="empty" style={{ padding: 'var(--s7)' }}>
          <p className="body">Nothing in production yet. Open a post in Review and produce a reel, image or voiceover — or start an avatar reel — and it’ll line up here.</p>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 'var(--s3)' }}>
          {items.map(it => {
            const st = PROD_STATUS[it.status] || PROD_STATUS.ready;
            return (
              <div key={it.key} className="card" style={{ padding: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column', position: 'relative' }}>
                <button onClick={() => del(it)} title="Delete asset"
                  className="btn-icon btn-icon-sm danger" style={{ position: 'absolute', top: 6, right: 6, zIndex: 2 }}>✕</button>
                <ProdThumb it={it} onClick={() => setPreview(it)} />
                <div style={{ padding: 'var(--s3) var(--s3)', display: 'flex', flexDirection: 'column', gap: 'var(--s2)', flex: 1 }}>
                  <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center', flexWrap: 'wrap' }}>
                    <span className="chip" style={{ fontSize: 'var(--fs-caption)', background: 'var(--surface-sunken)', color: 'var(--text-muted)' }}>{it.label}</span>
                    <span className="chip" style={{ fontSize: 'var(--fs-caption)', background: st.bg, color: st.fg }}>{st.label}</span>
                    {it.platform && <span className="body-xs text-subtle" style={{ textTransform: 'capitalize' }}>{it.platform}</span>}
                  </div>
                  <div className="body-sm" style={{ fontWeight: 600, lineHeight: 1.3, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>{it.title}</div>
                  {it.status === 'failed' && it.error && <div className="body-xs text-negative">{String(it.error).slice(0, 120)}</div>}
                  <div style={{ marginTop: 'auto', display: 'flex', gap: 'var(--s2)', flexWrap: 'wrap' }}>
                    {it.url && it.status === 'ready' && <button className="btn btn-secondary btn-sm" onClick={() => setPreview(it)}>Preview</button>}
                    {it.kind === 'reel' && onEditReel && (it.status === 'ready' || it.status === 'failed') && (
                      <button className="btn btn-ghost btn-sm" onClick={() => onEditReel(it.key.replace('reel-', ''))} title="Edit the script and regenerate">Edit script</button>
                    )}
                    {(it.status === 'processing' || it.status === 'queued') && <span className="body-xs text-subtle">In the render queue…</span>}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {preview && (
        <div className="modal-backdrop" onClick={() => setPreview(null)}>
          <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 540 }}>
            <div className="modal-head">
              <h2 className="h2" style={{ fontSize: 'var(--fs-body)' }}>{preview.title}</h2>
              <button type="button" className="modal-close" onClick={() => setPreview(null)}>×</button>
            </div>
            {preview.kind === 'image'
              ? <img src={preview.url} alt="" style={{ width: '100%', borderRadius: 'var(--r-sm)' }} />
              : preview.kind === 'audio'
                ? <audio controls src={preview.url} style={{ width: '100%' }} />
                : <video controls autoPlay src={preview.url} style={{ width: '100%', borderRadius: 'var(--r-sm)', maxHeight: '70vh', background: '#000' }} />}
            <div className="row end mt-4">
              <a href={preview.url} target="_blank" rel="noreferrer" className="btn btn-secondary btn-sm">Open in new tab ↗</a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Past-batches list — a vertical sidebar in Review, a wrapping row in Generate,
// or a compact stack (the Create step's right column: reuse a brief or ✕-delete).
function BatchRail({ batches, activeBatchId, onSelectBatch, onDeleteBatch, onReuseBrief, horizontal, compact }) {
  if (!batches.length) return <div className="body-sm text-subtle">Nothing yet — click Generate to start.</div>;
  if (compact) {
    return (
      <div className="stack" style={{ gap: 'var(--s2)' }}>
        {batches.map(b => (
          <div key={b.id} className="card" style={{ padding: 'var(--s2) var(--s3)', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 'var(--s2)', borderColor: b.id === activeBatchId ? 'var(--accent)' : 'var(--card-border)' }}
            onClick={() => onSelectBatch(b.id)} title="Open this batch in Review">
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 'var(--fs-caption)', fontWeight: 600 }}>
                {new Date(b.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} · {b.post_count} posts
              </div>
              {b.brief && <div className="body-xs text-subtle" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.brief}</div>}
            </div>
            <button onClick={(e) => { e.stopPropagation(); onReuseBrief(b); }} className="btn-inline-link" style={{ fontSize: 'var(--fs-caption)', flex: '0 0 auto' }} title="Load this brief into the form">Reuse</button>
            <button onClick={(e) => { e.stopPropagation(); if (window.confirm('Delete this batch and its posts?')) onDeleteBatch(b.id); }}
              title="Delete batch" className="btn-icon btn-icon-sm danger" style={{ flex: '0 0 auto' }}>✕</button>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div>
      {!horizontal && <div className="caption caption-muted mb-3">Past batches</div>}
      <div className={horizontal ? 'row wrap' : 'stack stack-sm'} style={horizontal ? { gap: 'var(--s3)' } : undefined}>
        {batches.map(b => (
          <div key={b.id} className="card" style={{ padding: 'var(--s3)', cursor: 'pointer', width: horizontal ? 240 : 'auto', borderColor: b.id === activeBatchId ? 'var(--accent)' : 'var(--border-neutral)' }} onClick={() => onSelectBatch(b.id)}>
            <div className="h3">{new Date(b.created_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</div>
            <div className="body-xs text-subtle mt-2">{b.post_count} posts</div>
            {b.brief && <div className="body-xs mt-2" style={{ lineHeight: 1.4 }}>{b.brief.slice(0, 64)}{b.brief.length > 64 ? '…' : ''}</div>}
            <div className="row wrap mt-3" style={{ gap: 'var(--s2)' }}>
              <button onClick={(e) => { e.stopPropagation(); onReuseBrief(b); }} className="btn btn-secondary btn-sm">Reuse brief</button>
              {b.id === activeBatchId && (
                <button onClick={(e) => { e.stopPropagation(); onDeleteBatch(b.id); }} className="btn btn-danger btn-sm">Delete batch</button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// One production action: an aligned button + a plain-English "what this does".
// Used to group the post's producers by intent so the flow reads itself.
function ProdAction({ label, hint, onClick, disabled, active, href, safe }) {
  const { readOnly } = useAuth();
  // Produce actions are blocked for a read-only client; view/download actions
  // (safe, or an href link) stay usable so they can still open/download.
  const blocked = readOnly && !safe && !href;
  const btnCls = 'btn btn-sm ' + (active ? 'btn-primary' : 'btn-secondary');
  const btnStyle = { flex: '0 0 auto', minWidth: 168, justifyContent: 'flex-start' };
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s3)' }}>
      {href
        ? <a href={href} target="_blank" rel="noreferrer" className={btnCls} style={btnStyle}>{label}</a>
        : <button type="button" {...roWrite(blocked, { onClick, disabled })} className={btnCls} style={btnStyle}>{label}</button>}
      <span className="body-xs text-subtle" style={{ lineHeight: 1.3 }}>{blocked ? READ_ONLY_MSG : hint}</span>
    </div>
  );
}

function ProdGroup({ title, children }) {
  return (
    <div style={{ marginBottom: 'var(--s3)' }}>
      <div className="caption caption-muted" style={{ marginBottom: 'var(--s2)' }}>{title}</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s2)' }}>{children}</div>
    </div>
  );
}

// Click-to-edit text — shows the value with a small "✎ edit" affordance; the
// editor saves via onSave(newValue). Used for a post's hook and caption.
// A post field you can just type in.
//
// "Edit text as well as refine with claude." The field was already editable —
// behind a 12px "edit" pill beside the label, which is an affordance nobody
// finds while a Claude panel takes the other half of the screen. So the
// capability existed and read as if it did not, which is the same thing as not
// having it. It is a real input now: no mode, no pill, no Save button. It
// saves when you leave the field, and on Cmd/Ctrl+Enter for anyone who never
// leaves it.
//
// It also fixes a quiet data loss the edit mode was hiding. The old effect was
// `if (!editing) setDraft(value)`, so a revision Claude applied while you had
// the field open was dropped the moment you pressed Save: your draft won and
// Claude's rewrite vanished without a word. Now the field says so and offers
// it rather than picking a winner quietly.
function EditableText({ label, value, multiline, placeholder, onSave }) {
  const current = value || '';
  const [draft, setDraft] = useState(current);
  const [focused, setFocused] = useState(false);
  // What the field held when you started typing. Comparing against this, not
  // against the draft, is how "somebody else changed it underneath me" is told
  // apart from "I have changed it".
  const atFocus = useRef(current);

  // Follow the record while the field is yours to follow: not focused, and
  // nothing typed that has not been saved. This is how Claude's revision
  // reaches the field in the ordinary case.
  useEffect(() => {
    if (!focused) { setDraft(current); atFocus.current = current; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);

  // The decision is in utils/fieldEdit.js, where it can be tested: arranging
  // "Claude applied a revision while the caret was in the textarea" from
  // outside the page is not something a browser drive can do.
  const { dirty, clash } = fieldState({ draft, current, atFocus: atFocus.current, focused });

  function commit() {
    setFocused(false);
    if (shouldCommit({ draft, current })) onSave(draft);
  }
  function onFocus() { setFocused(true); atFocus.current = current; }
  const take = () => { setDraft(current); atFocus.current = current; };

  return (
    <div style={{ marginTop: 'var(--s3)' }}>
      <div className="caption mb-2" style={{ display: 'flex', alignItems: 'center', gap: 'var(--s2)' }}>
        <span>{label}</span>
        {dirty && (
          <span className="body-xs text-subtle" style={{ textTransform: 'none', letterSpacing: 0 }}>unsaved</span>
        )}
      </div>
      {multiline
        ? <textarea className="input" value={draft} placeholder={placeholder}
            onChange={e => setDraft(e.target.value)} onFocus={onFocus} onBlur={commit}
            onKeyDown={e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }}
            style={{ minHeight: 90, width: '100%' }} />
        : <input className="input" value={draft} placeholder={placeholder}
            onChange={e => setDraft(e.target.value)} onFocus={onFocus} onBlur={commit}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }}
            style={{ width: '100%', fontWeight: 700 }} />}
      {clash && (
        <div className="callout callout-warning" style={{ marginTop: 'var(--s2)', fontSize: 'var(--fs-caption)' }}>
          Claude rewrote this while you were typing.{' '}
          <button type="button" className="btn-link" style={{ fontSize: 'var(--fs-caption)' }} onClick={take}>
            Take Claude&apos;s version
          </button>
          {' '}— or carry on, and yours is what saves.
        </div>
      )}
    </div>
  );
}

// Render a brainstorm post as a labelled text block so Claude sees the
// same structure the AM is editing. Storyboard frames render as a
// numbered list — the parser on the way back expects that shape.
function renderPostForArtifact(p) {
  const lines = [
    `PLATFORM: ${p.platform || ''} · ${p.kind || ''}`,
    p.framework ? `FRAMEWORK: ${p.framework}` : null,
    `HOOK: ${p.hook || ''}`,
    `CAPTION: ${p.caption || ''}`,
    `HASHTAGS: ${(p.hashtags || []).join(', ')}`,
    // The style and the on-screen text go in too. Sending the description
    // alone made the round trip lossy by design: Claude could not revise
    // what it was never shown, so the AM had no way to change the words that
    // actually appear on screen through the one chat that exists for it.
    `STORYBOARD:\n${SB.toLines(p.storyboard)}`,
  ].filter(Boolean);
  return lines.join('\n\n');
}

// Pull hook/caption/hashtags/storyboard back out of Claude's revision
// block. Tolerant of markdown bold and stray code fences. Returns only
// the fields that actually changed so the PUT is a partial update.
//
// `post` is the post being revised, and it is not optional for the
// storyboard. This used to read the revision as an array of plain STRINGS
// and PUT that into the same JSONB column, which took `style`,
// `on_screen_text`, `duration_sec` and `voiceover` off every frame. `style`
// is the field the renderer dispatches on, so "Stitch reel" then answered
// `No A/C/G frames to stitch` on a post that had been renderable five
// seconds earlier, and nothing could get those fields back. The merge lives
// in `@shared/storyboard.mjs` now, against the frames that are already
// there, and it is tested.
function parsePostFields(text, post) {
  if (!text) return null;
  const cleaned = String(text).replace(/```[a-z]*\n?/gi, '').replace(/```/g, '').replace(/\*\*/g, '').trim();
  const labels = ['hook', 'caption', 'hashtags', 'storyboard'];
  const out = {};
  for (const label of labels) {
    const re = new RegExp(`(?:^|\\n)\\s*${label}\\s*:\\s*([\\s\\S]*?)(?=\\n\\s*(?:${labels.join('|')})\\s*:|$)`, 'i');
    const m = cleaned.match(re);
    if (!m) continue;
    const raw = m[1].trim();
    if (!raw) continue;
    if (label === 'hashtags') {
      const tags = raw.split(/[,\n]/).map(t => t.trim().replace(/^#/, '')).filter(Boolean).slice(0, 30);
      if (tags.length) out.hashtags = tags;
    } else if (label === 'storyboard') {
      const merged = SB.mergeRevision(post?.storyboard, raw);
      if (merged.storyboard) {
        out.storyboard = merged.storyboard;
        out._storyboardNotes = merged.notes;
      }
    } else {
      out[label] = raw;
    }
  }
  return Object.keys(out).length ? out : null;
}

function BulkScheduleModal({ clientId, posts, initialSelected, onClose, onScheduled }) {
  const isMobile = useIsMobile();
  const twoCol = isMobile ? '1fr' : '1fr 1fr';
  // Seeded from what Review ticked, intersected with the posts the
  // autopilot can actually publish. You can still change it here.
  const [selected, setSelected] = useState(
    () => new Set(posts.filter(p => !initialSelected || initialSelected.has(p.id)).map(p => p.id)));
  const [targetPlatforms, setTargetPlatforms] = useState(['instagram']);
  const [driveFolderUrl, setDriveFolderUrl] = useState('');
  // Default cadence: Mon/Wed/Fri at 10am, starting tomorrow.
  const [daysOfWeek, setDaysOfWeek] = useState([1, 3, 5]);
  const [timeOfDay, setTimeOfDay] = useState('10:00');
  const [startAt, setStartAt] = useState(() => {
    const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(10, 0, 0, 0);
    return d.toISOString().slice(0, 10);
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  function toggle(id) {
    setSelected(s => { const next = new Set(s); next.has(id) ? next.delete(id) : next.add(id); return next; });
  }
  function togglePlatform(p) {
    setTargetPlatforms(prev => prev.includes(p) ? prev.filter(x => x !== p) : [...prev, p]);
  }
  function toggleDay(d) {
    setDaysOfWeek(prev => prev.includes(d) ? prev.filter(x => x !== d) : [...prev, d].sort());
  }

  async function submit() {
    if (!selected.size) { setError('Pick at least one post.'); return; }
    if (!targetPlatforms.length) { setError('Pick at least one platform.'); return; }
    if (!daysOfWeek.length) { setError('Pick at least one day of the week.'); return; }
    setError(null);
    setSubmitting(true);
    try {
      await api.post(`/social/clients/${clientId}/bulk-schedule`, {
        post_ids: [...selected],
        target_platforms: targetPlatforms,
        drive_folder_url: driveFolderUrl || null,
        start_at: new Date(`${startAt}T${timeOfDay}:00`).toISOString(),
        days_of_week: daysOfWeek,
        time_of_day: timeOfDay,
      });
      onScheduled();
    } catch (e) {
      setError(e.message);
    } finally {
      setSubmitting(false);
    }
  }

  const dayLabels = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
      <div style={{ background: 'white', borderRadius: 'var(--r-sm)', width: 720, maxWidth: '90vw', maxHeight: '90vh', overflow: 'auto', padding: 'var(--s5)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 'var(--s4)' }}>
          <h2 style={{ margin: 0, fontSize: 'var(--fs-title)' }}>Bulk schedule {selected.size} of {posts.length} posts</h2>
          <button type="button" onClick={onClose} className="btn-icon" aria-label="Close">×</button>
        </div>
        <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-muted)', marginBottom: 'var(--s4)' }}>
          Each ticked post becomes its own plan. The autopilot picks them up one per scheduled slot — fetches captions, reads the Drive folder, posts to the platforms below.
        </div>

        <div style={{ marginBottom: 'var(--s4)' }}>
          <div style={{ fontSize: 'var(--fs-caption)', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: 'var(--s2)' }}>Posts</div>
          <div style={{ maxHeight: 200, overflow: 'auto', border: 'var(--border-w) solid var(--card-border)', borderRadius: 'var(--r-sm)' }}>
            {posts.map(p => (
              <label key={p.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 'var(--s2)', padding: 'var(--s2) var(--s3)', borderBottom: '1px solid #f5f5f5', cursor: 'pointer', fontSize: 'var(--fs-caption)' }}>
                <input type="checkbox" checked={selected.has(p.id)} onChange={() => toggle(p.id)} style={{ marginTop: 'var(--s1)' }} />
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 600 }}>{p.hook || p.caption?.slice(0, 60) || '(no hook)'}</div>
                  <div style={{ color: 'var(--text-subtle)', fontSize: 'var(--fs-caption)' }}>{p.platform} · {p.kind}{p.framework ? ` · ${p.framework}` : ''}</div>
                </div>
              </label>
            ))}
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: twoCol, gap: 'var(--s4)', marginBottom: 'var(--s4)' }}>
          <div>
            <div style={{ fontSize: 'var(--fs-caption)', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: 'var(--s2)' }}>Target platforms</div>
            <div style={{ display: 'flex', gap: 'var(--s3)' }}>
              {['instagram','facebook','linkedin'].map(p => (
                <label key={p} style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--s1)', fontSize: 'var(--fs-caption)', cursor: 'pointer', textTransform: 'capitalize' }}>
                  <input type="checkbox" checked={targetPlatforms.includes(p)} onChange={() => togglePlatform(p)} /> {p}
                </label>
              ))}
            </div>
          </div>
          <div>
            <div style={{ fontSize: 'var(--fs-caption)', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: 'var(--s2)' }}>Drive folder URL (shared)</div>
            <input type="text" value={driveFolderUrl} onChange={e => setDriveFolderUrl(e.target.value)}
              placeholder="https://drive.google.com/drive/folders/…"
              className="input" style={{ width: '100%' }} />
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: twoCol, gap: 'var(--s4)', marginBottom: 'var(--s4)' }}>
          <div>
            <div style={{ fontSize: 'var(--fs-caption)', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: 'var(--s2)' }}>Days of week</div>
            <div style={{ display: 'flex', gap: 'var(--s1)' }}>
              {dayLabels.map((label, i) => (
                <button key={i} type="button" onClick={() => toggleDay(i)}
                  className={`tab ${daysOfWeek.includes(i) ? 'active' : ''}`} style={{ flex: 1 }}>{label}</button>
              ))}
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--s2)' }}>
            <div>
              <div style={{ fontSize: 'var(--fs-caption)', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: 'var(--s2)' }}>Start date</div>
              <input type="date" value={startAt} onChange={e => setStartAt(e.target.value)}
                className="input" style={{ width: '100%' }} />
            </div>
            <div>
              <div style={{ fontSize: 'var(--fs-caption)', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: 'var(--s2)' }}>Time</div>
              <input type="time" value={timeOfDay} onChange={e => setTimeOfDay(e.target.value)}
                className="input" style={{ width: '100%' }} />
            </div>
          </div>
        </div>

        {error && <div style={{ padding: 'var(--s2) var(--s3)', background: 'var(--negative-soft)', color: 'var(--negative)', fontSize: 'var(--fs-caption)', borderRadius: 'var(--r-sm)', marginBottom: 'var(--s3)' }}>{error}</div>}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--s2)' }}>
          <button type="button" onClick={onClose} className="btn btn-secondary">Cancel</button>
          <button type="button" onClick={submit} disabled={submitting} className="btn btn-primary">
            {submitting ? 'Scheduling…' : `Schedule ${selected.size} post${selected.size !== 1 ? 's' : ''}`}
          </button>
        </div>
      </div>
    </div>
  );
}

function formatNum(n) {
  const v = Number(n || 0);
  if (v >= 1_000_000) return (v / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'm';
  if (v >= 1_000) return (v / 1_000).toFixed(1).replace(/\.0$/, '') + 'k';
  return String(Math.round(v));
}

function PlansList({ clientId, clientName, onOpen, onNewPlan }) {
  const toast = useToast();
  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editingPlanId, setEditingPlanId] = useState(null);
  const [editDraft, setEditDraft] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [view, setView] = useState('list');   // 'list' | 'calendar'

  useEffect(() => {
    let cancelled = false;
    api.get(`/social/clients/${clientId}/plans`)
      .then(r => { if (!cancelled) { setPlans(r); setLoading(false); } })
      .catch(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [clientId]);

  function beginEdit(plan) {
    const iso = plan.scheduled_at ? new Date(plan.scheduled_at).toISOString().slice(0, 16) : '';
    setEditDraft(iso);
    setEditingPlanId(plan.id);
  }

  async function saveEdit(planId) {
    setSavingEdit(true);
    try {
      await api.patch(`/social/clients/${clientId}/plans/${planId}/schedule`, {
        scheduled_at: editDraft ? new Date(editDraft).toISOString() : null,
      });
      // Refetch so the list reflects the new time + any status changes
      // (e.g. failed publications dropping off if scheduled_at moved
      // forward).
      const r = await api.get(`/social/clients/${clientId}/plans`);
      setPlans(r);
      setEditingPlanId(null);
    } catch (e) {
      toast(`Reschedule failed: ${e.message}`, 'error');
    } finally {
      setSavingEdit(false);
    }
  }

  async function downloadPlan(planId, format) {
    try {
      const res = await api.raw(`/social/clients/${clientId}/plans/${planId}/export.${format}`);
      if (!res.ok) throw new Error('download failed');
      const blob = await res.blob();
      const cd = res.headers.get('content-disposition') || '';
      const m = cd.match(/filename="([^"]+)"/);
      const filename = m ? m[1] : `social-plan.${format}`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = filename;
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
    } catch {}
  }

  async function deletePlan(planId) {
    if (!window.confirm('Delete this plan? It will be removed from the schedule and the autopilot queue.')) return;
    try {
      await api.delete(`/social/clients/${clientId}/plans/${planId}`);
      setPlans(prev => prev.filter(p => p.id !== planId));
    } catch (e) {
      toast(`Delete failed: ${e.message}`, 'error');
    }
  }

  if (loading) return null;

  if (!plans.length) {
    return (
      <div>
        <div className="row between center wrap mb-4">
          <div>
            <div className="caption">Plans</div>
            <div className="h2 mt-2">Scheduled &amp; locked posts</div>
          </div>
          {onNewPlan && <UiButton variant="primary" onClick={onNewPlan}>+ Plan a post</UiButton>}
        </div>
        <p className="body mt-2 mb-5" style={{ maxWidth: 640 }}>
          A <strong>plan</strong> is a post you've approved and scheduled. Lock posts from a Brainstorm batch
          (or add one here), set a date, and autopilot publishes them to IG / Facebook / LinkedIn on cadence.
        </p>
        <ExampleBlock storageKey={`social_plans_example_${clientId}`} title="this is what a scheduled plan looks like">
          <div className="stack stack-sm">
            {[
              { when: 'Mon 10:00', ch: 'Instagram', hook: '3 ways to style a linen sofa for summer', status: 'Scheduled' },
              { when: 'Wed 10:00', ch: 'LinkedIn', hook: 'Why we switched to FSC-certified timber', status: 'Scheduled' },
              { when: 'Fri 10:00', ch: 'Facebook', hook: 'Behind the scenes: the new Quiet Luxury range', status: 'Draft' },
            ].map((r, i) => (
              <div key={i} className="card row between center" style={{ padding: 'var(--s3) var(--s4)' }}>
                <div className="row center" style={{ gap: 'var(--s4)' }}>
                  <span className="body-sm" style={{ fontWeight: 700, minWidth: 84 }}>{r.when}</span>
                  <span className="chip chip-outline">{r.ch}</span>
                  <span className="body-sm">{r.hook}</span>
                </div>
                <span className={`chip ${r.status === 'Scheduled' ? 'chip-success' : ''}`}>{r.status}</span>
              </div>
            ))}
          </div>
        </ExampleBlock>
      </div>
    );
  }

  return (
    <div>
      <div className="row between center wrap mb-4">
        <div>
          <div className="caption">Plans</div>
          <div className="h2 mt-2">Scheduled &amp; locked posts</div>
        </div>
        {onNewPlan && <UiButton variant="primary" onClick={onNewPlan}>+ Plan a post</UiButton>}
      </div>
    <div style={{ marginBottom: 'var(--s6)', padding: 'var(--s4)', background: 'var(--surface-raised)', border: 'var(--border-w) solid var(--card-border)', borderRadius: 'var(--r-sm)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 'var(--s2)' }}>
        <div style={{ fontSize: 'var(--fs-caption)', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.5 }}>
          Locked plans
        </div>
        <div style={{ display: 'flex', gap: 0, border: 'var(--border-w) solid var(--card-border)', borderRadius: 'var(--r-sm)', overflow: 'hidden' }}>
          {['list', 'calendar'].map(v => (
            <button key={v} type="button" onClick={() => setView(v)}
              className={`tab ${view === v ? 'active' : ''}`} style={{ textTransform: 'capitalize' }}>{v}</button>
          ))}
        </div>
      </div>
      {view === 'calendar' ? (
        <PlansCalendar plans={plans} onOpen={onOpen} />
      ) : (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s2)' }}>
        {plans.map(p => {
          // Compact per-platform status chips. posted is green, failed
          // red, in_flight amber, pending grey. Click into the plan to
          // see the full error / posted URL.
          const pubs = Array.isArray(p.publications) ? p.publications : [];
          const eng = p.engagement || {};
          const hasEng = Number(eng.likes || 0) + Number(eng.comments || 0) + Number(eng.shares || 0) > 0;
          return (
            <div key={p.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: 'var(--s2) var(--s3)', background: 'white', border: 'var(--border-w) solid var(--card-border)', borderRadius: 'var(--r-sm)' }}>
              <button type="button" onClick={() => onOpen(p.id)} className="row-trigger" style={{ fontSize: 'var(--fs-body)', fontWeight: 600 }}>
                {p.title || '(untitled)'}
              </button>
              <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                {pubs.map(pub => {
                  const colour = pub.status === 'posted' ? 'var(--positive)' : pub.status === 'failed' ? 'var(--negative)' : pub.status === 'in_flight' ? 'var(--warning)' : 'var(--text-subtle)';
                  const bg = pub.status === 'posted' ? 'var(--positive-soft)' : pub.status === 'failed' ? 'var(--negative-soft)' : pub.status === 'in_flight' ? 'var(--warning-soft)' : 'var(--surface-sunken)';
                  const icon = pub.status === 'posted' ? '✓' : pub.status === 'failed' ? '✗' : '·';
                  return (
                    <span key={pub.platform} title={pub.error_message || pub.posted_url || pub.status}
                          style={{ fontSize: 'var(--fs-caption)', color: colour, background: bg, padding: 'var(--s1) var(--s2)', borderRadius: 'var(--r-sm)', textTransform: 'capitalize' }}>
                      {icon} {pub.platform}
                    </span>
                  );
                })}
                {hasEng && (
                  <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--text)', background: 'var(--accent-soft)', padding: 'var(--s1) var(--s2)', borderRadius: 'var(--r-sm)' }}>
                    {eng.reach ? `${formatNum(eng.reach)} reach · ` : ''}{formatNum(eng.likes)} ♡ · {formatNum(eng.comments)} 💬{eng.shares ? ` · ${formatNum(eng.shares)} ↗` : ''}
                  </span>
                )}
                {p.scheduled_at && !pubs.some(x => x.status === 'posted') && editingPlanId !== p.id && (
                  <button type="button" onClick={() => beginEdit(p)}
                    className="btn btn-secondary btn-sm"
                    title="Click to reschedule">
                    ⏰ {new Date(p.scheduled_at).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' })}
                    {p.target_platforms?.length ? ` · ${p.target_platforms.join(', ')}` : ''}
                  </button>
                )}
                {editingPlanId === p.id && (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--s1)' }}>
                    <input type="datetime-local" value={editDraft} onChange={e => setEditDraft(e.target.value)}
                      className="input" />
                    <button type="button" onClick={() => saveEdit(p.id)} disabled={savingEdit}
                      className="btn btn-primary btn-sm">
                      {savingEdit ? '…' : 'Save'}
                    </button>
                    <button type="button" onClick={() => setEditingPlanId(null)}
                      className="btn btn-secondary btn-sm">
                      Cancel
                    </button>
                  </span>
                )}
                <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>{new Date(p.updated_at).toLocaleDateString('en-GB')}</span>
                <button type="button" onClick={() => downloadPlan(p.id, 'pdf')} className="btn btn-secondary btn-sm">PDF</button>
                <button type="button" onClick={() => downloadPlan(p.id, 'docx')} className="btn btn-secondary btn-sm">Word</button>
                <button type="button" onClick={() => deletePlan(p.id)} title="Delete plan" className="btn-icon btn-icon-sm danger">✕</button>
              </div>
            </div>
          );
        })}
      </div>
      )}
    </div>
    </div>
  );
}

// Monthly grid view of scheduled plans. Click a chip to open the plan
// in the planner chat. Renders only plans with a scheduled_at; bulk-
// scheduled brainstorm posts therefore appear; draft plans without a
// schedule don't (they have no slot to render in).
function PlansCalendar({ plans, onOpen }) {
  const [cursor, setCursor] = useState(() => {
    const d = new Date(); d.setDate(1); return d;
  });
  const scheduled = plans.filter(p => p.scheduled_at);
  const month = cursor.getMonth();
  const year = cursor.getFullYear();
  const monthLabel = cursor.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  const firstDow = new Date(year, month, 1).getDay();   // 0=Sun
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  // Compose 6 rows × 7 cols, padding leading + trailing.
  const cells = [];
  for (let i = 0; i < firstDow; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(new Date(year, month, d));
  while (cells.length % 7 !== 0) cells.push(null);
  // Bucket plans by yyyy-mm-dd of scheduled_at.
  const byDay = new Map();
  for (const p of scheduled) {
    const dt = new Date(p.scheduled_at);
    if (dt.getMonth() !== month || dt.getFullYear() !== year) continue;
    const k = dt.getDate();
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k).push(p);
  }
  function shift(n) {
    const next = new Date(cursor); next.setMonth(next.getMonth() + n); setCursor(next);
  }
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 'var(--s2)' }}>
        <button type="button" onClick={() => shift(-1)} className="btn btn-secondary btn-sm">Prev</button>
        <div style={{ fontWeight: 700, fontSize: 'var(--fs-body)' }}>{monthLabel}</div>
        <button type="button" onClick={() => shift(1)} className="btn btn-secondary btn-sm">Next</button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 'var(--s1)' }}>
        {['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(d => (
          <div key={d} style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', textTransform: 'uppercase', textAlign: 'center', padding: 'var(--s1) 0' }}>{d}</div>
        ))}
        {cells.map((cell, i) => (
          <div key={i} style={{ minHeight: 70, background: cell ? 'white' : 'transparent', border: cell ? '1px solid #eee' : 'none', borderRadius: 'var(--r-sm)', padding: 'var(--s1)', display: 'flex', flexDirection: 'column', gap: 'var(--s1)' }}>
            {cell && (
              <>
                <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', textAlign: 'right' }}>{cell.getDate()}</div>
                {(byDay.get(cell.getDate()) || []).map(p => {
                  const pubs = Array.isArray(p.publications) ? p.publications : [];
                  const allPosted = pubs.length > 0 && pubs.every(x => x.status === 'posted');
                  const anyFailed = pubs.some(x => x.status === 'failed');
                  const bg = allPosted ? 'var(--positive-soft)' : anyFailed ? 'var(--negative-soft)' : 'var(--accent-soft)';
                  const fg = allPosted ? 'var(--positive)' : anyFailed ? 'var(--negative)' : 'var(--accent)';
                  const t = new Date(p.scheduled_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
                  return (
                    <button key={p.id} type="button" onClick={() => onOpen(p.id)}
                      title={p.title || '(untitled)'}
                      style={{ background: bg, color: fg, border: 'none', borderRadius: 'var(--r-sm)', padding: 'var(--s1) var(--s1)', fontSize: 'var(--fs-caption)', fontWeight: 600, textAlign: 'left', cursor: 'pointer', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {t} · {(p.title || '').slice(0, 22)}
                    </button>
                  );
                })}
              </>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function CompetitorEditor({ competitors, onSave }) {
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState(false);
  function add() {
    if (!draft.trim()) return;
    const next = Array.from(new Set([...competitors, draft.trim()])).slice(0, 10);
    onSave(next);
    setDraft('');
  }
  function remove(handle) {
    onSave(competitors.filter(c => c !== handle));
  }
  return (
    <div className="card">
      <div className="row between center wrap mb-3">
        <div className="caption">Competitor handles</div>
        {!editing && (
          <button onClick={() => setEditing(true)} className="btn btn-secondary btn-sm">
            {competitors.length ? 'Edit' : '+ Add competitors'}
          </button>
        )}
      </div>
      {!competitors.length && !editing && (
        <p className="body-sm text-subtle">No competitors yet — add 3–10 handles to start tracking.</p>
      )}
      <div className="row wrap" style={{ gap: 'var(--s2)', alignItems: 'center' }}>
        {competitors.map(c => (
          <span key={c} className="chip chip-outline" style={{ fontFamily: 'monospace' }}>
            {c}
            {editing && <button onClick={() => remove(c)} className="btn-ghost" style={{ fontSize: 'var(--fs-body)', padding: '0 var(--s1)' }}>×</button>}
          </span>
        ))}
        {editing && (
          <>
            <input
              value={draft}
              onChange={e => setDraft(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && add()}
              placeholder="instagram:handle"
              className="input"
            />
            <button onClick={add} className="btn btn-secondary btn-sm">Add</button>
            <button onClick={() => setEditing(false)} className="btn btn-primary btn-sm">Done</button>
          </>
        )}
      </div>
    </div>
  );
}

// Full-screen "Generating…" overlay shown while a batch is being produced, so
// the brief modal can close immediately rather than freezing on its button.
function GeneratingOverlay({ count = 9 }) {
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(20,20,20,0.55)', backdropFilter: 'blur(2px)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div className="card" style={{ textAlign: 'center', padding: 'var(--s8) var(--s9)', maxWidth: 360 }}>
        <div className="spinner" style={{ margin: '0 auto var(--s4)' }} />
        <div className="h3">Generating {count} post{count === 1 ? '' : 's'}…</div>
        <p className="body-sm text-muted" style={{ marginTop: 'var(--s2)' }}>Claude is writing hooks, captions and storyboards — this usually takes 20–40 seconds.</p>
      </div>
    </div>
  );
}

// The generate form, rendered inline as the Brief step of the Build factory
// (no longer a modal). Writes the brief, picks count + platforms + optional
// reference uploads, and kicks off generation.
function BriefForm({ clientId, brief, setBrief, platforms, setPlatforms, count = 9, setCount, length = 'medium', setLength, onSubmit, submitting }) {
  const toast = useToast();
  const { readOnly } = useAuth();
  const isMobile = useIsMobile();
  const [uploads, setUploads] = useState([]);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef(null);
  function togglePlatform(p) {
    setPlatforms(platforms.includes(p) ? platforms.filter(x => x !== p) : [...platforms, p]);
  }
  // Reference uploads land in the brand asset banks (prop_image / b_roll_clip),
  // which the generator already feeds into the prompt — so they ground the batch.
  async function uploadRef(file) {
    if (!file || !clientId) return;
    const kind = file.type.startsWith('video/') ? 'b_roll_clip' : 'prop_image';
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file); fd.append('kind', kind); fd.append('name', file.name);
      const res = await fetch(`/api/brand/clients/${clientId}/assets`, { method: 'POST', credentials: 'include', body: fd });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
      const asset = await res.json();
      setUploads(u => [...u, { id: asset.id, name: asset.name, kind }]);
    } catch (e) {
      toast(`Upload failed: ${e.message}`, 'error');
    } finally {
      setUploading(false);
    }
  }
  return (
    <div className="card" style={{ width: '100%' }}>
      {/* The brief takes the full width and the options go under it, which is
          the 31 Oct review's ask and the better shape for what is here. The
          brief is prose, so it wants a comfortable measure; the options are
          rows of pills, which lay out across a width rather than down a
          column. Side by side, the textarea was squeezed to 1.4 of 2.4 while
          the pills wrapped two and three to a line in the narrow column
          beside it. */}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 'var(--s6)', alignItems: 'start' }}>
        {/* The brief, with the room to write in */}
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <label style={modalStyles.label}>Brief</label>
          <p style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-muted)', margin: '0 0 var(--s3)', lineHeight: 1.5 }}>
            Optional — the more specific you are, the more useful the output. Examples: "We're launching a new mug colour next week", "Focus on UK studio kitchens", "Lean educational, not salesy." Leave empty for a balanced batch.
          </p>
          {/* Shorter than it was, because it is no longer the tall half of a
              two-column row that had to reach the bottom of the options
              beside it. 180px is about six lines, which is more than the
              examples above it ask for, and it drags taller. */}
          <textarea value={brief} onChange={e => setBrief(e.target.value)}
            className="textarea" style={{ minHeight: isMobile ? 140 : 180, resize: 'vertical' }}
            placeholder="What's the angle? Any constraints?" />
        </div>

        {/* The options, under the brief, each row filling the width.
            They were content-width pills, so "Short / Medium / Long" sat in
            the left third of a full-width card and the four platforms wrapped
            unevenly under them. And an option you had not picked looked like
            no option at all: .tab's resting state is transparent with no
            border, so the unpicked ones read as labels. .opt-row gives each
            row equal columns and the unpicked ones a grey surface. */}
        <div>
          <label style={{ ...modalStyles.label, marginTop: 0 }}>How many posts</label>
          <div className="opt-row">
            {[1, 2, 3, 4, 5, 6, 9].map(nn => (
              <button key={nn} type="button" onClick={() => setCount && setCount(nn)}
                className={`tab ${count === nn ? 'active' : ''}`}>
                {nn}
              </button>
            ))}
          </div>
          <label style={modalStyles.label}>Post length</label>
          <div className="opt-row">
            {[
              { id: 'short', label: 'Short', hint: 'punchy — 1–2 lines' },
              { id: 'medium', label: 'Medium', hint: 'a short paragraph' },
              { id: 'long', label: 'Long', hint: 'detailed / storytelling' },
            ].map(o => (
              <button key={o.id} type="button" onClick={() => setLength && setLength(o.id)} title={o.hint}
                className={`tab ${length === o.id ? 'active' : ''}`}>
                {o.label}
              </button>
            ))}
          </div>
          <p style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', margin: 'var(--s2) 0 0' }}>
            {length === 'short' ? 'Punchy captions, 1–2 lines.' : length === 'long' ? 'Detailed, storytelling captions.' : 'A short paragraph per post.'}
          </p>
          <label style={modalStyles.label}>Platforms</label>
          <div className="opt-row">
            {['instagram', 'tiktok', 'linkedin', 'facebook'].map(p => (
              <button key={p} onClick={() => togglePlatform(p)} type="button" className={`tab ${platforms.includes(p) ? 'active' : ''}`} style={{ textTransform: 'capitalize' }}>
                {p}
              </button>
            ))}
          </div>
          {clientId && (<>
            <label style={modalStyles.label}>Your content (optional)</label>
            <input ref={fileRef} type="file" accept="image/*,video/*" style={{ display: 'none' }}
              onChange={e => { const f = e.target.files?.[0]; if (f) uploadRef(f); e.target.value = ''; }} />
            <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center', flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => fileRef.current?.click()} disabled={uploading}>
                {uploading ? 'Uploading…' : '⬆ Attach image / clip'}
              </button>
              {uploads.map(u => <span key={u.id} style={modalStyles.pill}>{u.kind === 'b_roll_clip' ? '🎬' : '🖼'} {u.name.slice(0, 22)}</span>)}
            </div>
            <p style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', margin: 'var(--s2) 0 0', lineHeight: 1.5 }}>
              Reference images/clips are saved to this client's brand assets and used to ground the generated posts.
            </p>
          </>)}
        </div>
      </div>

      {/* Generate — bottom right */}
      <div style={{ display: 'flex', justifyContent: isMobile ? 'stretch' : 'flex-end', alignItems: 'center', gap: 'var(--s3)', marginTop: 'var(--s5)', paddingTop: 'var(--s4)', borderTop: 'var(--border-w) solid var(--card-border)', flexWrap: 'wrap' }}>
        {readOnly && <span className="body-xs text-subtle">{READ_ONLY_MSG}</span>}
        <button type="button" className="btn btn-primary" style={isMobile ? { width: '100%' } : undefined}
          {...roWrite(readOnly, { onClick: onSubmit, disabled: submitting || !platforms.length })}>
          {submitting ? 'Generating…' : `✦ Generate ${count} post${count === 1 ? '' : 's'}`}
        </button>
      </div>
    </div>
  );
}

// One labelled line of a sound card. The label is what makes it readable:
// a bare string of three values gives no way to tell an artist from a title
// when either is long enough to wrap.
function SoundLine({ label, value, strong }) {
  if (!value) return null;
  return (
    <div style={{ display: 'flex', gap: 'var(--s2)', fontSize: 'var(--fs-caption)', lineHeight: 1.45, minWidth: 0 }}>
      <span style={{ color: 'var(--text-subtle)', flexShrink: 0, width: 44 }}>{label}</span>
      <span style={{ fontWeight: strong ? 700 : 400, overflowWrap: 'anywhere', minWidth: 0 }}>{value}</span>
    </div>
  );
}

function TrendingSoundsBar({ sounds, onRefresh, refreshing }) {
  const { readOnly } = useAuth();
  const [open, setOpen] = React.useState(false);
  const visible = open ? sounds : sounds.slice(0, 5);
  return (
    <div style={{ background: 'var(--surface)', border: 'var(--border-w) solid var(--card-border)', borderRadius: 'var(--r-sm)', padding: 'var(--s3) var(--s4)', marginTop: 'var(--s3)', marginBottom: 'var(--s2)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s3)', marginBottom: sounds.length ? 8 : 0 }}>
        <span style={{ fontSize: 'var(--fs-caption)', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.5 }}>
          Trending TikTok sounds
        </span>
        <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
          {sounds.length ? `${sounds.length} cached · refreshed weekly` : '(none pulled yet — click Refresh)'}
        </span>
        <button {...roWrite(readOnly, { onClick: onRefresh, disabled: refreshing })} className="btn btn-secondary btn-sm" style={{ marginLeft: 'auto' }}>
          {refreshing ? 'Pulling…' : 'Refresh'}
        </button>
        {sounds.length > 5 && (
          <button onClick={() => setOpen(o => !o)} className="btn-link" style={{ fontSize: 'var(--fs-caption)' }}>
            {open ? 'collapse' : `show all ${sounds.length}`}
          </button>
        )}
      </div>
      {!!visible.length && (
        // A row of pills put the title, the artist and the use count on one
        // line and ellipsised all three, so the one thing you need — what to
        // type into search — was the part that got cut. Labelled lines in a
        // grid instead: "its truncated, so i dont know."
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 'var(--s2)' }}>
          {visible.map((s, i) => (
            <a key={s.id || i} href={s.tiktok_url || '#'} target="_blank" rel="noreferrer"
              style={{ padding: 'var(--s2) var(--s3)', background: 'var(--surface-raised)', border: 'var(--border-w) solid var(--card-border)', borderRadius: 'var(--r-sm)', color: 'var(--text)', textDecoration: 'none', display: 'block', minWidth: 0 }}>
              <SoundLine label="Title" value={s.title} strong />
              <SoundLine label="Artist" value={s.author} />
              <SoundLine label="Used" value={s.use_count ? `${s.use_count.toLocaleString()} posts` : null} />
            </a>
          ))}
        </div>
      )}
      {!!visible.length && (
        // The name and the artist together are what you type into TikTok or
        // Instagram search to find the sound and attach it to a post, which is
        // the step the chips alone left you to work out.
        <p className="body-xs text-subtle" style={{ marginTop: 'var(--s2)', marginBottom: 0 }}>
          A sound opens its TikTok page. To use one, search its name and artist in TikTok or Instagram.
        </p>
      )}
    </div>
  );
}

function WinnersPanel({ winners, frameworkBreakdown, sparkline }) {
  if (!winners?.length && !frameworkBreakdown?.length) return null;
  const reachSeries = (sparkline || []).map(p => p.reach);
  const interactionSeries = (sparkline || []).map(p => p.interactions);
  return (
    <div style={{ background: 'var(--warning-soft)', border: '1px solid #f0d260', padding: 'var(--s3) var(--s4)', borderRadius: 'var(--r-sm)', marginTop: 'var(--s3)', marginBottom: 'var(--s2)' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 'var(--s2)' }}>
        <div style={{ fontSize: 'var(--fs-caption)', fontWeight: 700, color: 'var(--warning)', textTransform: 'uppercase', letterSpacing: 0.5 }}>
          Top performers — last 90 days
        </div>
        {reachSeries.length > 1 && (
          <div style={{ display: 'flex', gap: 'var(--s4)', alignItems: 'center', fontSize: 'var(--fs-caption)', color: 'var(--warning)' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--s2)' }}>
              <span style={{ color: 'var(--text-subtle)' }}>Reach 30d</span>
              <Sparkline values={reachSeries} width={90} height={22} />
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--s2)' }}>
              <span style={{ color: 'var(--text-subtle)' }}>Engagement 30d</span>
              <Sparkline values={interactionSeries} width={90} height={22} />
            </span>
          </div>
        )}
      </div>
      {frameworkBreakdown?.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--s2)', marginBottom: 'var(--s3)' }}>
          {frameworkBreakdown.map(b => (
            <span key={b.framework} style={{ fontSize: 'var(--fs-caption)', padding: 'var(--s1) var(--s3)', background: 'var(--surface)', border: '1px solid #f0d260', borderRadius: 'var(--r-pill)', color: 'var(--warning)' }}>
              <strong>{b.framework}</strong>: {b.avg_engagement_rate}% engagement
              <span style={{ color: 'var(--text-subtle)', marginLeft: 'var(--s2)' }}>({b.posts} post{b.posts === 1 ? '' : 's'})</span>
            </span>
          ))}
        </div>
      )}
      <div style={{ display: 'flex', gap: 'var(--s3)', flexWrap: 'wrap' }}>
        {winners.map(w => (
          <a key={w.id} href={w.published_url} target="_blank" rel="noreferrer" style={{ display: 'block', flex: '1 1 220px', minWidth: 220, padding: 'var(--s3)', background: 'var(--surface)', border: '1px solid #f0e0a0', borderRadius: 'var(--r-sm)', textDecoration: 'none', color: 'inherit', position: 'relative' }}>
            {/* The multiple is the headline figure, because it is the only one
                the client can read without knowing anyone else's numbers. A
                post with no multiple yet shows nothing here rather than a
                borrowed one. */}
            {w.reach_multiple != null && (
              <span style={{ position: 'absolute', top: 8, right: 8, fontSize: 'var(--fs-caption)', fontWeight: 700, padding: 'var(--s1) var(--s2)', background: w.is_heater ? 'var(--negative)' : 'var(--surface-sunken)', color: w.is_heater ? 'white' : 'var(--text-muted)', borderRadius: 'var(--r-sm)', letterSpacing: 0.5 }}>
                {w.is_heater ? '🔥 ' : ''}{w.reach_multiple}×
              </span>
            )}
            <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', textTransform: 'uppercase', letterSpacing: 0.4 }}>{w.platform} · {w.kind}</div>
            <div style={{ fontSize: 'var(--fs-body)', fontWeight: 700, color: 'var(--text)', margin: 'var(--s1) 0', lineHeight: 1.3, paddingRight: w.reach_multiple != null ? 70 : 0 }}>{w.hook || '(no hook)'}</div>
            <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-muted)', lineHeight: 1.4 }}>{(w.caption || '').slice(0, 110)}…</div>
            <div style={{ marginTop: 'var(--s2)', fontSize: 'var(--fs-caption)', fontWeight: 700, color: 'var(--warning)' }}>
              {w.reach_multiple != null
                ? <>{w.reach_multiple}× {w.baseline_scope === 'cohort' ? 'this format\u2019s' : 'the account\u2019s'} baseline{w.reach_baseline ? <span style={{ fontWeight: 400, color: 'var(--text-subtle)' }}> · median {w.reach_baseline.toLocaleString()} reach</span> : null}</>
                : <span style={{ fontWeight: 400, color: 'var(--text-subtle)' }}>No baseline yet</span>}
            </div>
            {/* engagement_rate is null by design under the reach floor, so it
                is a second line rather than the headline it used to be. */}
            {w.engagement_rate != null && (
              <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>{w.engagement_rate}% engagement</div>
            )}
          </a>
        ))}
      </div>
      <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', marginTop: 'var(--s2)' }}>
        The next batch you generate will model these. A multiple compares the post with the median of
        this account’s own other posts of the same platform and format, excluding itself, so it reads
        the same on 800 followers as on 80,000. 🔥 = 2× or better.
        {winners.some(w => w.baseline_scope === 'account') && ' Where a format has fewer than five posts the comparison widens to the whole account, and the card says so.'}
        {winners.some(w => w.reach_multiple == null) && ' Posts marked “no baseline yet” need more published history before a multiple means anything.'}
      </div>
    </div>
  );
}

// Competitor scrape surface. Every Sunday at 06:00 the cron pulls the
// latest reels from each client's social_competitors handles via Apify
// and lands them here. Hidden entirely when the client has no
// competitors configured (the AM is told to add some on the
// CompetitorEditor below). Sorted by view count, top 6 shown inline.
function CompetitorTrackerPanel({ posts, refreshing, onRefresh, hasCompetitors }) {
  const { readOnly } = useAuth();
  if (!hasCompetitors) return null;
  const top = posts.slice(0, 6);
  return (
    <div className="card">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 'var(--s2)' }}>
        <div className="caption">Competitor tracker — top recent posts</div>
        <button type="button" {...roWrite(readOnly, { onClick: onRefresh, disabled: refreshing })} className="btn btn-secondary btn-sm">
          {refreshing ? 'Scraping…' : '↻ Refresh now'}
        </button>
      </div>
      {top.length === 0 ? (
        <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>No scrape yet. Sunday's cron will populate this, or click Refresh now.</div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 'var(--s3)' }}>
          {top.map(p => (
            <a key={p.id} href={p.post_url} target="_blank" rel="noreferrer"
              style={{ display: 'block', padding: 'var(--s3)', background: 'var(--surface)', border: 'var(--border-w) solid var(--card-border)', borderRadius: 'var(--r-sm)', textDecoration: 'none', color: 'inherit' }}>
              <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', textTransform: 'uppercase', letterSpacing: 0.4, display: 'flex', justifyContent: 'space-between' }}>
                <span>@{p.handle} · {p.platform}</span>
                {p.view_count && <span style={{ color: 'var(--text-muted)', fontWeight: 700 }}>{formatNum(p.view_count)}</span>}
              </div>
              <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text)', margin: 'var(--s1) 0', lineHeight: 1.35, fontWeight: 600 }}>
                {p.hook || (p.caption || '').slice(0, 80) || '(no caption)'}
              </div>
              <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-muted)' }}>
                {p.likes_count ? `${formatNum(p.likes_count)} ♡` : ''}
                {p.likes_count && p.comments_count ? ' · ' : ''}
                {p.comments_count ? `${formatNum(p.comments_count)} 💬` : ''}
              </div>
            </a>
          ))}
        </div>
      )}
      <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', marginTop: 'var(--s2)' }}>Scraped weekly. Hooks here feed into the next batch's prompt as exemplars.</div>
    </div>
  );
}

// Dismissible "this is what it looks like" block for empty states across
// the Social suite. Greyed sample content under a banner; the "Got it"
// dismissal is remembered per client/tab in localStorage.
function ExampleBlock({ storageKey, title, children }) {
  const [dismissed, setDismissed] = useState(() => {
    try { return localStorage.getItem(storageKey) === '1'; } catch { return false; }
  });
  if (dismissed) return null;
  return (
    <div className="example-block">
      <div className="example-banner">
        <span className="body-sm"><strong>Example</strong> — {title}</span>
        <button className="btn btn-secondary btn-sm" onClick={() => {
          setDismissed(true);
          try { localStorage.setItem(storageKey, '1'); } catch { /* ignore */ }
        }}>Got it</button>
      </div>
      <div className="example-body">{children}</div>
    </div>
  );
}

// Sample brainstorm post — mirrors the real PostCard's key fields so a
// first-time AM can see the shape of the output before generating.
function ExamplePostCard() {
  return (
    <div className="card" style={{ maxWidth: 420 }}>
      <div className="row wrap" style={{ gap: 'var(--s2)', marginBottom: 'var(--s3)' }}>
        <span className="chip chip-accent">Instagram</span>
        <span className="chip chip-outline">PAS</span>
      </div>
      <div className="field">HOOK</div>
      <div style={{ fontSize: 'var(--fs-title)', fontWeight: 700, lineHeight: 1.3 }}>POV: your living room finally feels finished</div>
      <div className="field" style={{ marginTop: 'var(--s2)' }}>CAPTION</div>
      <div className="body-sm">The linen two-seater in Oatmeal — handmade in the UK, delivered in 4 weeks. Swipe to see it styled three ways. 🛋️</div>
      <div className="field" style={{ marginTop: 'var(--s2)' }}>HASHTAGS</div>
      <div className="body-sm" style={{ color: 'var(--text-muted)' }}>#interiordesign #linensofa #britishmade #quietluxury</div>
      <div className="field" style={{ marginTop: 'var(--s2)' }}>STORYBOARD</div>
      <div className="row wrap" style={{ gap: 'var(--s2)', marginTop: 'var(--s1)' }}>
        {['A', 'B', 'C', 'E', 'B', 'D', 'E', 'B', 'G'].map((c, i) => <StyleBadge key={i} code={c} />)}
      </div>
    </div>
  );
}

// Sample winners + framework breakdown for the empty Insights·Performance.
function ExampleWinners() {
  const winners = [
    { hook: 'POV: your living room finally feels finished', reach: '18.4k', eng: '5.2%', fw: 'PAS' },
    { hook: '3 ways to style a linen sofa for summer', reach: '12.1k', eng: '4.1%', fw: 'Listicle' },
    { hook: 'Why we switched to FSC-certified timber', reach: '9.8k', eng: '3.6%', fw: 'Story' },
  ];
  return (
    <div className="stack stack-sm">
      {winners.map((w, i) => (
        <div key={i} className="card row between center" style={{ padding: 'var(--s3) var(--s4)' }}>
          <div className="row center" style={{ gap: 'var(--s4)', minWidth: 0 }}>
            <span className="chip chip-outline">{w.fw}</span>
            <span className="body-sm" style={{ fontWeight: 600 }}>{w.hook}</span>
          </div>
          <div className="row center" style={{ gap: 'var(--s5)' }}>
            <span className="body-sm"><strong>{w.reach}</strong> <span className="text-subtle">reach</span></span>
            <span className="body-sm"><strong>{w.eng}</strong> <span className="text-subtle">eng</span></span>
          </div>
        </div>
      ))}
    </div>
  );
}

// Sample competitor scrape for the empty Competitors tab.
function ExampleCompetitors() {
  const posts = [
    { handle: 'soho.home', platform: 'instagram', views: '212k', hook: 'The £49 trick that makes any room look expensive' },
    { handle: 'maker.and.son', platform: 'instagram', views: '88k', hook: 'We sat 200 people on this sofa. Here\'s what broke.' },
    { handle: 'loaf', platform: 'tiktok', views: '430k', hook: 'Rating viral sofa hacks so you don\'t have to' },
  ];
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 'var(--s3)' }}>
      {posts.map((p, i) => (
        <div key={i} className="card" style={{ padding: 'var(--s3)' }}>
          <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', textTransform: 'uppercase', letterSpacing: 0.4, display: 'flex', justifyContent: 'space-between' }}>
            <span>@{p.handle} · {p.platform}</span>
            <span style={{ color: 'var(--text-muted)', fontWeight: 700 }}>{p.views}</span>
          </div>
          <div style={{ fontSize: 'var(--fs-caption)', margin: 'var(--s1) 0', lineHeight: 1.35, fontWeight: 600 }}>{p.hook}</div>
        </div>
      ))}
    </div>
  );
}

// Inline badge for each storyboard frame's style code (A-G).
// Colour-coded so the AM can scan a 9-frame storyboard at a glance and
// confirm it follows the A → B → C → B → … → G grammar.
const STYLE_COLOURS = {
  A: { bg: 'var(--text)', fg: 'var(--surface)',    label: 'Hook' },
  B: { bg: 'var(--warning-soft)', fg: 'var(--warning)', label: 'Talk' },
  C: { bg: 'var(--accent-soft)',    fg: 'var(--text-muted)',    label: 'Word' },
  D: { bg: 'var(--accent-soft)', fg: 'var(--accent)', label: 'Screen' },
  E: { bg: 'var(--positive-soft)', fg: 'var(--positive)', label: 'B-roll' },
  F: { bg: 'var(--accent-soft)', fg: 'var(--accent)', label: 'Prop' },
  G: { bg: 'var(--accent)', fg: 'var(--text)', label: 'CTA' },
};

function StyleBadge({ code, duration }) {
  const c = STYLE_COLOURS[code] || { bg: 'var(--accent-soft)', fg: 'var(--text-muted)', label: code };
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--s1)' }}>
      <span style={{
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        width: 22, height: 22, borderRadius: 'var(--r-sm)', background: c.bg, color: c.fg,
        fontSize: 'var(--fs-caption)', fontWeight: 700,
      }}>{code}</span>
      <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', fontWeight: 600 }}>
        {c.label}{duration ? ` · ${duration}s` : ''}
      </span>
    </span>
  );
}

function ShareLinkBanner({ url, onDismiss }) {
  const [copied, setCopied] = useState(false);
  return (
    <div style={{ background: 'var(--positive-soft)', border: '1px solid #2e7d32', padding: 'var(--s3) var(--s4)', borderRadius: 'var(--r-sm)', marginTop: 'var(--s3)', marginBottom: 'var(--s2)', display: 'flex', alignItems: 'center', gap: 'var(--s3)' }}>
      <strong style={{ fontSize: 'var(--fs-caption)', color: 'var(--positive)' }}>Approval link ready —</strong>
      <input value={url} readOnly className="input" style={{ flex: 1, fontFamily: 'monospace' }} onFocus={e => e.target.select()} />
      <button onClick={() => { navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1500); }}
        className="btn btn-secondary btn-sm">
        {copied ? 'Copied' : 'Copy'}
      </button>
      <button onClick={onDismiss} className="btn-icon" aria-label="Dismiss">×</button>
    </div>
  );
}

function PostCard({ post, clientId, engagement, media, reelCheck, onChange, onDelete, onPublish, onRefreshInsights, onGenerateMedia, onRenderTemplates, onStitchReel, onDeleteMedia, onMakeReel, defaultProdOpen }) {
  const toast = useToast();
  const { readOnly } = useAuth();
  const [open, setOpen] = useState(false);
  const [showImg, setShowImg] = useState(false);
  const [imgPrompt, setImgPrompt] = useState('');
  const [provider, setProvider] = useState('replicate');
  const [aspect, setAspect] = useState('1:1');
  const [styleBrief, setStyleBrief] = useState('');
  const [generating, setGenerating] = useState(false);
  const [err, setErr] = useState(null);
  const [showPublish, setShowPublish] = useState(false);
  const [publishUrl, setPublishUrl] = useState('');
  const [renderingMedia, setRenderingMedia] = useState(null);
  const [showProd, setShowProd] = useState(!!defaultProdOpen);
  const [showAutoEdit, setShowAutoEdit] = useState(false);

  async function handleGenerateMedia(kind) {
    setRenderingMedia(kind);
    try { await onGenerateMedia(kind); }
    finally { setRenderingMedia(null); }
  }
  // 'motion' = Remotion clips (A/C/G frames + stitched reels); shown in the
  // same video players as UGC video.
  const videos = (media || []).filter(m => m.kind === 'video' || m.kind === 'motion');
  const audios = (media || []).filter(m => m.kind === 'audio');

  async function generateImage() {
    setGenerating(true);
    setErr(null);
    try {
      const r = await api.post(`/social/posts/${post.id}/image`, {
        provider, aspect_ratio: aspect, style_brief: styleBrief,
      });
      onChange({}); // trigger parent re-render via prop pattern
      Object.assign(post, r.post);
      setShowImg(false);
    } catch (e) {
      setErr(e.message);
    } finally {
      setGenerating(false);
    }
  }

  return (
    <div className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 'var(--s2)' }}>
        <div style={{ display: 'flex', gap: 'var(--s2)', flexWrap: 'wrap' }}>
          <span className="chip chip-neutral" style={{ fontSize: 'var(--fs-caption)' }}>{post.platform}</span>
          <span className="chip chip-neutral" style={{ fontSize: 'var(--fs-caption)' }}>{post.kind}</span>
          <span className="chip chip-neutral" style={{ fontSize: 'var(--fs-caption)' }}>{post.status}</span>
        </div>
        <button onClick={onDelete} className="btn-icon danger" aria-label="Delete">×</button>
      </div>

      <EditableText label="HOOK" value={post.hook} onSave={v => onChange({ hook: v })} />
      <EditableText label="CAPTION" value={post.caption} multiline onSave={v => onChange({ caption: v })} />

      {(post.hashtags || []).length > 0 && (
        <div style={{ marginTop: 'var(--s2)', display: 'flex', flexWrap: 'wrap', columnGap: 'var(--s2)', rowGap: 'var(--s1)' }}>
          {post.hashtags.map(h => <span key={h} className="text-accent" style={{ fontSize: 'var(--fs-caption)' }}>#{h.replace(/^#/, '')}</span>)}
        </div>
      )}

      {(post.image_urls || []).length > 0 && (
        <div style={{ marginTop: 'var(--s3)', display: 'flex', gap: 'var(--s2)', flexWrap: 'wrap' }}>
          {post.image_urls.map((u, i) => (
            <div key={i} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 'var(--s1)' }}>
              <a href={u} target="_blank" rel="noreferrer">
                <img src={u} alt="" style={{ width: 64, height: 64, objectFit: "cover", borderRadius: "var(--r-sm)", border: "var(--border-w) solid var(--card-border)" }} />
              </a>
              <a href={u} download target="_blank" rel="noreferrer" style={{ fontSize: 'var(--fs-caption)', color: 'var(--text)', fontWeight: 700 }}>↓</a>
            </div>
          ))}
        </div>
      )}

      {engagement && (
        <div style={{ marginTop: 'var(--s3)', padding: 'var(--s2) var(--s3)', background: 'var(--warning-soft)', border: '1px solid #f0d260', borderRadius: 'var(--r-sm)', fontSize: 'var(--fs-caption)', color: 'var(--warning)', display: 'flex', gap: 'var(--s3)', flexWrap: 'wrap' }}>
          {engagement.reach != null && <span><strong>{engagement.reach.toLocaleString()}</strong> reach</span>}
          {engagement.views != null && <span><strong>{engagement.views.toLocaleString()}</strong> views</span>}
          {engagement.likes != null && <span><strong>{engagement.likes.toLocaleString()}</strong> likes</span>}
          {engagement.comments != null && <span><strong>{engagement.comments.toLocaleString()}</strong> comments</span>}
          {engagement.shares != null && <span><strong>{engagement.shares.toLocaleString()}</strong> shares</span>}
          {engagement.saves != null && <span><strong>{engagement.saves.toLocaleString()}</strong> saves</span>}
          <button {...roWrite(readOnly, { onClick: onRefreshInsights })} className="btn-link" style={{ fontSize: 'var(--fs-caption)' }}>refresh</button>
        </div>
      )}

      {(videos.length > 0 || audios.length > 0) && (
        <div style={{ marginTop: 'var(--s3)', display: 'flex', gap: 'var(--s3)', flexWrap: 'wrap' }}>
          {videos.map(v => (
            <div key={v.id} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s1)' }}>
              <div style={{ position: 'relative' }}>
                <video src={v.url} controls style={{ width: 180, borderRadius: 'var(--r-sm)', background: '#000' }} />
                <button onClick={() => onDeleteMedia(v.id)} className="btn-icon btn-icon-sm danger" style={{ position: 'absolute', top: -6, right: -6 }}>×</button>
              </div>
              <a href={v.url} download target="_blank" rel="noreferrer" style={{ fontSize: 'var(--fs-caption)', color: 'var(--text)', fontWeight: 700 }}>↓ Download</a>
            </div>
          ))}
          {audios.map(a => (
            <div key={a.id} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s1)', width: 220 }}>
              <div style={{ position: 'relative' }}>
                <audio src={a.url} controls style={{ width: '100%' }} />
                <button onClick={() => onDeleteMedia(a.id)} className="btn-icon btn-icon-sm danger" style={{ position: 'absolute', top: -6, right: -6 }}>×</button>
              </div>
              <a href={a.url} download target="_blank" rel="noreferrer" style={{ fontSize: 'var(--fs-caption)', color: 'var(--text)', fontWeight: 700 }}>↓ Download</a>
            </div>
          ))}
        </div>
      )}

      {/* What the checks made of this post's reel, on the post. They were
          only ever on Produce → Video and Produce → Edit, beside the render
          button, so having produced a reel from here you never saw the
          verdict. Above the production options because it is what informs
          the next render. */}
      <ReelCheckSummary result={reelCheck} />

      <div style={{ marginTop: 'var(--s3)' }}>
        <button onClick={() => setShowProd(s => !s)} className="btn btn-secondary btn-sm">Produce {showProd ? '▴' : '▾'}</button>
        {showProd && (() => {
          const acg = SB.renderableCount(post.storyboard);
          const degraded = SB.isDegraded(post.storyboard);
          return (
            <div style={{ marginTop: 'var(--s3)', padding: 'var(--s4)', background: 'var(--surface-raised)', border: 'var(--border-w) solid var(--card-border)', borderRadius: 'var(--r-sm)' }}>
              <div className="body-xs text-subtle" style={{ marginBottom: 'var(--s3)' }}>Pick how you want to make this post — you only need one route to a finished asset.</div>

              {/* A storyboard whose frames have lost their style cannot be
                  rendered, and until this line the two render actions simply
                  did not appear with nothing said. Posts refined before
                  November 2026 are in that state: the refine round trip
                  replaced each frame with a plain string and the lost fields
                  are not recoverable, so the only way back is to generate the
                  storyboard again. */}
              {degraded && (
                <div className="chip chip-warning" style={{ marginBottom: 'var(--s3)' }}>
                  This storyboard has lost its frame detail, so nothing here can render it.
                  Generate the storyboard again to get the A/C/G styles back.
                </div>
              )}

              <ProdGroup title="🎬 Make a video">
                {onMakeReel && (
                  <ProdAction label="Avatar reel" onClick={onMakeReel}
                    hint="You (or a digital twin) talking to camera — AI generated in HeyGen." />
                )}
                {clientId && (
                  <ProdAction label={showAutoEdit ? 'Cancel auto-edit' : 'Auto-edit a clip'} active={showAutoEdit}
                    onClick={() => setShowAutoEdit(s => !s)}
                    hint="Upload raw footage you filmed — we trim, caption and export it." />
                )}
                <ProdAction label={renderingMedia === 'video' ? 'Rendering UGC…' : 'UGC video'} disabled={renderingMedia === 'video'}
                  onClick={() => handleGenerateMedia('video')}
                  hint="An AI actor performs the script — good for talking-head style." />
                <ProdAction label={renderingMedia === 'voiceover' ? 'Rendering…' : 'Voiceover only'} disabled={renderingMedia === 'voiceover'}
                  onClick={() => handleGenerateMedia('voiceover')}
                  hint="Just the spoken audio track (to lay over your own footage)." />
                {acg >= 1 && (
                  <ProdAction label={renderingMedia === 'templates' ? 'Rendering A/C/G…' : 'Render text cards'} disabled={renderingMedia === 'templates'}
                    onClick={async () => { setRenderingMedia('templates'); try { await onRenderTemplates(); } finally { setRenderingMedia(null); } }}
                    hint="Render the A/C/G text-card frames from the storyboard." />
                )}
                {onStitchReel && acg >= 2 && (
                  <ProdAction label={renderingMedia === 'stitch' ? 'Stitching…' : 'Stitch into one reel'} disabled={renderingMedia === 'stitch'}
                    onClick={async () => { setRenderingMedia('stitch'); try { await onStitchReel(); } finally { setRenderingMedia(null); } }}
                    hint="Combine the rendered text-card frames into one finished reel." />
                )}
              </ProdGroup>

              <ProdGroup title="🖼 Make an image">
                <ProdAction label={showImg ? 'Cancel image' : 'Generate image'} active={showImg}
                  onClick={() => setShowImg(s => !s)}
                  hint="An AI still image for a feed post or carousel." />
              </ProdGroup>

              <ProdGroup title="📋 Plan & hand-off">
                <ProdAction safe label={open ? 'Hide storyboard' : `Storyboard (${(post.storyboard || []).length})`} active={open}
                  onClick={() => setOpen(o => !o)}
                  hint="The shot-by-shot plan behind this post." />
                <ProdAction safe label="Production brief" onClick={async () => {
                  try { const { url } = await api.get(`/social/posts/${post.id}/brief-url`); window.open(url, '_blank'); }
                  catch (e) { toast(`Could not open brief: ${e.message}`, 'error'); }
                }} hint="A printable brief to hand whoever films it." />
              </ProdGroup>

              <div style={{ marginBottom: 0 }}>
                <div className="caption caption-muted" style={{ marginBottom: 'var(--s2)' }}>✅ Publish</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s2)' }}>
                  {post.status !== 'published' && (
                    <ProdAction label={showPublish ? 'Cancel' : 'Mark published'} active={showPublish}
                      onClick={() => setShowPublish(s => !s)}
                      hint="Paste the live URL once it's posted — we pull the stats (IG)." />
                  )}
                  {post.published_url && (
                    <ProdAction label="View live ↗" href={post.published_url} hint="Open the published post." />
                  )}
                </div>
              </div>
            </div>
          );
        })()}
      </div>

      {showPublish && (
        <div style={{ marginTop: 'var(--s3)', padding: 'var(--s3)', background: 'var(--surface-raised)', border: 'var(--border-w) solid var(--card-border)', borderRadius: 'var(--r-sm)' }}>
          <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-muted)', marginBottom: 'var(--s2)', lineHeight: 1.5 }}>
            Paste the live Instagram, TikTok or LinkedIn URL once it's published. We'll pull engagement automatically (IG only — paste numbers manually for other networks via Edit).
          </div>
          <input value={publishUrl} onChange={e => setPublishUrl(e.target.value)} placeholder="https://instagram.com/p/…" className="input" style={{ width: '100%', boxSizing: 'border-box', marginBottom: 'var(--s2)' }} />
          <button {...roWrite(readOnly, { onClick: () => { onPublish(publishUrl); setShowPublish(false); setPublishUrl(''); }, disabled: !publishUrl.trim() })}
            className="btn btn-primary btn-sm">
            Save & pull insights
          </button>
        </div>
      )}

      {open && (
        <div style={{ marginTop: 'var(--s3)', borderTop: '1px solid #eee', paddingTop: 'var(--s3)' }}>
          <div className="caption mb-2">VISUAL CONCEPT</div>
          <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-muted)', lineHeight: 1.5, marginBottom: 'var(--s3)' }}>{post.visual_concept}</div>
          <div className="caption mb-2">STORYBOARD</div>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--fs-caption)' }}>
            <thead>
              <tr>
                <th style={{ textAlign: "left", padding: "var(--s1) var(--s2)", fontSize: 'var(--fs-caption)', fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.4 }} className="text-subtle">Style</th>
                <th style={{ textAlign: "left", padding: "var(--s1) var(--s2)", fontSize: 'var(--fs-caption)', fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.4 }} className="text-subtle">#</th>
                <th style={{ textAlign: "left", padding: "var(--s1) var(--s2)", fontSize: 'var(--fs-caption)', fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.4 }} className="text-subtle">Shot</th>
                <th style={{ textAlign: "left", padding: "var(--s1) var(--s2)", fontSize: 'var(--fs-caption)', fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.4 }} className="text-subtle">On-screen</th>
                <th style={{ textAlign: "left", padding: "var(--s1) var(--s2)", fontSize: 'var(--fs-caption)', fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.4 }} className="text-subtle">Voiceover</th>
              </tr>
            </thead>
            <tbody>
              {(post.storyboard || []).map((f, i) => (
                <tr key={i} style={{ borderTop: '1px solid #f0f0f0' }}>
                  <td style={{ padding: "var(--s1) var(--s2)", verticalAlign: "top", fontSize: 'var(--fs-caption)', lineHeight: 1.4 }}>
                    {f.style ? <StyleBadge code={f.style} duration={f.duration_sec} /> : <span style={{ color: 'var(--text-subtle)' }}>—</span>}
                  </td>
                  <td style={{ padding: "var(--s1) var(--s2)", verticalAlign: "top", fontSize: 'var(--fs-caption)', lineHeight: 1.4 }}>{f.frame ?? i + 1}</td>
                  <td style={{ padding: "var(--s1) var(--s2)", verticalAlign: "top", fontSize: 'var(--fs-caption)', lineHeight: 1.4 }}>{f.shot}</td>
                  <td style={{ padding: "var(--s1) var(--s2)", verticalAlign: "top", fontSize: 'var(--fs-caption)', lineHeight: 1.4 }}>{f.on_screen_text || ''}</td>
                  <td style={{ padding: "var(--s1) var(--s2)", verticalAlign: "top", fontSize: 'var(--fs-caption)', lineHeight: 1.4 }}>
                    {f.voiceover || ''}
                    {f.delivery && <div style={{ marginTop: 'var(--s1)', fontSize: 'var(--fs-caption)', color: 'var(--text)', fontStyle: 'italic' }}>🎬 {f.delivery}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {post.notes && <div style={{ marginTop: 'var(--s2)', fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', fontStyle: 'italic' }}>{post.notes}</div>}
        </div>
      )}

      {showImg && (
        <div style={{ marginTop: 'var(--s3)', padding: 'var(--s3)', background: 'var(--surface-raised)', border: 'var(--border-w) solid var(--card-border)', borderRadius: 'var(--r-sm)' }}>
          <div style={{ display: 'flex', gap: 'var(--s2)', marginBottom: 'var(--s2)' }}>
            {['replicate', 'ideogram', 'adobe'].map(p => (
              <button key={p} onClick={() => setProvider(p)} type="button" className={`btn ${provider === p ? "btn-primary" : "btn-secondary"} btn-sm`}>{p}</button>
            ))}
            <select value={aspect} onChange={e => setAspect(e.target.value)} className="input">
              <option value="1:1">1:1</option>
              <option value="4:5">4:5</option>
              <option value="9:16">9:16</option>
              <option value="16:9">16:9</option>
            </select>
          </div>
          <input
            value={styleBrief}
            onChange={e => setStyleBrief(e.target.value)}
            placeholder="Style brief — e.g. Josef Müller-Brockmann style"
            className="input" style={{ width: '100%', marginBottom: 'var(--s2)', boxSizing: 'border-box' }}
          />
          {err && <div style={{ color: 'var(--negative)', fontSize: 'var(--fs-caption)', marginBottom: 'var(--s2)' }}>{err}</div>}
          <button {...roWrite(readOnly, { onClick: generateImage, disabled: generating })} className="btn btn-primary btn-sm">
            {generating ? 'Rendering…' : `Render with ${provider}`}
          </button>
        </div>
      )}

      {showAutoEdit && clientId && <AutoEditPanel clientId={clientId} post={post} />}
    </div>
  );
}


const modalStyles = {
  overlay: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: 'var(--s9) var(--s5)', zIndex: 1000 },
  modal: { background: 'var(--surface)', borderRadius: 'var(--r-sm)', width: '100%', maxWidth: 540, padding: 'var(--s6)', boxShadow: '0 20px 60px rgba(0,0,0,0.3)' },
  label: { display: 'block', fontSize: 'var(--fs-caption)', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 'var(--s3)', marginBottom: 'var(--s2)' },
  textarea: { width: '100%', padding: 'var(--s2) var(--s3)', fontSize: 'var(--fs-body)', border: 'var(--border-w) solid var(--card-border)', borderRadius: 'var(--r-sm)', fontFamily: 'inherit', boxSizing: 'border-box', resize: 'vertical' },
  pill: { padding: 'var(--s1) var(--s3)', fontSize: 'var(--fs-caption)', border: 'var(--border-w) solid var(--card-border)', background: 'var(--surface)', color: 'var(--text-muted)', cursor: 'pointer', borderRadius: 'var(--r-pill)', textTransform: 'capitalize' },
  pillOn: { padding: 'var(--s1) var(--s3)', fontSize: 'var(--fs-caption)', border: '1px solid #1a1a1a', background: 'var(--text)', color: 'var(--surface)', cursor: 'pointer', borderRadius: 'var(--r-pill)', fontWeight: 700, textTransform: 'capitalize' },
  footer: { display: 'flex', justifyContent: 'flex-end', gap: 'var(--s2)', marginTop: 'var(--s5)' },
};
