import { newId, nowIso, hashSecret } from './ids.js';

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

// Settings a person can change without a deploy. A Pages secret needs a
// redeploy to take effect, which makes it the wrong home for anything that
// might want changing in a hurry, like the inbox the alerts go to.
export async function setSetting(db, key, value) {
  const v = String(value == null ? '' : value);
  if (!v) {
    await db.prepare(`DELETE FROM settings WHERE key = ?`).bind(key).run();
    return '';
  }
  await db
    .prepare(`INSERT INTO settings (key, value) VALUES (?, ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .bind(key, v)
    .run();
  return v;
}

export async function currentCycle(db) {
  return Number(await getSetting(db, 'cycle', '2027')) || 2027;
}

// A rate-limit counter needs a stable key, not a readable one. Email addresses
// and IP addresses used to go into events.subject_id as typed, which put a
// plain address in an append-only table that erasure does not reach. Hashing
// counts just as well and leaves nothing in the log that identifies anybody.
export async function subjectKey(value) {
  return `k:${await hashSecret(String(value || '').trim().toLowerCase())}`;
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

// Erasure, in one place because two endpoints need it: the member doing it
// themselves and an administrator doing it for them. The row is soft-deleted so
// the audit trail survives a subject access request, and every field anybody
// would recognise as theirs is overwritten in the same batch. That includes the
// two places their details were copied to and would otherwise outlive the card:
// a public team roster, which holds the name the lead typed, and the
// introductions they sent, which hold their name and their own words. What
// remains is an id, a discipline, a cycle and the fact that a deletion
// happened, which is what the privacy notice says remains.
export async function erasePerson(db, id) {
  const at = nowIso();
  await db.batch([
    db
      .prepare(
        `UPDATE people SET
            name = 'Removed', email = '', email_key = ?, role = '', region = '', hours = '',
            bio = '', tags = '[]', links = '[]', published = 0, status = 'dormant',
            team_id = NULL, consent_marketing = 0, consent_source = '',
            deleted_at = ?, updated_at = ?
          WHERE id = ?`
      )
      // Keeps the unique index happy without holding the address.
      .bind(`deleted:${id}`, at, at, id),
    db.prepare(`DELETE FROM sessions WHERE person_id = ?`).bind(id),
    db.prepare(`DELETE FROM auth_tokens WHERE person_id = ?`).bind(id),
    // 'removed' rather than a blank name, so the roster drops them rather than
    // showing a gap where somebody used to be. Deleting your card takes you off
    // the teams you were on; leaving you listed would be the opposite of what
    // the button says.
    db
      .prepare(
        `UPDATE team_members SET name = 'Removed', person_id = NULL, email_key = NULL, state = 'removed'
          WHERE person_id = ?`
      )
      .bind(id),
    db
      .prepare(`UPDATE intros SET from_name = 'Removed', from_email_key = NULL, message = '' WHERE from_person_id = ?`)
      .bind(id),
  ]);
  return at;
}
