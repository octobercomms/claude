const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs');
const B = 'http://localhost:8080';
const WP = '/tmp/claude-0/s/069425678370/scratchpad/wp/wordpress';
const MAIL = `${WP}/wp-content/mail.log`;

const mailCount = () => (fs.existsSync(MAIL) ? fs.readFileSync(MAIL, 'utf8').trim().split('\n').filter(Boolean).length : 0);
const mailSince = (n) => fs.readFileSync(MAIL, 'utf8').trim().split('\n').slice(n).filter(Boolean).map(JSON.parse);

function linkFor(email) {
  const php = `
    $_SERVER["HTTP_HOST"]="localhost:8080"; $_SERVER["REQUEST_URI"]="/"; $_SERVER["REQUEST_METHOD"]="GET";
    require_once "${WP}/wp-load.php";
    // Both keys: the limit counts per address and per address-and-IP pair,
    // and in CLI the IP is empty, so clearing one still leaves the other.
    delete_transient("davidson_rate_" . hash("sha256", "${email}"));
    delete_transient("davidson_rate_" . hash("sha256", "${email}" . "|" . davidson_client_ip()));
    add_filter("pre_wp_mail", function($n, $a) { echo $a["message"]; return true; }, 1, 2);
    davidson_send_login_link("${email}");`;
  const out = execFileSync('php', ['-r', php], { encoding: 'utf8' });
  const m = out.match(/https?:\/\/\S*davidson_token=[A-Za-z0-9]+/);
  if (!m) throw new Error('no link: ' + out.slice(0, 200));
  return m[0];
}

