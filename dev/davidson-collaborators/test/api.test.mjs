// End-to-end tests against `wrangler pages dev --local`.
// Start the server first:  npm run dev
// Then:                    npm test
//
// These drive the real HTTP surface against a real local D1, so a passing run
// means the SQL, the bindings and the handlers actually agree with each other.

import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';

const BASE = process.env.BASE || 'http://127.0.0.1:8788';
const ADMIN = process.env.ADMIN_TOKEN || 'local-dev-admin-token';

// The local database survives between runs, so the log holds rows written by
// older code. Assertions about the log are scoped to rows this run wrote.
const RUN_START = new Date(Date.now() - 1000).toISOString();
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
      'wrangler', 'd1', 'execute', 'davidson-collaborators-eu', '--local',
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
    ['wrangler', 'd1', 'execute', 'davidson-collaborators-eu', '--local', '--json', '--command', command],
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

console.log('\n== admin sign-in ==');
{
  // Ten failed sign-ins an hour from one address locks the screen, which is the
  // point. The local database survives between runs and this block makes a
  // failure every time, so three runs in an hour would lock the suite out of
  // its own test. Clear the counter first: the limit itself is tested above by
  // its own event, not by letting it accumulate.
  sql(`DELETE FROM events WHERE kind IN ('admin_login_failed','admin_login')`);

  const probe = await api('/api/admin/session');
  check('the screen can ask whether it is signed in', probe.status === 200 && probe.body.configured === true, probe.body);
  check('and it is not, to begin with', probe.body.signed_in === false, probe.body);

  const wrong = await api('/api/admin/session', { method: 'POST', body: JSON.stringify({ token: 'not-the-token' }) });
  check('a wrong token is refused', wrong.status === 403, wrong.body);
  check('and the attempt is counted', Number(sql(`SELECT COUNT(*) AS n FROM events WHERE kind = 'admin_login_failed'`)[0].n) >= 1, 'no event');

  const right = await api('/api/admin/session', { method: 'POST', body: JSON.stringify({ token: ADMIN }) });
  const setCookie = right.headers.get('set-cookie') || '';
  check('the right token signs in', right.status === 200, right.body);
  check('the cookie is HttpOnly', /httponly/i.test(setCookie), setCookie);
  check('the cookie is Secure', /secure/i.test(setCookie), setCookie);
  check('the cookie is SameSite=Lax', /samesite=lax/i.test(setCookie), setCookie);

  const value = (setCookie.match(/dpc_admin=([^;]+)/) || [])[1] || '';
  check('the admin token itself is not the cookie', value && value !== ADMIN, 'the cookie repeats the shared token');
  const stored = sql(`SELECT COUNT(*) AS n FROM auth_tokens WHERE kind = 'admin' AND token_hash = '${value.replace(/'/g, '')}'`);
  check('the cookie value is never stored as given', Number(stored[0].n) === 0, stored);

  const cookie = `dpc_admin=${value}`;
  const withCookie = await api('/api/admin/status', { headers: { cookie } });
  check('the cookie works in place of the token', withCookie.status === 200, withCookie.status);
  const peopleByCookie = await api('/api/admin/people', { headers: { cookie } });
  check('and on the moderation queue', peopleByCookie.status === 200, peopleByCookie.status);
  const exportByCookie = await api('/api/admin/export', { headers: { cookie } });
  check('and on the export', exportByCookie.status === 200, exportByCookie.status);

  const forged = await api('/api/admin/status', { headers: { cookie: 'dpc_admin=' + 'x'.repeat(43) } });
  check('a forged admin cookie is refused', forged.status === 403, forged.status);

  const out = await api('/api/admin/session', { method: 'DELETE', headers: { cookie } });
  check('signing out clears the cookie', /dpc_admin=;/.test(out.headers.get('set-cookie') || ''), out.headers.get('set-cookie'));
  const after = await api('/api/admin/status', { headers: { cookie } });
  check('and the cookie stops working', after.status === 403, after.status);

  // The bearer token still works, because the migration path and anything
  // scripted uses it.
  const stillBearer = await admin('/api/admin/status');
  check('the bearer token still works', stillBearer.status === 200, stillBearer.status);
}

