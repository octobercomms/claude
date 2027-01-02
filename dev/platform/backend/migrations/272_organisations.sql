-- Organisations: the tenant boundary for Corbel.
--
-- Until now one install meant one agency, so "who is asking" only ever had to
-- separate users from each other, never one agency's data from another's.
-- Corbel is licensed to other agencies, so the organisation becomes the unit
-- that owns clients, users, branding and spend.
--
-- This migration only puts the columns in place and backfills October as the
-- first organisation. Enforcement (row-level security) comes after, once every
-- row has an owner — policies added before the backfill would lock the app out
-- of its own data mid-deploy.

CREATE TABLE IF NOT EXISTS organisations (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name          VARCHAR(120) NOT NULL,
  slug          VARCHAR(60)  NOT NULL UNIQUE,

  -- Branding, read by the frontend to reskin per tenant. Null falls back to
  -- Corbel's own look rather than October's — the product is the default now.
  logo_url      TEXT,
  accent_colour VARCHAR(9),

  -- No spend cap column, deliberately. Each licensee brings their own provider
  -- keys, so they are billed directly by Anthropic, HeyGen and the rest and we
  -- never carry their cost. That removes the need for caps, usage billing and
  -- chasing an overspend, and it makes an install inert until its keys are in:
  -- a tenant with no keys can do nothing rather than spend on our account.

  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Per-tenant setting overrides. Deliberately NOT a column on
-- platform_settings: `key` is that table's primary key, a composite key would
-- need NULLs in a primary key (which Postgres refuses), and a sentinel row for
-- "global" would change the meaning of every one of the ~1,879 existing reads.
-- This way getSetting() keeps working untouched and only callers that need a
-- tenant override reach for the override.
CREATE TABLE IF NOT EXISTS organisation_settings (
  organisation_id UUID NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  key             VARCHAR(100) NOT NULL,
  value           TEXT NOT NULL,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organisation_id, key)
);

ALTER TABLE clients ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE users   ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);

-- Backfill: everything that exists today belongs to October.
-- October's id is fixed rather than generated. Fixtures, seeds and the
-- super-admin tooling all need to name the first organisation, and a known
-- constant beats each of them running a subquery to find out which row it is.
INSERT INTO organisations (id, name, slug, is_active)
VALUES ('0c70be40-0000-4000-8000-000000000001', 'October Communications', 'october', TRUE)
ON CONFLICT (slug) DO NOTHING;

UPDATE clients SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october')
WHERE organisation_id IS NULL;

UPDATE users SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october')
WHERE organisation_id IS NULL;

-- Strict from here on. A client or user with no organisation is invisible once
-- row-level security is on, so an orphan is a silent bug; let the database
-- refuse one instead of letting it sit there looking fine.
ALTER TABLE clients ALTER COLUMN organisation_id SET NOT NULL;
ALTER TABLE users   ALTER COLUMN organisation_id SET NOT NULL;

CREATE INDEX IF NOT EXISTS clients_organisation_idx ON clients (organisation_id);
CREATE INDEX IF NOT EXISTS users_organisation_idx   ON users (organisation_id);
