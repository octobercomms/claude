const cron = require('node-cron');
const pool = require('../db');

// Run every cron in UK local time. The platform's AMs and clients are
// UK-based; the user-facing schedules ("Weekly reports every Monday at
// 10:00") need to mean 10:00 in London year-round, BST or GMT, not 10:00
// in whatever the OS thinks. Cloud Linux defaults to UTC, which during
// BST shifted the 10am Monday report cron to 11am for the AM.
// Shadowing cron.schedule once here picks up every cron.schedule(...)
// call below without per-call edits — and any later additions
// automatically get the same treatment.
const PLATFORM_TZ = 'Europe/London';

// The same shadow also gives every job a tenant: see services/tenantCron.js
// for why, and why per-tenant is the default rather than the opt-in.
const { makeScheduler } = require('./tenantCron');
cron.schedule = makeScheduler(cron, pool, PLATFORM_TZ);
const { decrypt } = require('../utils/encryption');
const reportService = require('./reportService');
const { toYmdLocal } = require('../utils/dates');
const dataForSEO = require('../connectors/dataforseo');
const emailService = require('./emailService');
// Resolves ALERT_EMAIL for whoever is asking. The error digest and the spend
// check below are platform-scoped: they run with no tenant context, so this
// falls through to platform_settings and the environment, which is the
// platform's own address. A tenant-scoped job gets that tenant's.
const { alertRecipient } = require('../utils/mailConfig');
const outreachSender = require('./outreachSender');
const outreachReplies = require('./outreachReplies');
const social = require('./social');
const socialPublisher = require('./socialPublisher');
const usageTracking = require('./usageTracking');
const swipeProcessor = require('./swipeProcessor');
const heygen = require('./heygen');

// HeyGen reels render async — poll the still-processing ones every minute and
// fill in finished video URLs. No-op without a HeyGen key.
cron.schedule('* * * * *', () => { heygen.pollPending().catch(() => {}); });

// Swipe file (reel → ideas): drain the queue every minute. Items are normally
// kicked the moment they're added; this is the safety net (missed kick, or the
// OpenAI key added after items were already queued). No-op without a key.
cron.schedule('* * * * *', () => { swipeProcessor.processQueue().catch(() => {}); });

// Tender Agent ingest — split by cost:
//  • Daily 06:30: the FREE API feeds (Find a Tender, Contracts Finder,
//    CanadaBuys, SAM.gov, TED, PCS, Sell2Wales). No per-call cost, so poll daily
//    — a notice published mid-week with a short window isn't missed. Also runs
//    the digest.
//  • Mon & Thu 06:35: the PAID Claude web-search source only (below-threshold /
//    off-portal discovery). Tenders have weeks-long deadlines, so twice a week is
//    plenty, and this is where the cost lives — keeping it off the daily run
//    stops it ballooning.
// Daily 08:45 — the warm-journalist digest. One email covering everyone who
// went warm since the last, rather than one email each. Replaces a per-
// journalist alert that produced hundreds of emails on a large release
// (see migration 187). Runs whatever the mode is; sendWarmDigest only has
// pending rows to send when the mode is 'digest'.
cron.schedule('45 8 * * *', async () => {
  try {
    const r = await require('./pressInterest').sendWarmDigest();
    if (r.sent) console.log(`[Scheduler] Warm digest: ${r.warm} journalist(s)`);
  } catch (e) { console.error('[Scheduler] Warm digest failed:', e.message); }
});

cron.schedule('30 6 * * *', async () => {
  try {
    const report = await require('./tender/ingest').run({ includeSearch: false, log: (m) => console.log(m) });
    console.log(`[Scheduler] Tender ingest (API feeds): ${report.totals.inserted} new, ${report.totals.updated} updated`);
    try {
      const d = await require('./tender/digest').runDigest({ log: (m) => console.log(m) });
      if (d.sent) console.log(`[Scheduler] Tender digest: emailed ${d.count} to ${d.to}`);
    } catch (e) { console.error('[Scheduler] Tender digest failed:', e.message); }
  } catch (e) { console.error('[Scheduler] Tender ingest failed:', e.message); }
});
cron.schedule('35 6 * * 1', async () => { // weekly (Monday) — it's the only paid tender source
  try {
    const report = await require('./tender/ingest').run({ onlySearch: true, log: (m) => console.log(m) });
    console.log(`[Scheduler] Tender web search: ${report.totals.inserted} new, ${report.totals.updated} updated`);
  } catch (e) { console.error('[Scheduler] Tender web search failed:', e.message); }
});

// Opportunity Radar — awards, open calls and submission deadlines.
// See docs/corbel/briefs/opportunity-radar.md, which outranks any plan.
//
// 07:10 daily: sweep what has closed, poll every active source, extract the
// fields from anything new, score it against each client profile, alert the
// owners and chase anything marked entering at 30, 14 and 3 days. Daily because
// an open call published with a three-week window and found a week late is most
// of the value gone. It sits after the tender ingest so the two are not
// competing for the same minute.
//
// This runs in Corbel rather than in n8n, which the brief originally proposed. The
// reason is in the brief: a poller living outside the repo is the one part with
// no tests, no deploy and no error digest, and a silently stopped poller is
// indistinguishable from a quiet week. POST /api/opportunities/poll runs the
// same job, so an external scheduler can still drive it.
cron.schedule('10 7 * * *', async () => {
  try {
    const report = await require('./opencalls').runDaily({ log: (m) => console.log(m) });
    const p = report.steps.poll?.totals || {};
    console.log(`[Scheduler] Opportunity Radar: ${p.inserted || 0} new, ${report.steps.match?.matched || 0} matched, ${report.steps.alert?.sent || 0} alerts, ${report.errors.length} errors`);
  } catch (e) { console.error('[Scheduler] Opportunity Radar failed:', e.message); }
});

// The digest runs every morning and decides for itself whether today is the
// day, because the day is a setting (opp_settings.digest_day) and a setting
// that needs a redeploy to take effect is not a setting.
cron.schedule('20 8 * * *', async () => {
  try {
    const { settings } = { settings: await require('./opencalls/match').settings() };
    const today = new Date().toLocaleDateString('en-GB', { weekday: 'long', timeZone: PLATFORM_TZ }).toLowerCase();
    if (String(settings.digest_day || 'monday').toLowerCase() !== today) return;
    const d = await require('./opencalls/digest').runDigest({ log: (m) => console.log(m) });
    console.log(`[Scheduler] Opportunity Radar digest: ${d.open} open, ${d.missed} missed, sent to ${d.sent}`);
  } catch (e) { console.error('[Scheduler] Opportunity Radar digest failed:', e.message); }
});

// Selective Outreach — dispatch approved messages that are due. Every 15 minutes
// keeps sending human-paced (never round-the-clock bursts) while respecting each
// campaign's daily cap. Nothing here sends anything that wasn't approved by a
// human; the compliance gates all live in services/prospecting/send.js.
// Sales pipeline (docs/corbel/sales-pipeline.md): proposal decay alerts to
// Daniel (unopened / opened-no-reply / cooling) and the single Stage 2 report
// nudge. Every 15 min so an alert lands close to its threshold.
cron.schedule('*/15 * * * *', async () => {
  const proposals = require('./proposals');
  try {
    const a = await proposals.runDecayAlerts();
    if (a.sent) console.log(`[Scheduler] Pipeline: ${a.sent} proposal alert(s) sent`);
  } catch (e) { console.error('[Scheduler] Pipeline alerts failed:', e.message); }
  try {
    const n = await proposals.runReportNudges();
    if (n.sent) console.log(`[Scheduler] Pipeline: ${n.sent} report nudge(s) sent`);
  } catch (e) { console.error('[Scheduler] Pipeline nudges failed:', e.message); }
});

cron.schedule('*/15 * * * *', async () => {
  try {
    const r = await require('./prospecting/send').dispatchDue({ log: (m) => console.log('[Scheduler]', m) });
    if (r.sent) console.log(`[Scheduler] Outreach dispatch: ${r.sent} sent, ${r.deferred} held (cap)`);
  } catch (e) { console.error('[Scheduler] Outreach dispatch failed:', e.message); }
});
// Selective Outreach — weekly auto-sourcing (Monday 07:15). It's the paid
// web-search step, so it stays low-frequency like the tender search; everything
// it finds lands in the approval queue for a human to approve or dismiss.
cron.schedule('15 7 * * 1', async () => {
  try {
    const r = await require('./prospecting/research').sourceAllActive({ log: (m) => console.log('[Scheduler]', m) });
    if (r.added) console.log(`[Scheduler] Outreach research: ${r.added} prospect(s) added across ${r.campaigns} campaign(s)`);
  } catch (e) { console.error('[Scheduler] Outreach research failed:', e.message); }
});

// Media-database account exec — weekly byline/outlet research to keep the
// journalist DB true (moves applied, quiet contacts flagged for archiving). It's
// the paid web-search step, so it's weekly and bounded per run.
cron.schedule('20 5 * * 0', async () => {
  try {
    const r = await require('./pressMediaResearch').sweep({ limit: 25, log: (m) => console.log('[Scheduler]', m) });
    if (r.checked) console.log(`[Scheduler] Media DB sweep: ${r.checked} checked, ${r.moved} moves, ${r.quiet} gone quiet`);
  } catch (e) { console.error('[Scheduler] Media DB sweep failed:', e.message); }
});

