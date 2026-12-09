// End-to-end tests against `wrangler pages dev --local`.
// Start the server first:  npm run dev
// Then:                    npm test
//
// These drive the real HTTP surface against a real local D1, so a passing run
// means the SQL, the bindings and the handlers actually agree with each other.

import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';

const BASE = process.env.BASE || 'http://127.0.0.1:8788';
const ADMIN = process.env.ADMIN_TOKEN || 'local-dev-admin-token';

let passed = 0;
const failures = [];

function check(name, condition, detail) {
  if (condition) {
    passed++;
    console.log(`  ok   ${name}`);
  } else {
    failures.push({ name, detail });
    console.log(`  FAIL ${name}${detail ? `\n       ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  }
}

async function api(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    redirect: 'manual',
    ...options,
    headers: {
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.status, body, headers: res.headers };
}

const admin = (path, options = {}) =>
  api(path, { ...options, headers: { ...(options.headers || {}), authorization: `Bearer ${ADMIN}` } });

// Mints a session straight into the local database. The magic-link email
// cannot be read from here, and the plaintext token is deliberately never
// stored, so this is how an authenticated request gets tested.
function mintSession(personId) {
  const secret = randomBytes(32).toString('base64url');
  const id = createHash('sha256').update(secret).digest('hex');
  const expires = new Date(Date.now() + 86400000).toISOString();
  execFileSync(
    'npx',
    [
      'wrangler', 'd1', 'execute', 'davidson-collaborators', '--local',
      '--command',
      `INSERT INTO sessions (id, person_id, expires_at, created_at) VALUES ('${id}', '${personId}', '${expires}', '${new Date().toISOString()}')`,
    ],
    { stdio: 'pipe' }
  );
  return `dpc_session=${secret}`;
}

function sql(command) {
  const out = execFileSync(
    'npx',
    ['wrangler', 'd1', 'execute', 'davidson-collaborators', '--local', '--json', '--command', command],
    { stdio: 'pipe' }
  ).toString();
  return JSON.parse(out)[0].results;
}

const unique = () => `test-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

console.log('\n== schema ==');
{
  const tables = sql(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`).map(r => r.name);
  for (const t of ['people', 'teams', 'team_members', 'auth_tokens', 'sessions', 'intros', 'events', 'settings']) {
    check(`table ${t} exists`, tables.includes(t), tables);
  }
}

console.log('\n== public reads ==');
{
  const r = await api('/api/board');
  check('board returns 200', r.status === 200, r.body);
  check('board is cached for 60s', (r.headers.get('cache-control') || '').includes('s-maxage=60'), r.headers.get('cache-control'));
  check('board reports a cycle', r.body.cycle === 2027, r.body);

  const bad = await api('/api/board?group=nonsense');
  check('unknown group is rejected', bad.status === 400, bad.body);

  const missing = await api('/api/person/does-not-exist');
  check('missing person is 404', missing.status === 404, missing.body);
}

console.log('\n== signup ==');
let personId = null;
const email = `${unique()}@example.com`;
{
  const r = await api('/api/signup', {
    method: 'POST',
    body: JSON.stringify({
      name: '  Marguerite   Oyelaran ',
      email: ` ${email.toUpperCase()} `,
      discipline_group: 'film',
      region: 'London',
      role: 'Documentary director',
      hours: '4-8 hrs/wk',
      bio: 'Short-form documentary and vertical film.',
      tags: ['9:16', 'Interviews', '9:16'],
      links: [
        { label: 'Portfolio', url: 'https://example.com/work' },
        { url: 'http://not-https.example.com' },
        { url: 'https://vimeo.com/12345' },
      ],
      consent_marketing: true,
    }),
  });
  check('signup creates a card', r.status === 201, r.body);
  personId = r.body.person && r.body.person.id;
  check('name is normalised', r.body.person && r.body.person.name === 'Marguerite Oyelaran', r.body.person);
  check('duplicate tags collapse', r.body.person && r.body.person.tags.length === 2, r.body.person);
  check('non-https link dropped', r.body.person && r.body.person.links.length === 2, r.body.person);
  check('consent recorded', r.body.person && r.body.person.consent_marketing === true, r.body.person);

  const evidence = sql(`SELECT consent_source FROM people WHERE id = '${personId}'`);
  check('consent evidence stored', evidence[0] && evidence[0].consent_source.length > 10, evidence);

  const stored = sql(`SELECT email_key, email FROM people WHERE id = '${personId}'`);
  check('email key is lowercased', stored[0].email_key === email.toLowerCase(), stored);

  const again = await api('/api/signup', {
    method: 'POST',
    body: JSON.stringify({ name: 'Someone Else', email, discipline_group: 'comms', region: 'Leeds' }),
  });
  check('second signup does not make a second card', again.status === 200 && again.body.outcome === 'check_email', again.body);
  const count = sql(`SELECT COUNT(*) AS n FROM people WHERE email_key = '${email.toLowerCase()}'`);
  check('still only one card for that address', Number(count[0].n) === 1, count);

  const invalid = await api('/api/signup', {
    method: 'POST',
    body: JSON.stringify({ name: '', email: 'nope', discipline_group: 'nope', region: '' }),
  });
  check('invalid signup is rejected', invalid.status === 400, invalid.body);
  check('invalid signup names the bad fields', invalid.body.error && invalid.body.error.errors, invalid.body);
}