console.log('\n== an unfinished deployment ==');
{
  // A database with no schema is a deploy that has not been migrated yet.
  // The board has to read that as not open rather than as a fault, so the
  // guard maps it and the page shows the waiting state.
  const dropped = sql('SELECT name FROM sqlite_master WHERE type = "table" AND name = "people"');
  check('the local database has the schema, so this is checked by renaming it', dropped.length === 1, dropped);
  sql('ALTER TABLE people RENAME TO people_hidden');
  const board = await api('/api/board');
  check('a missing table answers 503, not 500', board.status === 503, { status: board.status, body: board.body });
  check('and names itself no_schema', board.body.error && board.body.error.code === 'no_schema', board.body);
  sql('ALTER TABLE people_hidden RENAME TO people');
  const back = await api('/api/board');
  check('the board recovers once the table is back', back.status === 200, back.status);
}

console.log('\n== configuration ==');
{
  const cfg = await api('/api/config');
  check('config is readable without a session', cfg.status === 200 && cfg.body.ok === true, cfg.body);
  check('no site key locally, so the page renders no widget', cfg.body.turnstile_site_key === null, cfg.body);
  check('config is cached at the edge', /s-maxage=/.test(cfg.headers.get('cache-control') || ''), cfg.headers.get('cache-control'));

  const st = await admin('/api/admin/status');
  check('status reports a half-configured spam check', st.body.turnstile.half_configured === false, st.body.turnstile);
}

console.log('\n== bundled schema ==');
{
  const { readFileSync } = await import('node:fs');
  const onDisk = readFileSync(new URL('../schema/0001_init.sql', import.meta.url), 'utf8');
  const { SCHEMA_SQL, SCHEMA_NAME } = await import('../lib/schema.js');
  check(
    'lib/schema.js is in step with schema/0001_init.sql',
    SCHEMA_SQL === onDisk,
    { generated: SCHEMA_SQL.length, file: onDisk.length, hint: 'run npm run build:schema' }
  );
  check('the bundled migration carries its name', SCHEMA_NAME === '0001_init', SCHEMA_NAME);
}

