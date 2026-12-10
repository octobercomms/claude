const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const { createHash, randomBytes } = require('crypto');
const APP = '/home/user/claude/dev/davidson-collaborators';

function sql(cmd) {
  const out = execFileSync('npx', ['wrangler','d1','execute','davidson-collaborators-eu','--local','--json','--command',cmd],
    { cwd: APP, stdio: 'pipe' }).toString();
  return JSON.parse(out)[0].results;
}

(async () => {
  const stamp = Date.now();
  const unique = `Subject ${stamp}`;
  sql(`INSERT INTO people (id,name,email,email_key,discipline_group,region,cycle,created_at,updated_at) VALUES ('ui${stamp}','${unique}','ui${stamp}@example.com','ui${stamp}@example.com','comms','Manchester',2027,'${new Date().toISOString()}','${new Date().toISOString()}')`);
  const person = sql(`SELECT id, name FROM people WHERE id = 'ui${stamp}'`)[0];
  const secret = randomBytes(32).toString('base64url');
  const id = createHash('sha256').update(secret).digest('hex');
  sql(`INSERT INTO sessions (id, person_id, expires_at, created_at) VALUES ('${id}','${person.id}','${new Date(Date.now()+86400000).toISOString()}','${new Date().toISOString()}')`);

  const b = await chromium.launch({ args: ['--no-sandbox'] });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1200 }, deviceScaleFactor: 1 });
  await ctx.addCookies([{ name:'dpc_session', value:secret, domain:'127.0.0.1', path:'/', httpOnly:true, sameSite:'Lax' }]);
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));

  const out = [];
  const t = (n,c,d) => out.push(`${c?'ok  ':'FAIL'} ${n}${c?'':'  '+JSON.stringify(d).slice(0,240)}`);

  await p.goto('http://127.0.0.1:8788/#/mycard', { waitUntil: 'networkidle' });
  await p.waitForTimeout(1200);
  t('signed in, editor shown', await p.locator('#m-save').count() === 1, (await p.locator('#view').innerText()).slice(0,160));
  t('name is prefilled', await p.inputValue('#m-name') === person.name, await p.inputValue('#m-name').catch(()=>''));
  t('three link rows', await p.locator('[data-link-url]').count() === 3, await p.locator('[data-link-url]').count());
  // The copy mentions that nothing is uploaded; what must be gone is the control.
  t('no upload control remains', (await p.locator('#view .work').count()) === 0 && !(await p.locator('#view').innerText()).includes('+ Upload'), 'upload tile still present');

  await p.fill('#m-role', 'Art director');
  await p.fill('#m-bio', 'Fifteen years in advertising, mostly outdoor.');
  await p.fill('#m-tags', 'Billboard, Campaign idea, Typography');
  await p.fill('[data-link-label="0"]', 'Portfolio');
  await p.fill('[data-link-url="0"]', 'https://example.com/work');
  await p.fill('[data-link-url="1"]', 'notaurl');
  await p.click('#m-save');
  await p.waitForTimeout(1200);
  const status = await p.locator('#m-status').innerText();
  t('save reports back', status.toLowerCase().includes('saved'), status);
  t('bad link is reported, not silently dropped', status.toLowerCase().includes('left out'), status);

  const row = sql(`SELECT role, bio, tags, links FROM people WHERE id = '${person.id}'`)[0];
  t('role persisted', row.role === 'Art director', row);
  t('tags persisted as three', JSON.parse(row.tags).length === 3, row.tags);
  t('only the valid link persisted', JSON.parse(row.links).length === 1, row.links);

  await p.uncheck('#m-pub');
  await p.click('#m-save');
  await p.waitForTimeout(1200);
  const pub = sql(`SELECT published FROM people WHERE id = '${person.id}'`)[0];
  t('hiding the card persists', Number(pub.published) === 0, pub);

  await p.goto('http://127.0.0.1:8788/#/board', { waitUntil: 'networkidle' });
  await p.waitForTimeout(900);
  t('hidden card is off the board', !(await p.locator('.grid').innerText()).toLowerCase().includes(person.name.toLowerCase()), 'still listed');

  await p.goto('http://127.0.0.1:8788/#/mycard', { waitUntil: 'networkidle' });
  await p.waitForTimeout(1200);
  await p.click('#m-signout');
  await p.waitForTimeout(1000);
  await p.goto('http://127.0.0.1:8788/#/mycard', { waitUntil: 'networkidle' });
  await p.waitForTimeout(1200);
  t('sign out really ends the session', await p.locator('#s-submit').count() === 1, (await p.locator('#view').innerText()).slice(0,160));

  await p.screenshot({ path: 'ui-mycard.png' });
  console.log(out.join('\n'));
  console.log('\npage errors:', errs.length ? errs : 'none');
  await b.close();
  process.exit(out.some(l => l.startsWith('FAIL')) || errs.length ? 1 : 0);
})();
