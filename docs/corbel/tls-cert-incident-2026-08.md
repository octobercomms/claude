# TLS certificate incident & renewal runbook — Aug 2026

**Status:** ✅ **CLOSED 2 Jan 2027.** platform fixed Aug 2026; omi and
shopify-app expired 2026-09-07 and were **retired** rather than renewed.
Nothing here is outstanding. Kept for the failure modes, not as a task list.

> **Read this before the rest.** When this document was written the deadline was
> four weeks away and the fix was one DNS edit. The edit was never made. Both
> certificates expired on schedule and were still expired when found on
> **2 Jan 2027**, nearly four months later. The checklist at the bottom is
> therefore not a plan that is pending; it is a plan that failed, and the
> reasons it failed are in "Why nothing warned us" below.

---

## What happened

On 18 Aug 2026 `https://platform.octobercomms.com` started showing
`NET::ERR_CERT_DATE_INVALID` ("Your connection is not private"). The TLS
certificate had **expired** — not a breach, just a Let's Encrypt cert that
failed to auto-renew. Investigation found **all three** certs on the platform
VPS were failing to renew, for two different reasons.

### The server
- **Platform VPS:** Hetzner Ubuntu, `root@platform`, IPv4 **195.201.149.223**.
  Runs nginx + certbot + the Node API (PM2 app `october-platform`).
- **Mail is a *separate* box** (`root@mail`) — it has no nginx/certbot. Don't
  debug certs there.
- **DNS:** 20i (nameservers `ns1–4.stackdns.com`), panel **my.20i.com**.

### The three certs
| Domain | Renewal problem | Status now |
|---|---|---|
| `platform.octobercomms.com` | renewal was set to the **standalone** authenticator, which tries to bind port 80 — but nginx already holds 80, so it failed every time and the cert expired | ✅ **Fixed.** Has renewed since. As of 2 Jan 2027 valid to **2027-04-02** and now covers `corbel.plus` and `www.corbel.plus` too |
| `omi.octobercomms.com` | stale **AAAA (IPv6)** record → LE validates over IPv6 → 404 | ❌ **Expired 2026-09-07**, still expired 2 Jan 2027 |
| `shopify-app.octobercomms.com` | same stale AAAA as omi | ❌ **Expired 2026-09-07**, still expired 2 Jan 2027 |

---

## What's been fixed (platform)

1. Freed port 80 and renewed manually:
   ```bash
   systemctl stop nginx
   certbot renew --cert-name platform.octobercomms.com --force-renewal
   systemctl start nginx
   ```
2. Switched platform's renewal off standalone and onto the **nginx** plugin so
   it renews without the port-80 clash:
   ```bash
   certbot certonly --nginx --cert-name platform.octobercomms.com -d platform.octobercomms.com
   #   chose "2: Renew & replace"
   certbot renew --cert-name platform.octobercomms.com --dry-run   # → success
   ```
   `/etc/letsencrypt/renewal/platform.octobercomms.com.conf` now has
   `authenticator = nginx`. Platform is self-healing from here.

---

## What's outstanding (omi + shopify-app)

**Root cause:** these two domains have a stale **AAAA** record pointing at
`2a07:7800::127` — that's **20i's shared-hosting IPv6**, a *different* server
from the Hetzner box (whose IPv4 `A` record is `195.201.149.223`). When the
sites moved to Hetzner the `A` records were updated but the `AAAA` records were
left pointing back at 20i. Let's Encrypt prefers IPv6 when an `AAAA` exists, so
every challenge lands on the old 20i host and returns **404**.

- nginx on the box **already listens on IPv6** for these vhosts — it is *not* an
  nginx problem. Don't edit the nginx configs.
- `platform` renews fine precisely because it has **no AAAA** record.
- The stale AAAA also means IPv6 traffic from real users to omi/shopify is
  currently broken (routed to the dead 20i host).

### ~~Fix — delete the two AAAA records in 20i~~ — THE RECORDS DO NOT EXIST

**Corrected 2 Jan 2027.** This instruction could never be followed, which is
the likeliest reason it sat for four months: someone opened the panel, found no
`omi` or `shopify-app` rows, and had nowhere to go from there.

There are no per-host records for either name, of any type. The zone holds a
**wildcard**:

    *.octobercomms.com    A
    *.octobercomms.com    AAAA     ← the 2a07:7800::127 that dig returns