// Daily 02:30 — build feed coverage. Two steps, bounded so the backlog clears
// over several nights: (1) discover feeds for outlets whose website we already
// know (pure HTTP, cheap — big batch); (2) for outlets with NO website on file,
// find it via web search then find its feed (cheap model, smaller batch). This
// is what turns "1 of 2000 have feeds" into real coverage without a giant job.
cron.schedule('30 2 * * *', async () => {
  try {
    const disc = await require('./rssDiscover').sweep({ limit: 400, log: (m) => console.log('[Scheduler]', m) });
    // 25, not 150. This is a backlog drain that has been running every night
    // as if it were a daily need: each outlet costs an AI call, and the
    // queue converges either way — it just converges six times cheaper.
    // ~$5/month of the October 2026 bill. See docs/corbel/ai-cost.md.
    const res = await require('./outletResolve').sweepMissing({ limit: 25, log: (m) => console.log('[Scheduler]', m) });
    console.log(`[Scheduler] Feed coverage: discover ${disc.found}/${disc.checked} feeds; resolve ${res.websites} websites, ${res.feeds} feeds from ${res.checked} unknown-site outlets`);
  } catch (e) { console.error('[Scheduler] Feed coverage sweep failed:', e.message); }
});

// Daily 04:15 — ingest publication RSS feeds. Pure HTTP (no LLM), so it can run
// every day: new articles land in pr_outlet_articles and bylines get matched to
// journalists, powering "latest articles" + (later) discovery and inactivity.
cron.schedule('15 4 * * *', async () => {
  try {
    const r = await require('./rssIngest').ingestAll({ log: (m) => console.log('[Scheduler]', m) });
    if (r.feeds) console.log(`[Scheduler] RSS ingest: ${r.feeds} feeds, ${r.inserted} new articles, ${r.matched} byline matches`);
  } catch (e) { console.error('[Scheduler] RSS ingest failed:', e.message); }
});

// Daily 05:00 — mine the freshly-ingested feeds. Runs 45 min after ingest so
// pr_outlet_articles is up to date: (1) classify unmatched bylines into brand-new
// journalist suggestions (cheap model, review-gated), and (2) flag journalists
// whose most recent feed article is >6 months old as gone-quiet. Both are review-
// first — nothing is added to the DB or archived without a human.
cron.schedule('0 5 * * *', async () => {
  try {
    const rssMine = require('./rssMine');
    const mine = await rssMine.mineAll({ log: (m) => console.log('[Scheduler]', m) });
    const quiet = await rssMine.flagInactive({ log: (m) => console.log('[Scheduler]', m) });
    const moves = await rssMine.detectMoves({ log: (m) => console.log('[Scheduler]', m) });
    console.log(`[Scheduler] RSS mine: ${mine.outlets} outlets, ${mine.queued} new suggestion(s); ${quiet.flagged} gone-quiet; ${moves.queued} possible move(s)`);
  } catch (e) { console.error('[Scheduler] RSS mine failed:', e.message); }
});

// Daily 05:30 — beat learning. Reads the fresh articles the pipeline attributed
// to journalists and distils what they write about into auto_topics, powering
// the best-contacts matcher. Only re-reads people with NEW bylines since last
// time, so cost tracks activity not DB size. Cheap model (Haiku/DeepSeek).
cron.schedule('30 5 * * *', async () => {
  try {
    const r = await require('./beatLearner').learnAll({ log: (m) => console.log('[Scheduler]', m) });
    if (r.considered) console.log(`[Scheduler] Beat learning: ${r.learned}/${r.considered} journalists profiled from new bylines`);
  } catch (e) { console.error('[Scheduler] Beat learning failed:', e.message); }
});

// Daily 06:00 — embed journalists whose topic profile changed, so the matcher
// can rank by meaning (semantic search). No-ops without an OpenAI key. Runs
// after beat learning so freshly-learned topics get embedded the same night.
cron.schedule('0 6 * * *', async () => {
  try {
    const r = await require('./journalistEmbed').embedBatch({ log: (m) => console.log('[Scheduler]', m) });
    if (r.embedded) console.log(`[Scheduler] Embeddings: ${r.embedded} journalist profiles`);
  } catch (e) { console.error('[Scheduler] Embeddings failed:', e.message); }
});

// Monday 08:00 — weekly media-desk digest. One email rolling up everything the
// discovery + maintenance jobs queued (new journalists, gone-quiet, dupes,
// moves, bad emails) so the AM is told what's waiting instead of remembering to
// check. Sends only when there's something to act on.
cron.schedule('0 8 * * 1', async () => {
  try {
    const r = await require('./mediaDeskDigest').runWeekly({ log: (m) => console.log('[Scheduler]', m) });
    if (r.sent) console.log(`[Scheduler] Media desk digest sent: ${r.counts.total} items`);
  } catch (e) { console.error('[Scheduler] Media desk digest failed:', e.message); }
});

// Sunday 06:30 — Journalist Discovery Scout. Finds NEW journalists for each
// press-active client's beats and queues them for review (nothing is added to
// the media DB without a human approving). Paid web-search step, so weekly.
cron.schedule('30 6 * * 0', async () => {
  try {
    const r = await require('./journalistScout').scoutAllActive({ log: (m) => console.log('[Scheduler]', m) });
    console.log(`[Scheduler] Journalist scout: ${r.clients} client(s), ${r.added} new suggestion(s) queued`);
  } catch (e) { console.error('[Scheduler] Journalist scout failed:', e.message); }
});

// Weekly reports: every Monday at 10:00 AM
cron.schedule('0 10 * * 1', async () => {
  console.log('[Scheduler] Running weekly reports...');
  await runScheduledReports('weekly');
});

// Monthly reports: 1st of every month at 08:00 AM
cron.schedule('0 8 1 * *', async () => {
  console.log('[Scheduler] Running monthly reports...');
  await runScheduledReports('monthly');
});

// PR client coverage reports: daily at 09:00; sends each client their
// weekly/monthly digest when due (cadence + last_report_at gate inside).
cron.schedule('0 9 * * *', async () => {
  console.log('[Scheduler] Running due PR coverage reports...');
  try { await require('./prReports').runDueReports(); } catch (e) { console.error('[Scheduler] PR reports failed:', e.message); }
});

// PR coverage monitor: twice daily (00:00 + 12:00). Runs due saved searches
// (Serper Google News + Google Alerts) into each client's review queue.
cron.schedule('0 */12 * * *', async () => {
  console.log('[Scheduler] Running due PR coverage searches...');
  try { await require('./prMonitor').runDue(); } catch (e) { console.error('[Scheduler] PR monitor failed:', e.message); }
});

// Daily at 07:30 — TLS certificate expiry watch. Reads the live served cert for
// each watched domain (TLS_MONITOR_DOMAINS, or the PLATFORM_URL host) and emails
// ALERT_EMAIL if any is within TLS_ALERT_DAYS (default 14) of expiry or the host
// is unreachable. Silent when all healthy. Catches a lapse whatever the cause —
// so a cert can't silently expire and take a site down.
cron.schedule('30 7 * * *', async () => {
  try {
    const r = await require('./tlsMonitor').runCheck();
    if (r.alerts) console.warn(`[Scheduler] TLS watch: ${r.alerts}/${r.checked} domain(s) need attention`);
  } catch (e) { console.error('[Scheduler] TLS watch failed:', e.message); }
}, { scope: 'platform' } /* the install serves one certificate, not one per tenant */);

// Daily at 08:00 — Instagram discovery autopilot. Re-runs each enabled
// client's saved query and stores any NEW public profiles found. Discovery
// only; the AM still sends every DM by hand.
//
// Discovery stays daily because a public profile can appear and disappear, and
// finding it late is finding it never. The REPORTING is weekly, below: this
// used to email one digest per client per search every morning, which for
// several active searches is several emails a day about a handful of profiles
// nobody was going to DM before the weekend.
cron.schedule('0 8 * * *', async () => {
  console.log('[Scheduler] Running IG discovery autopilot...');
  try {
    const results = await require('./igOutreach').runAutopilot();
    const added = results.reduce((n, r) => n + (r.newProspects ? r.newProspects.length : 0), 0);
    if (added) console.log(`[Scheduler] IG discovery: ${added} new prospect(s) across ${results.length} search(es)`);
  } catch (e) { console.error('[Scheduler] IG autopilot failed:', e.message); }
});

// 07:10 daily — the SEO content autopilot.
//
// Daily rather than weekly: the schedule lives per client (cadence + weekday),
// so this wakes every morning and asks who is due. A single weekly cron would
// mean every client's blog filling on the same day, and a client who wanted
// Thursdays could not have them.
//
// 07:10 and not on the hour: the box runs 60-odd crons and the ones on :00 all
// contend. This writes several articles and generates images, so it is one of
// the slower jobs and does not want to start in that queue.
cron.schedule('10 7 * * *', async () => {
  console.log('[Scheduler] Running SEO content autopilot...');
  try {
    const results = await require('./contentAutopilot').runDue();
    const drafted = results.reduce((n, r) => n + (r.drafted || 0), 0);
    const pushed = results.reduce((n, r) => n + (r.pushed || 0), 0);
    if (results.length) {
      console.log(`[Scheduler] Content autopilot: ${drafted} drafted, ${pushed} pushed to WordPress across ${results.length} client(s)`);
    }
    // A run that produced nothing is reported, not swallowed. "No planned
    // topics left" is the failure an AM has to hear about, and it is silent
    // by nature: the blog simply stops filling.
    for (const r of results.filter(r => r.status !== 'ok')) {
      console.warn(`[Scheduler] Content autopilot ${r.status} for ${r.client_id}: ${r.detail || ''}`);
    }
  } catch (e) { console.error('[Scheduler] Content autopilot failed:', e.message); }
});

