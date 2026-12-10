// The admin screen, driven as an administrator would use it.
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const B = process.env.BASE || 'http://127.0.0.1:8788';
const TOKEN = process.env.ADMIN_TOKEN || 'local-dev-admin-token';

let pass = 0;
const bad = [];
const t = (n, c, d) => {
  if (c) { pass++; console.log('ok   ' + n); }
  else { bad.push(n); console.log('FAIL ' + n + '  ' + JSON.stringify(d).slice(0, 300)); }
};

(async () => {
  const stamp = Date.now();
  const email = `moderate-${stamp}@example.com`;
  await fetch(`${B}/api/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: `Moderate Me ${stamp}`, email, discipline_group: 'comms', region: 'Leeds' }),
  });

  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1440, height: 1100 } });
  const errs = [];
  p.on('pageerror', e => errs.push(String(e)));
  p.on('dialog', d => d.accept());

  await p.goto(`${B}/#/admin`, { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1200);
  t('the admin screen asks for the token', await p.locator('#ad-token').count() === 1, (await p.locator('body').innerText()).slice(0, 200));
  t('the token field is masked', await p.locator('#ad-token').getAttribute('type') === 'password', await p.locator('#ad-token').getAttribute('type'));
  t('nothing is shown before signing in', !(await p.locator('body').innerText()).includes(email), 'an address leaked to a signed-out visitor');

  await p.fill('#ad-token', 'wrong-token');
  await p.click('#ad-submit');
  await p.waitForTimeout(1200);
  t('a wrong token is refused in the page', /not the admin token/i.test(await p.locator('#ad-status').innerText()), await p.locator('#ad-status').innerText());

  await p.fill('#ad-token', TOKEN);
  await p.click('#ad-submit');
  await p.waitForTimeout(2000);
  const body = await p.locator('body').innerText();
  t('the right token gets in', /this deployment/i.test(body), body.slice(0, 300));
  t('the queue lists the card', body.toLowerCase().includes(`moderate me ${stamp}`), body.slice(0, 600));
  t('and shows the address, which is the point of a queue', body.toLowerCase().includes(email), 'no address in the queue');
  t('the address is not set in capitals', (await p.locator('.adminq .sub').first().innerText()) === (await p.locator('.adminq .sub').first().innerText()).toLowerCase(), await p.locator('.adminq .sub').first().innerText());

  const stored = await p.evaluate(() => ({
    cookie: document.cookie,
    session: JSON.stringify(sessionStorage),
    local: JSON.stringify(localStorage),
  }));
  t('the token is not readable by script', !stored.cookie.includes('dpc_admin') && !stored.session.includes(TOKEN) && !stored.local.includes(TOKEN), stored);

  // Moderation
  const row = p.locator('tr', { hasText: `Moderate Me ${stamp}` });
  await row.locator('[data-mod^="hold"]').click();
  await p.waitForTimeout(1800);
  t('holding a card reports back', /held/i.test(await p.locator('.flag').innerText().catch(() => '')), await p.locator('.flag').innerText().catch(() => ''));

  await p.click('[data-adfilter="held"]');
  await p.waitForTimeout(1500);
  t('the held filter finds it', (await p.locator('body').innerText()).toLowerCase().includes(`moderate me ${stamp}`), (await p.locator('body').innerText()).slice(0, 400));
  t('only the active filter carries a count', (await p.locator('[data-adfilter]').allInnerTexts()).filter(x => /\(\d+\)/.test(x)).length === 1, await p.locator('[data-adfilter]').allInnerTexts());

  const boardRes = await (await fetch(`${B}/api/board?all=1`)).json();
  t('a held card is off the public board', !boardRes.people.some(x => x.name.includes(String(stamp))), boardRes.people.length);

  await p.locator('tr', { hasText: `Moderate Me ${stamp}` }).locator('[data-mod^="ok"]').click();
  await p.waitForTimeout(1800);
  const back = await (await fetch(`${B}/api/board?all=1`)).json();
  t('clearing it puts the card back', back.people.some(x => x.name.includes(String(stamp))), back.people.length);

  // The alert inbox, which is a setting rather than a Pages secret so that it
  // can be changed here instead of by redeploying.
  t('the alerts panel is on the screen', await p.locator('#ad-alert').count() === 1, (await p.locator('body').innerText()).slice(0, 600));
  t('it says where the address comes from', /ALERT_EMAIL|takes effect on the next alert|no alerts are being sent/i.test(await p.locator('#ad-alert-status').innerText()), await p.locator('#ad-alert-status').innerText());

  await p.fill('#ad-alert', 'not an address');
  await p.click('#ad-alert-save');
  await p.waitForTimeout(1200);
  t('a bad address is refused in the page', /does not look right|check this/i.test(await p.locator('#ad-alert-status').innerText()), await p.locator('#ad-alert-status').innerText());

  const inbox = `tdp-ui-${stamp}@example.com`;
  await p.fill('#ad-alert', inbox);
  await p.click('#ad-alert-save');
  await p.waitForTimeout(1500);
  t('a good address is accepted', (await p.locator('body').innerText()).toLowerCase().includes(inbox), (await p.locator('body').innerText()).slice(0, 400));

  await p.goto(`${B}/#/admin`, { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1800);
  t('and it is still there on a fresh visit', await p.inputValue('#ad-alert') === inbox, await p.inputValue('#ad-alert'));
  t('the screen says the setting is in force', /takes effect on the next alert/i.test(await p.locator('#ad-alert-status').innerText()), await p.locator('#ad-alert-status').innerText());

  // Put it back, so the suite leaves the local database as it found it.
  await p.fill('#ad-alert', '');
  await p.click('#ad-alert-save');
  await p.waitForTimeout(1500);
  t('clearing it hands back to the fallback', await p.inputValue('#ad-alert') !== inbox, await p.inputValue('#ad-alert'));

  // Signing out
  await p.click('#ad-filter-none, #ad-out');
  await p.waitForTimeout(1500);
  t('signing out returns to the token form', await p.locator('#ad-token').count() === 1, (await p.locator('body').innerText()).slice(0, 200));

  await p.goto(`${B}/#/admin`, { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1500);
  t('and it stays signed out on a fresh visit', await p.locator('#ad-token').count() === 1, (await p.locator('body').innerText()).slice(0, 200));

  // Demo mode must never show real records here
  await p.goto(`${B}/?demo=1#/admin`, { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(900);
  t('sample mode refuses the admin screen', /not in sample mode/i.test(await p.locator('body').innerText()), (await p.locator('body').innerText()).slice(0, 200));

  console.log('\npage errors: ' + (errs.length ? errs.join(' | ') : 'none'));
  if (errs.length) bad.push('page errors');
  console.log(`\n${pass} passed, ${bad.length} failed`);
  await b.close();
  process.exit(bad.length ? 1 : 0);
})();
