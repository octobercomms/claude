const { chromium, devices } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs');
const WP = '/tmp/claude-0/s/069425678370/scratchpad/wp/wordpress';
const B = 'http://localhost:8080';

execFileSync('php', ['-r', `
  $_SERVER["HTTP_HOST"]="localhost:8080"; $_SERVER["REQUEST_URI"]="/"; $_SERVER["REQUEST_METHOD"]="GET";
  require_once "${WP}/wp-load.php";
  foreach (get_posts(["post_type"=>"team","post_status"=>"any","numberposts"=>-1,"fields"=>"ids"]) as $id) wp_delete_post($id, true);`]);
execFileSync('php', ['/home/user/claude/dev/davidson-prize-site/plugins/davidson-board/test/seed.php', WP], { encoding: 'utf8' });

function link(email) {
  const out = execFileSync('php', ['-r', `
    $_SERVER["HTTP_HOST"]="localhost:8080"; $_SERVER["REQUEST_URI"]="/"; $_SERVER["REQUEST_METHOD"]="GET";
    require_once "${WP}/wp-load.php";
    delete_transient("davidson_rate_" . hash("sha256", "${email}"));
    delete_transient("davidson_rate_" . hash("sha256", "${email}" . "|" . davidson_client_ip()));
    add_filter("pre_wp_mail", function($n, $a) { echo $a["message"]; return true; }, 1, 2);
    davidson_send_login_link("${email}");`], { encoding: 'utf8' });
  return (out.match(/https?:\/\/\S*davidson_token=[A-Za-z0-9]+/) || [])[0];
}


const lum = (c) => { const s = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * s[0] + 0.7152 * s[1] + 0.0722 * s[2]; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1200 }, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  let bad = 0;

  await p.goto(link('seed-amara-osei@example.com'), { waitUntil: 'networkidle' });
  await p.goto(`${B}/collaborators/teams/`, { waitUntil: 'networkidle' });
  await p.locator('details.board-start summary').click();
  await p.fill('#t-name', 'Street Scale');
  await p.fill('#t-arch', 'Amara Osei');
  await p.fill('#t-reg', 'ARB-123456');
  await p.fill('#t-angle', 'A street of 1930s semis in east London, retrofitted as one scheme rather than house by house.');
  await p.fill('#t-by', 'End of January');
  await p.selectOption('select[name="role_group[]"] >> nth=0', 'film');
  await p.fill('input[name="role_label[]"] >> nth=0', 'Someone to film the consultations');
  await p.selectOption('select[name="role_group[]"] >> nth=1', 'people');
  await p.fill('input[name="role_label[]"] >> nth=1', 'A researcher who has run door-to-door interviews');
  await Promise.all([p.waitForLoadState('networkidle'), p.click('.board-start button[type=submit]')]);
  const id = (p.url().match(/team=(\d+)/) || [])[1];

  await p.fill('#m-name', 'Tom Beresford');
  await p.fill('#m-email', 'seed-tom-beresford@example.com');
  await p.fill('#m-role', 'Documentary director');
  await Promise.all([p.waitForLoadState('networkidle'), p.click('.board-team__admin .board-form button[type=submit]')]);
  const mail = fs.readFileSync(`${WP}/wp-content/mail.log`, 'utf8').trim().split('\n').map(JSON.parse);
  const claim = (mail[mail.length - 1].message.match(/https?:\/\/\S*davidson_claim=[A-Za-z0-9]+/) || [])[0];

  await p.waitForTimeout(600);
  await p.screenshot({ path: 'shots/team-lead.png', fullPage: true });

  const g = await browser.newContext({ viewport: { width: 1440, height: 1200 }, deviceScaleFactor: 2 });
  const gp = await g.newPage();
  await gp.goto(`${B}/collaborators/teams/`, { waitUntil: 'networkidle' });
  await gp.waitForTimeout(600);
  await gp.screenshot({ path: 'shots/team-index.png' });
  await gp.goto(claim, { waitUntil: 'networkidle' });
  await gp.waitForTimeout(400);
  await gp.screenshot({ path: 'shots/team-claim.png' });

  await gp.goto(`${B}/collaborators/teams/?team=${id}`, { waitUntil: 'networkidle' });
  const pairs = await gp.evaluate(() => {
    const out = [];
    for (const sel of ['.board-team__name', '.board-team__lead', '.board-team__angle p', '.board-team__facts dd', '.board-team__member-name', '.board-card__tags li']) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const parse = (s) => (s.match(/\d+/g) || []).slice(0, 3).map(Number);
      let bg = 'rgba(0, 0, 0, 0)', n = el;
      while (n && (bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent')) { bg = getComputedStyle(n).backgroundColor; n = n.parentElement; }
      out.push({ sel, fg: parse(getComputedStyle(el).color), bg: parse(bg), size: getComputedStyle(el).fontSize });
    }
    return out;
  });
  console.log('CONTRAST');
  for (const q of pairs) {
    const r = ratio(q.fg, q.bg);
    const need = parseFloat(q.size) >= 18.66 ? 3 : 4.5;
    const ok = r >= need;
    if (!ok) bad++;
    console.log(`  ${ok ? 'ok   ' : 'FAIL '} ${q.sel.padEnd(26)} ${r.toFixed(2)}:1 at ${q.size}`);
  }

  console.log('LABELS');
  for (const [name, page] of [['team page', gp], ['lead view', p], ['invitation', null]]) {
    if (!page) continue;
    const un = await page.evaluate(() => [...document.querySelectorAll('input:not([type=hidden]), select, textarea')]
      .filter((el) => !(el.id && document.querySelector(`label[for="${el.id}"]`)) && !el.closest('label') && !el.getAttribute('aria-label'))
      .map((el) => el.name || el.tagName));
    if (un.length) bad++;
    console.log(`  ${un.length ? 'FAIL  ' + name + ': ' + un.join(', ') : 'ok    ' + name + ': every field labelled'}`);
  }

  console.log('PHONE');
  const ph = await browser.newContext({ ...devices['iPhone 13'] });
  const pp = await ph.newPage();
  for (const url of [`/collaborators/teams/`, `/collaborators/teams/?team=${id}`, claim.replace(B, '')]) {
    await pp.goto(B + url, { waitUntil: 'networkidle' });
    const r2 = await pp.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: window.innerWidth }));
    const small = await pp.locator('a, button, summary, input, select').evaluateAll((els) =>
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
        if (el.classList.contains('skip-link')) return false;
        if (inlineInSentence(el)) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && (r.width < 24 || r.height < 24);
      }).length; });
    const ok = r2.doc <= r2.win + 1 && small === 0;
    if (!ok) bad++;
    console.log(`  ${ok ? 'ok   ' : 'FAIL '} ${url.slice(0, 40).padEnd(42)} ${r2.doc}/${r2.win}, ${small} small targets`);
  }

  await browser.close();
  console.log(bad ? `\n${bad} problem(s)\n` : '\nteam pages clean\n');
  process.exit(bad ? 1 : 0);
})();