Both hostnames resolve through it. That is also the real reason `platform`
renews fine, which the section above got backwards: platform has no AAAA
*because it has its own A record*, and under RFC 4592 a wildcard is suppressed
for any name with an exact match of any type. Nobody removed platform's AAAA;
it never had one to remove.

So the fix, had these hosts been worth keeping, was to give each an A record of
its own pointing at `195.201.149.223` — additive, reversible, and the same
shape that already protects platform. Deleting the wildcard AAAA would also
work but is zone-wide, and every octobercomms subdomain without explicit
records currently reaches dead 20i shared hosting over IPv6, so that deletion
is worth doing on its own merits rather than as part of a certificate fix.

**Neither was done, because both hosts are being retired instead — see below.**

### Then confirm and renew (on the server)
```bash
# Query the authoritative NS directly — must both be EMPTY before proceeding:
dig +short AAAA omi.octobercomms.com @ns1.stackdns.com
dig +short AAAA shopify-app.octobercomms.com @ns1.stackdns.com

# Only when empty:
certbot renew --cert-name omi.octobercomms.com --dry-run          # → success
certbot renew --cert-name shopify-app.octobercomms.com --dry-run  # → success
certbot renew && systemctl reload nginx
```

---

## Outcome: both hosts retired, not renewed (2 Jan 2027)

Shopify **rejected** the connector app's listing, so no merchant was ever
paired and nothing depended on either hostname. Their certificates had been
expired since 2026-09-07, and Shopify requires valid TLS on a registered app
URL, so the app could not have completed an OAuth redirect or received a
webhook in all that time regardless.

Renewing would have restored a service that was already off, in order to move
it to corbel.plus later. The app is being rebuilt in 2027 on a corbel.plus
subdomain with a fresh Shopify registration, so there is nothing to migrate.

- `omi.octobercomms.com` — retire
- `shopify-app.octobercomms.com` — retire. It had **no functional references
  anywhere in the codebase**: not in the app, not in the platform, not in any
  config the code reads. It appeared only in the monitoring list and in this
  document.

Both dropped from `TLS_MONITOR_DOMAINS`, since watching a host that is meant to
have no certificate means an alert every morning about nothing.

### Done on the box, 2 Jan 2027

    rm /etc/nginx/sites-enabled/omi.octobercomms.com \
       /etc/nginx/sites-enabled/shopify-app.octobercomms.com
    nginx -t && systemctl reload nginx
    certbot delete --cert-name omi.octobercomms.com --non-interactive
    certbot delete --cert-name shopify-app.octobercomms.com --non-interactive

Verified after: `certbot certificates` lists only `platform.octobercomms.com`
(covering corbel.plus and www.corbel.plus) and a redundant standalone
`corbel.plus` lineage; `platform.octobercomms.com` returns 200 on `/` and
`/api/health`.

**Order matters, and we got it wrong first.** An nginx site still naming a
deleted certificate path fails `nginx -t`, and nginx then refuses to reload or
start — taking the platform down with it. On the night, the `rm` failed on a
shell syntax error while the two `certbot delete` calls in the same paste
succeeded, leaving both vhosts enabled and pointing at files that no longer
existed. Nothing broke immediately, because a running nginx holds its config in
memory; it would have failed at the next reload or reboot, and the next deploy
runs `nginx -t`. Disable the vhosts, prove the config, *then* delete.

### What actually made corbel.plus show the Shopify page

**No site declared `default_server` at all.** When none does, nginx falls back
to the first server block in load order, and `sites-enabled` loads
alphabetically — `omi` before `platform`. Every unmatched hostname reached the
Shopify app because of where "o" sits in the alphabet.

With both retired, `platform.octobercomms.com` is the only site left and is
therefore the default by the same rule. Confirmed: an unmatched
`nothing.corbel.plus` returns 200 from the Corbel+ app. That also defuses the
wildcard `*.corbel.plus` A record, since anything unmatched now reaches the
right place.

If a second site is ever added back, this reverts to alphabetical chance. Give
the platform block an explicit `default_server` at that point — and only one
site may have it per port, or nginx refuses to start.

---

## Why nothing warned us (found 2 Jan 2027)

The prevention below shipped and ran. It still failed, for two independent
reasons, either of which alone was enough.

