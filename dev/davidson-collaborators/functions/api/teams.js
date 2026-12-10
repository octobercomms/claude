import { json, cachedJson, badRequest, unauthorised, readJson, guard, fail } from '../../lib/http.js';
import { newId, nowIso } from '../../lib/ids.js';
import { logEvent, currentCycle, parseJson } from '../../lib/db.js';
import { teamFields, memberList, MAX_TEAMS_PER_PERSON } from '../../lib/validate.js';
import { currentPerson } from '../../lib/auth.js';
import { loadTeam, shapeTeam, teamCount, atTeamLimit, addMembers } from '../../lib/teams.js';
import { notifyAdmin, newTeamAlert } from '../../lib/email.js';

// Team cards are a permanent record, so every cycle's teams are listed, not
// just this one. The front end groups them by year.
export const onRequestGet = guard(async ({ request, env }) => {
  const url = new URL(request.url);
  const cycleParam = url.searchParams.get('cycle');

  const where = ['deleted_at IS NULL'];
  const binds = [];
  if (cycleParam) {
    where.push('cycle = ?');
    binds.push(Number(cycleParam) || 0);
  }

  const teams = await env.DB
    .prepare(`SELECT * FROM teams WHERE ${where.join(' AND ')} ORDER BY cycle DESC, created_at`)
    .bind(...binds)
    .all();

  const rows = teams.results || [];
  if (!rows.length) {
    return cachedJson({ ok: true, cycle: await currentCycle(env.DB), teams: [] }, 60);
  }

  // One query for every member, then grouped in memory. A member query per
  // team would be a dozen round trips on a page nobody is paying for.
  const ids = rows.map(t => t.id);
  const members = await env.DB
    .prepare(
      `SELECT * FROM team_members WHERE state <> 'removed' AND team_id IN (${ids.map(() => '?').join(',')})
        ORDER BY CASE state WHEN 'confirmed' THEN 0 ELSE 1 END, created_at`
    )
    .bind(...ids)
    .all();

  const byTeam = new Map(ids.map(id => [id, []]));
  for (const m of members.results || []) byTeam.get(m.team_id).push(m);

  return cachedJson(
    {
      ok: true,
      cycle: await currentCycle(env.DB),
      teams: rows.map(t => shapeTeam(t, byTeam.get(t.id) || [])),
    },
    60
  );
});

// Registering a team. The person doing it must be signed in, becomes the lead
// and is counted as confirmed without a claim link: they are the one typing.
export const onRequestPost = guard(async ({ request, env }) => {
  const person = await currentPerson(request, env.DB);
  if (!person) return unauthorised('Sign in before registering a team.');

  const body = await readJson(request, 48 * 1024);
  if (!body) return badRequest('Send JSON.');

  const fields = teamFields(body);
  if (!fields.ok) return badRequest('Some fields need fixing.', { errors: fields.errors });

  const count = await teamCount(env.DB, person.id);
  if (atTeamLimit(count)) {
    return fail(409, 'team_limit', `You are already on ${MAX_TEAMS_PER_PERSON} teams, which is the maximum.`);
  }

  const members = memberList(body.members);
  // The lead is a member whether or not they listed themselves.
  const withoutLead = members.filter(m => m.email_key !== person.email_key);

  const cycle = await currentCycle(env.DB);
  const id = newId('t');
  const at = nowIso();
  const v = fields.value;

  await env.DB
    .prepare(
      `INSERT INTO teams (id, name, cycle, lead_person_id, angle, arch_name, arch_reg, status, join_by, open_roles, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id, v.name, cycle, person.id, v.angle || '', v.arch_name, v.arch_reg,
      v.status || 'forming', v.join_by || null, JSON.stringify(v.open_roles || []), at, at
    )
    .run();

  const leadRow = members.find(m => m.email_key === person.email_key);
  await env.DB
    .prepare(
      `INSERT INTO team_members (id, team_id, person_id, name, email_key, role, group_key, state, confirmed_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'confirmed', ?, ?)`
    )
    .bind(
      newId('m'), id, person.id, person.name, person.email_key,
      (leadRow && leadRow.role) || 'Team lead',
      (leadRow && leadRow.group_key) || person.discipline_group,
      at, at
    )
    .run();

  await env.DB
    .prepare(`UPDATE people SET status = 'team', team_id = ?, updated_at = ? WHERE id = ?`)
    .bind(id, at, person.id)
    .run();

  const invites = await addMembers(env, id, v.name, withoutLead, { origin: new URL(request.url).origin });

  await logEvent(env.DB, 'team_created', id, { lead: person.id, members: withoutLead.length });
  // Same reason as a new card: the team page is public from this moment.
  const alert = await notifyAdmin(
    env,
    env.DB,
    newTeamAlert({
      teamName: v.name,
      leadName: person.name,
      members: withoutLead.length,
      origin: new URL(request.url).origin,
    })
  );
  if (alert.reason !== 'not_configured') {
    await logEvent(env.DB, 'admin_alerted', id, { about: 'new_team', outcome: alert.ok ? 'sent' : alert.reason });
  }

  const loaded = await loadTeam(env.DB, id);
  return json({ ok: true, team: shapeTeam(loaded.team, loaded.members), invites }, { status: 201 });
});
