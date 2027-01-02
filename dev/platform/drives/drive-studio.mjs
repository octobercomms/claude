import pw from './pw.mjs';

// Produce becomes Make / Batch / Media, and the video editor is called Studio.
//
// Unit guards already pin the slug resolution and the search keyword. What
// they cannot see is whether the panel actually renders the three groups,
// whether the renamed row lights up, and whether the address anyone had open
// before the rename still lands on the editor rather than on the section
// default. The last one is the dangerous case: a retired slug that falls
// through to the default opens a working page showing the wrong screen, and
// nothing fails.
const b = await pw.chromium.launch();
const errs = [];
let fails = 0;
const say = (ok, what, extra = '') => {
  if (!ok) fails += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${extra ? '  — ' + extra : ''}`);
};

const open = async (path) => {
  const p = await b.newPage();
  p.on('pageerror', (e) => {
    if (/stub: no route/.test(e.message)) return;
    errs.push(`${path}: ${e.message}`);
  });
  await p.goto('http://127.0.0.1:4599' + path, { waitUntil: 'networkidle' });
  await p.waitForTimeout(1100);
  return p;
};
const text = async (p) => (await p.locator('body').innerText()).replace(/\s+/g, ' ');

// The lit row in the section panel, and something useful when there is not
// one. A sweep run of this file reported `active row read ""` for the first
// assertion while the three after it read correctly — the locator's own
// failure, swallowed by a `.catch(() => '')`, which made a page that had not
// finished loading look like a wrong nav state. It waits for the panel, then
// for a lit row, and says which of the two is missing.
const activeRow = async (p) => {
  const panel = p.locator('.section-panel').first();
  try { await panel.waitFor({ state: 'visible', timeout: 15000 }); }
  catch { return '<the section panel never rendered>'; }
  const lit = p.locator('.section-panel a[aria-current="page"], .section-panel .is-active').first();
  try { await lit.waitFor({ state: 'attached', timeout: 15000 }); }
  catch {
    const rows = await p.locator('.section-panel a').allInnerTexts().catch(() => []);
    return `<panel rendered with no lit row; it offers ${rows.join(' / ') || 'nothing'}>`;
  }
  return (await lit.innerText().catch(() => '<lit row unreadable>')).trim();
};

// ── 1. The three groups, and the row names ───────────────────────────────
{
  // On Library, not on the Studio. The Studio is a FOCUS screen: the rail and
  // the section panel collapse to 56px icon strips there, so the group
  // headings are deliberately not drawn. The claim being made here is about
  // how Produce is organised, not about what the Studio draws, so it is made
  // on a Produce screen that shows the panel in full.
  const p = await open('/clients/c1/produce/library');
  const t = await text(p);
  // Headings render uppercase; compare case-insensitively. Three drives in
  // this project have been lost to that.
  for (const h of ['MAKE', 'BATCH', 'MEDIA']) {
    say(new RegExp(`\\b${h}\\b`, 'i').test(t), `the panel has a ${h} group`);
  }
  // The ROWS, not the page. This read the first 1200 characters of the whole
  // document, which worked only while it was pointed at a screen whose body
  // happened not to contain the word: the Library page says "Video" in its
  // own type filter, and the assertion failed on a change that moved where it
  // was looking rather than on anything about the nav.
  const rows = await p.evaluate(() => [...document.querySelectorAll('.sp-row')]
    .map((e) => (e.title || e.textContent || '').trim()));
  say(rows.includes('Studio'), 'the editor row is called Studio', JSON.stringify(rows));
  say(!rows.some((r) => /\bVideo\b/.test(r)), 'and no row still reads Video',
    JSON.stringify(rows));
  await p.close();
}

// ── 1b. Visualise is in the nav at all ──────────────────────────────────
//
// It was not. The panel, the phone picker and the search box each read
// canVisualise as the per-user `can_use_visualise` grant, while the page reads
// it as `!readOnly || grant`, because the grant is there to let a CLIENT in
// and an agency login was always allowed. The grant is only ever set on client
// accounts, so the row appeared for nobody while the page worked if you typed
// the URL. The stub user is role 'admin' with no grant, which is exactly the
// case that was broken: before the fix this assertion fails.
{
  const p = await open('/clients/c1/produce/studio');
  const t = await text(p);
  say(/\bVisualise\b/.test(t), 'an agency login sees the Visualise row',
    /\bVisualise\b/.test(t) ? '' : 'the row is hidden from a user with no can_use_visualise grant');
  await p.close();
}

// ── 2. The renamed row lights up on its own URL ──────────────────────────
{
  const p = await open('/clients/c1/produce/studio');
  const active = await activeRow(p);
  say(/Studio/i.test(active), 'Studio is the active row on /produce/studio',
    `active row read "${active}"`);
  await p.close();
}

// ── 3. The retired URL still opens the editor ────────────────────────────
//
// Not "the page loads" — a page loads either way. What is checked is that it
// is the SAME screen, by comparing what the two addresses render.
{
  const a = await open('/clients/c1/produce/studio');
  const c = await open('/clients/c1/produce/compose');
  const ta = (await text(a)).slice(0, 600);
  const tc = (await text(c)).slice(0, 600);
  say(ta === tc, '/produce/compose renders the same screen as /produce/studio',
    ta === tc ? '' : `studio: "${ta.slice(0, 120)}" vs compose: "${tc.slice(0, 120)}"`);
  // And neither is the section default by accident: Library is what you get
  // if the slug falls through, since defaultTab is compose — so check the
  // editor's own furniture is present rather than trusting the slug.
  // Matched on the timeline, which is the editor's one irreducible part —
  // but on the ELEMENT, not on a word printed above it.
  //
  // This has now been written three ways. It looked for the card title
  // "Editor", then for the "Frame size" label, then for the word TIMELINE in
  // the page text, and each of those was cut in turn as the screen improved:
  // the title named the screen you were already on, the frame became a
  // sentence, and the caption was the third copy of the duration. Three
  // markers, one claim. The claim is that the editor rendered, and the thing
  // that cannot be true without it is the timeline component itself.
  const hasTimeline = await c.locator('[data-testid="composition-timeline"]').count();
  const hasLanes = await c.locator('text=V1').count();
  say(hasTimeline > 0 && hasLanes > 0, 'and it is the editor, not a fallback screen',
    `timeline elements: ${hasTimeline}, lanes: ${hasLanes}`);
  await a.close();
  await c.close();
}

// ── 4. Transcribe and Audio moved group without losing their URLs ────────
for (const [slug, label] of [['transcribe', 'Transcribe'], ['audio', 'Audio'], ['library', 'Library']]) {
  const p = await open(`/clients/c1/produce/${slug}`);
  const active = await activeRow(p);
  say(new RegExp(label, 'i').test(active), `/produce/${slug} lights up ${label}`,
    `active row read "${active}"`);
  await p.close();
}

// ── 5. An unknown slug corrects the URL rather than lying ────────────────
//
// This file's own header warned about the class and then tested only the
// slugs that work, which is how it shipped. Measured on 9 November, before
// the fix: /produce/nonsense, /produce/review and /produce/video each drew
// the composition editor with "Studio" lit in the panel, as though that was
// what you asked for. `review` is the dangerous one, being nearly the slug
// of a real screen (`batch-review`).
//
// The fallback to the default tab is deliberate and stays; what changed is
// that the address bar is corrected to match, so the URL and the nav agree.
for (const [asked, want, row] of [
  ['nonsense',     'studio',       'Studio'],
  ['review',       'studio',       'Studio'],
  ['video',        'studio',       'Studio'],
  // The retired slug redirects to the canonical one rather than resolving
  // quietly under the old address.
  ['compose',      'studio',       'Studio'],
  // A real slug is left exactly alone — this is the half that would catch a
  // redirect rule too eager to fire.
  ['batch-review', 'batch-review', 'Review'],
]) {
  const p = await open(`/clients/c1/produce/${asked}`);
  const landed = new URL(p.url()).pathname.split('/').pop();
  const active = await activeRow(p);
  say(landed === want && new RegExp(row, 'i').test(active),
    `/produce/${asked} lands on /${want} with ${row} lit`,
    `url read /${landed}, active row "${active}"`);
  await p.close();
}

// ── 6. The editor renders a real composition, and the verdict sits beside
//        the picture ────────────────────────────────────────────────────
//
// Until the stub carried compose fixtures the editor drew its empty state in
// every drive, so nothing about it could be checked in a browser and the
// design critique had to intercept /api/compose/* in a script of its own.
//
// These are geometric on purpose. Where the reel checks ARE is not something a
// source read can establish, and the regressions this has caught are not
// either: opened beside the frame, the eight checks measured 964px against
// the player's 500, and because a grid row is as tall as its tallest cell
// that pushed the timeline 460px down and off the screen.
//
// They are in the inspector now, which is a reversal of what this section
// used to assert, so it asserts the new claim with the same rigour: not
// "there is a panel somewhere" but the checks to the right of the picture's
// whole column, and the picture wider than it was while they were in it.
{
  const p = await open('/clients/c1/produce/studio');
  await p.setViewportSize({ width: 1600, height: 1000 });
  await p.waitForTimeout(600);
  const t = await text(p);

  say(/Atlas showroom reel/.test(t), 'the editor opens a real composition',
    'the stub list must carry `data`: the editor opens list[0] directly rather '
    + 'than fetching it, so a thin row loads an EMPTY composition and every '
    + 'assertion here passes against its empty state');
  say(/Reel checks/i.test(t), 'the reel checks render');
  // The COUNT, read off the page rather than typed in here. This said `of 8`
  // and two checks were added the same day — the twelfth assertion in this
  // repo to name a number or a word that the product then moved. The claim is
  // that the shipped checks beat the mockup's four.
  const checkCount = Number((await text(p)).match(/\d+ of (\d+)/)?.[1] || 0);
  say(checkCount >= 8, 'with every shipped check, not the mockup\'s four',
    `${checkCount} checks on the page`);

  const box = async (sel) => { try { return await p.locator(sel).first().boundingBox(); } catch { return null; } };
  const checks = await box('[data-studio-checks]');
  const canvas = await box('canvas');
  say(!!checks && !!canvas, 'the player and the checks are both on screen',
    `checks ${JSON.stringify(checks)} canvas ${JSON.stringify(canvas)}`);

  // The INSPECTOR's box, not the checks' own: the claim is that the checks
  // are inside the right-hand panel, and a panel-shaped div anywhere on the
  // page would satisfy a test written against the checks alone.
  const insp = await box('.studio-inspector');
  const stage = await box('.studio-stage');
  if (checks && insp && stage) {
    say(checks.x >= insp.x - 1 && checks.x + checks.width <= insp.x + insp.width + 1,
      'the checks are inside the inspector, not a panel of their own',
      `checks ${Math.round(checks.x)}..${Math.round(checks.x + checks.width)} `
      + `against an inspector at ${Math.round(insp.x)}..${Math.round(insp.x + insp.width)}`);
    say(checks.x >= stage.x + stage.width - 1,
      'and so sit to the right of the picture\'s whole column, not inside it',
      `the stage ends at ${Math.round(stage.x + stage.width)}, the checks start at ${Math.round(checks.x)}`);
    // The negative. Written against the stage's box rather than a class name,
    // because putting the checks back beside the frame would not change any
    // name this file could name.
    const inStage = await p.evaluate(() => {
      const st = document.querySelector('.studio-stage');
      const ch = document.querySelector('[data-studio-checks]');
      return !!(st && ch && st.contains(ch));
    });
    say(!inStage, 'and are not in the row with it', `contained: ${inStage}`);
  }
  if (checks) {
    // No box of its own. The 50vh scroller it used to carry hid most of the
    // list behind a second scrollbar inside a column that already scrolls:
    // measured, the panel was 390px tall over 964px of content.
    const ownScroll = await p.evaluate(() => {
      const ch = document.querySelector('[data-studio-checks]');
      if (!ch) return null;
      return { h: Math.round(ch.getBoundingClientRect().height), sh: ch.scrollHeight };
    });
    say(ownScroll && ownScroll.sh <= ownScroll.h + 2,
      'and are not clipped by a scroller of their own inside a scrolling column',
      `box ${ownScroll?.h}px over ${ownScroll?.sh}px of checks`);
  }
  // What the move actually bought, which is NOT what it was predicted to buy.
  // The prediction was that taking a 300px panel out of the centre column
  // would widen the picture. Measured, it moved 253px to 276 here and did not
  // move at all at 1440x900, because the picture is bounded by the HEIGHT of
  // its row and always has been: 491px of row at 0.5625 is 276px of picture
  // whatever the column does. The column is 1300px wide and the picture uses
  // 276 of it.
  //
  // That is worth asserting rather than quietly dropping, because it is the
  // fact the bin rests on: the mockup's 240px media bin comes out of spare
  // width and costs the picture nothing. What cost the picture was vertical,
  // and it was the bin's own former shape, a full-width strip under the
  // timeline.
  const well = await box('[data-testid="player-well"]');
  if (canvas && well) {
    say(Math.abs(canvas.height - well.height) < 3,
      'the picture is bounded by the height of its row, not the width of its column',
      `picture ${Math.round(canvas.height)}px in a ${Math.round(well.height)}px well`);
    say(well.width - canvas.width > 400,
      'and leaves enough width spare for the 240px bin to cost it nothing',
      `${Math.round(well.width - canvas.width)}px of empty black beside a `
      + `${Math.round(canvas.width)}px picture`);
  }

  // The timeline is the thing you work in. If it is below the fold the layout
  // has failed whatever the panels do.
  const tl = await p.evaluate(() => {
    const el = [...document.querySelectorAll('div')].find(d => /^V1$/.test(d.textContent.trim()));
    return el ? el.getBoundingClientRect().y : null;
  });
  say(tl != null && tl < 1000, 'the timeline is on screen at 1600x1000',
    tl == null ? 'no V1 track header found' : `V1 at y ${Math.round(tl)}`);

  await p.close();
}

// ── 7. The three things the design review ranked above the media bin ────
{
  const p = await open('/clients/c1/produce/studio');
  await p.setViewportSize({ width: 1600, height: 1000 });
  await p.waitForTimeout(800);

  // (a) Names on the timeline. It read `11 | 12 | 13` — the editor computes
  // every one of these at load and spent them in one place, the inspector
  // heading, so the clip you had selected was named and the block you were
  // looking at was not.
  const labels = await p.evaluate(() => [...document.querySelectorAll('div')]
    .filter(d => d.style.fontWeight === '700' && d.textContent && d.textContent.length < 60
      && d.parentElement && d.parentElement.style.pointerEvents === 'none')
    .map(d => d.textContent.trim()));
  say(labels.length >= 3, 'the timeline draws labels on its blocks', JSON.stringify(labels));
  say(labels.includes('atlas-walkthrough.mp4') && labels.includes('showroom-01.jpg'),
    'and they are the file names, not the ids', JSON.stringify(labels));
  say(!labels.some(l => /^\d+$/.test(l) || /^[0-9a-f]{8}-/.test(l)),
    'and no block is labelled with a database id', JSON.stringify(labels));

  // (b) A failed save looks like a failure. The stub serves no PUT, so the
  // autosave genuinely fails here — which is why this is checkable at all,
  // and it is the state that used to render in the same size, weight and
  // colour as "Saved".
  //
  // An EDIT is made first, and that is the point of the change rather than a
  // detail of the test. These four assertions used to pass on a page nobody
  // had touched, because opening a reel scheduled a save: the editor wrote to
  // the database for merely being looked at, and the red "your last change is
  // only in this tab" was about a change that did not exist. An edit nobody
  // can save is worth shouting about. Opening a reel is not.
  await p.route('**/api/compose/compositions/*', (route) => (
    route.request().method() === 'PUT' ? route.abort() : route.continue()));
  const hit = await p.evaluate(() => {
    // Scoped to the TIMELINE, and the day it was not cost nine assertions.
    // These lookups find a block by its file name and a 700 weight, and used
    // to sweep the whole document. The media bin draws the same file name in
    // the same weight and sits earlier in the DOM, so the moment the bin
    // became a column each of them picked up a BIN TILE instead of a block,
    // walked six ancestors looking for the positioned element a block has,
    // found none, and reported "no block found" on a screen full of blocks.
    const label = [...(document.querySelector('[data-testid="composition-timeline"]') || document).querySelectorAll('div')]
      .find(d => d.textContent.trim() === 'showroom-01.jpg' && d.style.fontWeight === '700');
    let el = label;
    for (let i = 0; i < 6 && el; i++) {
      if (getComputedStyle(el).position === 'absolute'
        && el.getBoundingClientRect().width > 20) {
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
      }
      el = el.parentElement;
    }
    return null;
  });
  if (hit) {
    await p.mouse.click(hit.x, hit.y);
    await p.waitForTimeout(400);
    const slider = p.locator('input[type=range]').first();
    await slider.fill('2.5');
    await slider.dispatchEvent('change');
    await p.waitForTimeout(2600);
  }
  say(!!hit, 'a clip can be edited, so the save state has something to report');
  const t = await text(p);
  say(/Not saved/.test(t), 'a failed save says so');
  say(/only in this tab/.test(t), 'and says what it means for your work');
  say(/Try again/.test(t), 'and offers a way out');
  const alert = await p.evaluate(() => {
    const el = [...document.querySelectorAll('span')]
      .find(s => /Not saved/.test(s.textContent) && s.getAttribute('role') === 'alert');
    if (!el) return null;
    const cs = getComputedStyle(el);
    return { weight: cs.fontWeight, colour: cs.color };
  });
  say(!!alert && Number(alert.weight) >= 700,
    'and is not the same 12px grey as every other state',
    JSON.stringify(alert));

  await p.close();
}

// ── 8. The media bin: where material enters ────────────────────────────
//
// Before it there was no way to put anything Corbel already owns into a
// composition. Not an awkward path: none.
//
// Geometric again, because the placement is the design, and this section has
// now asserted BOTH placements. It asserted a full-width strip under the
// timeline, on a measurement that said a bin beside the stage would leave
// the player cell 28px wide. That measurement was taken on a scrolling
// document in which the picture was bounded by its WIDTH, and it is false of
// a Studio that fills the window: the picture is bounded by the HEIGHT of
// its row, so a column beside it costs nothing and a strip under the
// timeline costs 199px.
//
// Measured, 1440x900: 220px of picture with the strip, 352 with the column.
// The mockup's is 269.
{
  const p = await open('/clients/c1/produce/studio');
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.waitForTimeout(700);
  const box = async (sel) => { try { return await p.locator(sel).first().boundingBox(); } catch { return null; } };

  const bin = await box('[data-studio-bin]');
  const stage = await box('.studio-stage');
  const canvas = await box('canvas');
  say(!!bin, 'the media bin is on the screen');
  if (bin && stage && canvas) {
    // THE OPPOSITE of what this asserted an hour ago, which said the bin had
    // to be a full-width strip because a column beside the stage would leave
    // the player 28px. That was measured on a scrolling document in which
    // the picture was bounded by its WIDTH, and it is false of a Studio that
    // fills the window.
    say(Math.abs(bin.width - 240) <= 1, 'and is the mockup\'s 240px column',
      `${Math.round(bin.width)}px`);
    say(bin.x + bin.width <= stage.x + 1, 'to the LEFT of the picture, not under the timeline',
      `the bin ends at ${Math.round(bin.x + bin.width)}, the stage starts at ${Math.round(stage.x)}`);
    // The claim the bin was refused on, now measured the other way round.
    // 220px of picture with a full-width strip under the timeline; 352 with
    // the same material in a 240px column beside it. The strip cost the
    // picture 199px of HEIGHT and the column costs it no width at all.
    say(canvas.width > 269,
      'and the picture is now larger than the mockup\'s own 269px at this size',
      `${Math.round(canvas.width)}px, against 220 with the bin as a strip under the timeline`);
  }

  const v1 = await p.evaluate(() => {
    const el = [...document.querySelectorAll('div')].find(d => /^V1$/.test(d.textContent.trim()));
    return el ? el.getBoundingClientRect().y : null;
  });
  say(v1 != null && v1 < 900,
    'and the timeline is still above the fold at 1440x900',
    `V1 at y ${Math.round(v1)}; it was at 931 before the hero came off this screen`);
  if (bin && v1 != null) {
    // The bin is a column now, so the claim is that it does not push the
    // timeline down: it stops where the picture's row stops.
    say(bin.y < v1, 'with the bin beside the picture, above the timeline rather than under it',
      `bin y ${Math.round(bin.y)}..${Math.round(bin.y + bin.height)}, V1 y ${Math.round(v1)}`);
  }

  const t = await text(p);
  say(/In this reel/.test(t) && /All footage/.test(t), 'two scopes, the reel first');
  say(/Add files/.test(t), 'and one door for files');
  say(!/\+ Add clip/.test(t) && !/\+ Add music/.test(t),
    'with the inspector no longer offering its own',
    'two buttons for one gesture is the two-doors problem, and the clip one was '
    + 'the only yellow button on the screen while it opened an OS file dialog');

  await p.close();
}

// ── 9. Clicking a tile places it, names it, and selects it ─────────────
{
  const p = await open('/clients/c1/produce/studio');
  await p.setViewportSize({ width: 1440, height: 1200 });
  await p.waitForTimeout(700);
  const blocks = () => p.evaluate(() => [...document.querySelectorAll('div')]
    .filter(d => d.style.fontWeight === '700' && d.parentElement
      && d.parentElement.style.pointerEvents === 'none')
    .map(d => d.textContent.trim()));

  const before = await blocks();
  await p.locator('[data-studio-bin] [role="button"]').first().click();
  await p.waitForTimeout(800);
  const after = await blocks();

  say(after.length === before.length + 1, 'a click puts one more block on the timeline',
    `${before.length} -> ${after.length}`);
  const t = await text(p);
  // At the END of the track, never at the playhead: the playhead sits at 0
  // until somebody moves it, so "at the playhead" means "insert at the
  // start", and dropping onto an occupied range raises insert-or-overwrite,
  // which this editor has no answer for.
  say(/added at 00:14:12/.test(t),
    'at the end of the track, and the toast says where it landed',
    t.match(/[\w.\- ]+added at [\d:]+/)?.[0] || 'no toast found');
  // "SELECTED" was the caption of the timeline's selected-item strip, which
  // was deleted when its controls moved into the inspector. Written on
  // 9 November and broken the same day by my own change: the sixth guard in
  // this repo to name a thing that happened to be on screen rather than the
  // claim.
  //
  // The claim is that the editor is pointed at the new item. `Length` is an
  // inspector row that renders only with a selection, and the toolbar's
  // Delete is enabled only with one — two independent consequences of the
  // claim rather than two names from the same screen.
  //
  // This is the NINTH guard in this repo to be written against a marker.
  // `Remove` stood here until the toolbar took the gesture and the
  // inspector's duplicate was deleted; the test would have failed on a
  // change that made the product better, which is the whole pattern.
  const deleteLive = await p.evaluate(() => {
    const b = [...document.querySelectorAll('button')]
      .find(x => x.textContent.trim() === 'Delete');
    return !!b && !b.disabled;
  });
  say(/Length/.test(t) && deleteLive,
    'and the new item is selected, so a camera move is one more click',
    `Length in the inspector: ${/Length/.test(t)}, toolbar Delete live: ${deleteLive}`);

  await p.close();
}

// ── 10. The cuts ───────────────────────────────────────────────────────
{
  const p = await open('/clients/c1/produce/studio');
  await p.setViewportSize({ width: 1440, height: 1200 });
  await p.waitForTimeout(700);
  const t = await text(p);

  // Nothing in the Studio's own bar may sit under the app's fixed controls.
  //
  // This is checked as geometry rather than left to the click below, because
  // the failure mode is silent: the screen renders perfectly, every text
  // assertion passes, and only a click times out thirty seconds later with a
  // message about pointer interception that names search rather than the cause.
  //
  // It has happened. The reservation in index.css was a hand-counted 300px; the
  // bar reached 332px when the timer joined it, and Export went under the
  // search icon. It is measured from ClientTopBar now, and this is the guard
  // that says so in one line instead of a stack trace.
  {
    const clash = await p.evaluate(() => {
      const bar = document.querySelector('.client-topbar');
      if (!bar) return 'no client-topbar on a client screen';
      const over = bar.getBoundingClientRect();
      const hits = [];
      for (const el of document.querySelectorAll('.studio-bar button, .studio-bar a')) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.right > over.left && r.left < over.right
            && r.bottom > over.top && r.top < over.bottom) {
          hits.push(`${(el.textContent || '').trim() || el.className} at ${Math.round(r.left)}..${Math.round(r.right)}`);
        }
      }
      return hits.length ? `${hits.join('; ')} under the bar at ${Math.round(over.left)}..${Math.round(over.right)}` : '';
    });
    say(!clash, "no Studio control is under the app's fixed bar", clash);
  }

  // Autosave is 1500ms, Export flushes before it renders, and the state is
  // displayed — three affordances for one fact, and this was the one that did
  // nothing the other two did not.
  say(!/Save now/.test(t), 'Save now is gone');
  say(!/\bEditor\b/.test(t), 'and the card title that named the screen you are on');

  // Seven chips for two values nobody changes mid-edit, permanently on
  // screen. A sentence, with the decision one click away.
  say(/1080 x 1920 · 30fps/.test(t), 'the frame is stated rather than offered');
  say(!/24fps/.test(t) && !/16:9/.test(t), 'with its chips put away');
  await p.locator('button', { hasText: /^Change$/ }).first().click();
  await p.waitForTimeout(400);
  const t2 = await text(p);
  say(/24fps/.test(t2) && /16:9/.test(t2), 'and back on Change, so nothing was lost');

  // The header row ran to x=1498 inside a card ending at 1400, which put
  // "Save now" 58px outside a 1440 viewport.
  const right = await p.evaluate(() => {
    const btns = [...document.querySelectorAll('button')]
      .filter(x => /Export|Share|Ripple/.test(x.textContent));
    return btns.length ? Math.round(Math.max(...btns.map(x => x.getBoundingClientRect().right))) : null;
  });
  say(right != null && right < 1440, 'and the header row fits its viewport again',
    `rightmost control at x=${right}, viewport 1440; it was 1498`);

  await p.close();
}

// ── 11. Export asks one question ───────────────────────────────────────
{
  const p = await open('/clients/c1/produce/studio');
  await p.setViewportSize({ width: 1440, height: 1200 });
  await p.waitForTimeout(700);
  await p.locator('button', { hasText: /^Export$/ }).first().click();
  await p.waitForTimeout(800);
  // Scoped to the dialog: "Low" and "Medium" appear elsewhere on the page,
  // and a page-wide match passed while the modal still carried its chips.
  const modal = await p.locator('.modal, [role="dialog"]').first().innerText().catch(() => '');
  const m = modal.replace(/\s+/g, ' ');
  say(/Format/.test(m), 'the export dialog opens', m.slice(0, 120));
  say(!/1080p|720p|480p/.test(m),
    'and no longer offers three landscape resolutions to a 9:16 reel');
  say(!/Medium/.test(m) && !/\bLow\b/.test(m),
    'nor two ways to make a worse file');
  say(/Est\. size/.test(m) || /Duration:/.test(m),
    'while still saying what you are about to hand someone', m.slice(0, 160));
  await p.close();
}

// ── 12. One inspector ──────────────────────────────────────────────────
//
// The timeline carried its own selected-item strip: a second inspector 700px
// below the first. The two disagreed about volume — this one 0–2 with a
// `Math.min(2, …)` clamp, the other 0–4 — for the same number on the same
// item, so an item set to 3.5 above read as 2 below and touching the lower
// slider wrote the clamped value back.
//
// Deleting it was only safe because its three controls moved first: `trans:`
// appeared in exactly two lines of JSX in the whole frontend and both were in
// that strip, so a cut without a rehome would have taken dissolves out of the
// product. These assertions are the proof that the move happened.
{
  const p = await open('/clients/c1/produce/studio');
  await p.setViewportSize({ width: 1440, height: 1200 });
  await p.waitForTimeout(900);

  // The SECOND block on the video track, because a transition is between an
  // item and the one before it and the first has nothing to transition from.
  const hit = await p.evaluate(() => {
    const label = [...(document.querySelector('[data-testid="composition-timeline"]') || document).querySelectorAll('div')]
      .find(d => d.textContent.trim() === 'showroom-01.jpg' && d.style.fontWeight === '700');
    if (!label) return null;
    let el = label;
    for (let i = 0; i < 6 && el; i++) {
      if (getComputedStyle(el).position === 'absolute'
        && el.getBoundingClientRect().width > 20) {
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
      }
      el = el.parentElement;
    }
    return null;
  });
  say(!!hit, 'a timeline block can be selected', hit ? JSON.stringify(hit) : 'no block found');
  if (hit) {
    await p.mouse.click(hit.x, hit.y);
    await p.waitForTimeout(600);
    const t = await text(p);

    say(/Transition in/.test(t), 'the inspector offers the transition');
    say(/Fade/.test(t) && /Via black/.test(t) && /Dissolve/.test(t),
      'with every type the model has, so nothing was lost with the strip');
    say(/Opacity:/.test(t), 'and opacity');
    say(/Fill frame/.test(t) && /Letterbox/.test(t), 'and fit');
    say(!/\bCover\b/.test(t) && !/\bContain\b/.test(t),
      'in ONE vocabulary — the inspector used to say Cover and Contain for the '
      + 'same two values the timeline called Fill frame and Letterbox');

    // The fault this whole move was for.
    const maxes = await p.evaluate(() => [...document.querySelectorAll('input[type=range]')]
      .map(i => i.max));
    say(maxes.filter(m => m === '2').length === 0,
      'and there is no 0–2 volume slider left to disagree with the 0–4 one',
      `range inputs: ${JSON.stringify(maxes)}`);
    say(maxes.includes('4'), 'while volume still runs to the model\'s own bound',
      `range inputs: ${JSON.stringify(maxes)}`);
  }

  await p.close();
}

// ── 11. Looking is not editing, leaving is not losing ────────────────────
//
// Three faults that lived together. Opening a reel scheduled a save, so the
// editor wrote to the database for being looked at — and `compositions.list`
// orders by `updated_at`, so browsing three reels to find the right one
// restamped and reordered all three. Switching reels guarded the `unsaved`
// state and let `error` through, so the control sitting beside "your last
// change is only in this tab" threw that change away without asking. And the
// share link never carried the reel's name, because the editor held the
// composition's `data` and not its row.
{
  const writes = [];
  const p = await b.newPage();
  p.on('pageerror', (e) => {
    if (/stub: no route/.test(e.message)) return;
    errs.push(`section 11: ${e.message}`);
  });
  const shared = [];
  p.on('request', (r) => {
    const u = new URL(r.url()).pathname;
    if (['PUT', 'POST', 'PATCH'].includes(r.method())) writes.push(`${r.method()} ${u}`);
    if (r.method() === 'POST' && /\/approvals\/clients\/[^/]+\/links$/.test(u)) {
      try { shared.push(JSON.parse(r.postData() || '{}')); } catch { shared.push(null); }
    }
  });
  await p.goto('http://127.0.0.1:4599/clients/c1/produce/studio', { waitUntil: 'networkidle' });
  await p.setViewportSize({ width: 1440, height: 1200 });
  await p.waitForTimeout(2600);

  say(writes.length === 0, 'opening a reel writes nothing at all',
    `${JSON.stringify(writes)} — a save on open bumps updated_at, and that column `
    + 'is the order of the list you are browsing and the only thing telling two '
    + '"Untitled" reels apart');
  const afterOpen = await text(p);
  say(/Saved/.test(afterOpen) && !/Not saved/.test(afterOpen),
    'and an untouched reel does not claim your work is at risk',
    'the red alert used to be the loudest thing on the screen on a page where '
    + 'nothing had been changed');

  // Now edit, let the save fail, and try to walk away from it.
  await p.route('**/api/compose/compositions/*', (route) => (
    route.request().method() === 'PUT' ? route.abort() : route.continue()));
  const hit = await p.evaluate(() => {
    const label = [...(document.querySelector('[data-testid="composition-timeline"]') || document).querySelectorAll('div')]
      .find(d => d.textContent.trim() === 'showroom-01.jpg' && d.style.fontWeight === '700');
    let el = label;
    for (let i = 0; i < 6 && el; i++) {
      if (getComputedStyle(el).position === 'absolute'
        && el.getBoundingClientRect().width > 20) {
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
      }
      el = el.parentElement;
    }
    return null;
  });
  if (hit) {
    await p.mouse.click(hit.x, hit.y);
    await p.waitForTimeout(400);
    const slider = p.locator('input[type=range]').first();
    await slider.fill('2.5');
    await slider.dispatchEvent('change');
    await p.waitForTimeout(2600);
  }
  say(/Not saved/.test(await text(p)), 'an edit the stub refuses reports as not saved');

  const heading = async () => (await p.locator('h1.h1').first().innerText().catch(() => '')).trim();
  const before = await heading();
  await p.locator('select[aria-label="Open another reel"]').first()
    .selectOption('2').catch(() => {});
  await p.waitForTimeout(1500);
  const after = await heading();
  say(before === 'Atlas showroom reel' && after === before,
    'switching reels with an unsavable edit in hand does not switch',
    `heading went "${before}" → "${after}" — it used to load the other reel and the `
    + 'edit was gone, with the warning about it still on screen');
  say(/stays open/.test(await text(p)),
    'and it says why rather than failing silently');

  // The share link's heading.
  await p.locator('button', { hasText: /^Share$/ }).first().click();
  await p.waitForTimeout(900);
  const make = p.locator('button', { hasText: /^Make the link$/ }).first();
  const canMake = await make.isEnabled().catch(() => false);
  say(canMake, 'the share dialog offers a render to send');
  if (canMake) {
    await make.click();
    await p.waitForTimeout(1200);
    const sentTitle = shared[0]?.title || '';
    say(/Atlas showroom reel/.test(sentTitle),
      "the share link carries the reel's name",
      `title sent: "${sentTitle}" — the editor held the composition's data, which has `
      + 'no title in it, so every link a client received was called "Reel — for your review"');
  }

  await p.close();
}

