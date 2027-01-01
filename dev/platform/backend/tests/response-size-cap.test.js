// A remote response must not be parsed if it is too large to be worth trusting.
//
// All nineteen cheerio consumers in src/services/ fetch what they parse, every
// one from a source somebody else controls. A timeout bounds how long a fetch
// takes; nothing bounded
// how big it was, so one source could decide how much of a 4 GB box a single
// poll used. utils/httpLimits.js holds the figure and the measurement behind
// it; this suite holds the behaviour.
//
// Four things are checked, and the first is the load-bearing one:
//
//  1. axios still words its over-cap error the way isResponseTooLarge() reads.
//     Every caller's size handling is keyed on that classification, so an
//     axios upgrade that renames the message has to fail HERE rather than
//     quietly turn six services' size handling back into a generic error.
//  2. An over-cap response is refused rather than parsed, on the first attempt,
//     including when it is small on the wire and large once decompressed.
//  3. An under-cap response still works, so the cap has not simply broken
//     fetching.
//  4. Every service that fetches a remote document sets the cap on the call
//     itself — not merely somewhere in the file.
//
//   node tests/response-size-cap.test.js

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const zlib = require('zlib');

const limits = require('../src/utils/httpLimits');
const oppHttp = require('../src/services/opencalls/http');
const { fetchRenderedHtml } = require('../src/utils/fetchHtml');

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`  ok   ${name}`); }
  catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
}

// ── A server that serves whatever the case needs, and counts requests ────────
// Counting matters: "refused" and "refused once" are different guarantees, and
// it is the second one that keeps a retry loop from downloading an oversized
// page three times over.
function server(handler) {
  const hits = { n: 0 };
  const s = http.createServer((req, res) => { hits.n++; handler(req, res); });
  return {
    hits,
    async start() {
      await new Promise(r => s.listen(0, '127.0.0.1', r));
      return `http://127.0.0.1:${s.address().port}/`;
    },
    stop() { return new Promise(r => s.close(r)); },
  };
}

function plainBody(bytes, type = 'text/html') {
  return (req, res) => {
    const body = 'x'.repeat(bytes);
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': String(Buffer.byteLength(body)) });
    res.end(body);
  };
}

// Small on the wire, large in memory. This is the shape that makes a byte cap
// worth having at all: bandwidth limits and timeouts do not see it.
function gzipBomb(decompressedBytes) {
  const gz = zlib.gzipSync(Buffer.from('x'.repeat(decompressedBytes)));
  return { wireBytes: gz.length, handler: (req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/html',
      'Content-Encoding': 'gzip',
      'Content-Length': String(gz.length),
    });
    res.end(gz);
  } };
}

// A body sent without Content-Length, so the cap has to be enforced while the
// response streams rather than read off a header a host controls.
function chunkedBody(bytes) {
  return (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html', 'Transfer-Encoding': 'chunked' });
    const chunk = 'x'.repeat(64 * 1024);
    let sent = 0;
    while (sent < bytes) { res.write(chunk); sent += chunk.length; }
    res.end();
  };
}

