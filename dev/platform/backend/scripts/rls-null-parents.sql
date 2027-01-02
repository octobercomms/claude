-- Rows that row-level security would make invisible.
--
-- Run against production READ-ONLY, BEFORE deploying migrations 272 to 279.
--
--   psql "$DATABASE_URL" -f scripts/rls-null-parents.sql
--
-- Reads counts only and changes nothing.
--
-- These 18 tables reach their tenant through a nullable column. NULL IN (...)
-- is NULL, not true, so a row with nothing in that column matches no policy
-- and is visible to nobody once the gate closes: not to another tenant, which
-- is right, and not to its owner either, which is the bug. Nothing errors and
-- nothing is logged. The row is just not in the answer any more.
--
-- Every count should be 0. Any that is not needs a decision before 275 runs.
--
-- What changed on 1 January 2027. This list had 19 tables. outreach_contacts
-- came off it because its NULLs were not a defect: five of its ten insert
-- sites omit client_id on purpose, because a journalist belongs to the
-- agency's press list rather than to one of its clients. Backfilling a client
-- onto every journalist would have invented a fact and the next import would
-- have produced another dark row within the hour. Migration 278 gave that
-- table an organisation_id of its own instead.
--
-- The 18 below are the opposite case: every insert site in the code supplies
-- the parent column, so anything NULL here is historical rather than ongoing.
-- That is what makes a backfill the right answer for these, and it is also why
-- the counts matter. A NULL row here cannot be attributed by SQL, because
-- nothing in it records which client it belonged to. If a count comes back
-- non-zero, the choice is per table: give the table its own organisation_id
-- the way 278 did, or accept the loss for rows nobody can place.
--
-- migrations/279 sets NOT NULL on all 44 organisation_id columns, which stops
-- the equivalent hole recurring on the tables that own their tenant directly.
-- It does nothing for the nullable parents below, which is what this file is
-- still for.

SELECT 'api_cost_events' AS table_name, 'client_id' AS join_column, count(*) AS rows_that_would_vanish FROM api_cost_events WHERE client_id IS NULL
UNION ALL
SELECT 'audio_cleanups' AS table_name, 'client_id' AS join_column, count(*) AS rows_that_would_vanish FROM audio_cleanups WHERE client_id IS NULL
UNION ALL
SELECT 'citation_structure_scans' AS table_name, 'client_id' AS join_column, count(*) AS rows_that_would_vanish FROM citation_structure_scans WHERE client_id IS NULL
UNION ALL
SELECT 'design_projects' AS table_name, 'client_id' AS join_column, count(*) AS rows_that_would_vanish FROM design_projects WHERE client_id IS NULL
UNION ALL
SELECT 'outreach_reply_catchup' AS table_name, 'client_id' AS join_column, count(*) AS rows_that_would_vanish FROM outreach_reply_catchup WHERE client_id IS NULL
UNION ALL
SELECT 'pr_engagement' AS table_name, 'contact_id' AS join_column, count(*) AS rows_that_would_vanish FROM pr_engagement WHERE contact_id IS NULL
UNION ALL
SELECT 'pr_sent_thanks' AS table_name, 'contact_id' AS join_column, count(*) AS rows_that_would_vanish FROM pr_sent_thanks WHERE contact_id IS NULL
UNION ALL
SELECT 'pr_thank_feedback' AS table_name, 'contact_id' AS join_column, count(*) AS rows_that_would_vanish FROM pr_thank_feedback WHERE contact_id IS NULL
UNION ALL
SELECT 'press_interest_alerts' AS table_name, 'client_id' AS join_column, count(*) AS rows_that_would_vanish FROM press_interest_alerts WHERE client_id IS NULL
UNION ALL
SELECT 'prospecting_audit' AS table_name, 'client_id' AS join_column, count(*) AS rows_that_would_vanish FROM prospecting_audit WHERE client_id IS NULL
UNION ALL
SELECT 'prospecting_campaigns' AS table_name, 'client_id' AS join_column, count(*) AS rows_that_would_vanish FROM prospecting_campaigns WHERE client_id IS NULL
UNION ALL
SELECT 'prospecting_identities' AS table_name, 'client_id' AS join_column, count(*) AS rows_that_would_vanish FROM prospecting_identities WHERE client_id IS NULL
UNION ALL
SELECT 'prospecting_suppression' AS table_name, 'client_id' AS join_column, count(*) AS rows_that_would_vanish FROM prospecting_suppression WHERE client_id IS NULL
UNION ALL
SELECT 'recordings' AS table_name, 'client_id' AS join_column, count(*) AS rows_that_would_vanish FROM recordings WHERE client_id IS NULL
UNION ALL
SELECT 'shopify_app_events' AS table_name, 'client_id' AS join_column, count(*) AS rows_that_would_vanish FROM shopify_app_events WHERE client_id IS NULL
UNION ALL
SELECT 'transcripts' AS table_name, 'client_id' AS join_column, count(*) AS rows_that_would_vanish FROM transcripts WHERE client_id IS NULL
UNION ALL
SELECT 'trending_sounds_snapshots' AS table_name, 'client_id' AS join_column, count(*) AS rows_that_would_vanish FROM trending_sounds_snapshots WHERE client_id IS NULL
UNION ALL
SELECT 'visualise_presets' AS table_name, 'client_id' AS join_column, count(*) AS rows_that_would_vanish FROM visualise_presets WHERE client_id IS NULL
ORDER BY 3 DESC, 1;