**1. The alert went to a mailbox that does not exist.** `ALERT_EMAIL` was
`daniel@octobercomms.com`. October's address is `hello@octobercomms.com`. The
monitor opened its handshake, read an expiring certificate, composed the warning
and sent it nowhere. Nothing errored — which is the whole problem. A dead
recipient makes a system report itself healthy, because from the sender's side
the send succeeded and silence reads as nothing wrong. The same dead address was
in `deploy.sh`'s certbot `-m` flag until 2 Jan 2027.

`ALERT_EMAIL` is not one alert. `utils/mailConfig.alertRecipient()` resolves it
for the spend check, the error digest, the media desk digest, the pipeline alert
and this TLS watch. One wrong address silenced all five.

**2. The last checklist item was never done.** Without `TLS_MONITOR_DOMAINS` the
watch defaults to the `PLATFORM_URL` host alone, so it only ever looked at
`platform.octobercomms.com` — the one certificate that was already fixed. The
two that were broken were never watched.

Both are now guarded in CI by `backend/tests/alert-mailbox.test.js`: it fails on
any octobercomms address in config that is not a real mailbox, on `ALERT_EMAIL`
being absent or empty, and on any hostname on the 443 block that
`TLS_MONITOR_DOMAINS` does not list. That third assertion failed the moment it
was written, because `corbel.plus` had been added to `server_name` hours earlier
and not to the watch list.

**The AAAA fault recurred.** On 2 Jan 2027 `corbel.plus` would not validate for
the same reason: an AAAA record pointing at `2a07:7800::138`, the same 20i
shared-hosting range as the `::127` below. Deleting it fixed the challenge
within minutes of the DNS cache clearing. When a hostname moves to Hetzner,
the AAAA is the record that gets left behind.

---

## Prevention already shipped

**PR #1176 (merged)** adds a daily **TLS-expiry watch** to the backend
(`dev/platform/backend/src/services/tlsMonitor.js`, wired into the cron
scheduler at 07:30). It opens a live TLS connection to each watched domain,
reads the *served* cert's expiry, and emails `ALERT_EMAIL` if any is within
`TLS_ALERT_DAYS` (default 14) of expiry or is unreachable. Silent when healthy.
Catches a lapse regardless of cause (dead timer, authenticator clash, IPv6, DNS
moved).

**To arm it for all three certs**, set this in the server's real backend `.env`
(the `.env.example` documents it) and reload:
```bash
# in /opt/october-platform backend .env (or wherever the live .env lives):
TLS_MONITOR_DOMAINS=platform.octobercomms.com,omi.octobercomms.com,shopify-app.octobercomms.com
# then:
pm2 reload october-platform --update-env
```
It ships on the next backend deploy anyway; without `TLS_MONITOR_DOMAINS` it
defaults to watching just the `PLATFORM_URL` host.

---

## Original checklist — superseded, kept for the record

The work below was never done and is no longer the work: both hosts were
retired instead. Steps 1–4 concern DNS records that do not exist (see the
correction above). Steps 5–6 still apply to the live box.
- [ ] my.20i.com → delete `AAAA` for `omi` and `shopify-app` (value `2a07:7800::127`)
- [ ] `dig +short AAAA … @ns1.stackdns.com` returns empty for both
- [ ] `certbot renew --cert-name omi… --dry-run` and shopify-app → success
- [ ] `certbot renew && systemctl reload nginx`
- [ ] Set `TLS_MONITOR_DOMAINS` in the live backend `.env` + `pm2 reload october-platform --update-env` — **this is the item that was skipped**; the repo's `.env.example` now also lists `corbel.plus` and `www.corbel.plus`
- [ ] Confirm `ALERT_EMAIL` on the live box is `hello@octobercomms.com`, not the dead `daniel@` address
- [ ] (Optional) confirm the auto-renew timer is alive: `systemctl list-timers '*certbot*'`

---

## Handy reference
- Check all certs & expiries: `certbot certificates`
- Renewal configs: `/etc/letsencrypt/renewal/*.conf` (the `authenticator =` line matters)
- Which authenticator each uses: `grep -H authenticator /etc/letsencrypt/renewal/*.conf`
- Live cert served for a host: `echo | openssl s_client -connect <host>:443 -servername <host> 2>/dev/null | openssl x509 -noout -dates`
- Renewal log: `/var/log/letsencrypt/letsencrypt.log`