console.log('\n== the card on the board ==');
{
  const r = await api('/api/board');
  const found = r.body.people.find(p => p.id === personId);
  check('new card appears on the board', Boolean(found), r.body.people.map(p => p.id));
  check('board never exposes an email', !JSON.stringify(r.body).includes('@example.com'), 'email leaked');
  check('group counts include it', r.body.counts.film >= 1, r.body.counts);

  const one = await api(`/api/person/${personId}`);
  check('person detail returns the card', one.status === 200 && one.body.person.id === personId, one.body);
  check('person detail has no email', !JSON.stringify(one.body).includes('@'), one.body);
}

console.log('\n== session and editing ==');
{
  const anon = await api('/api/me');
  check('me is 401 without a session', anon.status === 401, anon.body);

  const cookie = mintSession(personId);
  const me = await api('/api/me', { headers: { cookie } });
  check('me returns the card with a session', me.status === 200 && me.body.person.id === personId, me.body);
  check('me includes the owner email', me.body.person.email.toLowerCase() === email.toLowerCase(), me.body.person);

  const edit = await api('/api/me', {
    method: 'PATCH',
    headers: { cookie },
    body: JSON.stringify({ bio: 'Rewritten bio.', published: false }),
  });
  check('patch saves', edit.status === 200 && edit.body.person.bio === 'Rewritten bio.', edit.body);
  check('patch can hide the card', edit.body.person.published === false, edit.body.person);
  check('patch did not clear other fields', edit.body.person.role === 'Documentary director', edit.body.person);

  const hidden = await api('/api/board');
  check('hidden card leaves the board', !hidden.body.people.some(p => p.id === personId), hidden.body.people.map(p => p.id));

  const back = await api('/api/me', { method: 'PATCH', headers: { cookie }, body: JSON.stringify({ published: true }) });
  check('unhiding works', back.body.person.published === true, back.body.person);

  const badEdit = await api('/api/me', { method: 'PATCH', headers: { cookie }, body: JSON.stringify({ discipline_group: 'rubbish' }) });
  check('patch validates', badEdit.status === 400, badEdit.body);

  const otherCookie = 'dpc_session=completely-made-up-value-that-is-long-enough';
  const forged = await api('/api/me', { headers: { cookie: otherCookie } });
  check('a forged cookie is rejected', forged.status === 401, forged.body);
}

console.log('\n== magic link ==');
{
  // The plaintext link is only ever in the email, so the test plants a token
  // whose hash it knows and then exercises the real redirect path.
  const seed = await api('/api/signup', {
    method: 'POST',
    body: JSON.stringify({ name: 'Link Tester', email: `${unique()}@example.com`, discipline_group: 'comms', region: 'Leeds' }),
  });
  const linkPerson = seed.body.person.id;

  const secret = randomBytes(32).toString('base64url');
  const hash = createHash('sha256').update(secret).digest('hex');
  const expires = new Date(Date.now() + 1800000).toISOString();
  sql(`INSERT INTO auth_tokens (token_hash, kind, person_id, expires_at, created_at) VALUES ('${hash}', 'login', '${linkPerson}', '${expires}', '${new Date().toISOString()}')`);

  const first = await api(`/api/auth/${secret}`);
  check('magic link redirects', first.status === 302, first.status);
  check('magic link lands on my card', (first.headers.get('location') || '').endsWith('/#/mycard'), first.headers.get('location'));
  const setCookie = first.headers.get('set-cookie') || '';
  check('magic link sets a session cookie', setCookie.includes('dpc_session='), setCookie);
  check('cookie is HttpOnly', /HttpOnly/i.test(setCookie), setCookie);
  check('cookie is Secure', /Secure/i.test(setCookie), setCookie);
  check('cookie is SameSite=Lax', /SameSite=Lax/i.test(setCookie), setCookie);

  const cookieValue = setCookie.split(';')[0];
  const whoami = await api('/api/me', { headers: { cookie: cookieValue } });
  check('the cookie signs you in', whoami.status === 200 && whoami.body.person.id === linkPerson, whoami.body);

  const second = await api(`/api/auth/${secret}`);
  check('the link cannot be used twice', (second.headers.get('location') || '').includes('expired=1'), second.headers.get('location'));

  const expiredSecret = randomBytes(32).toString('base64url');
  const expiredHash = createHash('sha256').update(expiredSecret).digest('hex');
  sql(`INSERT INTO auth_tokens (token_hash, kind, person_id, expires_at, created_at) VALUES ('${expiredHash}', 'login', '${linkPerson}', '${new Date(Date.now() - 1000).toISOString()}', '${new Date().toISOString()}')`);
  const stale = await api(`/api/auth/${expiredSecret}`);
  check('an expired link is refused', (stale.headers.get('location') || '').includes('expired=1'), stale.headers.get('location'));

  const nonsense = await api('/api/auth/not-a-real-token-but-long-enough-to-pass');
  check('a made-up link is refused', (nonsense.headers.get('location') || '').includes('expired=1'), nonsense.headers.get('location'));

  const plaintext = sql(`SELECT COUNT(*) AS n FROM auth_tokens WHERE token_hash = '${secret}'`);
  check('the plaintext token is never stored', Number(plaintext[0].n) === 0, plaintext);

  await api('/api/logout', { method: 'POST', headers: { cookie: cookieValue } });
  const afterLogout = await api('/api/me', { headers: { cookie: cookieValue } });
  check('logout ends the session', afterLogout.status === 401, afterLogout.body);
}

