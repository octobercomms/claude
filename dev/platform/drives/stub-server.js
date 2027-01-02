// Ids for reels created during a run, above the fixture rows.
let nextCompositionId = 100;

// Every verdict and re-render this run was asked for, in order.
const batchActions = [];
// The browser-drive stub.
//
// A fake Corbel backend on port 4599 serving the REAL built frontend out of
// frontend/dist, so a drive exercises the shipped bundle rather than a dev
// server. Every route answers a shape the real API answers, and several of
// them reproduce a specific bug that was once live, which is why some of the
// fixtures look odd: STUB_META_SPEND=0 is Falcon's zero-spend Meta account,
// STUB_SUBS=1 starts the subreddit list populated.
//
// Run it:   node dev/platform/drives/stub-server.js
// Build first:  cd dev/platform/frontend && npx vite build
//
// It imports the real adsCurrency resolver rather than a hand-written copy,
// so a drive checks the shipped rule and not a convenient version of it.
//
// See docs/corbel/browser-drives.md for why these exist and how to write one.

const http = require('http');
let LAST_SOCIAL_EXPORT = null;
let LAST_REPORT = null;
// The saved type scale, as two levels. Starts empty: nobody has overridden
// anything, which is the state a fresh install is in.
const TYPE_SCALE = { company: {}, user: {} };
// Time tracking stub state. `let`, not `const`: the drive starts, moves and
// stops a timer and deletes an entry, and a stub that cannot change cannot
// show what any of those do.
const freshTimeEntries = () => ([
  { id: 't1', entry_date: '2026-12-02', client_name: 'Falcon Enamelware', minutes: 90, note: 'Product page copy', source: 'manual' },
  { id: 't2', entry_date: '2026-12-01', client_name: 'Hillcroft Gardens', minutes: 45, note: null, source: 'timer' },
]);
let TIMER = null;
let TIME_ENTRIES = freshTimeEntries();
// The content autopilot: config, the moodboard, and what past runs did.
// Seeded as a client that has it switched on with a style already written, so
// the drive sees the populated screen rather than only the empty one.
const AUTOPILOT = {
  config: { client_id: 'c1', enabled: true, cadence: 'weekly', day_of_week: 1,
            posts_per_run: 2, with_image: true, last_run_at: '2026-11-24T07:10:00Z' },
  runs: [
    { id: 'r1', started_at: '2026-11-24T07:10:00Z', status: 'ok', detail: null, drafted: 2, pushed: 2 },
    { id: 'r2', started_at: '2026-11-17T07:10:00Z', status: 'skipped',
      detail: 'No planned topics left on the topic map. Add more in Organic → Topic map and the next run will pick them up.',
      drafted: 0, pushed: 0 },
  ],
  wordpress_ready: true,
  planned_topics: 6,
};
const IMAGE_STYLE = {
  style: { client_id: 'c1', notes: 'Two colours at most. Never show people.',
           style_brief: 'Flat editorial illustration built from large, calm shapes. A narrow palette: '
             + 'warm off-white ground, one deep ink tone, and a single ochre accent used sparingly. '
             + 'Edges are clean and slightly irregular, as though cut rather than drawn. Forms are '
             + 'reduced to their silhouette, with interior detail implied by one or two internal lines. '
             + 'Compositions are generous with negative space and sit off-centre. Light is even and '
             + 'unmodelled, with no cast shadows.\n\nAvoid: gradients, outlines of uniform weight, '
             + 'and any attempt at depth through perspective.',
           derived_at: '2026-11-25T11:02:00Z', anchor_id: 'sr1' },
  references: [
    { id: 'sr1', file_path: '/vite.svg', caption: 'cover-1.jpg', position: 0 },
    { id: 'sr2', file_path: '/vite.svg', caption: 'cover-2.jpg', position: 1 },
    { id: 'sr3', file_path: '/vite.svg', caption: 'spread.jpg', position: 2 },
  ],
};
// The stored subreddit list. Starts empty, which is the state the screen's
// first action exists for; STUB_SUBS=1 starts it populated.
let SUBS = process.env.STUB_SUBS === '1' ? [
  { id: 's1', name: 'GardeningUK', why: 'Where owners ask what a garden should cost.', focus: null, time_window: 'month', source: 'suggest', researched_at: null },
  { id: 's2', name: 'LandscapeArchitecture', why: 'Practitioners, not students.', focus: 'pricing', time_window: 'year', source: 'suggest', researched_at: '2026-10-20T10:00:00Z' },
] : [];
let SUBS_SUGGEST_CALLS = 0;
// The nine setup scans. `present` and `missing` are what the real catalogue
// computes; the drive checks the picker, so the state is set here.
const SCAN_CAT = () => ({
  client: { id: 'c1', name: 'Hillcroft Gardens', domain: 'hillcroftgardens.co.uk' },
  scans: [
    { key: 'competitors', label: 'Competitors', what: 'who this client is up against, saved to the competitor list', feature: 'competitor_suggest', needs: [], present: SCAN_RUN.has('competitors'), missing: [], missing_labels: [], wants_service_city: false },
    { key: 'subreddits', label: 'Subreddits', what: 'the subreddits where this client\'s buyers gather', feature: 'subreddit_suggest', needs: [], present: SCAN_RUN.has('subreddits'), missing: [], missing_labels: [], wants_service_city: false },
    { key: 'ai_seo', label: 'Starter keywords', what: 'keyword targets drawn from the brief and the website', feature: 'ai_seo_keywords', needs: ['domain'], present: SCAN_RUN.has('ai_seo'), missing: [], missing_labels: [], wants_service_city: false },
    { key: 'schema', label: 'Schema audit', what: 'every schema type on the site\'s pages, graded', feature: 'local_seo_schema_audit', needs: ['domain'], present: SCAN_RUN.has('schema'), missing: [], missing_labels: [], wants_service_city: false },
    { key: 'local_gap', label: 'Competition gap', what: 'the content and trust gaps against the competitor sites', feature: 'local_seo_competition_gap', needs: ['competitors'], present: SCAN_RUN.has('local_gap'), missing: ['competitors'], missing_labels: ['at least one competitor (tick Competitors too and it runs first)'], wants_service_city: false },
    { key: 'business_xray', label: 'Competitor X-ray', what: 'this site against the competitors, side by side', feature: 'local_seo_competitor_xray', needs: ['domain', 'competitors'], present: SCAN_RUN.has('business_xray'), missing: ['competitors'], missing_labels: ['at least one competitor (tick Competitors too and it runs first)'], wants_service_city: false },
    { key: 'keyword_sniper', label: 'Buyer-intent keywords', what: '20 high-intent local keywords for the service and city', feature: 'local_seo_buyer_intent', needs: ['service_city'], present: SCAN_RUN.has('keyword_sniper'), missing: ['service_city'], missing_labels: ['a service and a city'], wants_service_city: true },
    { key: 'gbp_playbook', label: 'GBP ranking playbook', what: 'the levers the local map pack rewards', feature: 'local_seo_ranking_playbook', needs: ['service_city'], present: SCAN_RUN.has('gbp_playbook'), missing: ['service_city'], missing_labels: ['a service and a city'], wants_service_city: true },
    { key: 'ranking_outliers', label: 'Ranking outliers', what: 'who ranks despite weak signals, and the one lever carrying them', feature: 'local_seo_ranking_outliers', needs: ['service_city'], present: SCAN_RUN.has('ranking_outliers'), missing: ['service_city'], missing_labels: ['a service and a city'], wants_service_city: true },
  ],
});
let SCAN_RUN = new Set();
let LAST_SCAN_POST = null;
const fs = require('fs');
const path = require('path');
// Resolved from this file, so the stub runs in any checkout rather than
// only in the container it was written in.
const DIST = path.join(__dirname, '..', 'frontend', 'dist');

// The Launch step's backfill: whether it has run in this process, and what
// it should answer. Switched at runtime through /api/stub/backfill-mode, so
// the three outcomes (all kept, none kept, some kept with more to go) can be
// driven against one stub instead of one stub per port.
let backfilled = false;
let backfillMode = process.env.STUB_BACKFILL || 'all';
// The real resolver, so the drive exercises the shipped rule rather than a
// hand-written copy of what I hope it returns.
const { summariseAdsCurrency } = require(path.join(__dirname, '..', 'backend', 'src', 'services', 'adsCurrency'));
// The real model list and feature groups, for the same reason: a drive that
// checks the Models screen should see the groups Corbel actually routes, not a
// convenient five. getMap() reads the database, so the saved routing is the
// one thing supplied here — empty, which is every feature on the default.
const aiModels = require(path.join(__dirname, '..', 'backend', 'src', 'services', 'aiModels'));

// Two Google accounts on different currencies (a UK + US setup, which is the
// ordinary case) and one Meta account in USD.
const GOOGLE_ADS = [
  { connector_id: 'g1', store_label: 'UK', data: { currency: 'GBP', results: [
    { campaign: { name: 'Brand UK' }, metrics: { costMicros: '1200000000', clicks: '900', conversions: 12, conversionsValue: 4800, impressions: '40000' } },
  ] } },
  { connector_id: 'g2', store_label: 'US', data: { currency: 'USD', results: [
    { campaign: { name: 'Brand US' }, metrics: { costMicros: '900000000', clicks: '600', conversions: 7, conversionsValue: 2800, impressions: '30000' } },
  ] } },
];
// STUB_META_SPEND=0 reproduces Falcon: a Meta account that is connected and
// spent nothing, which is the case that printed a "Combined" strip identical
// to the Google one.
const META_SPEND = process.env.STUB_META_SPEND != null ? process.env.STUB_META_SPEND : '250.00';
const META_ADS = [
  { connector_id: 'm1', store_label: 'US social', data: { currency: 'USD', data: [
    { campaign_name: 'Prospecting', spend: META_SPEND, impressions: '80000', clicks: '1200', action_values: [{ action_type: 'purchase', value: META_SPEND === '0' ? '0' : '1100' }] },
  ] } },
];

const C = [
  { id: 'c1', name: 'Oculi Mundi', slug: 'oculi-mundi', active: true },
  { id: 'c2', name: 'Hillcroft Gardens', slug: 'hillcroft-gardens', active: true },
  { id: 'c3', name: 'Falcon Interiors', slug: 'falcon-interiors', active: true },
  { id: 'c4', name: 'Old Retainer Ltd', slug: 'old-retainer', active: false },
];

// Shared → Measure. Shaped exactly as socialBaseline.rank() and
// getFrameworkBreakdown() return, so the drive exercises the real derivation
// rather than a convenient version of it: one heater on a cohort baseline,
// one on the wider account baseline, one post with no baseline at all, and
// frameworks on both sides of the band plus two that are too thin to read.
const WINNERS = [
  { id: 'w1', platform: 'instagram', kind: 'reel', hook: 'We costed three kitchens and published the invoices',
    is_heater: true, reach_multiple: 4.2, baseline_scope: 'cohort' },
  { id: 'w2', platform: 'linkedin', kind: 'post', hook: 'The quote you were given is not the price',
    is_heater: true, reach_multiple: 2.6, baseline_scope: 'account' },
  { id: 'w3', platform: 'instagram', kind: 'post', hook: 'A quiet one',
    is_heater: false, reach_multiple: null, baseline_scope: 'none' },
];
const FRAMEWORKS = [
  { framework: 'Teardown', avg_engagement_rate: 7.8, posts: 9 },
  { framework: 'Behind the scenes', avg_engagement_rate: 4.1, posts: 6 },
  { framework: 'Listicle', avg_engagement_rate: 1.2, posts: 5 },
  { framework: 'Quote card', avg_engagement_rate: 12.0, posts: 2 },
  { framework: '(unspecified)', avg_engagement_rate: 9.9, posts: 8 },
];

// The composition editor's fixtures, in files rather than inline, because a
// composition is a validated document and `backend/tests/drive-fixtures.test.js`
// runs them through the real model. A fixture nobody validates is how a drive
// ends up asserting against a shape the product would reject.
const COMPOSITION = require('./fixtures/composition.json');
const TRANSCRIPT = require('./fixtures/transcript.json');

