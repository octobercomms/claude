const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs');
const B = 'http://localhost:8080';
const MAIL = '/tmp/claude-0/s/069425678370/scratchpad/wp/wordpress/wp-content/mail.log';

// What the site actually sent, as the mail catcher recorded it.
const mailSince = (mark) => fs.existsSync(MAIL)
  ? fs.readFileSync(MAIL, 'utf8').trim().split('\n').slice(mark).filter(Boolean).map(JSON.parse)
  : [];
const mailCount = () => (fs.existsSync(MAIL) ? fs.readFileSync(MAIL, 'utf8').trim().split('\n').filter(Boolean).length : 0);
const WP = '/tmp/claude-0/s/069425678370/scratchpad/wp/wordpress';

// A real sign-in link, made the way the board makes one, so the browser walks
// the same path a member does rather than being handed a session.
function linkFor(email) {
  const php = `
    $_SERVER["HTTP_HOST"]="localhost:8080"; $_SERVER["REQUEST_URI"]="/"; $_SERVER["REQUEST_METHOD"]="GET";
    require_once "${WP}/wp-load.php";
    add_filter("pre_wp_mail", function($n, $atts) { echo $atts["message"]; return true; }, 10, 2);
    // Both keys: the limit counts per address and per address-and-IP pair,
    // and in CLI the IP is empty, so clearing one still leaves the other.
    delete_transient("davidson_rate_" . hash("sha256", "${email}"));
    delete_transient("davidson_rate_" . hash("sha256", "${email}" . "|" . davidson_client_ip()));
    davidson_send_login_link("${email}");`;
  const out = execFileSync('php', ['-r', php], { encoding: 'utf8' });
  const m = out.match(/https?:\/\/\S*davidson_token=[A-Za-z0-9]+/);
  if (!m) throw new Error('no link in: ' + out.slice(0, 300));
  return m[0];
}

// Each suite starts from the same board. The suites change real data (a team
// sets its lead's status, editing a card rewrites it), so one that assumed the
// seed was untouched failed whenever another had run first.
execFileSync('php', ['-r', `
  $_SERVER["HTTP_HOST"]="localhost:8080"; $_SERVER["REQUEST_URI"]="/"; $_SERVER["REQUEST_METHOD"]="GET";
  require_once "${WP}/wp-load.php";
  foreach (get_posts(["post_type"=>"team","post_status"=>"any","numberposts"=>-1,"fields"=>"ids"]) as $id) wp_delete_post($id, true);`]);
