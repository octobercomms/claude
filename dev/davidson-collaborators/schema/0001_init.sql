-- Davidson Prize Collaborators Board, initial schema.
-- D1 (SQLite). Every statement is idempotent so the migration endpoint can be
-- re-run safely; migrations are recorded in schema_migrations either way.

CREATE TABLE IF NOT EXISTS schema_migrations (
  name       TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);

-- ---------------------------------------------------------------- people ---
-- One row per collaborator card. Email is the identity: magic links only,
-- no passwords, so there is no password column by design.
CREATE TABLE IF NOT EXISTS people (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL,
  email             TEXT NOT NULL,
  email_key         TEXT NOT NULL,              -- lowercased, trimmed; uniqueness lives here
  discipline_group  TEXT NOT NULL,              -- arch|film|comms|climate|land|people|product
  role              TEXT NOT NULL DEFAULT '',   -- free text, e.g. "Documentary director"
  region            TEXT NOT NULL DEFAULT '',
  hours             TEXT NOT NULL DEFAULT '',   -- "4-8 hrs/wk"
  bio               TEXT NOT NULL DEFAULT '',
  tags              TEXT NOT NULL DEFAULT '[]', -- JSON array of short strings
  links             TEXT NOT NULL DEFAULT '[]', -- JSON array of {label,url}, max 3. Replaces R2 uploads.
  published         INTEGER NOT NULL DEFAULT 1, -- 0 = held private at the member's request
  moderation        TEXT NOT NULL DEFAULT 'ok', -- ok|held|blocked
  status            TEXT NOT NULL DEFAULT 'available', -- available|team|dormant
  team_id           TEXT,
  cycle             INTEGER NOT NULL,
  confirmed_at      TEXT,                       -- annual reconfirmation
  dormant_cycles    INTEGER NOT NULL DEFAULT 0, -- three consecutive and the record is deleted
  consent_marketing INTEGER NOT NULL DEFAULT 0, -- PECR tick, separate from the card itself
  consent_source    TEXT NOT NULL DEFAULT '',   -- evidence: what they were shown
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  deleted_at        TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS people_email_key ON people (email_key);
CREATE INDEX IF NOT EXISTS people_board ON people (deleted_at, published, moderation, discipline_group);
CREATE INDEX IF NOT EXISTS people_cycle ON people (cycle, status);

-- ----------------------------------------------------------------- teams ---
CREATE TABLE IF NOT EXISTS teams (
  id             TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  cycle          INTEGER NOT NULL,
  lead_person_id TEXT,
  angle          TEXT NOT NULL DEFAULT '',
  arch_name      TEXT NOT NULL DEFAULT '',
  arch_reg       TEXT NOT NULL DEFAULT '',      -- ARB/RIAI number as given, never verified here
  status         TEXT NOT NULL DEFAULT 'forming', -- forming|complete
  join_by        TEXT,
  open_roles     TEXT NOT NULL DEFAULT '[]',    -- JSON array of {label,group}
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  deleted_at     TEXT
);

CREATE INDEX IF NOT EXISTS teams_cycle ON teams (cycle, deleted_at);

-- A member may be someone with a card, or a name the lead typed in who has
-- never logged in. Both are rows here; person_id is null for the latter.
CREATE TABLE IF NOT EXISTS team_members (
  id           TEXT PRIMARY KEY,
  team_id      TEXT NOT NULL,
  person_id    TEXT,
  name         TEXT NOT NULL,
  email_key    TEXT,
  role         TEXT NOT NULL DEFAULT '',
  group_key    TEXT NOT NULL DEFAULT '',
  state        TEXT NOT NULL DEFAULT 'pending', -- pending|confirmed|removed
  invited_at   TEXT,
  confirmed_at TEXT,
  created_at   TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS team_members_team ON team_members (team_id, state);
CREATE INDEX IF NOT EXISTS team_members_person ON team_members (person_id);

-- ------------------------------------------------------------------ auth ---
-- Single-use links. Only the hash is stored, so a database leak does not hand
-- anyone a working login.
CREATE TABLE IF NOT EXISTS auth_tokens (
  token_hash     TEXT PRIMARY KEY,
  kind           TEXT NOT NULL,                 -- login|claim|admin
  person_id      TEXT,
  team_member_id TEXT,
  email_key      TEXT,
  expires_at     TEXT NOT NULL,
  used_at        TEXT,
  created_at     TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS auth_tokens_expiry ON auth_tokens (expires_at);

CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,                  -- hash of the cookie value
  person_id  TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS sessions_person ON sessions (person_id);
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions (expires_at);

-- --------------------------------------------------------------- contact ---
-- Relayed invites and introduction requests. Nobody sees anybody's address.
CREATE TABLE IF NOT EXISTS intros (
  id             TEXT PRIMARY KEY,
  kind           TEXT NOT NULL,                 -- invite|introduction|application
  from_person_id TEXT,
  from_name      TEXT NOT NULL DEFAULT '',
  from_email_key TEXT,
  to_person_id   TEXT NOT NULL,
  team_id        TEXT,
  message        TEXT NOT NULL DEFAULT '',
  state          TEXT NOT NULL DEFAULT 'sent',  -- sent|failed|blocked
  created_at     TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS intros_to ON intros (to_person_id, created_at);

-- ---------------------------------------------------------------- events ---
-- Append-only. Consent evidence and an audit trail for anything a data subject
-- might later ask about. No message bodies, no addresses in plain text.
CREATE TABLE IF NOT EXISTS events (
  id         TEXT PRIMARY KEY,
  at         TEXT NOT NULL,
  kind       TEXT NOT NULL,
  subject_id TEXT,
  detail     TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS events_subject ON events (subject_id, at);
CREATE INDEX IF NOT EXISTS events_kind ON events (kind, at);

-- -------------------------------------------------------------- settings ---
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

INSERT OR IGNORE INTO settings (key, value) VALUES ('cycle', '2027');
INSERT OR IGNORE INTO settings (key, value) VALUES ('board_open', '1');