// Monday 08:30 — one email covering every client's new Instagram prospects
// from the past week. Reads found_at rather than a run's return value, so a
// week accumulates across seven daily discovery runs rather than only the last.
cron.schedule('30 8 * * 1', async () => {
  console.log('[Scheduler] Sending weekly IG prospect digest...');
  try {
    const clients = await require('./igOutreach').recentProspectsByClient({ days: 7 });
    const total = clients.reduce((n, c) => n + c.prospects.length, 0);
    if (!total) { console.log('[Scheduler] IG weekly digest: nothing new, not sending'); return; }
    await emailService.sendIgWeeklyDigest({ clients, days: 7 });
    console.log(`[Scheduler] IG weekly digest: ${total} prospect(s) across ${clients.length} client(s)`);
  } catch (e) { console.error('[Scheduler] IG weekly digest failed:', e.message); }
});

// PR thank-you auto-send ramp: daily at 10:00. For clients on the
// supervised/auto trust stage, drafts each unthanked published piece and
// auto-sends those whose Claude confidence clears the stage threshold.
cron.schedule('0 10 * * *', async () => {
  console.log('[Scheduler] Running PR thank-you auto-send...');
  try { const r = await require('./prThanks').runAuto(); if (r && r.sent) console.log(`[Scheduler] auto-sent ${r.sent} thank-you(s)`); }
  catch (e) { console.error('[Scheduler] PR thank-you auto-send failed:', e.message); }
});

// PR story-URL liveness sweep: weekly, Sunday 04:00 (low-traffic window).
// HEADs every story_url across every client and writes link_status back so
// the Coverage table can flag dead links in red. Publications restructure
// archives; without this the editorial log silently rots.
cron.schedule('0 4 * * 0', async () => {
  console.log('[Scheduler] Sweeping coverage link liveness...');
  try {
    const r = await require('./prLinkCheck').checkAllForClient(null);
    console.log(`[Scheduler] Link sweep: ${r.checked} checked, ${r.broken} broken, ${r.uncertain} uncertain`);
  } catch (e) { console.error('[Scheduler] PR link sweep failed:', e.message); }
});

// PR contacts enrichment + publication tier proposals: nightly at 03:00 (cheap,
// Haiku, grounded in logged coverage, chunked). Heavy AI work runs overnight so
// it never blocks a request. Re-enriches only new/stale rows.
cron.schedule('0 3 * * *', async () => {
  console.log('[Scheduler] Running PR contacts enrichment...');
  try {
    const prEnrich = require('./prEnrich');
    const e = await prEnrich.runEnrichmentBatch({ limit: 150 });
    const t = await prEnrich.runTierProposalBatch({ limit: 100 });
    console.log(`[Scheduler] enriched ${e.enriched || 0} contact(s), tiered ${t.set || 0} outlet(s)`);
  } catch (e) { console.error('[Scheduler] PR enrichment failed:', e.message); }
});

// PR stale-contact archive sweep: weekly, Sunday 04:00. Web byline-checks a
// batch of long-quiet press contacts; auto-archives the clearly-gone, flags the
// ambiguous for review. Staggered + cheap (one Serper call each, no LLM).
cron.schedule('0 4 * * 0', async () => {
  console.log('[Scheduler] Running PR stale-contact archive sweep...');
  try { const r = await require('./prArchive').runArchiveSweep({ limit: 120 }); console.log(`[Scheduler] archive sweep: checked ${r.checked || 0}, archived ${r.archived || 0}, suggested ${r.suggested || 0}`); }
  catch (e) { console.error('[Scheduler] PR archive sweep failed:', e.message); }
});

// PR engagement nudges: weekly, Monday 05:00. Surfaces a fresh byline from each
// priority journalist (tier 1 / strong relationship) to warm up with a
// (human-approved) note. One Serper call each, staggered, no LLM in discovery.
cron.schedule('0 5 * * 1', async () => {
  console.log('[Scheduler] Running PR engagement discovery...');
  try { const r = await require('./prEngage').runDiscovery({ limit: 50 }); console.log(`[Scheduler] engagement: surfaced ${r.surfaced || 0} article(s)`); }
  catch (e) { console.error('[Scheduler] PR engagement discovery failed:', e.message); }
});

// SEO rank checks: the cron runs daily at 06:00, but each CLIENT has its own
// cadence (clients.rank_check_days, migration 188) and only its due keywords
// are checked. So an active client can be daily while a dormant one is
// monthly, instead of one global every-4-days that is wrong for both.
// Paired with depth 50 in checkRank.
cron.schedule('0 6 * * *', async () => {
  console.log('[Scheduler] Running SEO rank checks (per-client cadence)...');
  await runDailyRankChecks();
});

// Trending sounds: weekly on Mondays at 06:50.
//
// Until now there was no cron at all. The snapshot was only ever written
// when somebody pressed refresh, and the read ignores anything older than
// seven days, so a week after the last click the list simply read empty —
// which is what "trending sounds refreshed weekly?" was asking about.
//
// One global snapshot (client_id NULL), which is what the reader falls back
// to for every client, so this is one Apify actor run a week rather than one
// per client. Sounds trend over weeks, not hours.
cron.schedule('50 6 * * 1', async () => {
  try {
    const sounds = await require('./social').refreshTrendingSounds({ clientId: null, region: 'GB', limit: 25 });
    console.log(`[Scheduler] Trending sounds: ${sounds.length} cached for the week`);
  } catch (e) {
    console.error('[Scheduler] Trending sounds refresh failed:', e.message);
  }
});

// AI Overview tracking: weekly on Mondays at 06:30. Pay-per-call and AIO
// doesn't churn day-to-day, so weekly is enough to spot trend changes.
cron.schedule('30 6 * * 1', async () => {
  console.log('[Scheduler] Running weekly AI Overview check...');
  await runWeeklyAIOChecks();
});

// Backlinks snapshot sweep: every 3 days at 07:30. Phase E1 — walks every
// active client with a domain and PERSISTS a full backlinks snapshot
// (summary + top-1000 referring domains + top-100 anchors) stamped with a
// shared captured_at, so the Backlinks tab (E2) trends over time and the
// new/lost diff (E3) can compare consecutive cycles.
//
// Gated on DataForSEO availability — before 1 July 2026 the Backlinks API
// required a $100/mo commitment we don't hold, so pullBacklinksAllClients
// no-ops until isUnlocked() flips. Post-cutover it runs for real.
// Cadence: 3 days, all clients (~$0.06/client/cycle). Bump to */4 to trim
// ~25% of the DFS spend if credit usage runs hot.
cron.schedule('30 7 */3 * *', async () => {
  console.log('[Scheduler] Running backlinks snapshot sweep (every 3 days)…');
  try {
    const r = await require('./dfsBacklinks').pullBacklinksAllClients();
    if (r.skipped) console.log('[Backlinks] skipped — DataForSEO Backlinks not yet unlocked');
    else console.log(`[Backlinks] sweep done: ${r.ok}/${r.clients} clients snapshotted`);
  } catch (err) { console.error('[Backlinks] snapshot sweep failed:', err.message); }
});

// Usage snapshots: 02:00 daily. Polls each pay-per-use provider's
// balance/usage endpoint and writes a row to usage_snapshots so the
// Settings "Costs this month" panel has fresh numbers.
cron.schedule('0 2 * * *', async () => {
  console.log('[Scheduler] Polling provider usage…');
  try { await usageTracking.runAllPollers(); }
  catch (err) { console.error('[Usage] poll failed:', err.message); }
});

// Social engagement refresh: 07:00 daily. Pulls a fresh snapshot for
// every published post < 30 days old so the Winners panel and the
// "what's worked" prompt input stay current without per-request lag.
cron.schedule('0 7 * * *', async () => {
  console.log('[Scheduler] Refreshing social engagement…');
  await runSocialEngagementRefresh();
});

// Social autopilot publisher: every 5 minutes. Picks up any plan whose
// scheduled_at has passed and pushes it to its target platforms (Meta
// today, LinkedIn in Phase 4). Idempotent — re-runs just retry failed
// rows, completed ones are skipped.
cron.schedule('*/5 * * * *', async () => {
  try {
    const result = await socialPublisher.publishDuePlans();
    if (result.processed) {
      console.log(`[Autopilot] published ${result.ok}/${result.processed} due plans (failed: ${result.failed})`);
    }
  } catch (err) {
    console.error('[Autopilot] publishDuePlans failed:', err.message);
  }
});

// Social autopilot daily digest: 08:00. Rolls up yesterday's
// publications across every client into one email so the AM can scan
// successes + failures in one place without opening each plan.
cron.schedule('0 8 * * *', async () => {
  try {
    await runAutopilotDigest();
  } catch (err) {
    console.error('[Autopilot] digest failed:', err.message);
  }
});

// OAuth used-state cleanup: hourly. Removes nonce rows older than 1
// hour (well past the 30-min state lifetime) so the replay-protection
// table stays small. Without this, every OAuth start leaves a row
// behind forever.
cron.schedule('30 * * * *', async () => {
  try {
    const { rowCount } = await pool.query(
      `DELETE FROM oauth_used_states WHERE used_at < NOW() - INTERVAL '1 hour'`
    );
    if (rowCount) console.log(`[OAuth] cleaned ${rowCount} expired state nonces`);
  } catch (err) {
    console.error('[OAuth] state cleanup failed:', err.message);
  }
}, { scope: 'platform' } /* oauth_used_states is global: nonces are not anybody's data */);

