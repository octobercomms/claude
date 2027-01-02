// The SEO content autopilot: a scheduled job that writes articles, illustrates
// them, and puts them on a client's WordPress.
//
// The property this file exists for is the one that cannot be seen by reading
// a result: nothing it does may publish live. Everything else here is
// recoverable — a bad image is deleted, a weak article is rewritten — but an
// autopilot that posts to a client's public site is a thing the client finds
// out about from Google, and Corbel's whole content pipeline was built around not
// doing it.
//
//   node tests/content-autopilot.test.js

const assert = require('assert');
const fs = require('fs');
const path = require('path');

let passed = 0;
const ok = (what, fn) => { fn(); passed += 1; console.log(`PASS  ${what}`); };

const SRC = (f) => fs.readFileSync(path.join(__dirname, '../src', f), 'utf8');

// Source with the comments taken out.
//
// Needed because these guards search for the names of things that must not be
// called, and the file explains at length why it does not call them. A first
// cut asserted on the raw source and failed on its own prose — the same way a
// route guard earlier this month read `router.param('searchId')` out of the
// comment that described it.
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

// ── nothing here can publish ────────────────────────────────────────────────

const autopilotSrc = code(SRC('services/contentAutopilot.js'));
const autopilotRaw = SRC('services/contentAutopilot.js');