// ── 12. The top bar ──────────────────────────────────────────────────────
//
// What it replaces: a composition `<select>` as the first thing on the page,
// with the save state pushed to the far right of the same row, under the
// fixed connector indicator. The reel had no address at all — `openCompId`
// was component state — so it could not be linked, pasted or reached with
// Back, and that, rather than its styling, is what made the select
// load-bearing.
{
  const p = await open('/clients/c1/produce/studio');
  await p.setViewportSize({ width: 1280, height: 900 });
  await p.waitForTimeout(900);

  const bar = await p.evaluate(() => {
    const h1 = document.querySelector('h1.h1');
    const screenName = document.querySelector('h2.ds-shell__screen');
    const btn = (label) => [...document.querySelectorAll('button')]
      .find((b) => b.textContent.trim() === label);
    const saved = [...document.querySelectorAll('span')]
      .find((x) => /^(Saved|Saving…)$/.test(x.textContent.trim()));
    const box = (e) => (e ? (({ x, y, width }) => ({
      x: Math.round(x), y: Math.round(y), w: Math.round(width),
    }))(e.getBoundingClientRect()) : null);
    const exp = btn('Export');
    const play = document.querySelector('[data-testid="play"]');
    return {
      title: h1?.textContent?.trim() || null,
      titleBox: box(h1),
      screenName: screenName?.textContent?.trim() || null,
      exportClass: exp?.className || null,
      playClass: play?.className || null,
      savedBox: box(saved), savedText: saved?.textContent?.trim() || null,
      picker: document.querySelector('select[aria-label="Open another reel"]')?.value,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });

  say(bar.title === 'Atlas showroom reel',
    "the heading is the reel's name", `heading reads "${bar.title}"`);
  say(bar.screenName === null,
    'and not the name of the screen you are already on',
    `${bar.screenName} — an h2 reading "Studio", inside the section whose panel `
    + 'header says PRODUCE, next to the lit row that also says Studio');
  say(!!bar.savedBox && !!bar.titleBox
    && bar.savedBox.x - (bar.titleBox.x + bar.titleBox.w) < 120,
    'the save state sits beside the work it describes',
    `title ends at ${bar.titleBox?.x + bar.titleBox?.w}, save state at ${bar.savedBox?.x} — `
    + 'it used to be right-aligned 35px under the fixed connector indicator, where it '
    + 'read as part of that status cluster');
  say(/btn-primary/.test(bar.exportClass || ''),
    'Export is the one primary on the screen', `Export: ${bar.exportClass}`);
  say(!/btn-primary/.test(bar.playClass || ''),
    'and Play no longer outranks it',
    `Play: ${bar.playClass} — the most emphasised control in the Studio was "play the `
    + 'preview" while the thing the screen exists to produce was drawn like "-1 frame"');
  say(bar.picker === '',
    'the reel picker reads as a verb rather than repeating the title',
    `picker value "${bar.picker}"`);
  say(bar.overflow === 0, 'and the bar does not overflow at 1280',
    `${bar.overflow}px of horizontal scroll`);

  // Renaming, which is the reason the bar is worth building: without it the
  // name is a label nobody can change and "Untitled" is permanent.
  const renamed = [];
  p.on('request', (r) => {
    if (r.method() !== 'PUT') return;
    try {
      const body = JSON.parse(r.postData() || '{}');
      if (body.title !== undefined) renamed.push(body);
    } catch { /* not ours */ }
  });
  await p.locator('button[aria-label="Rename this reel"]').first().click();
  await p.waitForTimeout(300);
  const field = p.locator('input[aria-label="Reel name"]').first();
  say(await field.count() > 0, 'the name can be edited in place');
  await field.fill('Oculi Mundi autumn');
  await field.press('Enter');
  await p.waitForTimeout(1200);
  const after = (await p.locator('h1.h1').first().innerText().catch(() => '')).trim();
  say(after === 'Oculi Mundi autumn', 'and the new name is on the page',
    `heading reads "${after}"`);
  say(renamed.length === 1 && renamed[0].title === 'Oculi Mundi autumn'
    && renamed[0].data === undefined,
    'and a rename sends the title ALONE',
    `${JSON.stringify(renamed)} — compositions.update sets only the fields it is `
    + 'given, so a rename carrying `data` could write a stale timeline over an '
    + 'edit in flight');

  await p.close();
}

// ── 13. A reel has an address ────────────────────────────────────────────
{
  const p = await open('/clients/c1/produce/studio?open=2');
  await p.waitForTimeout(1200);
  const title = (await p.locator('h1.h1').first().innerText().catch(() => '')).trim();
  say(title === 'Material study', 'a pasted link opens the reel it names',
    `heading reads "${title}" — the editor used to open the first row of its own `
    + 'list whatever the address said, because the open reel was component state');

  await p.locator('select[aria-label="Open another reel"]').first().selectOption('1');
  await p.waitForTimeout(1400);
  say(/open=1/.test(p.url()), 'and opening another reel changes the address',
    `url is ${p.url()} — Back, a refresh and a pasted link all have to agree with `
    + 'what is on screen, and they cannot while the answer lives in a component');
  const after = (await p.locator('h1.h1').first().innerText().catch(() => '')).trim();
  say(after === 'Atlas showroom reel', 'and the screen follows the address',
    `heading reads "${after}"`);
  await p.close();
}

// ── 14. The chip that did not exist ──────────────────────────────────────
//
// Seventeen controls in the Studio carry `btn-chip` and seven of them pass
// `is-active`. Nothing in any stylesheet matched either class, so all of them
// rendered as native buttons — measured at 14px tall, #efefef, no border, no
// radius, weight 400 — and `is-active` meant NOTHING: the selected camera
// move, the selected transition, the selected fit and the shelf's selected
// scope were pixel for pixel identical to the unselected ones. The camera
// moves shipped this morning with no way to see which one was on.
{
  const p = await open('/clients/c1/produce/studio');
  await p.setViewportSize({ width: 1440, height: 1200 });
  await p.waitForTimeout(900);
  const hit = await p.evaluate(() => {
    const label = [...(document.querySelector('[data-testid="composition-timeline"]') || document).querySelectorAll('div')]
      .find(d => d.textContent.trim() === 'showroom-01.jpg' && d.style.fontWeight === '700');
    let el = label;
    for (let i = 0; i < 6 && el; i++) {
      if (getComputedStyle(el).position === 'absolute'
        && el.getBoundingClientRect().width > 20) {
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
      }
      el = el.parentElement;
    }
    return null;
  });
  if (hit) { await p.mouse.click(hit.x, hit.y); await p.waitForTimeout(500); }

  const chips = await p.evaluate(() => [...document.querySelectorAll('.btn-chip')].map((e) => {
    const c = getComputedStyle(e);
    return {
      text: e.textContent.trim().slice(0, 14),
      active: e.classList.contains('is-active'),
      height: Math.round(e.getBoundingClientRect().height),
      border: c.borderTopWidth, radius: c.borderTopLeftRadius,
      weight: c.fontWeight, bg: c.backgroundColor, colour: c.color,
    };
  }));

  say(chips.length > 10, 'the Studio is full of chips', `${chips.length} of them`);
  say(chips.every(c => c.height >= 24 && c.border !== '0px' && c.radius !== '0px'),
    'and every one of them is a chip rather than a native button',
    JSON.stringify(chips.find(c => c.height < 24 || c.border === '0px' || c.radius === '0px')
      || 'all styled')
    + ' — they measured 14px tall, #efefef, no border, no radius, next to a 36px pill');

  const on = chips.filter(c => c.active);
  const off = chips.filter(c => !c.active);
  say(on.length > 0 && off.length > 0, 'with some on and some off',
    `${on.length} on, ${off.length} off`);
  say(on.every(c => c.bg !== off[0].bg && c.colour !== off[0].colour),
    'and the one that is ON looks different from the ones that are not',
    `on ${on[0]?.bg}/${on[0]?.colour} against off ${off[0]?.bg}/${off[0]?.colour} — `
    + 'these were identical, so the selected camera move was invisible');
  say(on.some(c => /push-in|Hold|drift|rise|orbit|reveal|subtle/.test(c.text)),
    'including the camera move on the selected photograph',
    JSON.stringify(on.map(c => c.text)));

  // The other half of the same fault: `--primary` is defined nowhere, and two
  // sliders asked for it. An invalid accent-color falls back to the browser's
  // own blue, which made them the only blue controls in Corbel.
  const accents = await p.evaluate(() => [...document.querySelectorAll('input[type=range]')]
    .map(i => getComputedStyle(i).accentColor));
  say(accents.length > 0 && accents.every(a => a !== 'auto'),
    'and no slider is left on the browser\'s own blue',
    `accent colours: ${JSON.stringify(accents)}`);

  await p.close();
}

// ── 15. The keys fire after you click the thing you want to edit ─────────
//
// Measured on the shipped build: click a clip, the inspector opens, press
// Delete — nothing. Press S — nothing. The editing keys lived on the timeline
// lane's own keydown and fired only when that div had DOM focus, and clicking
// a CLIP does not focus it; clicking the ruler does. So the keys worked or
// did not depending on where you last clicked, and the loser was whoever
// clicked the thing they wanted to edit. Tab did not reach the lane either,
// in forty presses. Meanwhile the timeline printed a paragraph underneath
// itself telling you to press those keys.
{
  const p = await open('/clients/c1/produce/studio');
  await p.setViewportSize({ width: 1440, height: 1200 });
  await p.waitForTimeout(900);
  const blocks = () => p.evaluate(() => [...document.querySelectorAll('div')]
    .filter(d => d.style.fontWeight === '700' && d.parentElement
      && d.parentElement.style.pointerEvents === 'none')
    .map(d => d.textContent.trim()));
  const pick = async (name) => {
    const hit = await p.evaluate((n) => {
      const label = [...(document.querySelector('[data-testid="composition-timeline"]') || document).querySelectorAll('div')]
        .find(d => d.textContent.trim() === n && d.style.fontWeight === '700');
      let el = label;
      for (let i = 0; i < 6 && el; i++) {
        if (getComputedStyle(el).position === 'absolute'
          && el.getBoundingClientRect().width > 20) {
          const r = el.getBoundingClientRect();
          return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
        }
        el = el.parentElement;
      }
      return null;
    }, name);
    if (hit) { await p.mouse.click(hit.x, hit.y); await p.waitForTimeout(350); }
    return hit;
  };
  const focused = () => p.evaluate(() => document.activeElement.tagName);

  await pick('showroom-01.jpg');
  say(await focused() === 'BODY',
    'clicking a clip still does not focus the timeline lane',
    'which is the fault these assertions are about: the keys must not depend on it');

  const before = await blocks();
  await p.keyboard.press('Delete');
  await p.waitForTimeout(500);
  const after = await blocks();
  say(before.includes('showroom-01.jpg') && !after.includes('showroom-01.jpg'),
    'Delete removes the clip you clicked',
    `${JSON.stringify(before)} → ${JSON.stringify(after)} — this did nothing at all`);

  // Split, and the half that was being thrown away: the new piece is the one
  // selected, so you can cut, move on, cut again and delete the middle.
  const counted = async () => (await blocks()).length;
  await pick('atlas-walkthrough.mp4');
  const n0 = await counted();
  await p.keyboard.press('ArrowRight');
  for (let i = 0; i < 12; i += 1) await p.keyboard.press('ArrowRight');
  await p.waitForTimeout(300);
  await p.keyboard.press('s');
  await p.waitForTimeout(600);
  const n1 = await counted();
  say(n1 === n0 + 1, 'S splits the selected clip at the playhead',
    `${n0} blocks → ${n1}`);
  const lengths = await p.evaluate(() => {
    const rows = [...document.querySelectorAll('tr')];
    const row = rows.find(r => r.textContent.includes('At'));
    return row ? row.textContent.replace(/\s+/g, ' ').trim() : null;
  });
  say(!!lengths && !/00:00:00/.test(lengths),
    'and the piece left selected is the SECOND one',
    `${lengths} — splitItem has always returned the new id and the handler threw `
    + 'it away, so you were left holding the half you had already finished with');

  // The playhead, with one meaning for the arrows.
  const timecode = () => p.evaluate(() => {
    const el = [...document.querySelectorAll('*')]
      .find(e => e.children.length === 0 && /^\d\d:\d\d:\d\d \/ \d\d:\d\d:\d\d/.test(e.textContent.trim()));
    return el ? el.textContent.trim().split('/')[0].trim() : null;
  });
  const t0 = await timecode();
  await p.keyboard.press('Shift+ArrowRight');
  await p.waitForTimeout(400);
  const t1 = await timecode();
  say(!!t0 && !!t1 && t0 !== t1, 'Shift and an arrow move the playhead a second',
    `${t0} → ${t1} — the shortcut panel promised this and Compositor.jsx `
    + 'explicitly ignored shifted arrows, so it had never once worked');

  await p.close();
}

// ── 16. The timeline has a toolbar ───────────────────────────────────────
//
// Step 4. Until now the only controls that acted on the timeline were in the
// inspector's header, and measured at 1440x900 with the timeline scrolled
// into view every one of them sat at y = -301. At 1280 the inspector's
// Remove was at y = -86 and the Delete key did nothing, so THERE WAS NO
// REACHABLE WAY TO DELETE A CLIP.
{
  const p = await open('/clients/c1/produce/studio');
  await p.setViewportSize({ width: 1280, height: 800 });
  await p.waitForTimeout(900);
  const btn = (label) => p.locator('button', { hasText: new RegExp(`^${label}$`) }).first();
  const state = async () => p.evaluate(() => {
    const b = (t) => [...document.querySelectorAll('button')]
      .find(x => x.textContent.trim() === t);
    const box = (e) => (e ? (({ x, y, width }) => ({
      x: Math.round(x), y: Math.round(y), w: Math.round(width),
    }))(e.getBoundingClientRect()) : null);
    const tl = document.querySelector('[data-testid="composition-timeline"]');
    return {
      split: !!b('Split'), delete: !!b('Delete'),
      splitOff: b('Split')?.disabled, deleteOff: b('Delete')?.disabled,
      splitBox: box(b('Split')), undoBox: box(b('\u21a9')),
      timeline: tl ? Math.round(tl.getBoundingClientRect().height) : null,
      remove: !!b('Remove'), ripple: !!b('Ripple'),
      caption: /\d tracks · \d\d:/.test(document.body.innerText),
      prose: /alt-arrows trim/.test(document.body.innerText),
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });

  let st = await state();
  say(st.split && st.delete, 'Split and Delete are on the timeline');
  say(st.splitOff && st.deleteOff, 'and both are off with nothing selected',
    `split ${st.splitOff}, delete ${st.deleteOff} — a toolbar that offers a `
    + 'destructive verb for a selection that does not exist is a trap');
  say(!st.remove,
    "and the inspector's Remove is gone, not duplicated",
    'two doors for one gesture, and that one was at y = -86 at this width');
  say(!st.ripple, 'the ripple mode is gone',
    'it shifted ONE track, so a ripple delete on the picture left the music at '
    + 'full length and the reel ended on music over nothing');
  say(!st.caption, 'the third copy of the duration is gone',
    'the transport and the inspector footer both already say it');
  say(!st.prose, 'and the paragraph that listed the keyboard in prose',
    'it named two keys that no longer mean what it said and three that could '
    + 'not be fired from the gesture that selects a clip');
  say(st.overflow === 0 && st.timeline !== null && st.timeline < 240,
    'the timeline block is shorter than it was',
    `${st.timeline}px, against 292 before — caption 14, minimap 40, prose 50`);

  // Now select something, and watch the two verbs wake up.
  const hit = await p.evaluate(() => {
    const label = [...(document.querySelector('[data-testid="composition-timeline"]') || document).querySelectorAll('div')]
      .find(d => d.textContent.trim() === 'atlas-walkthrough.mp4' && d.style.fontWeight === '700');
    let el = label;
    for (let i = 0; i < 6 && el; i++) {
      if (getComputedStyle(el).position === 'absolute'
        && el.getBoundingClientRect().width > 20) {
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
      }
      el = el.parentElement;
    }
    return null;
  });
  await p.mouse.click(hit.x, hit.y);
  await p.waitForTimeout(400);
  st = await state();
  say(!st.deleteOff, 'Delete wakes up when a clip is selected');
  say(!st.splitOff,
    'and so does Split, before the playhead is anywhere near it',
    'greying Split on the playhead would hide the one precondition a person '
    + 'cannot see — a relationship between two things on screen — and a grey '
    + 'control reads as "splitting does not work on this clip"');

  // So it has to SAY what it needs, to the person who just asked for it.
  await btn('Split').click();
  await p.waitForTimeout(700);
  const asked = await p.evaluate(() => [...document.querySelectorAll('*')]
    .filter(e => e.children.length === 0 && /playhead where you want/.test(e.textContent))
    .map(e => e.textContent.trim())[0] || null);
  say(!!asked, 'and says what it needs instead of doing nothing', `${asked}`);

  for (let i = 0; i < 20; i += 1) await p.keyboard.press('ArrowRight');
  await p.waitForTimeout(400);

  const blocks = () => p.evaluate(() => [...document.querySelectorAll('div')]
    .filter(d => d.style.fontWeight === '700' && d.parentElement
      && d.parentElement.style.pointerEvents === 'none')
    .map(d => d.textContent.trim()));
  const n0 = (await blocks()).length;
  await btn('Split').click();
  await p.waitForTimeout(500);
  say((await blocks()).length === n0 + 1, 'the button splits what the key splits',
    `${n0} blocks → ${(await blocks()).length}`);
  await btn('Delete').click();
  await p.waitForTimeout(700);
  say((await blocks()).length === n0, 'and Delete removes it again',
    `back to ${(await blocks()).length}`);
  // One button with two behaviours and no voice is how an operator learns to
  // distrust a toolbar: sometimes the rest of the reel jumps left, sometimes
  // nothing moves, and nothing says which rule you were under.
  const said = await p.evaluate(() => [...document.querySelectorAll('*')]
    .filter(e => e.children.length === 0 && /^Removed .+\. Reel is now /.test(e.textContent))
    .map(e => e.textContent.trim())[0] || null);
  say(!!said, 'and says what it removed and what the reel is now', `${said}`);

  await p.close();
}

// ── 17. Delete closes the gap, when there is a gap to close ──────────────
//
// What replaced the ripple mode. The mode shifted one track whatever the
// shape of the reel, so a cutaway floating on its own track got slid earlier
// by a delete somewhere else, silently. What a person means by "close the
// gap" is narrower: the clip after this one was butted against it, so pull
// it back.
{
  const p = await open('/clients/c1/produce/studio');
  await p.setViewportSize({ width: 1440, height: 1200 });
  await p.waitForTimeout(900);

  const clickBlock = async (name) => {
    const hit = await p.evaluate((n) => {
      const label = [...(document.querySelector('[data-testid="composition-timeline"]') || document).querySelectorAll('div')]
        .find(d => d.textContent.trim() === n && d.style.fontWeight === '700');
      let el = label;
      for (let i = 0; i < 6 && el; i++) {
        if (getComputedStyle(el).position === 'absolute'
          && el.getBoundingClientRect().width > 20) {
          const r = el.getBoundingClientRect();
          return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
        }
        el = el.parentElement;
      }
      return null;
    }, name);
    if (!hit) return false;
    await p.mouse.click(hit.x, hit.y);
    await p.waitForTimeout(350);
    return true;
  };
  // The inspector's own "At" row, which is the item's start time.
  const startOf = async (name) => {
    if (!await clickBlock(name)) return null;
    return p.evaluate(() => {
      const row = [...document.querySelectorAll('tr')]
        .find(r => r.children[0]?.textContent.trim() === 'At');
      return row ? row.children[1].textContent.trim() : null;
    });
  };

  const before = await startOf('showroom-02.jpg');
  await clickBlock('showroom-01.jpg');
  await p.keyboard.press('Delete');
  await p.waitForTimeout(600);
  const after = await startOf('showroom-02.jpg');
  say(!!before && !!after && before !== after,
    'removing a clip pulls the one butted against it back',
    `showroom-02 started at ${before} and now starts at ${after} — this is what `
    + '"close the gap" means, and it used to need a mode you could not see');

  // And the case the mode got wrong: a clip with air in front of it stays
  // where the edit put it.
  const q = await open('/clients/c1/produce/studio');
  await q.setViewportSize({ width: 1440, height: 1200 });
  await q.waitForTimeout(900);
  const clickOn = async (page, name) => {
    const hit = await page.evaluate((n) => {
      const label = [...(document.querySelector('[data-testid="composition-timeline"]') || document).querySelectorAll('div')]
        .find(d => d.textContent.trim() === n && d.style.fontWeight === '700');
      let el = label;
      for (let i = 0; i < 6 && el; i++) {
        if (getComputedStyle(el).position === 'absolute'
          && el.getBoundingClientRect().width > 20) {
          const r = el.getBoundingClientRect();
          return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
        }
        el = el.parentElement;
      }
      return null;
    }, name);
    if (!hit) return false;
    await page.mouse.click(hit.x, hit.y);
    await page.waitForTimeout(350);
    return true;
  };
  const startOn = async (page, name) => {
    if (!await clickOn(page, name)) return null;
    return page.evaluate(() => {
      const row = [...document.querySelectorAll('tr')]
        .find(r => r.children[0]?.textContent.trim() === 'At');
      return row ? row.children[1].textContent.trim() : null;
    });
  };

  // Push the last clip two seconds later, which puts air in front of it.
  await clickOn(q, 'showroom-02.jpg');
  await q.keyboard.press('Shift+.');
  await q.keyboard.press('Shift+.');
  await q.waitForTimeout(400);
  const moved = await startOn(q, 'showroom-02.jpg');
  await clickOn(q, 'showroom-01.jpg');
  await q.keyboard.press('Delete');
  await q.waitForTimeout(600);
  const stayed = await startOn(q, 'showroom-02.jpg');
  say(!!moved && moved === stayed,
    'and a clip with air in front of it does not move',
    `it was at ${moved} and is at ${stayed} — the ripple mode slid this one `
    + 'earlier whatever the edit meant, and on another track entirely it would '
    + 'have slid the music under a picture that had not changed');

  await p.close();
  await q.close();
}

// ── 18. An empty reel, and a safety net that does not fire for nothing ───
{
  // Reel 2 in the stub has no tracks at all, which is what `+ New` makes.
  const p = await open('/clients/c1/produce/studio?open=2');
  await p.setViewportSize({ width: 1280, height: 900 });
  await p.waitForTimeout(1000);
  const t = await text(p);
  const verbs = await p.evaluate(() => [...document.querySelectorAll('button')]
    .filter(b => /^(Split|Delete|↩|↪)$/.test(b.textContent.trim()))
    .map(b => ({ t: b.textContent.trim(), off: b.disabled })));
  say(/add a clip to start editing/i.test(t),
    'an empty reel is told what to do rather than shown four dead verbs',
    'on a reel with nothing in it none of the four can ever be live, so they '
    + 'are not "not yet" — they are decoration that looks broken, and they are '
    + 'the first thing the Studio shows somebody who has just made a reel');
  say(verbs.length === 0, 'and the verbs are not drawn at all',
    JSON.stringify(verbs));
  say(/Fit/.test(t), 'while zoom and the shortcuts stay, because they always mean something');
  await p.close();
}

{
  // Clicking a clip and moving nothing used to commit a history entry, so
  // SELECTING lit Undo — and pressing it changed nothing and handed back a
  // Redo. A safety net that fires and does nothing is worse than no net.
  const p = await open('/clients/c1/produce/studio');
  await p.setViewportSize({ width: 1440, height: 1200 });
  await p.waitForTimeout(900);
  const undoOff = () => p.evaluate(() => [...document.querySelectorAll('button')]
    .find(b => b.textContent.trim() === '\u21a9')?.disabled);
  say(await undoOff() === true, 'Undo is off on a reel nobody has edited');
  const hit = await p.evaluate(() => {
    const label = [...(document.querySelector('[data-testid="composition-timeline"]') || document).querySelectorAll('div')]
      .find(d => d.textContent.trim() === 'showroom-01.jpg' && d.style.fontWeight === '700');
    let el = label;
    for (let i = 0; i < 6 && el; i++) {
      if (getComputedStyle(el).position === 'absolute'
        && el.getBoundingClientRect().width > 20) {
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
      }
      el = el.parentElement;
    }
    return null;
  });
  await p.mouse.click(hit.x, hit.y);
  await p.waitForTimeout(500);
  say(await undoOff() === true,
    'and still off after a click that selected a clip and moved nothing',
    'a pointer-down and a pointer-up with no move between them is not an edit');
  await p.close();
}

// ── 19. The player draws a photograph ────────────────────────────────────
//
// It did not. `Compositor.jsx` decided image-vs-video with
// `kind === 'design'`, and a photograph is `kind: 'clip'` with
// `still: true`, so the compositor built a <video> element, pointed it at a
// JPEG, and skipped the layer. Measured: the file was requested with
// initiatorType "video" and the canvas was 0% non-black on every frame of
// every photograph, while the render drew the picture correctly.
//
// No assertion could catch it, because every media URL in the fixture 404'd:
// 114 assertions were judging a black rectangle and none of them could tell
// a broken picture from a missing file. The stub serves the fixture's media
// now, and the photographs carry distinguishable colour bands — a flat
// fixture makes a pixel assertion vacuous, which this project learned once
// already with testsrc2.
{
  const p = await open('/clients/c1/produce/studio');
  await p.setViewportSize({ width: 1440, height: 1200 });
  await p.waitForTimeout(1200);

  const sample = () => p.evaluate(() => {
    const c = document.querySelector('canvas');
    if (!c) return null;
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const row = Math.floor(c.height / 2);
    const at = (f) => {
      const i = (row * c.width + Math.floor(c.width * f)) * 4;
      return { r: d[i], g: d[i + 1], b: d[i + 2] };
    };
    let nb = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 24) nb += 1;
    return { mid: at(0.5), nonBlackPct: Math.round(100 * nb / (d.length / 4)) };
  });

  // Waiting for the picture rather than for a clock: a video element decodes
  // its first frame when it decodes it, and a fixed sleep here is a flake
  // that would eventually be blamed on the renderer.
  let atZero = null;
  for (let i = 0; i < 20; i += 1) {
    atZero = await sample();
    if (atZero && atZero.nonBlackPct > 50) break;
    await p.waitForTimeout(250);
  }
  say(!!atZero && atZero.nonBlackPct > 50, 'the player draws the footage at the start',
    JSON.stringify(atZero));

  // Ten seconds in is the second photograph.
  for (let i = 0; i < 10; i += 1) await p.keyboard.press('Shift+ArrowRight');
  await p.waitForTimeout(1200);
  const onStill = await sample();
  say(!!onStill && onStill.nonBlackPct > 90,
    'and draws a PHOTOGRAPH rather than a black rectangle',
    `${JSON.stringify(onStill)} — this read 0% non-black on the day photographs `
    + 'shipped, so every camera-move chip drove a value nobody could see');
  say(!!onStill && onStill.mid.g > 100 && onStill.mid.r < 80 && onStill.mid.b < 80,
    'and it is the right part of the photograph',
    `centre pixel ${JSON.stringify(onStill?.mid)} — the fixture image is red | green | `
    + 'blue across, so a cover fit into 9:16 must show the green middle third');

  const fetchedAs = await p.evaluate(() => performance.getEntriesByType('resource')
    .filter((e) => /showroom-01/.test(e.name)).map((e) => e.initiatorType));
  say(fetchedAs.includes('img'), 'and it was loaded as an image, not as a video',
    JSON.stringify(fetchedAs));

  await p.close();
}

// ── 20. The frame you judge is the frame you export ──────────────────────
//
// The preview squashed the picture by 16.4% at 1280x800. The frame carried a
// height and a max-width that can disagree: in a column narrower than the
// frame the width was clamped and the height stood its ground, so a
// 1080x1920 composition drew into 188x400 — ratio 0.470 against 0.5625. It
// was correct at 1440 and at 1600, which is how it survived a day of
// measuring this screen: everyone who looked saw it right.
{
  for (const [w, h] of [[1280, 800], [1440, 900], [1600, 1000]]) {
    const p = await b.newPage();
    p.on('pageerror', (e) => {
      if (/stub: no route/.test(e.message)) return;
      errs.push(`aspect ${w}: ${e.message}`);
    });
    await p.setViewportSize({ width: w, height: h });
    await p.goto('http://127.0.0.1:4599/clients/c1/produce/studio', { waitUntil: 'networkidle' });
    await p.waitForTimeout(1500);
    const m = await p.evaluate(() => {
      const c = document.querySelector('canvas');
      if (!c) return null;
      const r = c.getBoundingClientRect();
      return {
        drawn: +(r.width / r.height).toFixed(4),
        model: +(c.width / c.height).toFixed(4),
        box: `${Math.round(r.width)}x${Math.round(r.height)}`,
      };
    });
    say(!!m && Math.abs(m.drawn - m.model) < 0.002,
      `the preview holds the composition's shape at ${w}x${h}`,
      `${m?.box}, drawn ${m?.drawn} against the model's ${m?.model}`);
    await p.close();
  }
}

// ── 21. The shell steps back on the Studio, and only there ───────────────
//
// Daniel, 9 November, after seeing the built screen against the mockup:
// "collapse the rail and panel to icons on this screen." The mockup gives the
// editor the whole window; the rail and the section panel were 340px of it
// before the Studio got a pixel.
{
  const shell = async (path) => {
    const p = await open(path);
    await p.setViewportSize({ width: 1440, height: 900 });
    await p.waitForTimeout(600);
    const m = await p.evaluate(() => {
      const w = (sel) => {
        const e = document.querySelector(sel);
        return e ? Math.round(e.getBoundingClientRect().width) : null;
      };
      const links = [...document.querySelectorAll('.app-nav a')];
      return {
        nav: w('.app-nav'), panel: w('.section-panel'), main: w('.app-main'),
        railIcons: document.querySelectorAll('.app-nav a svg').length,
        rowIcons: document.querySelectorAll('.sp-row svg, .sp-initial').length,
        // Every link keeps its text, whatever its size: a 56px strip of
        // unlabelled glyphs with no accessible name is not a navigation.
        named: links.every((a) => a.textContent.trim().length > 0),
        overflowing: links.filter((a) => a.getBoundingClientRect().width > 60).length,
        rowNames: [...document.querySelectorAll('.sp-row')].map((e) => e.title || ''),
      };
    });
    await p.close();
    return m;
  };

  const studio = await shell('/clients/c1/produce/studio');
  say(studio.nav === 56 && studio.panel === 56,
    'the Studio collapses the rail and the panel to icon strips',
    `rail ${studio.nav}px, panel ${studio.panel}px`);
  say(studio.main >= 1320, 'and hands the width to the work',
    `${studio.main}px of main, against 1100 with the shell open — 228px back`);
  say(studio.railIcons >= 12 && studio.rowIcons >= 8,
    'with a glyph on every row rather than a blank strip',
    `${studio.railIcons} in the rail, ${studio.rowIcons} in the panel`);
  say(studio.named && studio.overflowing === 0,
    'and every row keeps its name, clipped rather than removed',
    `${studio.overflowing} rows wider than the strip; a glyph with no `
    + 'accessible name is not a destination to anything that cannot see it');
  say(studio.rowNames.filter(Boolean).length >= 8,
    'and says what it is on hover', JSON.stringify(studio.rowNames));

  const library = await shell('/clients/c1/produce/library');
  // Measured against a screen that was never in focus mode, not against a
  // literal. This asserted `nav === 170`, which is a design decision rather
  // than the thing under test: the rail went to 184px when its icons were
  // hidden and the row labels needed the space, and this failed on a change
  // that had nothing to do with focus mode. What matters is that the shell
  // comes back to whatever it is everywhere else.
  const plain = await shell('/clients/c1/dashboard');
  say(library.nav === plain.nav && library.panel === plain.panel && library.nav > 56,
    'and the next screen along has its shell back',
    `rail ${library.nav}px, panel ${library.panel}px — focus mode is one `
    + 'screen asking for the window, not a preference that follows you');
}

// ── 22. The Studio fills the window ──────────────────────────────────────
//
// It used to be a tall document: measured 1149px in a 900px viewport, so the
// shelf — where material enters the Studio — began at y=930 and none of it
// was on screen when the Studio loaded. At 1280x800 only 56px of a 164px
// timeline was visible and the audio lane was entirely below the fold. Every
// geometric difference from the mockup was downstream of that one thing.
{
  for (const [w, h] of [[1440, 900], [1280, 800]]) {
    const p = await b.newPage();
    p.on('pageerror', (e) => {
      if (/stub: no route/.test(e.message)) return;
      errs.push(`fullheight ${w}: ${e.message}`);
    });
    await p.setViewportSize({ width: w, height: h });
    await p.goto('http://127.0.0.1:4599/clients/c1/produce/studio', { waitUntil: 'networkidle' });
    await p.waitForTimeout(1600);
    const m = await p.evaluate(() => {
      const box = (s) => {
        const e = document.querySelector(s);
        if (!e) return null;
        const r = e.getBoundingClientRect();
        return { top: Math.round(r.y), bottom: Math.round(r.y + r.height) };
      };
      return {
        docScroll: document.documentElement.scrollHeight,
        viewport: document.documentElement.clientHeight,
        mainScroll: document.querySelector('.app-main')?.scrollHeight ?? null,
        mainBox: Math.round(document.querySelector('.app-main')?.getBoundingClientRect().height ?? 0),
        timeline: box('[data-testid="composition-timeline"]'),
        bin: box('[data-studio-bin]'),
        canvas: box('canvas'),
      };
    });
    say(m.docScroll === m.viewport && m.mainScroll === m.mainBox,
      `nothing scrolls at ${w}x${h}`,
      `document ${m.docScroll} in ${m.viewport}, main ${m.mainScroll} in ${m.mainBox} — `
      + 'it was 1149 in 900');
    say(m.bin && m.bin.bottom <= h,
      `and the whole media bin is on screen at ${w}x${h}`,
      `${JSON.stringify(m.bin)} against a ${h}px window; as a strip under the `
      + 'timeline it used to start at y=930 and none of it was visible');
    say(m.timeline && m.timeline.bottom <= h,
      `and the whole timeline with it at ${w}x${h}`,
      `${JSON.stringify(m.timeline)}`);
    say(m.canvas && m.timeline && m.canvas.bottom <= m.timeline.top,
      `and the picture does not run under the timeline at ${w}x${h}`,
      `picture ends at ${m.canvas?.bottom}, timeline starts at ${m.timeline?.top} — `
      + 'the player was bounded by 50vh, a fraction of the WINDOW, which has '
      + 'nothing to do with the room it was given');
    await p.close();
  }
}

// ── 23. The transport can be clicked ─────────────────────────────────────
//
// This is a HIT TEST, and the defect it exists for is the reason it has to
// be. Every presence assertion in this file passed on the day Play could not
// be pressed: the button was in the DOM, it was 65x36, it was on screen, it
// had the right label, and `elementFromPoint` at the centre of it returned
// REDO. The player's wrapper was `height: 100%` with the well inside it also
// `height: 100%`, so the well took the whole box and the transport overflowed
// it — 456px of content in a 391px wrapper — and 65px of controls drew on top
// of the timeline toolbar. All four transport buttons were unreachable at
// 1440x900 and at 1280x800, and two of them fired a different, destructive
// command: a hand reaching for Play landed on an undo.
//
// Nothing short of asking the browser what is under the pixel would have
// caught it, and nothing short of that will catch the next one.
{
  for (const [w, h] of [[1440, 900], [1280, 800]]) {
    const p = await open('/clients/c1/produce/studio');
    await p.setViewportSize({ width: w, height: h });
    await p.waitForTimeout(700);

    const probe = await p.evaluate(() => {
      const out = { controls: {}, overflow: null };
      for (const id of ['play', 'step-back', 'step-fwd', 'to-start']) {
        const el = document.querySelector(`[data-testid="${id}"]`);
        if (!el) { out.controls[id] = { reached: false, landedOn: 'the control is not on the page' }; continue; }
        const b = el.getBoundingClientRect();
        const hit = document.elementFromPoint(Math.round(b.x + b.width / 2), Math.round(b.y + b.height / 2));
        out.controls[id] = {
          reached: !!hit && (el === hit || el.contains(hit)),
          landedOn: hit ? (hit.innerText || hit.getAttribute('aria-label') || hit.tagName).toString().replace(/\s+/g, ' ').slice(0, 30) : 'nothing',
        };
      }
      // The cause, asserted separately from the symptom: a player that
      // overflows its own box is the state in which the symptom is possible,
      // and it can be reintroduced without any control moving.
      const wrap = document.querySelector('[data-testid="compositor"]');
      if (wrap) out.overflow = { client: wrap.clientHeight, scroll: wrap.scrollHeight };
      return out;
    });

    for (const [id, r] of Object.entries(probe.controls)) {
      say(r.reached, `${id} can actually be clicked at ${w}x${h}`,
        r.reached ? '' : `the click landed on "${r.landedOn}"`);
    }
    say(probe.overflow && probe.overflow.scroll <= probe.overflow.client + 1,
      `and the player does not overflow its own box at ${w}x${h}`,
      `${probe.overflow?.scroll}px of content in a ${probe.overflow?.client}px box`);

    // The caveat under the picture is a disclosure now, closed. It was 17px
    // of permanent prose naming afftdn and loudnorm to somebody deciding
    // whether a cut lands, and 17px of this row is 10px of picture.
    const noteShut = await p.locator('[data-testid="render-note"]').count();
    say(noteShut === 0, `the render-only caveat is not printed under the picture at ${w}x${h}`,
      `render-note blocks on the page: ${noteShut}`);
    await p.locator('[data-testid="render-note-toggle"]').click();
    await p.waitForTimeout(200);
    const noteOpen = await p.locator('[data-testid="render-note"]').count();
    const noteText = noteOpen ? (await p.locator('[data-testid="render-note"]').innerText()) : '';
    say(noteOpen === 1 && /render-only/.test(noteText),
      'and opens on a control rather than being lost', noteText.slice(0, 80));
    await p.close();
  }
}

// ── 24. The verdict is above the fold, and the inspector is grouped ──────
//
// The reel checks are the one thing on this screen that answers "is this any
// good". Put last in the inspector, as the mockup has them, with every rule
// and every piece of evidence open, the panel was 1246px tall and its own
// HEADING landed 674px into a 524px scroller: the answer was below the fold
// on the screen whose job is to give it.
//
// Verdict first, reasoning on click. The assertions below are written so
// that DELETING the reasoning passes none of them: a panel that is short
// because it has nothing in it is not what was asked for.
{
  const p = await open('/clients/c1/produce/studio');
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.waitForTimeout(900);

  const read = () => p.evaluate(() => {
    const insp = document.querySelector('.studio-inspector');
    const rows = [...document.querySelectorAll('[data-check]')];
    const head = [...(insp?.querySelectorAll('span') || [])]
      .find((e) => /^Reel checks/i.test(e.textContent.trim()));
    const ib = insp?.getBoundingClientRect();
    const hb = head?.getBoundingClientRect();
    return {
      rows: rows.length,
      openRows: rows.filter((r) => r.getAttribute('aria-expanded') === 'true').length,
      panel: insp ? insp.scrollHeight : null,
      headInView: !!(ib && hb && hb.top >= ib.top - 1 && hb.bottom <= ib.bottom + 1),
      headOffset: ib && hb ? Math.round(hb.top - ib.top) : null,
      groups: [...(insp?.querySelectorAll('h3') || [])].map((h) => h.textContent.trim()),
    };
  });

  const shut = await read();
  say(shut.rows >= 8, 'every check is a row of its own', `${shut.rows} rows`);
  say(shut.openRows === 0, 'and none of them opens its reasoning unasked',
    `${shut.openRows} of ${shut.rows} open on load`);
  // The claim that matters, and it is geometric: the heading is INSIDE the
  // panel's visible box without scrolling, not merely present.
  say(shut.headInView,
    'so the verdict is on screen when the Studio opens, not below the fold',
    `the heading sits ${shut.headOffset}px into a ${shut.panel}px panel; `
    + 'it used to be 674px into a 524px scroller');

  // One check, on its own. A panel that opens everything on any click is the
  // state this replaced.
  await p.locator('[data-check]').first().click();
  await p.waitForTimeout(200);
  const one = await read();
  say(one.openRows === 1, 'a check opens on its own when you ask it',
    `${one.openRows} rows open`);
  say(one.panel > shut.panel + 20,
    'and what opens is REASONING, not an empty box',
    `${shut.panel}px → ${one.panel}px`);
  await p.locator('[data-check]').first().click();
  await p.waitForTimeout(200);

  // And all of it, for somebody reading the rules rather than the reel.
  await p.locator('text=Show the reasoning').click();
  await p.waitForTimeout(300);
  const all = await read();
  say(all.openRows === all.rows, 'and all of them together on one control',
    `${all.openRows} of ${all.rows}`);
  // The mutation guard: deleting the rules would make the default state
  // short and this assertion is what notices.
  say(all.panel > shut.panel + 400,
    'and the rules are all still there behind it',
    `${shut.panel}px closed against ${all.panel}px open`);

  // The inspector's own groups. The mockup has five titled sections; four of
  // ours are real, and Transform and Audio are not built, so they are absent
  // rather than drawn empty.
  say(all.groups.length >= 3, 'the inspector reads as named groups',
    JSON.stringify(all.groups));
  say(all.groups[0] === 'Clip',
    'and the clip you selected comes first, not the effects menu',
    `${JSON.stringify(all.groups)} — "+ Add effect" used to be the panel's first control`);
  await p.close();
}

// ── 25. A camera move is offered on footage, not only on photographs ─────
//
// `transformFor` does not care what the source is, and the render graph's
// animated-scale pixel test runs on a FILMED clip, so a slow push on footage
// was always producible. The inspector offered it only when the selected
// source was `still === true`, which is a gate with no reason behind it: the
// brief had it recorded as a fault for most of a day.
//
// Audio is the control: a camera move on a music bed is meaningless and the
// row must not appear, so this is not simply "the chips are always there".
{
  const p = await open('/clients/c1/produce/studio');
  await p.setViewportSize({ width: 1440, height: 1000 });
  await p.waitForTimeout(800);

  const select = async (fileName) => {
    const hit = await p.evaluate((n) => {
      const tl = document.querySelector('[data-testid="composition-timeline"]');
      if (!tl) return null;
      const label = [...tl.querySelectorAll('div')]
        .find((d) => d.textContent.trim() === n && d.style.fontWeight === '700');
      let el = label;
      for (let i = 0; i < 6 && el; i++) {
        if (getComputedStyle(el).position === 'absolute'
          && el.getBoundingClientRect().width > 20) {
          const r = el.getBoundingClientRect();
          return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
        }
        el = el.parentElement;
      }
      return null;
    }, fileName);
    if (!hit) return false;
    await p.mouse.click(hit.x, hit.y);
    await p.waitForTimeout(350);
    return true;
  };
  const inspector = () => p.evaluate(() =>
    (document.querySelector('.studio-inspector')?.innerText || '').replace(/\s+/g, ' '));

  const okClip = await select('atlas-walkthrough.mp4');
  const clipText = await inspector();
  say(okClip && /Camera move/.test(clipText),
    'a filmed clip is offered a camera move',
    okClip ? `inspector read: "${clipText.slice(0, 120)}"` : 'the block could not be selected');

  const okStill = await select('showroom-01.jpg');
  say(okStill && /Camera move/.test(await inspector()),
    'and a photograph still is');

  // The control. Written against AUDIO rather than against the absence of a
  // word, because "the chips are gone" goes green the day the chips are
  // renamed.
  const okAudio = await select('space.mp3');
  const audioText = await inspector();
  say(okAudio && !/Camera move/.test(audioText),
    'and a music bed is not, because a camera move on audio means nothing',
    okAudio ? `inspector read: "${audioText.slice(0, 120)}"` : 'the audio block could not be selected');
  await p.close();
}

// ── 26. The splitter ─────────────────────────────────────────────────────
//
// The timeline is content-sized, here and in the mockup — which only looks
// settled because the mockup draws exactly six lanes. Each lane costs 52px,
// so a reel grows a track and the picture shrinks. Daniel's call was a
// splitter rather than a fixed cap: the operator decides, once, and the
// browser remembers.
//
// Every assertion here is geometric and most are about what must NOT happen,
// because the failures of a draggable divider are all of that shape: the page
// starts scrolling, the timeline eats the picture, or the preference is lost.
{
  const p = await open('/clients/c1/produce/studio');
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.waitForTimeout(800);

  const read = () => p.evaluate(() => {
    const tl = document.querySelector('.studio-bottom');
    const c = document.querySelector('canvas');
    const sp = document.querySelector('[data-testid="studio-splitter"]');
    return {
      timeline: tl ? Math.round(tl.getBoundingClientRect().height) : null,
      timelineContent: tl ? tl.scrollHeight : null,
      picture: c ? Math.round(c.getBoundingClientRect().width) : null,
      splitterY: sp ? Math.round(sp.getBoundingClientRect().y) : null,
      role: sp ? sp.getAttribute('role') : null,
      orientation: sp ? sp.getAttribute('aria-orientation') : null,
      focusable: sp ? sp.tabIndex >= 0 : false,
      docScrolls: document.documentElement.scrollHeight > document.documentElement.clientHeight,
    };
  });
  const drag = async (dy) => {
    const b = await p.locator('[data-testid="studio-splitter"]').boundingBox();
    await p.mouse.move(b.x + 400, b.y + 4);
    await p.mouse.down();
    await p.mouse.move(b.x + 400, b.y + 4 + dy, { steps: 10 });
    await p.mouse.up();
    await p.waitForTimeout(350);
  };

  const start = await read();
  say(start.role === 'separator' && start.orientation === 'horizontal' && start.focusable,
    'the splitter is a separator a keyboard can reach',
    `role ${start.role}, orientation ${start.orientation}, focusable ${start.focusable}`);

  await drag(-180);
  const taller = await read();
  say(taller.timeline > start.timeline + 100 && taller.picture < start.picture,
    'dragging it up gives the timeline room and takes it from the picture',
    `timeline ${start.timeline} → ${taller.timeline}, picture ${start.picture} → ${taller.picture}`);
  say(!taller.docScrolls, 'and the page still does not scroll');

  // The preference, through a reload. A splitter nobody's browser remembers
  // is a splitter they drag every morning.
  await p.reload({ waitUntil: 'networkidle' });
  await p.waitForTimeout(1200);
  const reloaded = await read();
  say(Math.abs(reloaded.timeline - taller.timeline) <= 2,
    'and the browser remembers where it was left',
    `${taller.timeline} before the reload, ${reloaded.timeline} after`);

  // Shrunk below its own content, the TIMELINE scrolls — not the page. This
  // is the whole point of a sized row: the lanes go inside it.
  await drag(300);
  const small = await read();
  say(small.timeline < small.timelineContent,
    'squeezed small, the timeline scrolls its own lanes',
    `a ${small.timeline}px box over ${small.timelineContent}px of tracks`);
  say(!small.docScrolls, 'and still the page does not');
  say(small.picture > taller.picture,
    'and the picture takes back what the timeline gave up',
    `${taller.picture} → ${small.picture}`);

  // Both floors. Dragged past either end, the thing at that end survives.
  await drag(400);
  const floorTl = await read();
  say(floorTl.timeline >= 130,
    'it cannot squeeze the timeline below its toolbar, ruler and one lane',
    `${floorTl.timeline}px`);
  await drag(-2000);
  const floorPic = await read();
  say(floorPic.picture > 100,
    'nor take the picture down to a thumbnail',
    `${floorPic.picture}px wide; at a 160px floor this measured 68`);
  say(!floorPic.docScrolls, 'and neither extreme makes the page scroll');

  // Keyboard, and the reset.
  await p.locator('[data-testid="studio-splitter"]').focus();
  await p.keyboard.press('Home');
  await p.waitForTimeout(300);
  const home = await read();
  say(Math.abs(home.timeline - home.timelineContent) <= 2,
    'Home gives the timeline back to its own content',
    `${home.timeline}px box, ${home.timelineContent}px of content`);
  await p.keyboard.press('ArrowUp');
  await p.keyboard.press('ArrowUp');
  await p.waitForTimeout(300);
  const arrowed = await read();
  say(arrowed.timeline > home.timeline,
    'and the arrow keys move it, so it is not a mouse-only control',
    `${home.timeline} → ${arrowed.timeline}`);

  // A press that moves nothing changes nothing. Asserted on its own, from a
  // dragged state, because it is both the behaviour anybody expects from a
  // separator and the precondition for the reset below: a click that commits
  // the height under the pointer shifts the handle a few pixels, and the
  // second press of a double-click then lands on the timeline instead of the
  // handle, so the reset never fires.
  await drag(-150);
  const beforeTap = await read();
  const tapAt = await p.locator('[data-testid="studio-splitter"]').boundingBox();
  await p.mouse.click(tapAt.x + 400, tapAt.y + 4);
  await p.waitForTimeout(300);
  const afterTap = await read();
  say(afterTap.timeline === beforeTap.timeline,
    'pressing the splitter without moving it changes nothing',
    `${beforeTap.timeline}px before the click, ${afterTap.timeline}px after`);

  // Two presses in quick succession reset it. This is detected in
  // pointerdown rather than with onDoubleClick, because preventDefault on
  // pointerdown — which the drag needs, or it selects the whole page —
  // suppresses the click and dblclick that would follow. The handler was
  // bound and never once fired.
  const sp = await p.locator('[data-testid="studio-splitter"]').boundingBox();
  await p.mouse.dblclick(sp.x + 400, sp.y + 4);
  await p.waitForTimeout(400);
  const reset = await read();
  say(Math.abs(reset.timeline - reset.timelineContent) <= 2,
    'and a double-click fits it to its tracks again',
    `${reset.timeline}px box, ${reset.timelineContent}px of content — `
    + 'this returned the height of the second click until a press that moves '
    + 'nothing stopped committing one');
  await p.close();
}

// ── 27. The verdict is in the bar ────────────────────────────────────────
//
// Reel checks are the inspector's last group, which is where the mockup puts
// them. That is right for the detail and wrong for the ANSWER: select a clip
// and the heading sits 832px into a 654px panel, so the one line that says
// whether the reel is any good is off screen on the screen that exists to
// give it.
{
  const p = await open('/clients/c1/produce/studio');
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.waitForTimeout(800);

  const state = () => p.evaluate(() => {
    const insp = document.querySelector('.studio-inspector');
    const head = [...insp.querySelectorAll('span')]
      .find((e) => /^Reel checks/i.test(e.textContent.trim()));
    const ib = insp.getBoundingClientRect();
    const hb = head ? head.getBoundingClientRect() : null;
    const chip = document.querySelector('[data-testid="verdict-chip"]');
    const stage = document.querySelector('.studio-stage');
    return {
      chip: chip ? chip.innerText.replace(/\s+/g, ' ') : null,
      chipAboveTheWork: !!(chip && stage
        && chip.getBoundingClientRect().bottom <= stage.getBoundingClientRect().top + 1),
      panelCount: head ? head.innerText.replace(/\s+/g, ' ') : null,
      headVisible: !!(hb && hb.top >= ib.top - 1 && hb.bottom <= ib.bottom + 1),
      headOffset: hb ? Math.round(hb.top - ib.top + insp.scrollTop) : null,
      panelHeight: insp.clientHeight,
      scrollTop: Math.round(insp.scrollTop),
      focused: null,
    };
  });

  const first = await state();
  say(!!first.chip && first.chipAboveTheWork,
    'the verdict is in the bar, above the work',
    `chip read "${first.chip}"`);

  // ONE computation, not two. The bar could have called `checkReel` itself;
  // it would then disagree with the panel the first time either side changed,
  // and this panel merges the client's tracked terms into the edit before
  // judging. The numbers are compared rather than assumed.
  // Case-insensitive, because the panel's heading is uppercased in CSS and
  // its innerText comes back "6 OF 10". The numbers were right and the
  // matcher was wrong, which is its own small lesson about reading rendered
  // text instead of state.
  const nums = (t) => (t || '').match(/(\d+)\s+of\s+(\d+)/i);
  const chipN = nums(first.chip);
  const panelN = nums(first.panelCount);
  say(!!chipN && !!panelN && chipN[1] === panelN[1] && chipN[2] === panelN[2],
    'and it is the panel\'s own count, not a second opinion',
    `bar "${first.chip}" against panel "${first.panelCount}"`);

  // Why it earns the room. Select a clip — the first thing anyone does — and
  // the group goes under the fold.
  const hit = await p.evaluate(() => {
    const tl = document.querySelector('[data-testid="composition-timeline"]');
    const label = [...tl.querySelectorAll('div')]
      .find((d) => d.textContent.trim() === 'atlas-walkthrough.mp4' && d.style.fontWeight === '700');
    let el = label;
    for (let i = 0; i < 6 && el; i++) {
      if (getComputedStyle(el).position === 'absolute'
        && el.getBoundingClientRect().width > 20) {
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
      }
      el = el.parentElement;
    }
    return null;
  });
  if (hit) { await p.mouse.click(hit.x, hit.y); await p.waitForTimeout(500); }
  const selected = await state();
  say(hit && !selected.headVisible && !!selected.chip,
    'and with a clip selected the group is below the fold while the bar is not',
    `the heading sits ${selected.headOffset}px into a ${selected.panelHeight}px panel`);

  // Clicking it takes you there, and takes the keyboard with it.
  await p.locator('[data-testid="verdict-chip"]').click();
  await p.waitForTimeout(900);
  const after = await state();
  const landedOn = await p.evaluate(() =>
    document.activeElement ? document.activeElement.getAttribute('data-check') : null);
  say(after.scrollTop > selected.scrollTop + 100 && after.headVisible,
    'clicking it scrolls the inspector to the checks',
    `scrollTop ${selected.scrollTop} → ${after.scrollTop}, heading visible ${after.headVisible}`);
  say(!!landedOn,
    'and leaves the keyboard on the first check rather than back in the bar',
    `focus is on ${landedOn || 'nothing in the list'}`);
  await p.close();
}

// ── 28. A new reel is a new reel ─────────────────────────────────────────
//
// Three faults lived in this one gesture, and no drive could see any of them
// because the STUB answered the create POST with the GET list — a 200
// carrying an array — so `row.id` was undefined and the editor never left
// the reel it was on. A design review reported "`+ New` does not give the
// new reel an address" from exactly that, and the product had always set it.
// The harness manufactured a defect and hid two real ones behind it.
//
// With the route implemented, the empty reel is reachable, and it is the
// state in which the preview must go black and the verdict must admit it has
// nothing to judge.
{
  const p = await open('/clients/c1/produce/studio');
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.waitForTimeout(900);

  const read = () => p.evaluate(() => {
    const c = document.querySelector('canvas');
    let ink = null;
    if (c) {
      const g = c.getContext('2d');
      const d = g.getImageData(0, 0, c.width, c.height).data;
      let nb = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] > 12 || d[i + 1] > 12 || d[i + 2] > 12) nb++;
      ink = Math.round((nb / (d.length / 4)) * 1000) / 10;
    }
    const chip = document.querySelector('[data-testid="verdict-chip"]');
    return {
      url: location.pathname + location.search,
      ink,
      chip: chip ? chip.innerText.replace(/\s+/g, ' ') : null,
      verdict: chip ? chip.getAttribute('data-verdict') : null,
      panel: !!document.querySelector('[data-studio-checks]'),
      total: (document.querySelector('[data-testid="position"]') || {}).innerText || null,
    };
  });

  const before = await read();
  say(before.ink > 50, 'the reel that is open is drawing its own picture',
    `${before.ink}% non-black`);

  await p.locator('text=+ New').click();
  await p.waitForTimeout(2600);
  const fresh = await read();

  // (1) The address. A reel you cannot link to or refresh back onto is a reel
  // you can lose by pressing F5.
  say(/[?&]open=\d+/.test(fresh.url),
    'a reel made with + New has an address of its own',
    fresh.url);

  // (2) The picture. THE PREVIEW IS THE PROOF on this screen, and it was
  // showing the previous reel's proof: measured 88.9% non-black on a reel
  // with no sources, no tracks and a duration of 00:00:00. A canvas keeps
  // its pixels, and nothing redrew on a composition change.
  say(fresh.total && /00:00:00 \/ 00:00:00/.test(fresh.total),
    'and it really is empty', fresh.total);
  say(fresh.ink === 0,
    'and the preview is black rather than the last reel\'s picture',
    `${fresh.ink}% non-black; this measured 88.9% before`);

  // (3) The verdict. Asserted as the ABSENCE of a score rather than the
  // presence of a word, so renaming the state cannot make it pass.
  say(!fresh.panel, 'there is nothing to check, so no checks are drawn');
  say(fresh.verdict === 'none' && !/\d+ of \d+/.test(fresh.chip || ''),
    'and the bar does not wear the previous reel\'s score',
    `the chip reads "${fresh.chip}"`);

  // And it stays right. The first version of this fault was permanent: the
  // bar held the stale number across every later reel.
  await p.waitForTimeout(3000);
  const later = await read();
  say(later.verdict === 'none' && !/\d+ of \d+/.test(later.chip || ''),
    'and does not acquire one three seconds later either',
    `the chip reads "${later.chip}"`);
  await p.close();
}