const API = {
  // The agency login. A drive that wants the CLIENT one sets a `stubrole=client`
  // cookie and gets it from the handler below instead.
  //
  // A cookie rather than an env flag, deliberately: the CI step starts one
  // stub and loops over every drive, so an env flag would mean restarting it
  // between passes, and one drive could not then cover both roles. A cookie
  // is per page, so the same file can check what the agency sees and what a
  // client sees in one run.
  '/api/auth/me': { id: 'u1', username: 'daniel', role: 'admin' },
  // The tenants a platform admin can borrow. October is the admin's own, and
  // the band filters it out of the picker by home_organisation_id.
  '/api/platform/organisations': [
    { id: 'org-oct', name: 'October Communications', slug: 'october', is_active: true },
    { id: 'org-caro', name: 'Caro Communications', slug: 'caro', is_active: true },
  ],
  // Produce → Studio. Until these existed the editor rendered its empty state
  // in every drive, so nothing about the editor could be checked in a browser
  // and the critique had to intercept /api/compose/* in a script of its own.
  // Full rows, the way `services/compositions.js` returns them: the list
  // SELECT carries `data` and `transcripts`, and the editor opens list[0]
  // directly rather than fetching it again. A thin fixture here loads an
  // EMPTY composition and every assertion about the editor passes against
  // its empty state, which is how this was first written.
  '/api/compose/clients/c1/compositions': [
    {
      id: 1, client_id: 'c1', title: 'Atlas showroom reel',
      data: COMPOSITION, source_assets: {}, transcripts: TRANSCRIPT,
      // NOT in a batch, deliberately. This is the reel every other section
      // of every drive opens, and putting it in one quietly changed the
      // context thirty assertions were written against — Export stopped
      // being the primary, because in a batch the decision is the commit.
      // The batch reels are 2 and 3, opened by `?open=`.
      status: 'draft', batch_id: null, template_id: null,
      created_at: '2026-11-09T08:00:00Z', updated_at: '2026-11-09T09:00:00Z',
    },
    {
      id: 2, client_id: 'c1', title: 'Material study',
      data: { version: 1, size: { width: 1080, height: 1920 }, fps: 30, sources: {}, tracks: [] },
      source_assets: {}, transcripts: {},
      // In the batch, rendered and pending: the reel that can be approved.
      // The first version of this fixture had the batch claiming a
      // composition while that composition's own row said it had no batch —
      // real rows cannot disagree with each other, and a fixture that does
      // will pass a test the product would fail.
      status: 'draft', batch_id: 'vb1', template_id: null,
      created_at: '2026-11-08T16:00:00Z', updated_at: '2026-11-08T16:30:00Z',
    },
    {
      // In the batch, and its render FAILED: the reel that must be offered
      // "render again" rather than "approve", because the server refuses to
      // approve an item that has not finished rendering.
      id: 3, client_id: 'c1', title: 'Lookbook teaser',
      data: { version: 1, size: { width: 1080, height: 1920 }, fps: 30, sources: {}, tracks: [] },
      source_assets: {}, transcripts: {},
      status: 'draft', batch_id: 'vb1', template_id: null,
      created_at: '2026-11-07T10:00:00Z', updated_at: '2026-11-07T10:30:00Z',
    },
  ],
  // ── A video batch, and the review sheet's own shape ───────────────
  //
  // `services/compositionBatches.js` returns the batch with its items and a
  // roll-up. Items carry `idx`, `composition_id`, `verdict` and a derived
  // `state`, which is everything the Studio needs to know it is reel 2 of 4
  // and which of the others still want a human.
  //
  // Four items on purpose: one approved, one rendered and still pending
  // (the open reel), one pending whose render failed, and one blocked with
  // no composition at all. A stepper that only ever meets happy rows is a
  // stepper nobody has tested.
  '/api/compose/clients/c1/batches': [
    { id: 'vb1', client_id: 'c1', template_id: 'stills-montage', seed: 1,
      brief: 'Atlas Q4 showroom', estimate_usd: 2.4, item_count: 4,
      created_at: '2026-11-09T07:00:00Z', updated_at: '2026-11-09T09:00:00Z' },
  ],
  '/api/compose/batches/vb1': {
    id: 'vb1', client_id: 'c1', template_id: 'stills-montage', seed: 1,
    brief: 'Atlas Q4 showroom', estimate_usd: 2.4,
    created_at: '2026-11-09T07:00:00Z', updated_at: '2026-11-09T09:00:00Z',
    items: [
      { id: 'vi1', batch_id: 'vb1', idx: 0, ref: 'atlas-01', composition_id: 9,
        render_id: 'r1', problems: [], verdict: 'approved', verdict_note: null,
        verdict_at: '2026-11-09T09:10:00Z', title: 'Atlas entrance',
        render_status: 'done', render_progress: 100, state: 'rendered' },
      { id: 'vi2', batch_id: 'vb1', idx: 1, ref: 'atlas-02', composition_id: 2,
        render_id: 'r2', problems: [], verdict: 'pending', verdict_note: null,
        verdict_at: null, title: 'Material study',
        render_status: 'done', render_progress: 100, state: 'rendered' },
      { id: 'vi3', batch_id: 'vb1', idx: 2, ref: 'atlas-03', composition_id: 3,
        render_id: 'r3', problems: [], verdict: 'pending', verdict_note: null,
        verdict_at: null, title: 'Lookbook teaser',
        render_status: 'failed', render_progress: 0, state: 'failed' },
      { id: 'vi4', batch_id: 'vb1', idx: 3, ref: 'atlas-04', composition_id: null,
        render_id: null, problems: ['No photographs matched "atrium".'],
        verdict: 'pending', verdict_note: null, verdict_at: null, title: null,
        render_status: null, render_progress: 0, state: 'blocked' },
    ],
    summary: { total: 4, approved: 1, rejected: 0, pending: 3, blocked: 1, suspect: 1 },
  },

  '/api/compose/caption-templates': [
    { id: 'editorial-centre', name: 'Editorial, centred' },
    { id: 'creator-bold', name: 'Creator, bold' },
  ],
  '/api/compose/designs/c1': [],
  // loadAll() has no .catch on batches or competitors, so Promise.all rejects
  // and NOTHING on the page gets set — including the winners below, which is
  // why the decisions block showed its empty state while the stub was happily
  // serving data.
  '/api/social/clients/c1/batches': [
    { id: 'sb1', brief: 'Autumn planting', created_at: new Date().toISOString(), post_count: 2 },
  ],
  '/api/social/clients/c1/posts': [
    { id: 'sp1', batch_id: 'sb1', client_id: 'c1', position: 0, kind: 'post', platform: 'instagram',
      hook: 'The one bed rule', caption: 'Start with one bed, not the whole garden.',
      hashtags: ['gardendesign'], status: 'draft', image_urls: [] },
    { id: 'sp2', batch_id: 'sb1', client_id: 'c1', position: 1, kind: 'reel', platform: 'tiktok',
      hook: 'Autumn is the planting season', caption: 'Nobody believes this until the second spring.',
      hashtags: [], status: 'draft', image_urls: [] },
  ],
  '/api/social/clients/c1/competitors': { competitors: [] },
  // The recorded reel-check judgements, keyed by post. sp1 failed two and had
  // its words, sp2 was never transcribed so four are unjudged.
  '/api/social/clients/c1/reel-checks': { byPost: {
    sp1: {
      post_id: 'sp1', passed: 5, unknown: 0, total: 7, template: 'institution', duration_s: 34,
      checks: [
        { key: 'hook_timing', pass: true }, { key: 'hook_is_a_fact', pass: false },
        { key: 'stated_flatly', pass: true }, { key: 'captions', pass: true },
        { key: 'not_about_us', pass: false }, { key: 'one_idea', pass: true },
        { key: 'says_a_term_we_rank_for', pass: true },
      ],
    },
    sp2: {
      post_id: 'sp2', passed: 3, unknown: 4, total: 7, template: null, duration_s: 52,
      checks: [
        { key: 'hook_timing', pass: null }, { key: 'hook_is_a_fact', pass: null },
        { key: 'stated_flatly', pass: null }, { key: 'captions', pass: true },
        { key: 'not_about_us', pass: null }, { key: 'one_idea', pass: true },
        { key: 'says_a_term_we_rank_for', pass: true },
      ],
    },
  } },
  // The vault. STUB_HOOKS=1 serves a populated one; empty by default, which is
  // the case the worked examples exist for.
  '/api/social/clients/c1/hooks': process.env.STUB_HOOKS === '1' ? [
    { hook: 'The client asked for one room. We rebuilt the roof.', framework: 'PAS',
      platform: 'instagram', kind: 'post', best_reach: 41200, use_count: 3 },
    { hook: 'Three questions before you sign anything.', framework: 'AIDA',
      platform: 'linkedin', kind: 'post', best_reach: 8800, use_count: 1 },
  ] : [],
  '/api/social/clients/c1/winners': WINNERS,
  '/api/social/clients/c1/framework-breakdown': FRAMEWORKS,
  // Settings. Without these the page's own loader rejects unhandled, which
  // shows up as a page error in every drive that visits /settings for any
  // reason — it is the stub missing fixtures, not the page being broken.
  '/api/users': [{ id: 'u1', username: 'daniel', role: 'admin', client_id: null }],
  '/api/settings/platform-keys': { keys: [], categories: [] },
  // Which model runs each feature. The Models screen under Costs renders
  // this; the AI screen under Connections renders credentials and must not
  // render any of it.
  '/api/settings/ai-models': {
    models: aiModels.MODELS,
    default: aiModels.DEFAULT_MODEL,
    features: aiModels.FEATURES,
    map: {},
  },
  // The mailboxes Corbel reads. Three rows, one of each state the panel has to
  // tell apart: a Google mailbox with a grant, one still waiting for its
  // grant, and an old app-password mailbox.
  '/api/settings/inboxes': { inboxes: [
    { id: 'i1', label: 'press@', host: 'imap.gmail.com', port: 993,
      username: 'press@octobercomms.com', active: true, poll_replies: true, scan_ooo: true,
      known_senders_only: false, auth_type: 'google_oauth', has_oauth: true, has_password: false,
      oauth_email: 'press@octobercomms.com', oauth_connected_at: new Date().toISOString(),
      last_ok_at: new Date().toISOString(), last_error: null, matched: 41, unsubscribed: 3, ooo_queued: 7 },
    { id: 'i2', label: 'hello@', host: 'imap.gmail.com', port: 993,
      username: 'hello@octobercomms.com', active: true, poll_replies: true, scan_ooo: true,
      known_senders_only: false, auth_type: 'google_oauth', has_oauth: false, has_password: false,
      oauth_email: null, oauth_connected_at: null, last_ok_at: null,
      last_error: '"hello@" is set to use Google sign-in but has no grant stored. Connect it in Settings → Keys → Mailboxes.',
      matched: 0, unsubscribed: 0, ooo_queued: 0 },
    { id: 'i3', label: 'studio@', host: 'imap.fastmail.com', port: 993,
      username: 'studio@octobercomms.com', active: true, poll_replies: true, scan_ooo: false,
      known_senders_only: true, auth_type: 'password', has_oauth: false, has_password: true,
      oauth_email: null, oauth_connected_at: null, last_ok_at: new Date(Date.now() - 36e5).toISOString(),
      last_error: null, matched: 9, unsubscribed: 0, ooo_queued: 0 },
  ] },
  // ── Earned + Produce, enough to open one record of every searchable kind ──
  '/api/pr/clients/c1/media-lists': { items: [
    { id: 'ml1', name: 'Margate workshop', member_count: 2, last_run_at: '2026-11-14T10:00:00Z', source_text: 'A Margate studio opens its first public workshop.', source_url: '', release_id: null, mode: 'semantic' },
  ] },
  '/api/pr/media-lists/ml1': {
    id: 'ml1', name: 'Margate workshop', source_text: 'A Margate studio opens its first public workshop.',
    source_url: '', release_id: null, mode: 'semantic',
    // Anna was on the list last time; Tom and Imogen were not, so a re-run
    // has to mark those two as new and leave Anna unmarked. The fields match
    // what the members query returns, because opening a list has to render
    // without running the search again.
    members: [{
      contact_id: 'jm1', name: 'Anna Fitzgerald', rank: 1, fit: 90,
      email: 'anna@dezeen.com', verification_status: 'verified', outlet: 'Dezeen', tier: 1,
      reason: 'Covers UK practices opening public spaces.', snapshot_at: '2026-11-14T10:00:00Z',
    }],
  },
  '/api/press/releases/p1/segments': { segments: [{ id: 'seg1', name: 'Trade press' }] },
  '/api/pr/clients/c1/press-releases': { items: [
    { id: 'p1', title: 'Atlas launch coverage', status: 'draft', updated_at: new Date().toISOString() },
    { id: 'p2', title: 'Second release', status: 'draft', updated_at: new Date().toISOString() },
  ] },
  '/api/pr/clients/c1/editorial-log': { items: [
    { id: 'e1', story_title: 'Atlas in Wallpaper', status: 'published', status_label: 'Published',
      outlet: 'Wallpaper', journalist: 'Amy Frearson', country: 'UK', story_url: 'https://example.com/a',
      issue_date: '2026-09-01', request_date: null, notes_outcome: '', pitch_request: '' },
    { id: 'e2', story_title: 'Another story', status: 'published', status_label: 'Published',
      outlet: 'Dezeen', journalist: '', country: 'UK', story_url: '', issue_date: null,
      request_date: null, notes_outcome: '', pitch_request: '' },
  ] },
  '/api/pr/clients/c1/journalists': { items: [
    { id: 'j1', name: 'Amy Frearson', outlet: 'Dezeen', email: 'a@b.c' },
  ] },
  '/api/pr/clients/c1/warm-journalists': { items: [] },
  '/api/pr/clients/c1/journalist-suggestions': { items: [] },
  '/api/pr/clients/c1/thank-opportunities': { items: [] },
  '/api/pr/clients/c1/thank-settings': { thank_stage: 'off', stages: [], record: null },
  '/api/pr/clients/c1/searches': { items: [], serper_configured: true },
  '/api/pr/clients/c1/review-queue': { items: [] },
  '/api/pr/clients/c1/report-settings': {},
  '/api/pr/clients/c1/stats': {},
  // Owned → Fix. Two rows each, enough to measure the row actions.
  '/api/seo/clients/c1/quick-wins': { wins: [
    { id: 'w1', keyword: 'garden room planning', current_position: 12, previous_position: 15, trend: 3, effort_score: 2, target_url: 'https://example.com/a', intent: 'informational' },
    { id: 'w2', keyword: 'oak frame extension cost', current_position: 18, previous_position: 18, trend: 0, effort_score: 7, target_url: 'https://example.com/b', intent: 'commercial' },
  ] },
  '/api/seo/clients/c1/ctr-opportunities': { opportunities: [
    { id: 'o1', query: 'garden room planning', impressions: 4200, clicks: 44, ctr: 0.0105, expected_ctr: 0.041, missed_clicks: 128, position: 6.2, url: 'https://example.com/a' },
  ], days: 28, startDate: '2026-10-03', endDate: '2026-10-31' },
  // Campaign detail, enough for both halves of it to render.
  '/api/press/clients/c1/warm-config': { threshold: 2, enabled: true },
  '/api/press/clients/c1/sender': { from_name: 'October', from_email: 'pr@octobercomms.com', verified: true },
  '/api/press/audience': { contacts: [], tags: [] },
  '/api/press/journalists': { items: [] },
  // Four campaigns covering every state the list has to draw: mid-send,
  // paused, finished, and a draft with no campaign_id at all.
  '/api/press/clients/c1/releases': [
    { id: 'k1', campaign_id: 'k1', title: 'Atlas launch coverage', display_name: 'Atlas launch pitch',
      campaign_status: 'live', created_at: new Date().toISOString(),
      stat_sent: 12, stat_first_total: 40, stat_pending: 28, stat_opened: 5, stat_clicked: 2,
      stat_failed: 1, stat_eta_seconds: 900 },
    { id: 'k2', campaign_id: 'k2', title: 'Hillcroft spring planting',
      campaign_status: 'paused', created_at: new Date().toISOString(),
      stat_sent: 30, stat_first_total: 90, stat_pending: 60, stat_opened: 9, stat_clicked: 3, stat_failed: 0 },
    { id: 'k3', campaign_id: 'k3', title: 'Northgate Studio shingle house',
      campaign_status: 'live', created_at: new Date().toISOString(),
      stat_sent: 55, stat_first_total: 55, stat_pending: 0, stat_opened: 21, stat_clicked: 8, stat_failed: 0 },
    { id: 'k4', title: 'Untitled draft', created_at: new Date().toISOString() },
  ],
  '/api/outreach/contacts': [],
  '/api/transcripts': { items: [
    { id: 't1', title: 'Atlas walkthrough notes', status: 'ready', named: true, speakers: ['s0', 's1'] },
    { id: 't2', title: 'Another transcript', status: 'ready', named: true, speakers: ['s0'] },
  ] },
  '/api/recordings': [
    { id: 'v1', title: 'Atlas walkthrough', status: 'ready', created_at: new Date().toISOString(), duration_s: 61, view_count: 2, client_ids: ['c1'] },
    { id: 'v2', title: 'Another recording', status: 'ready', created_at: new Date().toISOString(), duration_s: 30, view_count: 0, client_ids: ['c1'] },
  ],
  '/api/clients/c1/assets': { assets: [
    { id: 'as1', title: 'Atlas hero still', kind: 'image', url: '/vite.svg', source: 'produce' },
    { id: 'as2', title: 'Another asset', kind: 'image', url: '/vite.svg', source: 'produce' },
  ], counts: {}, sources: ['produce'] },
  '/api/clients': C,
  '/api/dashboard': {
    clients: [
      { ...C[0], connectors: [{ type: 'ga4', status: 'active' }, { type: 'meta_ads', status: 'active' }], last_report: { id: 'r1', report_type: 'monthly', status: 'skipped_no_recipients', created_at: '2026-10-19' }, strategy: { template_name: 'Design-led DTC', done: 3, total: 5, pct: 60 } },
      { ...C[1], connectors: [{ type: 'ga4', status: 'active' }, { type: 'meta_ads', status: 'expired' }], last_report: null, strategy: { template_name: 'Local service growth', done: 5, total: 5, pct: 100 } },
      { ...C[2], connectors: [], last_report: null, strategy: null },
    ],
    alerts: { expired_meta_tokens: [{ id: 'x1', client_id: 'c2', client_name: 'Hillcroft Gardens', connector_type: 'meta_ads' }] },
    upcoming_reports: [],
    recent_reports: [
      { id: 'r1', client_id: 'c1', client_name: 'Oculi Mundi', report_type: 'monthly', status: 'sent', created_at: '2026-10-01', sent_at: '2026-10-02', period_start: '2026-09-01', period_end: '2026-09-30' },
    ],
    report_health: { sent: 1, skipped_no_recipients: 9, failed: 0, total: 10 },
    api_spend: { totals: { USD: 42.5 }, period_start: '2026-10-01' },
  },
  // Strategy templates, so the list-and-editor split on
  // Settings → Tools → Strategy templates can be driven.
  '/api/strategy/meta': {
    business_types: [{ value: 'ecommerce', label: 'E-commerce' }, { value: 'service', label: 'Service' }],
    lifecycle_stages: [{ value: 'launch', label: 'Launch' }, { value: 'growth', label: 'Growth' }],
  },
  '/api/strategy/templates': { templates: [
    { id: 'st1', name: 'Design-led DTC', business_type: 'ecommerce', lifecycle_stage: 'growth',
      summary: 'Build demand on craft, convert on clarity.', is_seed: true,
      phases: [{ title: 'Foundations', items: ['Audit the product pages', 'Fix the size guide'] }] },
    { id: 'st2', name: 'Local service growth', business_type: 'service', lifecycle_stage: 'launch',
      summary: 'Own the postcode before the category.', is_seed: false,
      phases: [{ title: 'Groundwork', items: ['Claim the GBP listing'] }] },
  ] },
  '/api/strategy/overview': { clients: [{ client_id: 'c1', client_name: 'Oculi Mundi', business_type: 'ecommerce', lifecycle_stage: 'growth', template_name: 'Design-led DTC', pct: 60, done: 3, total: 5 }] },
  // pitched_rds is the honest figure (a domain matching an outlet the
  // campaign emailed); new_rds is every domain the site gained in the window
  // and is context, not a result.
  '/api/press/attribution/leaderboard': { campaigns: [
    { press_release_id: 'p1', client_id: 'c1', client_name: 'Oculi Mundi', title: 'Atlas launch', new_rds: 7, dofollow_rds: 4, pitched_rds: 3, recipients: 90, rds_per_recipient: 0.08 },
    { press_release_id: 'p2', client_id: 'c1', client_name: 'Oculi Mundi', title: 'Second edition', new_rds: 2, dofollow_rds: 1, pitched_rds: 1, recipients: 30, rds_per_recipient: 0.03 },
  ] },
  '/api/settings/workspace-links': { projects: '', docs: '' },
  '/api/reports': [
    { id: 'r1', client_id: 'c1', client_name: 'Oculi Mundi', report_type: 'weekly', status: 'skipped_no_recipients', created_at: '2026-10-19', sent_at: null, period_start: '2026-10-12', period_end: '2026-10-18' },
    { id: 'r2', client_id: 'c2', client_name: 'Hillcroft Gardens', report_type: 'weekly', status: 'sent', created_at: '2026-10-19', sent_at: '2026-10-19', period_start: '2026-10-12', period_end: '2026-10-18' },
  { id: 'r3', client_id: 'c1', client_name: 'Oculi Mundi', report_type: 'monthly', status: 'failed', created_at: '2026-10-01', generated_at: '2026-10-01', period_start: '2026-09-01', period_end: '2026-09-30', error_log: 'GA4 token expired' },
  ],
  '/api/platform-keys': { keys: [], categories: [] },
  '/api/strategist/clients/c1/briefings': [
    { id: 'b1', period_start: '2026-10-22', period_end: '2026-10-29', status: 'completed', trigger: 'weekly_cron', generated_at: new Date().toISOString(), read_at: null },
    { id: 'b0', period_start: '2026-10-15', period_end: '2026-10-22', status: 'completed', trigger: 'weekly_cron', generated_at: new Date(Date.now() - 7*86400000).toISOString(), read_at: new Date().toISOString() },
  ],
  '/api/strategist/clients/c1/steer': [],
  // A second client with its own briefing, so switching between them can be
  // driven. c1's queue talks about enamelware; c2's about tours. Either
  // showing up under the other is the bug.
  '/api/clients/c2': { id: 'c2', name: 'Hillcroft Gardens', slug: 'hillcroft-gardens', active: true, report_recipients: { weekly: [], monthly: [] }, report_schedule: {}, report_sections: {} },
  '/api/strategist/clients/c2/steer': [],
  '/api/strategist/clients/c2/briefings': [
    { id: 'b2', period_start: '2026-10-22', period_end: '2026-10-29', status: 'completed', trigger: 'weekly_cron', generated_at: new Date().toISOString(), read_at: null },
  ],
  '/api/strategist/briefings/b2': {
    id: 'b2', client_id: 'c2', status: 'completed', period_start: '2026-10-22', period_end: '2026-10-29',
    generated_at: new Date().toISOString(),
    synthesis: '### What changed\n\n- Hillcroft is a different client entirely.',
    sections: [{ pillar: 'owned', label: 'Owned', ok: true, markdown: 'Hillcroft owned analysis.' }],
    recommendations: [
      { id: 'h1', pillar: 'owned', priority: 'crucial', position: 1, text: 'Replant the border beds', rationale: 'Hillcroft only.', done: false, first_raised_at: new Date().toISOString(), carried_from: null },
    ],
  },
  '/api/clients/c2/readiness': { score: { done: 1, total: 10 }, checks: [] },
  '/api/connectors/client/c2': [],
  '/api/connectors/client/c2/health': { total: 1, active: 1, errored: 0, expired: 0, worst: 'ok' },
  '/api/reports/client/c2': [],
  '/api/report-templates/client/c2': { weekly: null, monthly: null },
  '/api/strategy/clients/c2/strategy': { strategy: null },
  '/api/strategist/clients/c1/queue': { briefing_id: 'b1', generated_at: new Date().toISOString(), items: [
    { id: 'q1', pillar: 'paid',   priority: 'crucial', position: 1, text: 'Fix the Meta Pixel on Summer Sale', rationale: '4,360 clicks at zero conversions.', done: false, first_raised_at: new Date(Date.now() - 23*86400000).toISOString() },
    { id: 'q2', pillar: 'cross',  priority: 'crucial', position: 2, text: 'Get GA4 attributing revenue across all six stores', rationale: 'No baseline until we know which store earned it.', done: false, first_raised_at: new Date(Date.now() - 2*86400000).toISOString() },
    { id: 'q4', pillar: 'owned',  priority: 'nice',    position: 3, text: 'Refresh the three Atlas product pages', rationale: 'Organic fell 18% on those three.', done: false, first_raised_at: new Date(Date.now() - 9*86400000).toISOString() },
  ] },
  '/api/strategist/briefings/b1': {
    id: 'b1', client_id: 'c1', status: 'completed', period_start: '2026-10-22', period_end: '2026-10-29',
    generated_at: new Date().toISOString(),
    synthesis: '### What changed\n\n- The Meta Pixel is still dead; a third week of 4,360 clicks at zero conversions.\n- Google Ads data came back on the UK account on 24 Oct.\n\n### The queue\n\n- [CRUCIAL][A1] Fix the Meta Pixel on Summer Sale :: 4,360 clicks at zero conversions.\n- [NICE] Draft the retargeting plan :: ready for when conversions register.',
    sections: [
      { pillar: 'paid', label: 'Paid', ok: true, markdown: '### The state of play\nSpend held at £2,140 with a 3.5% CTR.' },
      { pillar: 'earned', label: 'Earned', ok: false, markdown: '' },
      { pillar: 'shared', label: 'Shared', ok: false, markdown: '' },
      { pillar: 'owned', label: 'Owned', ok: false, markdown: '' },
    ],
    recommendations: [
      { id: 'q1', pillar: 'paid', priority: 'crucial', position: 1, text: 'Fix the Meta Pixel on Summer Sale', rationale: '4,360 clicks at zero conversions is a tracking failure, not a performance result.', done: false, first_raised_at: new Date(Date.now() - 23*86400000).toISOString(), carried_from: 'old-1' },
      { id: 'q2', pillar: 'cross', priority: 'crucial', position: 2, text: 'Get GA4 attributing revenue across all six stores', rationale: 'Until we know which store earned the £140,967 there is no baseline.', done: false, first_raised_at: new Date(Date.now() - 2*86400000).toISOString(), carried_from: null },
      { id: 'q3', pillar: 'paid', priority: 'nice', position: 3, text: 'Draft the retargeting plan', rationale: 'Shovel-ready saves a month once tracking is live.', done: true, first_raised_at: new Date(Date.now() - 40*86400000).toISOString(), carried_from: null },
    ],
  },
  '/api/reports/client/c1': [
    { id: 'r1', report_type: 'weekly', status: 'sent', period_start: '2026-10-12', generated_at: '2026-10-19' },
    { id: 'r2', report_type: 'monthly', status: 'failed', period_start: '2026-09-01', generated_at: '2026-10-01', error_log: 'GA4 token expired' },
  ],
  '/api/report-templates/client/c1': { weekly: null, monthly: null },
  // The shape the page actually fetches: one call per type, { template }.
  // Six weekly sections and twenty monthly, so both the plain list and the
  // --long two-column split render.
  '/api/clients/c1/report-template/weekly': {
    template: { sections: Array.from({ length: 6 }, (_, i) => ({ id: 'w' + i, title: 'Revenue and orders ' + (i + 1), type: 'kpi' })) },
  },
  '/api/clients/c1/report-template/monthly': {
    template: { sections: Array.from({ length: 20 }, (_, i) => ({ id: 'm' + i, title: 'Channel performance ' + (i + 1), type: 'chart' })) },
  },
  '/api/clients/c1': { id: 'c1', name: 'Oculi Mundi', slug: 'oculi-mundi', active: true, report_recipients: { weekly: [], monthly: ['a@b.c'] }, report_schedule: {}, report_sections: {}, briefing_field: '', domain: 'oculimundi.com' },
  // Worked examples: c1 has Paid only, c3 has none. STUB_WE_FAIL makes one
  // pillar fail, which is the case the panel must report rather than swallow.
  '/api/clients/c1/worked-examples': { missing: 3, results: [
    { pillar: 'paid', label: 'Paid', what: 'a batch of ad concepts', present: true, id: 'ba1' },
    { pillar: 'shared', label: 'Shared', what: 'a batch of social posts', present: false, id: null },
    { pillar: 'owned', label: 'Owned', what: 'a drafted article', present: false, id: null },
    { pillar: 'earned', label: 'Earned', what: 'a drafted press release', present: false, id: null },
  ] },
  '/api/clients/c3/worked-examples': { missing: 4, results: [
    { pillar: 'paid', label: 'Paid', what: 'a batch of ad concepts', present: false, id: null },
    { pillar: 'shared', label: 'Shared', what: 'a batch of social posts', present: false, id: null },
    { pillar: 'owned', label: 'Owned', what: 'a drafted article', present: false, id: null },
    { pillar: 'earned', label: 'Earned', what: 'a drafted press release', present: false, id: null },
  ] },
  '/api/clients/c2/worked-examples': { missing: 0, results: [
    { pillar: 'paid', label: 'Paid', what: 'a batch of ad concepts', present: true, id: 'ba2' },
    { pillar: 'shared', label: 'Shared', what: 'a batch of social posts', present: true, id: 'sb1' },
    { pillar: 'owned', label: 'Owned', what: 'a drafted article', present: true, id: 'cd1' },
    { pillar: 'earned', label: 'Earned', what: 'a drafted press release', present: true, id: 'pr1' },
  ] },
  '/api/rankings/keywords': [],
  '/api/rankings/tags/c1': [],
  '/api/rankings/history/c1': [],
  '/api/clients/c1/suite-progress/owned_search': { steps: [], pct: 0 },
  // Authority metrics: a fetched month and an older hand-typed one, so the
  // provenance labels can be read off the page.
  '/api/rankings/seo-metrics/c1': [
    { id: 'm1', client_id: 'c1', month: '2026-10-01', moz_da: 48, authority_score: null, referring_domains: 1321,
      notes: null, moz_da_source: 'moz', referring_domains_source: 'dataforseo', sources_filled_at: '2026-10-01T07:00:00Z' },
    { id: 'm2', client_id: 'c1', month: '2026-09-01', moz_da: 47, authority_score: 36, referring_domains: 1293,
      notes: 'Migration month', moz_da_source: 'manual', referring_domains_source: 'manual', sources_filled_at: null },
  ],
  '/api/clients/c1/readiness': { score: { done: 3, total: 10 }, checks: [] },
  '/api/connectors/client/c1': [],
  '/api/connectors/client/c1/ads-data': {
    google_ads: GOOGLE_ADS, meta_ads: META_ADS, days: 30, startDate: '2026-09-29', endDate: '2026-10-29',
    currency: summariseAdsCurrency(process.env.STUB_CLIENT_CURRENCY || null, GOOGLE_ADS, META_ADS),
  },
  // ── Paid → Build ────────────────────────────────────────────────────
  // c1 and c2 both populated, and deliberately with different creative, so a
  // client switch that keeps the old selection is visible rather than
  // plausible.
  '/api/ad-creatives/clients/c1/batches': [
    { id: 'ba1', client_id: 'c1', brief: 'Autumn enamelware, trade buyers', platform: 'meta', is_example: false, creative_count: 2, created_at: '2026-10-20T09:00:00Z' },
  ],
  '/api/ad-creatives/clients/c2/batches': [
    { id: 'ba2', client_id: 'c2', brief: 'Spring planting service', platform: 'google', is_example: false, creative_count: 1, created_at: '2026-10-21T09:00:00Z' },
  ],
  '/api/ad-creatives/clients/c1/creatives': [
    // Two concepts: one carrying the framework_rationale the generator has
    // always written and the UI never showed, one without, so the tooltip is
    // exercised on both paths.
    { id: 'cr1', client_id: 'c1', batch_id: 'ba1', headline: 'Enamel bowls built to outlive you',
      body: 'Vitreous enamel over heavy-gauge steel. The ones in our studio kitchen are from 2009.',
      cta: 'Shop the range', angle: 'Longevity', framework: 'PAS',
      framework_rationale: 'Trade buyers replace cheap enamelware twice a year, so the pain is already felt.',
      visual_concept: 'Chipped supermarket bowl beside an unmarked one of ours, same age, on a steel bench.',
      notes: '', show_to_client: true, images: [{ id: 'im1',
        // STUB_KEPT=1 makes this asset one that lives on the platform, so the
        // Launch step's "keep a copy" card has nothing left to offer. Default
        // is the provider-link shape, which is what other drives assert on.
        // The backfill endpoint below flips it at runtime, so a drive can see
        // the card disappear after the run rather than only after a reload.
        get url() { return (process.env.STUB_KEPT === '1' || backfilled) ? '/api/brand/file/c1/im1.png' : '/vite.svg'; },
        get source_url() { return (process.env.STUB_KEPT === '1' || backfilled) ? 'https://cdn.ideogram.ai/im1.png' : null; },
        get stored_bytes() { return (process.env.STUB_KEPT === '1' || backfilled) ? 184320 : null; },
        aspect_ratio: '1:1', media_type: 'image' }] },
    { id: 'cr2', client_id: 'c1', batch_id: 'ba1', headline: 'Four hundred kitchens specified it',
      body: 'Hospitality groups from Margate to Glasgow.', cta: 'See the spec sheet',
      angle: 'Credibility', framework: 'Social Proof', framework_rationale: null,
      visual_concept: 'Grid of venue photos, logo-free.', notes: '', show_to_client: true, images: [] },
  ],
  '/api/ad-creatives/clients/c2/creatives': [
    { id: 'cr9', client_id: 'c2', batch_id: 'ba2', headline: 'Borders planted before the frost', angle: 'Seasonal', images: [] },
  ],
  '/api/ad-creatives/clients/c1/library': [
    { id: 'im1', url: '/vite.svg', provider: 'ideogram', aspect_ratio: '1:1', media_type: 'image', created_at: '2026-10-20T10:00:00Z', creative_id: 'cr1', headline: 'Enamel bowls built to outlive you', batch_id: 'ba1', platform: 'meta', is_example: false },
    { id: 'im2', url: '/vite.svg', provider: 'ideogram', aspect_ratio: '9:16', media_type: 'image', created_at: '2026-10-20T10:01:00Z', creative_id: 'cr1', headline: 'Enamel bowls built to outlive you', batch_id: 'ba1', platform: 'meta', is_example: false },
  ],
  '/api/ad-creatives/clients/c2/library': [
    { id: 'im9', url: '/vite.svg', provider: 'ideogram', aspect_ratio: '4:5', media_type: 'image', created_at: '2026-10-21T10:00:00Z', creative_id: 'cr9', headline: 'Borders planted before the frost', batch_id: 'ba2', platform: 'google', is_example: false },
  ],
  '/api/ad-creatives/clients/c1/ad-sizes': { groups: [{ family: 'Meta', sizes: [{ key: 'meta_1_1', w: 1080, h: 1080 }, { key: 'meta_9_16', w: 1080, h: 1920 }] }], prices: { expand: 0.05, upscale: 0.03 } },
  '/api/ad-creatives/clients/c2/ad-sizes': { groups: [{ family: 'Meta', sizes: [{ key: 'meta_1_1', w: 1080, h: 1080 }] }], prices: { expand: 0.05, upscale: 0.03 } },
  '/api/ad-creatives/clients/c1/resize-batches': [],
  '/api/ad-creatives/clients/c2/resize-batches': [],
  '/api/brand/clients/c1/assets': [{ id: 'a1', kind: 'logo', url: '/vite.svg' }],
  '/api/brand/clients/c2/assets': [],
  '/api/competitor-ads/clients/c1': { configured: true, runs: [
    { id: 'ru1', query: 'rival.com', region: 'GB', ad_count: 24, created_at: '2026-10-22T09:00:00Z',
      analysis: { overview: 'They are leaning hard on free delivery.', angles: ['Free delivery over £50'], longest_running: ['The guarantee ad, 14 months'], counter_ideas: ['Lead on the repair service'] },
      ads: [{ text: 'Free delivery on everything', format: 'image', target_domain: 'rival.com' }] },
  ] },
  // c3 is the untouched client: connectors, no briefs. It is the only way to
  // drive the no-brief empty state, which is the thing the account lead
  // called confusing.
  '/api/clients/c3': { id: 'c3', name: 'Falcon Interiors', slug: 'falcon-interiors', active: true, report_recipients: { weekly: [], monthly: [] }, report_schedule: {}, report_sections: {}, briefing_field: '', domain: 'falcon.example' },
  '/api/clients/c3/readiness': { score: { done: 0, total: 10 }, checks: [] },
  '/api/connectors/client/c3': [],
  '/api/connectors/client/c3/health': { total: 0, active: 0, errored: 0, expired: 0, worst: 'none' },
  '/api/connectors/client/c3/ads-data': { google_ads: [], meta_ads: [], days: 30, startDate: '2026-09-29', endDate: '2026-10-29', currency: summariseAdsCurrency(null, [], []) },
  '/api/ad-creatives/clients/c3/batches': [],
  '/api/ad-creatives/clients/c3/creatives': [],
  '/api/ad-creatives/clients/c3/library': [],
  '/api/ad-creatives/clients/c3/ad-sizes': { groups: [], prices: { expand: 0.05, upscale: 0.03 } },
  '/api/ad-creatives/clients/c3/resize-batches': [],
  '/api/brand/clients/c3/assets': [],
  '/api/competitor-ads/clients/c3': { configured: true, runs: [] },
  '/api/funnel/clients/c3/icp': { icp: null },
  '/api/audiences/clients/c3/segments': [],
  '/api/audiences/clients/c3/postcode-distribution': { postcodes: [], total_orders: 0, total_revenue: 0, source: null, currency: null, currency_note: null, from_cache: false },
  '/api/competitor-ads/clients/c2': { configured: true, runs: [] },
  '/api/funnel/clients/c1/icp': { icp: null },
  '/api/funnel/clients/c2/icp': { icp: null },
  '/api/audiences/clients/c2/postcode-distribution': { postcodes: [], total_orders: 0, total_revenue: 0, source: null, currency: null, currency_note: null, from_cache: false },
  '/api/audiences/clients/c2/segments': [],
  '/api/clients/c2/readiness': { score: { done: 1, total: 10 }, checks: [] },
  '/api/connectors/client/c2': [],
  '/api/connectors/client/c2/health': { total: 1, active: 1, errored: 0, expired: 0, worst: 'ok' },
  '/api/audiences/clients/c1/segments': [
    { id: 'sg1', name: 'High-value SW postcodes', description: 'Top decile by revenue.', source: 'postcode', estimated_reach: 1840 },
    { id: 'sg2', name: 'Trade buyer list', description: 'Uploaded 14 Oct.', source: 'customer_list', estimated_reach: 612 },
  ],
  '/api/audiences/clients/c1/postcode-distribution': {
    postcodes: [
      { postcode_district: 'SW3', customer_count: 40, order_count: 61, revenue: 18400 },
      { postcode_district: 'NW3', customer_count: 22, order_count: 30, revenue: 9100 },
    ],
    total_orders: 91, total_revenue: 27500, source: 'shopify',
    computed_at: new Date().toISOString(),
    currency: process.env.STUB_POSTCODE_CURRENCY === 'none' ? null : (process.env.STUB_POSTCODE_CURRENCY || 'USD'),
    currency_note: null,
    from_cache: false,
  },
  '/api/clients/c2': { id: 'c2', name: 'Hillcroft Gardens', slug: 'hillcroft-gardens', active: true, report_recipients: { weekly: [], monthly: [] }, report_schedule: {}, report_sections: {}, briefing_field: '', domain: 'hillcroftgardens.co.uk' },
  '/api/connectors/client/c2/ads-data': {
    google_ads: [], meta_ads: [], days: 30, startDate: '2026-09-29', endDate: '2026-10-29',
    currency: summariseAdsCurrency(null, [], []),
  },
  '/api/connectors/client/c1/health': { total: 4, active: 3, errored: 0, expired: 0, worst: 'partial' },
  // An UNTAILORED plan: a playbook assigned, no profile, and not one item
  // with its own `how`. That is the state every new client starts in, and the
  // state in which the plan used to be forty bare lines.
  '/api/strategy/clients/c1/strategy': { strategy: {
    template_name: 'Retail · Growth',
    summary: 'SOSTAC plan to scale profitably: expand winning channels, raise AOV and repeat rate.',
    profile: null,
    progress: { done: 0, total: 15 },
    phases: [
      { title: 'Situation Analysis', items: [
        { id: 's1', text: 'Review channel performance + unit economics to date', done: false, note: '', how: [] },
        { id: 's2', text: 'Identify winning creatives, audiences & SKUs', done: false, note: '', how: [] },
        { id: 's3', text: 'Map the gaps competitors are exploiting', done: false, note: '', how: [] },
      ] },
      { title: 'Objectives', items: [
        { id: 'o1', text: 'Set growth targets: revenue, ROAS, repeat rate, LTV', done: false, note: '', how: [] },
        { id: 'o2', text: 'Define an AOV uplift target', done: false, note: '', how: [] },
        { id: 'o3', text: 'Set a new-customer vs returning revenue split', done: false, note: '', how: [] },
      ] },
      { title: 'Strategy', items: [
        { id: 't1', text: 'Decide which channels to scale + the second channel', done: false, note: '', how: [] },
        { id: 't2', text: 'Retention strategy: lifecycle flows + loyalty', done: false, note: '', how: [] },
      ] },
      { title: 'Tactics', items: [
        { id: 'c1', text: 'Scale winning paid campaigns; systematise weekly creative tests', done: false, note: '', how: [] },
        { id: 'c2', text: 'Stand up SEO/content for high-intent terms', done: false, note: '', how: [] },
      ] },
      { title: 'Action', items: [
        { id: 'a1', text: 'Resource the content + creative pipeline', done: false, note: '', how: [] },
        { id: 'a2', text: 'Schedule promos against the calendar', done: false, note: '', how: [] },
      ] },
      { title: 'Control', items: [
        { id: 'n1', text: 'Weekly KPI review: CAC, ROAS, repeat rate, LTV:CAC', done: false, note: '', how: [] },
        { id: 'n2', text: 'Kill underperformers; reinvest in winners', done: false, note: '', how: [] },
      ] },
    ],
  } },
  '/api/sales-traffic/c1': { kpis: { revenue: 48210, orders: 183, aov: 263, sessions: 9120, users: 7430, conversionRate: 2.01 },
    salesTrend: [{date:'2026-10-01',revenue:1200,orders:5},{date:'2026-10-08',revenue:2100,orders:9},{date:'2026-10-15',revenue:1700,orders:7}],
    trafficTrend: [{date:'2026-10-01',sessions:300,users:240},{date:'2026-10-08',sessions:410,users:330},{date:'2026-10-15',sessions:380,users:300}],
    channels: [{channel:'Organic Search',sessions:4200},{channel:'Direct',sessions:2600},{channel:'Paid',sessions:1400}],
    ecom: { netRevenue: 46000, refundRate: 4.6, refunds: 2210, refundedOrders: 8, discountRate: 11.2, discounts: 5400, newCustomerOrders: 120, returningCustomerOrders: 63, topProducts: [{title:'Atlas Globe',units:40,revenue:12000}] },
    pillars: {
      paid:     { sessions: 2000, orders: 50, revenue: 15000, share: { sessions: 20, orders: 25, revenue: 26.5 }, channels: [
        { channel: 'Paid Search', sessions: 1500, orders: 40, revenue: 12000 },
        { channel: 'Paid Social', sessions: 500, orders: 10, revenue: 3000 } ] },
      owned:    { sessions: 4000, orders: 80, revenue: 20000, share: { sessions: 40, orders: 40, revenue: 35.3 }, channels: [
        { channel: 'Organic Search', sessions: 4000, orders: 80, revenue: 20000 } ] },
      shared:   { sessions: 600, orders: 5, revenue: 1200, share: { sessions: 6, orders: 2.5, revenue: 2.1 }, channels: [
        { channel: 'Organic Social', sessions: 600, orders: 5, revenue: 1200 } ] },
      earned:   { sessions: 400, orders: 8, revenue: 2400, share: { sessions: 4, orders: 4, revenue: 4.2 }, channels: [
        { channel: 'Referral', sessions: 400, orders: 8, revenue: 2400 } ] },
      unmapped: { sessions: 3000, orders: 60, revenue: 18000, share: { sessions: 30, orders: 30, revenue: 31.8 }, channels: [
        { channel: 'Direct', sessions: 3000, orders: 60, revenue: 18000 } ] },
      total: { sessions: 10000, orders: 200, revenue: 56600 },
    },
    notes: [],
    currency: process.env.STUB_CURRENCY === 'none' ? null : (process.env.STUB_CURRENCY || 'GBP'),
    currency_unset: process.env.STUB_CURRENCY === 'none' },
  '/api/chat/c1': [
    { id: 'm1', role: 'user', content: 'Why did sessions drop last week?', created_at: '2026-10-28T10:00:00Z' },
    { id: 'm2', role: 'assistant', content: 'Organic search fell 18% while paid held flat. The drop is concentrated on three product pages.', created_at: '2026-10-28T10:00:20Z' },
  ],
  '/api/chat/c1/context': [
    { id: 'e1', type: 'investigation', content: 'Organic drop on the three Atlas product pages — checking index coverage.', created_at: '2026-10-28T10:01:00Z', status: 'open', resolved_at: null },
    { id: 'e2', type: 'decision', content: 'Hold the paid budget flat until organic is diagnosed.', created_at: '2026-10-27T09:00:00Z', status: 'open', resolved_at: null },
    { id: 'e3', type: 'observation', content: 'AOV up 6% month on month.', created_at: '2026-10-20T09:00:00Z', status: 'resolved', resolved_at: '2026-10-26T09:00:00Z' },
  ],
  '/api/reports/bulk-deletable': { statuses: { skipped_no_recipients: 11, failed: 2 }, total: 13, deletable: ['skipped_no_recipients','failed','pending'] },
  '/api/reports/delivery': {
    clients: [
      { id: 'c1', name: 'Oculi Mundi', slug: 'oculi-mundi', weekly: { recipients: 0, scheduled: true, delivers: false }, monthly: { recipients: 2, scheduled: true, delivers: true } },
      { id: 'c2', name: 'Hillcroft Gardens', slug: 'hillcroft-gardens', weekly: { recipients: 2, scheduled: true, delivers: true }, monthly: { recipients: 0, scheduled: false, delivers: false } },
      { id: 'c3', name: 'Falcon Interiors', slug: 'falcon-interiors', weekly: { recipients: 0, scheduled: true, delivers: false }, monthly: { recipients: 0, scheduled: false, delivers: false } },
    ],
    skipping: ['c1', 'c3'],
  },
};


