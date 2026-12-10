const { chromium } = require('playwright');
(async () => {
const B = 'http://127.0.0.1:8788';
const b = await chromium.launch({ args: ['--no-sandbox'] });
const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
const p = await ctx.newPage();
const errs = [];
// An unauthenticated /api/me probe logs a 401 in the console by design.
p.on('console', m => {
  if (m.type() !== 'error') return;
  if (m.text().includes('status of 401')) return;
  errs.push(m.text());
});
p.on('pageerror', e => errs.push('pageerror: ' + e.message));

const out = [];
const t = (n, c, d) => out.push(`${c ? 'ok  ' : 'FAIL'} ${n}${c ? '' : '  ' + JSON.stringify(d).slice(0, 220)}`);

await p.goto(`${B}/#/board`, { waitUntil: 'networkidle' });
await p.waitForTimeout(800);
t('board renders live cards', await p.locator('.card').count() > 0, await p.locator('.grid').innerText().catch(()=>''));
// The bar is uppercased by CSS, so compare case-insensitively.
// Assert on the toggle's state, not its prose: the copy keeps changing.
t('preview bar switch reads off on live data', (await p.locator('#demo-toggle').innerText()).toLowerCase().includes('sample data off'), await p.locator('#preview-bar').innerText());
t('turnstile slot is empty while the spam check is off', await p.locator('.ts-slot *').count() === 0, await p.locator('.ts-slot').count());
// Portraits are a property of the sample set only; no real card has one.
t('live data shows no placeholder portraits', await p.locator('.card__portrait').count() === 0, await p.locator('.card__portrait').count());

// demo mode still works
await p.goto(`${B}/?demo=1#/board`, { waitUntil: 'networkidle' });
await p.waitForTimeout(400);
t('demo mode shows the sample set', await p.locator('.card').count() >= 28, await p.locator('.card').count());
t('demo mode shows placeholder portraits', await p.locator('.card__portrait').count() === 9, await p.locator('.card__portrait').count());
t('preview bar switch reads on in demo', (await p.locator('#demo-toggle').innerText()).toLowerCase().includes('sample data on'), await p.locator('#preview-bar').innerText());

// signup, for real
const email = `ui-${Date.now()}@example.com`;
await p.goto(`${B}/#/join`, { waitUntil: 'networkidle' });
await p.fill('#f-name', 'Tobias Renwick');
await p.fill('#f-email', email);
await p.selectOption('#f-group', 'comms');
await p.fill('#f-role', 'Art director');
await p.selectOption('#f-region', 'North West');
await p.check('#f-marketing');
await p.click('#f-submit');
await p.waitForTimeout(1500);
t('signup reaches the confirmation', (await p.locator('#view').innerText()).toLowerCase().includes('check your email'), (await p.locator('#view').innerText()).slice(0, 200));
t('confirmation survives the board refresh', (await p.locator('#view').innerText()).toLowerCase().includes('check your email'), 'wiped by re-render');

// validation feedback
await p.goto(`${B}/#/join`, { waitUntil: 'networkidle' });
await p.click('#f-submit');
await p.waitForTimeout(400);
t('empty signup is explained', (await p.locator('#f-status').innerText()).length > 10, await p.locator('#f-status').innerText());

// the new card is on the board
await p.goto(`${B}/#/board`, { waitUntil: 'networkidle' });
await p.waitForTimeout(900);
t('new signup appears on the board', (await p.locator('.grid').innerText()).toLowerCase().includes('tobias renwick'), (await p.locator('.grid').innerText()).slice(0,200));

// signed-out card route shows the sign-in form
await p.goto(`${B}/#/mycard`, { waitUntil: 'networkidle' });
await p.waitForTimeout(900);
t('my card asks you to sign in', await p.locator('#s-submit').count() === 1, (await p.locator('#view').innerText()).slice(0, 160));
await p.fill('#s-email', email);
await p.click('#s-submit');
await p.waitForTimeout(1200);
t('sign-in gives a neutral answer', (await p.locator('#s-status').innerText()).toLowerCase().includes('if that address'), await p.locator('#s-status').innerText());

// Demo mode must write nothing, and must still show the card editor.
await p.goto(`${B}/?demo=1#/mycard`, { waitUntil: 'networkidle' });
await p.waitForTimeout(600);
t('demo shows the card editor', await p.locator('#m-save').count() === 1, (await p.locator('#view').innerText()).slice(0, 140));
t('demo editor has three link rows', await p.locator('[data-link-url]').count() === 3, await p.locator('[data-link-url]').count());
let wrote = false;
p.on('request', r => { if (r.url().includes('/api/') && r.method() !== 'GET') wrote = true; });
await p.click('#m-save');
await p.waitForTimeout(500);
t('demo save writes nothing', !wrote && (await p.locator('#m-status').innerText()).toLowerCase().includes('demo mode'), await p.locator('#m-status').innerText());
await p.click('#m-delete');
await p.waitForTimeout(500);
t('demo delete writes nothing', !wrote, 'a write escaped demo mode');
await p.goto(`${B}/?demo=1#/join`, { waitUntil: 'networkidle' });
await p.click('#f-submit');
await p.waitForTimeout(500);
t('demo signup writes nothing', !wrote && (await p.locator('#f-status').innerText()).toLowerCase().includes('demo mode'), await p.locator('#f-status').innerText());

// the privacy notice
await p.goto('about:blank');
await p.goto(`${B}/#/join`, { waitUntil: 'domcontentloaded' });
await p.waitForTimeout(400);
await p.click('a[href="#/privacy"]');
await p.waitForTimeout(400);
t('the signup form reaches the notice', (await p.locator('h1').first().innerText()).toLowerCase().includes('privacy'), await p.locator('h1').first().innerText());
t('the notice has its sections', await p.locator('.prose h2').count() >= 10, await p.locator('.prose h2').count());
const prose = await p.locator('.prose').innerText();
t('it names the controller', prose.includes('Alan Davidson Foundation'), prose.slice(0, 200));
// `b` is uppercased by the design system, so innerText gives MAILCHIMP, not
// Mailchimp. Compare in lower case.
const spoken = prose.toLowerCase();
t('it names both processors', spoken.includes('cloudflare') && spoken.includes('mailchimp'), 'a processor is missing');
t('it says where the data sits', spoken.includes('european union'), 'no data location');
t('it says the board is public and indexable', /search engines can index it/i.test(prose), 'the public-by-default warning is missing');
t('it gives a route to the ICO', prose.includes('ico.org.uk'), 'no complaint route');
// Anything still to be confirmed is written in brackets. Every one of them has
// to be highlighted, or a placeholder could be read as a statement of fact.
const bracketed = (prose.match(/\[[^\]]+\]/g) || []).length;
const highlighted = await p.locator('.prose .confirm').count();
t('every placeholder is highlighted, not silently invented', bracketed > 0 && bracketed === highlighted, { bracketed, highlighted });
await p.screenshot({ path: 'ui-privacy.png', fullPage: true });

// A card you can act on. Until these were wired, all three of these buttons
// did nothing at all, which is awkward on a board whose whole purpose is
// putting people in touch.
await p.goto('about:blank');
await p.goto(`${B}/#/board`, { waitUntil: 'domcontentloaded' });
await p.waitForTimeout(900);
await p.locator('[data-person]').first().click();
await p.waitForTimeout(1200);
t('a card opens', /#\/person\//.test(p.url()), p.url());
t('it offers a way to get in touch', await p.locator('#ct-msg').count() === 1, (await p.locator('body').innerText()).slice(0, 500));
t('a visitor is asked who they are', await p.locator('#ct-name').count() === 1 && await p.locator('#ct-email').count() === 1, 'the name and email boxes are missing');
t('there is a button to send it', await p.locator('[data-contact^="intro|"]').count() === 1, await p.locator('[data-contact]').count());
t('a visitor is not offered an invitation', await p.locator('[data-contact^="invite|"]').count() === 0, 'invite offered to somebody with no team');

await p.fill('#ct-msg', 'too short');
await p.click('[data-contact^="intro|"]');
await p.waitForTimeout(700);
t('a one-word message is refused in the page', /twenty characters/i.test(await p.locator('#ct-status').innerText()), await p.locator('#ct-status').innerText());

await p.fill('#ct-msg', 'I work on daylight modelling and would like to talk about your entry.');
await p.click('[data-contact^="intro|"]');
await p.waitForTimeout(900);
t('and a real one is refused for the name, not the length', /name and email/i.test(await p.locator('#ct-status').innerText()), await p.locator('#ct-status').innerText());

t('the report box starts closed', await p.locator('#rp-why').count() === 0, 'the report box was already open');
await p.click('[data-report-open]');
await p.waitForTimeout(500);
t('and opens when asked', await p.locator('#rp-why').count() === 1, (await p.locator('body').innerText()).slice(0, 400));
await p.fill('#rp-why', 'no');
await p.click('[data-report]');
await p.waitForTimeout(700);
t('a report with nothing in it is refused', /what is wrong/i.test(await p.locator('#rp-status').innerText()), await p.locator('#rp-status').innerText());
await p.fill('#rp-why', 'The work samples link to a different practice entirely.');
await p.click('[data-report]');
await p.waitForTimeout(1200);
t('a real report is accepted', /thank you/i.test(await p.locator('#rp-status').innerText()), await p.locator('#rp-status').innerText());

await p.goto(`${B}/#/board`, { waitUntil: 'domcontentloaded' });
await p.waitForTimeout(700);
await p.goBack();
await p.waitForTimeout(900);
t('leaving the card closes the report box', await p.locator('#rp-why').count() === 0, 'the report box stayed open');

await p.goto('about:blank');
await p.goto(`${B}/#/board`, { waitUntil: 'domcontentloaded' });
await p.waitForTimeout(600);
await p.screenshot({ path: 'ui-board.png', fullPage: false });
console.log(out.join('\n'));
console.log('\nconsole errors:', errs.length ? errs : 'none');
await b.close();
process.exit(out.some(l => l.startsWith('FAIL')) || errs.length ? 1 : 0);
})();