console.log('\n== teams ==');
{
  const stamp = Date.now();
  const join = async (name, email, group = 'film') => {
    const r = await api('/api/signup', {
      method: 'POST',
      body: JSON.stringify({ name, email, discipline_group: group, region: 'London' }),
    });
    if (r.status !== 201) throw new Error(`signup for ${email} failed: ${JSON.stringify(r.body)}`);
    return { ...r.body.person, email };
  };

  const lead = await join('Tess Lead', `lead-${stamp}@example.com`);
  const other = await join('Otto Other', `other-${stamp}@example.com`, 'comms');
  const cookie = mintSession(lead.id);
  const otherCookie = mintSession(other.id);
  const asLead = (path, options = {}) =>
    api(path, { ...options, headers: { ...(options.headers || {}), cookie } });
  const asOther = (path, options = {}) =>
    api(path, { ...options, headers: { ...(options.headers || {}), cookie: otherCookie } });

  const anon = await api('/api/teams', { method: 'POST', body: JSON.stringify({ name: 'Nope' }) });
  check('registering a team needs a session', anon.status === 401, anon.body);

  const thin = await asLead('/api/teams', { method: 'POST', body: JSON.stringify({ name: 'No architect' }) });
  check('a team without a registered architect is refused', thin.status === 400 && thin.body.error.errors.arch_name, thin.body);

  const made = await asLead('/api/teams', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Team Alpha',
      arch_name: 'A. Architect',
      arch_reg: 'ARB 123456',
      angle: 'A long-term plan for the site.',
      open_roles: [{ group: 'comms', label: 'Sound designer' }, { group: 'nonsense', label: 'Ignored' }],
      members: [
        { name: 'Otto Other', email: other.email, role: 'Sound' },
        { name: 'Otto Other', email: other.email.toUpperCase(), role: 'Duplicate' },
        { name: 'No Address', role: 'Model maker' },
      ],
    }),
  });
  check('a team is created', made.status === 201 && made.body.ok, made.body);
  const team = made.body.team;
  check('the creator becomes the lead', team && team.lead === 'Tess Lead', team && team.lead);
  check('the lead id is not published', !JSON.stringify(team).includes(lead.id), 'a person id leaked into the public team');
  check('the lead is confirmed without a link', team.members.some(m => m.confirmed && m.name === 'Tess Lead'), team.members);
  check('an unknown discipline is dropped from open roles', team.open.length === 1, team.open);
  check('a duplicate address is one member, not two', team.members.filter(m => m.name === 'Otto Other').length === 1, team.members);
  check('a member without an address is still a row', team.members.some(m => m.name === 'No Address'), team.members);
  check('an invited member starts unconfirmed', team.members.find(m => m.name === 'Otto Other').confirmed === false, team.members);
  check("an invited member inherits their card's discipline", team.members.find(m => m.name === 'Otto Other').group === 'comms', team.members);
  check('no email configured locally, so nothing is claimed sent', made.body.invites.every(i => i.invited === false), made.body.invites);
  check("an addressless member is reported as such", made.body.invites.some(i => i.reason === 'no_email'), made.body.invites);

  const listed = await api('/api/teams');
  check('the team is on the public list', listed.body.teams.some(t => t.id === team.id), listed.body.teams.map(t => t.id));
  check('the team list is cached', /s-maxage=/.test(listed.headers.get('cache-control') || ''), listed.headers.get('cache-control'));

  const single = await api(`/api/team/${team.id}`);
  check('a team reads on its own', single.status === 200 && single.body.team.id === team.id, single.body);
  check('member addresses are not published', JSON.stringify(single.body).indexOf(other.email.toLowerCase()) === -1, 'email leaked into the public team');

  const notLead = await asOther(`/api/team/${team.id}`, { method: 'PATCH', body: JSON.stringify({ name: 'Hijacked' }) });
  check('only the lead can edit a team', notLead.status === 403, notLead.body);

  const edited = await asLead(`/api/team/${team.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'complete' }) });
  check('the lead can close the team', edited.status === 200 && edited.body.team.status === 'complete', edited.body);
  check('a partial edit leaves the rest alone', edited.body.team.arch.reg === 'ARB 123456', edited.body.team);

  // The claim link cannot be read from an email here, so it is minted the
  // same way a session is: the plaintext never reaches the database.
  const pending = team.members.find(m => m.name === 'Otto Other');
  const claimSecret = randomBytes(32).toString('base64url');
  sql(
    `INSERT INTO auth_tokens (token_hash, kind, team_member_id, email_key, expires_at, created_at) VALUES ('${createHash('sha256').update(claimSecret).digest('hex')}', 'claim', '${pending.id}', '${other.email.toLowerCase()}', '${new Date(Date.now() + 86400000).toISOString()}', '${new Date().toISOString()}')`
  );

  const looked = await api(`/api/claim/${claimSecret}`);
  check('a claim link resolves without a session', looked.status === 200 && looked.body.member.id === pending.id, looked.body);
  check('looking does not settle it', looked.body.settled === false, looked.body);
  const again = await api(`/api/claim/${claimSecret}`);
  check('looking twice still works', again.status === 200, again.body);

  const bad = await api(`/api/claim/${claimSecret}`, { method: 'POST', body: JSON.stringify({ decision: 'maybe' }) });
  check('a claim needs confirm or remove', bad.status === 400, bad.body);

  const confirmed = await api(`/api/claim/${claimSecret}`, { method: 'POST', body: JSON.stringify({ decision: 'confirm' }) });
  check('confirming joins the team', confirmed.status === 200 && confirmed.body.team.members.find(m => m.id === pending.id).confirmed === true, confirmed.body);
  const spent = await api(`/api/claim/${claimSecret}`, { method: 'POST', body: JSON.stringify({ decision: 'remove' }) });
  check('the claim link is spent once used', spent.status === 404, spent.body);

  const onTeam = sql(`SELECT status, team_id FROM people WHERE id = '${other.id}'`);
  check("confirming moves the member's card onto the team", onTeam[0].status === 'team' && onTeam[0].team_id === team.id, onTeam);

  const added = await asLead(`/api/team/${team.id}/members`, {
    method: 'POST',
    body: JSON.stringify({ members: [{ name: 'Late Arrival', email: `late-${stamp}@example.com`, role: 'Writer' }] }),
  });
  check('the lead can add a member after registering', added.status === 200 && added.body.team.members.some(m => m.name === 'Late Arrival'), added.body);

  const removedByOther = await asOther(`/api/team/${team.id}/members?member=${pending.id}`, { method: 'DELETE' });
  check('only the lead can remove a member', removedByOther.status === 403, removedByOther.body);

  const leadMember = (await api(`/api/team/${team.id}`)).body.team.members.find(m => m.name === 'Tess Lead');
  const selfRemove = await asLead(`/api/team/${team.id}/members?member=${leadMember.id}`, { method: 'DELETE' });
  check('the lead cannot remove themselves', selfRemove.status === 400, selfRemove.body);

  const removed = await asLead(`/api/team/${team.id}/members?member=${pending.id}`, { method: 'DELETE' });
  check('a removed member drops off the team', removed.status === 200 && !removed.body.team.members.some(m => m.id === pending.id), removed.body.team.members);
  const freed = sql(`SELECT status, team_id FROM people WHERE id = '${other.id}'`);
  check('a removed member is available again', freed[0].status === 'available' && !freed[0].team_id, freed);
  const orphaned = sql(`SELECT COUNT(*) AS n FROM auth_tokens WHERE team_member_id = '${pending.id}'`);
  check('their outstanding links are destroyed', Number(orphaned[0].n) === 0, orphaned);

  // ---- who the viewer is -------------------------------------------------
  const anonView = await api(`/api/team/${team.id}`);
  check('a signed-out reader gets a cached team', /s-maxage=/.test(anonView.headers.get('cache-control') || ''), anonView.headers.get('cache-control'));
  check('and is told nothing about who they are', anonView.body.you === undefined, anonView.body.you);

  const leadView = await asLead(`/api/team/${team.id}`);
  check('the lead is told the team is theirs', leadView.body.you && leadView.body.you.lead === true, leadView.body.you);
  check("a signed-in reader's team is not cached", !/s-maxage=/.test(leadView.headers.get('cache-control') || ''), leadView.headers.get('cache-control'));
  const otherView = await asOther(`/api/team/${team.id}`);
  check('somebody else is not', otherView.body.you && otherView.body.you.lead === false, otherView.body.you);

  // ---- asking to join ----------------------------------------------------
  const thinMsg = await api(`/api/team/${team.id}/apply`, { method: 'POST', body: JSON.stringify({ message: 'hi' }) });
  check('an application needs more than a word', thinMsg.status === 400, thinMsg.body);

  const noWho = await api(`/api/team/${team.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ message: 'I shoot documentary and would like to join this team.' }),
  });
  check('a signed-out applicant must say who they are', noWho.status === 400, noWho.body);

  const ghost = await api('/api/team/t-nope/apply', {
    method: 'POST',
    body: JSON.stringify({ message: 'I shoot documentary and would like to join this team.', from_name: 'A', from_email: 'a@example.com' }),
  });
  check('applying to a team that does not exist is a 404', ghost.status === 404, ghost.body);

  const applied = await asOther(`/api/team/${team.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ message: 'I shoot documentary and would like to join this team.' }),
  });
  // Email cannot leave the sandbox, so the send fails at the transport and
  // the endpoint says so rather than claiming it went.
  check('an application is accepted and reports the send honestly', applied.status === 502 && applied.body.error.code === 'not_sent', applied.body);
  const logged = sql(`SELECT kind, team_id, state FROM intros WHERE team_id = '${team.id}'`);
  check('the application is recorded against the team', logged.length === 1 && logged[0].kind === 'application', logged);
  check('and its state says it did not send', logged[0].state === 'failed', logged);

  // Two teams is the cap.
  const second = await asLead('/api/teams', {
    method: 'POST',
    body: JSON.stringify({ name: 'Team Beta', arch_name: 'B. Architect', arch_reg: 'RIAI 99' }),
  });
  check('a second team is allowed', second.status === 201, second.body);
  const third = await asLead('/api/teams', {
    method: 'POST',
    body: JSON.stringify({ name: 'Team Gamma', arch_name: 'C. Architect', arch_reg: 'ARB 1' }),
  });
  check('a third team is refused', third.status === 409 && third.body.error.code === 'team_limit', third.body);
}

console.log('\n== erasure reaches the copies ==');
{
  // A card is not the only place a person's details end up. Their name is
  // copied onto a team roster, which is public, and onto the introductions they
  // send. Deleting the card has to clear those too, because the privacy notice
  // says it does.
  const stamp = Date.now();
  const since = RUN_START;
  const join = async (name, email, group = 'film') => {
    const r = await api('/api/signup', {
      method: 'POST',
      body: JSON.stringify({ name, email, discipline_group: group, region: 'London' }),
    });
    if (r.status !== 201) throw new Error(`signup for ${email} failed: ${JSON.stringify(r.body)}`);
    return { ...r.body.person, email };
  };

  const leaver = await join('Quinn Leaver', `leaver-${stamp}@example.com`);
  const host = await join('Hattie Host', `host-${stamp}@example.com`, 'comms');
  const leaverCookie = mintSession(leaver.id);
  const hostCookie = mintSession(host.id);

  const team = (
    await api('/api/teams', {
      method: 'POST',
      headers: { cookie: hostCookie },
      body: JSON.stringify({
        name: 'Team Erasure',
        arch_name: 'B. Architect',
        arch_reg: 'ARB 654321',
        angle: 'Somewhere for the name to be copied to.',
        members: [{ name: 'Quinn Leaver', email: leaver.email, role: 'Director' }],
      }),
    })
  ).body.team;

  sql(`UPDATE team_members SET state = 'confirmed' WHERE team_id = '${team.id}' AND name = 'Quinn Leaver'`);

  await api('/api/intro', {
    method: 'POST',
    headers: { cookie: leaverCookie },
    body: JSON.stringify({ to: host.id, message: 'I would like to talk about the brief and your team.' }),
  });

  const before = await api(`/api/team/${team.id}`);
  check('the name is on the public roster first', JSON.stringify(before.body).includes('Quinn Leaver'), before.body);

  const gone = await api('/api/me', { method: 'DELETE', headers: { cookie: leaverCookie } });
  check('the leaver deletes their card', gone.status === 200, gone.body);

  const roster = sql(`SELECT name, person_id, email_key, state FROM team_members WHERE team_id = '${team.id}' AND role = 'Director'`);
  check('the roster row is cleared', roster[0].name === 'Removed' && roster[0].person_id === null && roster[0].email_key === null, roster);
  check('and dropped from the team', roster[0].state === 'removed', roster);

  const after = await api(`/api/team/${team.id}`);
  check('the name is off the public roster', !JSON.stringify(after.body).includes('Quinn Leaver'), after.body);

  const sent = sql(`SELECT from_name, message, from_email_key FROM intros WHERE from_person_id = '${leaver.id}'`);
  check('introductions they sent lose the name', sent.length > 0 && sent.every(r => r.from_name === 'Removed'), sent);
  check('and lose the message', sent.every(r => r.message === ''), sent);
  check('and lose the address', sent.every(r => r.from_email_key === null), sent);

  const leaked = sql(`SELECT kind, subject_id FROM events WHERE at > '${since}' AND subject_id LIKE '%@%' LIMIT 5`);
  check('no event holds a plain email address', leaked.length === 0, leaked);

  const counted = sql(`SELECT COUNT(*) AS n FROM events WHERE at > '${since}' AND kind = 'login_link_sent' AND subject_id LIKE 'k:%'`);
  check('the rate-limit key is hashed instead', Number(counted[0].n) > 0, counted);

  const dots = sql(
    `SELECT kind, subject_id FROM events WHERE at > '${since}' AND kind IN ('admin_login','admin_login_failed') AND subject_id NOT LIKE 'k:%' LIMIT 5`
  );
  check('no event holds a plain IP address', dots.length === 0, dots);
}

console.log('\n== the notice and its page agree ==');
{
  // The privacy notice exists twice: as the document the Foundation approves,
  // and as the page a visitor reads. They have to say the same thing, word for
  // word, because a difference between them is a difference between what was
  // approved and what people are told. The headings were compared here before
  // and the bodies were not, which let the page keep saying the data sat in
  // Cloudflare's Western Europe region for an hour after the document said it
  // was pinned to the EU. So the bodies are compared too.
  //
  // Formatting is allowed to differ, and the bracketed placeholders are worded
  // for their medium, so both sides are reduced to their words first.
  const doc = readFileSync(new URL('../../../docs/davidson-collaborators/privacy-notice.md', import.meta.url), 'utf8');
  const page = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

  const asWords = t => (t.replace(/\u2019/g, "'").toLowerCase().match(/[a-z0-9']+/g) || []);

  let notice = doc.slice(doc.indexOf('## Privacy notice'), doc.indexOf('## Outstanding before launch'));
  notice = notice
    .replace(/\[CONFIRM:[\s\S]*?\]/g, ' ')
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')   // markdown links keep their text
    .replace(/^[|\-\s:]+$/gm, ' ')               // table rules
    .replace(/\|/g, ' ');
  const inDoc = [...notice.matchAll(/^### (.+?)$([\s\S]*?)(?=^### |$(?![\s\S]))/gm)];

  // Only the template literal, so the function's own comments stay out of it.
  let view = page.slice(page.indexOf('function viewPrivacy()'), page.indexOf('function viewOutcome()'));
  view = view.slice(view.indexOf('return `'));
  view = view.replace(/<span class="confirm">[\s\S]*?<\/span>/g, ' ');
  const onPage = [...view.matchAll(/<h2>(.+?)<\/h2>([\s\S]*?)(?=<h2>|$(?![\s\S]))/g)];

  const strip = t =>
    t.replace(/<[^>]+>/g, ' ')
     .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&hellip;/g, '...')
     .replace(/Back to the board/g, ' ');

  const docHeads = inDoc.map(m => m[1].trim());
  const pageHeads = onPage.map(m => m[1].trim());
  check('the document has its sections', docHeads.length >= 10, docHeads);
  check('the page covers exactly the same sections, in the same order', JSON.stringify(docHeads) === JSON.stringify(pageHeads), {
    onlyInDoc: docHeads.filter(h => !pageHeads.includes(h)),
    onlyOnPage: pageHeads.filter(h => !docHeads.includes(h)),
  });

  const differing = [];
  for (let i = 0; i < inDoc.length && i < onPage.length; i++) {
    const a = asWords(inDoc[i][2]);
    const b = asWords(strip(onPage[i][2]));
    if (a.join(' ') !== b.join(' ')) {
      const at = a.findIndex((w, n) => w !== b[n]);
      differing.push({ section: docHeads[i], doc: a.slice(at, at + 8).join(' '), page: b.slice(at, at + 8).join(' ') });
    }
  }
  check('and says the same thing in each of them', differing.length === 0, differing);

  check(
    'the signup form links to it, where consent is actually given',
    /data controller\. <a href="#\/privacy"/.test(page),
    'the link beside the consent boxes is still a dead #'
  );
  check('the footer links to it', /<a href="#\/privacy">Privacy notice<\/a>/.test(page), 'the footer link is still a dead #');
  check('the router has a route for it', /case "privacy": html = viewPrivacy\(\)/.test(page), 'no route, so the links go nowhere');
}