// AI Visibility (AEO): Monday 05:00. Runs every active prompt across
// every supported engine for every client that has prompts configured.
// Builds a moving weekly share-of-voice trend per client without
// touching the AM's morning workflow.
cron.schedule('0 5 * * 1', async () => {
  try {
    const aiVisibility = require('./aiVisibility');
    const summary = await aiVisibility.runAllClients();
    console.log(`[AEO] weekly run across ${summary.length} clients`);
  } catch (err) {
    console.error('[AEO] weekly run failed:', err.message);
  }
});

// AI Visibility alerts: Monday 06:00, an hour after the weekly run lands.
// Compares this week's share of voice to last week's and flags drops or a
// competitor overtaking the brand — stored for the panel banner and emailed
// to the AM as a single digest.
cron.schedule('0 6 * * 1', async () => {
  try {
    const aiVisibilityAlerts = require('./aiVisibilityAlerts');
    const emailService = require('./emailService');
    const groups = await aiVisibilityAlerts.runAll();
    const total = groups.reduce((n, g) => n + g.alerts.length, 0);
    console.log(`[AEO-alerts] ${total} alert(s) across ${groups.length} client(s)`);
    if (groups.length) await emailService.sendVisibilityAlerts(groups).catch(e => console.error('[AEO-alerts] email failed:', e.message));
  } catch (err) {
    console.error('[AEO-alerts] weekly check failed:', err.message);
  }
});

// Competitor page diff: Sunday 06:30. Sibling to the social
// competitor scrape — walks every configured competitor_pages URL,
// fetches the HTML, extracts semantic blocks, stores a diff vs the
// previous snapshot. Cheap (HTTP fetch + cheerio parse, no third-
// party APIs). Surfaces 'Nike rewrote their hero this week' on the
// AM's Monday morning planner.
cron.schedule('30 6 * * 0', async () => {
  try {
    const competitorPages = require('./competitorPages');
    const summary = await competitorPages.scrapeAllClients();
    const changed = summary.filter(s => s.changed).length;
    console.log(`[CompetitorPages] weekly scrape: ${changed} pages changed across ${summary.length} watched`);
  } catch (err) {
    console.error('[CompetitorPages] weekly scrape failed:', err.message);
  }
});

// Competitor tracker: Sunday 06:00. For every client with at least
// one entry in social_competitors, ask Apify for their top recent
// reels and store them. Same rows are fed into next-batch generation
// alongside the brand's own Winners — so each Monday morning brainstorm
// is grounded in what the competitive set shipped over the last week.
cron.schedule('0 6 * * 0', async () => {
  try {
    const competitorTracker = require('./competitorTracker');
    const summary = await competitorTracker.scrapeAllClients();
    const total = summary.reduce((n, s) => n + s.posts, 0);
    console.log(`[Competitor] weekly scrape: ${total} posts across ${summary.length} clients`);
  } catch (err) {
    console.error('[Competitor] weekly scrape failed:', err.message);
  }
});

// Error digest: 09:00 daily. Rolls up the last 24h of error_log into
// one fingerprint-grouped email so the operator sees what broke
// without grepping logs. Skips silently when there are zero errors.
// Also prunes rows older than 30 days to bound table growth.
cron.schedule('0 9 * * *', async () => {
  try {
    const errorTracker = require('./errorTracker');
    const summary = await errorTracker.recentSummary({ hours: 24 });
    const to = String((await alertRecipient()) || '').split(/[,\n]/).map(s => s.trim()).filter(Boolean);
    if (to.length && summary.groups.length) {
      await emailService.sendErrorDigest({ to, hours: 24, summary });
    }
    const pruned = await errorTracker.prune({ olderThanDays: 30 });
    if (pruned) console.log(`[errors] pruned ${pruned} rows older than 30 days`);
  } catch (err) {
    console.error('[errors] digest failed:', err.message);
  }
}, { scope: 'platform' } /* error_log is global, and the digest goes to whoever runs the box */);

// Daily AI/API spend check: 08:15. Emails ALERT_EMAIL when yesterday's spend or
// month-to-date spend crosses a threshold, so a runaway feature (e.g. press
// follow-ups defaulting to Opus) is caught in a day rather than at month end.
// Thresholds via env: AI_DAILY_ALERT_USD (default 25), AI_MONTHLY_ALERT_USD
// (default 80% of the hard cap if one is set, else unset). Silent when under.
cron.schedule('15 8 * * *', async () => {
  try {
    const budget = require('./budget');
    const to = String((await alertRecipient()) || '').split(/[,\n]/).map(s => s.trim()).filter(Boolean);
    if (!to.length) return;

    const yesterday = await budget.dailySpendUsd(1);
    const monthToDate = await budget.monthlySpendUsd({ fresh: true });
    const cap = await budget.hardCapUsd();
    const dailyThreshold = parseFloat(process.env.AI_DAILY_ALERT_USD || '25');
    const monthlyThreshold = parseFloat(process.env.AI_MONTHLY_ALERT_USD || '') || (cap ? cap * 0.8 : null);

    const reasons = [];
    if (Number.isFinite(dailyThreshold) && yesterday > dailyThreshold) {
      reasons.push(`Yesterday's AI spend was $${yesterday.toFixed(2)} (over the $${dailyThreshold.toFixed(2)} daily alert).`);
    }
    if (monthlyThreshold && monthToDate > monthlyThreshold) {
      reasons.push(`Month-to-date AI spend is $${monthToDate.toFixed(2)}${cap ? ` — ${Math.round((monthToDate / cap) * 100)}% of the $${cap.toFixed(2)} cap` : ''} (over the $${monthlyThreshold.toFixed(2)} monthly alert).`);
    }
    if (!reasons.length) return; // under thresholds — stay quiet

    const features = await budget.topFeatures({ days: 7, limit: 6 });
    await emailService.sendSpendAlert({ to, reasons, yesterday, monthToDate, monthCap: cap, features });
    console.log(`[Scheduler] AI spend alert sent: yesterday $${yesterday.toFixed(2)}, MTD $${monthToDate.toFixed(2)}`);
  } catch (err) {
    console.error('[Scheduler] AI spend check failed:', err.message);
  }
});  /* TENANT-SCOPED, corrected 2 January 2027. The comment here used to say
        this polls OUR Anthropic billing with the admin key, and on that
        reasoning it was marked scope:'platform'. It does not: ANTHROPIC_ADMIN_KEY
        is read in usageTracking.js, nowhere near this. Every figure this job
        uses comes from budget.js reading api_cost_events, which is tenant-owned,
        so running it unscoped read ZERO ROWS under RLS and the spend alert
        could never fire. Measured as a plain role with no tenant set: $0 over
        0 rows, against $1.73 over 2 rows for the owning tenant. That was true
        under migration 275's client_id policy too, so the alert has been blind
        since enforcement was written, not since 284.
        It belongs per tenant anyway: each licensee brings their own keys and is
        billed by Anthropic directly, so each wants its own spend alert from its
        own ledger, to its own address. */

// Daily connector health check: 07:30 AM
cron.schedule('30 7 * * *', async () => {
  console.log('[Scheduler] Running connector health check...');
  await runConnectorHealthCheck();
});

// Video Studio disk retention: 03:15 daily. Deletes raw clips + finished
// masters older than the retention window (7 days) so large video files don't
// fill the app server's disk. Clears output_url for purged masters.
cron.schedule('15 3 * * *', async () => {
  try {
    const r = await require('./videoCleanup').runCleanup();
    if (r.clips || r.masters) console.log(`[video] retention sweep: removed ${r.clips} clip(s) + ${r.masters} master(s) older than ${r.retentionDays}d`);
    // Then the library, which is a claim that each of its rows exists. Files
    // go missing through paths that have nothing to do with it, so the two
    // run together rather than the library being told about each one.
    const a = await require('./assets').sweepMissingFiles();
    if (a.missing) {
      console.log(`[assets] archived ${a.missing} of ${a.checked} library row(s) whose file is gone: `
        + Object.entries(a.bySource).map(([k, n]) => `${k} ${n}`).join(', '));
    }
  } catch (err) {
    console.error('[video] retention sweep failed:', err.message);
  }
});

// Security audit: 02:30 daily. Runs the automated checklist (config + source
// scans, npm audit), stores a run for Settings → Security, and emails
// ALERT_EMAIL ONLY when a new actionable issue appears (or an all-clear when
// prior issues are resolved) — steady-state hardening warnings never re-send,
// so it stays signal not noise.
cron.schedule('30 2 * * *', async () => {
  try {
    const run = await require('./securityAudit').runDailyAudit();
    console.log(`[security] audit: ${run.pass_count} pass, ${run.warn_count} warn, ${run.fail_count} fail (${run.risk})`);
  } catch (err) {
    console.error('[security] audit failed:', err.message);
  }
}, { scope: 'platform' } /* audits the install itself; security_audit_runs is global */);

