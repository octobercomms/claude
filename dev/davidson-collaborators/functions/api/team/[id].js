import { json, cachedJson, badRequest, unauthorised, forbidden, notFound, readJson, guard } from '../../../lib/http.js';
import { nowIso } from '../../../lib/ids.js';
import { logEvent } from '../../../lib/db.js';
import { teamFields, clean } from '../../../lib/validate.js';
import { currentPerson, SESSION_COOKIE } from '../../../lib/auth.js';
import { loadTeam, shapeTeam } from '../../../lib/teams.js';

export const onRequestGet = guard(async ({ params, request, env }) => {
  const loaded = await loadTeam(env.DB, clean(params.id, 40));
  if (!loaded) return notFound('No such team.');
  const team = shapeTeam(loaded.team, loaded.members);

  // A signed-out reader gets the cached public team. A signed-in one gets an
  // uncached answer that says whether this is theirs to edit, because the
  // page cannot work that out from a card that never names the lead's id.
  if (!(request.headers.get('cookie') || '').includes(`${SESSION_COOKIE}=`)) {
    return cachedJson({ ok: true, team }, 60);
  }
  const person = await currentPerson(request, env.DB);
  return json({
    ok: true,
    team,
    you: {
      lead: Boolean(person && person.id === loaded.team.lead_person_id),
      member: Boolean(person && loaded.members.some(m => m.person_id === person.id)),
    },
  });
});

// Only the lead edits the team. Members confirm or remove themselves and
// nothing else, which keeps one person answerable for what the card says.
export const onRequestPatch = guard(async ({ params, request, env }) => {
  const person = await currentPerson(request, env.DB);
  if (!person) return unauthorised();

  const id = clean(params.id, 40);
  const loaded = await loadTeam(env.DB, id);
  if (!loaded) return notFound('No such team.');
  if (loaded.team.lead_person_id !== person.id) return forbidden('Only the team lead can change this.');

  const body = await readJson(request);
  if (!body) return badRequest('Send JSON.');

  const fields = teamFields(body, { partial: true });
  if (!fields.ok) return badRequest('Some fields need fixing.', { errors: fields.errors });

  const columns = { name: 'name', angle: 'angle', arch_name: 'arch_name', arch_reg: 'arch_reg', status: 'status', join_by: 'join_by' };
  const sets = [];
  const binds = [];
  for (const [key, column] of Object.entries(columns)) {
    if (Object.prototype.hasOwnProperty.call(fields.value, key)) {
      sets.push(`${column} = ?`);
      binds.push(fields.value[key]);
    }
  }
  if (Object.prototype.hasOwnProperty.call(fields.value, 'open_roles')) {
    sets.push('open_roles = ?');
    binds.push(JSON.stringify(fields.value.open_roles));
  }
  if (!sets.length) return badRequest('Nothing to change.');

  sets.push('updated_at = ?');
  binds.push(nowIso(), id);

  await env.DB.prepare(`UPDATE teams SET ${sets.join(', ')} WHERE id = ?`).bind(...binds).run();
  await logEvent(env.DB, 'team_edited', id, { by: person.id, fields: Object.keys(fields.value) });

  const after = await loadTeam(env.DB, id);
  return json({ ok: true, team: shapeTeam(after.team, after.members) });
});