// A clean board: teams from an earlier run removed and the cards put back as
// seeded, so counts mean what they say whichever suite ran before this one.
execFileSync('php', ['/home/user/claude/dev/davidson-prize-site/plugins/davidson-board/test/seed.php', WP], { encoding: 'utf8' });
execFileSync('php', ['-r', `
  $_SERVER["HTTP_HOST"]="localhost:8080"; $_SERVER["REQUEST_URI"]="/"; $_SERVER["REQUEST_METHOD"]="GET";
  require_once "${WP}/wp-load.php";
  foreach (get_posts(["post_type"=>"team","post_status"=>"any","numberposts"=>-1,"fields"=>"ids"]) as $id) wp_delete_post($id, true);`]);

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

  // innerText returns text as rendered, so anything under text-transform:
  // uppercase comes back uppercased. Comparing case-insensitively keeps a
  // styling choice from reading as a missing value.
  const has = (haystack, needle) => haystack.toLowerCase().includes(needle.toLowerCase());

  console.log('\nTHE TEAMS PAGE');
  let r = await page.goto(`${B}/collaborators/teams/`, { waitUntil: 'networkidle' });
  check('loads', r.status() === 200, String(r.status()));
  check('says there are none yet', await page.locator('.board-empty').count() === 1);
  check('a stranger is asked to sign in first',
    (await page.locator('.board-notice').innerText()).toLowerCase().includes('sign in'));
  check('and is not offered the form', await page.locator('details.board-start').count() === 0);

  console.log('\nSTARTING A TEAM');
  await page.goto(linkFor('seed-amara-osei@example.com'), { waitUntil: 'networkidle' });
  await page.goto(`${B}/collaborators/teams/`, { waitUntil: 'networkidle' });
  check('a member is offered the form', await page.locator('details.board-start').count() === 1);

  await page.locator('details.board-start summary').click();
  // The architect is required: try without one first.
  await page.fill('#t-name', 'Street Scale');
  await page.evaluate(() => {
    document.querySelector('#t-arch').removeAttribute('required');
    document.querySelector('#t-reg').removeAttribute('required');
  });
  await Promise.all([page.waitForLoadState('networkidle'), page.click('.board-start button[type=submit]')]);
  check('a team with no registered architect is refused', await page.locator('.board-notice--error').count() === 1);
  // The form is inside a <details>. If it does not reopen, the member's error
  // is hidden inside a collapsed box and the page looks like it did nothing.
  check('the form reopens', await page.locator('details.board-start[open]').count() === 1);
  const archErrs = await page.locator('.board-field__error').allInnerTexts();
  check('and says why, visibly', archErrs.some((t) => /registered architect/i.test(t)), archErrs.join(' | '));
  check('with what was typed still in it', (await page.inputValue('#t-name')) === 'Street Scale');

  await page.fill('#t-arch', 'Amara Osei');
  await page.fill('#t-reg', 'ARB-123456');
  await page.fill('#t-angle', 'A street of 1930s semis in east London, retrofitted as one scheme rather than house by house.');
  await page.fill('#t-by', 'End of January');
  await page.selectOption('select[name="role_group[]"] >> nth=0', 'film');
  await page.fill('input[name="role_label[]"] >> nth=0', 'Someone to film the consultations');
  await Promise.all([page.waitForLoadState('networkidle'), page.click('.board-start button[type=submit]')]);

  check('the team is created', /[?&]team=\d+/.test(page.url()), page.url());
  const teamId = (page.url().match(/[?&]team=(\d+)/) || [])[1];
  check('and lands on its page', (await page.locator('.board-team__name').innerText()) === 'Street Scale');
  check('the lead is shown', (await page.locator('.board-team__lead').innerText()).includes('Amara Osei'));
  check('the angle is shown', (await page.locator('.board-team__angle').innerText()).includes('1930s semis'));
  check('the open role is shown', has(await page.locator('.board-team').innerText(), 'film the consultations'));
  check('the lead sees the registration', has(await page.locator('.board-team__facts').innerText(), 'ARB-123456'));

  console.log('\nWHAT THE PUBLIC SEES');
  const guest = await browser.newContext();
  const gp = await guest.newPage();
  await gp.goto(`${B}/collaborators/teams/?team=${teamId}`, { waitUntil: 'networkidle' });
  check('a stranger can read the team', (await gp.locator('.board-team__name').innerText()) === 'Street Scale');
  check('but not the ARB number', !(await gp.content()).includes('ARB-123456'));
  check('and gets no admin form', await gp.locator('.board-team__admin').count() === 0);

  await gp.goto(`${B}/collaborators/teams/`, { waitUntil: 'networkidle' });
  check('the team is on the index', await gp.locator('.board-card', { hasText: 'Street Scale' }).count() === 1);
  await gp.goto(`${B}/collaborators/teams/?needs=film`, { waitUntil: 'networkidle' });
  check('and found by what it needs', await gp.locator('.board-card', { hasText: 'Street Scale' }).count() === 1);
  await gp.goto(`${B}/collaborators/teams/?needs=climate`, { waitUntil: 'networkidle' });
  check('and not by what it does not', await gp.locator('.board-card', { hasText: 'Street Scale' }).count() === 0);

  console.log('\nASKING SOMEONE TO JOIN');
  await page.goto(`${B}/collaborators/teams/?team=${teamId}`, { waitUntil: 'networkidle' });
  const before = mailCount();
  await page.fill('#m-name', 'Tom Beresford');
  await page.fill('#m-email', 'seed-tom-beresford@example.com');
  await page.fill('#m-role', 'Documentary director');
  await page.selectOption('#m-group', 'film');
  await Promise.all([page.waitForLoadState('networkidle'), page.click('.board-team__admin .board-form button[type=submit]')]);
  check('the invitation is sent', (await page.locator('.board-notice').innerText()).includes('Asked'));

  const invite = mailSince(before);
  check('one invitation went out', invite.length === 1, `${invite.length}`);
  check('to the right person', invite[0]?.to === 'seed-tom-beresford@example.com', String(invite[0]?.to));
  const claimLink = (invite[0]?.message.match(/https?:\/\/\S*davidson_claim=[A-Za-z0-9]+/) || [])[0];
  check('with a claim link', !!claimLink, invite[0]?.message.slice(0, 120));
  check('the link does not name the team', !/[?&]team=/.test(claimLink || ''), claimLink);

  check('the lead is told they are waiting',
    has(await page.locator('.board-team__waiting').innerText(), 'Tom Beresford'));

  await gp.goto(`${B}/collaborators/teams/?team=${teamId}`, { waitUntil: 'networkidle' });
  check('an unconfirmed name is not public', !has(await gp.locator('.board-team__members').innerText(), 'Tom Beresford'));
  check('nor is their address', !(await gp.content()).includes('seed-tom-beresford@example.com'));

  console.log('\nANSWERING THE INVITATION');
  const invited = await browser.newContext();
  const ip = await invited.newPage();
  await ip.goto(claimLink, { waitUntil: 'networkidle' });
  check('the invitation page opens without signing in', await ip.locator('.board-claim').count() === 1);
  check('it names the lead', (await ip.locator('.board-claim__intro').innerText()).includes('Amara Osei'));
  check('it names the team', (await ip.locator('.board-claim__intro').innerText()).includes('Street Scale'));
  check('it names the role', (await ip.locator('.board-claim__intro').innerText()).includes('Documentary director'));
  check('both answers are POSTs', await ip.locator('.board-claim__answers form[method=post]').count() === 2);
  check('and both carry a nonce', await ip.locator('.board-claim__answers input[name="_wpnonce"]').count() === 2);

  await Promise.all([ip.waitForLoadState('networkidle'), ip.locator('.board-claim__answers button[type=submit]').first().click()]);
  check('saying yes is confirmed', (await ip.locator('.board-notice').innerText()).includes('Confirmed'));

  await gp.goto(`${B}/collaborators/teams/?team=${teamId}`, { waitUntil: 'networkidle' });
  check('the name is now public', has(await gp.locator('.board-team__members').innerText(), 'Tom Beresford'));
  check('the address still is not', !(await gp.content()).includes('seed-tom-beresford@example.com'));

  await ip.goto(claimLink, { waitUntil: 'networkidle' });
  check('the link does not work twice', await ip.locator('.board-notice--error').count() === 1);

  console.log('\nSAYING NO');
  const b2 = mailCount();
  await page.goto(`${B}/collaborators/teams/?team=${teamId}`, { waitUntil: 'networkidle' });
  await page.fill('#m-name', 'Priya Raman');
  await page.fill('#m-email', 'seed-priya-raman@example.com');
  await Promise.all([page.waitForLoadState('networkidle'), page.click('.board-team__admin .board-form button[type=submit]')]);
  const link2 = (mailSince(b2)[0]?.message.match(/https?:\/\/\S*davidson_claim=[A-Za-z0-9]+/) || [])[0];

  const decliner = await browser.newContext();
  const dp = await decliner.newPage();
  await dp.goto(link2, { waitUntil: 'networkidle' });
  await Promise.all([dp.waitForLoadState('networkidle'), dp.locator('.board-claim__answers button').last().click()]);
  check('saying no is confirmed', (await dp.locator('.board-notice').innerText()).toLowerCase().includes('taken off'));

  await page.goto(`${B}/collaborators/teams/?team=${teamId}`, { waitUntil: 'networkidle' });
  const roster = await page.locator('.board-team__roster').innerText();
  check('declining leaves no trace on the roster', !has(roster, 'Priya Raman'), roster);

  console.log('\nTHE LIMITS');
  await page.goto(`${B}/collaborators/teams/`, { waitUntil: 'networkidle' });
  await page.locator('details.board-start summary').click();
  await page.fill('#t-name', 'Second Team');
  await page.fill('#t-arch', 'Amara Osei');
  await page.fill('#t-reg', 'ARB-123456');
  await Promise.all([page.waitForLoadState('networkidle'), page.click('.board-start button[type=submit]')]);
  check('a second team is allowed', /[?&]team=\d+/.test(page.url()), page.url());

  await page.goto(`${B}/collaborators/teams/`, { waitUntil: 'networkidle' });
  check('a third is not offered', await page.locator('details.board-start').count() === 0);
  check('and the page says why', (await page.locator('.board-notice').innerText()).includes('limit'));

  console.log('\nSOMEONE ELSE\'S TEAM');
  const other = await browser.newContext();
  const op = await other.newPage();
  await op.goto(linkFor('seed-deniz-kaya@example.com'), { waitUntil: 'networkidle' });
  await op.goto(`${B}/collaborators/teams/?team=${teamId}`, { waitUntil: 'networkidle' });
  check('another member sees no admin form', await op.locator('.board-team__admin').count() === 0);

  const hijack = await op.evaluate(async ([base, id]) => {
    const body = new URLSearchParams({ davidson_action: 'save_team', team: id, name: 'Hijacked', arch_name: 'X', arch_reg: 'Y' });
    const res = await fetch(`${base}/collaborators/teams/?team=${id}`, { method: 'POST', body, redirect: 'follow' });
    return await res.text();
  }, [B, teamId]);
  check('and cannot post a change to it', /not your team|had been open too long/i.test(hijack));

  await page.goto(`${B}/collaborators/teams/?team=${teamId}`, { waitUntil: 'networkidle' });
  check('the team still has its name', (await page.locator('.board-team__name').innerText()) === 'Street Scale');

  console.log('\nCOMPLETING A TEAM');
  await page.selectOption('#t-status', 'complete');
  await Promise.all([page.waitForLoadState('networkidle'), page.click('.board-team__admin .board-form:last-of-type button[type=submit]')]);
  await gp.goto(`${B}/collaborators/teams/`, { waitUntil: 'networkidle' });
  check('a complete team leaves the index', await gp.locator('.board-card', { hasText: 'Street Scale' }).count() === 0);
  await gp.goto(`${B}/collaborators/teams/?team=${teamId}`, { waitUntil: 'networkidle' });
  check('but its page still works', (await gp.locator('.board-team__name').innerText()) === 'Street Scale');

  await browser.close();
  console.log(problems.length ? `\n${problems.length} problem(s): ${problems.join('; ')}\n` : '\nthe team lifecycle works\n');
  process.exit(problems.length ? 1 : 0);
})();
