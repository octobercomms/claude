/**
 * Corbel does not write to Xero.
 *
 * Between 11 November and 2 December 2026 the accounts pre-coding job wrote
 * 236 fictional Spend Money transactions totalling GBP 78,407.20 into the
 * live org for October Communications Ltd: four identical runs of 59 records
 * at 20:00 on four consecutive Wednesdays, every one of them approved on
 * creation and posted straight to the ledger. Expenses were overstated by up
 * to GBP 78,407.20 in a year whose reported position is a GBP 16,518 loss.
 *
 * One write survives, by Daniel's decision on 7 December 2026: attaching an
 * invoice PDF to one bank transaction, from a table where a person can see
 * what matched what. It touches neither the ledger nor the VAT return, and
 * hard rule 2 is satisfied by the click. Attaching in bulk is not coming
 * back, and most of what this suite checks is the shape of that exception:
 * one primitive, one entity type, one path.
 *
 * This suite is what stops the rest coming back. It checks the freeze three
 * ways, because each one catches a different way of undoing it:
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

  for (const [name, call] of [
    ['xeroPost', () => xero.xeroPost('/BankTransactions', token, { BankTransactions: [] })],
    // xeroPut stays an absolute refusal. The attachment exception is a
    // separate primitive precisely so that this one can remain absolute: a
    // hole in xeroPut would be a hole for every future PUT.
    ['xeroPut', () => xero.xeroPut('/Invoices', token, {})],
  ]) {
    const err = await threw(call);
    ok(err !== null, `${name} refuses rather than sending`);
    ok(err && err.code === 'XERO_WRITE_FROZEN', `${name} says why, with a code callers can match`, err && err.code);
    ok(err && /read-only/i.test(err.message), `${name}'s message names the rule`, err && err.message.slice(0, 60));
    ok(err && /xero-write-freeze/.test(err.message), `${name}'s message points at the brief`);
  }

  // --- behaviour: the one write that works, and only in one shape --------
  const GUID = '11111111-2222-3333-4444-555555555555';
  for (const [label, bad] of [
    ['a bank transaction itself', '/BankTransactions'],
    ['an invoice', `/Invoices/${GUID}`],
    ['an invoice attachment', `/Invoices/${GUID}/Attachments/x.pdf`],
    ['a contact attachment', `/Contacts/${GUID}/Attachments/x.pdf`],
    ['a filename with a path in it', `/BankTransactions/${GUID}/Attachments/../../Invoices`],
    ['no attachment segment', `/BankTransactions/${GUID}`],
    ['a short id', '/BankTransactions/123/Attachments/x.pdf'],
  ]) {
    const err = await threw(() => xero.xeroPutAttachment(bad, token, Buffer.from(''), 'application/pdf'));
    ok(err && err.code === 'XERO_WRITE_FROZEN', `xeroPutAttachment refuses ${label}`, err && err.code);
  }
  // The allowed shape must actually attempt the call, or the exception is
  // theoretical. The fake token means Xero rejects it, which is the proof:
  // an axios error rather than ours.
  const allowed = await threw(() => xero.xeroPutAttachment(
    `/BankTransactions/${GUID}/Attachments/invoice.pdf`, token, Buffer.from(''), 'application/pdf'));
  ok(allowed && allowed.code !== 'XERO_WRITE_FROZEN',
    'and lets a bank transaction attachment through to Xero', allowed && allowed.code);

  for (const entity of ['Invoices', 'Contacts', 'Accounts']) {
    const err = await threw(() => xero.attachFile(token, entity, GUID, 'x.pdf', Buffer.from(''), 'application/pdf'));
    ok(err && err.code === 'XERO_WRITE_FROZEN', `attachFile refuses entity type ${entity}`, err && err.code);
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

  // --- the attachment path, by source: it needs a database to run --------
  const invoicesSrc = read('src/services/accounts/invoices.js');
  const attachAt = invoicesSrc.indexOf('async function attachToXero');
  ok(attachAt !== -1, 'attachToXero exists');
  const attachBody = invoicesSrc.slice(attachAt, invoicesSrc.indexOf('return result', attachAt));
  ok(!attachBody.includes('XERO_WRITE_FROZEN'),
    'and is not frozen, because per-row attach is allowed');
  ok(/if \(\s*match\.attached_to_xero\s*\)/.test(attachBody),
    'it refuses a second attach of the same match (hard rule 4)');
  ok(attachBody.includes('XERO_ALREADY_ATTACHED'), 'with a code the route turns into a 409');
  ok(attachBody.includes('xero.attachFile('), 'and reaches Xero through attachFile');
  ok(!/xero\.xeroPut\s*\(|xero\.xeroPost\s*\(|xero\.xeroPutAttachment\s*\(/.test(invoicesSrc),
    'and never calls a write primitive directly');

  // The uncalled email export stays shut. Nothing reaches it today, and
  // wiring it to a scan would rebuild "Attach all" by another name.
  const emailSrc = read('src/services/accounts/emailScanner.js');
  const aafAt = emailSrc.indexOf('async function attachAndFile');
  ok(emailSrc.slice(aafAt, aafAt + 600).includes('XERO_WRITE_FROZEN'),
    'attachAndFile refuses, being an export with no caller');

  // --- source: nothing in the connector can send a write ------------------
  const connector = read('src/connectors/xero.js');
  // One POST is legitimate and necessary: the OAuth refresh to TOKEN_URL on
  // identity.xero.com, without which nothing can be read either. So the
  // assertion is about the accounting API base, not about the verb.
  const writesToApi = (verb) => new RegExp(`axios\\.${verb}\\(\\s*\`\\$\\{API\\}`).test(connector);
  ok(!writesToApi('post'), 'nothing POSTs to the accounting API');
  ok(!writesToApi('patch'), 'nothing PATCHes it');
  ok(!writesToApi('delete'), 'nothing DELETEs from it');
  // One PUT is allowed, and only inside the primitive that validates its
  // path. Counting it pins the exception to one place: a second axios.put
  // anywhere in the file fails this, whatever it claims to be for.
  const puts = (connector.match(/axios\.put\s*\(/g) || []).length;
  ok(puts === 1, 'exactly one axios.put remains in the file', `${puts} found`);
  const primAt = connector.indexOf('async function xeroPutAttachment');
  ok(primAt !== -1 && connector.slice(primAt, connector.indexOf('\n}', primAt)).includes('axios.put'),
    'and it is inside xeroPutAttachment');
  // The path check pinned literally. A wildcard or a loosened segment here
  // is how one allowed shape becomes several.
  ok(connector.includes("/^\\/BankTransactions\\/[0-9a-fA-F-]{36}\\/Attachments\\/[^/]+$/"),
    'whose path check is the literal attachment shape, with no wildcards');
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

  // The per-row attach is the exception, so check it is wired rather than
  // only un-frozen. A freeze that quietly loses its approved exception is as
  // wrong as one that leaks.
  const perRowAt = routes.indexOf("router.post('/drive/attach/:matchId'");
  ok(perRowAt !== -1, 'POST /drive/attach/:matchId exists');
  const perRowBody = routes.slice(perRowAt, routes.indexOf('\n});', perRowAt));
  ok(!perRowBody.includes('status(410)'), 'and is not frozen');
  ok(perRowBody.includes('attachMatchedInvoice'), 'and reaches the service');
  ok(perRowBody.includes('status(409)'), 'answering 409 when it is already attached');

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
  ok(panels.includes('/accounts/drive/attach/${matchId}'), 'the per-row attach control is wired');
  ok(panels.includes('handleAttach(inv.id, inv.drive_file_name)'),
    'and names the file it is attaching, so the wrong file is visible');
  ok(!panels.includes('attach-all'), 'and nothing in the panels reaches attach-all');
  // The bulk control's own state. Its absence is what the route's 410 is
  // for; a reinstated button would bring this back with it.
  ok(!panels.includes('attachingAll'), 'and no bulk-attach state survives');

  // --- the brief it all points at exists ----------------------------------
  const brief = path.join(root, '..', '..', '..', 'docs', 'corbel', 'briefs', 'xero-write-freeze.md');
  ok(fs.existsSync(brief), 'docs/corbel/briefs/xero-write-freeze.md exists', brief);
  if (fs.existsSync(brief)) {
    const text = fs.readFileSync(brief, 'utf8');
    ok(/78,407\.20/.test(text), 'and records the amount');
    ok(/DRAFT/.test(text), 'and the one safe write path, if one is ever needed');
  }

  console.log(`\n${failures === 0 ? 'PASS' : 'FAIL'} — xero-read-only: ${failures} failure(s)`);
  process.exit(failures === 0 ? 0 : 1);
})();
