// Proves the page's half of the spam check: a widget is mounted into each
// gated form and its token is sent with the request.
//
// Run with the check switched on, using Cloudflare's always-passes test pair:
//
//   npx wrangler pages dev --local --port 8788 --ip 127.0.0.1 \
//     --binding TURNSTILE_SITE_KEY=1x00000000000000000000AA \
//     --binding TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA
//   node test/ui-turnstile.cjs
//
// The server's own siteverify call cannot be exercised here: workerd in the
// local sandbox has no DNS for challenges.cloudflare.com, so verifyTurnstile
// fails closed and every submission is refused however good the token is.
// That is the sandbox, not the code; on Cloudflare the host resolves. What
// this file checks is the part that was actually missing: that a token is
// produced and sent at all.
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const B = process.env.BASE || 'http://127.0.0.1:8788';

let pass = 0;
const bad = [];
const t = (n, c, d) => {
  if (c) { pass++; console.log('ok   ' + n); }
  else { bad.push(n); console.log('FAIL ' + n + '  ' + JSON.stringify(d).slice(0, 300)); }
};

(async () => {
  const cfg = await (await fetch(`${B}/api/config`)).json();
  if (!cfg.turnstile_site_key) {
    console.log('skipped: no TURNSTILE_SITE_KEY on this deployment, so no widget to check');
    process.exit(0);
  }

  const b = await chromium.launch();
  const p = await b.newPage();
  const errs = [];
  const sent = [];
  p.on('pageerror', e => errs.push(String(e)));
  p.on('request', r => {
    if (r.method() === 'POST' && r.url().includes('/api/')) {
      let body = {};
      try { body = JSON.parse(r.postData() || '{}'); } catch {}
      sent.push({ url: r.url(), turnstile: body.turnstile });
    }
  });

  const tokenIn = slot =>
    p.evaluate(s => {
      const el = document.querySelector(`[data-turnstile="${s}"] input[name="cf-turnstile-response"]`);
      return el ? el.value : null;
    }, slot);

  const waitForToken = slot =>
    p.waitForFunction(
      s => {
        const el = document.querySelector(`[data-turnstile="${s}"] input[name="cf-turnstile-response"]`);
        return Boolean(el && el.value && el.value.length > 8);
      },
      slot,
      { timeout: 25000 }
    ).catch(() => {});

  // ---- signup -------------------------------------------------------------
  await p.goto(`${B}/#/join`, { waitUntil: 'domcontentloaded' });
  await waitForToken('signup');
  t('a widget is mounted into the signup form', Boolean(await tokenIn('signup')), await tokenIn('signup'));

  const email = `ts-${Date.now()}@example.com`;
  await p.fill('#f-name', 'Turnstile Tester');
  await p.fill('#f-email', email);
  await p.selectOption('#f-group', 'film');
  await p.click('#f-submit');
  await p.waitForTimeout(1500);
  const signup = sent.find(s => s.url.endsWith('/api/signup'));
  t('signup sends a token', Boolean(signup && signup.turnstile && signup.turnstile.length > 8), signup);

  // ---- sign-in ------------------------------------------------------------
  await p.goto(`${B}/#/signin`, { waitUntil: 'domcontentloaded' });
  await waitForToken('login');
  t('a widget is mounted into the sign-in form', Boolean(await tokenIn('login')), await tokenIn('login'));
  await p.fill('#s-email', email);
  await p.click('#s-submit');
  await p.waitForTimeout(1500);
  const login = sent.find(s => s.url.endsWith('/api/login'));
  t('sign-in sends a token', Boolean(login && login.turnstile && login.turnstile.length > 8), login);

  // ---- the view is replaced on every route change -------------------------
  await p.goto(`${B}/#/board`, { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(600);
  await p.goto(`${B}/#/join`, { waitUntil: 'domcontentloaded' });
  await waitForToken('signup');
  const widgets = await p.evaluate(() => document.querySelectorAll('[data-turnstile] input[name="cf-turnstile-response"]').length);
  t('leaving and returning leaves one widget, not two', widgets === 1, widgets);

  console.log('\npage errors: ' + (errs.length ? errs.join(' | ') : 'none'));
  console.log(`\n${pass} passed, ${bad.length} failed`);
  await b.close();
  process.exit(bad.length ? 1 : 0);
})();
