-- Internal and new-business time.
--
-- time_entries.client_id was NOT NULL, so every hour had to belong to a
-- client. Answering a licensee's question, writing a proposal, fixing the
-- website, interviewing: none of it could be recorded, so retainer burn was
-- measured against a denominator that silently excluded all of it.
--
-- THE TRAP THIS AVOIDS. time_entries has no organisation_id. It was scoped
-- entirely through `client_id IN (SELECT id FROM clients)` (migration 275).
-- Simply dropping NOT NULL would therefore make every internal entry
-- invisible to EVERY reader, its owner included, because `NULL IN (...)` is
-- never true — the same null-parent failure scripts/rls-null-parents.sql
-- exists to find. So the column is added and the policy moves onto it.
--
-- The policy now scopes on organisation_id rather than through clients. That
-- is stricter, not looser: a client row and its time entries are in the same
-- tenant by construction, and an entry with no client still has an owner.

ALTER TABLE time_entries ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE time_entries ALTER COLUMN organisation_id
  SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;

-- Backfill from the client that already owns the row, before anything is
-- allowed in without one.
UPDATE time_entries t SET organisation_id = c.organisation_id
  FROM clients c WHERE c.id = t.client_id AND t.organisation_id IS NULL;

-- Any entry whose client has since gone is October's: this table predates
-- tenancy and October is the only tenant that has ever logged time.
UPDATE time_entries SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october')
 WHERE organisation_id IS NULL;

ALTER TABLE time_entries ALTER COLUMN organisation_id SET NOT NULL;

-- What the hour was against. 'client' keeps every existing row correct.
ALTER TABLE time_entries ADD COLUMN IF NOT EXISTS kind VARCHAR(12) NOT NULL DEFAULT 'client';

DO $$ BEGIN
  ALTER TABLE time_entries ADD CONSTRAINT time_entries_kind_check
    CHECK (kind IN ('client', 'internal', 'new_business'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE time_entries ALTER COLUMN client_id DROP NOT NULL;

-- kind and client_id must agree. Without this the table grows two ways of
-- saying the same thing: a 'client' row with no client, and an 'internal' row
-- with one. Both would then have to be handled everywhere they are read.
DO $$ BEGIN
  ALTER TABLE time_entries ADD CONSTRAINT time_entries_kind_client_agree
    CHECK ((kind = 'client') = (client_id IS NOT NULL));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DROP POLICY IF EXISTS tenant_isolation ON time_entries;
CREATE POLICY tenant_isolation ON time_entries FOR ALL
  USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid)
  WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

-- Reading a person's own non-client time, which the client_id index cannot serve.
CREATE INDEX IF NOT EXISTS idx_time_entries_kind_date
  ON time_entries (organisation_id, kind, entry_date DESC);

COMMENT ON COLUMN time_entries.kind IS
  'client | internal | new_business. Non-client hours carry no client_id; the check constraint enforces the pair.';