// Shared → Swipe, for the phone drive. Four reels covering every state the
// row can be in: one with a full idea card, one still transcribing (no card,
// so nothing to expand on desktop), one failed with an error, and one whose
// stored title is the scraped placeholder so displayName has to fall back.
API['/api/swipe-file/clients/c1/swipe'] = { items: [
  { id: 's1', url: 'https://instagram.com/reel/aaa', platform: 'instagram', status: 'done',
    title: 'We costed three kitchens and published the invoices', notes: 'fee transparency',
    transcript: 'Line one.\nLine two.',
    idea_card: { hook: 'The quote you were given is not the price', summary: 'Breaks down a real invoice line by line.',
      why_it_works: 'Specific numbers people can check.', format: 'Talking head over b-roll',
      angles: ['Do it for a bathroom', 'Do it for a loft'], tags: ['fees', 'teardown'] } },
  { id: 's2', url: 'https://tiktok.com/@x/video/bbb', platform: 'tiktok', status: 'processing',
    title: 'Video by @designstudio', notes: '', transcript: null, idea_card: null },
  { id: 's3', url: 'https://youtube.com/shorts/ccc', platform: 'youtube', status: 'failed',
    title: 'A short that would not download', notes: '', transcript: null, idea_card: null,
    error: 'yt-dlp: video is private.' },
  { id: 's4', url: 'https://instagram.com/reel/ddd', platform: 'instagram', status: 'done',
    title: '', notes: 'saved on the train', transcript: null,
    idea_card: { title: 'Three questions before you sign', hook: 'Ask these three things', angles: [] } },
] };


