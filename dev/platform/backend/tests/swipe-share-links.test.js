/**
 * Instagram /share/ links in the Swipe file.
 *
 * What this guards, and why it exists.
 *
 * Two saved reels sat in the Swipe file marked Failed, and the error text sent
 * the operator to refresh their Instagram session cookie. That advice could
 * never have worked: the URLs were /share/ links, and yt-dlp has no extractor
 * for them. Its Instagram pattern requires a /p/, /reel/ or /tv/ segment, so
 * extraction fails before the cookie is read. Nothing about the session was
 * wrong, and no amount of refreshing it would have helped.
 *
 * What changed was on Instagram's side: the mobile share sheet now hands out
 * short /share/ links where copying the address still gives /reel/<id>/. The
 * operator's habit did not change, so nothing in the app told them anything
 * had.
 *
 * The assertion that actually matters is the last one. It is not enough for the
 * resolver to produce a tidier string; what it produces has to be something
 * yt-dlp will accept. So the real extractor pattern is pinned here and every
 * rewrite is checked against it. If yt-dlp changes that pattern, this test is
 * where it surfaces, rather than in a reel that quietly fails months later.
 *
 * No network and no database. Free to run.
 *   node tests/swipe-share-links.test.js
 */
'use strict';
const assert = require('assert');
const { resolveShareUrl } = require('../src/services/swipeProcessor');

// Copied verbatim from yt-dlp's InstagramIE._VALID_URL (2026.12.12). This is
// the gate every resolved URL has to pass.
// Held as a string, not a literal: Python's (?P<name>...) group syntax is not
// valid in a JavaScript regex and would throw at load. Stripping the P<> names
// leaves the matching behaviour identical.
const YTDLP_INSTAGRAM =
  '(?P<url>https?://(?:www\\.)?instagram\\.com(?:/(?!share/)[^/?#]+)?/(?:p|tv|reels?(?!/audio/))/(?P<id>[^/?#&]+))'
    .replace(/\(\?P<\w+>/g, '(');
const ytdlpAccepts = u => new RegExp(YTDLP_INSTAGRAM).test(u);

let pass = 0, fail = 0;
const ok = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};
const okAsync = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}\n       ${e.message}`); fail++; }
};

(async () => {
  console.log('\nInstagram share links\n');

  // The two real URLs that failed. They are the reason this exists, so they are
  // asserted by value rather than by shape.
  ok('yt-dlp rejects the two links that failed in production', () => {
    assert.strictEqual(ytdlpAccepts('https://www.instagram.com/share/GheiJZQwy'), false);
    assert.strictEqual(ytdlpAccepts('https://www.instagram.com/share/EG2RpFvIB'), false);
  });

  await okAsync('/share/reel/<id> is rewritten without touching the network', async () => {
    const out = await resolveShareUrl('https://www.instagram.com/share/reel/DKxYz123', null);
    assert.strictEqual(out, 'https://www.instagram.com/reel/DKxYz123/');
  });

  await okAsync('/share/p/<id> is rewritten too', async () => {
    const out = await resolveShareUrl('https://www.instagram.com/share/p/DKxYz123', null);
    assert.strictEqual(out, 'https://www.instagram.com/p/DKxYz123/');
  });

  await okAsync('every rewrite is something yt-dlp will actually accept', async () => {
    for (const shape of ['reel', 'reels', 'p', 'tv']) {
      const out = await resolveShareUrl(`https://www.instagram.com/share/${shape}/AbC_123-x`, null);
      assert.ok(ytdlpAccepts(out), `yt-dlp would reject the rewrite of /share/${shape}/: ${out}`);
    }
  });

  await okAsync('an ordinary reel link is left alone', async () => {
    const u = 'https://www.instagram.com/reel/DKxYz123/';
    assert.strictEqual(await resolveShareUrl(u, null), u);
    assert.ok(ytdlpAccepts(u));
  });

  await okAsync('a non-Instagram link is left alone, cookie or not', async () => {
    const u = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
    assert.strictEqual(await resolveShareUrl(u, null), u);
    assert.strictEqual(await resolveShareUrl(u, 'abc123'), u);
  });

  await okAsync('a username in the path still resolves, and is not mistaken for /share/', async () => {
    const u = 'https://www.instagram.com/octobercomms/reel/DKxYz123/';
    assert.strictEqual(await resolveShareUrl(u, null), u);
    assert.ok(ytdlpAccepts(u));
  });

  console.log(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})();