// ── 29. The surplus goes to the panel, not to the black ──────────────────
//
// `240px 1fr 260px` is the mockup's grid and it was right for the mockup,
// whose picture is bounded by its WIDTH so the centre column earns every
// pixel. Ours is bounded by its HEIGHT, so `1fr` in the middle does not make
// the picture bigger — it makes the black bigger.
//
// Measured before this change, at 1920x1080: 813px of empty black beside a
// 447px picture, while the panel holding every control on the screen was
// 240px wide hiding 1341px of content behind a scroll.
{
  for (const [w, h] of [[1440, 900], [1920, 1080]]) {
    const p = await open('/clients/c1/produce/studio');
    await p.setViewportSize({ width: w, height: h });
    await p.waitForTimeout(900);

    const m = await p.evaluate(() => {
      const stage = document.querySelector('.studio-stage').getBoundingClientRect();
      const insp = document.querySelector('.studio-inspector');
      const bin = document.querySelector('[data-studio-bin]');
      const c = document.querySelector('canvas').getBoundingClientRect();
      const tr = document.querySelector('[data-testid="play"]');
      const well = document.querySelector('[data-testid="player-well"]');
      return {
        inspector: Math.round(insp.getBoundingClientRect().width),
        bin: Math.round(bin.getBoundingClientRect().width),
        picture: Math.round(c.width),
        black: Math.round(stage.width - c.width),
        transportRow: tr ? Math.round(tr.getBoundingClientRect().height) : null,
        // The transport's own row height, which is what a wrap costs.
        belowPicture: well ? Math.round(stage.height - well.getBoundingClientRect().height) : null,
      };
    });

    say(m.inspector > 300, `the inspector has room to be read at ${w}x${h}`,
      `${m.inspector}px; it was 240 at every width`);
    say(m.bin === 240, 'and the bin still takes the mockup\'s 240', `${m.bin}px`);
    say(m.black < m.inspector * 1.6,
      'so the empty black is no longer the widest thing on the screen',
      `${m.black}px of black against a ${m.inspector}px panel; at 1920 the `
      + 'black was 813 against 240');

    // The transport is a row of glyphs, and the assertion is its HEIGHT,
    // because the fault this replaced was four 36px word-pills wrapping onto
    // a second line the moment the column narrowed. A wrapped transport is
    // 32px of picture height, which on a 9:16 frame is 18px of width.
    say(m.belowPicture != null && m.belowPicture <= 44,
      'and the transport fits on one row under the picture',
      `${m.belowPicture}px between the well and the bottom of the stage; `
      + 'wrapped it measured 76');
    await p.close();
  }
}

