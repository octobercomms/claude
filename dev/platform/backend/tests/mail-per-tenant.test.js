// Outbound mail belongs to the tenant sending it.
//
// Until this change every tenant's mail left through one authenticated
// account. The subtlety that makes it more than a config question: an address
// field does not authorise an address. Gmail rewrites the From header back to
// the authenticated account unless the address is a verified alias on it, and
// SES rejects an unverified one outright. So giving a licensee their own
// sender NAME, which is what shipped in December, was October's mail wearing
// their name; the credentials had to move too.
//
// Three properties, and the first is the one that rots:
//
//   1. No module reads a mail key off process.env. That is a source sweep,
//      because the failure is silent: a missed read keeps working on the box
//      that has the env var set, and sends as the wrong party everywhere else.
//      Nothing in a test run would catch it.
//   2. The mail keys are tenant keys, so getSetting has no env fallback for
//      them inside a request.
//   3. A tenant with no credentials cannot send. mailTransport() throws
//      rather than falling back to the platform's account, because the
//      alternative puts our address, SPF and reputation on their mail.

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'src');
const MAIL_KEYS = [
  'EMAIL_PROVIDER', 'GMAIL_USER', 'GMAIL_APP_PASSWORD',
  'SES_SMTP_USER', 'SES_SMTP_PASS', 'SES_REGION', 'SES_FROM_EMAIL',
  'SES_ACCESS_KEY_ID', 'SES_SECRET_ACCESS_KEY', 'ALERT_EMAIL',
];

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

let passed = 0, failed = 0;
function check(name, fn) {
  try { fn(); console.log(`  PASS  ${name}`); passed++; }
  catch (err) { console.log(`  FAIL  ${name}\n        ${err.message}`); failed++; }
}

const files = walk(SRC);
const pattern = new RegExp(`process\\.env\\.(${MAIL_KEYS.join('|')})\\b`);

check('1. no module in src/ reads a mail key from process.env', () => {
  const offenders = [];
  for (const file of files) {
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      // A comment naming the key is fine; a read is not.
      const code = line.replace(/\/\/.*$/, '');
      if (pattern.test(code)) offenders.push(`${path.relative(SRC, file)}:${i + 1}  ${line.trim()}`);
    });
  }
  assert.strictEqual(offenders.length, 0,
    `a mail key is read straight from the environment, so it is one value for the whole install:\n        ${offenders.join('\n        ')}`);
});

// The sweep above is only worth having if its pattern can actually match. A
// regex that matches nothing passes the same way a clean tree does.
check('2. that sweep would catch a violation if one were added', () => {
  assert.ok(pattern.test("const x = process.env.GMAIL_USER || '';"),
    'the sweep cannot match a real violation, so assertion 1 proves nothing');
  assert.ok(!pattern.test("const x = process.env.PLATFORM_URL;"),
    'the sweep matches a platform key, so it would block a legitimate read');
});

const { isPlatformKey } = require('../src/utils/settings');
check('3. every mail key is a tenant key, not a platform key', () => {
  const wrong = MAIL_KEYS.filter(isPlatformKey);
  assert.deepStrictEqual(wrong, [],
    `still on PLATFORM_KEYS, so getSetting would read the platform's value for every tenant: ${wrong.join(', ')}`);
});

const { canSend, senderEmail, MAIL_KEYS: EXPORTED } = require('../src/utils/mailConfig');
check('4. mailConfig covers exactly those keys', () => {
  assert.deepStrictEqual([...EXPORTED].sort(), [...MAIL_KEYS].sort(),
    'the resolver and this guard disagree about which keys are mail keys');
});

(async () => {
  const none = await canSend({ provider: 'gmail', GMAIL_USER: null, GMAIL_APP_PASSWORD: null });
  check('5. canSend is false with nothing configured', () => {
    assert.strictEqual(none, false);
  });

  const userOnly = await canSend({ provider: 'gmail', GMAIL_USER: 'a@b.c', GMAIL_APP_PASSWORD: null });
  check('6. and false with an address but no password', () => {
    assert.strictEqual(userOnly, false,
      'an address without credentials counted as sendable, which is the exact mistake: an address field does not authorise an address');
  });

  const both = await canSend({ provider: 'gmail', GMAIL_USER: 'a@b.c', GMAIL_APP_PASSWORD: 'pw' });
  check('7. and true with both', () => assert.strictEqual(both, true));

  const sesPartial = await canSend({ provider: 'ses', SES_SMTP_USER: 'u', SES_SMTP_PASS: null });
  check('8. the SES branch needs both halves too', () => assert.strictEqual(sesPartial, false));

  const sesFrom = await senderEmail({ provider: 'ses', SES_FROM_EMAIL: 'ses@b.c', GMAIL_USER: 'g@b.c' });
  check('9. SES sends from SES_FROM_EMAIL', () => assert.strictEqual(sesFrom, 'ses@b.c'));

  const gmailFrom = await senderEmail({ provider: 'gmail', SES_FROM_EMAIL: 'ses@b.c', GMAIL_USER: 'g@b.c' });
  check('10. and Gmail from GMAIL_USER, not the SES address', () => assert.strictEqual(gmailFrom, 'g@b.c'));

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