ok('the autopilot never calls the publisher that can go live', () => {
  // contentPublish.publish takes a statusOverride and will happily set
  // status: 'publish' on wp/v2, or flip a Shopify article live. Reaching it
  // from a scheduled job is one argument away from auto-publishing, and the
  // argument would be added by someone who did not know why it was not there.
  assert.ok(!/require\(['"]\.\/contentPublish['"]\)/.test(autopilotSrc),
    'the autopilot requires contentPublish — the one code path that can publish live');
  assert.ok(!/contentPublish\.publish/.test(autopilotSrc));
});

ok('and posts only to the plugin route', () => {
  assert.ok(/october-mi\/v1\/draft/.test(autopilotSrc),
    'the autopilot is not posting to the plugin draft route');
  assert.ok(!/wp-json\/wp\/v2/.test(autopilotSrc),
    'the autopilot posts to wp/v2, which bypasses the plugin entirely');
});

// ── publishing live: two gates, and the site holds the second ───────────────
//
// This used to assert that nothing could publish, full stop. That is no longer
// true and the claim was too broad even then: Google's scaled content abuse
// policy is method-agnostic, so a review gate is a choice about who carries
// the risk, not a rule. Daniel asked for the option, off by default.
//
// What has to stay true is subtler and more important. The platform may ASK to
// publish; the SITE decides. If the plugin honoured a status simply because
// the caller sent one, anyone holding a leaked pairing secret could post live
// content to a client's site under their name.

const PLUGIN_REST = fs.readFileSync(
  path.join(__dirname, '../../../october-mi-wp/includes/class-octobermi-rest.php'), 'utf8');

ok('the plugin decides the status from its own setting, not from the request', () => {
  assert.ok(/allow_platform_publish/.test(PLUGIN_REST),
    'the plugin no longer consults a site setting before publishing');
  // The status must be computed from BOTH the request and the setting. A
  // version that assigns the requested status directly is the failure.
  assert.ok(/\$status\s*=\s*\(\s*'publish'\s*===\s*\$wanted\s*&&\s*\$allowed\s*\)/.test(PLUGIN_REST),
    'the post status is not gated on the site setting — a leaked pairing secret could publish '
    + "live content to a client's site");
  assert.ok(!/'post_status'\s*=>\s*\$wanted/.test(PLUGIN_REST),
    'the plugin passes the requested status straight to wp_insert_post');
});

ok('and defaults to draft when the site has not opted in', () => {
  assert.ok(/\?\s*'publish'\s*:\s*'draft'/.test(PLUGIN_REST),
    'the fallback is not draft');
  const SETTINGS = fs.readFileSync(
    path.join(__dirname, '../../../october-mi-wp/includes/class-octobermi-settings.php'), 'utf8');
  assert.ok(/'allow_platform_publish'\s*=>\s*false/.test(SETTINGS),
    'the site setting does not default to false, so a site publishes live the moment it pairs');
});

ok('Corbel asks rather than tells, and defaults to draft', () => {
  assert.ok(/status: publishMode === 'auto' \? 'publish' : 'draft'/.test(autopilotSrc),
    'the push does not send a status derived from the configured publish mode');
  assert.ok(/publishMode = 'draft'/.test(autopilotSrc),
    "pushDraft's default publish mode is not draft");
});

ok('and records what the site did, not what it asked for', () => {
  // A run that asks to publish against a site that has not opted in gets
  // drafts. Recording the request would make a report claim articles are live
  // when they are sitting in a queue.
  const fn = autopilotSrc.slice(autopilotSrc.indexOf('async function pushDraft'));
  assert.ok(/status: res\.data\?\.status === 'publish'/.test(fn),
    'the result status is assumed rather than read from the plugin response');
  assert.ok(/if \(res\.status === 'publish'\) publishedLive/.test(autopilotSrc),
    'the live count is not driven by what the site actually did');
});

ok('and says so when the site refused', () => {
  assert.ok(/has not allowed it/.test(autopilotSrc),
    'a run that asked to publish and got drafts back says nothing, which reads as success');
});

// ── the schedule ────────────────────────────────────────────────────────────

const autopilot = require('../src/services/contentAutopilot');
const MON = new Date('2026-11-30T08:00:00Z');   // a Monday
const TUE = new Date('2026-12-01T08:00:00Z');

ok('a weekly client runs on its weekday and not on others', () => {
  const cfg = { enabled: true, cadence: 'weekly', day_of_week: 1, last_run_at: null };
  assert.strictEqual(autopilot.isDue(cfg, MON), true);
  assert.strictEqual(autopilot.isDue(cfg, TUE), false, 'it ran on the wrong day');
});

ok('switched off means switched off', () => {
  assert.strictEqual(autopilot.isDue({ enabled: false, cadence: 'weekly', day_of_week: 1 }, MON), false);
});

ok('it does not run twice in one day', () => {
  // The cron fires daily. Without the elapsed-days check a weekly client would
  // be written every single morning, and the first anyone knows is 30 articles
  // in a client's Drafts queue.
  const cfg = { enabled: true, cadence: 'weekly', day_of_week: 1, last_run_at: '2026-11-30T07:10:00Z' };
  assert.strictEqual(autopilot.isDue(cfg, MON), false);
});

ok('a fortnightly client skips the Monday in between', () => {
  const lastWeek = { enabled: true, cadence: 'fortnightly', day_of_week: 1, last_run_at: '2026-11-23T07:10:00Z' };
  assert.strictEqual(autopilot.isDue(lastWeek, MON), false, 'fortnightly ran weekly');
  const twoWeeks = { ...lastWeek, last_run_at: '2026-11-16T07:10:00Z' };
  assert.strictEqual(autopilot.isDue(twoWeeks, MON), true);
});

ok('a missed run happens at the next opportunity, not a cycle later', () => {
  // Measured from last_run_at rather than a calendar. If the box is down on
  // the first Monday of the month, a calendar-based monthly schedule skips
  // that client entirely and nobody notices for five weeks.
  const stale = { enabled: true, cadence: 'monthly', day_of_week: 1, last_run_at: '2026-09-07T07:10:00Z' };
  assert.strictEqual(autopilot.isDue(stale, MON), true);
});

// ── the image reaches the client's site ─────────────────────────────────────

const { absoluteFor, escapeAttr } = autopilot._internals;

ok('the illustration is absolute even with no base URL configured', () => {
  // The original read process.env.PUBLIC_BASE_URL with no fallback and
  // returned the relative path when it was unset — a broken image in every
  // WordPress draft. Unset is the normal case, not the exception: nothing
  // else in the autopilot path needs that variable, so nobody would have set
  // it, and the failure only appears on the client's site.
  const saved = process.env.PUBLIC_BASE_URL;
  delete process.env.PUBLIC_BASE_URL;
  try {
    const url = absoluteFor('/api/brand/file/c1/hero-123.png');
    assert.ok(/^https:\/\//.test(url),
      `with no PUBLIC_BASE_URL the image src is "${url}", which renders as a broken image on the `
      + "client's own site");
    assert.ok(!url.includes('.com//'), 'double slash between host and path');
  } finally {
    if (saved === undefined) delete process.env.PUBLIC_BASE_URL;
    else process.env.PUBLIC_BASE_URL = saved;
  }
});

ok('the illustration is linked absolutely', () => {
  // The post lives on the client's domain and the image lives on Corbel. A
  // relative src renders as a broken image in wp-admin, which is exactly the
  // kind of fault that looks like the whole feature is broken.
  process.env.PUBLIC_BASE_URL = 'https://platform.octobercomms.com';
  const url = absoluteFor('/api/brand/file/c1/hero-123.png');
  assert.ok(/^https:\/\//.test(url), `got "${url}"`);
  assert.ok(url.endsWith('/api/brand/file/c1/hero-123.png'));
  assert.ok(!url.includes('.com//'), 'double slash between host and path');
});

ok('an already-absolute URL is left alone', () => {
  const u = 'https://cdn.example.com/x.png';
  assert.strictEqual(absoluteFor(u), u);
});

ok('alt text cannot break out of the tag', () => {
  // Alt text is written by a model from an article title the client chose.
  // A quote in it ends the attribute and everything after is markup on the
  // client's live site.
  const out = escapeAttr('A "bold" take on <design> & value');
  assert.ok(!/[<>]/.test(out), `unescaped angle bracket in "${out}"`);
  assert.ok(!out.includes('"'), 'an unescaped quote survived');
  assert.ok(out.includes('&quot;') && out.includes('&amp;'));
});

// ── the pictures are not tacky AI graphs ────────────────────────────────────

const style = require('../src/services/contentStyle');
const { NEGATIVE_FLOOR } = style._internals;

ok('every prompt carries the floor, whatever the moodboard says', () => {
  // Daniel's actual requirement: "really good quality images and not just
  // tacky AI graphs". Leaving that to a model to re-infer from a moodboard
  // each time means it holds until the day it doesn't, so it is a constant.
  for (const must of [/charts?/i, /infographic/i, /No text/i, /logos?/i, /handshakes/i]) {
    assert.ok(must.test(NEGATIVE_FLOOR), `the floor no longer excludes ${must}`);
  }
});

ok('the floor forbids photorealism of things that do not exist', () => {
  // Editorial illustration was chosen over photography deliberately: a
  // photoreal image of a building nobody built, published under an
  // architecture client's byline, is a credibility problem image quality
  // cannot fix.
  assert.ok(/photorealistic/i.test(NEGATIVE_FLOOR));
  assert.ok(/identifiable people/i.test(NEGATIVE_FLOOR));
});

ok('style and subject are briefed separately', () => {
  const src = SRC('services/contentStyle.js');
  // The concept call must not be allowed to talk about style. One call doing
  // both lets the model quietly restyle to suit the subject, which is the
  // drift the moodboard exists to prevent.
  assert.ok(/Say nothing about style, colour,\s*\n?medium or rendering/.test(src),
    'the concept prompt no longer forbids describing style, so each article can drift');
  assert.ok(/You never describe subject matter — only treatment/.test(src),
    'the style brief is allowed to name subjects, so it will describe the moodboard\'s contents '
    + 'instead of its look and every illustration will be of the same thing');
});

ok('the derived brief is stored, not re-derived per image', () => {
  const src = SRC('services/contentStyle.js');
  assert.ok(/INSERT INTO content_image_styles/.test(src), 'the brief is not persisted');
  assert.ok(/SELECT \* FROM content_image_styles WHERE client_id/.test(src),
    'generateHero does not read a stored brief — if it re-reads the board per image, '
    + 'two articles a week apart get two different interpretations and the look drifts');
});

ok('a client with no style set up gets no image rather than a generic one', () => {
  const src = SRC('services/contentStyle.js');
  assert.ok(/if \(!styleBrief\) return null;/.test(src),
    'generateHero runs without a style brief — unbriefed Firefly output is exactly the stock '
    + 'AI look the moodboard was asked for to avoid');
});

// ── the draft is written once ───────────────────────────────────────────────

ok('the autopilot does not insert a second copy of the draft', () => {
  // generateDraft writes the row itself and returns it. An earlier cut of this
  // inserted the returned object again, so every scheduled article appeared
  // twice in Organic → Draft, and the duplicate had no slug or meta title.
  assert.ok(!/INSERT INTO content_drafts/.test(autopilotSrc),
    'the autopilot inserts into content_drafts, which generateDraft has already done');
});

ok('the topic is marked off so the next run moves on', () => {
  assert.ok(/UPDATE content_topic_clusters SET status = 'drafted'/.test(autopilotSrc),
    'the cluster is never marked drafted, so every run writes the same article again');
});

// ── it stops when the money runs out ────────────────────────────────────────

ok('the budget is checked per article, not once per run', () => {
  const loop = autopilotSrc.slice(autopilotSrc.indexOf('for (const topic of topics)'));
  assert.ok(/taskCapReached/.test(loop),
    'the cap is checked outside the loop or not at all — a run of five articles that starts '
    + 'under the cap finishes well over it, unattended, on a schedule');
});

ok('and the budget task covers what this actually spends', () => {
  const sql = fs.readFileSync(path.join(__dirname, '../migrations/261_content_autopilot.sql'), 'utf8');
  assert.ok(/'content_autopilot'/.test(sql), 'no budget task was created for a job nobody watches');
  for (const feature of ['content_draft', 'content_image_style']) {
    assert.ok(sql.includes(`'${feature}'`), `the budget does not cover ${feature}`);
  }
  // The feature label has to match what the code actually bills under, or the
  // cap is counting a feature nothing uses and will never trigger.
  assert.ok(/feature: 'content_draft'/.test(SRC('services/contentDraft.js')),
    'the draft generator does not bill to content_draft, so the cap counts nothing');
  assert.ok(/feature: 'content_image_style'/.test(SRC('services/contentStyle.js')),
    'the image prompting does not bill to content_image_style');
});

// ── a run that does nothing says so ─────────────────────────────────────────

ok('every outcome is recorded, including the empty ones', () => {
  // The failure mode of every scheduled job: the AM believes the blog is
  // filling itself and finds out in a quarterly review that it stopped in
  // week two.
  assert.ok(/INSERT INTO content_autopilot_runs/.test(autopilotSrc));
  for (const reason of [/No planned topics left/, /No paired October MI WordPress plugin/]) {
    assert.ok(reason.test(autopilotSrc), `a run can end for a reason nobody is told about: ${reason}`);
  }
});

ok('and says it in words an account manager can act on', () => {
  assert.ok(/Organic → Topic map/.test(autopilotSrc),
    'the empty-queue message does not say where to add more topics');
  assert.ok(/Integrations/.test(autopilotSrc),
    'the no-connector message does not say where to connect WordPress');
});

// ── the routes are scoped to a client ───────────────────────────────────────

ok('every autopilot and moodboard route sits behind client access', () => {
  // These are all /clients/:clientId/… and the router gates that at the top.
  // Without it, any logged-in user reads and rewrites another client's
  // moodboard and switches their blog on. Asserted against the middleware
  // Express will actually run, not against the source.
  const router = require('../src/routes/seoSuite');
  const guards = router.stack.filter(l => !l.route);
  assert.ok(guards.length >= 3,
    `the Organic router has ${guards.length} router-level guards — client scoping has been removed`);
  const names = guards.map(l => l.handle.name);
  assert.ok(names.includes('authenticate'), 'the Organic router no longer authenticates');

  const mine = router.stack
    .filter(l => l.route && /autopilot|image-style/.test(l.route.path))
    .map(l => l.route.path);
  assert.ok(mine.length >= 8, `only ${mine.length} of the new routes registered`);
  for (const p of mine) {
    assert.ok(p.startsWith('/clients/:clientId/'),
      `${p} is not under /clients/:clientId, so the router's client guard does not cover it`);
  }
});

ok('running it by hand goes through the same code as the cron', () => {
  // A "run now" button with its own copy of the logic is a button that tests
  // something other than what the schedule does.
  const route = fs.readFileSync(path.join(__dirname, '../src/routes/seoSuite.js'), 'utf8');
  const chunk = route.slice(route.indexOf("autopilot/run"));
  assert.ok(/contentAutopilot\.runForClient/.test(chunk.slice(0, 600)),
    'the run-now route does not call runForClient');
});

console.log(`\n${passed} passed, 0 failed`);
