// The hostnames this box answers to, and the one thing that must be true of
// every one of them: it can renew its certificate.
//
// This exists because of how the two halves interact. update.sh copies
// nginx/platform.conf over /etc/nginx/sites-available on every deploy, so a
// certificate setup that depends on certbot having edited that file is undone
// by the next deploy. The webroot method removes the dependency, but only if
// every port-80 server block actually serves /.well-known/acme-challenge/ —
// and nginx matches locations inside a server block, not across them, so the
// location has to be repeated in each one. Miss it on a new host and nothing
// breaks for 60 days; then that host's certificate silently fails to renew.
//
// A missing renewal path is not visible in any test that exercises the app.

const assert = require('assert');
const fs = require('fs');
const path = require('path');

let passed = 0, failed = 0;
function check(name, fn) {
  try { fn(); console.log(`  PASS  ${name}`); passed++; }
  catch (err) { console.log(`  FAIL  ${name}\n        ${err.message}`); failed++; }
}

const CONF = fs.readFileSync(path.join(__dirname, '..', '..', 'nginx', 'platform.conf'), 'utf8');

// Split into server blocks by brace depth, so a location's braces don't end one.
function serverBlocks(src) {
  const out = [];
  const re = /\bserver\s*\{/g;
  let m;
  while ((m = re.exec(src))) {
    let depth = 1, i = m.index + m[0].length;
    while (i < src.length && depth > 0) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}') depth--;
      i++;
    }
    out.push(src.slice(m.index, i));
  }
  return out;
}
const strip = s => s.replace(/^\s*#.*$/gm, '');
const blocks = serverBlocks(strip(CONF));
const names = b => ((b.match(/server_name\s+([^;]+);/) || [])[1] || '').trim().split(/\s+/);

check('1. the config parses into the server blocks we think it has', () => {
  assert.ok(blocks.length >= 3, `expected at least 3 server blocks, found ${blocks.length}`);
  const all = blocks.flatMap(names);
  for (const host of ['platform.octobercomms.com', 'corbel.plus', 'www.corbel.plus']) {
    assert.ok(all.includes(host), `no server block answers for ${host}`);
  }
});

check('2. every port-80 block can serve an ACME challenge', () => {
  const http = blocks.filter(b => /listen\s+80\s*;/.test(b));
  assert.ok(http.length >= 2, `expected at least 2 port-80 blocks, found ${http.length}`);
  for (const b of http) {
    assert.match(b, /location\s+\/\.well-known\/acme-challenge\/\s*\{[^}]*root\s+\/var\/www\/certbot\s*;/,
      `port-80 block for "${names(b).join(' ')}" cannot serve a certbot challenge, ` +
      'so its certificate will stop renewing');
  }
});

check('3. and nothing redirects the challenge away before it is served', () => {
  // A `location /` returning 301 is fine; a server-level `return 301` is not,
  // because it fires before location matching and swallows the challenge.
  for (const b of blocks.filter(b => /listen\s+80\s*;/.test(b))) {
    const serverLevel = b.replace(/location[^{]*\{[^}]*\}/g, '');
    assert.ok(!/\breturn\s+30[12]\b/.test(serverLevel),
      `port-80 block for "${names(b).join(' ')}" returns a redirect at server level, ` +
      'which fires before the ACME location and breaks renewal');
  }
});

check('4. no TLS block names a certificate for a host without one', () => {
  // A 443 block pointing at a certificate that does not exist fails nginx -t,
  // and update.sh validates before reloading — so the whole config rolls back,
  // including changes that have nothing to do with that host. Certificates are
  // issued first, then the block goes in.
  const ISSUED = ['platform.octobercomms.com'];
  for (const b of blocks.filter(b => /listen\s+443/.test(b))) {
    const cert = (b.match(/ssl_certificate\s+\/etc\/letsencrypt\/live\/([^/]+)\//) || [])[1];
    assert.ok(cert, `a TLS block for "${names(b).join(' ')}" names no letsencrypt certificate`);
    assert.ok(ISSUED.includes(cert),
      `a TLS block uses the certificate for "${cert}", which is not in the issued list. ` +
      'Issue it with `certbot certonly --webroot -w /var/www/certbot -d <host>` and add it ' +
      'to ISSUED here in the same change.');
  }
});

check('5. deploy.sh issues certificates the way renewal expects', () => {
  // Strip shell comments first. The comment above the certbot call explains
  // why --nginx is wrong, and on the first run this guard flagged that prose
  // as the fault it was warning about.
  const deploy = fs.readFileSync(path.join(__dirname, '..', '..', 'deploy.sh'), 'utf8')
    .replace(/^\s*#.*$/gm, '');
  assert.ok(/certbot certonly --webroot/.test(deploy),
    'deploy.sh does not use --webroot, so certbot will edit the nginx config that ' +
    'update.sh overwrites on the next deploy');
  assert.ok(!/certbot --nginx/.test(deploy), 'deploy.sh still calls certbot --nginx');
  assert.ok(/mkdir -p \/var\/www\/certbot/.test(deploy), 'deploy.sh never creates the webroot');
});

check('6. certbot registers a mailbox that exists', () => {
  // The expiry warnings Let's Encrypt sends, and the only notice that a
  // renewal has stopped working, go to this address. deploy.sh was written
  // with daniel@octobercomms.com, which is not a mailbox — so the one warning
  // before a certificate lapses would have bounced into nothing.
  //
  // Pinned rather than merely spell-checked, because nothing about a wrong
  // address fails at deploy time: certbot accepts any syntactically valid
  // mail address, and the cost only appears ninety days later.
  const deploy = fs.readFileSync(path.join(__dirname, '..', '..', 'deploy.sh'), 'utf8')
    .split('\n').map(l => l.replace(/#.*/, '')).join('\n');
  const addrs = [...deploy.matchAll(/-m\s+(\S+@\S+)/g)].map(m => m[1]);
  assert.ok(addrs.length > 0, 'deploy.sh runs certbot with no -m contact at all');
  for (const a of addrs) {
    assert.strictEqual(a, 'hello@octobercomms.com',
      `certbot would register ${a}; October's mailbox is hello@octobercomms.com`);
  }
});

check('6. the deploy scripts are executable in git, not just on the box', () => {
  // update.sh ends with `git reset --hard origin/main`, so the file mode comes
  // from the repository. Both scripts were committed 100644, which means
  // `./update.sh` gives "Permission denied" on the box, and a chmod +x there is
  // undone by the next deploy — the fix reverts itself, forever. Recorded here
  // because the symptom (a shell error on a server) looks nothing like the
  // cause (a mode bit in git).
  const { execFileSync } = require('child_process');
  const repo = path.join(__dirname, '..', '..', '..', '..');
  const SCRIPTS = ['dev/platform/update.sh', 'dev/platform/deploy.sh'];

  const out = execFileSync('git', ['ls-files', '-s', ...SCRIPTS], { cwd: repo, encoding: 'utf8' });
  const modes = out.trim().split('\n').map(l => l.split(/\s+/));
  assert.strictEqual(modes.length, SCRIPTS.length, `expected ${SCRIPTS.length} scripts, got ${modes.length}`);

  for (const [mode, , , file] of modes) {
    assert.strictEqual(mode, '100755', `${file} is ${mode} in git, so it is not executable on the box`);

    // And the mode on disk has to agree with it. core.fileMode is true here,
    // so `git add` stages the file's real filesystem mode — which means
    // `git update-index --chmod=+x` alone looks right in `ls-files -s` and is
    // then silently undone by the next `git add` of that file. That is exactly
    // what happened on 2 Jan 2027: the index read 100755, the commit carried
    // 100644, and only CI saw it. The fix is chmod on disk, so check disk.
    const onDisk = fs.statSync(path.join(repo, file)).mode;
    assert.ok(onDisk & 0o111,
      `${file} is executable in the index but not on disk, so the next \`git add\` ` +
      'will quietly revert it — run `chmod +x` on the file itself');
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