// PUT /api/ad-creatives/creatives/:id — merge and echo, logging the body so a
// drive can assert the request carried only the fields that changed.
const CREATIVE_EDITS = __dirname + '/creative-edits.log';


// Paid → Competitors. A stored list that survives navigation, a Claude call
// counted so a drive can prove the panel does not spend on every open, and
// one pull that returns ads.
let COMPETITORS = [
  { id: 1, name: 'Rival Supply', domain: 'rival.com', reason: 'Same trade buyers, same price band.',
    region: 'GB', source: 'quickstart', last_ad_count: 7, last_pulled_at: '2026-10-28T09:00:00Z', last_run_id: 11 },
  { id: 2, name: 'Nameless Brand', domain: null, reason: 'Known by name only.',
    region: 'GB', source: 'suggest', last_ad_count: null, last_pulled_at: null, last_run_id: null },
];
let COMPETITOR_SUGGEST_CALLS = 0;
let NEXT_COMPETITOR_ID = 3;
const COMPETITOR_RUNS = [
  { id: 11, query: 'rival.com', region: 'GB', ad_count: 2, created_at: '2026-10-28T09:00:00Z',
    analysis: { overview: 'Heavy on price framing.', longest_running: ['Trade discount, 180 days'],
      angles: ['Price', 'Speed'], counter_ideas: ['Lead on durability instead'] },
    ads: [
      { format: 'image', text: 'Trade prices on enamelware', image: '/vite.svg',
        target_domain: 'rival.com', first_shown: '2026-05-01', last_shown: '2026-10-27',
        details_link: 'https://adstransparency.google.com/x' },
      { format: 'video', text: 'See the range', image: null, target_domain: 'rival.com',
        first_shown: '2026-09-01', last_shown: null, details_link: 'https://adstransparency.google.com/y' },
    ] },
];


// ---- edit jobs: progress, Stop and Run again ---------------------------
// A render that advances on each poll, so the progress bar and its stage text
// can be driven, and a Stop that behaves like the real route: 409 when there
// is nothing running.
const EDIT_STAGES = [
  'Cutting block 1 of 3', 'Cutting block 2 of 3', 'Cutting block 3 of 3',
  'Joining 3 blocks', 'Rendering the video', 'Burning the captions on', 'Finishing',
];
let EDIT_JOBS = null;
function editJobsReset() {
  EDIT_JOBS = [
    { id: 'e1', name: 'timeline render', source_name: 'alpha.mp4', status: 'processing',
      progress: 0, stage: null, ops: {}, output_url: null, srt_url: null, error: null,
      created_at: new Date().toISOString(), _tick: 0 },
    { id: 'e2', name: 'waiting one', source_name: 'beta.mp4', status: 'queued',
      progress: 0, stage: null, ops: {}, output_url: null, srt_url: null, error: null,
      created_at: new Date().toISOString() },
    { id: 'e3', name: 'finished one', source_name: 'gamma.mp4', status: 'done',
      progress: 100, stage: null, ops: {}, output_url: '/clips/alpha.mp4', srt_url: null,
      error: null, created_at: new Date().toISOString() },
    // A finished job carrying a real edit, so "Edit again" can be driven:
    // two trimmed blocks, a cross-fade into the second, and one overlay. This
    // is the one path where stored data meets the model.
    { id: 'e4', name: 'saved edit', source_name: 'alpha.mp4', status: 'done',
      progress: 100, stage: null, output_url: '/clips/alpha.mp4', srt_url: null,
      error: null, created_at: new Date().toISOString(),
      clips: [{ url: '/clips/alpha.mp4', name: 'alpha.mp4' },
        { url: '/clips/beta.mp4', name: 'beta.mp4' }],
      ops: {
        aspect: 'original', clean_audio: false, captions: false,
        edl: { version: 1, items: [
          { id: 's1', clip: 0, in: 1.5, out: 7, gain: 1 },
          { id: 's2', clip: 1, in: 0.5, out: 3.5, gain: 1, trans: { type: 'fade', dur: 0.6 } },
        ] },
        overlays: [{ id: 'so1', text: 'SAVED TEXT', from: 0.5, to: 2.5, x: 0.4, y: 0.3, size: 0.07 }],
      } },
  ];
}
editJobsReset();

function editJobsList() {
  const live = EDIT_JOBS.find(j => j.id === 'e1' && j.status === 'processing');
  if (live) {
    // Advance one stage per poll. The first poll leaves progress at 0 so the
    // "Starting" state is reachable, which is what the page shows before the
    // first ffmpeg pass has reported anything.
    if (live._tick > 0) {
      const i = Math.min(EDIT_STAGES.length - 1, live._tick - 1);
      live.stage = EDIT_STAGES[i];
      live.progress = Math.round(((i + 1) / EDIT_STAGES.length) * 100);
    }
    live._tick += 1;
  }
  return EDIT_JOBS.map(({ _tick, ...rest }) => rest);
}

function ok(job, action) {
  if (action === 'cancel') return job.status === 'processing' || job.status === 'queued';
  return job.status === 'failed' || job.status === 'cancelled';
}

// A 1x1 transparent PNG, for fixtures that only need an image to exist.
const PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64');

// Every request runs inside a try/catch, because this is a fixture server and
// a fixture that throws should cost one request, not the whole suite. Before
// this, a single missing file took the process down and left every later
// drive reporting a connection refusal — the failure looked like it belonged
// to the drives rather than to the stub.
// ---------------------------------------------------------------------------
// Opportunity Radar / Open calls.
//
// Three shapes the screen has to survive, so they are all in the fixture
// rather than one happy row:
//
//   OPP-1  read, matched, one client above the threshold and one below it;
//   OPP-2  extracted but with no readable deadline, so needs_manual_check is
//          set — the state the engine guarantees to miss unless a person can
//          set the date, which is what the detail pane is for;
//   OPP-3  never extracted, so its title came off a listing card and nothing
//          downstream should trust it.
//
// Deliberately mutable: the drive declines a match and reads the row back, and
// a frozen fixture would pass that assertion against a screen that sent
// nothing. /__opp/reset puts it back, same convention as /__time/reset.
const OPP_SEED = () => ({
  opportunities: [
    {
      id: 'o1', title: 'Architecture in India showcase', type: 'open_call',
      issuing_body: 'RIBA', url: 'https://example.org/riba/india',
      deadline: '2027-01-08', opened_at: '2026-11-20',
      entry_fee: '0.00', currency: 'GBP',
      eligibility_text: 'Open to RIBA chartered practices with built work in India.',
      opportunity_status: 'new', needs_manual_check: false,
      first_seen: '2026-12-01T07:10:00Z', extracted_at: '2026-12-01T07:40:00Z',
      source_name: 'RIBA — awards',
      raw_content: 'RIBA invites submissions for an Architecture in India showcase…',
      matches: [
        { id: 'm1', client_id: 'c1', client_name: 'Oculi Mundi', match_score: '0.88',
          match_reason: 'Built work in Rajasthan and RIBA chartered, so the eligibility is met outright.',
          status: 'new', outcome: null, owner_name: 'Carolyn', owner_email: 'carolyn@example.org' },
        { id: 'm2', client_id: 'c2', client_name: 'Hillcroft Gardens', match_score: '0.41',
          match_reason: 'Interiors only and no India work, so the showcase does not apply.',
          status: 'new', outcome: null, owner_name: null, owner_email: null },
      ],
    },
    {
      id: 'o2', title: 'Civic Trust Awards 2027', type: 'award_entry',
      issuing_body: 'Civic Trust', url: 'https://example.org/civic',
      deadline: null, opened_at: '2026-12-02',
      entry_fee: '495.00', currency: 'GBP',
      eligibility_text: 'Completed schemes in the UK.',
      opportunity_status: 'new', needs_manual_check: true,
      first_seen: '2026-12-02T07:10:00Z', extracted_at: '2026-12-02T07:40:00Z',
      source_name: 'Civic Trust Awards',
      raw_content: 'Entries open for the 2027 awards. Closing date to be confirmed.',
      matches: [
        { id: 'm3', client_id: 'c1', client_name: 'Oculi Mundi', match_score: '0.72',
          match_reason: 'Two completed UK civic schemes in the last three years.',
          status: 'entering', outcome: null, owner_name: 'Carolyn', owner_email: 'carolyn@example.org' },
      ],
    },
    {
      id: 'o3', title: 'What is on at the Design Museum this winter plus book now',
      type: null, issuing_body: 'Design Museum', url: 'https://example.org/dm',
      deadline: null, opened_at: null, entry_fee: null, currency: null,
      eligibility_text: null, opportunity_status: 'new', needs_manual_check: false,
      first_seen: '2026-12-09T07:10:00Z', extracted_at: null,
      source_name: 'Design Museum', raw_content: null, matches: [],
    },
    // The same client as o1's below-the-line one, above the line here: a client
    // scores differently against different calls. Its profile has no owner, so
    // this is the pair that must not be markable as entering.
    {
      id: 'o4', title: 'Garden and landscape awards 2027', type: 'award_entry',
      issuing_body: 'Architecture Today', url: 'https://example.org/at/gardens',
      deadline: '2027-03-15', opened_at: '2026-12-04',
      entry_fee: '180.00', currency: 'EUR',
      eligibility_text: 'Completed landscape schemes in the UK and Ireland.',
      opportunity_status: 'new', needs_manual_check: false,
      first_seen: '2026-12-04T07:10:00Z', extracted_at: '2026-12-04T07:40:00Z',
      source_name: 'Architecture Today',
      raw_content: 'Entries invited for the 2027 garden and landscape awards.',
      matches: [
        // Declined, deliberately. Without a client who HAS matches but has
        // nothing waiting, the drive's "a client with nothing waiting gets no
        // read-out" assertion passes because that client is absent from the
        // summary entirely — which is a different thing, and leaves the guard
        // that suppresses an empty read-out untested.
        { id: 'm5', client_id: 'c3', client_name: 'Falcon Interiors', match_score: '0.60',
          match_reason: 'Landscape work, but out of region for this one.',
          status: 'declined', outcome: null, owner_name: null, owner_email: null },
        { id: 'm4', client_id: 'c2', client_name: 'Hillcroft Gardens', match_score: '0.79',
          match_reason: 'Two completed garden schemes in the UK, which is what the award asks for.',
          status: 'new', outcome: null, owner_name: null, owner_email: null },
      ],
    },
  ],
});
let OPP = OPP_SEED();

