// Opportunity Radar — matching opportunities to clients.
//
// This is the part that makes the module worth building rather than buying. A
// page watcher tells you RIBA posted something. This has to tell you RIBA
// posted something Studio Saar qualifies for, and who needs to act.
//
// Two rules from the brief shape everything here:
//
//   Hard rule 2: the reason is stored, not recomputed. The account lead reads
//   why Corbel thinks the client qualifies before spending a day on an entry, and
//   the reason has to be the one the decision was actually made on.
//
//   Hard rule 7: a client with no owner gets no alerts, and the digest says so.
//   An alert with no named owner is the inbox problem in a new place.
//
// Every scored pair is stored, including below-threshold ones. The model call
// has already happened by then, so the row is nearly free, and keeping it means
// lowering the threshold later surfaces the near-misses that were already
// judged rather than needing the whole back catalogue re-scored. Only pairs at
// or above the threshold are alerted on.

const pool = require('../../db');
const claude = require('../claude');

function parseJson(text) {
  if (!text) return null;
  const fence = text.match(/```json\s*([\s\S]*?)```/i);
  const cand = fence ? fence[1] : text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  try { return JSON.parse(String(cand).trim()); } catch { return null; }
}

function clampScore(value) {
  const n = typeof value === 'number' ? value : parseFloat(value);
  if (!isFinite(n)) return null;
  return Math.max(0, Math.min(1, Math.round(n * 100) / 100));
}

function list(arr) {
  return Array.isArray(arr) && arr.length ? arr.join(', ') : 'not recorded';
}

function profileBlock(p) {
  return [
    `Client: ${p.client_name}`,
    `Sectors: ${list(p.sectors)}`,
    `Project types: ${list(p.project_types)}`,
    `Regions: ${list(p.regions)}`,
    `Memberships: ${list(p.memberships)}`,
    `Practice size: ${p.practice_size || 'not recorded'}`,
    `Awards they are eligible for or have targeted: ${list(p.eligible_awards)}`,
    `Notes: ${p.notes || 'none'}`,
  ].join('\n');
}

function opportunityBlock(o) {
  return [
    `Opportunity: ${o.title || '(untitled)'}`,
    `Issuing body: ${o.issuing_body || 'unknown'}`,
    `Type: ${o.type}`,
    `Deadline: ${o.deadline || 'not stated'}`,
    `Entry fee: ${o.entry_fee != null ? `${o.currency || ''} ${o.entry_fee}`.trim() : 'not stated'}`,
    `Eligibility as published: ${o.eligibility_text || 'not stated'}`,
    `Detail: ${(o.raw_content || '').slice(0, 2500) || '(none beyond the title)'}`,
  ].join('\n');
}

const SYSTEM = `You decide whether a specific architecture or design practice should enter a specific opportunity, for a UK marketing agency that runs award entries on its clients' behalf.

Score eligibility and fit from 0 to 1:
- 0.9-1.0: the practice plainly qualifies and the opportunity is squarely their work.
- 0.7-0.89: they qualify and it is a good fit, with one thing to confirm.
- 0.5-0.69: plausible, but something material is unclear or a stretch.
- 0.2-0.49: probably not: wrong sector, wrong region, wrong scale, or they would need work they do not have.
- 0.0-0.19: they are ineligible, or it is not an opportunity to enter at all.

Judge on what the published eligibility actually requires against what the profile actually says. Weigh, in this order: eligibility as published, region, sector and project type, then membership and practice size.

Do not reward a loose thematic association. "Architecture practice" plus "architecture award" is not a match on its own; say what specifically connects them. If the published eligibility rules them out, the score is below 0.2 however good the thematic fit.

Treat a field recorded as "not recorded" as unknown, not as a disqualification, and say so in the reason when it is what is holding the score down.

The reason is read by an account lead deciding whether to spend a day on an entry. Name the specific thing that qualifies or disqualifies them: the region, the project type, the eligibility clause. At most 30 words, plain English, no hedging boilerplate.

Respond with ONLY this JSON object:
{"score":number,"eligible":true|false,"reason":string}`;

// Score one (opportunity, profile) pair. Does not write to the database.
async function matchOne(opportunity, profile) {
  const text = await claude.callClaude({
    max_tokens: 300,
    system: SYSTEM,
    user: `${profileBlock(profile)}\n\n---\n\n${opportunityBlock(opportunity)}`,
    feature: 'opportunity_match',
  });

  const obj = parseJson(text);
  const score = clampScore(obj?.score);
  const reason = obj?.reason ? String(obj.reason).trim().slice(0, 400) : null;

  // An unreadable answer must not become a confident zero. Null score means
  // "not judged", which the queries treat as needing a look rather than as a
  // decision that the client does not qualify.
  if (score == null) return { score: null, reason: reason || 'could not be scored automatically', eligible: null };
  return { score, reason, eligible: obj?.eligible === true };
}

