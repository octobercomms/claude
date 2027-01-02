# Standing up a new Corbel instance on a fresh box

Written while building Caro Communications' instance on 23 December 2026, from
the steps that worked rather than the ones that should have. Every command here
was run on a real box. Where something went wrong, the mistake is recorded
rather than quietly corrected, because the order of two of these steps is the
difference between a ten minute job and an hour.

An instance is a whole separate Corbel: its own server, its own Postgres, its own
`platform_settings` and therefore its own API keys, clients and data. The only
thing shared with `platform.octobercomms.com` is the code on `main`.

---

## State of Caro's instance

| Piece | State |
|---|---|
| Server | Hetzner CX23, 2 vCPU, 4 GB, 40 GB, Nuremberg, Ubuntu 24.04 |
| Node / Postgres | 22.24.0 / 16.16 |
| Swap | 4 GB file, confirmed with `swapon --show` |
| Backend | `october-platform` under pm2, migrations run, `/api/health` serving |
| Frontend | built and published to `/var/www/platform` |
| TLS | Let's Encrypt certificate issued for `carotemp.octobercomms.com` |
| Hostname | `carotemp.octobercomms.com`, a deliberately temporary name on October's own domain |
| Final hostname | `platform.carocommunications.com`, waiting on Caro to add the A record |
| ffmpeg | n8.1.4 at `/opt/ffmpeg`, with `FFMPEG_PATH`/`FFPROBE_PATH` in `backend/.env` |
| Automatic deploys | **not wired** — `CARO_DEPLOY_*` secrets not yet set |
| Hetzner backups | **unconfirmed** |
| Database backup | nightly `pg_dump` at 03:17, 14 days kept in `/var/backups/omi` |
| API keys | **not added** — the `.env` covers only what the backend needs to boot |
| Branding | October's. The Appearance panel is scoped, not built (see the end of this file) |

---

## Why the hostname is on October's domain

Caro own `carocommunications.com`, so only they can create
`platform.carocommunications.com`. Rather than wait, the instance went up on
`carotemp.octobercomms.com`, a name October controls.

This is not cloaking or masking. An A record is a public pointer; the IP stays
reachable and visible. The reason a name is needed at all is that **certificates
are issued to names, not to IP addresses**. Let's Encrypt proves you control a
name; the browser checks the name in the certificate against the name in the
address bar. No name, no certificate.

The word "temp" is in the hostname on purpose, so anyone at Caro who sees it
understands it is not the address they will end up using.

When Caro's record appears, expand rather than rebuild:

```bash
certbot --expand -d carotemp.octobercomms.com -d platform.carocommunications.com
sed -i 's/server_name carotemp\.octobercomms\.com;/server_name carotemp.octobercomms.com platform.carocommunications.com;/' \
  /etc/nginx/sites-available/carotemp
nginx -t && systemctl reload nginx
```

---

## 1. The server

Hetzner CX23 (2 vCPU, 4 GB, 40 GB) matches what `platform.octobercomms.com`
runs on, so it is the known-good size rather than a guess. Nuremberg,
**Ubuntu 24.04** for parity with the existing box: both the ffmpeg and Node 22
runbooks were written against it, and 26.04 would make them unverified.

Tick backups at creation. They cost 20% of the server price and the price shown
on the overview page afterwards is the base rate, so it does not tell you
whether they are on. Check the Backups tab.

Skip volumes, firewalls (ufw covers it), placement groups and cloud config. A
cloud-init script buries its output in `/var/log/cloud-init-output.log`, which
is worse than watching the bootstrap run.

## 2. A dedicated SSH key

Generate one for the instance rather than reusing the key that already
authenticates to GitHub and the other box. The comment on a key is a cosmetic
label with no cryptographic weight, but the key appears in the client's Hetzner
console, and one key across everything makes revocation messy.

```bash
ssh-keygen -t ed25519 -f ~/.ssh/caro_platform -C "caro-platform"
cat ~/.ssh/caro_platform.pub
```