// Deliberately NOT 0.60. The threshold control's first version hard-coded its
// own 0.6 fallback into an uncontrolled defaultValue, so it rendered the right
// number by accident and never updated when the real one arrived. A fixture at
// the default makes that bug invisible.
const OPP_THRESHOLD_SEED = '0.55';
let OPP_THRESHOLD = OPP_THRESHOLD_SEED;
const oppSettings = () => ({
  match_threshold: OPP_THRESHOLD,
  shared_recipients: ['team@example.org'],
  digest_day: 'monday',
});

// The list endpoint returns one row per (opportunity, client) pair, which is
// what the page groups. A fixture that pre-grouped them would let a broken
// grouping pass.
const oppRows = () => OPP.opportunities.flatMap((o) => {
  const { matches, raw_content, ...rest } = o;
  if (!matches.length) return [{ ...rest, match_id: null, client_id: null, client_name: null,
    match_score: null, match_reason: null, match_status: null, outcome: null }];
  return matches.map(m => ({
    ...rest, match_id: m.id, client_id: m.client_id, client_name: m.client_name,
    match_score: m.match_score, match_reason: m.match_reason, match_status: m.status, outcome: m.outcome,
  }));
});

const oppFind = id => OPP.opportunities.find(o => o.id === id);
const oppMatch = (mid) => {
  for (const o of OPP.opportunities) {
    const m = o.matches.find(x => x.id === mid);
    if (m) return { o, m };
  }
  return null;
};

// A function, not a constant: the drive switches a source off, and a reset
// that left that write in place made the drive pass only on a fresh stub.
const OPP_SOURCES_SEED = () => [
  { id: 's1', name: 'RIBA — awards', issuing_body: 'RIBA', url: 'https://example.org/riba/awards',
    parser_type: 'page', parser_config: { selector: 'main' }, check_frequency: 'daily',
    active: true, inactive_reason: null, last_checked: '2026-12-10T07:12:00Z', last_status: 'ok: 14 items, 2 new',
    robots_allowed: true, robots_crawl_delay: null, content_signal: 'search=yes, ai-train=no', allow_ai_extract: true, stored: 14 },
  { id: 's2', name: 'RIBA Journal', issuing_body: 'RIBA', url: 'https://example.org/ribaj',
    parser_type: 'rss', parser_config: {}, check_frequency: 'daily',
    active: false, inactive_reason: 'blocks our user agent, so we do not fetch it',
    last_checked: '2026-12-01T07:12:00Z', last_status: 'blocked: 403',
    robots_allowed: false, robots_crawl_delay: null, content_signal: null, allow_ai_extract: true, stored: 0 },
  { id: 's3', name: 'Dezeen Awards', issuing_body: 'Dezeen', url: 'https://example.org/dezeen',
    parser_type: 'rss', parser_config: {}, check_frequency: 'daily',
    active: true, inactive_reason: null, last_checked: '2026-12-10T07:12:00Z', last_status: 'ok: 30 items, 0 new',
    robots_allowed: true, robots_crawl_delay: 10, content_signal: null, allow_ai_extract: true, stored: 30 },
];
let OPP_SOURCES = OPP_SOURCES_SEED();

