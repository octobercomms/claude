import { json, badRequest, unauthorised, readJson, guard } from '../../lib/http.js';
import { nowIso } from '../../lib/ids.js';
import { privatePerson, logEvent } from '../../lib/db.js';
import { cardFields } from '../../lib/validate.js';
import { currentPerson } from '../../lib/auth.js';

export const onRequestGet = guard(async ({ request, env }) => {
  const person = await currentPerson(request, env.DB);
  if (!person) return unauthorised();
  return json({ ok: true, person: privatePerson(person) });
});

// Edit the card. Only the fields sent are touched, so the front end can save
// one control at a time without having to hold the whole record.
export const onRequestPatch = guard(async ({ request, env }) => {
  const person = await currentPerson(request, env.DB);
  if (!person) return unauthorised();

  const body = await readJson(request);
  if (!body) return badRequest('Send JSON.');

  const fields = cardFields(body, { partial: true });
  if (!fields.ok) return badRequest('Some fields need fixing.', { errors: fields.errors });

  const columns = {
    name: 'name',
    discipline_group: 'discipline_group',
    role: 'role',
    region: 'region',
    hours: 'hours',
    bio: 'bio',
    published: 'published',
    consent_marketing: 'consent_marketing',
  };

  const sets = [];
  const binds = [];
  for (const [key, column] of Object.entries(columns)) {
    if (Object.prototype.hasOwnProperty.call(fields.value, key)) {
      sets.push(`${column} = ?`);
      binds.push(fields.value[key]);
    }
  }
  if (Object.prototype.hasOwnProperty.call(fields.value, 'tags')) {
    sets.push('tags = ?');
    binds.push(JSON.stringify(fields.value.tags));
  }
  if (Object.prototype.hasOwnProperty.call(fields.value, 'links')) {
    sets.push('links = ?');
    binds.push(JSON.stringify(fields.value.links));
  }

  if (!sets.length) return badRequest('Nothing to change.');

  // Reconfirming the card is what keeps it out of the dormant sweep.
  sets.push('confirmed_at = ?', 'dormant_cycles = 0', 'updated_at = ?');
  binds.push(nowIso(), nowIso(), person.id);

  await env.DB.prepare(`UPDATE people SET ${sets.join(', ')} WHERE id = ?`).bind(...binds).run();

  if (Object.prototype.hasOwnProperty.call(fields.value, 'consent_marketing')) {
    await logEvent(env.DB, fields.value.consent_marketing ? 'consent_given' : 'consent_withdrawn', person.id, {
      purpose: 'marketing',
      source: 'my card',
    });
  }
  await logEvent(env.DB, 'card_edited', person.id, { fields: Object.keys(fields.value) });

  const row = await env.DB.prepare(`SELECT * FROM people WHERE id = ?`).bind(person.id).first();
  return json({ ok: true, person: privatePerson(row) });
});

// Erasure. Soft-delete so the audit trail survives, but every field a person
// would recognise as theirs is overwritten in the same statement. The row that
// remains is an id, a cycle and the fact that a deletion happened.
export const onRequestDelete = guard(async ({ request, env }) => {
  const person = await currentPerson(request, env.DB);
  if (!person) return unauthorised();

  const at = nowIso();
  await env.DB.batch([
    env.DB
      .prepare(
        `UPDATE people SET
            name = 'Removed', email = '', email_key = ?, role = '', region = '', hours = '',
            bio = '', tags = '[]', links = '[]', published = 0, status = 'dormant',
            consent_marketing = 0, consent_source = '', deleted_at = ?, updated_at = ?
          WHERE id = ?`
      )
      // Keeps the unique index happy without holding the address.
      .bind(`deleted:${person.id}`, at, at, person.id),
    env.DB.prepare(`DELETE FROM sessions WHERE person_id = ?`).bind(person.id),
    env.DB.prepare(`DELETE FROM auth_tokens WHERE person_id = ?`).bind(person.id),
    env.DB.prepare(`UPDATE team_members SET person_id = NULL, email_key = NULL WHERE person_id = ?`).bind(person.id),
  ]);

  await logEvent(env.DB, 'card_deleted', person.id, { by: 'owner' });

  return json(
    { ok: true, outcome: 'deleted' },
    { headers: { 'set-cookie': `dpc_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0` } }
  );
});
