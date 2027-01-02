-- Give the press contact database an owner of its own.
--
-- Of the 19 tables that reach their tenant through a nullable column, this is
-- the only one where the code still produces NULLs by design. Five of its ten
-- insert sites omit client_id entirely: pressImport, mediaAssistant, pr,
-- oooSuggestions and prAddon. That is not a defect to backfill. A journalist
-- belongs to the agency's press database, not to one of the agency's clients,
-- and the same journalist is pitched on behalf of several clients over time,
-- which is what outreach_contact_clients records.
--
-- So client_id on this table is an attribution, not an owner, and RLS needs an
-- owner. Backfilling a client onto every journalist would invent a fact, and
-- the next import would produce another dark row an hour later. The column is
-- the fix: organisation_id says the press list belongs to the agency, and
-- client_id stays what it is, optional and narrower.
--
-- Three child tables reach their tenant through contact_id -> this table:
-- pr_engagement, pr_sent_thanks and pr_thank_feedback. They need no change.
-- Every one of their insert sites supplies contact_id, and their policies read
-- contact_id IN (SELECT id FROM outreach_contacts), which keeps working: the
-- subquery returns this tenant's contacts, whatever rule made them visible.
--
-- Two readers look this table up before any tenant is known, and both stop
-- working under an organisation policy because the identity escape in 276
-- reaches only users and clients. They are converted to per-tenant iteration
-- in the same commit: clientsForContact in tenantScope.js and
-- contactForSesMessage in bounceHandler.js. The escape is deliberately not
-- widened to carry contact data.

ALTER TABLE outreach_contacts ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE outreach_contacts ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;

-- Backfill, in order of how much the row tells us about its owner:
--   1. its own client's organisation
--   2. the organisation of any client it has been pitched on behalf of
--   3. the install's organisation, for a journalist linked to nothing yet
UPDATE outreach_contacts oc
   SET organisation_id = c.organisation_id
  FROM clients c
 WHERE oc.client_id = c.id
   AND oc.organisation_id IS NULL
   AND c.organisation_id IS NOT NULL;

UPDATE outreach_contacts oc
   SET organisation_id = sub.organisation_id
  FROM (
    SELECT occ.contact_id, MIN(c.organisation_id::text)::uuid AS organisation_id
      FROM outreach_contact_clients occ
      JOIN clients c ON c.id = occ.client_id
     WHERE c.organisation_id IS NOT NULL
     GROUP BY occ.contact_id
  ) AS sub
 WHERE oc.id = sub.contact_id
   AND oc.organisation_id IS NULL;

UPDATE outreach_contacts
   SET organisation_id = (
     SELECT id FROM organisations
      WHERE is_active = TRUE
      ORDER BY (slug = 'october') DESC, created_at
      LIMIT 1
   )
 WHERE organisation_id IS NULL
   AND EXISTS (SELECT 1 FROM organisations WHERE is_active = TRUE);

-- The policy now reads the owner rather than chasing the attribution.
ALTER TABLE outreach_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE outreach_contacts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON outreach_contacts;
CREATE POLICY tenant_isolation ON outreach_contacts FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);
