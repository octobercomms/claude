// Organic → Publish → Autopilot: the schedule and the moodboard.
//
// Two things here are only visible in a browser.
//
// The moodboard is a row of 104px thumbnails with per-image controls. The
// first cut put "Use as anchor" and "Remove" as text links underneath; neither
// wraps, so at three references the links overflowed their column and sat on
// top of the next thumbnail. Nothing in a build or a unit test sees that, and
// the screenshot is how it was found. Overlap is a number, so it is asserted
// as one.
//
// The panel also has to be present when there are no drafts, which is the
// state a client is in the moment you would want to switch the autopilot on.
// It renders inside PublishPanel, whose body is behind a `drafts.length`
// branch, so it is one careless indent away from appearing only once the thing
// it automates has already been done by hand.
//
//   node drive-autopilot.mjs      (with stub-server.js running on 4599)

import { load } from './pw.mjs';

const { chromium } = await load();
const B = 'http://127.0.0.1:4599';

let pass = 0, fail = 0;
const ok = (c, n, x = '') => { c ? pass++ : fail++; console.log(`${c ? 'ok  ' : 'FAIL'} ${n}${x ? '  ' + x : ''}`); };

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1500, height: 1200 } });
const errors = [];
page.on('pageerror', e => errors.push(e.message));

await page.goto(`${B}/clients/c1/seo/publish`, { waitUntil: 'networkidle' });
await page.waitForTimeout(1200);

const card = page.locator('.card').filter({ hasText: 'Autopilot' }).first();

ok(await card.count() === 1, 'the autopilot sits on the Publish step');

// ── it says what it will and will not do ────────────────────────────────────

const text = await card.innerText();
ok(/never publishes/i.test(text),
   'the screen says plainly that it does not publish',
   'a scheduled writer that posts to a client site is the thing this must never be mistaken for');
ok(/Drafts queue/i.test(text), 'and says where the articles end up');

// ── the schedule ────────────────────────────────────────────────────────────

const selects = card.locator('select');
ok(await selects.count() === 3, 'cadence, weekday and count are all settable', `${await selects.count()} selects`);
ok(/6 planned topics waiting/.test(text),
   'it says how much work is queued',
   'the queue running dry is the way this stops silently, so the number is on the screen before it does');
ok(/Last run 24 Nov 2026/.test(text), 'and when it last ran');

// ── the moodboard does not collide with itself ──────────────────────────────

const imgs = card.locator('img');
const n = await imgs.count();
ok(n === 3, 'the reference images are shown', `${n} thumbnails`);

// Each thumbnail is a fixed 104px column. What broke was not the images
// moving — it was the per-image controls being wider than the column they sit
// in, so they ran over the neighbouring thumbnail. So measure the controls
// against their own container, not the images against each other: a first
// version compared image positions, and a mutation that put a wide text button
// back under every thumbnail sailed straight through it.
const spill = await card.evaluate(el => {
  const out = [];
  for (const img of el.querySelectorAll('img')) {
    const cell = img.closest('div');
    if (!cell) continue;
    const c = cell.getBoundingClientRect();
    for (const child of cell.querySelectorAll('*')) {
      const r = child.getBoundingClientRect();
      if (r.width === 0) continue;
      // 8px of tolerance for the corner button, which is deliberately hung
      // just outside the frame.
      if (r.right > c.right + 9 || r.left < c.left - 9) {
        out.push(`${child.tagName.toLowerCase()} "${(child.textContent || '').trim().slice(0, 24)}" `
          + `spills ${Math.round(Math.max(r.right - c.right, c.left - r.left))}px`);
      }
    }
  }
  return out;
});
ok(spill.length === 0,
   'and their controls stay inside their own column',
   spill.join('; ') || 'the per-image controls have outgrown their column again, which is how they '
     + 'ended up sitting on top of the next thumbnail');

ok(await card.locator('button[aria-label^="Remove"]').count() === 3,
   'each reference can be removed',
   'and by a labelled control, because an unlabelled × is unreachable by a screen reader');

ok(await card.locator('text=Anchor').count() >= 1,
   'the image used as the visual anchor is marked',
   'without it there is no way to tell which reference the generator is actually conditioned on');

// ── the brief, which is the thing that holds the look together ──────────────

ok(/This is what every illustration is briefed against/.test(text),
   'the derived style brief is shown, not hidden behind a button',
   'it is the only place to see what the pictures will look like before paying for one');
ok(/Flat editorial illustration/.test(text), 'with its content');
ok(/Written 25 Nov 2026/.test(text),
   'and when it was written',
   'a brief derived before half the board was uploaded is a stale brief, and the date is the only clue');

// ── a run that did nothing says why ─────────────────────────────────────────

ok(/No planned topics left on the topic map/.test(text),
   'a skipped run gives the reason on the screen',
   'a row reading only "skipped" sends someone to the server logs for a thing the AM can fix');
ok(/Organic → Topic map/.test(text), 'and says where to fix it');

// Counted before leaving c1. The stub only models c1 fully, so c2's page 404s
// on half a dozen unrelated endpoints that have nothing to do with this panel;
// asserting across both would make this drive fail for someone else's missing
// fixture.
const errorsOnC1 = errors.length;

// ── it is there before there is anything to publish ─────────────────────────

await page.goto(`${B}/clients/c2/seo/publish`, { waitUntil: 'networkidle' });
await page.waitForTimeout(1000);
const bodyText = await page.locator('body').innerText();
ok(/Autopilot/.test(bodyText),
   'the panel is present on a client with no drafts yet',
   'that is exactly when someone would switch it on, and it renders inside a drafts.length branch');

ok(errorsOnC1 === 0, 'no page errors', errors.slice(0, errorsOnC1).join(' | '));
console.log(`\n${pass} passed, ${fail} failed`);
await browser.close();
process.exit(fail ? 1 : 0);
