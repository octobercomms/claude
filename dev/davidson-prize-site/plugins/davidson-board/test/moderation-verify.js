const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs');

const WP = '/tmp/claude-0/s/069425678370/scratchpad/wp/wordpress';
const B = 'http://localhost:8080';
const PLUGIN = '/home/user/claude/dev/davidson-prize-site/plugins/davidson-board';

const php = (code) => execFileSync('php', ['-r', `
  $_SERVER["HTTP_HOST"]="localhost:8080"; $_SERVER["REQUEST_URI"]="/"; $_SERVER["REQUEST_METHOD"]="GET";
  require_once "${WP}/wp-load.php";
  ${code}`], { encoding: 'utf8' });

let bad = 0;
const ok = (what, cond, detail = '') => {
  if (cond) { console.log(`  ok    ${what}`); } else { bad++; console.log(`  FAIL  ${what}${detail ? '  (' + detail + ')' : ''}`); }
};
const has = (hay, needle) => String(hay).toLowerCase().includes(String(needle).toLowerCase());

(async () => {
  // A clean slate, and a known admin password.
  //
  // The report rate limit counts ten an hour against the IP and does not
  // reset between runs, so without clearing it the suite passed once and then
  // failed on the fourth run with every later check cascading off one
  // rejected report. Same shape as the sign-in limit the other suites clear.
  //
  // Cleared from the options table rather than by key: the limit is keyed on
  // the client IP, and this helper runs on the CLI where there is no
  // REMOTE_ADDR, so a key computed here never matches the one the browser's
  // request made.
  php(`
    global $wpdb;
    $wpdb->query("DELETE FROM " . davidson_report_table());
    $wpdb->query("DELETE FROM {$wpdb->options} WHERE option_name LIKE '%transient%davidson_act%'");`);
  execFileSync('php', [`${PLUGIN}/test/seed.php`, WP], { encoding: 'utf8' });
  // Generated per run and never written down: a literal here would sit in the
  // repository looking like a credential for as long as the file exists.
  const adminPass = require('crypto').randomBytes(18).toString('base64url');
  php(`$u = get_user_by("login", "dpadmin"); wp_set_password(${JSON.stringify(adminPass)}, $u->ID);`);

  const target = JSON.parse(php(`
    $cards = davidson_find_cards(["number" => 5]);
    echo json_encode(["id" => $cards[0]["id"], "name" => $cards[0]["name"]]);`));

  const browser = await chromium.launch({ args: ['--no-sandbox'] });

  // --- A visitor reports a card ----------------------------------------
  const pub = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  const page = await pub.newPage();
  await page.goto(`${B}/collaborators/`, { waitUntil: 'networkidle' });

  const card = page.locator('.board-card').filter({ hasText: target.name }).first();
  const reportToggle = card.locator('details.board-card__report summary, details summary').last();
  await reportToggle.click();
  await card.locator('textarea[name="reason"]').fill('This card copies another practice project text word for word.');
  await Promise.all([page.waitForLoadState('networkidle'), card.locator('form button[type=submit]').last().click()]);
  ok('a visitor can report a card', has(await page.locator('body').innerText(), 'someone will look at this'));

  const stored = JSON.parse(php(`echo json_encode(davidson_find_reports("open"));`));
  ok('the report is stored, not only emailed', stored.length === 1, `${stored.length} rows`);
  ok('with the words as written', has(stored[0]?.reason || '', 'word for word'));

  const boardText = await page.locator('.board-grid').innerText();
  ok('the reported card is still on the board', has(boardText, target.name));

  // innerText of a closed <details> is only its summary, so read the markup.
  const note = await page.locator('.board-card__report').first().innerHTML();
  ok('and the form says so rather than implying otherwise', has(note, 'does not hide the card'));

  // An empty reason is not a report. The browser's own required attribute
  // catches it, so this posts past that to check the server agrees and gives
  // back what was typed instead of losing it.
  const nonce = await page.locator('.board-card__report input[name="_wpnonce"]').first().inputValue();
  await page.evaluate(async (args) => {
    const form = document.createElement('form');
    form.method = 'post';
    form.action = '';
    for (const [k, v] of Object.entries({
      _wpnonce: args.nonce, davidson_action: 'report', about: String(args.id), reason: '   ',
    })) {
      const i = document.createElement('input');
      i.type = 'hidden'; i.name = k; i.value = v;
      form.appendChild(i);
    }
    document.body.appendChild(form);
    form.submit();
  }, { nonce, id: target.id });
  await page.waitForLoadState('networkidle');

  const empty = await page.locator('body').innerText();
  ok('an empty report is refused', has(empty, 'Tell us what is wrong'), empty.slice(0, 160));
  ok('and not answered with thanks', !has(empty, 'someone will look at this'));
  ok('nothing was stored for it',
    JSON.parse(php(`echo json_encode(count(davidson_find_reports("open")));`)) === 1);

  // --- The moderator signs in ------------------------------------------
  const admin = await browser.newContext({ viewport: { width: 1440, height: 1200 }, deviceScaleFactor: 2 });
  const ap = await admin.newPage();
  await ap.goto(`${B}/wp-login.php`, { waitUntil: 'networkidle' });
  await ap.fill('#user_login', 'dpadmin');
  await ap.fill('#user_pass', adminPass);
  await Promise.all([ap.waitForLoadState('networkidle'), ap.click('#wp-submit')]);
  ok('the moderator reaches the admin', has(ap.url(), '/wp-admin'), ap.url());

  const menu = await ap.locator('#adminmenu').innerText();
  ok('the board has a menu of its own', has(menu, 'Collaborators Board'));
  ok('with Teams under it', has(menu, 'Teams'));
  // Scoped to the board's own menu item: WordPress puts the same markup on
  // Comments, which sits above it, so .first() was reading that instead.
  const bubble = await ap.locator('#adminmenu li:has(a[href*="page=davidson-board"]) .pending-count')
    .first().innerText().catch(() => '');
  ok('and a count of what is waiting', bubble.trim() === '1', `"${bubble.trim()}"`);

  // --- The reports screen ----------------------------------------------
  await ap.goto(`${B}/wp-admin/admin.php?page=davidson-board`, { waitUntil: 'networkidle' });
  const rep = await ap.locator('.wrap').innerText();
  ok('the report is on the screen', has(rep, target.name));
  ok('with what was said', has(rep, 'word for word'));
  ok('and the card as the board shows it', has(rep, 'A short line') || has(rep, 'About'));
  ok('and whether it is on the board', has(rep, 'On the board'));
  ok('the two decisions are offered', has(rep, 'Take this card off the board') && has(rep, 'Nothing to answer'));
  await ap.screenshot({ path: 'shots/mod-reports.png', fullPage: true });

  // Three reports about one person must read as one decision.
  php(`davidson_add_report(${target.id}, "A second complaint about the same card.", null);
       davidson_add_report(${target.id}, "A third complaint about the same card.", null);`);
  await ap.reload({ waitUntil: 'networkidle' });
  const many = await ap.locator('.wrap').innerText();
  const headings = await ap.locator('.wrap h2').count();
  ok('three reports about one card are one decision, not three', headings === 1, `${headings} headings`);
  ok('and all three are readable', has(many, 'second complaint') && has(many, 'third complaint'));

  // --- Holding ----------------------------------------------------------
  php(`global $GLOBALS; update_option("davidson_mail_probe", "1");`);
  await Promise.all([
    ap.waitForLoadState('networkidle'),
    ap.locator('form:has(input[value="hold"]) button[type=submit]').first().click(),
  ]);
  const after = await ap.locator('.wrap').innerText();
  ok('holding says what happened', has(after, 'off the board and the member has been told'));
  ok('and the queue is empty', has(after, 'Nothing to look at'), after.slice(0, 120));

  const held = JSON.parse(php(`echo json_encode(array_column(davidson_held_cards(), "name"));`));
  ok('the card is on the held list', held.includes(target.name), held.join(','));

  const settled = JSON.parse(php(`echo json_encode(davidson_open_report_count());`));
  ok('all three reports settled together', settled === 0, `${settled} still open`);

  const mail = fs.readFileSync(`${WP}/wp-content/mail.log`, 'utf8').trim().split('\n').map(JSON.parse);
  const last = mail[mail.length - 1];
  ok('the member was emailed', has(last.subject, 'collaborators board card'), last.subject);
  ok('and not told what was said about them', !has(last.message, 'word for word'));

  // --- The public board -------------------------------------------------
  await page.goto(`${B}/collaborators/`, { waitUntil: 'networkidle' });
  ok('the held card is off the public board', !has(await page.locator('.board-grid').innerText(), target.name));

  // --- The held screen, and putting it back -----------------------------
  await ap.goto(`${B}/wp-admin/admin.php?page=davidson-held`, { waitUntil: 'networkidle' });
  const heldScreen = await ap.locator('.wrap').innerText();
  ok('the held screen lists it', has(heldScreen, target.name));
  ok('and explains nothing was deleted', has(heldScreen, 'nothing has been deleted'));
  await ap.screenshot({ path: 'shots/mod-held.png', fullPage: true });

  await Promise.all([
    ap.waitForLoadState('networkidle'),
    ap.locator('form:has(input[value="release"]) button[type=submit]').first().click(),
  ]);
  ok('putting it back says so', has(await ap.locator('.wrap').innerText(), 'back on the board'));

  await page.goto(`${B}/collaborators/`, { waitUntil: 'networkidle' });
  ok('and the card is on the public board again', has(await page.locator('.board-grid').innerText(), target.name));

  // --- Activity ---------------------------------------------------------
  await ap.goto(`${B}/wp-admin/admin.php?page=davidson-activity`, { waitUntil: 'networkidle' });
  const act = await ap.locator('.wrap').innerText();
  ok('the activity screen shows what was done', has(act, 'held') && has(act, 'released'));
  ok('and names who it was about', has(act, target.name));
  ok('but holds no free text from a report', !has(act, 'word for word'));
  await ap.screenshot({ path: 'shots/mod-activity.png', fullPage: true });

  // --- What a collaborator cannot do ------------------------------------
  const link = (() => {
    const out = php(`
      delete_transient("davidson_rate_" . hash("sha256", "seed-amara-osei@example.com"));
      delete_transient("davidson_rate_" . hash("sha256", "seed-amara-osei@example.com" . "|" . davidson_client_ip()));
      add_filter("pre_wp_mail", function($n, $a) { echo $a["message"]; return true; }, 1, 2);
      davidson_send_login_link("seed-amara-osei@example.com");`);
    return (out.match(/https?:\/\/\S*davidson_token=[A-Za-z0-9]+/) || [])[0];
  })();

  const mem = await browser.newContext();
  const mp = await mem.newPage();
  await mp.goto(link, { waitUntil: 'networkidle' });
  await mp.goto(`${B}/wp-admin/admin.php?page=davidson-board`, { waitUntil: 'networkidle' });
  const memberSees = await mp.locator('body').innerText();
  ok('a collaborator cannot open the reports screen',
    !has(memberSees, 'word for word') && !has(memberSees, 'What was said'), memberSees.slice(0, 100));

  // Posting the hold straight at the endpoint, without the screen. A
  // collaborator is turned away on admin_init, which runs before
  // admin_post_*, so what comes back is a redirect out of the admin rather
  // than the handler's own 403. Both refuse; this asserts the one that
  // actually happens, and moderation-test.php exercises the handler's guard
  // directly, since that is all that would be left if this redirect changed.
  const forced = await mp.evaluate(async (args) => {
    const body = new URLSearchParams({ action: 'davidson_moderate', davidson_mod: 'hold', about: String(args.id), _wpnonce: 'x' });
    const r = await fetch(args.base + '/wp-admin/admin-post.php', { method: 'POST', body, credentials: 'include', redirect: 'manual' });
    return { status: r.status, type: r.type };
  }, { base: B, id: target.id });
  ok('and is turned away from the endpoint', forced.type === 'opaqueredirect' || forced.status === 403,
    `${forced.type} ${forced.status}`);

  const stillUp = JSON.parse(php(`$c = davidson_get_card(${target.id}); echo json_encode($c["moderation"]);`));
  ok('and the card is untouched', stillUp === 'ok', stillUp);

  // A moderator without the nonce is refused too.
  const noNonce = await ap.evaluate(async (args) => {
    const body = new URLSearchParams({ action: 'davidson_moderate', davidson_mod: 'hold', about: String(args.id) });
    const r = await fetch(args.base + '/wp-admin/admin-post.php', { method: 'POST', body, credentials: 'include' });
    return { status: r.status, text: (await r.text()).slice(0, 300) };
  }, { base: B, id: target.id });
  ok('a moderator without a nonce is refused', noNonce.status === 403 || has(noNonce.text, 'link you followed'),
    `${noNonce.status}`);

  const afterNoNonce = JSON.parse(php(`$c = davidson_get_card(${target.id}); echo json_encode($c["moderation"]);`));
  ok('and nothing changed', afterNoNonce === 'ok', afterNoNonce);

  await browser.close();
  console.log(bad ? `\n${bad} problem(s)\n` : '\nmoderation works\n');
  process.exit(bad ? 1 : 0);
})();