Paste the contents of the `.pub` file, which begins `ssh-ed25519 AAAAC3Nza...`.
Not the `SHA256:...` fingerprint — that identifies a key, it is not the key.

## 3. Bootstrap

```bash
apt update && apt -y upgrade
apt -y install nginx postgresql git rsync unzip ufw curl
curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt -y install nodejs
npm i -g pm2
fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
mkdir -p /opt/october-source /var/www/platform
ufw allow OpenSSH && ufw allow 'Nginx Full' && ufw --force enable
```

Verify with `swapon --show`, not `free -h | head -2` — that cuts off the swap
line and tells you nothing.

The paths are not a choice. `update.sh` hardcodes `SOURCE_DIR=/opt/october-source`
and `FRONTEND_DIST=/var/www/platform`.

## 4. Deploy key, then clone

The repo is private, so the box needs its own read-only deploy key.

```bash
ssh-keygen -t ed25519 -f ~/.ssh/github_deploy -N "" -C "<instance>-deploy"
printf 'Host github.com\n  IdentityFile ~/.ssh/github_deploy\n  IdentitiesOnly yes\n' >> ~/.ssh/config
chmod 600 ~/.ssh/config
cat ~/.ssh/github_deploy.pub
```

Add that at `github.com/octobercomms/claude` → Settings → Deploy keys, with
write access **unticked**, then:

```bash
git clone git@github.com:octobercomms/claude.git /opt/october-source
```

## 5. Database and `.env`

Generate every secret on the box so nothing needs copying anywhere.

```bash
cd /opt/october-source/dev/platform/backend
DB_PASS=$(openssl rand -hex 16)
sudo -u postgres psql -v ON_ERROR_STOP=1 -c "CREATE USER omi WITH PASSWORD '$DB_PASS';"
sudo -u postgres psql -v ON_ERROR_STOP=1 -c "CREATE DATABASE omi OWNER omi;"
cat > .env <<EOF
NODE_ENV=production
PORT=3001
DB_HOST=127.0.0.1
DB_PORT=5432
DB_NAME=omi
DB_USER=omi
DB_PASSWORD=$DB_PASS
JWT_SECRET=$(openssl rand -hex 32)
ENCRYPTION_KEY=$(openssl rand -hex 32)
ADMIN_USERNAME=daniel
ADMIN_PASSWORD=$(openssl rand -base64 18)
EOF
chmod 600 .env
grep ADMIN_PASSWORD .env
```

`ENCRYPTION_KEY` must be exactly 64 hex characters. `src/utils/encryption.js`
does `Buffer.from(key, 'hex')`, which would silently truncate anything else, so
`src/index.js` validates it at boot and the backend exits rather than encrypt
with a short key. `openssl rand -hex 32` is exactly right.

Only seven variables are needed to boot: the five `DB_*`, `JWT_SECRET` and
`NODE_ENV`. Everything else — Claude, Meta, Google, DataForSEO, HeyGen, FAL —
is read through `getSetting()`, which reads `platform_settings` first and falls
back to the environment. Add those through Settings in the app, not here.

A hex database password avoids quoting trouble in both the `psql` call and the
connection string.

The placeholder values in `.env.example` for `JWT_SECRET` and `ENCRYPTION_KEY`
read like real strings but are instructions. Nothing secret is committed.

## 6. Dependencies, then migrations. In that order

**This is the step that wastes time.** `migrations/run.js` requires `pg`, so
running it before `npm install` fails with `MODULE_NOT_FOUND` and a stack trace
that points at the migration runner rather than at the missing dependency.

```bash
cd /opt/october-source/dev/platform/backend
npm install --omit=dev
node migrations/run.js 2>&1 | tail -5

cd /opt/october-source/dev/platform/frontend
npm install
npm run build
rsync -a --delete dist/ /var/www/platform/
```

The frontend build needs no environment file and references no `VITE_` variables.
It is same-origin and nginx proxies `/api` to port 3001.

Frontend `npm install` without `--omit=dev` is deliberate: vite is a dev
dependency and is what builds it.