async function settings() {
  const { rows } = await pool.query('SELECT match_threshold, shared_recipients, digest_day FROM opp_settings WHERE id = 1');
  return rows[0] || { match_threshold: 0.6, shared_recipients: [], digest_day: 'monday' };
}

async function activeProfiles() {
  const { rows } = await pool.query(
    `SELECT p.*, c.name AS client_name
       FROM opp_client_profiles p
       JOIN clients c ON c.id = p.client_id
      WHERE p.active = true AND c.active = true
      ORDER BY c.name`
  );
  return rows;
}

// Clients that are live in Corbel but have no profile, or a profile with no owner.
// Surfaced in the digest: an opportunity nobody is matched against looks
// identical to a quiet week, which is the failure this module exists to stop.
async function coverageGaps() {
  const { rows } = await pool.query(
    `SELECT c.id, c.name,
            (p.client_id IS NULL) AS no_profile,
            (p.client_id IS NOT NULL AND COALESCE(p.owner_email, '') = '') AS no_owner
       FROM clients c
       LEFT JOIN opp_client_profiles p ON p.client_id = c.id AND p.active = true
      WHERE c.active = true
        AND (p.client_id IS NULL OR COALESCE(p.owner_email, '') = '')
      ORDER BY c.name`
  );
  return rows;
}

// Score every actionable opportunity against every active profile, skipping
// pairs already judged on the same content.
//
// `limit` caps model calls per run: pairs, not opportunities, because the cost
// is one call per pair.
async function matchPending({ limit = 100, log = () => {} } = {}) {
  const profiles = await activeProfiles();
  if (!profiles.length) {
    log('[opp] no active client profiles, so nothing to match');
    return { scored: 0, matched: 0, profiles: 0 };
  }

  // Actionable means: classified, not noise, and not already closed. An
  // opportunity whose deadline has passed is not worth a model call.
  const { rows: opportunities } = await pool.query(
    `SELECT * FROM opportunities
      WHERE extracted_at IS NOT NULL
        AND type IS NOT NULL AND type <> 'noise'
        AND (deadline IS NULL OR deadline >= CURRENT_DATE)
      ORDER BY deadline NULLS LAST, first_seen DESC`
  );

  const { rows: existing } = await pool.query('SELECT opportunity_id, client_id, scored_hash, status FROM opp_matches');
  const seen = new Map();
  for (const m of existing) seen.set(`${m.opportunity_id}:${m.client_id}`, m);

  const threshold = Number((await settings()).match_threshold) || 0.6;
  let scored = 0;
  let matched = 0;

  for (const opp of opportunities) {
    for (const profile of profiles) {
      if (scored >= limit) {
        log(`[opp] match limit ${limit} reached; the rest will be picked up next run`);
        return { scored, matched, profiles: profiles.length, threshold };
      }
      const key = `${opp.id}:${profile.client_id}`;
      const prior = seen.get(key);
      // Already judged on this content, or judged and then acted on by a
      // person: either way, leave it alone.
      if (prior && (prior.scored_hash === opp.content_hash || prior.status !== 'new')) continue;

      let result;
      try {
        result = await matchOne(opp, profile);
      } catch (e) {
        log(`[opp] match failed (${opp.id} / ${profile.client_name}): ${e.message}`);
        continue;
      }
      scored++;

      await pool.query(
        `INSERT INTO opp_matches (opportunity_id, client_id, match_score, match_reason, scored_hash, owner_user_id)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (opportunity_id, client_id) DO UPDATE
           SET match_score = EXCLUDED.match_score,
               match_reason = EXCLUDED.match_reason,
               scored_hash = EXCLUDED.scored_hash,
               updated_at = NOW()
           WHERE opp_matches.status = 'new'`,
        [opp.id, profile.client_id, result.score, result.reason, opp.content_hash, profile.owner_user_id || null]
      );

      if (result.score != null && result.score >= threshold) matched++;
    }
  }

  log(`[opp] scored ${scored} pairs across ${profiles.length} profiles, ${matched} at or above ${threshold}`);
  return { scored, matched, profiles: profiles.length, threshold };
}

module.exports = { matchOne, matchPending, activeProfiles, coverageGaps, settings, clampScore, profileBlock, opportunityBlock, SYSTEM };
