import { newId, nowIso } from './ids.js';
import { logEvent, parseJson, subjectKey } from './db.js';
import { issueClaimToken } from './auth.js';
import { sendMail, claimEmail, mailConfigured } from './email.js';
import { MAX_TEAMS_PER_PERSON } from './validate.js';

// Loads a team with its members in two queries rather than one per member.
export async function loadTeam(db, id, { includeRemoved = false } = {}) {
  const team = await db
    .prepare(`SELECT * FROM teams WHERE id = ? AND deleted_at IS NULL`)
    .bind(id)
    .first();
  if (!team) return null;
  const members = await db
    .prepare(
      `SELECT * FROM team_members WHERE team_id = ?${includeRemoved ? '' : " AND state <> 'removed'"}
        ORDER BY CASE state WHEN 'confirmed' THEN 0 ELSE 1 END, created_at`
    )
    .bind(id)
    .all();
  return { team, members: members.results || [] };
}

export function shapeTeam(team, members) {
  const lead = members.find(m => m.person_id && m.person_id === team.lead_person_id);
  return {
    id: team.id,
    name: team.name,
    year: team.cycle,
    lead: lead ? lead.name : '',
    angle: team.angle || '',
    arch: { name: team.arch_name || '', reg: team.arch_reg || '', confirmed: Boolean(team.arch_name) },
    status: team.status,
    joinBy: team.join_by || null,
    members: members.map(m => ({
      id: m.id,
      name: m.name,
      group: m.group_key || '',
      role: m.role || '',
      confirmed: m.state === 'confirmed',
    })),
    open: parseJson(team.open_roles, []),
  };
}

// How many live teams someone is on. Two is the cap, so a lead cannot quietly
// be counted into a third by somebody else's bulk add.
export async function teamCount(db, personId) {
  const row = await db
    .prepare(
      `SELECT COUNT(DISTINCT tm.team_id) AS n
         FROM team_members tm JOIN teams t ON t.id = tm.team_id
        WHERE tm.person_id = ? AND tm.state = 'confirmed' AND t.deleted_at IS NULL`
    )
    .bind(personId)
    .first();
  return row ? Number(row.n) : 0;
}

export const atTeamLimit = (count) => count >= MAX_TEAMS_PER_PERSON;

// Adds rows and sends one claim link each. Never says whether an address is
// already on the board: a lead typing addresses must not learn who has signed
// up. Returns what happened per row so the lead sees pending vs sent.
export async function addMembers(env, teamId, teamName, members, { origin }) {
  const results = [];
  for (const m of members) {
    const id = newId('m');
    let personId = null;
    if (m.email_key) {
      const person = await env.DB
        .prepare(`SELECT id, discipline_group FROM people WHERE email_key = ? AND deleted_at IS NULL`)
        .bind(m.email_key)
        .first();
      if (person) {
        personId = person.id;
        // Their own card already says what they do. A lead who leaves the
        // discipline blank should not make the team card read as unknown.
        if (!m.group_key) m.group_key = person.discipline_group || '';
      }
    }

    await env.DB
      .prepare(
        `INSERT INTO team_members (id, team_id, person_id, name, email_key, role, group_key, state, invited_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
      )
      .bind(id, teamId, personId, m.name, m.email_key, m.role, m.group_key, m.email_key ? nowIso() : null, nowIso())
      .run();

    if (!m.email_key) {
      results.push({ name: m.name, state: 'pending', invited: false, reason: 'no_email' });
      continue;
    }
    if (!mailConfigured(env)) {
      results.push({ name: m.name, state: 'pending', invited: false, reason: 'mail_not_configured' });
      continue;
    }

    const secret = await issueClaimToken(env.DB, id, m.email_key);
    const url = `${origin}/#/claim/${secret}`;
    const mail = claimEmail({ name: m.name, teamName, url });
    const sent = await sendMail(env, { to: m.email_key, toName: m.name, ...mail });
    await logEvent(env.DB, 'claim_link_sent', await subjectKey(m.email_key), {
      team: teamId,
      outcome: sent.ok ? 'sent' : sent.reason,
    });
    results.push({ name: m.name, state: 'pending', invited: sent.ok });
  }
  return results;
}
