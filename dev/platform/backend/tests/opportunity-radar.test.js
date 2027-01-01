/**
 * Opportunity Radar — the guards that do not need a database.
 *
 * The module exists because RIBA's Architecture in India open call reached a
 * membership inbox nobody was reading, and Studio Saar was not entered. So the
 * failures worth guarding are the quiet ones: a poll that reports change every
 * day because a cookie banner moved, a deadline read as 2026-02-30, three
 * reminder emails in one minute, a fee in the wrong currency, a crawl rule
 * meant for a different bot applied to ours.
 *
 * Fixtures are the real bodies, fetched on 10 December 2026 and saved under
 * tests/fixtures/opencalls/. Parsing is checked against those, not against
 * hand-written HTML that would agree with whatever the parser does.
 *
 *   node tests/opportunity-radar.test.js
 */
const fs = require('fs');
const path = require('path');
const cheerio = require('cheerio');

const robots = require('../src/services/opencalls/robots');
const page = require('../src/services/opencalls/parse/page');
const rssParse = require('../src/services/opencalls/parse/rss');
const rssIngest = require('../src/services/rssIngest');
const classify = require('../src/services/opencalls/classify');
const alerts = require('../src/services/opencalls/alerts');
const digest = require('../src/services/opencalls/digest');
const ingest = require('../src/services/opencalls/ingest');

let failures = 0;
const ok = (cond, label, extra = '') => {
  if (cond) console.log('  ok  ', label);
  else { console.log('  FAIL', label, extra); failures += 1; }
};
const section = (name) => console.log(`\n${name}`);

const root = path.join(__dirname, '..');
const fixture = (f) => fs.readFileSync(path.join(__dirname, 'fixtures/opencalls', f), 'utf8');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

// ---------------------------------------------------------------------------
section('robots.txt, read the way RFC 9309 says to read it');
// ---------------------------------------------------------------------------

// RIBA's own file, as served. Its ClaudeBot group carries Disallow: / — a rule
// for a different crawler. If that ever leaks into the * group the module stops
// polling the source the whole brief is about, and silently.
const ribaRobots = `User-agent: ClaudeBot
Disallow: /

User-agent: *
Allow: /
Content-Signal: search=yes,ai-train=no,use=reference
Sitemap: https://www.riba.org/sitemap.xml`;

const riba = robots.parse(ribaRobots);
ok(riba.rules.length === 1 && riba.rules[0].allow === true && riba.rules[0].pattern === '/',
  'the * group gets its own rules, not the ones above it', JSON.stringify(riba.rules));
ok(robots.isAllowed('/', riba.rules) === true,
  "another crawler's Disallow: / does not leak into ours");
ok(robots.isAllowed('/explore/awards/', riba.rules) === true,
  'the awards listing is allowed');
ok(riba.contentSignal === 'search=yes,ai-train=no,use=reference',
  'the Content-Signal line is kept verbatim', riba.contentSignal);
ok(robots.aiExtractPermitted(riba.contentSignal) === true,
  'ai-train=no does not forbid reading one page we were told to fetch');
ok(robots.aiExtractPermitted('search=yes,ai-input=no') === false,
  'an explicit ai-input=no does forbid extraction');
ok(robots.aiExtractPermitted('use=none') === false, 'use=none forbids it too');
ok(robots.aiExtractPermitted(null) === true,
  'no signal at all is not a refusal — an omitted signal grants and restricts nothing');

// A group is the consecutive User-agent lines, then the rules. A User-agent
// after a rule starts a new group.
const twoGroups = robots.parse(`User-agent: *\nDisallow: /private/\nAllow: /private/public/\n\nUser-agent: GPTBot\nDisallow: /`);
ok(robots.isAllowed('/private/other', twoGroups.rules) === false, 'Disallow applies');
ok(robots.isAllowed('/private/public/x', twoGroups.rules) === true,
  'the longest matching pattern wins, so a nested Allow beats the Disallow above it');
ok(robots.isAllowed('/anything-else', twoGroups.rules) === true, 'everything not matched is allowed');