execFileSync('php', ['/home/user/claude/dev/davidson-prize-site/plugins/davidson-board/test/seed.php', WP], { encoding: 'utf8' });

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage();
  const problems = [];
  const check = (what, ok, detail = '') => {
    console.log(`  ${ok ? 'ok   ' : 'FAIL '} ${what}${ok ? '' : '  (' + detail + ')'}`);
    if (!ok) problems.push(what);
  };
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));

  console.log('\nFOLLOWING THE LINK');
  const link = linkFor('seed-amara-osei@example.com');
  await page.goto(link, { waitUntil: 'networkidle' });
  check('the link signs the member in', page.url().includes('/your-card'), page.url());
  check('the token is gone from the URL', !page.url().includes('davidson_token'), page.url());
  check('the card form is there', await page.locator('#f-name').count() === 1);
  check('the form is filled in', (await page.inputValue('#f-name')) === 'Amara Osei', await page.inputValue('#f-name'));
  check('the bio came back', (await page.inputValue('#f-bio')).includes('retrofit'));
  check('the skills came back', (await page.inputValue('#f-tags')).includes('housing'));

  console.log('\nTHE SAME LINK AGAIN');
  const spent = await ctx.newPage();
  await spent.goto(link, { waitUntil: 'networkidle' });
  // Still signed in from the first visit, so the card page is right; what
  // matters is that the token itself was spent.
  check('a spent token does not sign anyone in', !spent.url().includes('davidson_token'));
  const fresh = await browser.newContext();
  const stranger = await fresh.newPage();
  await stranger.goto(link, { waitUntil: 'networkidle' });
  check('and does not work in a new browser', stranger.url().includes('sign-in'), stranger.url());
  check('which says the link is no good', /davidson_error=link/.test(stranger.url()), stranger.url());
  await fresh.close();
  await spent.close();

  console.log('\nEDITING THE CARD');
  await page.goto(`${B}/collaborators/your-card/`, { waitUntil: 'networkidle' });
  await page.fill('#f-role', 'Architect and retrofit lead');
  await page.fill('#f-tags', 'housing, retrofit, consultation, passivhaus');
  await Promise.all([page.waitForLoadState('networkidle'), page.click('.board-form button[type=submit]')]);
  check('saving is confirmed', (await page.locator('.board-notice').innerText()).includes('Saved'));
  check('the new role stuck', (await page.inputValue('#f-role')) === 'Architect and retrofit lead', await page.inputValue('#f-role'));

  await page.goto(`${B}/collaborators/`, { waitUntil: 'networkidle' });
  const card = page.locator('.board-card', { hasText: 'Amara Osei' });
  check('the board shows the new role', (await card.innerText()).includes('Architect and retrofit lead'));
  check('and the new skill', (await card.innerText()).toLowerCase().includes('passivhaus'));

  console.log('\nTAKING THE CARD DOWN');
  await page.goto(`${B}/collaborators/your-card/`, { waitUntil: 'networkidle' });
  await page.uncheck('input[name="published"]');
  await Promise.all([page.waitForLoadState('networkidle'), page.click('.board-form button[type=submit]')]);
  await page.goto(`${B}/collaborators/`, { waitUntil: 'networkidle' });
  check('a held card leaves the board', await page.locator('.board-card', { hasText: 'Amara Osei' }).count() === 0);

  await page.goto(`${B}/collaborators/your-card/`, { waitUntil: 'networkidle' });
  check('but the member still sees it', (await page.inputValue('#f-name')) === 'Amara Osei');
  await page.check('input[name="published"]');
  await Promise.all([page.waitForLoadState('networkidle'), page.click('.board-form button[type=submit]')]);
  await page.goto(`${B}/collaborators/`, { waitUntil: 'networkidle' });
  check('and can put it back', await page.locator('.board-card', { hasText: 'Amara Osei' }).count() === 1);

  console.log('\nGETTING IN TOUCH');
  const other = page.locator('.board-card', { hasText: 'Tom Beresford' });
  check('a signed-in member is offered the form', await other.locator('details.board-card__intro').count() === 1);
  const own = page.locator('.board-card', { hasText: 'Amara Osei' });
  check('but not on their own card', await own.locator('details.board-card__intro').count() === 0);

  const before = mailCount();
  // Scoped: a card now folds two things away, the introduction and the report.
  await other.locator('details.board-card__intro summary').click();
  await other.locator('textarea[name="message"]').fill(
    'I am working on a retrofit scheme in east London and would like someone to film the consultation sessions.');
  await Promise.all([
    page.waitForLoadState('networkidle'),
    other.locator('details.board-card__intro button[type=submit]').click(),
  ]);
  const sent = await page.locator('.board-notice').innerText();
  check('the introduction is sent', /Sent\./.test(sent), sent);
  check('and says the address was not handed over', /reply line|address/i.test(sent), sent);

  // What left the server matters more than what the page says.
  const relayed = mailSince(before);
  check('one message was relayed', relayed.length === 1, `${relayed.length} sent`);
  if (relayed.length === 1) {
    const mail = relayed[0];
    check('it went to the recipient', mail.to === 'seed-tom-beresford@example.com', String(mail.to));
    check('it names the sender', mail.message.includes('Amara Osei'));
    check('it carries the message', mail.message.includes('retrofit scheme in east London'));
    const headers = [].concat(mail.headers || []).join(' | ');
    check('the sender is in Reply-To', /Reply-To: seed-amara-osei@example\.com/.test(headers), headers);
    check('the recipient address is not in the body', !mail.message.includes('seed-tom-beresford@example.com'));
  }

  console.log('\nVALIDATION THE MEMBER SEES');
  await page.goto(`${B}/collaborators/your-card/`, { waitUntil: 'networkidle' });
  await page.fill('#f-name', '');
  await page.evaluate(() => document.querySelector('#f-name').removeAttribute('required'));
  await page.evaluate(() => document.querySelector('#f-region').removeAttribute('required'));
  await page.fill('#f-region', '');
  await Promise.all([page.waitForLoadState('networkidle'), page.click('.board-form button[type=submit]')]);
  check('a card with no name is refused', (await page.locator('.board-notice--error').count()) === 1);
  const errs = await page.locator('.board-field__error').allInnerTexts();
  check('and says which fields', errs.length >= 2, errs.join(' | '));
  check('what was typed is given back', (await page.inputValue('#f-role')) === 'Architect and retrofit lead');

  console.log('\nSIGNING OUT');
  await page.goto(`${B}/collaborators/your-card/`, { waitUntil: 'networkidle' });
  await Promise.all([page.waitForLoadState('networkidle'), page.click('.board-link-button')]);
  await page.goto(`${B}/collaborators/your-card/`, { waitUntil: 'networkidle' });
  check('signing out ends the session',
    (await page.locator('.board-notice').innerText()).toLowerCase().includes('sign in'));

  await browser.close();
  console.log(problems.length ? `\n${problems.length} problem(s): ${problems.join('; ')}\n` : '\nthe whole member journey works\n');
  process.exit(problems.length ? 1 : 0);
})();
