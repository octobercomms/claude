#!/usr/bin/env node
'use strict';

// ─── Corbel WATCHDOG ─────────────────────────────────────────────────────────
// Runs from cron on every Corbel box. Checks this instance and its peer, and
// emails ALERT_EMAIL only when a check CHANGES state, so a box that stays
// down does not send a mail every five minutes.
//
// Why cross-box: a box that has lost power cannot report its own death. Each
// box watches the other, so whichever is alive raises the alarm. The local
// checks still matter because cron keeps running when pm2 has fallen over.
//
// It deliberately lives OUTSIDE the git tree at /opt/omi-watchdog/, because
// update.sh runs `git reset --hard` and would otherwise delete it mid-deploy.
// This file is the canonical copy; see docs/corbel/new-instance-runbook.md.
//
// Env (set in /opt/omi-watchdog/watchdog.env):
//   SELF_NAME   label for this box, used in the subject line
//   ALERT_EMAIL where alerts go, if not already in the backend's .env
//   WATCHDOG_SMTP_HOST / _PORT / _USER / _PASS   optional, and preferred:
//               alerting that does not depend on the app's own settings
// Mail credentials and ALERT_EMAIL are read from the backend's own .env, so
// there is one place to rotate them.

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const BACKEND = process.env.OMI_BACKEND || '/opt/october-source/dev/platform/backend';
const STATE_FILE = process.env.OMI_WATCHDOG_STATE || '/opt/omi-watchdog/state.json';
const BACKUP_DIR = process.env.OMI_BACKUP_DIR || '/var/backups/omi';
const LOCAL_URL = process.env.LOCAL_URL || 'http://127.0.0.1:3001/api/health';
const DISK_PCT_MAX = Number(process.env.DISK_PCT_MAX || 90);
const BACKUP_MAX_HOURS = Number(process.env.BACKUP_MAX_HOURS || 26);

// ─── CONFIG ───────────────────────────────────────────────────────────────
// Read the backend's .env without pulling in dotenv: everything after the
// first "=" is the value, so passwords containing "=" survive intact.
function readEnvFile(file) {
  const out = {};
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch { return out; }
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[trimmed.slice(0, eq).trim()] = value;
  }
  return out;
}

const env = { ...readEnvFile(path.join(BACKEND, '.env')), ...readEnvFile('/opt/omi-watchdog/watchdog.env') };
const SELF_NAME = process.env.SELF_NAME || env.SELF_NAME || require('os').hostname();
const ALERT_EMAIL = process.env.ALERT_EMAIL || env.ALERT_EMAIL || '';

// Cross-box peer checking was removed on 1 January 2027. Corbel runs as one
// hosted install with many logins, so there is no second box to watch, and a
// peer URL pointing at a deleted server would report failure forever.
//
// Worth being honest about what this watchdog cannot do: it runs ON the box, so
// it cannot tell anyone the box has died. That is the failure that matters most
// and the one case this design misses. An external monitor covers it; until one
// is pointed at the app, a box that goes down reports nothing at all.

// ─── CHECKS ───────────────────────────────────────────────────────────────
function httpOk(url, timeoutMs = 10000) {
  return new Promise(resolve => {
    let settled = false;
    const done = r => { if (!settled) { settled = true; resolve(r); } };
    let req;
    try {
      const lib = url.startsWith('https:') ? require('https') : require('http');
      req = lib.get(url, { timeout: timeoutMs }, res => {
        res.resume();
        // Any answer below 500 proves the process is up, routing works and
        // it is responding, which is what a liveness check actually asks.
        // Insisting on 200 reported a dead box whenever an endpoint was
        // merely guarded, which /api/health was until it was moved ahead of
        // the authenticating router.
        done({ ok: res.statusCode < 500, detail: `HTTP ${res.statusCode}` });
      });
    } catch (e) {
      return done({ ok: false, detail: e.message });
    }
    req.on('timeout', () => { req.destroy(); done({ ok: false, detail: `no response in ${timeoutMs / 1000}s` }); });
    req.on('error', e => done({ ok: false, detail: e.code || e.message }));
  });
}

function diskCheck() {
  try {
    const line = execSync('df -P /', { encoding: 'utf8' }).trim().split('\n').pop();
    const pct = Number((line.match(/(\d+)%/) || [])[1]);
    if (!Number.isFinite(pct)) return { ok: true, detail: 'unreadable, skipped' };
    return pct >= DISK_PCT_MAX
      ? { ok: false, detail: `root filesystem ${pct}% full` }
      : { ok: true, detail: `${pct}% used` };
  } catch (e) {
    return { ok: true, detail: `df failed, skipped (${e.message})` };
  }
}

// A backup job that silently stops is the failure nobody notices until they
// need the backup, so treat a stale newest-dump as an alertable condition.
function backupCheck() {
  let newest = 0;
  let name = '';
  try {
    for (const f of fs.readdirSync(BACKUP_DIR)) {
      if (!f.endsWith('.sql.gz')) continue;
      const st = fs.statSync(path.join(BACKUP_DIR, f));
      if (st.mtimeMs > newest) { newest = st.mtimeMs; name = f; }
    }
  } catch {
    return { ok: false, detail: `${BACKUP_DIR} unreadable` };
  }
  if (!newest) return { ok: false, detail: 'no dump found' };
  const hours = (Date.now() - newest) / 3600000;
  return hours > BACKUP_MAX_HOURS
    ? { ok: false, detail: `newest dump ${name} is ${hours.toFixed(1)}h old` }
    : { ok: true, detail: `${name}, ${hours.toFixed(1)}h old` };
}