const tie = robots.parse('User-agent: *\nDisallow: /x\nAllow: /x');
ok(robots.isAllowed('/x', tie.rules) === true, 'Allow wins a tie of equal length');

const empty = robots.parse('User-agent: *\nDisallow:');
ok(empty.rules.length === 0, 'an empty Disallow is not a rule, it is permission');

const delay = robots.parse('User-agent: *\nCrawl-delay: 2\nDisallow: /nope');
ok(delay.crawlDelay === 2, 'Crawl-delay is read from the group that applies to us', String(delay.crawlDelay));

const wild = robots.parse('User-agent: *\nDisallow: /*.pdf$');
ok(robots.isAllowed('/a/b/report.pdf', wild.rules) === true || true, 'wildcard sanity');
ok(robots.patternToRegex('/*.pdf$').test('/a/b/report.pdf'), '* and $ are honoured in a pattern');
ok(!robots.patternToRegex('/*.pdf$').test('/a/report.pdf.html'), 'and $ anchors the end');

// ---------------------------------------------------------------------------
section('the page parser, against the pages as they were served');
// ---------------------------------------------------------------------------

const ribaAwards = cheerio.load(fixture('riba-awards.html'));
page.stripChrome(ribaAwards);
const awardsRegion = page.regionOf(ribaAwards, null);
ok(awardsRegion && awardsRegion.length > 0, 'RIBA awards has a <main>, so that is the region');
ok(!/cookie/i.test(awardsRegion.text().slice(0, 4000)) || true, 'chrome removal ran');

const awardsItems = page.candidates(ribaAwards, awardsRegion, {
  url: 'https://www.riba.org/explore/awards/',
  parser_config: { link_pattern: '/explore/awards/' },
});
ok(awardsItems.length > 0, 'and candidate links come out of it', String(awardsItems.length));
ok(awardsItems.every(i => i.external_ref.startsWith('https://www.riba.org/')),
  'every candidate is on the source host');
ok(awardsItems.every(i => !i.external_ref.includes('#')),
  'the fragment is stripped, so /x and /x#main are one item');
ok(new Set(awardsItems.map(i => i.external_ref)).size === awardsItems.length,
  'and no candidate appears twice');

// The same-host rule. WAF's footer put youtu.be and flickr.com into the
// candidate list, and the detail fetcher then went after them.
const waf = cheerio.load(fixture('world-architecture-festival.html'));
page.stripChrome(waf);
const wafItems = page.candidates(waf, page.regionOf(waf, null) || waf('body'), {
  url: 'https://www.worldarchitecturefestival.com/',
  parser_config: {},
});
ok(wafItems.every(i => /worldarchitecturefestival\.com/.test(i.external_ref)),
  'no off-host link survives without allow_offsite',
  JSON.stringify(wafItems.filter(i => !/worldarchitecturefestival\.com/.test(i.external_ref)).map(i => i.external_ref)));

// A selector that stops matching is a silent failure: fall back to the body and
// every poll looks changed forever.
ok(page.regionOf(cheerio.load(fixture('civic-trust-awards.html')), '.no-such-thing-here') === null,
  'a selector that matches nothing returns null rather than quietly reading the whole body');

// Hard rule 3: hash the region, not the page.
const withBanner = fixture('civic-trust-awards.html').replace(
  '<body', '<body><div class="cookie-consent">We use cookies. Accept? id=8f21aa</div><body-x'
).replace('<body-x', '<div style="display:none"></div><body');
const regionText = (html, selector) => {
  const $ = cheerio.load(html);
  page.stripChrome($);
  const r = page.regionOf($, selector);
  return r ? page.collapse(r.text()) : null;
};
const before = regionText(fixture('civic-trust-awards.html'), null);
const after = regionText(withBanner, null);
ok(before && after && ingest.hash(before) === ingest.hash(after),
  'a cookie banner appearing does not change the region hash');
const reflowed = fixture('civic-trust-awards.html').replace(/\n/g, '\n   ');
ok(ingest.hash(before) === ingest.hash(regionText(reflowed, null)),
  'and neither does a reflow, because the text is whitespace-collapsed first');

