const { chromium } = require('playwright');
const B = 'http://localhost:8080';

const { execFileSync } = require('child_process');
const WP = '/tmp/claude-0/s/069425678370/scratchpad/wp/wordpress';
const SEED = '/home/user/claude/dev/davidson-prize-site/plugins/davidson-board/test/seed.php';

// Each suite starts from the same board. The suites change real data (a team
// sets its lead's status, editing a card rewrites it), so one that assumed
// the seed was untouched failed whenever another had run first.
function reseed() {
  execFileSync('php', ['-r', `
    $_SERVER["HTTP_HOST"]="localhost:8080"; $_SERVER["REQUEST_URI"]="/"; $_SERVER["REQUEST_METHOD"]="GET";
    require_once "${WP}/wp-load.php";
    foreach (get_posts(["post_type"=>"team","post_status"=>"any","numberposts"=>-1,"fields"=>"ids"]) as $id) wp_delete_post($id, true);`]);
  execFileSync('php', [SEED, WP], { encoding: 'utf8' });
}
reseed();


(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage();
  const problems = [];
  const log = (m) => console.log(m);

  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));

  const check = (what, ok, detail = '') => {
    log(`  ${ok ? 'ok   ' : 'FAIL '} ${what}${ok ? '' : '  (' + detail + ')'}`);
    if (!ok) problems.push(what);
  };

  // --- the board ---------------------------------------------------------
  log('\nTHE BOARD');
  let r = await page.goto(`${B}/collaborators/`, { waitUntil: 'networkidle' });
  check('loads', r.status() === 200, String(r.status()));

  // Named rather than counted: a stray account left by another test should
  // fail loudly here, not quietly shift a number.
  const SEEDED = ['Amara Osei', 'Tom Beresford', 'Priya Raman', 'Nils Andersen',
    'Jo Whitfield', 'Deniz Kaya', 'Marcus Hale', 'Saoirse Bennett', 'Leon Mbeki'];
  const names = await page.locator('.board-card__name').allInnerTexts();
  const shown = names.map((n) => n.trim()).sort();
  check('shows exactly the seeded cards', JSON.stringify(shown) === JSON.stringify([...SEEDED].sort()),
    `${shown.length}: ${shown.filter((n) => !SEEDED.includes(n)).join(', ') || 'count differs'}`);

  // The grid must actually be a grid, not a stack: the CSS has to have loaded.
  const cols = await page.locator('.board-grid').evaluate((el) =>
    getComputedStyle(el).gridTemplateColumns.split(' ').length);
  check('lays out as a grid', cols > 1, `${cols} column(s)`);

  const noBoxes = await page.locator('.board-card').evaluateAll((els) =>
    els.every((el) => el.getBoundingClientRect().height > 50));
  check('no collapsed cards', noBoxes);

  // No address may reach the page, in text or in markup.
  const html = await page.content();
  check('no email address in the markup', !/seed-[a-z-]+@example\.com/.test(html),
    (html.match(/seed-[a-z-]+@example\.com/) || [''])[0]);

  // --- filtering ---------------------------------------------------------
  log('\nFILTERING');
  await page.goto(`${B}/collaborators/?group=film`, { waitUntil: 'networkidle' });
  let shownNow = (await page.locator('.board-card__name').allInnerTexts()).map((t) => t.trim()).sort();
  check('filters by discipline', JSON.stringify(shownNow) === JSON.stringify(['Leon Mbeki', 'Tom Beresford']),
    shownNow.join(', '));
  let n;

  await page.goto(`${B}/collaborators/?status=available`, { waitUntil: 'networkidle' });
  n = await page.locator('.board-card').count();
  check('filters by status', n === 7, `${n} cards`);

  await page.goto(`${B}/collaborators/?q=retrofit`, { waitUntil: 'networkidle' });
  n = await page.locator('.board-card').count();
  check('searches skills and bios', n === 1, `${n} cards`);

  await page.goto(`${B}/collaborators/?q=housing`, { waitUntil: 'networkidle' });
  n = await page.locator('.board-card').count();
  check('search spans several fields', n >= 2, `${n} cards`);

  await page.goto(`${B}/collaborators/?group=film&status=available`, { waitUntil: 'networkidle' });
  n = await page.locator('.board-card').count();
  check('filters combine', n === 1, `${n} cards`);

  await page.goto(`${B}/collaborators/?q=nothingmatchesthis`, { waitUntil: 'networkidle' });
  check('says so when nothing matches', await page.locator('.board-empty').count() === 1);

  // --- the forms ---------------------------------------------------------
  log('\nTHE FORMS');
  for (const [name, path] of [['sign-in', 'sign-in'], ['join', 'join'], ['your card', 'your-card']]) {
    r = await page.goto(`${B}/collaborators/${path}/`, { waitUntil: 'networkidle' });
    check(`${name} loads`, r.status() === 200, String(r.status()));
  }

  await page.goto(`${B}/collaborators/join/`, { waitUntil: 'networkidle' });
  check('join carries a nonce', await page.locator('input[name="_wpnonce"]').count() === 1);
  check('join asks for consent', await page.locator('input[name="consent_terms"][required]').count() === 1);
  check('marketing consent is not required', await page.locator('input[name="consent_marketing"]:not([required])').count() === 1);

  // Every field needs a label a screen reader can reach.
  const unlabelled = await page.locator('.board-form input:not([type=hidden]):not([type=checkbox]), .board-form select, .board-form textarea').evaluateAll((els) =>
    els.filter((el) => {
      if (el.id && document.querySelector(`label[for="${el.id}"]`)) return false;
      if (el.closest('label')) return false;
      return !el.getAttribute('aria-label');
    }).map((el) => el.name || el.tagName));
  check('every field is labelled', unlabelled.length === 0, unlabelled.join(', '));

  // The theme styles textarea as a one-line newsletter field, which silently
  // collapsed the bio. A field that cannot show its own contents is a bug
  // nobody reports, so it is checked rather than looked at.
  const clipped = await page.locator('.board-form input, .board-form select, .board-form textarea')
    .evaluateAll((els) => els.filter((el) => el.scrollHeight > el.clientHeight + 2).map((el) => el.name || el.id));
  check('no field is clipped', clipped.length === 0, clipped.join(', '));

  const bio = await page.locator('#f-bio').evaluate((el) => el.getBoundingClientRect().height);
  check('the bio has room to write in', bio > 100, `${Math.round(bio)}px`);

  // --- signing in for real ----------------------------------------------
  log('\nSIGNING IN');
  await page.goto(`${B}/collaborators/your-card/`, { waitUntil: 'networkidle' });
  check('your card asks a stranger to sign in',
    (await page.locator('.board-notice').innerText()).toLowerCase().includes('sign in'));

  await page.goto(`${B}/collaborators/sign-in/`, { waitUntil: 'networkidle' });
  await page.fill('#signin-email', 'seed-amara-osei@example.com');
  await Promise.all([page.waitForLoadState('networkidle'), page.click('button[type=submit]')]);
  const said = await page.locator('.board-notice').innerText();
  check('asking for a link is confirmed', /on its way/i.test(said), said);
  check('and the token is not left in the URL', !page.url().includes('davidson_token'), page.url());

  await page.goto(`${B}/collaborators/sign-in/`, { waitUntil: 'networkidle' });
  await page.fill('#signin-email', 'nobody@example.com');
  await Promise.all([page.waitForLoadState('networkidle'), page.click('button[type=submit]')]);
  const unknown = await page.locator('.board-notice').innerText();
  check('an unknown address gets the same answer', unknown === said, unknown);

  // --- a stranger cannot post -------------------------------------------
  log('\nWHAT A STRANGER CANNOT DO');
  // The page has to be on the site before it can post to it: a blank page has
  // no origin and the fetch fails before the server is ever asked.
  const bare = await ctx.newPage();
  await bare.goto(`${B}/collaborators/`, { waitUntil: 'domcontentloaded' });
  const posted = await bare.evaluate(async (base) => {
    const body = new URLSearchParams({ davidson_action: 'save_card', name: 'Hacked', region: 'X', discipline_group: 'arch' });
    const res = await fetch(`${base}/collaborators/your-card/`, { method: 'POST', body, redirect: 'follow' });
    // The whole body, not a slice: the notice sits well past the head.
    return { status: res.status, text: await res.text() };
  }, B);
  check('a post with no nonce is refused', /had been open too long/i.test(posted.text), String(posted.status));
  check('and nothing was saved', !/Hacked/.test(posted.text));

  // A nonce for one action must not work for another.
  await bare.goto(`${B}/collaborators/sign-in/`, { waitUntil: 'networkidle' });
  const crossed = await bare.evaluate(async (base) => {
    const nonce = document.querySelector('input[name="_wpnonce"]').value;
    const body = new URLSearchParams({ davidson_action: 'save_card', _wpnonce: nonce, name: 'Crossed', region: 'X', discipline_group: 'arch' });
    const res = await fetch(`${base}/collaborators/your-card/`, { method: 'POST', body, redirect: 'follow' });
    return await res.text();
  }, B);
  check("a sign-in nonce does not work on the card form", /had been open too long/i.test(crossed));

  await bare.close();
  await browser.close();

  console.log(problems.length ? `\n${problems.length} problem(s)\n` : '\nall board pages clean\n');
  process.exit(problems.length ? 1 : 0);
})();
