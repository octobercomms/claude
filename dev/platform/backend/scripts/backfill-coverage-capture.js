#!/usr/bin/env node
/**
 * Fill in the standfirst, hero image and access flag for coverage that was
 * logged before captures existed.
 *
 * Without this the feature only improves rows created from the day it ships,
 * so a client's coverage report comes out half rich and half bare, which reads
 * as broken rather than as new. Every published row with a link can be read
 * again: the publisher's JSON-LD is still there.
 *
 * Dry run by default. Nothing is written until --apply.
 *
 *   node scripts/backfill-coverage-capture.js                      # all clients, dry run
 *   node scripts/backfill-coverage-capture.js --client <uuid>      # one client
 *   node scripts/backfill-coverage-capture.js --limit 25 --apply   # write the first 25
 *
 * Each row costs one fetch of the publisher's page, and a page the extractor
 * cannot read costs a model call on top, so --limit and the pause between
 * requests are there to keep a backfill of several hundred rows from reading as
 * a scrape. Re-running is safe: a row that already has captured_at is skipped,
 * so a run that stops halfway resumes where it left off.
 */

require('dotenv').config();
const db = require('../src/db');
const prCoverageExtract = require('../src/services/prCoverageExtract');

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? null : args[i + 1];
};

const APPLY = flag('--apply');
const CLIENT = value('--client');
const LIMIT = Math.max(1, Math.min(500, Number(value('--limit')) || 100));
// A second between pages. Slow enough to be a person reading their own
// coverage, fast enough to clear a year's log in one sitting.
const PAUSE_MS = Number(value('--pause')) || 1000;

const STANDFIRST_MAX = 1000;
const ACCESS_VALUES = ['free', 'paywalled', 'unknown'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The same allow-list the route applies. Stated again rather than imported,
// because importing routes/pr.js would mount the whole router.
const CAPTURE_KEEP = [
  'publication', 'journalist', 'title', 'standfirst', 'date',
  'heroImage', 'section', 'access', 'canonicalUrl', 'url', 'capture',
];

function capturedJson(f) {
  const out = {};
  for (const k of CAPTURE_KEEP) {
    const v = f[k];
    if (v === undefined || v === null || v === '') continue;
    out[k] = v;
  }
  if (out.standfirst) out.standfirst = String(out.standfirst).slice(0, STANDFIRST_MAX);
  return Object.keys(out).length ? out : null;
}

async function main() {
  const params = [];
  let where = `l.story_url <> '' AND l.story_url IS NOT NULL
               AND l.captured_at IS NULL
               AND l.status IN ('published','download')`;
  if (CLIENT) {
    params.push(CLIENT);
    where += ` AND l.client_id = $${params.length}`;
  }
  params.push(LIMIT);

  const { rows } = await db.query(
    `SELECT l.id, l.story_url, l.story_title, c.name AS client
       FROM pr_editorial_log l
       JOIN clients c ON c.id = l.client_id
      WHERE ${where}
      ORDER BY COALESCE(l.issue_date, l.created_at) DESC
      LIMIT $${params.length}`,
    params
  );

  if (!rows.length) {
    console.log('Nothing to backfill: every published row with a link already has a capture.');
    return;
  }

  console.log(`${rows.length} row${rows.length === 1 ? '' : 's'} to read${APPLY ? '' : ' (dry run — pass --apply to write)'}\n`);

  let filled = 0;
  let empty = 0;
  let failed = 0;

  for (const [i, row] of rows.entries()) {
    const label = `${i + 1}/${rows.length} ${row.client} — ${(row.story_title || '(untitled)').slice(0, 60)}`;
    try {
      const f = await prCoverageExtract.extractFromUrl(row.story_url);
      const json = capturedJson(f);
      const standfirst = String(f.standfirst || '').slice(0, STANDFIRST_MAX);
      const access = ACCESS_VALUES.includes(f.access) ? f.access : 'unknown';

      // A capture with no standfirst and no hero adds an access flag and a
      // provenance record, which is still worth storing: it is the difference
      // between "we have not looked" and "we looked and the page says little".
      if (!json) {
        empty++;
        console.log(`  ·  ${label}\n     nothing readable on the page`);
      } else {
        if (APPLY) {
          await db.query(
            `UPDATE pr_editorial_log
                SET standfirst = COALESCE(NULLIF($2,''), standfirst),
                    hero_image_url = COALESCE(NULLIF($3,''), hero_image_url),
                    access = $4, captured_json = $5::jsonb, captured_at = NOW()
              WHERE id = $1`,
            [row.id, standfirst, f.heroImage || '', access, json]
          );
        }
        filled++;
        console.log(`  ✓  ${label}`);
        console.log(`     ${f.capture.via}${f.capture.usedModel ? ' + model' : ''} · ${access}` +
          `${standfirst ? ` · ${standfirst.length} char standfirst` : ' · no standfirst'}` +
          `${f.heroImage ? ' · hero' : ''}`);
      }
    } catch (err) {
      failed++;
      // The common failure is a publisher blocking a datacentre IP, not a
      // paywall, and the answer to it is the browser extension rather than a
      // retry from here.
      console.log(`  ✗  ${label}\n     ${err.message}`);
    }
    if (i < rows.length - 1) await sleep(PAUSE_MS);
  }

  console.log(`\n${filled} captured, ${empty} with nothing to read, ${failed} failed.`);
  if (!APPLY && filled) console.log('Dry run: nothing was written. Re-run with --apply.');
  if (failed) console.log('Failed rows keep their link and can be captured from the browser extension instead.');
}

main()
  .then(() => db.pool ? db.pool.end() : null)
  .catch((err) => { console.error(err); process.exit(1); })
  .finally(() => process.exit(0));