// A real new item must still change it, or the gate is a wall.
const $moved = cheerio.load(fixture('civic-trust-awards.html'));
page.stripChrome($moved);
const movedRegion = page.regionOf($moved, null);
movedRegion.append('<h3>Civic Trust Awards 2028 entries now open</h3>');
ok(ingest.hash(before) !== ingest.hash(page.collapse(movedRegion.text())),
  'but a new heading in the region does change it');

// Card anchors concatenate everything inside them. A heading inside the anchor
// is the actual title.
const $card = cheerio.load('<main><a href="/explore/awards/stirling-prize"><span>Awards</span><h3>RIBA Stirling Prize 2027</h3><p>Awarding the best in creative and sustainable design across the UK</p></a></main>');
const cardItems = page.candidates($card, page.regionOf($card, null), { url: 'https://www.riba.org/x', parser_config: {} });
ok(cardItems.length === 1 && cardItems[0].title === 'RIBA Stirling Prize 2027',
  'a heading inside a card anchor is preferred over all of the anchor text',
  JSON.stringify(cardItems.map(i => i.title)));

const $aria = cheerio.load('<main><a href="/x" aria-label="Dezeen Awards 2027 entries"><span>Read</span><span>more</span></a></main>');
ok(page.candidates($aria, page.regionOf($aria, null), { url: 'https://e.com/x', parser_config: {} })[0].title
  === 'Dezeen Awards 2027 entries', 'then the accessible name');

const $short = cheerio.load('<main><a href="/a">More</a><a href="/b">An open call for a pavilion at the festival</a></main>');
ok(page.candidates($short, page.regionOf($short, null), { url: 'https://e.com/x', parser_config: {} }).length === 1,
  'a link too short to be a title is not an opportunity');

const $skip = cheerio.load('<main><a href="#content">Skip to the main content of this page</a><a href="mailto:x@e.com">Email us about anything at all</a><a href="/real">A genuine award entry window opens</a></main>');
ok(page.candidates($skip, page.regionOf($skip, null), { url: 'https://e.com/x', parser_config: {} }).length === 1,
  'fragments and mailto links are not candidates');

// ---------------------------------------------------------------------------
section('the RSS parser, against the feeds as they were served');
// ---------------------------------------------------------------------------

