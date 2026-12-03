// The Time section, driven.
//
// Every static check can pass on a section that renders nothing: nav/sections.js
// is correct, the route exists, the rail links to it, and the page throws on
// mount. The agent guide says this codebase has shipped that three times, so
// the rows get opened in a browser.
//
// Two things beyond "it rendered" are worth asserting here, because both are
// the kind of wrong that looks fine:
//
//   the percentage is not clamped at 100, so a client at 140% reads 140 — the
//   only row on the screen worth acting on;
//
//   currencies are not summed, so the totals strip shows one card per currency
//   and no grand total.
import pw, { artifact } from './pw.mjs';

const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
const B = 'http://127.0.0.1:4599';
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { c ? pass++ : fail++; console.log(`${c ? 'ok  ' : 'FAIL'} ${n}${x ? '  ' + x : ''}`); };
const errs = [];

// This drive starts, moves and stops a timer and deletes an entry, so the stub
// it runs against does not end where it began. Without this it passes once and
// fails on the second run in the same stub — CI gets a fresh one and would
// never have shown it. Same convention as /__edit/reset.
await fetch(`${B}/__time/reset`).catch(() => {});

// ── Every row opens a screen ────────────────────────────────────────────────
{
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
  page.on('pageerror', e => errs.push('time: ' + e.message));

  for (const [slug, heading] of [
    ['burn', 'Retainer burn'],
    ['log', 'Log time'],
    ['retainers', 'Retainers'],
  ]) {
    await page.goto(`${B}/time/${slug}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(700);
    const seen = await page.evaluate(() => {
      const main = document.querySelector('.app-main') || document.body;
      return {
        h1: main.querySelector('h1')?.textContent?.trim() || '',
        text: (main.innerText || '').trim().length,
      };
    });
    ok(seen.h1 === heading, `/time/${slug} opens and names itself`, seen.h1 || '(no h1)');
    ok(seen.text > 120, `/time/${slug} has a body`, `${seen.text} chars`);
  }

  // The bare /time lands on burn, which is the screen worth defaulting to.
  await page.goto(`${B}/time`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(700);
  const dflt = await page.evaluate(() => document.querySelector('.app-main h1')?.textContent?.trim() || '');
  ok(dflt === 'Retainer burn', '/time defaults to burn, not the log', dflt);

  await page.close();
}

// ── Burn tells the truth on screen ──────────────────────────────────────────
{
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
  page.on('pageerror', e => errs.push('burn: ' + e.message));
  await page.goto(`${B}/time/burn`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);

  const table = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.app-main tbody tr')];
    return rows.map(r => [...r.querySelectorAll('td')].map(td => td.innerText.trim()));
  });
  ok(table.length === 3, 'all three clients are listed', `${table.length} rows`);

  // Worst first: the row you opened the screen for should not be third.
  ok(/Hillcroft/.test(table[0]?.[0] || ''), 'the worst offender sorts to the top', table[0]?.[0]);

  const over = table.find(r => /Hillcroft/.test(r[0] || ''));
  ok(over && over[4] === '140%', 'and reads 140%, not clamped to 100%', over && over[4]);
  ok(over && over[3] === '-8h', 'with hours left going negative', over && over[3]);

  // A client nobody priced is listed and flagged, not filtered out.
  const unpriced = table.find(r => /Atlanta/.test(r[0] || ''));
  ok(unpriced && /no retainer set/.test(unpriced[0]), 'an unpriced client is flagged on its row', unpriced && unpriced[0]);
  ok(unpriced && unpriced[4] === '—', 'and shows no invented percentage', unpriced && unpriced[4]);

  // One card per currency, and nothing that looks like a cross-currency total.
  const cards = await page.evaluate(() =>
    [...document.querySelectorAll('.app-main .card')]
      .map(c => (c.querySelector('.caption')?.textContent || '').trim())
      .filter(Boolean));
  ok(cards.includes('GBP'), 'the totals strip names the currency', cards.join(' | '));
  ok(cards.includes('No retainer'), 'and calls out hours with no retainer behind them');
  ok(!cards.some(c => /^total$/i.test(c)), 'and offers no grand total across currencies');

  await page.screenshot({ path: artifact('time-burn.png'), fullPage: true });
  await page.close();
}

// ── The timer bar renders on every screen ───────────────────────────────────
{
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
  page.on('pageerror', e => errs.push('timer: ' + e.message));
  for (const slug of ['burn', 'log', 'retainers']) {
    await page.goto(`${B}/time/${slug}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(600);
    const hasStart = await page.evaluate(() =>
      [...document.querySelectorAll('.app-main button')].some(b => b.textContent.trim() === 'Start'));
    // A running timer is a fact about right now; it should be visible whichever
    // screen you are reading, which is also how you notice one you forgot.
    ok(hasStart, `the timer control is present on /time/${slug}`);
  }
  await page.close();
}

// ── Pasting a block of retainers ────────────────────────────────────────────
//
// The preview is the whole safety story: a line attached to the wrong client,
// or a fee read as 2 instead of 2000, is not a mistake anything downstream
// catches. So this checks what the screen SHOWS before Apply, not just that
// the parser is right — that is tests/retainerPaste.test.mjs's job.
{
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
  page.on('pageerror', e => errs.push('bulk: ' + e.message));
  await page.goto(`${B}/time/retainers`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);

  const box = page.locator('.app-main textarea').first();
  await box.fill([
    'Oculi Mundi, 10, 2000, GBP',       // fine
    'Hillcroft, 20, $4000',             // partial name, symbol sets the currency
    'Nobody Ltd, 5',                    // no such client
    'Oculi Mundi, 10, £2,000, GBP',     // the thousands-comma trap
  ].join('\n'));
  await page.waitForTimeout(500);

  const preview = await page.evaluate(() =>
    [...document.querySelectorAll('.app-main table tbody tr')]
      .map(r => [...r.querySelectorAll('td')].map(td => td.innerText.trim())));
  ok(preview.length === 4, 'every pasted line is previewed, good and bad', `${preview.length} rows`);
  ok(/Oculi Mundi/.test(preview[0][0]) && preview[0][1] === '10h', 'a clean line resolves to a client', preview[0].join(' | '));
  ok(/USD 4,000/.test(preview[1][2]), 'a $ sets the currency', preview[1][2]);
  ok(/No client called/.test(preview[2][3]), 'an unknown client is flagged on its own row', preview[2][3]);
  ok(/thousands comma/i.test(preview[3][3]), 'and the thousands-comma line refuses rather than guessing', preview[3][3]);

  // Nothing may be written for a bad line, and the button must say how many.
  const btn = await page.evaluate(() =>
    [...document.querySelectorAll('.app-main button')].map(b => b.innerText.trim()).find(t => /^Apply/.test(t)));
  ok(btn === 'Apply 2', 'Apply counts only the lines it understood', String(btn));

  await page.screenshot({ path: artifact('time-bulk-retainers.png'), fullPage: true });
  await page.close();
}

// ── The quick timer on a client's own page ──────────────────────────────────
//
// Clicked, not just rendered. The Delete button on the Time page shipped
// calling `api.del`, which does not exist: the page rendered correctly, the
// drive passed, and every click threw. Rendering is not behaviour.
{
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
  page.on('pageerror', e => errs.push('client-timer: ' + e.message));
  const label = () => page.evaluate(() =>
    (document.querySelector('[data-testid="client-timer"]')?.innerText || '').replace(/\s+/g, ' ').trim());

  await page.goto(`${B}/clients/c1/dashboard`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);
  ok(/Start timer/.test(await label()), 'a client page offers to start a timer', await label());

  await page.getByRole('button', { name: 'Start timer' }).click();
  await page.waitForTimeout(700);
  const running = await label();
  ok(/Stop/.test(running) && /\d+m/.test(running), 'starting shows the elapsed figure and Stop', running);

  // The elapsed chip first shipped with `nav-chip`, which is built for the
  // dark rail: light text and a 22% white border. On the cream hero it was
  // grey on cream. Every assertion above still passed, because they read text
  // and the text was there. So this measures whether it can be seen.
  const contrast = await page.evaluate(() => {
    const chip = [...document.querySelectorAll('[data-testid="client-timer"] span')]
      .find(e => /\d+m/.test(e.textContent));
    if (!chip) return null;
    const lum = (c) => {
      const [r, g, b] = c.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number)
        .map(v => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    // Composite the background the way a screen does. The chip's own is a 10%
    // tint, so reading it alone compares the text against a colour nothing
    // actually renders — the first version of this check did that and reported
    // 1.2:1 for a chip the screenshot shows is perfectly legible.
    const parse = (c) => {
      const n = (c.match(/[\d.]+/g) || []).map(Number);
      return { r: n[0] || 0, g: n[1] || 0, b: n[2] || 0, a: n.length > 3 ? n[3] : 1 };
    };
    const over = (fg, bg) => ({
      r: fg.r * fg.a + bg.r * (1 - fg.a),
      g: fg.g * fg.a + bg.g * (1 - fg.a),
      b: fg.b * fg.a + bg.b * (1 - fg.a),
      a: 1,
    });
    const layers = [];
    for (let el = chip; el; el = el.parentElement) {
      const c = parse(getComputedStyle(el).backgroundColor);
      if (c.a > 0) layers.push(c);
      if (c.a === 1) break;
    }
    let bgC = layers.pop() || { r: 255, g: 255, b: 255, a: 1 };
    while (layers.length) bgC = over(layers.pop(), bgC);
    const bg = `rgb(${Math.round(bgC.r)}, ${Math.round(bgC.g)}, ${Math.round(bgC.b)})`;
    const a = lum(getComputedStyle(chip).color), b = lum(bg);
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    return { ratio: Math.round(ratio * 10) / 10, fg: getComputedStyle(chip).color, bg };
  });
  // 3:1, the WCAG floor for a non-text UI indicator, and what this guard is
  // for: the nav-chip version measured 1.9:1 and could not be read at all.
  //
  // Not 4.5:1, deliberately, and worth stating so nobody "fixes" this later by
  // inventing a local colour. The chip uses the app's own `chip-success`, which
  // is `--positive` #2e7d32 on `--positive-soft`, and composites to 4.3:1
  // against the page. That is marginally under AA for small text and it is the
  // same in all 39 places `chip-success` is used, so it is a question about the
  // token rather than about this control. Raising it is a design-system change
  // and is flagged rather than made here.
  ok(contrast && contrast.ratio >= 3, 'and the elapsed chip is legible on the light hero',
    contrast ? `${contrast.ratio}:1  ${contrast.fg} on ${contrast.bg}` : 'chip not found');

  // The state that makes this more than a button: a timer on someone else.
  await page.goto(`${B}/clients/c2/dashboard`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);
  const other = await label();
  ok(/Timer on/.test(other) && /Move here/.test(other),
    'another client says whose timer is running and offers to move it', other);

  await page.getByRole('button', { name: 'Move here' }).click();
  await page.waitForTimeout(900);
  const moved = await label();
  ok(/Stop/.test(moved), 'moving it leaves this client running', moved);

  // Not "Start" — the timer did not stop, it moved. The client it left now
  // reports where it went, which is the same third state seen from the other
  // side and is what stops somebody starting a parallel one.
  await page.goto(`${B}/clients/c1/dashboard`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  const leftBehind = await label();
  ok(/Timer on Hillcroft/.test(leftBehind) && /Move here/.test(leftBehind),
    'and the client it left now points at where it went', leftBehind);

  await page.goto(`${B}/clients/c2/dashboard`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: 'Stop' }).click();
  await page.waitForTimeout(800);
  ok(/Start timer/.test(await label()), 'stopping returns it to Start', await label());

  await page.close();
}

// ── Deleting a logged entry ─────────────────────────────────────────────────
{
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
  page.on('pageerror', e => errs.push('delete: ' + e.message));
  await page.goto(`${B}/time/log`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);
  const rowCount = () => page.evaluate(() =>
    [...document.querySelectorAll('.app-main tbody tr')].filter(r => r.querySelectorAll('td').length > 1).length);
  const before = await rowCount();
  ok(before === 2, 'two entries are listed', `${before}`);
  await page.getByRole('button', { name: 'Delete' }).first().click();
  await page.waitForTimeout(900);
  const after = await rowCount();
  ok(after === before - 1, 'deleting one removes it', `${before} -> ${after}`);
  await page.close();
}

ok(errs.length === 0, 'no page errors', errs.join(' | '));
await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
