-- The last three tables that produce rows nobody can see.
--
-- The read-only count on production, run 2 January 2027 before any of
-- migrations 272-281 were deployed, came back non-zero on exactly three of
-- the eighteen parent-scoped tables:
--
--   api_cost_events            51,983
--   trending_sounds_snapshots       9
--   visualise_presets               1
--
-- The other fifteen were 0, which is what made a backfill the right answer
-- for them. These three are not the same case. In all three the code writes
-- NULL on purpose and goes on doing so, so a backfill would invent a fact and
-- the next insert would produce another dark row within the hour. That is the
-- outreach_contacts argument again, reached the same way: by reading the
-- insert sites rather than the row counts.
--
--   api_cost_events. recordApiCost() in services/costLog.js declares
--   `clientId = null` as a DEFAULT parameter, so every caller that logs
--   platform-level AI spend — the spend check against our own Anthropic bill,
--   anything run outside a client — stores NULL by design. 51,983 rows is not
--   lost client data; it is the install's own cost ledger. Attributing it to
--   a client would corrupt the one number it exists to report.
--
--   trending_sounds_snapshots. refreshTrendingSounds() passes
--   `clientId || null`. A trending-sounds snapshot is per REGION, and the
--   region-level snapshot with no client is the shared one every client of
--   that tenant reads. Nine rows, all legitimately unattributed.
--
--   visualise_presets. The single NULL row is seeded by migration 125 itself,
--   with `scope = 'shared'` and an explicit comment saying it is stored
--   without a client_id so it is available to everyone without a lookup. The
--   gate would have hidden a preset from the tenant that owns it, and from the
--   migration that created it.
--
-- So client_id on these three is an attribution, not an owner, and RLS needs
-- an owner. organisation_id says the row belongs to the agency; client_id
-- stays what it is, optional and narrower.
--
-- Why this is a gate and not a cleanup, once more: deploying 275 onto these
-- rows leaks nothing. It hides them from their rightful owner, silently, with
-- no error and no log, because NULL IN (...) is NULL rather than true. The
-- cost ledger would simply have reported 51,983 fewer events.

-- ── api_cost_events ──────────────────────────────────────────────────────────
ALTER TABLE api_cost_events ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE api_cost_events ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;

UPDATE api_cost_events e
   SET organisation_id = c.organisation_id
  FROM clients c
 WHERE e.client_id = c.id
   AND e.organisation_id IS NULL
   AND c.organisation_id IS NOT NULL;

-- Everything still unowned is the install's own spend. On this install that is
-- October; on a fresh one it is whichever organisation exists, and on an empty
-- database there is nothing to update.
UPDATE api_cost_events
   SET organisation_id = (SELECT id FROM organisations ORDER BY created_at LIMIT 1)
 WHERE organisation_id IS NULL;

ALTER TABLE api_cost_events ALTER COLUMN organisation_id SET NOT NULL;

DROP POLICY IF EXISTS tenant_isolation ON api_cost_events;
CREATE POLICY tenant_isolation ON api_cost_events FOR ALL
  USING (organisation_id = NULLIF(current_setting('app.organisation_id', true), '')::uuid)
  WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true), '')::uuid);

CREATE INDEX IF NOT EXISTS idx_api_cost_events_org ON api_cost_events(organisation_id, ts DESC);

-- ── trending_sounds_snapshots ────────────────────────────────────────────────
ALTER TABLE trending_sounds_snapshots ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE trending_sounds_snapshots ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;

UPDATE trending_sounds_snapshots t
   SET organisation_id = c.organisation_id
  FROM clients c
 WHERE t.client_id = c.id
   AND t.organisation_id IS NULL
   AND c.organisation_id IS NOT NULL;

UPDATE trending_sounds_snapshots
   SET organisation_id = (SELECT id FROM organisations ORDER BY created_at LIMIT 1)
 WHERE organisation_id IS NULL;

ALTER TABLE trending_sounds_snapshots ALTER COLUMN organisation_id SET NOT NULL;

DROP POLICY IF EXISTS tenant_isolation ON trending_sounds_snapshots;
CREATE POLICY tenant_isolation ON trending_sounds_snapshots FOR ALL
  USING (organisation_id = NULLIF(current_setting('app.organisation_id', true), '')::uuid)
  WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true), '')::uuid);

-- ── visualise_presets ────────────────────────────────────────────────────────
ALTER TABLE visualise_presets ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE visualise_presets ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;

UPDATE visualise_presets v
   SET organisation_id = c.organisation_id
  FROM clients c
 WHERE v.client_id = c.id
   AND v.organisation_id IS NULL
   AND c.organisation_id IS NOT NULL;

UPDATE visualise_presets
   SET organisation_id = (SELECT id FROM organisations ORDER BY created_at LIMIT 1)
 WHERE organisation_id IS NULL;

ALTER TABLE visualise_presets ALTER COLUMN organisation_id SET NOT NULL;

DROP POLICY IF EXISTS tenant_isolation ON visualise_presets;
CREATE POLICY tenant_isolation ON visualise_presets FOR ALL
  USING (organisation_id = NULLIF(current_setting('app.organisation_id', true), '')::uuid)
  WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true), '')::uuid);
