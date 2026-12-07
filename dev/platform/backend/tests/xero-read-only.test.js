/**
 * OMI does not write to Xero.
 *
 * Between 11 November and 2 December 2026 the accounts pre-coding job wrote
 * 236 fictional Spend Money transactions totalling GBP 78,407.20 into the
 * live org for October Communications Ltd: four identical runs of 59 records
 * at 20:00 on four consecutive Wednesdays, every one of them approved on
 * creation and posted straight to the ledger. Expenses were overstated by up
 * to GBP 78,407.20 in a year whose reported position is a GBP 16,518 loss.
 *
 * This suite is what stops it coming back. It checks the freeze three ways,
 * because each one catches a different way of undoing it:
 *
 *   - behaviour: the write primitives throw when called
 *   - source:    nothing in the connector can reach axios.post or axios.put
 *   - schedule:  no cron registration mentions the job
 *
 * The third matters most. The damage was not one bad write, it was a bad
 * write on a timer that nobody was watching, and a flag-gated twin of the
 * same function (reconcile.writeBackToXero) sat beside it looking handled
 * for months.
 *
 *   node tests/xero-read-only.test.js
 */
const fs = require('fs');
const path = require('path');

let failures = 0;
const ok = (cond, label, extra = '') => {
  if (cond) console.log('  ok  ', label);
  else { console.log('  FAIL', label, extra); failures += 1; }
};

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const threw = async (fn) => {
  try { await fn(); return null; } catch (e) { return e; }
};

