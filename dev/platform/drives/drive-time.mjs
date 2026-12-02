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

ok(errs.length === 0, 'no page errors', errs.join(' | '));
await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