// Authority numbers for the month: 07:00 on the 1st.
//
// One hour before the monthly reports at 08:00 (see the cron near the top of
// this file). The sweep takes about two minutes for twelve clients, so the
// margin is wide, but the ordering is the point: move either time and the
// reports will run on last month's figures without saying so.
//
// This replaces the 48-hour reminder email, which existed to tell the account
// lead to go and type three figures by hand and sent one message per client:
// twelve identical emails at 08:00 on the same morning, because every client
// runs on day 1. Two of the three figures are now fetched (Moz DA, and
// referring domains from the DataForSEO snapshot that was already on disk)
// and the third, Semrush Authority Score, is retired as a duplicate of DA.
// With nothing left to type there is nothing to remind anyone about.
//
// Paced for the free Moz tier, so twelve clients take about two minutes.
//
// On the LAST evening of the month, not the morning of the 1st.
//
// It used to run at 07:00 on the 1st, one hour before the monthly reports go
// out at 08:00. That worked, and worked only by an hour of margin between two
// crons that know nothing about each other. Moz being slow, a rate limit, or
// a failure that morning would send every client's report with last month's
// domain authority and nobody would be told. Daniel, on the Authority
// screen: "does this fetch each month on the last day, ready for the report
// on the 1st? Can it." It can, and this is it.
//
// node-cron has no `L`, so it fires on each day that could be the last one
// and leaves unless tomorrow is the 1st. The check reads the date in
// PLATFORM_TZ rather than the server's own, because the cron fires on London
// time and a server on UTC is a different date for an hour of the year.
const { lastDayOfMonth } = require('../utils/monthEnd');
cron.schedule('0 22 28-31 * *', async () => {
  if (!lastDayOfMonth(PLATFORM_TZ)) return;
  console.log('[Scheduler] Filling SEO authority metrics for the month…');
  try {
    const r = await require('./seoAuthority').fillAllClients();
    console.log(`[Authority] ${r.filled_da}/${r.clients} DA, ${r.filled_rd}/${r.clients} referring domains`
      + (r.moz_configured ? '' : ' — Moz API not configured, DA skipped'));
  } catch (err) { console.error('[Authority] monthly fill failed:', err.message); }
});

async function runScheduledReports(reportType) {
  try {
    const { rows: clients } = await pool.query(
      'SELECT * FROM clients WHERE active = true'
    );

    const budget = require('./budget');
    for (const client of clients) {
      // Budget gate, per client. Report generation runs unattended and bills
      // Anthropic for the narrative and the strategist write-up. Stopping
      // between clients leaves the reports already produced intact; the rest
      // generate next month when the budget resets, or sooner if it is raised.
      if (await budget.taskCapReached('reporting')) {
        console.warn('[Scheduler] Scheduled reports stopped early — monthly budget for reporting reached');
        break;
      }
      const schedule = client.report_schedule || {};

      // For weekly: check if today matches configured day (default Monday)
      if (reportType === 'weekly') {
        const configuredDay = (schedule.weekly_day || 'monday').toLowerCase();
        const dayMap = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 };
        const today = new Date().getDay();
        if (dayMap[configuredDay] !== today) continue;
      }

      // For monthly: check monthly_day (default 1)
      if (reportType === 'monthly') {
        const configuredDay = schedule.monthly_day || 1;
        if (new Date().getDate() !== configuredDay) continue;
      }

      // Skip Goldfinger monthly (weekly only)
      if (reportType === 'monthly' && client.slug === 'goldfinger') continue;

      const { start, end } = getPeriodDates(reportType);

      // No recipients, no report. The recipients check used to live only in
      // sendReport, which runs after generateReport has already pulled every
      // connector, written a Claude narrative and rendered a PDF — so a client
      // with an empty report_recipients cost a full report every week and
      // received nothing. On 29 Oct 2026 that was 9 of 10 weekly reports.
      //
      // The row is still written, marked the same way sendReport would have
      // marked it, because the misconfiguration should stay visible on the
      // Reports page and in the Clients report count. A row is free; the
      // generation it now skips is not. Reports triggered by hand from the UI
      // do not come through here and are unaffected.
      const recipients = reportService.recipientsFor(client.report_recipients, reportType);
      if (!recipients.length) {
        console.warn(`[Scheduler] No ${reportType} recipients for ${client.name} — recording skipped_no_recipients without generating`);
        try {
          await pool.query(
            `INSERT INTO reports (client_id, report_type, period_start, period_end, status)
             VALUES ($1, $2, $3, $4, 'skipped_no_recipients')`,
            [client.id, reportType, start, end]
          );
        } catch (err) {
          console.error(`[Scheduler] Could not record skipped report for ${client.name}:`, err.message);
        }
        continue;
      }

      try {
        const { rows } = await pool.query(
          `INSERT INTO reports (client_id, report_type, period_start, period_end, status)
           VALUES ($1, $2, $3, $4, 'pending') RETURNING *`,
          [client.id, reportType, start, end]
        );

        console.log(`[Scheduler] Generating ${reportType} report for ${client.name} (${rows[0].id})`);
        await reportService.generateReport(rows[0].id);
      } catch (err) {
        console.error(`[Scheduler] Report failed for ${client.name}:`, err.message);
      }
    }
  } catch (err) {
    console.error('[Scheduler] Fatal error in runScheduledReports:', err.message);
  }
}

async function runDailyRankChecks() {
  try {
    // Only keywords whose client is due. A keyword with no history is always
    // due, so a newly added one is picked up on the next nightly run rather
    // than waiting out its client's cadence.
    const { rows: keywords } = await pool.query(
      `SELECT k.*, c.domain AS client_domain, c.rank_check_days
         FROM seo_keywords k
         JOIN clients c ON c.id = k.client_id
        WHERE k.active = true AND c.active = true
          AND c.rank_check_days > 0
          AND COALESCE(
                (SELECT MAX(h.checked_at) FROM seo_rank_history h WHERE h.keyword_id = k.id),
                DATE '1970-01-01'
              ) <= CURRENT_DATE - c.rank_check_days`
    );

    for (const kw of keywords) {
      try {
        const result = await dataForSEO.checkRank(kw, kw.client_domain);
        await pool.query(
          `INSERT INTO seo_rank_history (keyword_id, checked_at, position, url, serp_features)
           VALUES ($1, CURRENT_DATE, $2, $3, $4)
           ON CONFLICT (keyword_id, checked_at) DO UPDATE
             SET position = EXCLUDED.position, url = EXCLUDED.url, serp_features = EXCLUDED.serp_features`,
          [kw.id, result.position, result.url, JSON.stringify(result.serp_features || [])]
        );
      } catch (err) {
        console.error(`[SEO] Rank check failed for "${kw.keyword}":`, err.message);
      }
    }

    console.log(`[SEO] Rank checks complete for ${keywords.length} due keyword(s)`);
  } catch (err) {
    console.error('[SEO] Fatal error in runDailyRankChecks:', err.message);
  }
}

// Walk every active keyword once per week, query AIO for it, store the
// presence + brand-citation flags. Cheap enough at weekly cadence and
// gives a real trend rather than a snapshot.
async function runWeeklyAIOChecks() {
  try {
    // AI Overview due-ness is its own thing: measured against aio_history,
    // and never more often than weekly however active the client, because an
    // AI Overview does not churn day to day. A client set slower than weekly
    // keeps their own slower cadence; 0 pauses this as well.
    const { rows: keywords } = await pool.query(
      `SELECT k.*, c.domain AS client_domain, c.rank_check_days
         FROM seo_keywords k
         JOIN clients c ON c.id = k.client_id
        WHERE k.active = true AND c.active = true
          AND c.rank_check_days > 0
          AND COALESCE(
                (SELECT MAX(h.checked_at) FROM aio_history h WHERE h.keyword_id = k.id),
                DATE '1970-01-01'
              ) <= CURRENT_DATE - GREATEST(c.rank_check_days, 7)`
    );
    let ok = 0;
    for (const kw of keywords) {
      try {
        const result = await dataForSEO.checkAIOverview(kw, kw.client_domain);
        await pool.query(
          `INSERT INTO aio_history (keyword_id, checked_at, present, brand_cited, snippet)
           VALUES ($1, CURRENT_DATE, $2, $3, $4)
           ON CONFLICT (keyword_id, checked_at) DO UPDATE
             SET present = EXCLUDED.present, brand_cited = EXCLUDED.brand_cited, snippet = EXCLUDED.snippet`,
          [kw.id, result.present, result.brand_cited, result.snippet]
        );
        ok++;
      } catch (err) {
        console.error(`[AIO] Check failed for "${kw.keyword}":`, err.message);
      }
    }
    console.log(`[AIO] Weekly checks complete (${ok}/${keywords.length})`);
  } catch (err) {
    console.error('[AIO] Fatal error in runWeeklyAIOChecks:', err.message);
  }
}