function oppRoute(req, res, url) {
  const send = (code, body) => {
    res.writeHead(code, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
    return true;
  };
  const read = () => new Promise((resolve) => {
    let raw = '';
    req.on('data', c => { raw += c; });
    req.on('end', () => { try { resolve(JSON.parse(raw || '{}')); } catch { resolve({}); } });
  });

  if (url === '/__opp/reset') {
    OPP = OPP_SEED();
    OPP_SOURCES = OPP_SOURCES_SEED();
    OPP_THRESHOLD = OPP_THRESHOLD_SEED;
    return send(200, { ok: true });
  }
  if (!url.startsWith('/api/opportunities')) return false;

  if (url === '/api/opportunities' && req.method === 'GET') {
    const rows = oppRows();
    return send(200, { opportunities: rows, has_more: false, limit: 800 });
  }
  if (url === '/api/opportunities/sources' && req.method === 'GET') return send(200, { sources: OPP_SOURCES });
  if (url === '/api/opportunities/settings/current') {
    if (req.method === 'PATCH') {
      read().then((b) => {
        if (b.match_threshold != null) OPP_THRESHOLD = String(Number(b.match_threshold).toFixed(2));
        send(200, { settings: oppSettings() });
      });
      return true;
    }
    return send(200, { settings: oppSettings() });
  }
  // The per-client read-out. Derived from the same fixture the list is built
  // from, so the stub cannot show a count the list does not justify — which is
  // the only way a read-out drive is worth running.
  if (url === '/api/opportunities/summary/by-client') {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const by = {};
    for (const o of OPP.opportunities) {
      if (!o.type || o.type === 'noise') continue;
      const live = !o.deadline || new Date(o.deadline) >= today;
      for (const m of o.matches) {
        const st = m.status || 'new';
        const row = by[m.client_id] || (by[m.client_id] = {
          waiting: 0, entering: 0, awaiting_outcome: 0, next_deadline: null });
        if (st === 'entering') row.entering += 1;
        else if (st === 'awaiting_outcome') row.awaiting_outcome += 1;
        else if (['new', 'reviewed'].includes(st) && live) {
          row.waiting += 1;
          if (o.deadline && (!row.next_deadline || o.deadline < row.next_deadline)) {
            row.next_deadline = o.deadline;
          }
        }
      }
    }
    return send(200, { clients: by });
  }
  if (url === '/api/opportunities/status/summary') {
    return send(200, {
      counts: { actionable: 2, noise: 0, unextracted: 1, needs_check: 1, closing_soon: 1, missed: 1, awaiting_outcome: 0 },
      pending_extraction: 1,
      uncovered_clients: [{ id: 'c3', name: 'Falcon Interiors', no_profile: true, no_owner: false }],
      sources: { total: 3, active: 2, unhappy: 1, last_checked: new Date().toISOString() },
    });
  }
  if (url === '/api/opportunities/digest/data') {
    const open = oppRows().filter(r => r.match_id && Number(r.match_score) >= Number(OPP_THRESHOLD)).map(r => ({
      id: r.id, title: r.title, issuing_body: r.issuing_body, url: r.url, type: r.type,
      deadline: r.deadline, entry_fee: r.entry_fee, currency: r.currency,
      needs_manual_check: r.needs_manual_check, client_name: r.client_name,
      status: r.match_status, match_score: r.match_score, match_reason: r.match_reason,
      owner_name: 'Carolyn', owner_email: 'carolyn@example.org',
    }));
    return send(200, {
      open,
      missed: [{ title: 'Architecture Today reader awards', issuing_body: 'Architecture Today',
        deadline: '2026-12-05', client_name: 'Hillcroft Gardens' }],
      trouble: [{ name: 'RIBA Journal', last_status: 'blocked: 403', last_checked: '2026-12-01T07:12:00Z',
        active: false, inactive_reason: 'blocks our user agent, so we do not fetch it' }],
      gaps: [{ id: 'c3', name: 'Falcon Interiors', no_profile: true, no_owner: false }],
      threshold: Number(OPP_THRESHOLD), digest_day: 'monday',
    });
  }
  if (url === '/api/opportunities/profiles/all') {
    return send(200, {
      profiles: [
        { client_id: 'c1', client_name: 'Oculi Mundi', sectors: ['civic', 'housing'], project_types: ['new build'],
          regions: ['UK', 'India'], memberships: ['RIBA'], practice_size: '12', eligible_awards: ['RIBA regional'],
          notes: 'Built work in India.', owner_email: 'carolyn@example.org', owner_name: 'Carolyn',
          owner_user_id: null, active: true, updated_at: '2026-12-01T09:00:00Z', missing: false },
        { client_id: 'c2', client_name: 'Hillcroft Gardens', sectors: ['interiors'], project_types: [], regions: ['UK'],
          memberships: [], practice_size: null, eligible_awards: [], notes: null,
          owner_email: null, owner_name: null, owner_user_id: null, active: true,
          updated_at: '2026-11-20T09:00:00Z', missing: false },
        { client_id: 'c3', client_name: 'Falcon Interiors', sectors: null, project_types: null, regions: null,
          memberships: null, practice_size: null, eligible_awards: null, notes: null,
          owner_email: null, owner_name: null, owner_user_id: null, active: null, updated_at: null, missing: true },
      ],
      gaps: [{ id: 'c3', name: 'Falcon Interiors', no_profile: true, no_owner: false }],
    });
  }
  if (url === '/api/opportunities/report/quarterly') {
    return send(200, { rows: [
      { client_id: 'c1', client_name: 'Oculi Mundi', entered: 3, won: 1, shortlisted: 1, declined: 2,
        missed: 0, not_pursued: 4, awaiting_outcome: 1, fees: 990, currencies: 'GBP' },
      { client_id: 'c2', client_name: 'Hillcroft Gardens', entered: 0, won: 0, shortlisted: 0, declined: 1,
        missed: 2, not_pursued: 7, awaiting_outcome: 0, fees: 0, currencies: null },
    ] });
  }

  const one = /^\/api\/opportunities\/(o\d+)$/.exec(url);
  if (one && req.method === 'GET') {
    const o = oppFind(one[1]);
    if (!o) return send(404, { error: 'opportunity not found' });
    const { matches, ...rest } = o;
    return send(200, {
      opportunity: { ...rest, status: o.opportunity_status, source_url: 'https://example.org/src', content_signal: null },
      matches,
      alerts: o.id === 'o2'
        ? [{ reminder_stage: 'new', recipient: 'carolyn@example.org', sent_at: '2026-12-02T08:00:00Z' }]
        : [],
    });
  }

  const mp = /^\/api\/opportunities\/matches\/(m\d+)$/.exec(url);
  if (mp && req.method === 'PATCH') {
    const found = oppMatch(mp[1]);
    if (!found) return send(404, { error: 'match not found' });
    read().then((body) => {
      if (body.status) found.m.status = body.status;
      if (body.outcome) found.m.outcome = body.outcome;
      send(200, { match: { ...found.m } });
    });
    return true;
  }

  const dl = /^\/api\/opportunities\/(o\d+)\/deadline$/.exec(url);
  if (dl && req.method === 'PATCH') {
    const o = oppFind(dl[1]);
    if (!o) return send(404, { error: 'opportunity not found' });
    read().then((body) => {
      const shape = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
      if (body.deadline !== null && !shape.test(String(body.deadline || ''))) {
        return send(400, { error: 'deadline must be YYYY-MM-DD, or null to clear it' });
      }
      o.deadline = body.deadline;
      o.needs_manual_check = body.deadline === null;
      send(200, { opportunity: { id: o.id, deadline: o.deadline, needs_manual_check: o.needs_manual_check, status: o.opportunity_status } });
    });
    return true;
  }

  // The engine's own runs. The drive presses these, so they answer rather than
  // 404, but they change nothing: a stub that pretended to poll would make the
  // button's result untestable against the real one.
  if (url === '/api/opportunities/poll' && req.method === 'POST') {
    return send(200, { report: { polled: 2, inserted: 0 }, log: ['[opp] nothing new'] });
  }
  if (/^\/api\/opportunities\/sources\/s\d+\/poll$/.test(url) && req.method === 'POST') {
    return send(200, { report: { items: 14, inserted: 0, skipped: 14 }, log: [] });
  }
  if (url === '/api/opportunities/digest' && req.method === 'POST') return send(200, { sent: 3, open: 2, missed: 1 });

  const sp = /^\/api\/opportunities\/sources\/(s\d+)$/.exec(url);
  if (sp && req.method === 'PATCH') {
    const src = OPP_SOURCES.find(x => x.id === sp[1]);
    if (!src) return send(404, { error: 'source not found' });
    read().then((b) => {
      if (b.active === false && !String(b.inactive_reason || '').trim()) {
        return send(400, { error: 'switching a source off needs an inactive_reason, so the weekly digest can report the gap' });
      }
      if ('active' in b) src.active = !!b.active;
      if ('inactive_reason' in b) src.inactive_reason = b.inactive_reason;
      send(200, { source: { ...src } });
    });
    return true;
  }

  return false;
}

const handler = (req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/api/edit/clients/c1/edit' && req.method === 'GET') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify(editJobsList()));
  }
  {
    const m = /^\/api\/edit\/clients\/c1\/edit\/([^/]+)\/(cancel|retry)$/.exec(url);
    if (m && req.method === 'POST') {
      const job = EDIT_JOBS.find(j => j.id === m[1]);
      res.writeHead(job && ok(job, m[2]) ? 200 : 409, { 'content-type': 'application/json' });
      if (!job) return res.end(JSON.stringify({ error: 'No such edit.' }));
      if (m[2] === 'cancel') {
        if (job.status !== 'processing' && job.status !== 'queued') {
          return res.end(JSON.stringify({ error: 'That edit is not running, so there is nothing to stop.' }));
        }
        const was = job.status;
        job.status = 'cancelled'; job.progress = 0; job.stage = null;
        return res.end(JSON.stringify({ ok: true, was, killed: was === 'processing' }));
      }
      if (job.status !== 'failed' && job.status !== 'cancelled') {
        return res.end(JSON.stringify({ error: 'Only failed or cancelled edits can be run again.' }));
      }
      job.status = 'queued'; job.progress = 0; job.stage = null; job._tick = 0;
      return res.end(JSON.stringify({ ok: true }));
    }
  }
  if (oppRoute(req, res, url)) return;

  if (url === '/__time/reset') {
    TIMER = null;
    TIME_ENTRIES = freshTimeEntries();
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end('{"ok":true}');
  }

  if (url === '/__edit/reset') {
    editJobsReset();
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end('{"ok":true}');
  }

  // Search. Shaped exactly like services/globalSearch.js returns, filtered the
  // same way (substring, case-insensitive), so the palette is driven against
  // real response shapes. ?slow=1 delays it, to watch the stale-drop.
  // One record by id — what a deep-linked result fetches.
  const ONE = [
    [/^\/api\/pr\/press-releases\/(p\d+)$/, (m) => ({ id: m[1], title: m[1] === 'p1' ? 'Atlas launch coverage' : 'Second release', status: 'draft', body_html: '<p>x</p>', brand: 'Oculi Mundi' })],
    [/^\/api\/transcripts\/(t\d+)$/, (m) => ({ id: m[1], title: m[1] === 't1' ? 'Atlas walkthrough notes' : 'Another transcript', status: 'ready', named: true, speaker_names: {}, speakers: ['s0', 's1'],
      segments: [{ speaker: 's0', text: 'The Atlas walkthrough, from the top.', start: 0, end: 4 }] })],
    [/^\/api\/pr\/journalists\/(j\d+)$/, (m) => ({ id: m[1], name: 'Amy Frearson', outlet: 'Dezeen', email: 'a@b.c' })],
    [/^\/api\/press\/campaigns\/(k\d+)\/release$/, () => ({ id: 'p1', title: 'Atlas launch coverage', status: 'draft', body_html: '<p>x</p>', brand: 'Oculi Mundi', campaign_id: 'k1' })],
    [/^\/api\/press\/releases\/(p\d+)\/backlink-attribution$/, () => ({
      launched: true, window_days: 30, new_rds: 7, dofollow_rds: 4, pitched_rds: 2, recipients: 90, links: [] })],
    [/^\/api\/press\/releases\/(p\d+)\/analytics/, () => ({
      totals: { recipients: 90, opened: 31, open_rate: 34, clicked: 12, click_rate: 13,
                replied: 4, reply_rate: 4, warm: 3, unsubscribed: 1, unsub_rate: 1 },
      recipient_total: 90, recipients: [], steps: [] })],
    [/^\/api\/press\/releases\/(p\d+)\/reply-status$/, () => ({ configured: false })],
    [/^\/api\/press\/releases\/(p\d+)\/suppression$/, () => ({ items: [] })],
    [/^\/api\/press\/releases\/(p\d+)\/exclusions$/, () => ({ items: [] })],
    [/^\/api\/press\/campaigns\/(k\d+)$/, (m) => ({ id: m[1], name: 'Atlas launch pitch', status: 'live', steps: [], recipients: [] })],
    // Results. Both stat rows at once, which is the whole point of the screen:
    // the attribution row and the engagement row render one under the other,
    // and each used to carry a black tile.
    [/^\/api\/press\/releases\/(p\d+)\/backlink-attribution$/, () => ({
      launched: true, window_days: 90, new_rds: 18, dofollow_rds: 11, pitched_rds: 4, recipients: 240,
    })],
    [/^\/api\/press\/releases\/(p\d+)\/analytics/, () => ({
      totals: { recipients: 240, opened: 96, open_rate: 40, clicked: 21, click_rate: 8.8,
        replied: 9, reply_rate: 3.8, warm: 3, unsubscribed: 2, unsub_rate: 0.8 },
      rows: [], delivery: null,
    })],
    // One composition, with a transcript on its filmed clip and two
    // photographs carrying camera moves, so the editor renders something an
    // operator would recognise: a timeline with three blocks, a waveform, and
    // enough speech for the reel checks to have an opinion.
    // THE ROW THAT IS ACTUALLY ASKED FOR. This returned "Atlas showroom
    // reel" with the Atlas timeline for every id, and no `batch_id` at all,
    // so switching reels appeared to work while loading the same reel under
    // a different number — and anything that depends on which reel you are
    // on, which is now the whole batch bar, could not be driven at all.
    [/^\/api\/compose\/compositions\/(\d+)$/, (m) => {
      const want = Number(m[1]);
      const row = (API['/api/compose/clients/c1/compositions'] || [])
        .find((r) => r.id === want);
      return row || {
        id: want, client_id: 'c1', title: 'Atlas showroom reel',
        data: COMPOSITION, source_assets: {}, transcripts: TRANSCRIPT,
        status: 'draft', batch_id: null, updated_at: '2026-11-09T09:00:00Z',
      };
    }],
    // A finished render, so Share can be driven. `output_url` is in the shape
    // the approval proxy rewrites.
    [/^\/api\/compose\/compositions\/(\d+)\/renders$/, () => ({
      renders: [
        { id: 31, finished_at: '2026-11-09T09:40:00Z', output_url: '/api/brand/file/c1/render-1-31.mp4' },
        { id: 30, finished_at: '2026-11-08T17:10:00Z', output_url: '/api/brand/file/c1/render-1-30.mp4' },
      ],
    })],
    [/^\/api\/compose\/compositions\/(\d+)\/render-status$/, () => ({ status: 'none' })],
    [/^\/api\/press\/clients\/(c\d+)\/warm-config$/, () => ({})],
    [/^\/api\/press\/releases\/(p\d+)\/reply-status$/, () => ({})],
  ];
  // The client session, for guards that only exist for a read-only login.
  // Produce is agency-only now, and the failure it has to avoid — a client
  // who types the URL getting a blank page rather than being told — is
  // invisible without one.
  if (url === '/api/auth/me' && /(?:^|;\s*)stubrole=client(?:;|$)/.test(req.headers.cookie || '')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ id: 'u2', username: 'oculi', role: 'client', client_id: 'c1' }));
  }

  // The act-as band's two states, by cookie, the same way stubrole=client
  // works above. `platform` is a platform admin at home; `actas` is the same
  // admin inside Caro, with a deadline 94 minutes out so the countdown has
  // something real to render.
  if (url === '/api/auth/me' && /(?:^|;\s*)stubrole=(platform|actas)(?:;|$)/.test(req.headers.cookie || '')) {
    const acting = /(?:^|;\s*)stubrole=actas(?:;|$)/.test(req.headers.cookie || '');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      id: 'u1', username: 'daniel', role: 'admin',
      is_platform_admin: true,
      home_organisation_id: 'org-oct',
      acting_as: acting ? 'org-caro' : null,
      act_as_expires_at: acting ? new Date(Date.now() + 94 * 60 * 1000).toISOString() : null,
      organisation: { name: acting ? 'Caro Communications Ltd' : 'October Communications Ltd', legal_footer: '' },
    }));
  }

  if (req.method === 'GET') {
    for (const [re, make] of ONE) {
      const m = url.match(re);
      if (m) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(make(m)));
      }
    }
  }

  if (url === '/api/search') {
    const q = (new URL(req.url, 'http://x').searchParams.get('q') || '').toLowerCase();
    const ROWS = [
      { type: 'client', opens: 'screen',     label: 'Clients',               id: 'c1', title: 'Oculi Mundi',               subtitle: null,        client_id: 'c1', leaf: 'dashboard', screen: 'measure' },
      { type: 'client', opens: 'screen',     label: 'Clients',               id: 'c2', title: 'Hillcroft Gardens',         subtitle: null,        client_id: 'c2', leaf: 'dashboard', screen: 'measure' },
      { type: 'contact', opens: 'record',    label: 'Journalists & contacts', id: 'j1', title: 'Amy Frearson',             subtitle: 'Dezeen',    client_id: 'c1', leaf: 'pr', screen: 'contacts' },
      { type: 'release', opens: 'record',    label: 'Press releases',        id: 'p1', title: 'Atlas launch coverage',     subtitle: 'draft',     client_id: 'c1', leaf: 'pr', screen: 'releases' },
      { type: 'release', opens: 'record',    label: 'Press releases',        id: 'p2', title: 'Hillcroft spring planting', subtitle: 'sent',      client_id: 'c2', leaf: 'pr', screen: 'releases' },
      { type: 'coverage', opens: 'record',   label: 'Coverage',              id: 'e1', title: 'Atlas in Wallpaper',        subtitle: 'published', client_id: 'c1', leaf: 'pr', screen: 'coverage' },
      { type: 'campaign', opens: 'record',   label: 'Campaigns',             id: 'k1', title: 'Atlas launch pitch',        subtitle: 'live',      client_id: 'c1', leaf: 'pr', screen: 'campaigns' },
      { type: 'recording', opens: 'reveal',  label: 'Recordings',            id: 'v1', title: 'Atlas walkthrough',         subtitle: 'ready',     client_id: 'c1', leaf: 'produce', screen: 'record' },
      { type: 'transcript', opens: 'record', label: 'Transcripts',           id: 't1', title: 'Atlas walkthrough notes',   subtitle: 'ready',     client_id: 'c1', leaf: 'produce', screen: 'transcribe' },
      { type: 'asset',      opens: 'reveal', label: 'Library',                id: 'as1', title: 'Atlas hero still',         subtitle: null,        client_id: 'c1', leaf: 'produce', screen: 'library' },
    ];
    const results = q.length < 2 ? [] : ROWS.filter(r => r.title.toLowerCase().includes(q));
    const send = () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ results }));
    };
    return /slow=1/.test(req.url) ? setTimeout(send, 900) : send();
  }
  // Beside the stub, not in a dead session's scratchpad. The old path was
  // absolute into a container that no longer exists, so this append threw —
  // and before the handler was wrapped, that throw killed the whole server.
  if (url.startsWith('/api/chat/')) {
    const dir = path.join(__dirname, '.artifacts');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'chat-requests.log'), req.method + ' ' + req.url + '\n');
  }
  if (url === '/api/reports/bulk' && req.method === 'DELETE') {
    let raw = ''; req.on('data', c => raw += c);
    return req.on('end', () => {
      const b = JSON.parse(raw || '{}');
      console.log('BULK DELETE BODY', JSON.stringify(b));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ deleted: b.expected_count, files_removed: b.expected_count }));
    });
  }
  if (req.method === 'DELETE' && url.startsWith('/api/strategist/briefings/')) {
    require('fs').appendFileSync(__dirname + '/briefing-deletes.log', url + '\n');
    API['/api/strategist/clients/c1/briefings'] = API['/api/strategist/clients/c1/briefings']
      .filter(b => b.id !== url.split('/').pop());
    res.writeHead(204); return res.end();
  }
  if ((req.method === 'PUT' || req.method === 'PATCH') && /^\/api\/social\/posts\/sp\d+$/.test(url)) {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      fs.appendFileSync('/tmp/social-patches.log', url + ' ' + body + '\n');
      // The page swaps the row for whatever comes back, so a bare {ok:true}
      // would blank the post and the drive would be testing a wipe.
      const id = url.split('/').pop();
      const base = (API['/api/social/clients/c1/posts'] || []).find(p => p.id === id) || { id };
      let patch = {};
      try { patch = JSON.parse(body || '{}'); } catch { /* ignore */ }
      const merged = { ...base, ...patch };
      const i = (API['/api/social/clients/c1/posts'] || []).findIndex(p => p.id === id);
      if (i >= 0) API['/api/social/clients/c1/posts'][i] = merged;
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(merged));
    });
    return;
  }
  if (req.method === 'PATCH' && url.startsWith('/api/strategist/briefing-actions/')) {
    let raw = ''; req.on('data', c => raw += c);
    return req.on('end', () => {
      require('fs').appendFileSync(__dirname + '/briefing-actions.log', url + ' ' + raw + '\n');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(raw || '{}');
    });
  }
  // ── the type scale ─────────────────────────────────────────────────────────
  // Backed by the real catalogue rather than a copy of it, so the drive
  // exercises the bounds, the presets and the clamping that production uses.
  // A copy here would let a drive pass against a scale the server rejects.
  if (/^\/api\/seo\/clients\/[^/]+\/autopilot$/.test(url)) {
    if (req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(AUTOPILOT));
    }
    if (req.method === 'PUT') {
      let raw = ''; req.on('data', c => raw += c);
      return req.on('end', () => {
        try { Object.assign(AUTOPILOT.config, JSON.parse(raw || '{}')); } catch { /* keep */ }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(AUTOPILOT.config));
      });
    }
  }
  if (/\/autopilot\/run$/.test(url) && req.method === 'POST') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ status: 'ok', drafted: 2, pushed: 2, draft_ids: ['d1', 'd2'] }));
  }
  if (/^\/api\/seo\/clients\/[^/]+\/image-style$/.test(url) && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(IMAGE_STYLE));
  }

  // ── Time tracking ────────────────────────────────────────────────────────
  // Shaped by the real service's output. The over-burn row matters: a drive
  // that only ever sees healthy clients would not notice the percentage being
  // clamped at 100, which is the one number worth reading on this screen.
  // What the top-bar timer panel opens with. Recent clients are deliberately
  // NOT every client in the same order: the panel pins the page's client first
  // and then orders by when this person last logged against each, so a stub
  // that returned them alphabetically would hide a broken sort.
  if (url === '/api/time/recent' && req.method === 'GET') {
    { res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({
        clients: C.filter(c => c.active !== false).map(c => ({ id: c.id, name: c.name })),
        recent: [
          { client_id: 'c3', last_at: '2026-12-30' },
          { client_id: 'c1', last_at: '2026-12-22' },
        ],
        today_minutes: 95,
      })); }
  }
  if (url.startsWith('/api/time/burn')) {
    { res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({
      month: '2026-12',
      clients: [
        { client_id: 'c2', client_name: 'Hillcroft Gardens', hours_logged: 28,
          retainer: { hours: 20, fee: 4000, currency: 'GBP', since: '2026-01-01' },
          hours_remaining: -8, percent_used: 140, over: true, unpriced: false },
        { client_id: 'c1', client_name: 'Falcon Enamelware', hours_logged: 6,
          retainer: { hours: 10, fee: 2000, currency: 'GBP', since: '2026-01-01' },
          hours_remaining: 4, percent_used: 60, over: false, unpriced: false },
        { client_id: 'c3', client_name: 'Atlanta Design Festival', hours_logged: 5,
          retainer: null, hours_remaining: null, percent_used: null, over: false, unpriced: true },
      ],
      totals_by_currency: [
        { currency: 'GBP', retainer_hours: 30, hours_logged: 34, clients: 2, over: 1, percent_used: 113 },
      ],
      unpriced_hours: 5,
    })); }
  }
  if (url.startsWith('/api/time/entries') && req.method === 'GET') {
    { res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify(TIME_ENTRIES)); }
  }
  // The timer is stateful here on purpose. A stub that always answers "nothing
  // running" can only ever show the Start state, and the three states the
  // client control has to get right are the running one and the
  // running-somewhere-else one.
  if (url === '/api/time/timer' && req.method === 'GET') {
    { res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify(TIMER)); }
  }
  if (url === '/api/time/timer/start' && req.method === 'POST') {
    let raw = ''; req.on('data', c => raw += c);
    return req.on('end', () => {
      let body = {}; try { body = JSON.parse(raw || '{}'); } catch { /* keep {} */ }
      if (TIMER) {
        // What the service does: one running timer per person, so a second is
        // refused rather than silently counting the same hour twice.
        res.writeHead(409, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error: `A timer is already running on ${TIMER.client_name}.` }));
      }
      const c = C.find(x => x.id === body.client_id);
      TIMER = {
        id: 'live-1', client_id: body.client_id, client_name: c ? c.name : 'Unknown',
        started_at: new Date(Date.now() - 12 * 60000).toISOString(), minutes: null,
        note: body.note || null,
      };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(TIMER));
    });
  }
  if (url === '/api/time/timer/stop' && req.method === 'POST') {
    let raw = ''; req.on('data', c => raw += c);
    return req.on('end', () => {
      if (!TIMER) {
        res.writeHead(404, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error: 'No timer is running.' }));
      }
      const entry = { ...TIMER, minutes: 12, ended_at: new Date().toISOString() };
      TIMER = null;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ entry, elapsed_minutes: 12, capped: false, needs_review: false }));
    });
  }
  if (/^\/api\/time\/entries\/[^/]+$/.test(url) && req.method === 'DELETE') {
    const id = url.split('/').pop();
    TIME_ENTRIES = TIME_ENTRIES.filter(e => e.id !== id);
    res.writeHead(204); return res.end();
  }
  if (url.startsWith('/api/time/retainers/')) {
    { res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ history: [
      { id: 'r2', effective_from: '2026-12-01', effective_to: null, hours_per_month: 40, fee_amount: 8000, currency: 'GBP' },
      { id: 'r1', effective_from: '2026-01-01', effective_to: '2026-11-30', hours_per_month: 10, fee_amount: 2000, currency: 'GBP' },
    ] })); }
  }

  if (url === '/api/ui/type-scale' || url.startsWith('/api/ui/type-scale/')) {
    const ts = require('../backend/src/services/typeScale');
    const answer = () => ({
      ...ts.catalogue(),
      company: TYPE_SCALE.company,
      user: TYPE_SCALE.user,
      effective: ts.resolve(TYPE_SCALE.company, TYPE_SCALE.user),
      can_edit_company: true,
    });
    if (req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(answer()));
    }
    if (req.method === 'PUT') {
      let raw = ''; req.on('data', c => raw += c);
      return req.on('end', () => {
        let body = {}; try { body = JSON.parse(raw || '{}'); } catch { /* keep {} */ }
        const { values } = ts.sanitise(body.values);
        if (url.endsWith('/company')) TYPE_SCALE.company = values;
        else TYPE_SCALE.user = values;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(answer()));
      });
    }
  }

  if (req.method === 'PUT' && url.startsWith('/api/clients/')) {
    let raw = ''; req.on('data', c => raw += c);
    return req.on('end', () => {
      require('fs').appendFileSync(__dirname + '/put-clients.log', raw + '\n');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(raw || '{}');
    });
  }
  if (req.method === 'POST' && /\/worked-examples$/.test(url)) {
    let raw = ''; req.on('data', c => raw += c);
    return req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        created: 2, existed: 1, failed: 1,
        results: [
          { pillar: 'paid', label: 'Paid', what: 'a batch of ad concepts', status: 'existed', id: 'ba1' },
          { pillar: 'shared', label: 'Shared', what: 'a batch of social posts', status: 'created', id: 'sb9' },
          { pillar: 'owned', label: 'Owned', what: 'a drafted article', status: 'created', id: 'cd9' },
          { pillar: 'earned', label: 'Earned', what: 'a drafted press release', status: 'failed', error: 'Claude is not configured.' },
        ],
      }));
    });
  }
  // Reset for the drives. The backfill flag is sticky by design, so a drive
  // that does not clear it at the start finds no card and fails for a reason
  // that has nothing to do with the code under test.
  if (req.method === 'POST' && /^\/api\/stub\/reset-backfill(\?|$)/.test(url)) {
    backfilled = false;
    // req.url, not url: the handler strips the query string off url, so the
    // mode would always read as the default.
    backfillMode = new URL(req.url, 'http://x').searchParams.get('mode') || 'all';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ reset: true, mode: backfillMode }));
  }
  if (req.method === 'POST' && /^\/api\/ad-creatives\/clients\/[^/]+\/images\/backfill$/.test(url)) {
    fs.appendFileSync(__dirname + '/backfill.log', url + '\n');
    // Only a run that kept everything leaves nothing behind.
    if (backfillMode === 'all') backfilled = true;
    const answer = {
      none: { examined: 1, stored: 0, expired: 1, skipped: 0, bytes: 0,
              failures: [{ id: 'im1', reason: 'provider returned 404' }], more: false },
      // Some kept, some gone, and more rows than one pass covers.
      partial: { examined: 200, stored: 7, expired: 3, skipped: 0, bytes: 1290240,
                 failures: [{ id: 'im4', reason: 'provider returned 404' }], more: true },
      all: { examined: 1, stored: 1, expired: 0, skipped: 0, bytes: 184320, failures: [], more: false },
    }[backfillMode] || { examined: 0, stored: 0, expired: 0, skipped: 0, bytes: 0, failures: [], more: false };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(answer));
  }
  if (req.method === 'PUT' && /^\/api\/ad-creatives\/creatives\/[^/]+$/.test(url)) {
    let raw = ''; req.on('data', c => raw += c);
    return req.on('end', () => {
      fs.appendFileSync(CREATIVE_EDITS, raw + '\n');
      const id = url.split('/').pop();
      const all = API['/api/ad-creatives/clients/c1/creatives'];
      const row = all.find(c => c.id === id) || { id };
      const merged = { ...row, ...JSON.parse(raw || '{}') };
      Object.assign(row, merged);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(merged));
    });
  }
  // The social report. A real PDF-shaped blob with the counts in headers, so
  // the page can say what the report covered without opening it.
  if (/^\/api\/social\/clients\/[^/]+\/report$/.test(url) && req.method === 'POST') {
    let raw = ''; req.on('data', c => raw += c);
    return req.on('end', () => {
      LAST_REPORT = JSON.parse(raw || '{}');
      const connected = process.env.STUB_NO_IG !== '1';
      const pdf = Buffer.from('255044462d312e340a', 'hex'); // "%PDF-1.4\n"
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="social-hillcroft-gardens-2026-10-31.pdf"',
        'X-Report-Posts': connected ? '7' : '2',
        'X-Report-Via-Corbel': '2',
        'X-Report-Connected': connected ? '1' : '0',
        'Access-Control-Expose-Headers': 'X-Report-Posts, X-Report-Via-Corbel, X-Report-Connected',
      });
      res.end(pdf);
    });
  }
  if (url === '/api/pr/clients/c1/pitch-match' && req.method === 'POST') {
    let raw = ''; req.on('data', c => raw += c);
    return req.on('end', () => {
      fs.appendFileSync(path.join(__dirname, 'pitch-match.log'), raw + '\n');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        angle: 'A Margate studio opens its first public workshop.',
        terms: ['architecture', 'coastal'], mode: 'semantic', degraded: [],
        items: [
          { id: 'jm1', name: 'Anna Fitzgerald', email: 'anna@dezeen.com', verification_status: 'verified',
            outlet: 'Dezeen', tier: 1, fit: 92, matched: ['architecture'], covered_client: true,
            has_email: true, reason: 'Covers UK practices opening public spaces.', agreed: true },
          { id: 'jm2', name: 'Tom Hale', email: 'tom@wallpaper.com', verification_status: 'guessed',
            outlet: 'Wallpaper*', tier: 1, fit: 81, matched: ['coastal'], covered_client: false,
            has_email: true, reason: '', agreed: false },
          { id: 'jm3', name: 'Imogen Clarke', email: '', verification_status: null,
            outlet: 'FT Weekend', tier: 1, fit: null, matched: [], covered_client: false,
            has_email: false, reason: 'Writes the seaside regeneration column.', agreed: false },
        ],
      }));
    });
  }
  if (/^\/api\/press\/segments\/[^/]+\/members$/.test(url) && req.method === 'POST') {
    let raw = ''; req.on('data', c => raw += c);
    return req.on('end', () => {
      fs.appendFileSync(path.join(__dirname, 'segment-members.log'), raw + '\n');
      const ids = (JSON.parse(raw || '{}').contact_ids) || [];
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ added: ids.length, conflicts: [] }));
    });
  }
  if (url === '/__report') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(LAST_REPORT || null));
  }
  // The nine setup scans.
  if (/^\/api\/clients\/[^/]+\/setup-scans$/.test(url) && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(SCAN_CAT()));
  }
  if (/^\/api\/clients\/[^/]+\/setup-scans$/.test(url) && req.method === 'POST') {
    let raw = ''; req.on('data', c => raw += c);
    return req.on('end', () => {
      const body = JSON.parse(raw || '{}');
      LAST_SCAN_POST = body;
      const cat = SCAN_CAT();
      const results = (body.scans || []).map(key => {
        const s = cat.scans.find(x => x.key === key);
        if (!s) return null;
        if (s.present) return { key, label: s.label, status: 'existed' };
        if (s.wants_service_city && !(body.service || '').trim()) {
          return { key, label: s.label, status: 'skipped', reason: 'needs a service and a city' };
        }
        if (s.missing.includes('competitors') && !(body.scans || []).includes('competitors')) {
          return { key, label: s.label, status: 'skipped', reason: 'needs at least one competitor' };
        }
        if (key === 'ai_seo') return { key, label: s.label, status: 'failed', error: 'DataForSEO returned 402' };
        SCAN_RUN.add(key);
        return { key, label: s.label, status: 'created' };
      }).filter(Boolean);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        results,
        created: results.filter(r => r.status === 'created').length,
        existed: results.filter(r => r.status === 'existed').length,
        skipped: results.filter(r => r.status === 'skipped').length,
        failed: results.filter(r => r.status === 'failed').length,
      }));
    });
  }
  if (url === '/__scans/reset') {
    SCAN_RUN = new Set(); LAST_SCAN_POST = null;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end('{"ok":true}');
  }
  if (url === '/__scans') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ run: [...SCAN_RUN], last: LAST_SCAN_POST }));
  }
  // The stored subreddits.
  if (/^\/api\/social\/clients\/[^/]+\/subreddits$/.test(url) && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ subreddits: SUBS }));
  }
  if (/^\/api\/social\/clients\/[^/]+\/subreddits\/suggest/.test(url) && req.method === 'POST') {
    SUBS_SUGGEST_CALLS += 1;
    const force = /force=1/.test(req.url);
    if (SUBS.length && !force) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ subreddits: SUBS, from: 'stored' }));
    }
    for (const row of [
      { id: 's1', name: 'GardeningUK', why: 'Where owners ask what a garden should cost.' },
      { id: 's2', name: 'LandscapeArchitecture', why: 'Practitioners, not students.' },
      { id: 's3', name: 'HomeImprovementUK', why: 'Buyers mid-project.' },
    ]) {
      if (!SUBS.some(x => x.name.toLowerCase() === row.name.toLowerCase())) {
        SUBS.push({ ...row, focus: null, time_window: 'month', source: 'suggest', researched_at: null });
      }
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ subreddits: SUBS, from: 'claude' }));
  }
  if (/^\/api\/social\/clients\/[^/]+\/subreddits$/.test(url) && req.method === 'POST') {
    let raw = ''; req.on('data', c => raw += c);
    return req.on('end', () => {
      const name = String(JSON.parse(raw || '{}').name || '').trim().replace(/^\/?r\//i, '').trim();
      if (name && !SUBS.some(x => x.name.toLowerCase() === name.toLowerCase())) {
        SUBS.push({ id: `s${SUBS.length + 9}`, name, why: null, focus: null, time_window: 'month', source: 'manual', researched_at: null });
      }
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ subreddit: SUBS[SUBS.length - 1] }));
    });
  }
  if (/^\/api\/social\/clients\/[^/]+\/subreddits\/[^/]+$/.test(url) && req.method === 'PATCH') {
    const id = url.split('/').pop();
    let raw = ''; req.on('data', c => raw += c);
    return req.on('end', () => {
      const patch = JSON.parse(raw || '{}');
      const row = SUBS.find(x => x.id === id);
      if (row) Object.assign(row, patch);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ subreddit: row || null }));
    });
  }
  if (/^\/api\/social\/clients\/[^/]+\/subreddits\/[^/]+$/.test(url) && req.method === 'DELETE') {
    const id = url.split('/').pop();
    SUBS = SUBS.filter(x => x.id !== id);
    res.writeHead(204); return res.end();
  }
  // Back to empty, so a drive starts from the state the screen's first
  // action exists for however many times it is run.
  if (url === '/__subs/reset') {
    SUBS = []; SUBS_SUGGEST_CALLS = 0;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end('{"ok":true}');
  }
  // What the page asked the subreddit list for, so a drive can read it back.
  if (url === '/__subs') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ subs: SUBS, suggestCalls: SUBS_SUGGEST_CALLS }));
  }
  // Shared's batch export. Records the query so a drive can check which
  // posts the page asked for, and counts them back in the headers.
  if (/^\/api\/social\/clients\/[^/]+\/batches\/[^/]+\/export/.test(url)) {
    const asked = (/[?&]posts=([^&]*)/.exec(req.url) || [])[1];
    const ids = asked ? decodeURIComponent(asked).split(',').filter(Boolean)
                      : (API['/api/social/clients/c1/posts'] || []).map(p => p.id);
    LAST_SOCIAL_EXPORT = { query: req.url, ids };
    const zip = Buffer.from('504b0506000000000000000000000000000000000000', 'hex');
    res.writeHead(200, {
      'Content-Type': 'application/zip',
      'Content-Disposition': 'attachment; filename="social-2026-10-31.zip"',
      'X-Export-Posts': String(ids.length),
      'X-Export-Assets': String(ids.length),
      'X-Export-Missing': '0',
      'Access-Control-Expose-Headers': 'X-Export-Posts, X-Export-Assets, X-Export-Missing',
    });
    return res.end(zip);
  }
  // What the last batch download asked for, so a drive can read it back.
  if (url === '/__last-social-export') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(LAST_SOCIAL_EXPORT || null));
  }
  // The Launch export. Serves a real zip with the counts in headers, and
  // ?short=1 reproduces a batch whose provider links have expired.
  if (/^\/api\/ad-creatives\/batches\/[^/]+\/export$/.test(url)) {
    const short = /short=1/.test(req.url);
    const zip = Buffer.from('504b0506000000000000000000000000000000000000', 'hex'); // empty zip
    res.writeHead(200, {
      'Content-Type': 'application/zip',
      'Content-Disposition': 'attachment; filename="ads-meta-2026-10-20.zip"',
      'X-Export-Assets': short ? '1' : '3',
      'X-Export-Missing': short ? '2' : '0',
    });
    return res.end(zip);
  }
  if (/^\/api\/competitor-ads\/clients\/[^/]+\/competitors$/.test(url) && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ competitors: COMPETITORS }));
  }
  if (/^\/api\/competitor-ads\/clients\/[^/]+\/competitors$/.test(url) && req.method === 'POST') {
    let raw = ''; req.on('data', c => raw += c);
    return req.on('end', () => {
      const b = JSON.parse(raw || '{}');
      const row = { id: NEXT_COMPETITOR_ID++, name: b.name || b.domain, domain: b.domain || null,
        reason: null, region: 'GB', source: 'manual', last_ad_count: null, last_pulled_at: null, last_run_id: null };
      COMPETITORS.push(row);
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(row));
    });
  }
  if (/^\/api\/competitor-ads\/clients\/[^/]+\/competitors\/\d+$/.test(url) && req.method === 'PATCH') {
    let raw = ''; req.on('data', c => raw += c);
    return req.on('end', () => {
      const id = Number(url.split('/').pop());
      const row = COMPETITORS.find(c => c.id === id);
      if (row) Object.assign(row, JSON.parse(raw || '{}'));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(row || {}));
    });
  }
  if (/^\/api\/competitor-ads\/clients\/[^/]+\/competitors\/\d+$/.test(url) && req.method === 'DELETE') {
    const id = Number(url.split('/').pop());
    COMPETITORS = COMPETITORS.filter(c => c.id !== id);
    res.writeHead(204); return res.end();
  }
  if (/^\/api\/competitor-ads\/clients\/[^/]+\/suggestions$/.test(url)) {
    const force = /force=1/.test(req.url);
    if (force || !COMPETITORS.length) {
      COMPETITOR_SUGGEST_CALLS++;
      if (!COMPETITORS.some(c => c.domain === 'third.co')) {
        COMPETITORS.push({ id: NEXT_COMPETITOR_ID++, name: 'Third Co', domain: 'third.co',
          reason: 'Newly suggested.', region: 'GB', source: 'suggest',
          last_ad_count: null, last_pulled_at: null, last_run_id: null });
      }
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ competitors: COMPETITORS, from: (force || COMPETITOR_SUGGEST_CALLS === 1) ? 'claude' : 'stored',
      __calls: COMPETITOR_SUGGEST_CALLS }));
  }
  if (/^\/api\/competitor-ads\/clients\/[^/]+$/.test(url) && req.method === 'POST') {
    let raw = ''; req.on('data', c => raw += c);
    return req.on('end', () => {
      const b = JSON.parse(raw || '{}');
      const run = { ...COMPETITOR_RUNS[0], id: 12, query: b.query, region: b.region };
      const row = COMPETITORS.find(c => (c.domain || c.name) === b.query);
      if (row) { row.last_run_id = 12; row.last_ad_count = 2; row.last_pulled_at = new Date().toISOString(); }
      COMPETITOR_RUNS.push(run);
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ run }));
    });
  }
  if (/^\/api\/competitor-ads\/clients\/[^/]+$/.test(url) && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ configured: true, runs: COMPETITOR_RUNS }));
  }
  // Minting a client approval link.
  // Saving a composition, and renaming one. The stub used to serve no PUT at
  // all, so the editor's save ALWAYS failed here — which made the save-state
  // assertions pass for the wrong reason and made a rename impossible to
  // drive. A drive that wants a failed save now asks for one, with
  // `page.route(...).abort()`, which is the honest shape: the stub behaves
  // like the backend and the test injects the fault it is testing.
  // The fixture's own media, served for real.
  //
  // Every media URL in fixtures/composition.json used to 404. The drives saw
  // a BLACK PLAYER on every run, so 114 assertions were judging an empty
  // canvas: not one of them could tell a broken picture from a missing file,
  // and the preview's inability to draw a photograph at all went unnoticed
  // for the whole day it shipped in.
  //
  // The images carry distinguishable colour bands on purpose. A flat fixture
  // makes every pixel assertion vacuous, which this project has already
  // learned once with testsrc2's horizontal stripes.
  if (/^\/api\/brand\/file\/c1\/[\w.-]+$/.test(url)) {
    const name = url.split('/').pop();
    const f = path.join(__dirname, 'fixtures', 'media', name);
    if (fs.existsSync(f)) {
      const ext = path.extname(f);
      const type = { '.jpg': 'image/jpeg', '.png': 'image/png', '.mp4': 'video/mp4',
        '.mp3': 'audio/mpeg' }[ext] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': fs.statSync(f).size });
      return res.end(fs.readFileSync(f));
    }
  }

  // Creating a reel. This was NOT implemented, and the stub answered the POST
  // with the GET list — a 200 carrying an ARRAY — so `row.id` was undefined,
  // the editor loaded an empty state, and `onOpen(undefined)` cleared the
  // address instead of setting it.
  //
  // A design review then reported, correctly from what it could see, that
  // "`+ New` does not give the new reel an address". The product does: it
  // calls `onOpen(row.id)` and `useOpenState` writes `?open=`. The harness
  // lied, and a harness that answers an unimplemented route with 200 and the
  // wrong shape will keep manufacturing defects that do not exist.
  //
  // It also matters for what can be tested at all: a genuinely empty reel is
  // the state in which the preview must go black and the verdict must say it
  // has nothing to judge, and until now no drive could reach it.
  // A verdict, and a re-render. Both write to a log the drive reads, because
  // the claim is not "a button exists" but "pressing it sent the right verb
  // for the right item" — and a stub that answers 200 to everything proves
  // neither. `setVerdict` on the real service REFUSES to approve an item
  // whose render is not done, so the stub refuses it too: an editor that
  // offers Approve on an item the server will reject is an editor that lies.
  if (/^\/api\/compose\/batch-items\/[^/]+\/(verdict|retry)$/.test(url) && req.method === 'POST') {
    const parts = url.split('/');
    const verb = parts[parts.length - 1];
    const itemId = parts[parts.length - 2];
    let raw = ''; req.on('data', c => raw += c);
    return req.on('end', () => {
      let body = {};
      try { body = JSON.parse(raw || '{}'); } catch { /* keep the empty one */ }
      batchActions.push({ verb, itemId, verdict: body.verdict || null });
      const item = (API['/api/compose/batches/vb1'].items || [])
        .find((i) => i.id === itemId);
      if (verb === 'verdict' && body.verdict === 'approved'
        && item && item.render_status !== 'done') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
          error: 'This item has not finished rendering, so there is nothing to approve yet.',
        }));
      }
      if (item) {
        if (verb === 'verdict') item.verdict = body.verdict || 'pending';
        else { item.verdict = 'pending'; item.render_status = 'queued'; item.state = 'queued'; }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(item || { id: itemId }));
    });
  }

  // Put the batch back as it was briefed.
  //
  // The verdict and retry routes MUTATE the fixture, which is the point —
  // an approval has to be visible afterwards. That makes the batch section
  // of the drive depend on how many times the file has been run against one
  // stub: pass on a fresh one, fail on the second. CI starts a fresh stub,
  // so this would have been green there and red on anyone's desk, which is
  // the worst shape a test can have.
  if (url === '/__reset-batch' && req.method === 'POST') {
    const items = API['/api/compose/batches/vb1'].items;
    items[0].verdict = 'approved';
    items[1].verdict = 'pending'; items[1].render_status = 'done'; items[1].state = 'rendered';
    items[2].verdict = 'pending'; items[2].render_status = 'failed'; items[2].state = 'failed';
    items[3].verdict = 'pending';
    batchActions.length = 0;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true }));
  }

  // What the drive reads back to see which verb was sent for which item.
  if (url === '/__batch-actions') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(batchActions));
  }

  if (/^\/api\/compose\/clients\/[^/]+\/compositions$/.test(url) && req.method === 'POST') {
    let raw = ''; req.on('data', c => raw += c);
    return req.on('end', () => {
      let body = {};
      try { body = JSON.parse(raw || '{}'); } catch { /* keep the empty one */ }
      nextCompositionId += 1;
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        id: nextCompositionId,
        client_id: url.split('/')[4],
        title: body.title !== undefined ? body.title : 'Untitled',
        // The whole point of this row: `data` really is empty, the way the
        // real service returns it for a new composition.
        data: body.data || { version: 1, size: { width: 1080, height: 1920 }, fps: 30, sources: {}, tracks: [] },
        status: 'draft',
        updated_at: '2026-11-10T09:00:00Z',
      }));
    });
  }

  if (/^\/api\/compose\/compositions\/\d+$/.test(url) && req.method === 'PUT') {
    let raw = ''; req.on('data', c => raw += c);
    return req.on('end', () => {
      let body = {};
      try { body = JSON.parse(raw || '{}'); } catch { /* keep the empty one */ }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        id: Number(url.split('/').pop()), client_id: 'c1',
        title: body.title !== undefined ? body.title : 'Atlas showroom reel',
        status: 'draft', updated_at: '2026-11-09T09:05:00Z',
      }));
    });
  }
  if (/^\/api\/approvals\/clients\/[^/]+\/links$/.test(url) && req.method === 'POST') {
    let raw = ''; req.on('data', c => raw += c);
    return req.on('end', () => {
      fs.appendFileSync(__dirname + '/approval-links.log', raw + '\n');
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ public_url: 'http://127.0.0.1:4599/approve/tok123', link: { id: 1 } }));
    });
  }
  // The public page the client opens. One concept with three sizes, copy long
  // enough to be clipped on two of the three surfaces.
  if (url === '/stub-ad.png') {
    // Inline rather than read from disk. This used to be
    // fs.readFileSync(__dirname + '/ad.png'), and that file has never existed
    // here — so the first drive to request it threw inside the request
    // handler and killed the whole stub. Every drive after it then failed
    // with ERR_CONNECTION_REFUSED in about a second, which reads as "the
    // drives are broken" rather than "the fixture server is dead".
    // A 1x1 transparent PNG needs no file, cannot go missing, and is enough
    // for a drive that only cares that an image element has a source.
    res.writeHead(200, { 'Content-Type': 'image/png' });
    return res.end(PIXEL_PNG);
  }
  // A social batch sent for approval. The caption is long enough to clip on
  // every surface, which is the thing the preview exists to show.
  if (url === '/api/approvals/public/tok-social') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      title: 'Social batch — Hillcroft Gardens', client: { name: 'Hillcroft Gardens' },
      expires_at: '2026-11-14T00:00:00Z', responses: [], creatives: [],
      posts: [
        { id: 'sp1', platform: 'instagram', kind: 'post',
          hook: 'Start with one bed, not the whole garden',
          caption: 'Every client who has ever regretted a garden did the whole thing at once. One bed teaches you the light, the drainage and what the dog walks through, and it costs a tenth of finding out the hard way across four hundred square metres.',
          hashtags: ['gardendesign', 'plantingdesign'],
          image_urls: ['/stub-ad.png'], media: [] },
        { id: 'sp2', platform: 'tiktok', kind: 'reel',
          hook: 'Autumn is the planting season',
          caption: 'Nobody believes this until the second spring, when the autumn-planted beds are a month ahead of everything put in during May.',
          hashtags: [], image_urls: [], media: [{ id: 'm1', kind: 'video', url: '/stub-ad.png' }] },
      ],
    }));
  }
  if (url === '/api/approvals/public/tok123') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      title: 'Ad creative — Oculi Mundi', client: { name: 'Oculi Mundi' },
      expires_at: '2026-11-14T00:00:00Z', responses: [], posts: [],
      creatives: [{
        id: 'cr1', framework: 'PAS', angle: 'Longevity',
        headline: 'Enamel bowls built to outlive the kitchen they sit in',
        body: 'Vitreous enamel over heavy-gauge steel, the way it was made before anyone thought to make it cheaper. The ones in our own studio kitchen date from 2009 and have been through a dishwasher most weeks since.',
        cta: 'Shop the range',
        images: [
          { id: 'i1', url: '/stub-ad.png', aspect_ratio: '1:1', media_type: 'image' },
          { id: 'i2', url: '/stub-ad.png', aspect_ratio: '4:5', media_type: 'image' },
          { id: 'i3', url: '/stub-ad.png', aspect_ratio: '9:16', media_type: 'image' },
        ],
      }],
    }));
  }
  // ── Database → Publications ───────────────────────────────────────────────
  // 620 publications, so "delete all matching" exceeds the 500 the list draws
  // — the exact case where the old button deleted 120 nobody had seen.
  if (!global.__PUBS) {
    const regions = ['UK', 'US', 'DE', 'FR', 'IT'];
    const tiers = ['1', '2', '3', ''];
    global.__PUBS = Array.from({ length: 620 }, (_, i) => ({
      id: `o${i + 1}`,
      name: i === 0 ? 'Dezeen' : i === 1 ? 'Wallpaper' : `Publication ${i + 1}`,
      domain: i === 0 ? 'dezeen.com' : `pub${i + 1}.example`,
      tier: tiers[i % 4],
      coverage: (i * 7) % 40,
      contacts: (i * 3) % 9,
      region: regions[i % 5],
      rss_status: i % 3 === 0 ? 'found' : i % 3 === 1 ? 'none' : null,
      rss_url: i % 3 === 0 ? `https://pub${i + 1}.example/feed` : null,
    }));
  }
  if (/^\/api\/pr\/outlets(\?|$)/.test(url) && req.method === 'GET') {
    const q = (req.url.match(/[?&]q=([^&]*)/) || [])[1];
    const term = q ? decodeURIComponent(q).toLowerCase() : '';
    const items = term
      ? global.__PUBS.filter((o) => o.name.toLowerCase().includes(term) || (o.domain || '').toLowerCase().includes(term))
      : global.__PUBS;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ items }));
  }
  if (url === '/api/pr/outlets/bulk-delete' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; });
    return req.on('end', () => {
      let ids = [];
      try { ids = (JSON.parse(body || '{}').ids) || []; } catch { /* ignore */ }
      const gone = new Set(ids);
      global.__PUBS = global.__PUBS.filter((o) => !gone.has(o.id));
      global.__LAST_BULK = ids.length;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ deleted: ids.length }));
    });
  }
  if (url === '/__pubs') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ count: global.__PUBS.length, lastBulk: global.__LAST_BULK || 0 }));
  }
  if (url === '/__pubs/reset') {
    global.__PUBS = null; global.__LAST_BULK = 0;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end('{"ok":true}');
  }
  const outletOne = url.match(/^\/api\/pr\/outlets\/(o\d+)$/);
  if (outletOne && req.method === 'GET') {
    const o = (global.__PUBS || []).find((x) => x.id === outletOne[1]) || {};
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ...o, summary: 'A design title.', notes: '', journalists: [], coverage: [] }));
  }

  // ── Biz dev → Leads ───────────────────────────────────────────────────────
  if (!global.__LEADS) {
    global.__LEADS = [
      { id: 'l1', company_name: 'Northgate Studio', url: 'https://northgate.example', email: 'hello@northgate.example', referral_source: 'Referral', source: 'manual', status: 'drafted', created_at: '2026-10-20T09:00:00Z' },
      { id: 'l2', company_name: 'Falcon Workshop', url: 'https://falcon.example', email: null, referral_source: null, source: 'public', status: 'sent', created_at: '2026-10-22T09:00:00Z' },
      { id: 'l3', company_name: 'Morrow Comms', url: 'https://morrowcomms.com', email: null, referral_source: null, source: 'manual', status: 'archived', created_at: '2026-09-02T09:00:00Z' },
      { id: 'l4', company_name: 'Hillcroft Gardens', url: 'https://hillcroft.example', email: 'd@hillcroft.example', referral_source: 'Instagram', source: 'public', status: 'booked', created_at: '2026-10-28T09:00:00Z' },
    ];
  }
  if (url === '/api/leads' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(global.__LEADS));
  }
  const leadOne = url.match(/^\/api\/leads\/(l\d+)$/);
  if (leadOne && req.method === 'PATCH') {
    let body = '';
    req.on('data', (c) => { body += c; });
    return req.on('end', () => {
      let patch = {};
      try { patch = JSON.parse(body || '{}'); } catch { /* ignore */ }
      const l = global.__LEADS.find((x) => x.id === leadOne[1]);
      if (l && patch.status) l.status = patch.status;
      global.__LAST_PATCH = { id: leadOne[1], ...patch };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(l || {}));
    });
  }
  if (leadOne && req.method === 'DELETE') {
    global.__LEADS = global.__LEADS.filter((x) => x.id !== leadOne[1]);
    global.__LAST_LEAD_DELETE = leadOne[1];
    res.writeHead(204);
    return res.end();
  }
  if (url === '/__leads') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      leads: (global.__LEADS || []).map((l) => ({ id: l.id, status: l.status })),
      lastPatch: global.__LAST_PATCH || null,
      lastDelete: global.__LAST_LEAD_DELETE || null,
    }));
  }
  if (url === '/__leads/reset') {
    global.__LEADS = null; global.__LAST_PATCH = null; global.__LAST_LEAD_DELETE = null;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end('{"ok":true}');
  }

  // ── Database → Journalists (the contact library) ──────────────────────────
  // Sorting is the thing under test, so the fixture sorts the way the server
  // does: the chosen expression, NULLS LAST in both directions, created_at as
  // the tie-break. 420 rows so the 200-row page is a page.
  if (!global.__LIB) {
    const outlets = ['Dezeen', 'Wallpaper', 'Architects Journal', null];
    const countries = ['UK', 'US', 'DE', null];
    const first = ['Amy', 'Ben', 'Cara', 'Dan', 'Eve', 'Finn', 'Gale', 'Huw'];
    const last = ['Zephyr', 'Young', 'Xu', 'Walsh', 'Vaughan', 'Usher', 'Tate', 'Sands'];
    global.__LIB = Array.from({ length: 420 }, (_, i) => ({
      id: `k${i + 1}`,
      name: `${first[i % 8]} ${last[(i * 3) % 8]}${i > 63 ? ' ' + i : ''}`,
      email: i % 7 === 0 ? null : `c${i + 1}@example.com`,
      company: null,
      outlet_name: outlets[i % 4],
      country: countries[i % 4],
      beats: i % 3 === 0 ? ['architecture'] : ['interiors'],
      tags: [],
      client_ids: [],
      total_sent: (i * 13) % 50,
      total_opened: (i * 7) % 40,
      total_clicked: (i * 3) % 20,
      total_replied: (i * 5) % 11,
      created_at: new Date(Date.UTC(2026, 0, 1 + (i % 300))).toISOString(),
    }));
  }
  if (/^\/api\/outreach\/contacts\/library(\?|$)/.test(url)) {
    const qs = new URL(req.url, 'http://x').searchParams;
    const term = (qs.get('search') || '').toLowerCase();
    let rows = global.__LIB.filter((r) => !term
      || (r.name || '').toLowerCase().includes(term)
      || (r.email || '').toLowerCase().includes(term)
      || (r.outlet_name || '').toLowerCase().includes(term));
    const SORTS = {
      name: (r) => (r.name || '').toLowerCase(),
      email: (r) => (r.email == null ? null : r.email.toLowerCase()),
      outlet: (r) => (r.outlet_name == null ? null : r.outlet_name.toLowerCase()),
      country: (r) => (r.country == null ? null : r.country.toLowerCase()),
      beat: (r) => (r.beats || []).join(',').toLowerCase(),
      created_at: (r) => r.created_at,
      total_sent: (r) => r.total_sent,
      total_replied: (r) => r.total_replied,
    };
    const key = SORTS[qs.get('sort')] ? qs.get('sort') : 'created_at';
    const asc = (qs.get('dir') || '').toLowerCase() === 'asc' && SORTS[qs.get('sort')];
    const get = SORTS[key];
    rows = [...rows].sort((a, b) => {
      const x = get(a); const y = get(b);
      // NULLS LAST, whichever way the column is sorted.
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      if (x < y) return asc ? -1 : 1;
      if (x > y) return asc ? 1 : -1;
      return a.created_at < b.created_at ? 1 : -1;
    });
    const total = rows.length;
    const limit = Math.min(1000, Number(qs.get('limit')) || 200);
    const offset = Number(qs.get('offset')) || 0;
    const page = rows.slice(offset, offset + limit);
    global.__LAST_LIB_QUERY = { sort: qs.get('sort'), dir: qs.get('dir'), search: qs.get('search') || '' };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(qs.get('include_count') ? { rows: page, total } : page));
  }
  if (url === '/api/outreach/contacts/library/delete-by-filter' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; });
    return req.on('end', () => {
      let b = {};
      try { b = JSON.parse(body || '{}'); } catch { /* ignore */ }
      const term = (b.search || '').toLowerCase();
      const keep = global.__LIB.filter((r) => term
        && !((r.name || '').toLowerCase().includes(term)
          || (r.email || '').toLowerCase().includes(term)
          || (r.outlet_name || '').toLowerCase().includes(term)));
      const deleted = global.__LIB.length - keep.length;
      global.__LIB = term ? keep : [];
      global.__LAST_FILTER_DELETE = { expected_count: b.expected_count, deleted: term ? deleted : 420 };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ deleted: global.__LAST_FILTER_DELETE.deleted }));
    });
  }
  // Prompt caching: one feature in each of the three states, so the drive
  // can check that "wasting" is told apart from "working".
  if (/^\/api\/settings\/usage\/cache(\?|$)/.test(url)) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      window_days: 30,
      totals: { calls: 1840, read_tokens: 41_200_000, write_tokens: 3_100_000, plain_tokens: 22_400_000,
        saved_usd: 88.4102, spent_usd: 412.88, hit_rate: 61.8 },
      features: [
        { feature: 'report_narrative', calls: 620, models: ['claude-opus-5'], read_tokens: 38_000_000,
          write_tokens: 900_000, plain_tokens: 2_100_000, hit_rate: 92.7, saved_usd: 102.4, spent_usd: 180.2, state: 'working' },
        { feature: 'ad_creative', calls: 410, models: ['claude-opus-5'], read_tokens: 0,
          write_tokens: 2_100_000, plain_tokens: 1_200_000, hit_rate: 0, saved_usd: -7.88, spent_usd: 96.1, state: 'wasting' },
        { feature: 'ai_visibility_scan', calls: 700, models: ['claude-opus-5'], read_tokens: 0,
          write_tokens: 0, plain_tokens: 18_900_000, hit_rate: 0, saved_usd: 0, spent_usd: 130.4, state: 'uncached' },
        { feature: 'contact_tidy', calls: 2, models: [], read_tokens: 1000, write_tokens: 0,
          plain_tokens: 2000, hit_rate: 33.3, saved_usd: 0.002, spent_usd: 0.18, state: 'quiet' },
      ],
    }));
  }
  if (url === '/api/outreach/tags') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end('[]');
  }
  if (url === '/__lib') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ lastQuery: global.__LAST_LIB_QUERY || null, count: (global.__LIB || []).length }));
  }

  if (url.startsWith('/api/')) {
    // The strategist thread starts empty, which is when the suggested
    // questions render. Without this the drive found zero chips and its wrap
    // assertions passed on an empty selector.
    if (url === '/api/chat/c1' && /thread=strategist/.test(req.url)) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end('[]');
    }
    if (process.env.STUB_EMPTY_QUEUE === '1' && url === '/api/strategist/briefings/b1') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ...API[url], recommendations: [], synthesis: '### What changed\n\nFirst briefing. All figures are opening baselines.' }));
    }
    const body = API[url];
    if (body === undefined) { res.writeHead(404, {'Content-Type':'application/json'}); return res.end('{"error":"stub: no route"}'); }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(body));
  }
  let f = path.join(DIST, url === '/' ? 'index.html' : url);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(DIST, 'index.html');
  const ext = path.extname(f);
  const type = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.gif':'image/gif', '.png':'image/png', '.svg':'image/svg+xml' }[ext] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': type });
  res.end(fs.readFileSync(f));
};

http.createServer((req, res) => {
  try {
    handler(req, res);
  } catch (err) {
    // Loud, so a broken fixture is findable, and survivable, so the run goes
    // on. Headers may already be sent, in which case there is nothing to say
    // but the socket still has to be closed.
    console.error(`stub: ${req.method} ${req.url} threw`, err && err.message);
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' });
    try { res.end('{"error":"stub: handler threw"}'); } catch { /* socket gone */ }
  }
}).listen(4599, () => console.log('stub on 4599'));