**Nothing durable may live in `/var/www/platform`.** `update.sh` runs
`rsync -a --delete dist/ /var/www/platform/`, so every deploy destroys anything
there that the build did not produce. Uploaded assets belong in the database or
in R2.

## 7. pm2

```bash
cd /opt/october-source/dev/platform/backend
pm2 start ecosystem.config.js
pm2 save
pm2 startup
```

`pm2 startup` prints a command; run that printed line, which is what registers
the systemd unit.

Check with `pm2 list` and `curl -s localhost:3001/api/health`, expecting
`{"status":"ok","ts":...}`. **`curl localhost:3001/` returns 404 and that is
correct** — the backend serves the API, nginx serves the frontend. Judge health
by `/api/health` and by pm2 reporting zero restarts; a failed database
connection or a bad `ENCRYPTION_KEY` shows as a climbing restart count.

## 8. DNS, nginx, TLS

Do DNS first, because it propagates while you work. One A record at the box's
IP, TTL 300. Behind Cloudflare, set it to **DNS only** (grey cloud): a proxied
record means Cloudflare terminates TLS instead of the box.

Wait for `dig +short <hostname>` to return the address before going further. A
certbot attempt against a name that does not resolve fails and counts against
Let's Encrypt's rate limit.

Then a minimal HTTP config for validation:

```bash
cat > /etc/nginx/sites-available/<instance> <<'EOF'
server {
    listen 80;
    server_name <hostname>;
    root /var/www/platform;
    index index.html;
    location / { try_files $uri $uri/ /index.html; }
}
EOF
ln -sf /etc/nginx/sites-available/<instance> /etc/nginx/sites-enabled/<instance>
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx

apt -y install certbot python3-certbot-nginx
certbot certonly --nginx -d <hostname> --agree-tos -m <a real address> --no-eff-email
```

Certbot rejects `you@example.com`; `example.com` is reserved, so it refuses to
register against it and re-prompts. Type a real address at the prompt rather
than cancelling and re-running.

Then the proven config, with the hostname rewritten:

```bash
sed 's/platform\.octobercomms\.com/<hostname>/g' \
  /opt/october-source/dev/platform/nginx/platform.conf \
  > /etc/nginx/sites-available/<instance>
nginx -t && systemctl reload nginx

cd /opt/october-source/dev/platform/backend
echo "PLATFORM_URL=https://<hostname>" >> .env
pm2 reload october-platform --update-env
```

That keeps every `/api` proxy rule and upload size limit from the live config.
The order matters: `platform.conf` names certificate paths under
`/etc/letsencrypt/live/`, so installing it before the certificate exists fails
`nginx -t`.

**Name the file something other than the hostname `update.sh` writes to.**
`update.sh` copies `platform.conf` to
`/etc/nginx/sites-available/platform.octobercomms.com`. On another box that
lands as an inert file, because it is not symlinked into `sites-enabled` — but
only if the instance's own config does not share that name.

Certbot installs its own renewal timer. The certificate looks after itself.

### Reaching it before DNS exists

Not over plain HTTP at the IP. `routes/auth.js` sets the session cookie with
`secure: NODE_ENV === 'production'`, so with `NODE_ENV=production` the cookie is
flagged `Secure` and browsers will not send it over HTTP. You reach the login
screen, submit correct credentials, and get bounced back to it with no error.
That looks like a broken install and is not one.

An SSH tunnel sidesteps it, because browsers treat `localhost` as a trusted
origin and do send `Secure` cookies to it:

```bash
ssh -i ~/.ssh/<key> -L 8080:localhost:80 root@<ip>
```

Then open `http://localhost:8080`. This needs an HTTP nginx config in place; the
one in step 8 serves.

Do not set `NODE_ENV=development` to get around this. It also switches off the
database SSL setting, and a temporary change in a `.env` is still there a year
later.

## 9. ffmpeg

Not installed by the bootstrap, and video and audio features fail without it.
Follow `docs/corbel/ffmpeg-upgrade.md`, which lists what is published rather than
trusting a URL, picks a versioned static build one major behind the newest, and
installs to `/opt/ffmpeg`. Then add to `backend/.env`:

