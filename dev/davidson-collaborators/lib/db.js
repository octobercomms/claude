import { newId, nowIso } from './ids.js';

// Shapes a people row for public consumption. Email never appears here, and
// neither does anything about moderation or consent: this is what the board
// is allowed to show the world.
export function publicPerson(row) {
  return {
    id: row.id,
    name: row.name,
    role: row.role || '',
    group: row.discipline_group,
    region: row.region || '',
    hrs: row.hours || '',
    bio: row.bio || '',
    tags: parseJson(row.tags, []),
    links: parseJson(row.links, []),
    status: row.status,
    teamId: row.team_id || null,
    complete: Boolean(row.bio && row.role),
  };
}

// What the signed-in owner sees about their own card. Adds the fields that are
// theirs to control but nobody else's business.
export function privatePerson(row) {
  return {
    ...publicPerson(row),
    email: row.email,
    published: Boolean(row.published),
    moderation: row.moderation,
    consent_marketing: Boolean(row.consent_marketing),
    confirmed_at: row.confirmed_at,
    cycle: row.cycle,
    created_at: row.created_at,
  };
}

export function publicTeam(row, members = [], openRoles = null) {
  return {
    id: row.id,
    name: row.name,
    year: row.cycle,
    lead: row.lead_name || '',
    angle: row.angle || '',
    arch: { name: row.arch_name || '', reg: row.arch_reg || '', confirmed: Boolean(row.arch_name) },
    status: row.status,
    joinBy: row.join_by,
    members: members.map(m => ({
      name: m.name,
      group: m.group_key || '',
      role: m.role || '',
      confirmed: m.state === 'confirmed',
    })),
    open: openRoles !== null ? openRoles : parseJson(row.open_roles, []),
  };
}

export function parseJson(value, fallback) {
  if (typeof value !== 'string') return fallback;
  try {
    const parsed = JSON.parse(value);
    return parsed === null ? fallback : parsed;
  } catch {
    return fallback;
  }
}

// Append-only audit trail. Never throws: losing a log line must not cost
// someone their signup.
export async function logEvent(db, kind, subjectId, detail = {}) {
  try {
    await db
      .prepare(`INSERT INTO events (id, at, kind, subject_id, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .bind(newId('e'), nowIso(), kind, subjectId, JSON.stringify(detail), nowIso())
      .run();
  } catch (err) {
    console.error('event log failed', kind, String(err));
  }
}

export async function getSetting(db, key, fallback) {
  const row = await db.prepare(`SELECT value FROM settings WHERE key = ?`).bind(key).first();
  return row ? row.value : fallback;
}

export async function currentCycle(db) {
  return Number(await getSetting(db, 'cycle', '2027')) || 2027;
}

// Counts recent events of one kind against one subject. Used to stop someone
// pumping magic links at an address they do not own.
export async function recentCount(db, kind, subjectId, seconds) {
  const since = new Date(Date.now() - seconds * 1000).toISOString();
  const row = await db
    .prepare(`SELECT COUNT(*) AS n FROM events WHERE kind = ? AND subject_id = ? AND at > ?`)
    .bind(kind, subjectId, since)
    .first();
  return row ? Number(row.n) : 0;
}
