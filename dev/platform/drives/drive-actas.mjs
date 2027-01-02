import pw from './pw.mjs';

// The act-as band: a platform admin's tenant picker.
//
// Unit guards pin the claim's two-hour deadline. What they cannot see is the
// thing that actually bites: the band is FIXED at y=0, and five other rules
// size themselves against the window. Get --act-as-h wrong and the nav
// overflows, the focus screen scrolls, and the fixed top-right bar sits UNDER
// the band, which hides global search and the timer. Nothing throws. The last
// one is exactly how the Studio export button was covered in December, found
// then by a geometry guard rather than by looking at a screenshot.
//
// So the assertions here are mostly arithmetic on bounding boxes, and the one
// that matters most intersects the band against every control in the fixed bar.
const b = await pw.chromium.launch();
const errs = [];
let fails = 0;
const say = (ok, what, extra = '') => {
  if (!ok) fails += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${extra ? '  — ' + extra : ''}`);
};

// role: undefined (plain admin), 'platform' (admin at home), 'actas' (in Caro).
const open = async (path, role) => {
  const ctx = await b.newContext({ viewport: { width: 1600, height: 900 } });
  if (role) {
    await ctx.addCookies([{ name: 'stubrole', value: role, domain: '127.0.0.1', path: '/' }]);
  }
  const p = await ctx.newPage();
  p.on('pageerror', (e) => {
    if (/stub: no route/.test(e.message)) return;
    errs.push(`${path} [${role || 'admin'}]: ${e.message}`);
  });
  await p.goto('http://127.0.0.1:4599' + path, { waitUntil: 'networkidle' });
  await p.waitForTimeout(1200);
  return p;
};
const text = async (p) => (await p.locator('body').innerText()).replace(/\s+/g, ' ');
const bandH = (p) => p.evaluate(() =>
  getComputedStyle(document.documentElement).getPropertyValue('--act-as-h').trim());

/* ── Nobody else sees it ───────────────────────────────────────────────── */
{
  const p = await open('/clients/c1/data');
  say(await p.locator('.act-as-band').count() === 0,
    'a plain admin gets no band at all');
  const h = await bandH(p);
  say(h === '' || h === '0px',
    'and no room is reserved for one', `--act-as-h: ${h || 'unset'}`);
  await p.close();
}

/* ── A platform admin at home ──────────────────────────────────────────── */
{
  const p = await open('/clients/c1/data', 'platform');
  say(await p.locator('.act-as-band').count() === 1, 'a platform admin gets the band');
  say(await p.locator('.act-as-band.is-home').count() === 1,
    'and at home it is the quiet variant');
  const t = await text(p);
  say(/Platform admin/i.test(t), 'which says so');
  say(!/Acting as/i.test(t), 'and does not claim to be acting as anyone');

  // The picker offers the other tenants and not the admin's own.
  const opts = await p.locator('.act-as-band select option').allInnerTexts();
  say(opts.some((o) => /Caro/i.test(o)), 'the picker offers Caro', opts.join(' | '));
  say(!opts.some((o) => /October/i.test(o)),
    'and not October, which is the admin\u2019s own', opts.join(' | '));
  await p.close();
}

/* ── Acting as a licensee ──────────────────────────────────────────────── */
{
  const p = await open('/clients/c1/data', 'actas');
  say(await p.locator('.act-as-band').count() === 1, 'the band is there while acting as');
  say(await p.locator('.act-as-band.is-home').count() === 0,
    'and it is NOT the quiet variant');
  const t = await text(p);
  say(/Acting as/i.test(t), 'it says whose tenant this is');
  say(/Caro/i.test(t), 'and names them', t.slice(0, 80));
  say(/min left/i.test(t), 'the two hours are counted down, not implied');
  say(await p.locator('.act-as-band button').count() >= 1, 'with a way back');

  // The flip has to be unmissable, so assert the colours really invert rather
  // than trusting the class name.
  const colours = await p.locator('.act-as-band').evaluate((el) => {
    const cs = getComputedStyle(el);
    return { bg: cs.backgroundColor, fg: cs.color };
  });
  const lum = (c) => {
    const [r, g, bl] = c.match(/\d+/g).slice(0, 3).map(Number).map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const ratio = (a, c) => {
    const [hi, lo] = [lum(a), lum(c)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  const contrast = ratio(colours.bg, colours.fg);
  say(contrast >= 4.5, 'its own text is legible on it', `${contrast.toFixed(2)}:1`);
  say(lum(colours.bg) < 0.1,
    'and the strip is dark, not a tint', `bg luminance ${lum(colours.bg).toFixed(3)}`);
  await p.close();
}

/* ── The geometry. This is the part that silently breaks. ──────────────── */
{
  const p = await open('/clients/c1/data', 'actas');
  const band = await p.locator('.act-as-band').boundingBox();
  say(!!band && Math.round(band.y) === 0, 'the band sits at the very top', `y ${band && band.y}`);
  say(!!band && Math.round(band.height) === 36, 'and is 36px tall', `${band && band.height}px`);

  const h = await bandH(p);
  say(h === '36px', 'the reserved room matches the band it is reserving for', h);

  // THE one. The fixed top-right bar carries global search and the timer. At
  // top: 18px flat it would be covered by 18px of band.
  const bar = p.locator('.client-topbar');
  if (await bar.count()) {
    const bb = await bar.boundingBox();
    say(bb.y >= band.y + band.height,
      'the fixed client bar clears the band entirely',
      `bar top ${bb.y.toFixed(1)}, band bottom ${(band.y + band.height).toFixed(1)}`);

    // Every control in it, not just the container, because a child can stick out.
    const controls = await bar.locator('button, a, input').all();
    let covered = [];
    for (const c of controls) {
      const cb = await c.boundingBox();
      if (!cb) continue;
      if (cb.y < band.y + band.height) {
        covered.push(`${(await c.innerText().catch(() => '')).slice(0, 18) || 'control'}@${cb.y.toFixed(0)}`);
      }
    }
    say(covered.length === 0,
      'and so does every control inside it', covered.join(', ') || `${controls.length} checked`);
  } else {
    say(false, 'the fixed client bar was not on the page to check');
  }

  // The nav is a full-height sticky. Without the variable it overflows by 36px.
  const nav = await p.locator('.app-nav').boundingBox();
  const vh = await p.evaluate(() => window.innerHeight);
  if (nav) {
    say(Math.round(nav.height) <= vh - 36 + 1,
      'the nav is shortened by the band, not pushed off the bottom',
      `nav ${nav.height.toFixed(0)}px, window ${vh}px`);
    say(nav.y >= band.height - 1, 'and starts below it', `y ${nav.y.toFixed(1)}`);
  }
  await p.close();
}

/* ── And the same page with no band is unchanged ───────────────────────── */
{
  const withBand = await open('/clients/c1/data', 'actas');
  const without = await open('/clients/c1/data');
  const a = await withBand.locator('.client-topbar').boundingBox();
  const c = await without.locator('.client-topbar').boundingBox();
  if (a && c) {
    say(Math.round(a.y - c.y) === 36,
      'the bar moves down by exactly the band, no more',
      `${c.y.toFixed(1)} -> ${a.y.toFixed(1)}`);
  }
  const h = await bandH(without);
  say(h === '' || h === '0px', 'and a session with no band reserves nothing', h || 'unset');
  await withBand.close();
  await without.close();
}

await b.close();
if (errs.length) { console.log('\npage errors:'); errs.forEach((e) => console.log('  ' + e)); }
else console.log('\nno page errors');
if (fails || errs.length) {
  console.log(`\n--- ACT-AS DRIVES: ${fails} failed ---`);
  process.exit(1);
}
console.log('\n--- ACT-AS DRIVES PASS ---');