async function runConnectorHealthCheck() {
  try {
    // Proactively re-check LinkedIn tokens — they expire after ~60 days
    // with no refresh, and we only learn from the publisher otherwise
    // (which fails noisily mid-publish). Flip status to 'expired' so the
    // generic alert below picks it up and the AM gets a reconnect prompt
    // before the next scheduled post.
    try {
      const linkedinConnector = require('../connectors/linkedin');
      const { rows: liRows } = await pool.query(
        `SELECT id, client_id, credentials FROM connectors
          WHERE connector_type = 'linkedin_organic' AND status = 'active'
            AND credentials IS NOT NULL AND credentials != '{}'`
      );
      for (const row of liRows) {
        try {
          const creds = decrypt(row.credentials);
          // Treat expires_at in the past as instant fail without an API
          // round-trip — the token's already dead.
          if (creds?.expires_at && Date.now() > creds.expires_at) {
            throw new Error('Token expired (60-day lifetime reached). Reconnect LinkedIn.');
          }
          await linkedinConnector.checkTokenValidity(creds);
        } catch (tokenErr) {
          await pool.query(
            `UPDATE connectors SET status = 'expired', error_message = $1 WHERE id = $2`,
            [tokenErr.message, row.id]
          );
        }
      }
    } catch (err) {
      console.error('[Scheduler] LinkedIn token check failed:', err.message);
    }

    const { rows } = await pool.query(
      `SELECT con.connector_type, con.status, con.error_message, con.store_label,
              cl.name as client_name
       FROM connectors con
       JOIN clients cl ON cl.id = con.client_id
       WHERE cl.active = true
         AND con.status IN ('error', 'expired', 'disconnected')
       ORDER BY cl.name, con.connector_type`
    );

    const issues = rows.map(r => ({
      clientName: r.client_name,
      connectorType: r.store_label ? `${r.connector_type} (${r.store_label})` : r.connector_type,
      status: r.status,
      errorMessage: r.error_message,
    }));

    // Platform-level infra: the stealth-fetch backends are shared scraping
    // fallbacks, not per-client connectors, so they aren't in the connectors
    // table. Ping each configured one and fold any outage into the same alert —
    // a dead solver silently degrades competitor/SERP/site-audit scraping.
    for (const svc of ['flaresolverr', 'camofox']) {
      try {
        const mod = require(`./${svc}`);
        if (await mod.isConfigured()) {
          const h = await mod.health();
          if (!h.ok) {
            issues.push({
              clientName: 'Platform',
              connectorType: `${svc} (stealth fetch)`,
              status: 'error',
              errorMessage: h.message,
            });
          }
        }
      } catch (svcErr) {
        console.error(`[Scheduler] ${svc} health check failed:`, svcErr.message);
      }
    }

    if (!issues.length) {
      console.log('[Scheduler] Connector health check: all connectors healthy.');
      return;
    }

    console.log(`[Scheduler] Connector health check: ${issues.length} issue(s) found. Sending alert.`);
    await emailService.sendConnectorHealthAlert(issues);
  } catch (err) {
    console.error('[Scheduler] Connector health check failed:', err.message);
  }
}


function getPeriodDates(reportType) {
  const now = new Date();
  if (reportType === 'monthly') {
    const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const end = new Date(now.getFullYear(), now.getMonth(), 0);
    return { start: toYmdLocal(start), end: toYmdLocal(end) };
  }
  // Weekly: previous Mon–Sun
  const day = now.getDay();
  const lastMonday = new Date(now);
  lastMonday.setDate(now.getDate() - ((day + 6) % 7) - 7);
  const lastSunday = new Date(lastMonday);
  lastSunday.setDate(lastMonday.getDate() + 6);
  return { start: toYmdLocal(lastMonday), end: toYmdLocal(lastSunday) };
}

// Outreach — send due campaign emails every 3 minutes, in batches of 100
// (~2,000/hr, shared across all active campaigns). Paced deliberately for
// email deliverability — SES can send far faster, but bursting a big list from
// one domain hurts inbox placement. Keep this batch size and the ETA constant
// in routes/press.js (OUTREACH_BATCH) in sync.
cron.schedule('*/3 * * * *', async () => {
  try { await runOutreachSends(); }
  catch (err) { console.error('Outreach send job failed:', err.message); }
});

// Outreach — poll the reply inbox every 15 minutes.
cron.schedule('*/15 * * * *', async () => {
  try { await outreachReplies.pollReplies(); }
  catch (err) { console.error('Outreach reply poll failed:', err.message); }
});

// Strategist — generate the weekly briefing for every active client every
// Monday at 07:00 so the account lead walks into a queue rather than a blank
// page. Each client runs serially to avoid bursting the Claude API rate limit.
//
// This used to generate a different document from the one the platform shows:
// strategistReport, the older ads-only write-up, while the Strategy tab showed
// the cross-PESO briefing. The panel claimed "emailed to you every Monday"
// about a document nothing emailed. One generator now, so what lands in the
// inbox is what you see on screen.
cron.schedule('0 7 * * 1', async () => {
  try {
    const { rows: clients } = await pool.query(
      `SELECT id, name, strategist_recipients FROM clients
        WHERE active = true
          AND strategist_active = true
          AND EXISTS (
            SELECT 1 FROM connectors c
             WHERE c.client_id = clients.id
               AND c.status = 'active'
          )`
    );
    const emailService = require('./emailService');
    const briefing = require('./strategist/briefing');
    const { taskListMarkdown } = require('./strategist/briefingExport');
    const platformUrl = process.env.PLATFORM_URL || '';
    const envRecipients = (process.env.STRATEGIST_RECIPIENTS || '').split(/[,\n]/).map(s => s.trim()).filter(Boolean);
    for (const cl of clients) {
      try {
        const briefingId = await briefing.generate({ clientId: cl.id, days: 7, trigger: 'weekly_cron' });
        const { rows: brows } = await pool.query(
          `SELECT period_start, period_end, synthesis FROM strategist_briefings WHERE id = $1`,
          [briefingId]
        );
        const b = brows[0] || {};
        // The queue, open items only. A ticked item is history and does not
        // belong in Monday's email; a crucial one leads.
        const { rows: actionRows } = await pool.query(
          `SELECT text, priority, first_raised_at FROM strategist_briefing_recommendations
            WHERE briefing_id = $1 AND done = false
            ORDER BY CASE WHEN priority = 'crucial' THEN 0 ELSE 1 END, position ASC`,
          [briefingId]
        );
        const recipients = (cl.strategist_recipients || '').split(/[,\n]/).map(s => s.trim()).filter(Boolean);
        const to = recipients.length ? recipients : envRecipients;
        if (!to.length) {
          console.warn(`[strategist] no recipients for ${cl.name} — set strategist_recipients on the client or STRATEGIST_RECIPIENTS env var`);
          continue;
        }
        const period = b.period_start && b.period_end ? `${b.period_start} – ${b.period_end}` : '';
        const reportUrl = platformUrl ? `${platformUrl}/clients/${cl.id}/dashboard/strategist` : null;
        await emailService.sendStrategistBriefing({
          to, clientName: cl.name, period,
          // The synthesis carries What changed and the queue. The queue is also
          // listed above it as the punchlist, so the mail reads the same way
          // the page does.
          markdown: b.synthesis || '_Briefing was generated but had no content._',
          recommendations: actionRows.map(a => {
            const days = a.first_raised_at
              ? Math.floor((Date.now() - new Date(a.first_raised_at).getTime()) / 86400000)
              : null;
            // Age past a week, in the email too: an item quietly in its third
            // week is exactly what a Monday email should be uncomfortable about.
            const age = days != null && days >= 7 ? ` (open ${days} days)` : '';
            return `${a.priority === 'crucial' ? '[Crucial] ' : ''}${a.text}${age}`;
          }),
          reportUrl,
        });
      } catch (err) {
        console.error(`[strategist] weekly generation/email failed for ${cl.name}:`, err.message);
      }
    }
  } catch (err) {
    console.error('[strategist] weekly job failed:', err.message);
  }
});

// Accounts reconciliation: Sunday 21:00. Pulls unreconciled bank lines from
// Xero, runs the rules engine, sends unknowns to Claude for classification,
// then auto-confirms high-confidence rule matches (>= 95%). Weekly is enough
// because the operator reviews the queue manually during the week; this is
// the safety net that keeps it from growing unbounded. Also runs the Drive
// invoice scanner after classification so new receipts match immediately.
cron.schedule('0 21 * * 0', async () => {
  try {
    const budget = require('./budget');
    if (await budget.taskCapReached('accounts')) {
      console.warn('[Accounts] reconciliation skipped — monthly budget reached');
      return;
    }
    const accounts = require('./accounts');
    const r = await accounts.reconcile.pullAndClassify({});
    console.log(`[Accounts] reconcile: ${r.queued} queued, ${r.ruleMatched} rule-matched, ${r.aiClassified} AI-classified`);
    const confirmed = await accounts.reconcile.autoConfirmHighConfidence(0.95);
    if (confirmed) console.log(`[Accounts] auto-confirmed ${confirmed} high-confidence items`);
    try {
      const scan = await accounts.driveScanner.scanAndMatch();
      if (scan.scanned) console.log(`[Accounts] Drive scan: ${scan.scanned} files, ${scan.matched} matched, ${scan.missing} missing`);
    } catch (driveErr) { console.warn('[Accounts] Drive scan skipped:', driveErr.message); }
    try {
      const emailScan = await accounts.emailScanner.scanInboxesForInvoices();
      if (emailScan.scannedMailboxes) console.log(`[Accounts] Email scan: ${emailScan.scannedMailboxes} mailboxes, ${emailScan.attachmentsFound} attachments, ${emailScan.matched} matched`);
    } catch (emailErr) { console.warn('[Accounts] Email scan skipped:', emailErr.message); }
    try {
      const inferred = await accounts.deadlines.inferFiledFromPayments();
      if (inferred.inferred) console.log(`[Accounts] Deadline inference: ${inferred.inferred} of ${inferred.checked} marked as filed`);
    } catch (dlErr) { console.warn('[Accounts] Deadline inference skipped:', dlErr.message); }
  } catch (e) { console.error('[Accounts] reconcile failed:', e.message); }
}, { feature: 'accounts' });

// Accounts pre-coding ran here, at Wednesday 20:00, and is DELETED.
//
// It wrote Spend Money transactions into the live Xero org for any supplier
// with five or more confirmed codings, inferring the amount from the last
// one it had seen. Over four runs on 11 and 18 and 25 November and 2
// December 2026 it created 236 transactions totalling GBP 78,407.20, each
// one approved on creation, none of them real. 59 records per run, the same
// 59 every week, because the job had no idempotency key and never checked
// whether it had already written them.
//
// It is deleted rather than commented out or guarded by a flag. A commented
// cron gets uncommented, and the version of this that was gated behind an
// environment variable, reconcile.writeBackToXero, is the proof: it survived
// precisely because the gate made it look handled. The write primitives in
// connectors/xero.js now refuse as well, so restoring this block would
// throw rather than post.
//
// What the operator actually wanted from it is pre-coding advice at the
// moment of reconciliation, which Xero does natively with Bank Rules and
// which has no API to create. Corbel's job is to say which rules are worth
// making. See docs/corbel/briefs/xero-write-freeze.md.

