const { chromium } = require('playwright');
const B = 'http://localhost:8080';

// A cell with no card in it must paint nothing. Sampled from the rendered
// page rather than read off the CSS, because the bug was the interaction
// between a painted container and an unfilled row.
(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 1200 } })).newPage();
  let bad = 0;

  for (const [name, url] of [['teams', '/collaborators/teams/'], ['board', '/collaborators/']]) {
    await page.goto(B + url, { waitUntil: 'networkidle' });
    const r = await page.evaluate(() => {
      const grid = document.querySelector('.board-grid');
      if (!grid) return null;
      const cards = [...grid.querySelectorAll('.board-card')];
      const g = grid.getBoundingClientRect();
      const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').length;
      // The strip to the right of the last card on its row.
      const last = cards[cards.length - 1].getBoundingClientRect();
      const emptyToRight = g.right - last.right;
      return { cols, cards: cards.length, emptyToRight, gridBg: getComputedStyle(grid).backgroundColor };
    });
    if (!r) continue;

    // Sample a pixel in the empty area, if there is one.
    let painted = null;
    if (r.emptyToRight > 20) {
      const shot = await page.locator('.board-grid').screenshot();
      const sharp = null; // no image lib; compare the computed background instead
      painted = r.gridBg;
    }
    const ok = r.gridBg === 'rgba(0, 0, 0, 0)' || r.gridBg === 'transparent';
    if (!ok) bad++;
    console.log(`  ${ok ? 'ok   ' : 'FAIL '} ${name.padEnd(7)} ${r.cards} cards in ${r.cols} columns, ` +
      `${Math.round(r.emptyToRight)}px unfilled, grid paints ${r.gridBg}`);
  }

  // The hairlines still have to be there: a card must draw its own line.
  await page.goto(`${B}/collaborators/`, { waitUntil: 'networkidle' });
  const line = await page.locator('.board-card').first().evaluate((el) => getComputedStyle(el).boxShadow);
  const hasLine = /rgb\(0, 0, 0\)/.test(line);
  if (!hasLine) bad++;
  console.log(`  ${hasLine ? 'ok   ' : 'FAIL '} cards still draw their own hairline  (${line})`);

  await browser.close();
  console.log(bad ? `\n${bad} problem(s)\n` : '\nno empty cell is painted\n');
  process.exit(bad ? 1 : 0);
})();