// ── 30. The Studio's own ladder ──────────────────────────────────────────
//
// Daniel's call: this screen may break the house norms. It was already
// breaking them, unnamed. Measured inside `.studio-shell` before this:
// NINE distinct control heights, nineteen text nodes at 10px against a 12px
// floor, and every timeline block drawn in the same `var(--surface)` with a
// grey border on a lane that was also white — so a reel of four clips and a
// music bed read as five identical rectangles.
{
  const p = await open('/clients/c1/produce/studio');
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.waitForTimeout(900);

  const m = await p.evaluate(() => {
    const shell = document.querySelector('.studio-shell');
    const tl = document.querySelector('[data-testid="composition-timeline"]');

    // A block's colour, found by its label rather than by a class, so the
    // assertion survives a rename of anything in the implementation.
    const blockFor = (name) => {
      const label = [...tl.querySelectorAll('div')]
        .find((d) => d.textContent.trim() === name && d.style.fontWeight === '700');
      let el = label;
      for (let i = 0; i < 6 && el; i++) {
        if (getComputedStyle(el).position === 'absolute'
          && el.getBoundingClientRect().width > 20) return getComputedStyle(el).backgroundColor;
        el = el.parentElement;
      }
      return null;
    };

    const laneHeader = (txt) => {
      const el = [...tl.querySelectorAll('div')].find((d) => d.textContent.trim() === txt
        && Math.round(d.getBoundingClientRect().width) <= 60);
      if (!el) return null;
      const cs = getComputedStyle(el);
      return { w: cs.borderLeftWidth, colour: cs.borderLeftColor };
    };

    // Visible type only: a <style> element's own text is a text node too.
    const sizes = {};
    for (const el of shell.querySelectorAll('*')) {
      if (el.tagName === 'STYLE' || el.tagName === 'SCRIPT') continue;
      if (![...el.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim())) continue;
      const fs = Math.round(parseFloat(getComputedStyle(el).fontSize));
      sizes[fs] = (sizes[fs] || 0) + 1;
    }

    // Only buttons in the BUTTON VOCABULARY — anything carrying a `btn`
    // class. A bare <button> used as a row, which is what each reel check
    // is, takes the height of its own text and is not a control tier; the
    // first version of this counted ten of them and reported five tiers on a
    // screen that has three.
    const heights = {};
    for (const el of shell.querySelectorAll('button[class*="btn"]')) {
      const h = Math.round(el.getBoundingClientRect().height);
      if (h < 1) continue;
      heights[h] = (heights[h] || 0) + 1;
    }

    return {
      video: blockFor('atlas-walkthrough.mp4'),
      photo: blockFor('showroom-01.jpg'),
      audio: blockFor('space.mp3'),
      v1: laneHeader('V1'),
      a1: laneHeader('A1'),
      sizes,
      heights,
      rulerLabels: [...tl.querySelectorAll('div')]
        .filter((d) => /^\d+s$|^\d+:\d\d$/.test(d.textContent.trim()))
        .map((d) => d.textContent.trim()).slice(0, 4),
    };
  });

  // ── Colour by kind ──
  const distinct = new Set([m.video, m.photo, m.audio].filter(Boolean));
  say(distinct.size === 3,
    'footage, a photograph and a music bed are three different colours',
    `video ${m.video}, photograph ${m.photo}, audio ${m.audio} — all three were `
    + 'rgb(255, 255, 255)');
  say(m.v1 && m.a1 && parseInt(m.v1.w, 10) >= 3 && m.v1.colour !== m.a1.colour,
    'and each lane header carries its own kind down its left edge',
    `V1 ${JSON.stringify(m.v1)}, A1 ${JSON.stringify(m.a1)}; decision 8 asked `
    + 'for this when it deferred fixed lanes and it was never built');

  // ── The ladder ──
  const belowFloor = Object.keys(m.sizes).map(Number).filter((n) => n < 11);
  say(belowFloor.length === 0,
    'nothing on this screen is set below the ladder\'s floor',
    `sizes in use: ${JSON.stringify(m.sizes)}; nineteen nodes were at 10px`);

  // Three tiers, and the assertion is the COUNT rather than the numbers, so
  // retuning a tier does not fail it but adding a ninth does.
  const tiers = Object.keys(m.heights).map(Number).filter((h) => h >= 20);
  say(tiers.length <= 4,
    'and its controls come in a few deliberate sizes rather than nine',
    `${tiers.length} distinct heights in the button vocabulary: `
    + `${JSON.stringify(m.heights)} — 24 chip, 28 dense, 36 commit, and the `
    + 'text link, which sizes to its own words');

  // ── The ruler says less ──
  say(m.rulerLabels.length > 0 && m.rulerLabels.every((l) => l.length <= 5),
    'the ruler says the time rather than spelling out a timecode',
    `${JSON.stringify(m.rulerLabels)}; it read "00:01:00", eight characters of `
    + 'which four were the same on every tick');
  await p.close();
}

