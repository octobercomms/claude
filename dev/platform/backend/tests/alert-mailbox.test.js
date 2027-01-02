// Every address the platform SENDS TO, or registers with a third party, must be
// a mailbox that exists.
//
// Why this guard exists. On 2 Jan 2027 two certificates on the production box
// were found expired since 2026-09-07 — omi.octobercomms.com and
// shopify-app.octobercomms.com. A daily TLS-expiry watch
// (services/tlsMonitor.js, 07:30) was running the whole time and is built to
// catch exactly that: it opens a real handshake and reads the served cert. It
// emails ALERT_EMAIL. ALERT_EMAIL was daniel@octobercomms.com, which is not a
// mailbox. October's address is hello@octobercomms.com.
//
// So the monitor worked, found the problem, and posted the warning into a void.
// Nothing errored. A dead recipient is the worst kind of monitoring fault
// because the system reports itself healthy: the send succeeds as far as the
// sender is concerned, and silence reads as "nothing wrong".
//
// ALERT_EMAIL is not one alert. utils/mailConfig.alertRecipient() resolves it
// for the spend check, the error digest, the media desk digest, the pipeline
// alert and this TLS watch. One wrong address silences all of them.
//
// Scope: addresses in CONFIG and DEFAULTS, not test fixtures or historical
// seed data. src/services/oooExtract.test.js deliberately feeds
// daniel@octobercomms.com to a contact extractor — that is input to a parser,
// not somewhere mail is sent. migrations/002_seed_clients.sql records it in
// report recipients; a migration that has already run is history and is not
// rewritten, though those recipients are worth correcting in the data.

const fs = require('fs');
const path = require('path');
const assert = require('assert');

let pass = 0, fail = 0;
function check(name, fn) {
  try { fn(); console.log(`  PASS  ${name}`); pass++; }
  catch (e) { console.log(`  FAIL  ${name}\n        ${e.message}`); fail++; }
}

// The mailboxes October actually reads. Anything else on an octobercomms
// domain, in a file this guard scans, is a typo or a stale personal address.
const REAL = new Set(['hello@octobercomms.com']);

// Config the platform reads at runtime, and scripts that hand an address to a
// third party. Add a file here when it starts naming a mailbox.
const SCANNED = [
  { file: '.env.example', why: 'the documented env contract, and alertRecipient()\'s final fallback' },
];

const root = path.join(__dirname, '..');

// Strip comments so a line documenting a past address does not fail the guard,
// the same way the deploy.sh mailbox check does.
function live(text, file) {
  const comment = file.endsWith('.sql') ? /--.*/g : /#.*/g;
  return text.split('\n').map(l => l.replace(comment, '')).join('\n');
}

check('1. every octobercomms address in config is a real mailbox', () => {
  const found = [];
  for (const { file, why } of SCANNED) {
    const p = path.join(root, file);
    assert.ok(fs.existsSync(p), `${file} is gone — this guard scans it because it is ${why}`);
    const text = live(fs.readFileSync(p, 'utf8'), file);
    for (const m of text.matchAll(/[A-Za-z0-9._%+-]+@octobercomms\.(?:com|co\.uk)/g)) {
      found.push({ file, addr: m[0] });
    }
  }
  assert.ok(found.length > 0,
    'no octobercomms address found in any scanned config — either a file moved or ' +
    'ALERT_EMAIL lost its value, which silences every alert the platform sends');
  for (const { file, addr } of found) {
    assert.ok(REAL.has(addr),
      `${file} names ${addr}, which is not a mailbox October reads. ` +
      `Use ${[...REAL].join(' or ')}. A dead recipient makes every alert sent to it ` +
      'vanish silently — this is how two certificates expired unnoticed for four months.');
  }
});

check('2. ALERT_EMAIL is set, not just present', () => {
  const env = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
  const m = env.match(/^ALERT_EMAIL=(.*)$/m);
  assert.ok(m, '.env.example no longer documents ALERT_EMAIL, so a fresh box has ' +
    'no alert recipient and every scheduler warning goes nowhere');
  assert.ok(m[1].trim(), 'ALERT_EMAIL is documented but empty — alertRecipient() ' +
    'returns nothing and the TLS watch, spend check and error digest all go silent');
});

check('3. the TLS watch covers every hostname the platform serves', () => {
  // The watch defaults to the PLATFORM_URL host alone when TLS_MONITOR_DOMAINS
  // is unset, which silently leaves every other certificate on the box
  // unwatched. The hostnames served are the server_name entries on the 443
  // block, so that is what the documented list must cover.
  const env = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
  const m = env.match(/^TLS_MONITOR_DOMAINS=(.*)$/m);
  assert.ok(m, '.env.example no longer documents TLS_MONITOR_DOMAINS, so a fresh ' +
    'box watches only the PLATFORM_URL host and every other cert expires unseen');
  const watched = new Set(m[1].split(/[,\s]+/).map(s => s.trim()).filter(Boolean));

  const nginx = fs.readFileSync(path.join(root, '..', 'nginx', 'platform.conf'), 'utf8');
  const tls = [...nginx.matchAll(/\bserver\s*\{[\s\S]*?\n\}/g)]
    .map(b => b[0]).filter(b => /listen\s+443/.test(b));
  assert.ok(tls.length > 0, 'no TLS server block found in platform.conf');

  const served = new Set();
  for (const b of tls) {
    const sn = b.match(/server_name\s+([^;]+);/);
    if (sn) sn[1].trim().split(/\s+/).forEach(h => served.add(h));
  }
  assert.ok(served.size > 0, 'the TLS block names no server_name');

  for (const host of served) {
    assert.ok(watched.has(host),
      `platform.conf serves "${host}" over TLS but TLS_MONITOR_DOMAINS does not ` +
      `list it, so nothing notices when its certificate lapses. Watched: ` +
      `[${[...watched].join(', ')}]`);
  }
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