```
FFMPEG_PATH=/opt/ffmpeg/ffmpeg
FFPROBE_PATH=/opt/ffmpeg/ffprobe
```

and `pm2 reload october-platform --update-env`.

Note the difference from the existing box: that one had ffmpeg 4.4 from apt
sitting at `/usr/bin/ffmpeg`, so the runbook's checks compare the two. A fresh
box has no `/usr/bin/ffmpeg` at all, so those comparison lines do not apply.

## 10. Automatic deploys

`platform-deploy.yml` has one job per box, each naming its own secrets. For a
new instance, add a job and three secrets.

CI needs to SSH **into** the box, which is the opposite direction to the deploy
key in step 4. Generate a key for CI and never put a personal key in GitHub
secrets:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/ci_deploy -N "" -C "github-actions"
cat ~/.ssh/ci_deploy.pub >> /root/.ssh/authorized_keys
cat ~/.ssh/ci_deploy          # the private key, for the GitHub secret
```

Then set `<PREFIX>_DEPLOY_HOST`, `<PREFIX>_DEPLOY_USER` and
`<PREFIX>_DEPLOY_SSH_KEY` under Settings → Secrets and variables → Actions.
Connecting as root is fine: `update.sh` sets `SUDO=""` when `id -u` is 0.

The job skips itself while its `_HOST` secret is unset, so the workflow keeps
passing in between.

## 11. Keys, through the app

Log in and add the API keys in Settings. They land in `platform_settings`
encrypted with that instance's own `ENCRYPTION_KEY`, which is why nothing
carries over from another box and why `.env` only needs the seven boot
variables.

## 12. Database backup

Hetzner's snapshots image the disk. They do not give a consistent dump, and
they do not help against the failure that actually happens, which is a bad
migration or a mistaken delete. The two are not substitutes: snapshots cover
losing the machine, this covers losing the data on it.

```bash
mkdir -p /var/backups/omi
cat > /usr/local/bin/omi-backup.sh <<'SH'
#!/bin/bash
set -e
cd /opt/october-source/dev/platform/backend
export $(grep -E '^DB_(NAME|USER|PASSWORD|HOST|PORT)=' .env | xargs)
PGPASSWORD="$DB_PASSWORD" pg_dump -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" "$DB_NAME" \
  | gzip > "/var/backups/omi/omi-$(date +%F).sql.gz"