// ── 31. The Studio knows it is reel 2 of 4 ───────────────────────────────
//
// The screen was shaped like the `compositions` table: one row, opened by
// id, with a `<select>` of every other row. The job is a batch of thirty of
// which six need a human, and `batch_id` has been on the row since migration
// 249 with nothing here reading it. `VideoBatchReviewPage` carries the
// comment this is the other half of: "Approve, reject, and move. Ninety
// clicks otherwise."
//
// The stub's batch has four items on purpose — one approved, one rendered
// and pending (the open reel), one pending whose render FAILED, one blocked
// with no composition — because a stepper that only meets happy rows is a
// stepper nobody has tested.
{
  // Opened by address, because the reel every other section uses is
  // deliberately NOT in a batch.
  const p = await open('/clients/c1/produce/studio?open=2');
  // The verdict routes mutate the fixture, so this section puts the batch
  // back as it was briefed before reading anything. Without it the section
  // passes against a fresh stub and fails on the second run against the same
  // one — green in CI, red on a desk.
  await p.evaluate(() => fetch('/__reset-batch', { method: 'POST' }));
  await p.reload({ waitUntil: 'networkidle' });
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.waitForTimeout(1300);

  const read = () => p.evaluate(() => {
    const g = (s) => {
      const e = document.querySelector(s);
      return e ? e.innerText.replace(/\s+/g, ' ').trim() : null;
    };
    const ex = [...document.querySelectorAll('button')]
      .find((x) => x.innerText.trim() === 'Export');
    return {
      place: g('[data-testid="batch-place"]'),
      back: g('[data-testid="batch-back"]'),
      commit: g('[data-testid="batch-commit"]'),
      exportIsPrimary: !!ex && /btn-primary/.test(ex.className),
      title: (document.querySelector('h1') || {}).innerText || null,
      kicker: g('.studio-bar .kicker'),
    };
  });

  const first = await read();
  say(/\b2 of 4\b/i.test(first.place || ''),
    'the bar says which reel of the batch this is',
    `the kicker reads "${first.kicker}"`);
  say(/still to judge/i.test(first.place || ''),
    'and how many of them still want a human',
    `"${first.place}"`);
  say(first.back === 'Atlas Q4 showroom',
    'and names the run, as a way back to the sheet',
    `"${first.back}"`);

  // THE VERB THE SERVER WILL ACCEPT. `setVerdict` refuses to approve an item
  // whose render is not done, so a screen offering Approve on one would be
  // promising something that gets refused.
  say(first.commit === 'Approve & next',
    'a rendered reel with no unsaved edit offers to approve it',
    `the button reads "${first.commit}"`);
  say(!first.exportIsPrimary,
    'and Export steps back, because in a batch the decision is the commit',
    'Export was the only primary on the screen');

  // The bracket keys first, while both of the waiting reels still are.
  // Done after the approval below, this walks a batch the section itself has
  // just changed, and the step back has nowhere to go — which is correct
  // behaviour and a broken test.
  await p.keyboard.press(']');
  await p.waitForTimeout(1700);
  const stepped = await read();
  say(/Lookbook teaser/.test(stepped.title || '') && /\b3 of 4\b/i.test(stepped.place || ''),
    'the bracket keys walk the reels that are waiting',
    `"]" landed on "${(stepped.title || '').trim()}" ${stepped.place}`);
  await p.keyboard.press('[');
  await p.waitForTimeout(1700);
  const back = await read();
  say(/Material study/.test(back.title || '') && /\b2 of 4\b/i.test(back.place || ''),
    'and step back the same way',
    `"[" landed on "${(back.title || '').trim()}" ${back.place}`);

  // Pressing it sends the right verb for the right ITEM, and moves on. A
  // button that posts nothing, or posts for the wrong row, looks identical
  // on screen — so the stub records what it was asked for and this reads it.
  await p.locator('[data-testid="batch-commit"]').click();
  await p.waitForTimeout(2600);
  const after = await read();
  const sent = await p.evaluate(async () =>
    (await fetch('/__batch-actions')).json());
  // Asserted by WHAT WAS ASKED, not by how many rows the log has: the stub
  // keeps its log for the life of the process, so a count passes on a fresh
  // stub and fails on the second run against the same one. That is a test
  // that depends on how you ran it.
  const verdicts = sent.filter((a) => a.verb === 'verdict');
  say(verdicts.length > 0
    && verdicts.every((a) => a.itemId === 'vi2' && a.verdict === 'approved'),
    'pressing it approves THIS item, by id, and not another',
    JSON.stringify(sent));
  say(/Lookbook teaser/.test(after.title || ''),
    'and opens the next one that still wants a human',
    `now on "${(after.title || '').trim()}"`);
  say(/\b3 of 4\b/i.test(after.place || ''),
    'which knows its own place in the same batch', `"${after.place}"`);

  // The failed item. Its render is not done, so Approve is not on offer —
  // the verb changes rather than the button failing.
  say(after.commit === 'Render & next',
    'a reel whose render failed offers to render it, not to approve it',
    `the button reads "${after.commit}" — the server refuses to approve an `
    + 'item that has not finished rendering, so offering it would be a lie');

  await p.close();
}

