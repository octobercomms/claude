-- Rows that row-level security would make invisible.
--
-- Run against production READ-ONLY, BEFORE migration 275.
--
-- These 19 tables reach their tenant through a nullable column. NULL IN (...)
-- is NULL, not true, so a row with nothing in that column matches no policy
-- and is visible to nobody once the gate closes. For a boundary that is the
-- right way to fail; on a table that holds such rows it is data disappearing
-- from the application with no error anywhere.
--
-- Every count should be 0. Any that is not needs a decision before 275 runs:
-- give those rows an owner, or accept that they go dark. A NULL client_id on
-- recordings or transcripts is the likely case, and the likely answer is a
-- backfill, not acceptance.
--
--   psql "$DATABASE_URL" -f scripts/rls-null-parents.sql
--
-- Reads counts only and changes nothing.

SELECT 'api_cost_events' AS table_name, 'client_id' AS join_column, count(*) AS rows_that_would_vanish FROM api_cost_events WHERE client_id IS NULL
UNION ALL
SELECT 'audio_cleanups' AS table_name, 'client_id' AS join_column, count(*) AS rows_that_would_vanish FROM audio_cleanups WHERE client_id IS NULL
UNION ALL
SELECT 'citation_structure_scans' AS table_name, 'client_id' AS join_column, count(*) AS rows_that_would_vanish FROM citation_structure_scans WHERE client_id IS NULL
UNION ALL
SELECT 'design_projects' AS table_name, 'client_id' AS join_column, count(*) AS rows_that_would_vanish FROM design_projects WHERE client_id IS NULL
UNION ALL
SELECT 'outreach_contacts' AS table_name, 'client_id' AS join_column, count(*) AS rows_that_would_vanish FROM outreach_contacts WHERE client_id IS NULL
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