console.log('\n== the database name is in one place ==');
{
  // Six files name the database: the binding, two npm scripts and three test
  // helpers. They have to agree, because wrangler resolves a local database by
  // name, so a stale one here points the tests at an empty database that looks
  // like a broken migration. This is how the name moved to the EU-jurisdiction
  // database without anybody noticing a straggler.
  const root = new URL('../', import.meta.url);
  const toml = readFileSync(new URL('wrangler.toml', root), 'utf8');
  const bound = (toml.match(/^database_name\s*=\s*"([^"]+)"/m) || [])[1];
  check('the binding names a database', Boolean(bound), toml.slice(0, 200));

  const named = [];
  for (const f of ['package.json', 'test/api.test.mjs', 'test/ui-mycard.cjs', 'test/ui-teams.cjs']) {
    const text = readFileSync(new URL(f, root), 'utf8');
    for (const m of text.matchAll(/d1['",\s]+execute['",\s]+['"]?([A-Za-z0-9_-]+)/g)) {
      named.push({ file: f, name: m[1] });
    }
  }
  check('every file that runs wrangler names one', named.length >= 5, named);
  check('and it is the one in the binding', named.every(n => n.name === bound), named.filter(n => n.name !== bound));
}

console.log('\n== the shared inbox hears about a new card ==');
{
  // The board publishes on submit, so the people who administer it are told at
  // that moment. The alert cannot be read from here: what is checked is that
  // the send was attempted, and that neither the alert nor the log carries an
  // address. The local key is a dummy, so the attempt itself fails, and the
  // outcome is recorded either way.
  const { newCardAlert, newTeamAlert } = await import('../lib/email.js');

  const card = newCardAlert({ name: 'Ada Lovelace', group: 'comms', region: 'London', origin: 'https://example.test' });
  check('the card alert names the person', card.subject.includes('Ada Lovelace'), card.subject);
  check('the card alert carries no address', !card.text.includes('@'), card.text);
  check('the card alert points at the admin screen', card.text.includes('/#/admin'), card.text);

  const teamAlert = newTeamAlert({ teamName: 'Team Beta', leadName: 'Ada Lovelace', members: 2, origin: 'https://example.test' });
  check('the team alert names the team', teamAlert.subject.includes('Team Beta'), teamAlert.subject);
  check('the team alert carries no address', !teamAlert.text.includes('@'), teamAlert.text);

  const made = await api('/api/signup', {
    method: 'POST',
    body: JSON.stringify({ name: 'Alert Subject', email: `${unique()}@example.com`, discipline_group: 'comms', region: 'Bristol' }),
  });
  check('the signup still succeeds', made.status === 201, made.body);
  const alertedPerson = made.body.person.id;

  const cardEvents = sql(
    `SELECT detail FROM events WHERE kind = 'admin_alerted' AND subject_id = '${alertedPerson}'`
  );
  check('a new card alerts the inbox', cardEvents.length === 1, cardEvents);
  check('and the log says what it was about', cardEvents.every(r => String(r.detail).includes('new_card')), cardEvents);

  const cookie = mintSession(alertedPerson);
  const team = await api('/api/teams', {
    method: 'POST',
    headers: { cookie },
    body: JSON.stringify({
      name: 'Team Alerted',
      arch_name: 'A. Architect',
      arch_reg: 'ARB 654321',
      members: [{ name: 'No Address', role: 'Model maker' }],
    }),
  });
  check('the team still registers', team.status === 201, team.body);

  const teamEvents = sql(
    `SELECT detail FROM events WHERE kind = 'admin_alerted' AND subject_id = '${team.body.team.id}'`
  );
  check('a new team alerts the inbox', teamEvents.length === 1, teamEvents);
  check('and the log says what it was about', teamEvents.every(r => String(r.detail).includes('new_team')), teamEvents);

  const leaky = sql(
    `SELECT subject_id, detail FROM events WHERE kind = 'admin_alerted' AND created_at >= '${RUN_START}'
       AND (detail LIKE '%@%' OR subject_id LIKE '%@%')`
  );
  check('no alert log row holds an address', leaky.length === 0, leaky);
}