// ── 32. A reel that is in no batch says so by saying nothing ─────────────
//
// The other half of the claim, and the one that stops the bar appearing on
// every screen: a reel somebody made on their own has no position, no
// verdict to record, and no sheet to go back to.
{
  const p = await open('/clients/c1/produce/studio?open=1');
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.waitForTimeout(1300);
  const m = await p.evaluate(() => ({
    title: (document.querySelector('h1') || {}).innerText || null,
    kicker: (document.querySelector('.studio-bar .kicker') || {}).innerText || null,
    commit: !!document.querySelector('[data-testid="batch-commit"]'),
    place: !!document.querySelector('[data-testid="batch-place"]'),
    exportIsPrimary: !![...document.querySelectorAll('button')]
      .find((x) => x.innerText.trim() === 'Export' && /btn-primary/.test(x.className)),
  }));
  say(/Atlas showroom reel/.test(m.title || ''), 'the reel that belongs to no batch opens',
    `"${(m.title || '').trim()}"`);
  say(!m.commit && !m.place,
    'and is offered no verdict and no position',
    `commit ${m.commit}, place ${m.place}`);
  say(/Reel/i.test(m.kicker || ''), 'the kicker says what it is instead',
    `"${(m.kicker || '').replace(/\s+/g, ' ').trim()}"`);
  say(m.exportIsPrimary,
    'and Export is the primary again, because here it IS the commit');
  await p.close();
}

say(errs.length === 0, 'no page errors', errs.join(' | '));

await b.close();
console.log(`\n${fails === 0 ? 'ALL' : 'SOME'} — ${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