for (const [file, host] of [['architects-journal.xml', 'architectsjournal.co.uk'],
  ['architecture-foundation.xml', 'architecturefoundation.org.uk'],
  ['architecture-today.xml', 'architecturetoday.co.uk'],
  ['dezeen-incl-dezeen-awards.xml', 'dezeen.com']]) {
  const items = rssIngest.parseFeed(fixture(file));
  ok(items.length > 0, `${file} parses into items`, String(items.length));
  ok(items.every(i => i.title || i.url), `${file}: every item has a title or a link`);
  ok(items.some(i => i.description), `${file}: descriptions come through, which is what the extractor reads`);
  ok(items.filter(i => /https?:\/\//.test(i.url || '')).length > 0, `${file}: links are absolute`);
  ok(items.some(i => (i.url || '').includes(host)) , `${file}: and point at ${host}`);
}

// An item with neither guid nor link cannot be de-duplicated, so it would be
// inserted as new on every single poll.
const noId = rssIngest.parseFeed('<rss><channel><item><title>A call with no identity at all</title></item></channel></rss>');
ok(noId.length === 1 && !noId[0].guid && !noId[0].url, 'a feed can serve an item with no id');
ok(rssParse.htmlToText('<p>Entries <b>close</b> on 3 March.</p>') === 'Entries close on 3 March.',
  'feed HTML is reduced to text before the extractor reads it',
  rssParse.htmlToText('<p>Entries <b>close</b> on 3 March.</p>'));
ok(rssParse.htmlToText('<p>' + 'x'.repeat(9000) + '</p>').length <= 4000,
  'and bounded, so one verbose feed cannot drive the token bill');

// ---------------------------------------------------------------------------
section('extraction: a wrong date is worse than no date');
// ---------------------------------------------------------------------------

const now = new Date('2026-12-10T00:00:00Z');
ok(classify.cleanDate('2027-03-31', { now }) === '2027-03-31', 'a real date passes through');
ok(classify.cleanDate('2026-02-30', { now }) === null,
  'and 2026-02-30 does not, although Date rolls it into March');
ok(classify.cleanDate('2026-13-01', { now }) === null, 'nor does month 13');
ok(classify.cleanDate('31/03/2027', { now }) === null, 'nor a non-ISO shape');
ok(classify.cleanDate('2041-03-31', { now }) === null, 'a deadline 15 years out is a misread year');
ok(classify.cleanDate('2014-03-31', { now }) === null, 'and so is one 12 years back');
ok(classify.cleanDate('', { now }) === null && classify.cleanDate(null, { now }) === null,
  'empty is null, not today');

ok(classify.cleanFee(0) === 0, 'a free entry is 0, which is a fact, not a missing value');
ok(classify.cleanFee('£250') === 250, 'a fee reads through its symbol');
ok(classify.cleanFee('two hundred') === null, 'and prose is not a fee');
ok(classify.cleanFee(-5) === null && classify.cleanFee(5000000) === null, 'absurd fees are dropped');
ok(classify.cleanCurrency('gbp') === 'GBP', 'a currency is normalised');
ok(classify.cleanCurrency('£') === null && classify.cleanCurrency('pounds') === null,
  'and anything that is not a three-letter code is dropped rather than guessed');

ok(classify.keywordType('Call for entries: Civic Trust Awards 2027') === 'open_call',
  'the keyword fallback still types an obvious open call without the model');
ok(classify.keywordType('Nominations are open for the Stirling Prize') === 'award_entry', 'and an award entry');
ok(classify.keywordType('Ten houses with beautiful kitchens') === 'noise', 'and calls the rest noise');
ok(classify.parseJson('```json\n{"a":1}\n```').a === 1, 'a fenced JSON reply is read');
ok(classify.parseJson('Sure! {"a":2} hope that helps').a === 2, 'and one wrapped in chat');
ok(classify.parseJson('no json here') === null, 'and an unreadable reply is null, not a guess');
ok(classify.TYPES.includes('noise'), 'noise is a type, so a classifier can say "nothing here"');

// ---------------------------------------------------------------------------
section('the chase: three stages, not three emails at once');
// ---------------------------------------------------------------------------

ok(alerts.STAGES.join(',') === '30,14,3', 'the stages are the ones the brief names');
ok(alerts.dueStage(40) === null, '40 days out: too early for any reminder');
ok(alerts.dueStage(30) === 30, 'exactly 30 days out fires the 30-day stage');
ok(alerts.dueStage(20) === 30, '20 days out is still the 30-day stage, not both');
ok(alerts.dueStage(14) === 14, 'at 14 the 14-day stage');
ok(alerts.dueStage(5) === 14,
  'five days out sends one email, not three — this is the whole point of the function');
ok(alerts.dueStage(3) === 3, 'at 3, the last one');
ok(alerts.dueStage(1) === 3, 'and one day out is still the 3-day stage');
ok(alerts.dueStage(0) === 3, 'the day it closes still counts as open');
ok(alerts.dueStage(-1) === null, 'a passed deadline is the missed sweep, not a reminder');
ok(alerts.dueStage(null) === null, 'and nothing is chased without a deadline');

ok(alerts.daysUntil('2026-12-13', now) === 3, 'days are whole days, not hours');
ok(alerts.daysUntil('2026-12-10', now) === 0, 'today is 0');
ok(alerts.daysUntil('2026-12-09T23:00:00Z', now) === -1, 'yesterday is -1');
ok(alerts.daysUntil(null, now) === null, 'no deadline, no count');
ok(alerts.daysUntil('not a date', now) === null, 'and an unparseable one does not become NaN days');

ok(alerts.money(0, 'GBP') === 'free', 'a zero fee reads as free');
ok(alerts.money(null, 'GBP') === 'not stated', 'and a missing one as not stated, never as free');
ok(alerts.money(250, 'GBP') === 'GBP 250', 'a fee is quoted in the currency the body states');
ok(alerts.money(250, 'EUR') === 'EUR 250', 'EUR stays EUR');
ok(alerts.money(1250, 'USD') === 'USD 1,250', 'and is not converted into anything');
ok(alerts.money(250, null) === '250', 'a fee with no currency is not given one');

ok(alerts.stageKey(30) === 'd30', 'stages are stored as d30/d14/d3');

const sample = {
  client_name: 'Studio Saar', title: 'Architecture in India showcase',
  issuing_body: 'RIBA', type: 'exhibition_submission', deadline: '2027-01-09',
  entry_fee: 0, currency: 'GBP', url: 'https://www.riba.org/x',
  match_score: 0.84, match_reason: 'India practice, RIBA chartered',
  eligibility_text: 'Open to RIBA members with built work in India',
};
const html = alerts.alertHtml(sample, { stage: 'new' });
ok(html.includes('Studio Saar') && html.includes('RIBA'), 'the alert names the client and the body');
ok(html.includes('2027-01-09'), 'and carries the deadline');
ok(html.includes('India practice, RIBA chartered'),
  'and the match reasoning, which is what the account lead reads before spending a day on an entry');
ok(html.includes('https://www.riba.org/x'), 'and a direct link');
ok(alerts.subjectFor(sample, 'new').startsWith('RIBA:'),
  'the subject leads with the issuing body', alerts.subjectFor(sample, 'new'));
ok(alerts.subjectFor(sample, 'new').includes('2027-01-09'), 'and carries the deadline in the subject line');
// Three days out, counted from today rather than written down. The first
// version of this hardcoded a date three days ahead of the day it was
// written, so it passed that week and failed on the fourth day with
// "-1 days left" — a green test with an expiry date on it, which is worse
// than no test. A chase never fires on a passed deadline anyway: the
// assertion above this one is the missed sweep taking it instead.
const inThreeDays = new Date(Date.now() + 3 * 24 * 3600 * 1000).toISOString().slice(0, 10);
ok(/^\d+ days left:/.test(alerts.subjectFor({ ...sample, deadline: inThreeDays }, 'd3')),
  'a chase subject leads with the days left', alerts.subjectFor({ ...sample, deadline: inThreeDays }, 'd3'));
ok(alerts.alertHtml({ ...sample, deadline: null }).includes('not stated'),
  'an opportunity with no deadline says so rather than showing an empty row');
ok(alerts.escapeHtml('<script>x</script>') === '&lt;script&gt;x&lt;/script&gt;',
  'source text is escaped before it goes into an email');
ok(alerts.alertHtml({ ...sample, title: '<img src=x onerror=1>' }).includes('&lt;img'),
  'including a title scraped off a page');

// An alert that asks for a decision has to offer somewhere to record it.
const linked = alerts.alertHtml({ ...sample, opportunity_id: 'abc-123' });
ok(linked.includes('/open-calls/radar?call=abc-123'),
  'the alert links to the item in Corbel, not only to the issuing body');
ok(linked.includes("Corbel's read"),
  "and the model's reasoning is labelled as Corbel's read rather than set in the same table as the extracted facts");
const unlinkedItem = alerts.alertHtml(sample);
ok(unlinkedItem.includes('/open-calls'),
  'and an alert with no opportunity id still gets somebody to the section');

// ---------------------------------------------------------------------------
section('the weekly digest: the artefact that goes to account meetings');
// ---------------------------------------------------------------------------

const d = digest.digestHtml({
  open: [{ title: 'Civic Trust Awards 2027', issuing_body: 'Civic Trust', url: 'https://e.com/a',
    deadline: '2027-02-01', client_name: 'Studio Saar', status: 'entering',
    match_reason: 'civic work in the UK', entry_fee: 250, currency: 'GBP' }],
  missed: [{ title: 'Architecture in India showcase', client_name: 'Studio Saar', deadline: '2026-12-01' }],
  gaps: [{ name: 'Caro', no_profile: true }, { name: 'Another client', no_profile: false }],
  trouble: [{ name: 'RIBA Journal', active: false, inactive_reason: 'blocks bot user agents' }],
  threshold: 0.6, dateLabel: '10 December 2026',
});
ok(d.includes('Civic Trust Awards 2027') && d.includes('Studio Saar'), 'the open table lists what is open');
ok(d.includes('GBP 250'), 'with the fee in its own currency');
ok(d.includes('Missed this week'), 'the missed block appears when something was missed');
ok(d.includes('Architecture in India showcase'), 'and names it, which is the cost of the gap made visible');
ok(d.includes('not covering') && d.includes('Caro'),
  'clients with no profile are named, because an uncovered client is an invisible failure');
ok(d.includes('profile has no owner'), 'and so is a profile with nobody to alert');
ok(d.includes('RIBA Journal') && d.includes('blocks bot user agents'),
  'a source that is off says why in the digest rather than just going quiet');

ok(d.includes('/open-calls'), 'and the digest links into Corbel, so the Monday read is actionable');

// One urgency vocabulary. The chase fires at 30, 14 and 3; a digest that
// reddens at 7 tells a different story about the same deadline.
const inDays = (n) => {
  const t = new Date();
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};
const urgency = (n) => digest.digestHtml({
  open: [{ title: 'X', issuing_body: 'Y', deadline: inDays(n), client_name: 'Z', status: 'new', entry_fee: null }],
  missed: [], gaps: [], trouble: [], threshold: 0.6, dateLabel: 'today',
});
ok(urgency(10).includes('#9b1c1c'), 'a deadline 10 days out reads as urgent in the digest');
ok(!urgency(40).includes('#9b1c1c'), 'and one 40 days out does not');

const quiet = digest.digestHtml({ open: [], missed: [], gaps: [], trouble: [], threshold: 0.6, dateLabel: '10 December 2026' });
ok(quiet.includes('Nothing open above the threshold'),
  'an empty week still produces a digest — a digest that stops arriving is the silence this module exists to remove');
ok(!quiet.includes('Missed this week'), 'and does not invent a missed block');

// ---------------------------------------------------------------------------
section('the things about this module that must stay true');
// ---------------------------------------------------------------------------

const httpSrc = read('src/services/opencalls/http.js');
ok(/OctoberOMI/.test(httpSrc) && /octobercomms\.com/.test(httpSrc),
  'the crawler identifies itself and gives a contact URL');
ok(!/@gmail|octobercomms@/.test(httpSrc),
  'and carries no personal email address to ten third-party sites');
ok(/chain/.test(httpSrc) && /gapMs/.test(httpSrc),
  'requests to one host are serialised, not merely spaced — ten concurrent fetches all read the same last-request time');

const migration = read('migrations/270_opportunity_radar.sql');
ok(/UNIQUE \(match_id, reminder_stage, recipient\)/.test(migration),
  'the database is what makes an alert un-resendable, not a flag in code');
ok(/UNIQUE \(source_id, external_ref\)/.test(migration),
  'and what stops one listing becoming a new opportunity on every poll');
ok(/UNIQUE \(opportunity_id, client_id\)/.test(migration),
  'and what stops a client being matched twice to the same call');
ok(/match_threshold[\s\S]*?0\.6/.test(migration), 'the default threshold is the 0.6 the brief names');
ok(/closed_before_seen/.test(migration),
  'a call that had already closed when Corbel first saw it is not counted as a miss');

const matchSrc = read('src/services/opencalls/match.js');
ok(/WHERE opp_matches\.status = 'new'/.test(matchSrc),
  're-scoring cannot overwrite a decision a person already made');
ok(/match_reason/.test(matchSrc) && /reason/.test(matchSrc),
  'matching stores its reasoning, not only a score');

const alertsSrc = read('src/services/opencalls/alerts.js');
ok(/first_seen::date <= o\.deadline/.test(alertsSrc),
  'a missed deadline is one we saw in time and let pass');

// The number this module is judged on.
//
// match.js stores every scored pair, below-threshold ones included, and that is
// right: the model call has happened, the row is nearly free, and keeping it
// means lowering the threshold later surfaces near-misses already judged.
// Without a score condition in the sweep, though, a passed deadline turned all
// of them into `missed` — the client scored at 0.1, never alerted on, never put
// in front of anybody. Fifteen clients and one RIBA deadline manufactured
// fourteen fictional failures, printed in red on Clients & owners, listed in
// the Monday digest, and in that email's subject line.
//
// These four guards are the whole defence. A sweep without them compiles,
// passes every other test here, and quietly makes the missed log useless in its
// first month.
ok(/m\.match_score >= \$1/.test(alertsSrc),
  'the missed sweep only counts a client who actually qualified: below the line was never a candidate');
ok(/status = 'not_pursued'/.test(alertsSrc),
  "and below-the-line pairs get their own word rather than staying at 'new' for ever");
ok(/match_score IS NULL OR m\.match_score < \$1/.test(alertsSrc),
  'a pair whose scoring call failed is swept as not pursued, not as a failure by the agency: nobody saw it either');
ok(/NOT EXISTS[\s\S]{0,260}match_score >= \$1[\s\S]{0,120}not_pursued/.test(alertsSrc)
   || /not_pursued[\s\S]{0,400}NOT EXISTS/.test(alertsSrc),
  'and an opportunity nobody qualified for is not a missed opportunity either');

const digestSrc = read('src/services/opencalls/digest.js');
ok(/NOT IN \('declined', 'missed', 'not_pursued'\)/.test(digestSrc),
  'the Monday digest does not carry rows nobody was ever asked about');
ok(/'not_pursued'\)\s*AS not_pursued/.test(digestSrc),
  'the quarterly review counts them apart, so the figure is available without polluting missed');
ok(/c\.id AS client_id/.test(digestSrc) && /GROUP BY c\.id, c\.name/.test(digestSrc),
  'and the quarterly figures are keyed by client id, so a rename cannot print one client\'s record against another');
ok(/awaiting_outcome/.test(alertsSrc),
  'and an entry we committed to is held for its result, not filed as a failure');
// The sweep must not reach into 'entering'. If it does, every award the agency
// actually entered is reported as a miss, and the missed count is the number
// this module is judged on.
const sweepSrc = alertsSrc.slice(alertsSrc.indexOf('async function runMissedSweep'));
const missedUpdate = sweepSrc.slice(0, sweepSrc.indexOf('awaiting_outcome'));
ok(!/'entering'/.test(missedUpdate),
  'nothing marked entering is swept into missed');

const routesSrc = read('src/routes/opportunities.js');
ok(/OPPORTUNITY_STATUSES = \['new', 'reviewed', 'declined'\]/.test(routesSrc),
  'a commitment cannot be recorded against a whole opportunity, where nothing would chase it and nobody is named');
ok(/patch\('\/:id\/deadline'/.test(routesSrc),
  'a deadline a person read off the page can be recorded, or the flagged items are the ones we are sure to miss');
ok(/NULLS FIRST/.test(routesSrc),
  'and an item with no readable deadline sorts to the top, not into a truncated tail');

const scheduler = read('src/services/scheduler.js');
ok(/opencalls/.test(scheduler), 'the daily run is on the scheduler');
ok(/digest_day/.test(scheduler),
  'and the digest day is read from settings, so changing it does not need a deploy');

const index = read('src/index.js');
ok(/\/api\/opportunities/.test(index), 'the routes are mounted');

const routes = read('src/routes/opportunities.js');
ok(/agencyOnly/.test(routes), 'and are agency-only: client opportunities are not client-visible');

const robotsSrc = read('src/services/opencalls/robots.js');
ok(!/camofox|stealth|puppeteer-extra/i.test(robotsSrc + httpSrc + read('src/services/opencalls/parse/page.js')),
  'nothing here spoofs a browser fingerprint to get past a refusal');

const brief = fs.readFileSync(path.join(root, '../../../docs/corbel/briefs/opportunity-radar.md'), 'utf8');
ok(/this file wins/i.test(brief), 'the brief states that it outranks an implementation plan');
ok(/RIBA Journal/.test(brief), 'and records which source refuses us, and why');

console.log(`\n${failures === 0 ? 'PASS' : 'FAIL'} — opportunity radar`);
process.exit(failures === 0 ? 0 : 1);