(async () => {
  console.log('\nThe figure and how it is classified\n');

  await check('the cap is a real byte count with the robots cap below it', () => {
    assert.ok(Number.isInteger(limits.MAX_RESPONSE_BYTES), 'MAX_RESPONSE_BYTES must be an integer');
    assert.ok(limits.MAX_RESPONSE_BYTES >= 4 * 1024 * 1024,
      `cap is ${limits.MAX_RESPONSE_BYTES}; the heaviest page measured for this corpus was 2,044,150 B, so anything near it will drop real pages`);
    assert.ok(limits.MAX_RESPONSE_BYTES <= 32 * 1024 * 1024,
      `cap is ${limits.MAX_RESPONSE_BYTES}; above ~32 MiB it stops bounding anything that matters on a 4 GB box`);
    assert.ok(limits.MAX_ROBOTS_BYTES < limits.MAX_RESPONSE_BYTES,
      'robots.txt is directives, not a document — its cap must be the tighter one');
  });

  // THE one that matters. isResponseTooLarge() matches axios's own message,
  // because the error carries no err.response and ERR_BAD_RESPONSE alone also
  // means "JSON did not parse". If axios rewords it, every caller silently
  // falls back to treating an over-cap page as an ordinary network error:
  // opencalls/http.js starts retrying it, and fetchHtml.js starts handing it
  // to the stealth solver. Pin it against the axios that is installed.
  await check('axios still words its over-cap error the way isResponseTooLarge reads', async () => {
    const axios = require('axios');
    const srv = server(plainBody(200 * 1024));
    const url = await srv.start();
    try {
      let caught = null;
      try {
        await axios.get(url, { timeout: 5000, maxContentLength: 100 * 1024, maxBodyLength: 100 * 1024 });
      } catch (err) { caught = err; }
      assert.ok(caught, 'axios resolved an over-cap response; maxContentLength is not being applied at all');
      assert.ok(limits.isResponseTooLarge(caught),
        `isResponseTooLarge() did not recognise axios ${require('axios/package.json').version}'s over-cap error. ` +
        `code=${caught.code} message=${JSON.stringify(caught.message)}. ` +
        'Update the matcher in src/utils/httpLimits.js — do not delete this check.');
      assert.strictEqual(caught.response, undefined,
        'the over-cap error now carries a response; the retry loops that key on err.response.status need rechecking');
    } finally { await srv.stop(); }
  });

  await check('an ordinary failure is not mistaken for an over-cap one', () => {
    assert.ok(!limits.isResponseTooLarge(null));
    assert.ok(!limits.isResponseTooLarge(new Error('socket hang up')));
    assert.ok(!limits.isResponseTooLarge(Object.assign(new Error('timeout of 5000ms exceeded'), { code: 'ECONNABORTED' })));
    // ERR_BAD_RESPONSE is also what a JSON parse failure reports.
    assert.ok(!limits.isResponseTooLarge(
      Object.assign(new Error('Unexpected token < in JSON at position 0'), { code: 'ERR_BAD_RESPONSE' })));
  });

  console.log('\nopencalls/http.js — the Opportunity Radar fetcher\n');

  await check('an over-cap page is refused, not parsed, and fetched only once', async () => {
    oppHttp._resetThrottle();
    const srv = server(plainBody(300 * 1024));
    const url = await srv.start();
    try {
      let caught = null;
      try { await oppHttp.get(url, { acceptHtml: true, maxBytes: 100 * 1024, gapMs: 1 }); }
      catch (err) { caught = err; }
      assert.ok(caught, 'an over-cap page resolved; it would have gone to cheerio');
      assert.strictEqual(caught.tooLarge, true, `error is not flagged tooLarge: ${caught.message}`);
      assert.match(caught.message, /size cap/i, `the reason is not legible in the message: ${caught.message}`);
      assert.match(caught.message, /skipped without parsing/i, 'the message should say what happened to the page');
      // The retry loop keys on err.response.status, which an over-cap error
      // does not carry, so without the explicit break this is 3.
      assert.strictEqual(srv.hits.n, 1,
        `the page was fetched ${srv.hits.n} times; an oversized response must not be retried — it will be oversized again`);
    } finally { await srv.stop(); }
  });

  await check('a gzip bomb is refused on decompressed size, not wire size', async () => {
    oppHttp._resetThrottle();
    const bomb = gzipBomb(4 * 1024 * 1024);
    const srv = server(bomb.handler);
    const url = await srv.start();
    try {
      assert.ok(bomb.wireBytes < 100 * 1024,
        `the bomb is ${bomb.wireBytes} B on the wire, which is not small enough to prove the point`);
      let caught = null;
      try { await oppHttp.get(url, { acceptHtml: true, maxBytes: 1024 * 1024, gapMs: 1 }); }
      catch (err) { caught = err; }
      assert.ok(caught,
        `a ${bomb.wireBytes} B download that expands to 4 MiB got past a 1 MiB cap — the cap is counting wire bytes`);
      assert.strictEqual(caught.tooLarge, true, `error is not flagged tooLarge: ${caught.message}`);
    } finally { await srv.stop(); }
  });

  await check('a chunked response with no Content-Length is still capped', async () => {
    oppHttp._resetThrottle();
    const srv = server(chunkedBody(512 * 1024));
    const url = await srv.start();
    try {
      let caught = null;
      try { await oppHttp.get(url, { acceptHtml: true, maxBytes: 128 * 1024, gapMs: 1 }); }
      catch (err) { caught = err; }
      assert.ok(caught, 'a host that omits Content-Length got past the cap; it is being read off the header');
      assert.strictEqual(caught.tooLarge, true, `error is not flagged tooLarge: ${caught.message}`);
    } finally { await srv.stop(); }
  });

  await check('an under-cap page still fetches and still parses', async () => {
    oppHttp._resetThrottle();
    const srv = server(plainBody(50 * 1024));
    const url = await srv.start();
    try {
      const res = await oppHttp.get(url, { acceptHtml: true, maxBytes: 1024 * 1024, gapMs: 1 });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.data.length, 50 * 1024, 'the body came back truncated; the cap must refuse, not trim');
      assert.strictEqual(srv.hits.n, 1);
    } finally { await srv.stop(); }
  });

  console.log('\nutils/fetchHtml.js — the shared seam (siteAudit, competitorPages, render paths)\n');

  await check('an over-cap page is a soft failure carrying a reason, not a throw', async () => {
    const srv = server(plainBody(300 * 1024));
    const url = await srv.start();
    try {
      const res = await fetchRenderedHtml(url, { maxBytes: 100 * 1024, timeout: 5000 });
      assert.strictEqual(res.tooLarge, true, `result is not flagged tooLarge: ${JSON.stringify(res)}`);
      assert.strictEqual(res.html, '', 'an over-cap page must not come back with a body to parse');
      assert.match(res.error || '', /size cap/i, `the caller cannot tell why: ${res.error}`);
    } finally { await srv.stop(); }
  });

  // needsStealthFetch() returns true for status 0, so without the explicit
  // guard an over-cap page goes to the solver, which fetches the same
  // oversized document and renders it — spending a fetch to defeat our own
  // cap. `fallbackSkipped: 'response_too_large'` is set before the code that
  // even asks whether a solver is configured, so seeing it proves the
  // short-circuit rather than an absent sidecar.
  await check('an over-cap page is not retried through the stealth solver', async () => {
    const srv = server(plainBody(300 * 1024));
    const url = await srv.start();
    try {
      const res = await fetchRenderedHtml(url, { maxBytes: 100 * 1024, timeout: 5000 });
      assert.strictEqual(res.fallbackSkipped, 'response_too_large',
        `expected the size short-circuit, got ${JSON.stringify(res.fallbackSkipped)} — an over-cap page is reaching the solver path`);
      assert.strictEqual(res.via, 'axios');
      assert.strictEqual(srv.hits.n, 1, `the page was fetched ${srv.hits.n} times`);
    } finally { await srv.stop(); }
  });

  await check('an under-cap page is unaffected by any of this', async () => {
    const srv = server(plainBody(20 * 1024));
    const url = await srv.start();
    try {
      const res = await fetchRenderedHtml(url, { maxBytes: 1024 * 1024, timeout: 5000 });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.tooLarge, undefined);
      assert.strictEqual(res.via, 'axios');
      assert.strictEqual(res.html.length, 20 * 1024);
    } finally { await srv.stop(); }
  });

  console.log('\nEvery remote fetch carries the cap\n');

  // A cap on six services is worth little if the seventh fetch added next
  // month has none. This checks the option is inside the fetch call's own
  // options object, not merely somewhere in the file: a file-wide grep would
  // pass on a service whose second axios.get forgot it, which is exactly the
  // way the gap appeared in the first place.
  //
  // Services whose fetching all goes through opencalls/http.js, tender/http.js
  // or utils/fetchHtml.js are covered by those three and are not listed: they
  // hold no axios.get of their own, which this check verifies rather than
  // assumes.
  const FETCHERS = [
    'services/agentReadiness.js',
    'services/aiSeo.js',
    'services/brandVoice.js',
    'services/contentAudit.js',
    'services/keywordClusters.js',
    'services/opencalls/http.js',
    'services/prEngage.js',
    'services/prMonitor.js',
    'services/prTarget.js',
    'services/pressRelease.js',
    'services/rssDiscover.js',
    'services/rssIngest.js',
    'services/siteAudit.js',
    'services/snapshotStudio.js',
    'services/tender/http.js',
    'utils/fetchHtml.js',
  ];

  // Slice out one call's argument list by bracket-matching from its open paren,
  // so what is searched is the options this call actually passes.
  function callsIn(src, needle) {
    const out = [];
    let from = 0;
    for (;;) {
      const at = src.indexOf(needle, from);
      if (at === -1) return out;
      let i = at + needle.length - 1; // sits on the '('
      let depth = 0;
      for (; i < src.length; i++) {
        const c = src[i];
        if (c === '(' || c === '[' || c === '{') depth++;
        else if (c === ')' || c === ']' || c === '}') { depth--; if (depth === 0) { i++; break; } }
      }
      out.push({ index: at, text: src.slice(at, i) });
      from = at + needle.length;
    }
  }

  await check('every remote fetch sets the cap in its own options', () => {
    const problems = [];
    for (const rel of new Set(FETCHERS)) {
      const file = path.join(__dirname, '..', 'src', rel);
      const src = fs.readFileSync(file, 'utf8');
      const calls = [...callsIn(src, 'axios.get('), ...callsIn(src, 'axios.post(')];
      if (!calls.length) {
        problems.push(`${rel}: listed as a remote fetcher but holds no axios call — update FETCHERS`);
        continue;
      }
      for (const call of calls) {
        const line = src.slice(0, call.index).split('\n').length;
        if (!/maxContentLength/.test(call.text)) {
          problems.push(`${rel}:${line}: an axios call with no maxContentLength in its own options`);
        }
      }
    }
    assert.deepStrictEqual(problems, [],
      `remote fetches without a size cap:\n       ${problems.join('\n       ')}`);
  });

  // The complement: a service that fetches through one of the three shared
  // modules must not also reach for axios directly, or it slips the cap.
  await check('the services behind the shared fetchers hold no axios of their own', () => {
    const THROUGH_SHARED = [
      'services/competitorPages.js',
      'services/citationStructure.js',
      'services/opencalls/parse/page.js',
      'services/opencalls/parse/rss.js',
      'services/opencalls/robots.js',
      'services/tender/sources/d3.js',
    ];
    const problems = [];
    for (const rel of THROUGH_SHARED) {
      const src = fs.readFileSync(path.join(__dirname, '..', 'src', rel), 'utf8');
      const calls = [...callsIn(src, 'axios.get('), ...callsIn(src, 'axios.post(')];
      for (const call of calls) {
        const line = src.slice(0, call.index).split('\n').length;
        if (!/maxContentLength/.test(call.text)) {
          problems.push(`${rel}:${line}: fetches directly, bypassing the shared capped fetcher`);
        }
      }
    }
    assert.deepStrictEqual(problems, [],
      `uncapped direct fetches:\n       ${problems.join('\n       ')}`);
  });

  // robots.txt is fetched in two places and is directives in both, so both take
  // the tighter bound. Worth pinning: the obvious "simplification" is to let
  // them fall back to the 8 MiB document cap, which reads as harmless and
  // raises the bound on the one response here that has no business being a
  // document at all.
  await check('both robots.txt fetches take the tighter cap, not the document one', () => {
    const audit = fs.readFileSync(path.join(__dirname, '..', 'src', 'services', 'siteAudit.js'), 'utf8');
    const robotsCall = callsIn(audit, 'axios.get(').find(c => /robots\.txt/.test(c.text));
    assert.ok(robotsCall, 'siteAudit no longer has a robots.txt fetch — has it moved?');
    assert.match(robotsCall.text, /MAX_ROBOTS_BYTES/,
      'siteAudit fetches robots.txt on the document cap; it should take MAX_ROBOTS_BYTES');

    const opp = fs.readFileSync(path.join(__dirname, '..', 'src', 'services', 'opencalls', 'robots.js'), 'utf8');
    const oppCall = callsIn(opp, 'http.get(').find(c => /robots\.txt/.test(c.text));
    assert.ok(oppCall, 'opencalls/robots.js no longer has a robots.txt fetch — has it moved?');
    assert.match(oppCall.text, /maxBytes: MAX_ROBOTS_BYTES/,
      'opencalls/robots.js fetches robots.txt on http.get\'s 8 MiB default; pass maxBytes: MAX_ROBOTS_BYTES');
  });

  console.log('');
  if (failed) { console.log(`${failed} check(s) failed\n`); process.exit(1); }
  console.log('All response-size-cap checks passed.\n');
})().catch(err => { console.error(err); process.exit(1); });
