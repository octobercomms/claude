// Field rules, in one place, so the API and the admin tools agree about what a
// valid card is. Everything here is defensive: the front end validates too,
// but the front end is not where the rule lives.

export const GROUPS = {
  arch:    'Architecture (ARB/RIAI)',
  film:    'Film & motion',
  comms:   'Communication craft',
  climate: 'Climate & engineering',
  land:    'Landscape & urban',
  people:  'Health, people & lived experience',
  product: 'Product, housing & delivery',
};

export const HOURS = ['2-4 hrs/wk', '4-8 hrs/wk', '8-12 hrs/wk', '12+ hrs/wk'];

export const LIMITS = {
  name: 80,
  role: 80,
  region: 60,
  bio: 600,
  tag: 28,
  tags: 6,
  links: 3,
  linkLabel: 40,
  linkUrl: 300,
  message: 1200,
  teamName: 80,
  angle: 300,
  members: 12,
};

export function clean(value, max) {
  if (typeof value !== 'string') return '';
  // Strip control characters, collapse runs of whitespace, trim, then cut.
  return value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

// Multi-line fields keep their paragraph breaks but lose everything else.
export function cleanMultiline(value, max) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
}

// Deliberately permissive: the only email test that means anything is whether
// the magic link arrives. This rejects obvious rubbish and nothing else.
const EMAIL_RE = /^[^\s@,;:<>()[\]\\"]+@[^\s@.,;:<>()[\]\\"]+(\.[^\s@.,;:<>()[\]\\"]+)+$/;

export function emailKey(value) {
  const v = clean(value, 254).toLowerCase();
  return EMAIL_RE.test(v) ? v : '';
}

export function isGroup(value) {
  return Object.prototype.hasOwnProperty.call(GROUPS, value);
}

export function tagList(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const raw of value) {
    const t = clean(raw, LIMITS.tag);
    if (t && !out.includes(t)) out.push(t);
    if (out.length >= LIMITS.tags) break;
  }
  return out;
}

// Work samples are links, not uploads. Three of them, https only, no
// credentials in the URL, no redirect-shaped nonsense.
export function linkList(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const url = clean(raw.url, LIMITS.linkUrl);
    if (!url) continue;
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      continue;
    }
    if (parsed.protocol !== 'https:') continue;
    if (parsed.username || parsed.password) continue;
    if (!parsed.hostname.includes('.')) continue;
    const label = clean(raw.label, LIMITS.linkLabel) || parsed.hostname.replace(/^www\./, '');
    out.push({ label, url: parsed.toString() });
    if (out.length >= LIMITS.links) break;
  }
  return out;
}

// Returns { ok, value, errors } so a caller can report every problem at once
// rather than making someone fix one field per round trip.
export function cardFields(input, { partial = false } = {}) {
  const errors = {};
  const value = {};
  const has = (k) => Object.prototype.hasOwnProperty.call(input, k);

  if (!partial || has('name')) {
    value.name = clean(input.name, LIMITS.name);
    if (!value.name) errors.name = 'Tell us your name.';
  }
  if (!partial || has('discipline_group')) {
    value.discipline_group = clean(input.discipline_group, 20);
    if (!isGroup(value.discipline_group)) errors.discipline_group = 'Pick a discipline.';
  }
  if (!partial || has('region')) {
    value.region = clean(input.region, LIMITS.region);
    if (!value.region) errors.region = 'Where are you based?';
  }
  if (has('role')) value.role = clean(input.role, LIMITS.role);
  if (has('hours')) {
    const h = clean(input.hours, 20);
    value.hours = HOURS.includes(h) ? h : '';
  }
  if (has('bio')) value.bio = cleanMultiline(input.bio, LIMITS.bio);
  if (has('tags')) value.tags = tagList(input.tags);
  if (has('links')) value.links = linkList(input.links);
  if (has('published')) value.published = input.published ? 1 : 0;
  if (has('consent_marketing')) value.consent_marketing = input.consent_marketing ? 1 : 0;

  return { ok: Object.keys(errors).length === 0, value, errors };
}

// ------------------------------------------------------------------- teams --

export const MAX_TEAMS_PER_PERSON = 2;

export function openRoleList(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const group = clean(raw.group, 20);
    if (!isGroup(group)) continue;
    const label = clean(raw.label, LIMITS.role) || GROUPS[group];
    out.push({ label, group });
    if (out.length >= 8) break;
  }
  return out;
}

// Members a lead types in. Some will have cards already, some will never log
// in at all; both are rows, and the email is what decides who gets a link.
export function memberList(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const name = clean(raw.name, LIMITS.name);
    if (!name) continue;
    const key = emailKey(raw.email);
    // One row per address. A lead listing the same person twice is a slip,
    // not an instruction to send two claim links.
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    const group = clean(raw.group, 20);
    out.push({
      name,
      email_key: key || null,
      role: clean(raw.role, LIMITS.role),
      group_key: isGroup(group) ? group : '',
    });
    if (out.length >= LIMITS.members) break;
  }
  return out;
}

export function teamFields(input, { partial = false } = {}) {
  const errors = {};
  const value = {};
  const has = (k) => Object.prototype.hasOwnProperty.call(input, k);

  if (!partial || has('name')) {
    value.name = clean(input.name, LIMITS.teamName);
    if (!value.name) errors.name = 'Give the team a name.';
  }
  // Every Davidson Prize team must include an architect registered with ARB
  // or RIAI. The registration is recorded as given and never verified here:
  // checking it is the Foundation's job at entry, not a form's.
  if (!partial || has('arch_name')) {
    value.arch_name = clean(input.arch_name, LIMITS.name);
    if (!value.arch_name) errors.arch_name = 'Name the registered architect.';
  }
  if (!partial || has('arch_reg')) {
    value.arch_reg = clean(input.arch_reg, 40);
    if (!value.arch_reg) errors.arch_reg = 'Give their ARB or RIAI number.';
  }
  if (has('angle')) value.angle = cleanMultiline(input.angle, LIMITS.angle);
  if (has('join_by')) value.join_by = clean(input.join_by, 40);
  if (has('status')) {
    const st = clean(input.status, 20);
    value.status = st === 'complete' ? 'complete' : 'forming';
  }
  if (has('open_roles')) value.open_roles = openRoleList(input.open_roles);

  return { ok: Object.keys(errors).length === 0, value, errors };
}
