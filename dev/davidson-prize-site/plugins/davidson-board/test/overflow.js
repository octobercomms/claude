const { chromium, devices } = require('playwright');
const B = 'http://localhost:8080';
(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  for (const d of ['iPhone 13', 'iPhone SE', 'Pixel 7']) {
    const ctx = await browser.newContext({ ...devices[d] });
    const page = await ctx.newPage();
    for (const url of ['/collaborators/', '/collaborators/join/', '/results/2026/']) {
      await page.goto(B + url, { waitUntil: 'networkidle' });
      const r = await page.evaluate(() => ({
        doc: document.documentElement.scrollWidth,
        win: window.innerWidth,
        wide: [...document.querySelectorAll('body *')]
          .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1)
          .slice(0, 3)
          .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]} → ${Math.round(el.getBoundingClientRect().right)}px`),
      }));
      const ok = r.doc <= r.win + 1;
      console.log(`  ${ok ? 'ok   ' : 'FAIL '} ${d.padEnd(10)} ${url.padEnd(22)} doc ${r.doc} / win ${r.win}${ok ? '' : '  ' + r.wide.join(', ')}`);
    }
    await ctx.close();
  }
  await browser.close();
})();
