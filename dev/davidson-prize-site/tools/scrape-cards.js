/**
 * Reads what live puts on its story cards: the order, and the summary.
 *
 * Craft publishes no dates: no <time>, no article:published_time, no JSON-LD,
 * nothing with a date class. The order itself is therefore the only record of
 * which story is newest, so it is read off the pages rather than reconstructed
 * from invented timestamps that would end up in the sitemap and the feed.
 *
 * Live's home page carries one story its own index leaves out, "Five Years of
 * the Davidson Prize", which sits above everything on the index. The order is
 * built as the home page's cards first, then the index, so that story keeps
 * its place at the top.
 *
 * The summaries are hand-written and vary in length, 18 words to 51 on the
 * three the home page shows. WordPress, given no excerpt, generates one from
 * the body at 55 words, which made every card the same height and all three
 * taller than live's. They are read off the cards rather than guessed.
 *
 *   node tools/scrape-cards.js [outfile]
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const OUT = process.argv[2] || path.join(__dirname, '..', 'content', 'story-cards.json');
const BASE = 'https://www.thedavidsonprize.com';

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  // The hero film is 40 MB and tells us nothing about the order.
  await page.route('**/*.{mp4,webm,mov}', r => r.abort());

  const cards = async (url) => {
    await page.goto(url, { waitUntil: 'load', timeout: 150000 });
    await page.waitForTimeout(1500);
    // The cards are revealed on scroll, so the whole page is walked first.
    await page.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += 900) {
        window.scrollTo(0, y);
        await new Promise(r => setTimeout(r, 50));
      }
    });
    await page.waitForTimeout(600);
    return page.evaluate(() => [...document.querySelectorAll('.post-item')].map(card => {
      // The card's own anchor, not the links inside its summary: a story that
      // links out in its text would otherwise count as several cards.
      const a = card.querySelector(':scope > a');
      const h = card.querySelector('h5');
      // Not every card carries a summary: live leaves it off some stories, so
      // an empty one is kept empty rather than filled in from the body.
      const s = card.querySelector('.post-item__summary');
      return {
        slug: a ? a.getAttribute('href').replace(/\/+$/, '').split('/').pop() : null,
        title: h ? h.textContent.trim() : '',
        summary: s ? s.textContent.trim().replace(/\s+/g, ' ') : ''
      };
    }).filter(c => c.slug));
  };

  const home = await cards(BASE + '/');
  const index = await cards(BASE + '/stories');

  const order = [];
  const seen = new Set();
  for (const c of [...home, ...index]) {
    if (seen.has(c.slug)) continue;
    seen.add(c.slug);
    order.push({ position: order.length + 1, slug: c.slug, title: c.title, summary: c.summary });
  }

  fs.writeFileSync(OUT, JSON.stringify({
    scraped: new Date().toISOString().slice(0, 10),
    source: 'the cards on live\'s home page and stories index',
    home: home.map(c => c.slug),
    stories: order
  }, null, 1) + '\n');

  console.log('  home cards   ' + home.length);
  console.log('  index cards  ' + index.length);
  console.log('  ordered      ' + order.length);
  const withSummary = order.filter(c => c.summary);
  const words = withSummary.map(c => c.summary.split(' ').length);
  console.log('  with summary ' + withSummary.length + ' of ' + order.length);
  console.log('  words        shortest ' + Math.min(...words) + '  longest ' + Math.max(...words));
  console.log('  top three    ' + order.slice(0, 3).map(c => c.title.slice(0, 34)).join(' | '));
  console.log('  written to   ' + OUT);
  await browser.close();
})();
