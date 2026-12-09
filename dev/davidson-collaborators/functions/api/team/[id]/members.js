import { json, badRequest, unauthorised, forbidden, notFound, readJson, guard, fail } from '../../../../lib/http.js';
import { nowIso } from '../../../../lib/ids.js';
import { logEvent } from '../../../../lib/db.js';
import { memberList, clean, LIMITS } from '../../../../lib/validate.js';
import { currentPerson } from '../../../../lib/auth.js';
import { loadTeam, shapeTeam, addMembers } from '../../../../lib/teams.js';

// Members can still be added at Stage 1, after team registration has closed,
// so this stays open past the January deadline.
export const onRequestPost = guard(async ({ params, request, env }) => {
  const person = await currentPerson(request, env.DB);
  if (!person) return unauthorised();

  const id = clean(params.id, 40);
  const loaded = await loadTeam(env.DB, id);
  if (!loaded) return notFound('No such team.');
  if (loaded.team.lead_person_id !== person.id) return forbidden('Only the team lead can add members.');

  const body = await readJson(request, 48 * 1024);
  if (!body) return badRequest('Send JSON.');

  const live = loaded.members.length;
  const incoming = memberList(body.members);
  if (!incoming.length) return badRequest('Nobody to add.');
  if (live + incoming.length > LIMITS.members) {
    return fail(409, 'too_many_members', `A team can list ${LIMITS.members} people. This one already lists ${live}.`);
  }

  // Someone already on the card does not get a second row or a second email.
  const existing = new Set(loaded.members.map(m => m.email_key).filter(Boolean));
  const fresh = incoming.filter(m => !m.email_key || !existing.has(m.email_key));
  if (!fresh.length) return badRequest('Everyone listed is already on the team.');

  const invites = await addMembers(env, id, loaded.team.name, fresh, { origin: new URL(request.url).origin });
  await env.DB.prepare(`UPDATE teams SET updated_at = ? WHERE id = ?`).bind(nowIso(), id).run();
  await logEvent(env.DB, 'team_members_added', id, { by: person.id, count: fresh.length });

  const after = await loadTeam(env.DB, id);
  return json({ ok: true, team: shapeTeam(after.team, after.members), invites });
});

// The lead takes someone off the card. The person themselves does the same
// through their claim link, which is the route that needs no account.
export const onRequestDelete = guard(async ({ params, request, env }) => {
  const person = await currentPerson(request, env.DB);
  if (!person) return unauthorised();

  const id = clean(params.id, 40);
  const loaded = await loadTeam(env.DB, id);
  if (!loaded) return notFound('No such team.');
  if (loaded.team.lead_person_id !== person.id) return forbidden('Only the team lead can remove members.');

  const url = new URL(request.url);
  const memberId = clean(url.searchParams.get('member'), 40);
  const target = loaded.members.find(m => m.id === memberId);
  if (!target) return notFound('Not a member of this team.');
  if (target.person_id && target.person_id === loaded.team.lead_person_id) {
    return badRequest('The lead cannot be removed from their own team.');
  }

  await env.DB.batch([
    env.DB.prepare(`UPDATE team_members SET state = 'removed' WHERE id = ?`).bind(memberId),
    env.DB.prepare(`DELETE FROM auth_tokens WHERE team_member_id = ?`).bind(memberId),
  ]);
  if (target.person_id) {
    await env.DB
      .prepare(`UPDATE people SET status = 'available', team_id = NULL, updated_at = ? WHERE id = ? AND team_id = ?`)
      .bind(nowIso(), target.person_id, id)
      .run();
  }
  await logEvent(env.DB, 'team_member_removed', id, { by: person.id, member: memberId });

  const after = await loadTeam(env.DB, id);
  return json({ ok: true, team: shapeTeam(after.team, after.members) });
});
