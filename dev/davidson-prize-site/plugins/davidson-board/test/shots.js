const { chromium } = require('playwright');
const B = 'http://localhost:8080';

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1200 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  for (const [name, url] of [
    ['board', '/collaborators/'],
    ['join', '/collaborators/join/'],
    ['signin', '/collaborators/sign-in/'],
  ]) {
    await page.goto(B + url, { waitUntil: 'networkidle' });
    await page.waitForTimeout(600);
    await page.screenshot({ path: `shots/board-${name}.png`, fullPage: name !== 'board' });
  }
  // Mobile, because most people reach a board like this from a phone.
  const phone = await browser.newContext({ ...require('playwright').devices['iPhone 13'] });
  const p2 = await phone.newPage();
  await p2.goto(`${B}/collaborators/`, { waitUntil: 'networkidle' });
  await p2.waitForTimeout(600);
  await p2.screenshot({ path: 'shots/board-mobile.png' });

  // Contrast, measured rather than guessed.
  await page.goto(`${B}/collaborators/`, { waitUntil: 'networkidle' });
  const lum = (c) => { const s = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * s[0] + 0.7152 * s[1] + 0.0722 * s[2]; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const pairs = await page.evaluate(() => {
    const out = [];
    for (const sel of ['.board-card__name', '.board-card__role', '.board-card__meta', '.board-card__bio p', '.board-filters button', '.board-card__tags li']) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const parse = (s) => (s.match(/\d+/g) || []).slice(0, 3).map(Number);
      let bg = 'rgba(0, 0, 0, 0)', node = el;
      while (node && (bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent')) { bg = getComputedStyle(node).backgroundColor; node = node.parentElement; }
      out.push({ sel, fg: parse(getComputedStyle(el).color), bg: parse(bg), size: getComputedStyle(el).fontSize });
    }
    return out;
  });
  console.log('\nCONTRAST');
  let bad = 0;
  for (const p of pairs) {
    const r = ratio(p.fg, p.bg);
    const px = parseFloat(p.size);
    const need = px >= 24 || px >= 18.66 ? 3 : 4.5;
    const ok = r >= need;
    if (!ok) bad++;
    console.log(`  ${ok ? 'ok   ' : 'FAIL '} ${p.sel.padEnd(24)} ${r.toFixed(2)}:1  at ${p.size} (needs ${need}:1)`);
  }

  // Tap targets on the phone.
  const small = await p2.locator('a, button, summary, input, select').evaluateAll((els) =>
{
      // WCAG 2.5.8 exempts a target "in a sentence or its size is otherwise
      // constrained by the line-height of non-target text". An inline link's
      // box is its font's content box, so line-height cannot lift it to 24px;
      // only padding or inline-block can, and either distorts the text it sits
      // inside. The exemption is applied rather than the typography bent to
      // pass a check it was never meant to fail.
      const inlineInSentence = (el) => {
        if (el.tagName !== 'A') return false;
        if (getComputedStyle(el).display !== 'inline') return false;
        const parent = el.parentElement;
        if (!parent) return false;
        return parent.innerText.trim().length > el.innerText.trim().length + 3;
      };
    return els.filter((el) => {
      // A skip link is meant to be off-screen until it is focused, so its
      // resting size says nothing about whether it can be hit.
      if (el.classList.contains('skip-link')) return false;
      if (inlineInSentence(el)) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && (r.width < 24 || r.height < 24);
    }).map((el) => {
      const r = el.getBoundingClientRect();
      return `${el.tagName.toLowerCase()}${el.className ? '.' + String(el.className).split(' ')[0] : ''} ${Math.round(r.width)}x${Math.round(r.height)}`;
    }); });
  console.log(`\nTAP TARGETS\n  ${small.length === 0 ? 'ok    none under 24px' : 'FAIL  ' + small.length + ' under 24px: ' + [...new Set(small)].join(', ')}`);

  await browser.close();
  process.exit(bad || small.length ? 1 : 0);
})();
