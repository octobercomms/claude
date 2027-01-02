// Opportunity Radar — polite HTTP for award bodies and design press.
//
// Guardrails from the brief: a descriptive user agent, one request at a time
// per host with at least the crawl-delay robots asks for, exponential backoff,
// and never a login or a paywall.
//
// One more that is not from the brief: a cap on how many bytes a response may
// put in memory before anything parses it (utils/httpLimits.js). A source we
// fetch politely can still serve a document large enough to matter on a 4 GB
// box, and a timeout does not bound that.
//
// Two deliberate differences from services/tender/http.js, which solves the
// same problem for government portals:
//
//  1. The user agent carries NO personal data. The tender agent publishes a
//     contact address, which is a reasonable thing for a crawler to do and is
//     Daniel's own address to offer. This module fetches from a dozen trade
//     publishers rather than a handful of procurement portals, and a crawler UA
//     is a public broadcast, so it stays impersonal.
//  2. The per-host gap is configurable per call, because robots.txt tells us
//     what it should be (Dezeen asks for 1s) and honouring that is the point.
//
// Both modules keep their own throttle map. That is a real cost: if both ever
// poll the same host they will not share a gap. No host is currently in both
// source lists, and the alternative (one shared module) would mean changing the
// tender agent's UA, which is not this module's call to make.

const axios = require('axios');
const { MAX_RESPONSE_BYTES, isResponseTooLarge, tooLargeReason } = require('../../utils/httpLimits');

// Honest and specific. Never a browser string and never a named AI crawler:
// several of these sites disallow ClaudeBot, GPTBot and the rest by name, and
// claiming to be a browser to get past a refusal is out of bounds (hard rule 5
// in docs/corbel/briefs/opportunity-radar.md). A source that genuinely needs a
// different UA carries one in parser_config.user_agent, set by a person.
const USER_AGENT = 'OctoberOMI-OpportunityRadar/1.0 (+https://octobercomms.com)';

const DEFAULT_GAP_MS = 1000;
const TIMEOUT_MS = 25000;

// host -> { last: timestamp, chain: Promise }
const hosts = new Map();

function hostOf(url) {
  try { return new URL(url).host.toLowerCase(); } catch { return String(url); }
}

function wait(ms) { return new Promise(r => setTimeout(r, ms)); }

// Serialise per host AND keep a minimum gap. Serialising matters: without it,
// ten concurrent requests to riba.org all read `last` before any of them
// writes it, every one decides it may go now, and the host sees a burst of ten.
// The chain makes each request wait for the previous one to that host.
function schedule(host, gapMs, job) {
  const entry = hosts.get(host) || { last: 0, chain: Promise.resolve() };
  const next = entry.chain.then(async () => {
    const since = Date.now() - entry.last;
    if (since < gapMs) await wait(gapMs - since);
    try {
      return await job();
    } finally {
      entry.last = Date.now();
    }
  });
  // Keep the chain alive even when this job rejects, or one failure stops the
  // host forever.
  entry.chain = next.then(() => {}, () => {});
  hosts.set(host, entry);
  return next;
}

// GET with per-host serialisation, crawl-delay and exponential backoff.
//   type:        'text' | 'json'
//   gapMs:       minimum ms since the last request to this host
//   userAgent:   per-source override; omit for the honest default
//   acceptHtml:  send an HTML Accept header rather than the XML one
async function get(url, {
  type = 'text',
  gapMs = DEFAULT_GAP_MS,
  userAgent = USER_AGENT,
  acceptHtml = false,
  retries = 2,
  timeout = TIMEOUT_MS,
  allowStatus = null,
  maxBytes = MAX_RESPONSE_BYTES,
} = {}) {
  const host = hostOf(url);
  const accept = type === 'json'
    ? 'application/json'
    : (acceptHtml ? 'text/html,application/xhtml+xml' : 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*');

  return schedule(host, gapMs, async () => {
    let attempt = 0;
    let lastErr;
    while (attempt <= retries) {
      try {
        const res = await axios.get(url, {
          timeout,
          responseType: type === 'json' ? 'json' : 'text',
          headers: { 'User-Agent': userAgent, Accept: accept },
          maxRedirects: 5,
          // A timeout bounds how long this takes; these bound how big it gets.
          // See utils/httpLimits.js for the figure and how it was measured.
          maxContentLength: maxBytes,
          maxBodyLength: maxBytes,
          // A 403 or 404 is an answer, not a transport failure. Callers that
          // pass allowStatus get the status back and decide; everyone else gets
          // the throw, so a silently-blocked source cannot read as an empty one.
          validateStatus: allowStatus ? (s => allowStatus(s)) : (s => s >= 200 && s < 300),
        });
        return { status: res.status, data: res.data, finalUrl: res.request?.res?.responseUrl || url };
      } catch (err) {
        lastErr = err;
        // An oversized response is a property of the page, not of the network.
        // It carries no err.response, so the status check below reads
        // `undefined` and would retry it twice more — three full downloads of
        // the page we are refusing. Fail it here, labelled, on the first try.
        if (isResponseTooLarge(err)) {
          const tooBig = new Error(`GET ${url} refused: ${tooLargeReason(url, maxBytes)}`);
          tooBig.status = null;
          tooBig.tooLarge = true;
          tooBig.limitBytes = maxBytes;
          throw tooBig;
        }
        // Don't retry a definite refusal; it will refuse three more times.
        const status = err.response?.status;
        if (status && status !== 429 && status < 500) break;
        attempt++;
        if (attempt > retries) break;
        await wait(1000 * Math.pow(2, attempt)); // 2s, 4s
      }
    }
    const status = lastErr?.response?.status;
    const err = new Error(`GET ${url} failed${status ? ` (HTTP ${status})` : ''}: ${lastErr?.message || 'unknown error'}`);
    err.status = status || null;
    throw err;
  });
}

// Run someone else's fetcher under this module's per-host gap. The render path
// in parse/page.js goes through utils/fetchHtml, which knows nothing about
// crawl-delay; wrapping it here keeps one queue per host whichever fetcher
// serves the request.
function throttled(url, gapMs, job) {
  return schedule(hostOf(url), gapMs || DEFAULT_GAP_MS, job);
}

// Visible for tests: forget the throttle state between cases.
function _resetThrottle() { hosts.clear(); }

module.exports = { get, throttled, hostOf, USER_AGENT, DEFAULT_GAP_MS, MAX_RESPONSE_BYTES, _resetThrottle };
