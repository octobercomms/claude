const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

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
  execFileSync('php', [`${PLUGIN}/test/seed.php`, WP], { encoding: 'utf8' });

  const start = JSON.parse(php(`echo json_encode(davidson_current_cycle());`));
  const next = start + 1;

  // Someone far enough behind to be deleted, so the dry run has something in
  // its delete list and the real run has something to do.
  php(`
    require_once ABSPATH . "wp-admin/includes/user.php";
    foreach (["cyc-ui-old"] as $slug) {
      $u = get_user_by("login", $slug);
      if ($u) { wp_delete_user((int) $u->ID); }
    }
    $id = (int) wp_insert_user([
      "user_login" => "cyc-ui-old", "user_email" => "cyc-ui-old@example.com",
      "user_pass" => wp_generate_password(24), "display_name" => "Long Gone",
      "role" => DAVIDSON_ROLE,
    ]);
    davidson_save_card($id, ["name" => "Long Gone", "discipline_group" => "film", "region" => "Leeds"]);
    update_user_meta($id, davidson_meta_key("cycle"), (string) (${start} - 3));`);

  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const pass = require('crypto').randomBytes(18).toString('base64url');
  php(`$u = get_user_by("login", "dpadmin"); wp_set_password(${JSON.stringify(pass)}, $u->ID);`);

  const admin = await browser.newContext({ viewport: { width: 1440, height: 1400 }, deviceScaleFactor: 2 });
  const ap = await admin.newPage();
  await ap.goto(`${B}/wp-login.php`, { waitUntil: 'networkidle' });
  await ap.fill('#user_login', 'dpadmin');
  await ap.fill('#user_pass', pass);
  await Promise.all([ap.waitForLoadState('networkidle'), ap.click('#wp-submit')]);

  await ap.goto(`${B}/wp-admin/admin.php?page=davidson-cycle`, { waitUntil: 'networkidle' });
  const dry = await ap.locator('.wrap').innerText();

  ok('the screen says which year the board is on', has(dry, `prize year ${start}`), dry.slice(0, 80));
  ok('and shows what opening the next one would do', has(dry, `What opening ${next} would do`));
  ok('and says nothing has happened', has(dry, 'Nothing below has happened'));
  ok('the delete list names the person', has(dry, 'Long Gone'));
  ok('and warns it cannot be undone', has(dry, 'cannot be undone'));
  ok('the carried list has the seeded board', has(dry, 'Amara Osei'));
  await ap.screenshot({ path: 'shots/cycle.png', fullPage: true });

  ok('nothing was changed by looking',
    JSON.parse(php(`echo json_encode(davidson_current_cycle());`)) === start);

  // The wrong year must do nothing at all.
  await ap.fill('#confirm_year', String(next + 5));
  await Promise.all([ap.waitForLoadState('networkidle'), ap.locator('form button[type=submit]').click()]);
  const wrong = await ap.locator('.wrap').innerText();
  ok('a mistyped year is refused', has(wrong, 'did not match'), wrong.slice(0, 120));
  ok('the board did not move',
    JSON.parse(php(`echo json_encode(davidson_current_cycle());`)) === start);
  ok('and nobody was deleted',
    JSON.parse(php(`echo json_encode(get_user_by("login", "cyc-ui-old") ? 1 : 0);`)) === 1);

  // A blank confirmation is also a refusal, not a default.
  await ap.fill('#confirm_year', '');
  await Promise.all([ap.waitForLoadState('networkidle'), ap.locator('form button[type=submit]').click()]);
  ok('an empty confirmation is refused too', has(await ap.locator('.wrap').innerText(), 'did not match'));
  ok('and still nobody was deleted',
    JSON.parse(php(`echo json_encode(get_user_by("login", "cyc-ui-old") ? 1 : 0);`)) === 1);

  // What a member cannot do.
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
  await mp.goto(`${B}/wp-admin/admin.php?page=davidson-cycle`, { waitUntil: 'networkidle' });
  ok('a collaborator cannot open the prize-year screen',
    !has(await mp.locator('body').innerText(), 'cannot be undone'));
  ok('and the board still did not move',
    JSON.parse(php(`echo json_encode(davidson_current_cycle());`)) === start);

  // The real thing, without mailing nine people.
  await ap.goto(`${B}/wp-admin/admin.php?page=davidson-cycle`, { waitUntil: 'networkidle' });
  await ap.fill('#confirm_year', String(next));
  await ap.uncheck('input[name="ask"]');
  await Promise.all([ap.waitForLoadState('networkidle'), ap.locator('form button[type=submit]').click()]);

  const done = await ap.locator('.wrap').innerText();
  ok('opening it reports what happened', has(done, `Prize year ${next} is open`), done.slice(0, 160));
  ok('the board moved', JSON.parse(php(`echo json_encode(davidson_current_cycle());`)) === next);
  ok('the dormant entry is deleted',
    JSON.parse(php(`echo json_encode(get_user_by("login", "cyc-ui-old") ? 1 : 0);`)) === 0);
  ok('and the seeded cards are kept',
    JSON.parse(php(`echo json_encode(count(davidson_all_members()));`)) >= 9);

  await mp.goto(`${B}/collaborators/`, { waitUntil: 'networkidle' });
  const board = await mp.locator('body').innerText();
  ok('an unconfirmed card is off the new board', !has(board, 'Amara Osei'));

  // Confirming brings it back. This is the bug the sweep turned up: saving
  // cleared the counter and left the cycle behind.
  await mp.goto(`${B}/collaborators/your-card/`, { waitUntil: 'networkidle' }).catch(() => {});
  const cardUrl = JSON.parse(php(`echo json_encode(davidson_board_url("card"));`));
  await mp.goto(cardUrl, { waitUntil: 'networkidle' });
  await Promise.all([mp.waitForLoadState('networkidle'), mp.locator('form button[type=submit]').first().click()]);
  await mp.goto(`${B}/collaborators/`, { waitUntil: 'networkidle' });
  ok('and saving the card puts it back on the board',
    has(await mp.locator('body').innerText(), 'Amara Osei'));

  await browser.close();

  // Leave the install on the cycle the other suites expect.
  php(`
    update_option("davidson_board_cycle", ${start});
    foreach (davidson_all_members() as $c) {
      update_user_meta((int) $c["id"], davidson_meta_key("cycle"), (string) ${start});
      update_user_meta((int) $c["id"], davidson_meta_key("dormant_cycles"), "0");
    }
    global $wpdb;
    $wpdb->query("DELETE FROM " . davidson_log_table() . " WHERE event IN ('cycle_opened','dormant_deleted','asked_to_confirm','invitations_cleared')");`);

  console.log(bad ? `\n${bad} problem(s)\n` : '\nthe prize year opens safely\n');
  process.exit(bad ? 1 : 0);
})();