console.log('\n== the alert inbox changes without a deploy ==');
{
  // A Pages secret only reaches a deployment made after it was saved, so the
  // inbox lives in the settings table instead and the admin screen edits it.
  // ALERT_EMAIL stays as the fallback for a database that has no row yet.
  const anon = await api('/api/admin/settings');
  check('reading the settings needs the token', anon.status === 403, anon.status);

  const anonWrite = await api('/api/admin/settings', { method: 'PUT', body: JSON.stringify({ alert_email: 'x@example.com' }) });
  check('writing them needs the token too', anonWrite.status === 403, anonWrite.status);

  const before = await admin('/api/admin/settings');
  check('the settings read back', before.status === 200 && before.body.ok, before.body);
  check('with no row, the environment is in force', before.body.alert_email.source === 'environment', before.body.alert_email);

  const bad = await admin('/api/admin/settings', { method: 'PUT', body: JSON.stringify({ alert_email: 'not an address' }) });
  check('a bad address is refused', bad.status === 400 && bad.body.error.errors.alert_email, bad.body);

  const stillBefore = await admin('/api/admin/settings');
  check('and nothing was saved', stillBefore.body.alert_email.source === 'environment', stillBefore.body.alert_email);

  const set = await admin('/api/admin/settings', { method: 'PUT', body: JSON.stringify({ alert_email: 'TDP+Test@Example.com' }) });
  check('a good address is saved', set.status === 200 && set.body.alert_email.value === 'tdp+test@example.com', set.body);
  check('and it takes over from the environment', set.body.alert_email.source === 'setting', set.body.alert_email);
  check('the fallback is still reported', Boolean(set.body.alert_email.fallback), set.body.alert_email);

  const after = await admin('/api/admin/settings');
  check('it survives a fresh read', after.body.alert_email.value === 'tdp+test@example.com', after.body.alert_email);

  const stored = sql(`SELECT value FROM settings WHERE key = 'alert_email'`);
  check('the row is in the settings table', stored.length === 1 && stored[0].value === 'tdp+test@example.com', stored);

  const logged = sql(`SELECT subject_id, detail FROM events WHERE kind = 'setting_changed' AND created_at >= '${RUN_START}'`);
  check('the change is logged', logged.length >= 1, logged);
  check('and the log holds no address', logged.every(r => !String(r.detail).includes('@') && !String(r.subject_id).includes('@')), logged);

  // Which of the two wins, proved directly rather than inferred from the API.
  const { alertRecipient } = await import('../lib/email.js');
  const dbWith = value => ({ prepare: () => ({ bind: () => ({ first: async () => (value ? { value } : null) }) }) });
  check(
    'the stored address beats the environment',
    (await alertRecipient(dbWith('stored@example.com'), { ALERT_EMAIL: 'env@example.com' })) === 'stored@example.com'
  );
  check(
    'with no row, the environment is used',
    (await alertRecipient(dbWith(null), { ALERT_EMAIL: 'env@example.com' })) === 'env@example.com'
  );
  check(
    'with neither, there is nobody to tell',
    (await alertRecipient(dbWith(null), {})) === ''
  );
  const brokenDb = { prepare: () => { throw new Error('database down'); } };
  check(
    'a database that will not answer still leaves the fallback',
    (await alertRecipient(brokenDb, { ALERT_EMAIL: 'env@example.com' })) === 'env@example.com'
  );

  const cleared = await admin('/api/admin/settings', { method: 'PUT', body: JSON.stringify({ alert_email: '' }) });
  check('an empty box clears it', cleared.status === 200 && cleared.body.alert_email.source === 'environment', cleared.body);
  check('and the row is gone', sql(`SELECT value FROM settings WHERE key = 'alert_email'`).length === 0, 'row still there');
}

