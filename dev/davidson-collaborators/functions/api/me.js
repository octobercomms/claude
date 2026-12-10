import { json, badRequest, unauthorised, readJson, guard } from '../../lib/http.js';
import { nowIso } from '../../lib/ids.js';
import { privatePerson, logEvent, erasePerson } from '../../lib/db.js';
import { cardFields } from '../../lib/validate.js';
import { currentPerson } from '../../lib/auth.js';

export const onRequestGet = guard(async ({ request, env }) => {
  const person = await currentPerson(request, env.DB);
  if (!person) return unauthorised();

  // The teams this person leads, so the board can offer "invite to my team"
  // on somebody else's card and know which team it would be. A person can
  // lead more than one, which is why this is a list and not a single id.
  const led = await env.DB
    .prepare(`SELECT id, name FROM teams WHERE lead_person_id = ? AND deleted_at IS NULL ORDER BY created_at`)
    .bind(person.id)
    .all();

  return json({
    ok: true,
    person: privatePerson(person),
    leads: (led.results || []).map(r => ({ id: r.id, name: r.name })),
  });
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

// Erasure. The work is in erasePerson, because an administrator doing this on
// somebody's behalf has to erase exactly the same things.
export const onRequestDelete = guard(async ({ request, env }) => {
  const person = await currentPerson(request, env.DB);
  if (!person) return unauthorised();

  await erasePerson(env.DB, person.id);

  await logEvent(env.DB, 'card_deleted', person.id, { by: 'owner' });

  return json(
    { ok: true, outcome: 'deleted' },
    { headers: { 'set-cookie': `dpc_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0` } }
  );
});
