// The teams screens, driven for real: registration, the lead's own controls,
// the confirm-or-remove link, and what a visitor sees.
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const { execFileSync } = require('node:child_process');
const { createHash, randomBytes } = require('node:crypto');
const B = process.env.BASE || 'http://127.0.0.1:8788';

let pass = 0;
const bad = [];
const t = (n, c, d) => {
  if (c) { pass++; console.log('ok   ' + n); }
  else { bad.push(n); console.log('FAIL ' + n + '  ' + JSON.stringify(d).slice(0, 300)); }
};
const sql = cmd => {
  const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'davidson-collaborators-eu', '--local', '--json', '--command', cmd], { stdio: 'pipe' }).toString();
  return JSON.parse(out.slice(out.indexOf('[')))[0].results;
};

(async () => {
  const stamp = Date.now();
  const email = `teamlead-${stamp}@example.com`;
  const res = await fetch(`${B}/api/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Lead Person', email, discipline_group: 'arch', region: 'London' }),
  });
  const person = (await res.json()).person;

  const secret = randomBytes(32).toString('base64url');
  sql(`INSERT INTO sessions (id, person_id, expires_at, created_at) VALUES ('${createHash('sha256').update(secret).digest('hex')}', '${person.id}', '${new Date(Date.now() + 86400000).toISOString()}', '${new Date().toISOString()}')`);

  const b = await chromium.launch();
  const ctx = await b.newContext();
  await ctx.addCookies([{ name: 'dpc_session', value: secret, url: B }]);
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(String(e)));

  // ---- registering --------------------------------------------------------
  await p.goto(`${B}/#/newteam`, { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(900);
  t('a signed-in lead gets the form', await p.locator('#t-name').count() === 1, await p.locator('body').innerText().then(x => x.slice(0, 120)));

  await p.fill('#t-name', `Team ${stamp}`);
  await p.fill('#t-angle', 'Shading kits that residents fit themselves.');
  await p.fill('#t-arch-name', 'A. Architect');
  await p.fill('#t-arch-reg', 'ARB 123456');
  await p.fill('#t-by', '20 January');

  await p.selectOption('#nt-role-group', 'film');
  await p.fill('#nt-role-label', 'Filmmaker');
  await p.click('#nt-role-add');
  await p.waitForTimeout(300);
  t('an open role is added before the team exists', (await p.locator('.roles .role').innerText()).toLowerCase().includes('filmmaker'), await p.locator('.roles').innerText().catch(() => ''));

  const rows = p.locator('#bulkrows tr');
  await rows.nth(0).locator('input').nth(0).fill('Mem One');
  await rows.nth(0).locator('select').selectOption('comms');
  await rows.nth(0).locator('input').nth(1).fill('Copywriter');
  await rows.nth(0).locator('input').nth(2).fill(`member-${stamp}@example.com`);
  await rows.nth(1).locator('input').nth(0).fill('Mem Two');

  await p.click('#nt-submit');
  await p.waitForTimeout(2500);
  t('registering lands on the new team', /#\/team\//.test(p.url()), { url: p.url(), status: await p.locator('#nt-status').innerText().catch(() => '') });

  const teamId = p.url().split('#/team/')[1];
  const body = await p.locator('body').innerText();
  t('the lead sees it is their team', /this is your team/i.test(body), body.slice(0, 300));
  t('the members the lead typed are on the card', /MEM ONE/i.test(body) && /MEM TWO/i.test(body), body.slice(0, 400));
  t('the lead is counted without typing themselves in', /LEAD PERSON/i.test(body), body.slice(0, 400));
  t('a member with no address is pending', (await p.locator('.mem--pending').count()) >= 1, await p.locator('.mem--pending').count());

  // ---- lead controls ------------------------------------------------------
  await p.fill('#am-name', 'Late Arrival');
  await p.selectOption('#am-group', 'climate');
  await p.fill('#am-role', 'Building physics');
  await p.click('#am-submit');
  await p.waitForTimeout(2000);
  t('the lead can add somebody after registering', /LATE ARRIVAL/i.test(await p.locator('body').innerText()), (await p.locator('body').innerText()).slice(0, 300));

  p.on('dialog', d => d.accept());
  const beforeDrop = await p.locator('.mem').count();
  await p.locator('[data-drop-member]').last().click();
  await p.waitForTimeout(2000);
  t('the lead can remove somebody', await p.locator('.mem').count() === beforeDrop - 1, { before: beforeDrop, after: await p.locator('.mem').count() });

  await p.fill('#te-angle', 'A revised angle for the brief, written by the lead.');
  await p.click('#te-save');
  await p.waitForTimeout(2000);
  t('the lead can edit the card', /revised angle/i.test(await p.locator('body').innerText()), (await p.locator('body').innerText()).slice(0, 400));

  await p.check('#te-complete');
  await p.click('#te-save');
  await p.waitForTimeout(2000);
  const done = await p.locator('body').innerText();
  t('marking the team complete takes the open roles down', /team complete/i.test(done) && !/filmmaker/i.test(done), done.slice(0, 400));

  // ---- what a visitor sees ------------------------------------------------
  const anon = await (await b.newContext()).newPage();
  const anonErrs = [];
  anon.on('pageerror', e => anonErrs.push(String(e)));
  await anon.goto(`${B}/#/team/${teamId}`, { waitUntil: 'domcontentloaded' });
  await anon.waitForTimeout(1200);
  const anonBody = await anon.locator('body').innerText();
  t('a visitor sees the team', anonBody.includes(`TEAM ${stamp}`), anonBody.slice(0, 200));
  t('a visitor gets no edit controls', await anon.locator('#te-save').count() === 0, await anon.locator('#te-save').count());
  t('a visitor gets no remove buttons', await anon.locator('[data-drop-member]').count() === 0, await anon.locator('[data-drop-member]').count());
  t('a complete team takes no applications', /not taking applications/i.test(anonBody), anonBody.slice(0, 400));

  await anon.goto(`${B}/#/teams`, { waitUntil: 'domcontentloaded' });
  await anon.waitForTimeout(1200);
  t('the team is on the teams list', (await anon.locator('.tcard').count()) >= 1, await anon.locator('.tcard').count());

  // ---- the confirm-or-remove link ----------------------------------------
  const pending = sql(`SELECT id, name FROM team_members WHERE team_id = '${teamId}' AND state = 'pending' LIMIT 1`);
  t('there is somebody still to confirm', pending.length === 1, pending);
  const claim = randomBytes(32).toString('base64url');
  sql(`INSERT INTO auth_tokens (token_hash, kind, team_member_id, expires_at, created_at) VALUES ('${createHash('sha256').update(claim).digest('hex')}', 'claim', '${pending[0].id}', '${new Date(Date.now() + 86400000).toISOString()}', '${new Date().toISOString()}')`);

  const inv = await (await b.newContext()).newPage();
  const invErrs = [];
  inv.on('pageerror', e => invErrs.push(String(e)));
  await inv.goto(`${B}/#/claim/${claim}`, { waitUntil: 'domcontentloaded' });
  await inv.waitForTimeout(1500);
  t('the invited person sees the team before deciding', /has put you/i.test(await inv.locator('body').innerText()), (await inv.locator('body').innerText()).slice(0, 200));
  await inv.click('#cl-confirm');
  await inv.waitForTimeout(2000);
  t('confirming says so', /confirmed/i.test(await inv.locator('body').innerText()), (await inv.locator('body').innerText()).slice(0, 200));
  const state = sql(`SELECT state FROM team_members WHERE id = '${pending[0].id}'`);
  t('and the member is confirmed in the database', state[0].state === 'confirmed', state);

  // Same URL, so goto alone would only change the hash and leave the single
  // page app where it was. This has to be a genuinely fresh visit.
  await inv.goto('about:blank');
  await inv.goto(`${B}/#/claim/${claim}`, { waitUntil: 'domcontentloaded' });
  await inv.waitForTimeout(2000);
  t('reopening a used link says it is settled', /already answered/i.test(await inv.locator('body').innerText()), (await inv.locator('body').innerText()).slice(0, 200));

  await inv.goto(`${B}/#/claim/not-a-real-token-at-all-here`, { waitUntil: 'domcontentloaded' });
  await inv.waitForTimeout(1200);
  t('a made-up link is refused', /expired/i.test(await inv.locator('body').innerText()), (await inv.locator('body').innerText()).slice(0, 200));

  // ---- demo mode ----------------------------------------------------------
  const demo = await (await b.newContext()).newPage();
  const demoErrs = [];
  const writes = [];
  demo.on('pageerror', e => demoErrs.push(String(e)));
  demo.on('request', r => { if (r.method() !== 'GET' && r.url().includes('/api/')) writes.push(r.url()); });
  await demo.goto(`${B}/?demo=1#/teams`, { waitUntil: 'domcontentloaded' });
  await demo.waitForTimeout(900);
  t('demo mode shows the sample teams', (await demo.locator('.tcard').count()) >= 2, await demo.locator('.tcard').count());
  await demo.locator('.tcard').first().click();
  await demo.waitForTimeout(900);
  t('a sample team opens', /#\/team\//.test(demo.url()), demo.url());
  t('a sample team offers no lead controls', await demo.locator('#te-save').count() === 0, await demo.locator('#te-save').count());

  await demo.goto(`${B}/?demo=1#/newteam`, { waitUntil: 'domcontentloaded' });
  await demo.waitForTimeout(700);
  await demo.fill('#t-name', 'Demo Team');
  await demo.fill('#t-arch-name', 'A. Architect');
  await demo.fill('#t-arch-reg', 'ARB 1');
  await demo.click('#nt-submit');
  await demo.waitForTimeout(1200);
  t('registering in demo mode writes nothing', writes.length === 0, writes);
  t('and says so plainly', /demo mode/i.test(await demo.locator('#nt-status').innerText()), await demo.locator('#nt-status').innerText());

  const all = [...errs, ...anonErrs, ...invErrs, ...demoErrs];
  console.log('\npage errors: ' + (all.length ? all.join(' | ') : 'none'));
  if (all.length) bad.push('page errors');
  console.log(`\n${pass} passed, ${bad.length} failed`);
  await b.close();
  process.exit(bad.length ? 1 : 0);
})();
