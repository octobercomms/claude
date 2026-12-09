import { json, badRequest, notFound, readJson, guard } from '../../../lib/http.js';
import { nowIso } from '../../../lib/ids.js';
import { logEvent } from '../../../lib/db.js';
import { hashSecret } from '../../../lib/ids.js';
import { loadTeam, shapeTeam, teamCount, atTeamLimit } from '../../../lib/teams.js';
import { MAX_TEAMS_PER_PERSON } from '../../../lib/validate.js';

// The confirm-or-remove link a bulk-added person receives. They may have no
// card and no account at all, so this works on the token alone.
//
// GET looks, POST decides. Looking must not consume the link: someone who
// opens the email on a phone, reads it and comes back later should still be
// able to act.
async function resolve(db, secret) {
  if (typeof secret !== 'string' || secret.length < 20) return null;
  const row = await db
    .prepare(
      `SELECT token_hash, team_member_id, used_at, expires_at FROM auth_tokens
        WHERE token_hash = ? AND kind = 'claim'`
    )
    .bind(await hashSecret(secret))
    .first();
  if (!row || row.expires_at <= nowIso()) return null;
  const member = await db
    .prepare(`SELECT * FROM team_members WHERE id = ?`)
    .bind(row.team_member_id)
    .first();
  if (!member) return null;
  return { token: row, member };
}

export const onRequestGet = guard(async ({ params, env }) => {
  const found = await resolve(env.DB, String(params.token || ''));
  if (!found) return notFound('That link has expired or is not valid.');

  const loaded = await loadTeam(env.DB, found.member.team_id);
  if (!loaded) return notFound('That team no longer exists.');

  return json({
    ok: true,
    member: { id: found.member.id, name: found.member.name, role: found.member.role, state: found.member.state },
    team: shapeTeam(loaded.team, loaded.members),
    // Already decided once? Say so rather than pretending the choice is open.
    settled: found.member.state !== 'pending',
  });
});

export const onRequestPost = guard(async ({ params, request, env }) => {
  const body = await readJson(request);
  if (!body) return badRequest('Send JSON.');
  const decision = body.decision === 'remove' ? 'remove' : body.decision === 'confirm' ? 'confirm' : null;
  if (!decision) return badRequest('Confirm or remove.');

  const found = await resolve(env.DB, String(params.token || ''));
  if (!found) return notFound('That link has expired or is not valid.');
  // GET may look at a spent link, so that someone who has already decided
  // still sees the team. Deciding again is another matter: the link is good
  // for one answer, or a forwarded email would let anyone keep flipping it.
  if (found.token.used_at) return notFound('That link has already been used.');

  const member = found.member;
  const loaded = await loadTeam(env.DB, member.team_id);
  if (!loaded) return notFound('That team no longer exists.');

  // Two teams is the cap, and a bulk add must not push someone past it
  // without their knowing. Say so plainly rather than silently refusing.
  if (decision === 'confirm' && member.person_id) {
    const count = await teamCount(env.DB, member.person_id);
    const alreadyHere = loaded.members.some(m => m.id === member.id && m.state === 'confirmed');
    if (!alreadyHere && atTeamLimit(count)) {
      return json({
        ok: false,
        error: {
          code: 'team_limit',
          message: `You are already on ${MAX_TEAMS_PER_PERSON} teams, which is the maximum. Leave one before joining this.`,
        },
      }, { status: 409 });
    }
  }

  const at = nowIso();
  // Spend the link first, in one statement that only one caller can win, so
  // two clicks on the same link cannot both write a decision.
  const spent = await env.DB
    .prepare(`UPDATE auth_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL RETURNING token_hash`)
    .bind(at, found.token.token_hash)
    .first();
  if (!spent) return notFound('That link has already been used.');

  const statements = [
    env.DB
      .prepare(`UPDATE team_members SET state = ?, confirmed_at = ? WHERE id = ?`)
      .bind(decision === 'confirm' ? 'confirmed' : 'removed', decision === 'confirm' ? at : null, member.id),
  ];

  if (member.person_id) {
    statements.push(
      decision === 'confirm'
        ? env.DB
            .prepare(`UPDATE people SET status = 'team', team_id = ?, updated_at = ? WHERE id = ?`)
            .bind(member.team_id, at, member.person_id)
        : env.DB
            .prepare(`UPDATE people SET status = 'available', team_id = NULL, updated_at = ? WHERE id = ? AND team_id = ?`)
            .bind(at, member.person_id, member.team_id)
    );
  }

  await env.DB.batch(statements);
  await logEvent(env.DB, decision === 'confirm' ? 'team_member_confirmed' : 'team_member_declined', member.team_id, {
    member: member.id,
  });

  const after = await loadTeam(env.DB, member.team_id);
  return json({ ok: true, decision, team: shapeTeam(after.team, after.members) });
});
