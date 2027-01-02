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

// ── The timer is in the top bar, on every screen in the product ─────────────
//
// This is the whole point of the control: it used to live on /time and on six
// client screens, so starting one from anywhere else meant navigating away and
// back. "Every screen" is the claim, so the drive visits screens in four
// different sections rather than three tabs of the same one.
{
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
  page.on('pageerror', e => errs.push('timer: ' + e.message));
  for (const path of ['/time/burn', '/time/log', '/clients', '/settings', '/biz-dev']) {
    await page.goto(`${B}${path}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(600);
    const seen = await page.evaluate(() => !!document.querySelector('.topbar-timer-wrap'));
    ok(seen, `the timer control is in the top bar on ${path}`);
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

// ── Starting, moving and stopping from the top bar ──────────────────────────
//
// Clicked, not just rendered. The Delete button on the Time page shipped
// calling `api.del`, which does not exist: the page rendered correctly, the
// drive passed, and every click threw. Rendering is not behaviour.
//
// Driven from a screen in another section on purpose. If this only worked from
// a client page it would be the control it replaced.
{
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
  page.on('pageerror', e => errs.push('topbar-timer: ' + e.message));
  const pill = () => page.evaluate(() =>
    (document.querySelector('.topbar-timer')?.innerText || '').replace(/\s+/g, ' ').trim());
  const panel = () => page.evaluate(() =>
    (document.querySelector('.topbar-timer-panel')?.innerText || '').replace(/\s+/g, ' ').trim());
  const openPanel = async () => {
    await page.click('.topbar-timer-wrap button');
    await page.waitForTimeout(500);
  };

  await page.goto(`${B}/settings`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);
  ok(await page.evaluate(() => !!document.querySelector('.topbar-timer-wrap .client-topbar-icon')),
    'at rest it is a clock icon, not a pill');

  await openPanel();
  ok(/start a timer/i.test(await panel()), 'opening it offers to start one', await panel());
  ok(/95m|1h 35m/.test(await panel()), 'and says how much is already logged today', await panel());

  // The rows ARE the start button. One click, no Start, no select.
  const rowCount = await page.evaluate(() => document.querySelectorAll('.topbar-timer-row').length);
  ok(rowCount >= 3, 'every active client is offered as a row', `${rowCount} rows`);

  await page.click('.topbar-timer-row');
  await page.waitForTimeout(900);
  const running = await pill();
  ok(/\d+:\d\d/.test(running), 'starting shows a stopwatch in the bar', running);
  ok(await page.evaluate(() => !document.querySelector('.topbar-timer-panel')),
    'and the panel closes, leaving you where you were');

  // Still running two screens later: this is what the old control could not do.
  await page.goto(`${B}/clients`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);
  ok(/\d+:\d\d/.test(await pill()), 'the running figure survives navigation', await pill());

  // The figure is a clock, not a ledger: `12:07`, never `12m`. Zero-padded
  // minutes under an hour, because `7:12` reads as seven hours.
  const shape = await pill();
  ok(/(^|\s)\d{2}:\d{2}($|\s)|\d+:\d{2}:\d{2}/.test(shape),
    'the figure is a zero-padded stopwatch, not a rounded minute count', shape);

  // Legibility of the pill. The chip this replaces shipped in `nav-chip`, built
  // for the dark rail, and rendered grey on cream: every text assertion passed
  // because the text was there. So this measures whether it can be read.
  const contrast = await page.evaluate(() => {
    const el = document.querySelector('.topbar-timer-figure');
    if (!el) return null;
    const lum = (c) => {
      const [r, g, b] = c.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number)
        .map(v => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const parse = (c) => {
      const n = (c.match(/[\d.]+/g) || []).map(Number);
      return { r: n[0] || 0, g: n[1] || 0, b: n[2] || 0, a: n.length > 3 ? n[3] : 1 };
    };
    const over = (fg, bg) => ({
      r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a),
      b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1,
    });
    const layers = [];
    for (let e = el; e; e = e.parentElement) {
      const c = parse(getComputedStyle(e).backgroundColor);
      if (c.a > 0) layers.push(c);
      if (c.a === 1) break;
    }
    let bgC = layers.pop() || { r: 255, g: 255, b: 255, a: 1 };
    while (layers.length) bgC = over(layers.pop(), bgC);
    const bg = `rgb(${Math.round(bgC.r)}, ${Math.round(bgC.g)}, ${Math.round(bgC.b)})`;
    const a = lum(getComputedStyle(el).color), b = lum(bg);
    return { ratio: Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 10) / 10,
             fg: getComputedStyle(el).color, bg };
  });
  // 4.5:1, AA for small text, and reachable here because the pill is the app's
  // own --text on --surface rather than a local colour. The chip it replaces
  // could only manage 4.3:1 and that was a question about a shared token; this
  // one has no excuse, so it is held to the text bar rather than the 3:1 UI one.
  ok(contrast && contrast.ratio >= 4.5, 'and the figure clears AA against its own pill',
    contrast ? `${contrast.ratio}:1  ${contrast.fg} on ${contrast.bg}` : 'figure not found');

  await page.screenshot({ path: artifact('time-topbar-running.png') });

  // The state that makes this more than a button: the clock is on one client
  // while you are reading another's page. The bar is the only thing that can
  // catch time about to be billed to the wrong place.
  await page.goto(`${B}/clients/c2/dashboard`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);
  const elsewhere = await pill();
  ok(/Falcon|Hillcroft|Atlanta/.test(elsewhere),
    'on another client the pill names whose clock is running', elsewhere);

  await openPanel();
  ok(/Move to/.test(await panel()), 'and the panel offers to move it here', await panel());
  await page.getByRole('button', { name: /^Move to/ }).click();
  await page.waitForTimeout(700);
  const list = await panel();
  ok(/move the timer to/i.test(list), 'which opens the same one-click list', list);
  await page.click('.topbar-timer-row');
  await page.waitForTimeout(1000);
  ok(/\d+:\d\d/.test(await pill()), 'moving it leaves a timer running', await pill());

  // Discard: start, get pulled into something else, and today the only way out
  // is to stop it and then delete the row from Log time.
  await openPanel();
  ok(/Discard/.test(await panel()), 'a running timer can be discarded', await panel());
  await page.getByRole('button', { name: 'Discard' }).click();
  await page.waitForTimeout(400);
  ok(/Discard \d+:\d\d\?/.test(await panel()),
    'and it asks first, naming what would be thrown away', await panel());
  await page.getByRole('button', { name: 'Keep' }).click();
  await page.waitForTimeout(400);
  ok(/Stop and log/.test(await panel()), 'Keep leaves it running', await panel());

  await page.getByRole('button', { name: 'Stop and log' }).click();
  await page.waitForTimeout(1000);
  ok(await page.evaluate(() => !!document.querySelector('.topbar-timer-wrap .client-topbar-icon')),
    'stopping returns it to the clock icon');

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