console.log('\n== admin ==');
{
  const noAuth = await api('/api/admin/people');
  check('admin needs a token', noAuth.status === 403, noAuth.body);

  const wrong = await api('/api/admin/people', { headers: { authorization: 'Bearer wrong-token-here' } });
  check('wrong admin token rejected', wrong.status === 403, wrong.body);

  const status = await admin('/api/admin/status');
  check('status reports the tables', status.status === 200 && status.body.database.tables.includes('people'), status.body);
  // .dev.vars sets a dummy key so the rest of the flow runs; the real check
  // is that status reports what it finds rather than assuming.
  check('status reports email state', typeof status.body.email.configured === 'boolean', status.body.email);
  check('status reports turnstile unconfigured locally', status.body.turnstile.configured === false, status.body.turnstile);
  check('status says not ready for launch', status.body.ready_for_launch === false, status.body);

  const list = await admin('/api/admin/people');
  check('admin lists people', list.status === 200 && list.body.people.some(p => p.id === personId), list.body);

  const hold = await admin('/api/admin/people', { method: 'POST', body: JSON.stringify({ id: personId, action: 'hold', reason: 'checking' }) });
  check('admin can hold a card', hold.status === 200, hold.body);
  const afterHold = await api('/api/board');
  check('held card leaves the board', !afterHold.body.people.some(p => p.id === personId), afterHold.body.people.map(p => p.id));
  await admin('/api/admin/people', { method: 'POST', body: JSON.stringify({ id: personId, action: 'ok' }) });

  const csv = await admin('/api/admin/export');
  check('export is CSV', csv.headers.get('content-type').includes('text/csv'), csv.headers.get('content-type'));
  // The email column keeps the address exactly as it was typed; only
  // email_key is lowercased. Compare case-insensitively.
  check('export contains the card', String(csv.body).toLowerCase().includes(email.toLowerCase()), String(csv.body).slice(0, 300));
  check('export has a header row', String(csv.body).includes('consent_marketing'), String(csv.body).slice(0, 200));
}

console.log('\n== relayed contact ==');
{
  const short = await api('/api/intro', {
    method: 'POST',
    body: JSON.stringify({ to: personId, from_name: 'Callum Ferreira', from_email: 'callum@example.com', message: 'hi' }),
  });
  check('a one-word message is rejected', short.status === 400, short.body);

  const anon = await api('/api/intro', {
    method: 'POST',
    body: JSON.stringify({ to: personId, message: 'I am forming a team for the 2027 prize and need a director.' }),
  });
  check('intro needs a name and address', anon.status === 400, anon.body);
}

console.log('\n== erasure ==');
{
  const cookie = mintSession(personId);
  const gone = await api('/api/me', { method: 'DELETE', headers: { cookie } });
  check('delete succeeds', gone.status === 200, gone.body);

  const row = sql(`SELECT name, email, bio, deleted_at FROM people WHERE id = '${personId}'`);
  check('personal fields are overwritten', row[0].name === 'Removed' && row[0].email === '' && row[0].bio === '', row);
  check('row is marked deleted', Boolean(row[0].deleted_at), row);

  const sessions = sql(`SELECT COUNT(*) AS n FROM sessions WHERE person_id = '${personId}'`);
  check('sessions are destroyed', Number(sessions[0].n) === 0, sessions);

  const tokens = sql(`SELECT COUNT(*) AS n FROM auth_tokens WHERE person_id = '${personId}'`);
  check('outstanding links are destroyed', Number(tokens[0].n) === 0, tokens);

  const board = await api('/api/board');
  check('deleted card is off the board', !board.body.people.some(p => p.id === personId), board.body.people.map(p => p.id));

  const reuse = await api('/api/signup', {
    method: 'POST',
    body: JSON.stringify({ name: 'New Person', email, discipline_group: 'film', region: 'London' }),
  });
  check('the address can be used again after erasure', reuse.status === 201, reuse.body);
}

console.log(`\n${passed} passed, ${failures.length} failed\n`);
if (failures.length) {
  for (const f of failures) console.log(`FAILED: ${f.name}`);
  process.exit(1);
}