find /var/backups/omi -name 'omi-*.sql.gz' -mtime +14 -delete
SH
chmod +x /usr/local/bin/omi-backup.sh
echo '17 3 * * * root /usr/local/bin/omi-backup.sh' > /etc/cron.d/omi-backup
/usr/local/bin/omi-backup.sh && ls -lh /var/backups/omi/
```

The `export $(grep ... | xargs)` only holds because the database password is
hex, as step 5 generates it. A password with spaces or quotes in it would need
reading differently.

Then prove the dump is a dump, because an unverified backup is not one:

```bash
F=/var/backups/omi/omi-$(date +%F).sql.gz
gzip -t "$F" && zcat "$F" | head -4 && zcat "$F" | grep -c "CREATE TABLE"
```

Expect an intact gzip, a `PostgreSQL database dump` header, and a table count
in the low hundreds. On Caro's box on 23 December that was 213 tables in a
133 KB file, which is about right for a schema with almost no data in it yet.
**A count of zero is the failure this verification exists to catch**: the script
connected, dumped nothing, exited 0 and wrote a valid empty gzip.

## 13. Watchdog

Each box checks itself and its peer every five minutes, and emails
`ALERT_EMAIL` only when a check **changes** state. A box that has lost power
cannot report its own death, which is why the boxes watch each other rather
than only themselves. The local checks still earn their place: cron keeps
running when pm2 has fallen over.

It installs outside the git tree, at `/opt/corbel-watchdog/`, because `update.sh`
runs `git reset --hard` and would otherwise delete it mid-deploy. The
canonical copy is `backend/scripts/watchdog.js`, and the box pulls it from the
repo with the deploy key it already has, so there is no second copy to drift:

```bash
mkdir -p /opt/corbel-watchdog
cd /opt/october-source && git fetch -q origin main
git show origin/main:dev/platform/backend/scripts/watchdog.js > /opt/corbel-watchdog/watchdog.js
```

Then write `/opt/corbel-watchdog/watchdog.env` naming this box and its peer, and
add the cron entry. Checks: this instance's `/api/health`, the peer's, root
filesystem under 90%, and newest dump under 26 hours old.

**Run it once by hand after installing.** It prints every check and says
plainly whether an alert could be sent. If `ALERT_EMAIL` is not in the
backend's `.env`, every check can pass and nothing will ever reach you, which
is the failure this step exists to catch.

The first run records state without alerting, so installing it does not
immediately mail about a condition that has existed for weeks.

**Prove the alerting, do not assume it.** `node /opt/corbel-watchdog/watchdog.js
--test` sends one mail and exits. Do this on every new box. On 23 Dec both
boxes passed all eight checks while neither could deliver anything, and a
healthy box has nothing to send, so the broken path is invisible until the day
it matters.

Two causes were behind that, and both will recur on a new box:

- **Hetzner blocks outbound port 465**; 587 is open. Nodemailer's
  `service: 'gmail'` shortcut dials 465, so it fails as a connection timeout
  that reads exactly like bad credentials. Both the watchdog and the app's
  `buildTransporter` now set host and port explicitly. If mail ever times out
  on a box, check the port before you touch the credentials.
- **A fresh instance has an empty `platform_settings`**, so `EMAIL_PROVIDER` is
  unset and the app takes its Gmail branch rather than SES. October has the
  setting and sends through SES, which is why its mail worked and only the
  watchdog failed. Set `EMAIL_PROVIDER` on a new box, or expect the Gmail path.

Give the watchdog its own `WATCHDOG_SMTP_HOST`, `_PORT`, `_USER` and `_PASS` in
`watchdog.env` rather than leaning on the app's `.env`. The app resolves most
settings from the encrypted table at runtime, which the watchdog cannot read,
and a monitor that needs the database up in order to report that the database
is down is not a monitor.

An undelivered alert leaves state unsaved, so the next run tries again. That
matters more than it sounds: committing state first meant a box could fail
while mail was broken, the failure alert was lost, and the only thing ever
delivered was a RECOVERED for an outage nobody heard about.

## 13. Still missing

**`platform.octobercomms.com` has no database backup.** Caro's box got one on
23 December and the production box, which holds far more, still has none. The
script above is not instance-specific; it needs running there too.

**The dump sits on the same disk as the database it came from**, so it is no
help if the disk goes. That is what the Hetzner backup tick covers, and on
Caro's box that tick is still unconfirmed.

---

## Branding

Both instances show October's branding. It is hardcoded in five places —
`LoginPage.jsx:40`, `Layout.jsx:238`, `index.html`, `ErrorBoundary.jsx:49` and
`PublicCoveragePage.jsx:111` — plus the asset files in `frontend/public/`.

It cannot be fixed by editing those files for one client. Both boxes build from
the same `main`, so hardcoding a client's brand rebrands October on the next
deploy; and editing the built files on the box is destroyed by `update.sh`'s
`rsync --delete`.

The agreed answer is a Settings → Appearance panel writing to a new
`platform_brand` table, with an unauthenticated `GET /api/brand` because the
login screen needs it before anyone has signed in, the logo stored in the
database rather than on disk, and the brand cached in `localStorage` so the
first paint is not October's logo. Deliberately **not** `platform_settings`:
that table encrypts every value and mirrors it into `process.env`, which is
right for an API key and wrong for a logo.

Two decisions were left open: how much of the 75 CSS custom properties in
`index.css` an admin may override, and whether to accept SVG logos. The
recommendation on the second is no — an SVG served from your own domain can
carry script, and the one page the logo appears on unauthenticated is the login
screen.

Scoped on 23 December 2026. Not built.