(async () => {

  // --- behaviour: the two write primitives --------------------------------
  const xero = require('../src/connectors/xero');
  const token = { accessToken: 'not-a-real-token', tenantId: 'not-a-real-tenant' };

  // xeroPut is not exported, so it is reached through attachFile, which is
  // the only thing that ever used it. Testing the export would have tested a
  // surface no caller has.
  for (const [name, call] of [
    ['xeroPost', () => xero.xeroPost('/BankTransactions', token, { BankTransactions: [] })],
    ['attachFile (xeroPut)', () => xero.attachFile(token, 'BankTransactions', 'x', 'invoice.pdf', Buffer.from(''), 'application/pdf')],
  ]) {
    const err = await threw(call);
    ok(err !== null, `${name} refuses rather than sending`);
    ok(err && err.code === 'XERO_WRITE_FROZEN', `${name} says why, with a code callers can match`, err && err.code);
    ok(err && /read-only/i.test(err.message), `${name}'s message names the rule`, err && err.message.slice(0, 60));
    ok(err && /xero-write-freeze/.test(err.message), `${name}'s message points at the brief`);
  }

  // --- behaviour: the function that did it --------------------------------
  const precode = require('../src/services/accounts/precode');
  const spendErr = await threw(() => precode.createSpendTransaction(token, {
    contactName: 'I want my name',
    bankAccountId: 'x',
    accountCode: '485',
    amount: 332.23,
  }));
  ok(spendErr !== null, 'createSpendTransaction refuses');
  ok(spendErr && spendErr.code === 'XERO_WRITE_FROZEN', 'with the same code', spendErr && spendErr.code);

  // --- behaviour: the flag-gated twin ------------------------------------
  // Set the flag that used to switch it on. The point of the check is that
  // the flag no longer decides anything.
  const reconcile = require('../src/services/accounts/reconcile');
  const before = process.env.WRITE_BACK_ENABLED;
  process.env.WRITE_BACK_ENABLED = 'true';
  const wb = await reconcile.writeBackToXero();
  if (before === undefined) delete process.env.WRITE_BACK_ENABLED;
  else process.env.WRITE_BACK_ENABLED = before;
  ok(wb && wb.written === 0, 'writeBackToXero writes nothing with WRITE_BACK_ENABLED=true', JSON.stringify(wb));
  ok(wb && /frozen, not gated/.test(wb.message || ''), 'and says it is frozen rather than gated', wb && wb.message);

  // --- behaviour: the attachment path ------------------------------------
  const invoices = require('../src/services/accounts/invoices');
  const attachErr = await threw(() => invoices.attachToXero(1, Buffer.from(''), 'invoice.pdf', 'application/pdf'));
  ok(attachErr !== null, 'attachToXero refuses');
  ok(attachErr && attachErr.code === 'XERO_WRITE_FROZEN', 'with the same code', attachErr && attachErr.code);

  // --- source: nothing in the connector can send a write ------------------
  const connector = read('src/connectors/xero.js');
  // One POST is legitimate and necessary: the OAuth refresh to TOKEN_URL on
  // identity.xero.com, without which nothing can be read either. So the
  // assertion is about the accounting API base, not about the verb.
  const writesToApi = (verb) => new RegExp(`axios\\.${verb}\\(\\s*\`\\$\\{API\\}`).test(connector);
  ok(!writesToApi('post'), 'nothing POSTs to the accounting API');
  ok(!writesToApi('put'), 'nothing PUTs to the accounting API');
  ok(!writesToApi('patch'), 'nothing PATCHes it');
  ok(!writesToApi('delete'), 'nothing DELETEs from it');
  const posts = (connector.match(/axios\.post\s*\(/g) || []).length;
  ok(posts === 1, 'exactly one axios.post remains in the file', `${posts} found`);
  ok(/axios\.post\(\s*\n?\s*TOKEN_URL/.test(connector), 'and it is the OAuth token refresh');
  // Reading is the whole point of the connection, so GET must still work.
  ok(/axios\.get\s*\(/.test(connector), 'but it still reads, which is where the value is');

  // Any new write primitive would have to go through axios directly. Catch
  // the generic form too: axios({ method: 'post' }).
  ok(!/method:\s*['"](post|put|patch|delete)['"]/i.test(connector),
    'and no axios call configured with a write method');

  // --- source: no other file reaches Xero's API directly -------------------
  // The connector is the only place with the base URL. A service that built
  // its own request would bypass every guard above.
  const serviceDir = path.join(root, 'src', 'services', 'accounts');
  const offenders = fs.readdirSync(serviceDir)
    .filter(f => f.endsWith('.js'))
    .filter(f => /api\.xero\.com/.test(read(`src/services/accounts/${f}`)));
  ok(offenders.length === 0, 'no accounts service calls api.xero.com itself', JSON.stringify(offenders));

  // --- schedule: the job is gone, not commented out -----------------------
  // Comments stripped first. The deleted job left a long note behind that
  // names every write path it used to call, and the first version of this
  // check matched that note and reported the job as still scheduled.
  const stripComments = (src) => src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '');
  const schedulerRaw = read('src/services/scheduler.js');
  const scheduler = stripComments(schedulerRaw);
  // Every cron registration, with its callback body, so a mention inside a
  // comment above one does not count as a mention inside one.
  const registrations = scheduler.split('cron.schedule(').slice(1);
  const writing = registrations.filter(r => /runPrecodePass|precodeSupplier|createSpendTransaction|writeBackToXero|attachToXero/.test(r));
  ok(writing.length === 0, 'no scheduled task calls a Xero write path', `${writing.length} do`);
  ok(!/cron\.schedule\('0 20 \* \* 3'/.test(scheduler), 'the Wednesday 20:00 registration is gone');
  // A commented-out cron is the usual way this comes back.
  ok(!/^\s*\/\/\s*cron\.schedule/m.test(schedulerRaw), 'and no cron registration is merely commented out');

  // --- the route answers for itself ---------------------------------------
  const routes = read('src/routes/accounts.js');
  const runRoute = routes.slice(routes.indexOf("router.post('/precode/run'"));
  const runHandler = runRoute.slice(0, runRoute.indexOf('});') + 3);
  ok(/status\(410\)/.test(runHandler), 'POST /precode/run answers 410');
  ok(!/runPrecodePass/.test(runHandler), 'and does not reach the service at all');

  // --- every frozen route answers for itself ------------------------------
  // Four routes could reach a write. Each must answer 410 rather than 404,
  // which somebody debugs, or 200, which is what /queue/write-back did once
  // the service stopped writing: the primary button on the default Accounts
  // tab reported success and did nothing.
  const FROZEN_ROUTES = [
    "router.post('/precode/run'",
    "router.post('/queue/write-back'",
    "router.post('/drive/attach/:matchId'",
    "router.post('/drive/attach-all'",
  ];
  for (const decl of FROZEN_ROUTES) {
    const at = routes.indexOf(decl);
    ok(at !== -1, `${decl} still exists, so a stale request gets an answer`);
    if (at === -1) continue;
    const body = routes.slice(at, routes.indexOf('});', at) + 3);
    ok(/status\(410\)/.test(body), `${decl} answers 410`);
    ok(/brief:/.test(body), `${decl} names the brief`);
    ok(!/await accounts\./.test(body), `${decl} does not reach the service`);
  }

  // --- no control in the UI posts to a frozen route -----------------------
  // This is the guard that matters most going forward. The freeze was
  // written in the backend and left four buttons on screen that could only
  // fail, one of them the btn-primary on the tab the operator lands on.
  // A button is not caught by any check on the service it calls.
  const uiDir = path.join(root, '..', 'frontend', 'src');
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return walk(full);
    return /\.(jsx?|tsx?)$/.test(e.name) ? [full] : [];
  });
  const FROZEN_CALLS = [
    '/accounts/queue/write-back',
    '/accounts/drive/attach-all',
    '/accounts/drive/attach/',
    '/accounts/precode/run',
  ];
  const uiOffenders = [];
  if (fs.existsSync(uiDir)) {
    for (const file of walk(uiDir)) {
      const src = fs.readFileSync(file, 'utf8');
      for (const call of FROZEN_CALLS) {
        if (src.includes(call)) uiOffenders.push(`${path.relative(uiDir, file)} → ${call}`);
      }
    }
  }
  ok(fs.existsSync(uiDir), 'the frontend source is where this test expects it', uiDir);
  ok(uiOffenders.length === 0, 'nothing in the frontend posts to a frozen route', JSON.stringify(uiOffenders));

  // And the panel that fronted the job is gone rather than renamed. Its
  // stat strip read acct_precode_log, so with the job stopped it rendered
  // "Written 236" and "Total amount 78,407.20" as bold tiles.
  const panels = read('../frontend/src/components/accounts/AccountsPanels.jsx');
  ok(!/export function PrecodePanel/.test(panels), 'PrecodePanel is deleted');
  ok(!/Written to Xero/.test(panels), 'and no stat tile counts writes that can no longer happen');
  ok(/does not write to it/.test(panels), 'and the Xero panel states the boundary once');

  // --- the brief it all points at exists ----------------------------------
  const brief = path.join(root, '..', '..', '..', 'docs', 'omi', 'briefs', 'xero-write-freeze.md');
  ok(fs.existsSync(brief), 'docs/omi/briefs/xero-write-freeze.md exists', brief);
  if (fs.existsSync(brief)) {
    const text = fs.readFileSync(brief, 'utf8');
    ok(/78,407\.20/.test(text), 'and records the amount');
    ok(/DRAFT/.test(text), 'and the one safe write path, if one is ever needed');
  }

  console.log(`\n${failures === 0 ? 'PASS' : 'FAIL'} — xero-read-only: ${failures} failure(s)`);
  process.exit(failures === 0 ? 0 : 1);
})();