// Accounts weekly digest: Friday 07:30. Builds the digest and emails it.
// Lands at the end of the working week so anything flagged can be triaged
// before the weekend. Previously Monday; moved so the Sunday reconciliation
// results are fresh in the digest.
cron.schedule('30 7 * * 5', async () => {
  try {
    const accounts = require('./accounts');
    const r = await accounts.digest.buildAndSend();
    console.log(`[Accounts] weekly digest built: ${r.summary.reconciliation.confirmedThisWeek} confirmed, ${r.summary.invoices.missing} missing invoices, emailed: ${r.emailed}`);
  } catch (e) { console.error('[Accounts] weekly digest failed:', e.message); }
}, { feature: 'accounts' });

// Tax deadline alerts: weekday mornings. Emails a reminder when a filing or
// payment deadline falls within the next 14 days. Runs daily rather than
// weekly so a deadline that lands mid-week still gets a heads-up.
cron.schedule('15 8 * * 1-5', async () => {
  try {
    const accounts = require('./accounts');
    const r = await accounts.deadlines.sendAlerts(14);
    if (r.sent) console.log(`[Accounts] deadline alert: ${r.count} due, emailed ${r.to}`);
  } catch (e) { console.error('[Accounts] deadline alert failed:', e.message); }
}, { timezone: 'Europe/London', feature: 'accounts' });

// GTM Brain Phase 0 — weekly baseline snapshot of stale crucial items per
// client. Runs after the strategist briefing so the snapshot reflects the
// queue the briefing just wrote. Free (no LLM), fast (one query + inserts).
cron.schedule('15 7 * * 1', async () => {
  try {
    const r = await require('./strategist/baseline').captureBaseline({ log: (m) => console.log(m) });
    console.log(`[Scheduler] GTM baseline: ${r.clients} client(s) on ${r.date}`);
  } catch (e) { console.error('[Scheduler] GTM baseline failed:', e.message); }
});

// GTM Brain Phase 2 — daily outcome reader. Captures baselines for newly
// raised items with a metric ref, and reads outcomes for completed items
// whose measurement window has elapsed. No LLM; calls the same pillar
// gatherers the briefing uses, so the numbers match.
cron.schedule('30 3 * * *', async () => {
  try {
    const r = await require('./strategist/outcome').runDaily({ log: (m) => console.log(m) });
    if (r.baselines || r.outcomes) {
      console.log(`[Scheduler] GTM outcome: ${r.baselines} baseline(s), ${r.outcomes} outcome(s)`);
    }
  } catch (e) { console.error('[Scheduler] GTM outcome reader failed:', e.message); }
});

// GTM Brain Phase 4 — autonomy tick. Runs after the outcome reader so any
// newly written outcomes are available for auto-completion. No LLM; reads
// the track record and auto-completes items that improved for opted-in clients.
cron.schedule('0 4 * * *', async () => {
  try {
    const r = await require('./strategist/autonomy').runAuto({ log: (m) => console.log(m) });
    if (r.auto_completed) {
      console.log(`[Scheduler] GTM autonomy: ${r.auto_completed} auto-completed across ${r.clients} client(s)`);
    }
  } catch (e) { console.error('[Scheduler] GTM autonomy tick failed:', e.message); }
});

// Cross-PESO Strategist briefing — the whole-account briefing (Paid/Earned/
// Shared/Owned + synthesis) is generated ON DEMAND from Data → Strategist, not
// on a schedule. The weekly Monday cron was disabled to cut cost (each briefing
// is five Opus passes per client, and the auto-email wasn't being read). Re-enable
// by restoring the cron.schedule('10 7 * * 1', …) job from git history if a
// standing weekly briefing is wanted again. The manual "Generate" button is
// unchanged, so quality on demand is exactly the same.

// A row is claimed ('sending') for the few seconds it takes to render + hand off
// to SES. If the process dies in that window (deploy, crash, OOM) the row would
// otherwise sit in 'sending' forever — the crash-during-claim gap. Reclaim any
// 'sending' row that's been stuck well past a normal send (15 min) back to
// 'pending' so the next tick retries it. This is what makes a big send resumable
// across a restart rather than silently losing its tail.
const SEND_STALL_MINUTES = 15;
// How many times we'll try a single recipient before giving up. Covers a
// transient SES throttle / network blip / brief outage without hammering a
// genuinely dead address (those are caught earlier as hard bounces).
const MAX_SEND_ATTEMPTS = 4;

async function reapStalledSends() {
  // A stalled row that still has attempts left goes back to 'pending' to be
  // retried; one that's already used its attempts (a poison row that keeps
  // killing the worker mid-send) is failed terminally so it can't loop forever.
  const { rowCount: requeued } = await pool.query(
    `UPDATE outreach_sends
        SET status = 'pending',
            last_error = COALESCE(last_error, 'reclaimed after a stalled send (worker restart)')
      WHERE status = 'sending'
        AND claimed_at IS NOT NULL
        AND claimed_at < NOW() - make_interval(mins => $1)
        AND attempts < $2`,
    [SEND_STALL_MINUTES, MAX_SEND_ATTEMPTS]
  );
  const { rowCount: gaveUp } = await pool.query(
    `UPDATE outreach_sends
        SET status = 'failed',
            last_error = COALESCE(last_error, 'stalled repeatedly — gave up after max attempts')
      WHERE status = 'sending'
        AND claimed_at IS NOT NULL
        AND claimed_at < NOW() - make_interval(mins => $1)
        AND attempts >= $2`,
    [SEND_STALL_MINUTES, MAX_SEND_ATTEMPTS]
  );
  if (requeued) console.log(`[Outreach] reclaimed ${requeued} stalled send(s) back to the queue`);
  if (gaveUp) console.log(`[Outreach] gave up on ${gaveUp} repeatedly-stalled send(s)`);
}