// ─── ALERTING ─────────────────────────────────────────────────────────────
async function sendMail(subject, lines) {
  if (!ALERT_EMAIL) { console.error('ALERT_EMAIL not set, cannot alert'); return false; }
  let nodemailer;
  try {
    nodemailer = require(path.join(BACKEND, 'node_modules', 'nodemailer'));
  } catch (e) {
    console.error('nodemailer unavailable:', e.message);
    return false;
  }
  // Explicit host and port, never nodemailer's `service: 'gmail'` shortcut.
  // That shortcut dials 465, which Hetzner blocks outbound on these boxes
  // while 587 is open, so it fails as a connection timeout that looks like a
  // credentials problem. 587 with STARTTLS works on both Gmail and SES.
  //
  // Settings come from watchdog.env first and the app's .env only as a
  // fallback. The app resolves most of its configuration from the encrypted
  // settings table at runtime, which this script cannot read and should not
  // try to: a monitor that needs the database up in order to report that the
  // database is down is no monitor at all.
  const host = env.WATCHDOG_SMTP_HOST
    || (env.EMAIL_PROVIDER === 'ses' ? `email-smtp.${env.SES_REGION || 'eu-west-1'}.amazonaws.com` : 'smtp.gmail.com');
  const port = Number(env.WATCHDOG_SMTP_PORT || 587);
  const user = env.WATCHDOG_SMTP_USER || (env.EMAIL_PROVIDER === 'ses' ? env.SES_SMTP_USER : env.GMAIL_USER);
  const pass = env.WATCHDOG_SMTP_PASS || (env.EMAIL_PROVIDER === 'ses' ? env.SES_SMTP_PASS : env.GMAIL_APP_PASSWORD);

  if (!user || !pass) {
    console.error(`no SMTP credentials for ${host}: set WATCHDOG_SMTP_USER and WATCHDOG_SMTP_PASS in watchdog.env`);
    return false;
  }

  const transporter = nodemailer.createTransport({
    host, port, secure: port === 465,
    auth: { user, pass },
    connectionTimeout: 15000, greetingTimeout: 15000,
  });
  const from = env.WATCHDOG_FROM || env.SES_FROM_EMAIL || `"Corbel watchdog" <${user}>`;
  await transporter.sendMail({
    from, to: ALERT_EMAIL, subject,
    text: lines.join('\n') + `\n\nChecked at ${new Date().toISOString()} from ${SELF_NAME}.\n`,
  });
  return true;
}

function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return {}; }
}

function saveState(state) {
  try {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  } catch (e) {
    console.error('could not write state:', e.message);
  }
}

// ─── MAIN ─────────────────────────────────────────────────────────────────
(async () => {
  // `--test` sends one mail and exits. Without it the only way to prove
  // alerting works is to break something and wait, and an alerting path that
  // has never been exercised is an assumption, not a safety net.
  if (process.argv.includes('--test')) {
    let sent = false;
    try {
      sent = await sendMail(`Corbel watchdog test from ${SELF_NAME}`, [
        'This is a test alert. Nothing is wrong.',
        'It confirms this box can reach its mail server and that ALERT_EMAIL is right.',
      ]);
    } catch (e) { console.error('test alert failed:', e.message); }
    console.log(sent ? 'test alert sent' : 'test alert NOT sent');
    process.exitCode = sent ? 0 : 1;
    return;
  }

  const results = {};
  results[`${SELF_NAME} app`] = await httpOk(LOCAL_URL);
  results[`${SELF_NAME} disk`] = diskCheck();
  results[`${SELF_NAME} backup`] = backupCheck();

  const previous = loadState();
  const next = {};
  const broke = [];
  const fixed = [];

  for (const [name, r] of Object.entries(results)) {
    next[name] = r.ok;
    const was = previous[name];
    if (was === true && !r.ok) broke.push(`FAILING  ${name} — ${r.detail}`);
    if (was === false && r.ok) fixed.push(`RECOVERED  ${name} — ${r.detail}`);
    // First run records state without alerting, so installing this does not
    // immediately mail about a condition that may have existed for weeks.
    if (was === undefined && !r.ok) broke.push(`FAILING  ${name} — ${r.detail}`);
  }

  for (const [name, r] of Object.entries(results)) {
    console.log(`${r.ok ? 'ok  ' : 'FAIL'}  ${name} — ${r.detail}`);
  }

  // Commit state only once there is nothing to say, or the alert about it
  // actually went out. Saving first meant a failed send silently consumed the
  // transition: a box could go down while mail was broken, and the only thing
  // ever delivered would be a RECOVERED for a failure nobody heard about.
  if (!broke.length && !fixed.length) { saveState(next); return; }

  const subject = broke.length
    ? `Corbel: ${broke.length} check${broke.length > 1 ? 's' : ''} failing (seen from ${SELF_NAME})`
    : `Corbel: recovered (seen from ${SELF_NAME})`;
  const body = [...broke, ...fixed, '', 'Current state of every check:',
    ...Object.entries(results).map(([n, r]) => `  ${r.ok ? 'ok' : 'FAIL'}  ${n} — ${r.detail}`)];

  // Never claim an alert went out when it did not: a watchdog that lies
  // about alerting is worse than no watchdog at all.
  let delivered = false;
  try { delivered = await sendMail(subject, body); }
  catch (e) { console.error('alert failed:', e.message); }

  if (delivered) {
    saveState(next);
    console.log('alert sent');
  } else {
    // State deliberately left alone, so the next run tries again rather than
    // treating an undelivered alert as a job done.
    console.error('alert NOT delivered — state not saved, will retry next run');
    process.exitCode = 1;
  }
})();