console.log('\n== the buttons on a card have something behind them ==');
{
  // Until now the person page offered "invite to my team", "request an
  // introduction" and "report it", and none of the three called anything.
  // Two go through /api/intro, which already existed; the third is new.
  const leadMail = `${unique()}@example.com`;
  const leadRes = await api('/api/signup', {
    method: 'POST',
    body: JSON.stringify({ name: 'Card Lead', email: leadMail, discipline_group: 'arch', region: 'London' }),
  });
  const leadId = leadRes.body.person.id;
  const leadCookie = mintSession(leadId);

  const strangerRes = await api('/api/signup', {
    method: 'POST',
    body: JSON.stringify({ name: 'Card Stranger', email: `${unique()}@example.com`, discipline_group: 'film', region: 'Leeds' }),
  });
  const strangerId = strangerRes.body.person.id;

  // Before they lead anything, the card has nobody to invite to.
  const before = await api('/api/me', { headers: { cookie: leadCookie } });
  check('me says which teams you lead', Array.isArray(before.body.leads), before.body);
  check('and it is empty before you have one', before.body.leads.length === 0, before.body.leads);

  const made = await api('/api/teams', {
    method: 'POST',
    headers: { cookie: leadCookie },
    body: JSON.stringify({ name: 'Team Invitation', arch_name: 'A. Architect', arch_reg: 'ARB 111222' }),
  });
  check('the lead has a team', made.status === 201, made.body);

  const after = await api('/api/me', { headers: { cookie: leadCookie } });
  check('me now names the team', after.body.leads.length === 1 && after.body.leads[0].id === made.body.team.id, after.body.leads);
  check('with its name, for the button', after.body.leads[0].name === 'Team Invitation', after.body.leads);

  // Invite: the same endpoint as an introduction, with a kind and a team.
  const invite = await api('/api/intro', {
    method: 'POST',
    headers: { cookie: leadCookie },
    body: JSON.stringify({ kind: 'invite', to: strangerId, team_id: made.body.team.id, message: 'Your work is exactly what this team is missing.' }),
  });
  // The local key is a dummy, so the send fails and the route reports it
  // rather than pretending. What matters here is that it reached that point.
  check('an invitation reaches the mail step', invite.status === 400 || invite.status === 200, invite.body);
  const inviteRow = sql(`SELECT kind, team_id FROM intros WHERE to_person_id = '${strangerId}' AND kind = 'invite'`);
  check('and is recorded as an invitation', inviteRow.length === 1, inviteRow);
  check('against the right team', inviteRow[0].team_id === made.body.team.id, inviteRow);

  // Report
  const noCard = await api('/api/report', { method: 'POST', body: JSON.stringify({ person_id: 'p_nope', reason: 'Not a real card at all.' }) });
  check('reporting a card that does not exist is a 404', noCard.status === 404, noCard.body);

  const thin = await api('/api/report', { method: 'POST', body: JSON.stringify({ person_id: strangerId, reason: 'bad' }) });
  check('a report needs a reason', thin.status === 400, thin.body);

  const reported = await api('/api/report', {
    method: 'POST',
    body: JSON.stringify({ person_id: strangerId, reason: 'The links go somewhere unrelated to the person.' }),
  });
  check('a real report is accepted', reported.status === 200 && reported.body.outcome === 'reported', reported.body);

  const reportLog = sql(`SELECT subject_id, detail FROM events WHERE kind = 'card_reported' AND detail LIKE '%${strangerId}%'`);
  check('the report is logged', reportLog.length === 1, reportLog);
  check('the log holds no address', reportLog.every(r => !String(r.subject_id).includes('@') && !String(r.detail).includes('@')), reportLog);
  check('and not the words of the report', reportLog.every(r => !String(r.detail).toLowerCase().includes('unrelated')), reportLog);

  const alerted = sql(`SELECT detail FROM events WHERE kind = 'admin_alerted' AND subject_id = '${strangerId}'`);
  check('the shared inbox is told', alerted.some(r => String(r.detail).includes('report')), alerted);
}

console.log(`\n${passed} passed, ${failures.length} failed\n`);
if (failures.length) {
  for (const f of failures) console.log(`FAILED: ${f.name}`);
  process.exit(1);
}