async function runOutreachSends() {
  // Resurrect anything stranded mid-send before picking up new work.
  await reapStalledSends();

  const { rows: due } = await pool.query(
    `SELECT s.id AS send_id, s.contact_id, s.campaign_id, s.attempts,
            seq.subject, seq.body, COALESCE(seq.step_number, 1) AS step_number,
            con.id AS con_id, con.name, con.email, con.company,
            con.bounced_at, con.status AS contact_status,
            cam.client_id, cam.kind,
            cl.outreach_sending,
            m.unsubscribed_at,
            m.excluded_at,
            cc.stopped_at,
            -- Per-release exclusion. A campaign can have more than one release
            -- row in principle, so this asks "is this contact excluded by ANY
            -- release on this campaign" rather than picking one arbitrarily.
            EXISTS (
              SELECT 1 FROM outreach_press_releases pr
               WHERE pr.campaign_id = s.campaign_id
                 AND s.contact_id = ANY(pr.excluded_contacts)
            ) AS release_excluded,
            -- Country exclusions for this release. Enforced HERE, not only in the
            -- audience pickers, for the same reason do_not_contact had to be:
            -- filtering a state out of a selection query is not enforcement,
            -- because the state can change after the queue was built. A country
            -- resolved (or corrected) between queueing and dispatch is caught.
            -- An unresolved country is held back only when the operator chose
            -- 'hold' for this release; the default keeps reach.
            EXISTS (
              SELECT 1 FROM outreach_press_releases pr
               WHERE pr.campaign_id = s.campaign_id
                 AND COALESCE(array_length(pr.excluded_countries, 1), 0) > 0
                 AND CASE
                       WHEN con.country IS NULL THEN pr.unknown_country_policy = 'hold'
                       ELSE con.country = ANY(pr.excluded_countries)
                     END
            ) AS country_excluded
       FROM outreach_sends s
       JOIN outreach_sequences seq ON seq.id = s.sequence_id
       JOIN outreach_contacts con ON con.id = s.contact_id
       JOIN outreach_campaigns cam ON cam.id = s.campaign_id
       JOIN clients cl ON cl.id = cam.client_id
       LEFT JOIN outreach_contact_clients m
         ON m.contact_id = s.contact_id AND m.client_id = cam.client_id
       LEFT JOIN outreach_campaign_contacts cc
         ON cc.campaign_id = s.campaign_id AND cc.contact_id = s.contact_id
      WHERE s.status = 'pending'
        AND s.scheduled_at <= NOW()
        AND cam.status = 'active'
        -- Campaign-level "hold follow-ups": while followups_paused_at is set,
        -- only the first email (step 1) may go out; every follow-up waits.
        AND (COALESCE(seq.step_number, 1) = 1 OR cam.followups_paused_at IS NULL)
      ORDER BY s.scheduled_at
      LIMIT 100`
  );

  for (const row of due) {
    // Stop the sequence if the contact has been globally hard-bounced
    // since the queue was built — the email address is dead, every
    // future send to it would just deepen the bounce.
    if (row.bounced_at || row.contact_status === 'bounced') {
      await pool.query("UPDATE outreach_sends SET status = 'cancelled' WHERE id = $1", [row.send_id]);
      continue;
    }
    // Global do-not-contact. The audience pickers and both suppression
    // reports already treat this as suppressed, and three routes set it —
    // including the public unsubscribe link, which sets it AFTER a send is
    // queued. It was the one suppression state this gate did not re-check,
    // so an opt-out arriving between queueing and dispatch was ignored.
    if (row.contact_status === 'do_not_contact') {
      await pool.query("UPDATE outreach_sends SET status = 'cancelled' WHERE id = $1", [row.send_id]);
      continue;
    }
    // Stop the sequence if the contact has already replied to this campaign,
    // or has unsubscribed from this specific client since the queue was built.
    if (row.unsubscribed_at) {
      await pool.query("UPDATE outreach_sends SET status = 'cancelled' WHERE id = $1", [row.send_id]);
      continue;
    }
    // Permanently excluded from this client (migration 186). The client owns
    // the relationship with this journalist and handles them directly, so we
    // never send on that client's behalf. Other clients are unaffected.
    if (row.excluded_at) {
      await pool.query("UPDATE outreach_sends SET status = 'cancelled' WHERE id = $1", [row.send_id]);
      continue;
    }
    // Held back from this release only. Checked here as well as at queue time
    // so that excluding someone AFTER the send was queued still stops it —
    // which is the case the operator most needs, since the realisation that a
    // client is already talking to a journalist usually arrives late.
    if (row.release_excluded) {
      await pool.query("UPDATE outreach_sends SET status = 'cancelled' WHERE id = $1", [row.send_id]);
      continue;
    }
    // In a country this release excludes, or of unknown country on a release set
    // to hold unknowns. See services/contactCountry.js for how country is
    // derived and why an unresolved one is a real state rather than a blank.
    if (row.country_excluded) {
      await pool.query("UPDATE outreach_sends SET status = 'cancelled' WHERE id = $1", [row.send_id]);
      continue;
    }
    // Per-recipient STOP flag (the Mautic pattern): the AM marked "stop
    // follow-ups" for this journalist on this campaign. Durable — checked
    // before every send, so it blocks all remaining follow-ups even if a row
    // is re-queued later. They stay a contact; clearing stopped_at resumes.
    if (row.stopped_at) {
      await pool.query("UPDATE outreach_sends SET status = 'cancelled' WHERE id = $1", [row.send_id]);
      continue;
    }
    const { rows: replied } = await pool.query(
      'SELECT 1 FROM outreach_sends WHERE campaign_id = $1 AND contact_id = $2 AND replied_at IS NOT NULL LIMIT 1',
      [row.campaign_id, row.contact_id]
    );
    if (replied.length) {
      await pool.query("UPDATE outreach_sends SET status = 'cancelled' WHERE id = $1", [row.send_id]);
      continue;
    }
    // Global frequency cap: at most ONE email per recipient per rolling 24h,
    // across every campaign and channel (press releases, prospecting — anything
    // we send). If this contact already received an email from us in the last
    // 24h, hold THIS send for that person only, rescheduled to 24h after their
    // last email, rather than landing a second in their inbox. Only this
    // recipient is delayed; the rest of the campaign is unaffected — so a second
    // release to an overlapping list simply queues behind the first. (Daniel's
    // #4; supersedes the earlier press-only same-day gate.)
    const { rows: recent } = await pool.query(
      `SELECT MAX(sent_at) AS last_sent FROM outreach_sends
        WHERE contact_id = $1 AND status = 'sent'
          AND sent_at >= NOW() - interval '24 hours'`,
      [row.contact_id]
    );
    const lastSent = recent[0]?.last_sent;
    if (lastSent) {
      await pool.query(
        "UPDATE outreach_sends SET scheduled_at = $2::timestamptz + interval '24 hours' WHERE id = $1",
        [row.send_id, lastSent]
      );
      continue;
    }
    // Claim the row so overlapping runs can't double-send it. Stamp claimed_at
    // (for the stalled-send reaper) and count the attempt.
    const claim = await pool.query(
      "UPDATE outreach_sends SET status = 'sending', claimed_at = NOW(), attempts = attempts + 1 WHERE id = $1 AND status = 'pending'",
      [row.send_id]
    );
    if (claim.rowCount === 0) continue;
    try {
      const result = await outreachSender.sendOutreachEmail({
        send: { id: row.send_id, campaign_id: row.campaign_id },
        contact: { id: row.con_id, name: row.name, email: row.email, company: row.company },
        step: { subject: row.subject, body: row.body },
        sending: row.outreach_sending,
        clientId: row.client_id,
      });
      // Stash the SES message id so the SNS bounce webhook can map an
      // async bounce notification back to the originating send + contact.
      await pool.query(
        "UPDATE outreach_sends SET status = 'sent', sent_at = NOW(), last_error = NULL, provider_message_id = $2 WHERE id = $1",
        [row.send_id, result?.providerMessageId || null]
      );
      // Anchor this contact's follow-ups to when THEY got the first email, not
      // to the campaign launch date. A big blast is paced over hours/days and
      // people can be added after launch, so a follow-up dated from launch would
      // land too soon (or immediately) for anyone emailed later. When the first
      // email (step 1) actually goes out, (re)schedule each of this contact's
      // pending follow-ups to first_email_time + that step's delay_days. Keyed
      // off step 1 only, so later steps don't keep pushing the schedule out.
      if (Number(row.step_number) === 1) {
        await pool.query(
          `UPDATE outreach_sends os
              SET scheduled_at = NOW() + make_interval(days => seq.delay_days)
             FROM outreach_sequences seq
            WHERE seq.id = os.sequence_id
              AND os.campaign_id = $1 AND os.contact_id = $2
              AND os.status = 'pending'
              AND COALESCE(seq.step_number, 1) > 1`,
          [row.campaign_id, row.contact_id]
        );
      }
    } catch (err) {
      console.error(`Outreach send ${row.send_id} failed:`, err.message);
      const msg = String(err.message || '').slice(0, 500);
      // Attempts already counted this try at claim time.
      const triedSoFar = (row.attempts || 0) + 1;
      // "Send blocked: …" is our own deterministic gate (unverified/paused/
      // replied) — retrying can't change it, so fail it terminally. Everything
      // else (SES throttle, transport hiccup, timeout) gets a backed-off retry.
      const deterministic = /^Send blocked/i.test(msg);
      if (!deterministic && triedSoFar < MAX_SEND_ATTEMPTS) {
        const backoffMins = Math.min(60, 5 * Math.pow(2, triedSoFar - 1)); // 5, 10, 20, …
        await pool.query(
          `UPDATE outreach_sends
              SET status = 'pending', last_error = $2,
                  scheduled_at = NOW() + make_interval(mins => $3)
            WHERE id = $1`,
          [row.send_id, msg, backoffMins]
        );
      } else {
        await pool.query("UPDATE outreach_sends SET status = 'failed', last_error = $2 WHERE id = $1", [row.send_id, msg]);
      }
    }
  }
}

async function runSocialEngagementRefresh() {
  try {
    const { rows: posts } = await pool.query(
      `SELECT * FROM social_posts
       WHERE status = 'published' AND published_at IS NOT NULL
         AND published_at >= NOW() - INTERVAL '30 days'`
    );
    let ok = 0, skipped = 0;
    for (const post of posts) {
      try {
        const r = await social.refreshEngagement(post);
        if (r.ok) ok++; else skipped++;
      } catch (err) {
        console.error(`[Social] engagement refresh failed for post ${post.id}:`, err.message);
      }
    }
    console.log(`[Social] engagement refresh complete (${ok} updated, ${skipped} skipped, ${posts.length} total)`);
  } catch (err) {
    console.error('[Social] runSocialEngagementRefresh fatal:', err.message);
  }
}

// Roll up yesterday's autopilot publications across every active client
// into a single email. Yesterday = the 24h window ending at the cron
// time so daily 08:00 captures everything posted the previous calendar
// day in the platform's timezone.
async function runAutopilotDigest() {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const { rows } = await pool.query(
    `SELECT cl.id AS client_id, cl.name AS client_name,
            pub.platform, pub.status, pub.posted_url, pub.error_message,
            p.title AS plan_title
       FROM social_post_publications pub
       JOIN social_post_plans p ON p.id = pub.plan_id
       JOIN clients cl ON cl.id = pub.client_id
      WHERE cl.active = true
        AND pub.updated_at >= $1
        AND pub.status IN ('posted', 'failed')
      ORDER BY cl.name, pub.updated_at`,
    [since]
  );
  if (!rows.length) {
    console.log('[Autopilot] digest: nothing to report.');
    return;
  }
  const byClient = new Map();
  for (const r of rows) {
    if (!byClient.has(r.client_id)) {
      byClient.set(r.client_id, { clientName: r.client_name, posted: [], failed: [] });
    }
    const entry = byClient.get(r.client_id);
    const row = { platform: r.platform, title: r.plan_title, posted_url: r.posted_url, error_message: r.error_message };
    if (r.status === 'posted') entry.posted.push(row);
    else entry.failed.push(row);
  }
  const perClient = [...byClient.values()];
  const dateLabel = since.toLocaleDateString('en-GB', { dateStyle: 'medium' });
  const to = String((await alertRecipient()) || '').split(/[,\n]/).map(s => s.trim()).filter(Boolean);
  if (!to.length) {
    console.warn('[Autopilot] digest: ALERT_EMAIL not set — skipping send.');
    return;
  }
  await emailService.sendAutopilotDigest({ to, dateLabel, perClient });
  console.log(`[Autopilot] digest sent for ${perClient.length} clients.`);
}

module.exports = { runScheduledReports, runDailyRankChecks, runWeeklyAIOChecks, runSocialEngagementRefresh, runOutreachSends, runAutopilotDigest };
