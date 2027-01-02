// Opportunity Radar — robots.txt and Cloudflare Content Signals.
//
// The brief says respect robots.txt. That is only meaningful if something
// actually reads it, so this does, before a source is polled, and records the
// answer on the source row.
//
// Two separate questions get answered here, and conflating them is the mistake
// to avoid:
//
//   1. May we FETCH this path?  — Allow/Disallow, plus Crawl-delay.
//   2. May we pass what we fetched to a MODEL? — the Content-Signal line.
//
// RIBA answers the first yes and leaves the second unstated. Verbatim from
// riba.org/robots.txt on 10 December 2026:
//
//     User-agent: *
//     Content-Signal: search=yes,ai-train=no,use=reference
//     Allow: /
//
// followed by Disallow: / for ClaudeBot, anthropic-ai, GPTBot, CCBot,
// Google-Extended and a dozen other named AI crawlers. The spec RIBA quotes in
// its own file says an omitted signal "neither grants nor restricts permission",
// and `ai-input` is omitted, so extraction is Daniel's call rather than
// something the file settles. What this module does settle: we never claim to
// be one of the named crawlers, we never train on anything, and a source that
// says ai-input=no loses extraction rather than being polled anyway.
//
// We always evaluate the `*` group. Our user agent is not a named bot, and a
// per-source UA override does not change which group applies to us: picking a
// group because it has looser rules would be the opposite of reading the file.

const http = require('./http');
const { MAX_ROBOTS_BYTES } = require('../../utils/httpLimits');

// Cache per host for the process lifetime; callers also persist the verdict on
// the source row, which is what survives a restart.
const cache = new Map(); // host -> verdict

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

// Pull the rules and signals that apply to `User-agent: *`.
// Returns { rules: [{ allow, pattern }], crawlDelay, contentSignal, sawStar }.
function parse(text) {
  const rules = [];
  let crawlDelay = null;
  let contentSignal = null;
  let sawStar = false;

  // A group is one or more consecutive User-agent lines then its rules. A
  // User-agent line after a rule line starts a NEW group.
  let currentAgents = [];
  let inRules = false;

  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const field = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();

    if (field === 'user-agent') {
      if (inRules) { currentAgents = []; inRules = false; }
      currentAgents.push(value.toLowerCase());
      continue;
    }

    const appliesToUs = currentAgents.includes('*');
    if (['allow', 'disallow', 'crawl-delay', 'content-signal'].includes(field)) inRules = true;
    if (!appliesToUs) continue;
    sawStar = true;

    if (field === 'disallow') {
      // An empty Disallow means "nothing is disallowed" and is not a rule.
      if (value) rules.push({ allow: false, pattern: value });
    } else if (field === 'allow') {
      if (value) rules.push({ allow: true, pattern: value });
    } else if (field === 'crawl-delay') {
      const n = parseFloat(value);
      if (isFinite(n) && n >= 0) crawlDelay = n;
    } else if (field === 'content-signal') {
      contentSignal = value;
    }
  }

  return { rules, crawlDelay, contentSignal, sawStar };
}

// robots patterns support * (any run of characters) and $ (end of path).
function patternToRegex(pattern) {
  let out = '';
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '*') { out += '.*'; continue; }
    if (ch === '$' && i === pattern.length - 1) { out += '$'; continue; }
    out += ch.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${out}`);
}

// RFC 9309: the longest matching pattern wins; Allow wins a tie.
function isAllowed(path, rules) {
  let best = null;
  for (const rule of rules) {
    let re;
    try { re = patternToRegex(rule.pattern); } catch { continue; }
    if (!re.test(path)) continue;
    const len = rule.pattern.replace(/\$$/, '').length;
    if (!best || len > best.len || (len === best.len && rule.allow)) {
      best = { len, allow: rule.allow };
    }
  }
  return best ? best.allow : true; // nothing matched => allowed
}

// 'search=yes,ai-train=no,use=reference' -> { search: 'yes', 'ai-train': 'no', use: 'reference' }
function parseSignal(signal) {
  const out = {};
  for (const part of String(signal || '').split(',')) {
    const [k, v] = part.split('=');
    if (!k || v === undefined) continue;
    out[k.trim().toLowerCase()] = v.trim().toLowerCase();
  }
  return out;
}

// Only an explicit no blocks extraction. An omitted ai-input signal "neither
// grants nor restricts", per the spec these sites quote, so it stays permitted
// and the decision sits with the person who can make it.
function aiExtractPermitted(signal) {
  const s = parseSignal(signal);
  if (s['ai-input'] === 'no') return false;
  if (s.use === 'none') return false;
  return true;
}

// ---------------------------------------------------------------------------
// Checking a URL
// ---------------------------------------------------------------------------

// Returns { allowed, crawlDelayMs, contentSignal, allowAiExtract, note }.
// Never throws: a source that cannot be checked is reported, not crashed on.
async function check(url, { userAgent, refresh = false } = {}) {
  const host = http.hostOf(url);
  if (!refresh && cache.has(host)) return cache.get(host);

  let path = '/';
  try { const u = new URL(url); path = u.pathname + (u.search || ''); } catch { /* keep / */ }

  let verdict;
  try {
    const res = await http.get(`https://${host}/robots.txt`, {
      acceptHtml: true,
      userAgent,
      retries: 1,
      // Directives, not a document. Same tighter bound siteAudit's robots
      // fetch takes, rather than the 8 MiB one http.get defaults to.
      maxBytes: MAX_ROBOTS_BYTES,
      // 404 and 410 are answers: no robots.txt means no restrictions.
      allowStatus: s => (s >= 200 && s < 300) || s === 404 || s === 410,
    });

    if (res.status === 404 || res.status === 410) {
      verdict = { allowed: true, crawlDelayMs: http.DEFAULT_GAP_MS, contentSignal: null, allowAiExtract: true, note: 'no robots.txt' };
    } else {
      const { rules, crawlDelay, contentSignal, sawStar } = parse(res.data);
      const allowed = isAllowed(path, rules);
      verdict = {
        allowed,
        crawlDelayMs: crawlDelay != null ? Math.max(crawlDelay * 1000, http.DEFAULT_GAP_MS) : http.DEFAULT_GAP_MS,
        contentSignal,
        allowAiExtract: aiExtractPermitted(contentSignal),
        note: sawStar ? (allowed ? 'allowed by *' : `disallowed by * for ${path}`) : 'no * group',
      };
    }
  } catch (e) {
    // A 5xx or an unreachable robots.txt is not permission. RFC 9309 says to
    // treat an unavailable-but-erroring robots.txt as disallow, so a site in
    // the middle of an outage is not crawled on the assumption it is fine.
    const status = e.status;
    const serverError = status != null && status >= 500;
    verdict = {
      allowed: !serverError,
      crawlDelayMs: http.DEFAULT_GAP_MS,
      contentSignal: null,
      allowAiExtract: true,
      note: serverError ? `robots.txt returned ${status}; holding off` : `robots.txt unreadable (${e.message.slice(0, 80)})`,
    };
  }

  cache.set(host, verdict);
  return verdict;
}

function _resetCache() { cache.clear(); }

module.exports = { check, parse, isAllowed, parseSignal, aiExtractPermitted, patternToRegex, _resetCache };
