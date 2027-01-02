-- Close the gate: row-level security on all 208 tenant tables.
--
-- FORCE, not just ENABLE, on every one. deploy.sh creates the app's database
-- user and runs the migrations as it, which makes the app the OWNER of every
-- table, and an owner bypasses ENABLE entirely. Proven with a probe table, not
-- taken from the documentation: owner with ENABLE saw 2 of 2 rows it should
-- not have seen; with FORCE, 1 of 2, correctly. A superuser bypasses even
-- FORCE, which is why nothing here may run as one (see the agent guide).
--
-- Three shapes, and every table gets exactly one:
--
--   direct      (46)  the tenant is on the row
--   via_clients (120) the row belongs to a client, and clients is itself
--                     filtered, so this inherits
--   via_parent  (42)  the row belongs to a parent that is itself filtered
--   global      (7)   no tenant, no policy
--
-- The inheriting shapes say nothing about organisations. They do not need to:
-- a policy's subquery is itself subject to that table's policies, so filtering
-- cascades down the foreign keys from the one comparison against the
-- connection setting. Verified as an ordinary role, because the first attempt
-- ran as postgres and returned both tenants' rows while appearing to pass.
--
-- Measured rather than assumed: on 200k rows a joined policy runs 15-20%
-- slower than a direct comparison on a full scan (10.8ms against 9.27ms) and
-- identically on an indexed lookup. Not worth denormalising a tenant column
-- onto 120 tables and owning the job of keeping it in step.
--
-- USING and WITH CHECK both, via FOR ALL. USING alone governs what a query can
-- read, update and delete; without WITH CHECK any tenant could INSERT a row
-- belonging to any other. A read-only gate is not a gate.
--
-- Which column a table hangs off was not chosen alphabetically. The first pass
-- did, and it picked assigned_to for outreach_tasks, created_by for the
-- visualise tables, dismissed_by for pr_outlet_dedup_dismissals: actor
-- references, not ownership. A policy on assigned_to hides every unassigned
-- task. Structural parents win over actor columns, NOT NULL wins over
-- nullable, and the choice is re-ranked once every table is classified, since
-- the first pass settles some tables before their real parent is known.
--
-- No super-admin bypass. October administering another tenant's data has no
-- code path yet, and an escape hatch written into every policy before anything
-- uses it is a hole with no test over it. requestContext.isSuperAdmin() is
-- stubbed for when those screens exist; add it then, with the tests.
--
-- 19 tables reach their tenant through a nullable column, so a row with a
-- NULL there matches no policy and is visible to nobody. Right way round for a
-- boundary, but on a table holding such rows it hides real data with no error.
-- The counts could not be checked from here: run scripts/rls-null-parents.sql
-- against production BEFORE this migration and read what it reports.

ALTER TABLE acct_bank_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE acct_bank_accounts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON acct_bank_accounts;
CREATE POLICY tenant_isolation ON acct_bank_accounts FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE acct_confirmations ENABLE ROW LEVEL SECURITY;
ALTER TABLE acct_confirmations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON acct_confirmations;
CREATE POLICY tenant_isolation ON acct_confirmations FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE acct_digests ENABLE ROW LEVEL SECURITY;
ALTER TABLE acct_digests FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON acct_digests;
CREATE POLICY tenant_isolation ON acct_digests FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE acct_drive_subfolders ENABLE ROW LEVEL SECURITY;
ALTER TABLE acct_drive_subfolders FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON acct_drive_subfolders;
CREATE POLICY tenant_isolation ON acct_drive_subfolders FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE acct_extension_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE acct_extension_tokens FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON acct_extension_tokens;
CREATE POLICY tenant_isolation ON acct_extension_tokens FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE acct_fx_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE acct_fx_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON acct_fx_events;
CREATE POLICY tenant_isolation ON acct_fx_events FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE acct_invoice_matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE acct_invoice_matches FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON acct_invoice_matches;
CREATE POLICY tenant_isolation ON acct_invoice_matches FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE acct_precode_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE acct_precode_log FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON acct_precode_log;
CREATE POLICY tenant_isolation ON acct_precode_log FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE acct_reconcile_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE acct_reconcile_queue FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON acct_reconcile_queue;
CREATE POLICY tenant_isolation ON acct_reconcile_queue FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE acct_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE acct_rules FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON acct_rules;
CREATE POLICY tenant_isolation ON acct_rules FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE acct_supplier_codings ENABLE ROW LEVEL SECURITY;
ALTER TABLE acct_supplier_codings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON acct_supplier_codings;
CREATE POLICY tenant_isolation ON acct_supplier_codings FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE acct_suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE acct_suppliers FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON acct_suppliers;
CREATE POLICY tenant_isolation ON acct_suppliers FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE acct_tax_deadlines ENABLE ROW LEVEL SECURITY;
ALTER TABLE acct_tax_deadlines FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON acct_tax_deadlines;
CREATE POLICY tenant_isolation ON acct_tax_deadlines FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE acct_vat_exceptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE acct_vat_exceptions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON acct_vat_exceptions;
CREATE POLICY tenant_isolation ON acct_vat_exceptions FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE ad_creative_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE ad_creative_batches FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON ad_creative_batches;
CREATE POLICY tenant_isolation ON ad_creative_batches FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE ad_creative_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE ad_creative_images FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON ad_creative_images;
CREATE POLICY tenant_isolation ON ad_creative_images FOR ALL USING (creative_id IN (SELECT id FROM ad_creatives)) WITH CHECK (creative_id IN (SELECT id FROM ad_creatives));

ALTER TABLE ad_creatives ENABLE ROW LEVEL SECURITY;
ALTER TABLE ad_creatives FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON ad_creatives;
CREATE POLICY tenant_isolation ON ad_creatives FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE ad_resize_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE ad_resize_batches FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON ad_resize_batches;
CREATE POLICY tenant_isolation ON ad_resize_batches FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE agent_readiness_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_readiness_runs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON agent_readiness_runs;
CREATE POLICY tenant_isolation ON agent_readiness_runs FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE ai_seo_article_scans ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_seo_article_scans FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON ai_seo_article_scans;
CREATE POLICY tenant_isolation ON ai_seo_article_scans FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE ai_seo_keyword_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_seo_keyword_targets FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON ai_seo_keyword_targets;
CREATE POLICY tenant_isolation ON ai_seo_keyword_targets FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE ai_task_budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_task_budgets FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON ai_task_budgets;
CREATE POLICY tenant_isolation ON ai_task_budgets FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE ai_visibility_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_visibility_alerts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON ai_visibility_alerts;
CREATE POLICY tenant_isolation ON ai_visibility_alerts FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE ai_visibility_prompts ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_visibility_prompts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON ai_visibility_prompts;
CREATE POLICY tenant_isolation ON ai_visibility_prompts FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE ai_visibility_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_visibility_runs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON ai_visibility_runs;
CREATE POLICY tenant_isolation ON ai_visibility_runs FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE aio_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE aio_history FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON aio_history;
CREATE POLICY tenant_isolation ON aio_history FOR ALL USING (keyword_id IN (SELECT id FROM seo_keywords)) WITH CHECK (keyword_id IN (SELECT id FROM seo_keywords));

ALTER TABLE api_cost_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_cost_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON api_cost_events;
CREATE POLICY tenant_isolation ON api_cost_events FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE approval_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE approval_links FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON approval_links;
CREATE POLICY tenant_isolation ON approval_links FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE approval_responses ENABLE ROW LEVEL SECURITY;
ALTER TABLE approval_responses FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON approval_responses;
CREATE POLICY tenant_isolation ON approval_responses FOR ALL USING (link_id IN (SELECT id FROM approval_links)) WITH CHECK (link_id IN (SELECT id FROM approval_links));

ALTER TABLE audience_customer_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE audience_customer_contacts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON audience_customer_contacts;
CREATE POLICY tenant_isolation ON audience_customer_contacts FOR ALL USING (segment_id IN (SELECT id FROM audience_segments)) WITH CHECK (segment_id IN (SELECT id FROM audience_segments));

ALTER TABLE audience_postcode_cache ENABLE ROW LEVEL SECURITY;
ALTER TABLE audience_postcode_cache FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON audience_postcode_cache;
CREATE POLICY tenant_isolation ON audience_postcode_cache FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE audience_segments ENABLE ROW LEVEL SECURITY;
ALTER TABLE audience_segments FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON audience_segments;
CREATE POLICY tenant_isolation ON audience_segments FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE audio_cleanups ENABLE ROW LEVEL SECURITY;
ALTER TABLE audio_cleanups FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON audio_cleanups;
CREATE POLICY tenant_isolation ON audio_cleanups FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE backlink_prospects ENABLE ROW LEVEL SECURITY;
ALTER TABLE backlink_prospects FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON backlink_prospects;
CREATE POLICY tenant_isolation ON backlink_prospects FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE booking_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking_settings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON booking_settings;
CREATE POLICY tenant_isolation ON booking_settings FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE bookings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON bookings;
CREATE POLICY tenant_isolation ON bookings FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE brand_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE brand_assets FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON brand_assets;
CREATE POLICY tenant_isolation ON brand_assets FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE brand_voice_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE brand_voice_profiles FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON brand_voice_profiles;
CREATE POLICY tenant_isolation ON brand_voice_profiles FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE checker_samples ENABLE ROW LEVEL SECURITY;
ALTER TABLE checker_samples FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON checker_samples;
CREATE POLICY tenant_isolation ON checker_samples FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE citation_structure_scans ENABLE ROW LEVEL SECURITY;
ALTER TABLE citation_structure_scans FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON citation_structure_scans;
CREATE POLICY tenant_isolation ON citation_structure_scans FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE clarity_cro_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE clarity_cro_reports FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON clarity_cro_reports;
CREATE POLICY tenant_isolation ON clarity_cro_reports FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE client_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_assets FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON client_assets;
CREATE POLICY tenant_isolation ON client_assets FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE client_chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_chat_messages FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON client_chat_messages;
CREATE POLICY tenant_isolation ON client_chat_messages FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE client_clarity ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_clarity FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON client_clarity;
CREATE POLICY tenant_isolation ON client_clarity FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE client_competitors ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_competitors FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON client_competitors;
CREATE POLICY tenant_isolation ON client_competitors FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE client_context_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_context_log FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON client_context_log;
CREATE POLICY tenant_isolation ON client_context_log FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE client_icp_intelligence ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_icp_intelligence FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON client_icp_intelligence;
CREATE POLICY tenant_isolation ON client_icp_intelligence FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE client_retainers ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_retainers FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON client_retainers;
CREATE POLICY tenant_isolation ON client_retainers FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE client_strategy ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_strategy FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON client_strategy;
CREATE POLICY tenant_isolation ON client_strategy FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE client_subreddits ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_subreddits FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON client_subreddits;
CREATE POLICY tenant_isolation ON client_subreddits FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE client_suite_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_suite_progress FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON client_suite_progress;
CREATE POLICY tenant_isolation ON client_suite_progress FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE clients FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON clients;
CREATE POLICY tenant_isolation ON clients FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE competitor_ad_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE competitor_ad_runs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON competitor_ad_runs;
CREATE POLICY tenant_isolation ON competitor_ad_runs FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE competitor_page_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE competitor_page_snapshots FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON competitor_page_snapshots;
CREATE POLICY tenant_isolation ON competitor_page_snapshots FOR ALL USING (page_id IN (SELECT id FROM competitor_pages)) WITH CHECK (page_id IN (SELECT id FROM competitor_pages));

ALTER TABLE competitor_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE competitor_pages FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON competitor_pages;
CREATE POLICY tenant_isolation ON competitor_pages FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE competitor_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE competitor_posts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON competitor_posts;
CREATE POLICY tenant_isolation ON competitor_posts FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE composition_batch_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE composition_batch_items FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON composition_batch_items;
CREATE POLICY tenant_isolation ON composition_batch_items FOR ALL USING (batch_id IN (SELECT id FROM composition_batches)) WITH CHECK (batch_id IN (SELECT id FROM composition_batches));

ALTER TABLE composition_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE composition_batches FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON composition_batches;
CREATE POLICY tenant_isolation ON composition_batches FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE composition_renders ENABLE ROW LEVEL SECURITY;
ALTER TABLE composition_renders FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON composition_renders;
CREATE POLICY tenant_isolation ON composition_renders FOR ALL USING (composition_id IN (SELECT id FROM compositions)) WITH CHECK (composition_id IN (SELECT id FROM compositions));

ALTER TABLE compositions ENABLE ROW LEVEL SECURITY;
ALTER TABLE compositions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON compositions;
CREATE POLICY tenant_isolation ON compositions FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE connectors ENABLE ROW LEVEL SECURITY;
ALTER TABLE connectors FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON connectors;
CREATE POLICY tenant_isolation ON connectors FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE contact_tidy_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE contact_tidy_runs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON contact_tidy_runs;
CREATE POLICY tenant_isolation ON contact_tidy_runs FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE content_audits ENABLE ROW LEVEL SECURITY;
ALTER TABLE content_audits FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON content_audits;
CREATE POLICY tenant_isolation ON content_audits FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE content_autopilot ENABLE ROW LEVEL SECURITY;
ALTER TABLE content_autopilot FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON content_autopilot;
CREATE POLICY tenant_isolation ON content_autopilot FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE content_autopilot_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE content_autopilot_runs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON content_autopilot_runs;
CREATE POLICY tenant_isolation ON content_autopilot_runs FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE content_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE content_drafts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON content_drafts;
CREATE POLICY tenant_isolation ON content_drafts FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE content_image_styles ENABLE ROW LEVEL SECURITY;
ALTER TABLE content_image_styles FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON content_image_styles;
CREATE POLICY tenant_isolation ON content_image_styles FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE content_knowledge ENABLE ROW LEVEL SECURITY;
ALTER TABLE content_knowledge FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON content_knowledge;
CREATE POLICY tenant_isolation ON content_knowledge FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE content_publications ENABLE ROW LEVEL SECURITY;
ALTER TABLE content_publications FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON content_publications;
CREATE POLICY tenant_isolation ON content_publications FOR ALL USING (draft_id IN (SELECT id FROM content_drafts)) WITH CHECK (draft_id IN (SELECT id FROM content_drafts));

ALTER TABLE content_redirects ENABLE ROW LEVEL SECURITY;
ALTER TABLE content_redirects FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON content_redirects;
CREATE POLICY tenant_isolation ON content_redirects FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE content_style_references ENABLE ROW LEVEL SECURITY;
ALTER TABLE content_style_references FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON content_style_references;
CREATE POLICY tenant_isolation ON content_style_references FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE content_topic_clusters ENABLE ROW LEVEL SECURITY;
ALTER TABLE content_topic_clusters FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON content_topic_clusters;
CREATE POLICY tenant_isolation ON content_topic_clusters FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE content_topic_maps ENABLE ROW LEVEL SECURITY;
ALTER TABLE content_topic_maps FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON content_topic_maps;
CREATE POLICY tenant_isolation ON content_topic_maps FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE design_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE design_pages FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON design_pages;
CREATE POLICY tenant_isolation ON design_pages FOR ALL USING (project_id IN (SELECT id FROM design_projects)) WITH CHECK (project_id IN (SELECT id FROM design_projects));

ALTER TABLE design_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE design_projects FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON design_projects;
CREATE POLICY tenant_isolation ON design_projects FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE dfs_anchors ENABLE ROW LEVEL SECURITY;
ALTER TABLE dfs_anchors FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON dfs_anchors;
CREATE POLICY tenant_isolation ON dfs_anchors FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE dfs_backlinks_summary ENABLE ROW LEVEL SECURITY;
ALTER TABLE dfs_backlinks_summary FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON dfs_backlinks_summary;
CREATE POLICY tenant_isolation ON dfs_backlinks_summary FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE dfs_referring_domains ENABLE ROW LEVEL SECURITY;
ALTER TABLE dfs_referring_domains FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON dfs_referring_domains;
CREATE POLICY tenant_isolation ON dfs_referring_domains FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE edit_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE edit_jobs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON edit_jobs;
CREATE POLICY tenant_isolation ON edit_jobs FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE gsc_page_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE gsc_page_stats FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON gsc_page_stats;
CREATE POLICY tenant_isolation ON gsc_page_stats FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE gtm_baselines ENABLE ROW LEVEL SECURITY;
ALTER TABLE gtm_baselines FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON gtm_baselines;
CREATE POLICY tenant_isolation ON gtm_baselines FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE heygen_reels ENABLE ROW LEVEL SECURITY;
ALTER TABLE heygen_reels FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON heygen_reels;
CREATE POLICY tenant_isolation ON heygen_reels FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE ig_outreach_prospects ENABLE ROW LEVEL SECURITY;
ALTER TABLE ig_outreach_prospects FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON ig_outreach_prospects;
CREATE POLICY tenant_isolation ON ig_outreach_prospects FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE ig_outreach_searches ENABLE ROW LEVEL SECURITY;
ALTER TABLE ig_outreach_searches FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON ig_outreach_searches;
CREATE POLICY tenant_isolation ON ig_outreach_searches FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE journalist_responses ENABLE ROW LEVEL SECURITY;
ALTER TABLE journalist_responses FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON journalist_responses;
CREATE POLICY tenant_isolation ON journalist_responses FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE lead_scrape_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE lead_scrape_runs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON lead_scrape_runs;
CREATE POLICY tenant_isolation ON lead_scrape_runs FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE local_seo_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_seo_runs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON local_seo_runs;
CREATE POLICY tenant_isolation ON local_seo_runs FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE media_list_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE media_list_members FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON media_list_members;
CREATE POLICY tenant_isolation ON media_list_members FOR ALL USING (contact_id IN (SELECT id FROM outreach_contacts)) WITH CHECK (contact_id IN (SELECT id FROM outreach_contacts));

ALTER TABLE media_lists ENABLE ROW LEVEL SECURITY;
ALTER TABLE media_lists FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON media_lists;
CREATE POLICY tenant_isolation ON media_lists FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE monthly_focus_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE monthly_focus_history FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON monthly_focus_history;
CREATE POLICY tenant_isolation ON monthly_focus_history FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE ooo_scanned_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE ooo_scanned_messages FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON ooo_scanned_messages;
CREATE POLICY tenant_isolation ON ooo_scanned_messages FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE ooo_suggestions ENABLE ROW LEVEL SECURITY;
ALTER TABLE ooo_suggestions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON ooo_suggestions;
CREATE POLICY tenant_isolation ON ooo_suggestions FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE opp_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE opp_alerts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON opp_alerts;
CREATE POLICY tenant_isolation ON opp_alerts FOR ALL USING (match_id IN (SELECT id FROM opp_matches)) WITH CHECK (match_id IN (SELECT id FROM opp_matches));

ALTER TABLE opp_client_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE opp_client_profiles FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON opp_client_profiles;
CREATE POLICY tenant_isolation ON opp_client_profiles FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE opp_matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE opp_matches FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON opp_matches;
CREATE POLICY tenant_isolation ON opp_matches FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE opp_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE opp_settings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON opp_settings;
CREATE POLICY tenant_isolation ON opp_settings FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE opp_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE opp_sources FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON opp_sources;
CREATE POLICY tenant_isolation ON opp_sources FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE opportunities ENABLE ROW LEVEL SECURITY;
ALTER TABLE opportunities FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON opportunities;
CREATE POLICY tenant_isolation ON opportunities FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE organisation_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE organisation_settings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON organisation_settings;
CREATE POLICY tenant_isolation ON organisation_settings FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE outreach_campaign_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE outreach_campaign_contacts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON outreach_campaign_contacts;
CREATE POLICY tenant_isolation ON outreach_campaign_contacts FOR ALL USING (campaign_id IN (SELECT id FROM outreach_campaigns)) WITH CHECK (campaign_id IN (SELECT id FROM outreach_campaigns));

ALTER TABLE outreach_campaign_segments ENABLE ROW LEVEL SECURITY;
ALTER TABLE outreach_campaign_segments FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON outreach_campaign_segments;
CREATE POLICY tenant_isolation ON outreach_campaign_segments FOR ALL USING (campaign_id IN (SELECT id FROM outreach_campaigns)) WITH CHECK (campaign_id IN (SELECT id FROM outreach_campaigns));

ALTER TABLE outreach_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE outreach_campaigns FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON outreach_campaigns;
CREATE POLICY tenant_isolation ON outreach_campaigns FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE outreach_clicks ENABLE ROW LEVEL SECURITY;
ALTER TABLE outreach_clicks FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON outreach_clicks;
CREATE POLICY tenant_isolation ON outreach_clicks FOR ALL USING (send_id IN (SELECT id FROM outreach_sends)) WITH CHECK (send_id IN (SELECT id FROM outreach_sends));

ALTER TABLE outreach_contact_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE outreach_contact_audit FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON outreach_contact_audit;
CREATE POLICY tenant_isolation ON outreach_contact_audit FOR ALL USING (contact_id IN (SELECT id FROM outreach_contacts)) WITH CHECK (contact_id IN (SELECT id FROM outreach_contacts));

ALTER TABLE outreach_contact_clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE outreach_contact_clients FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON outreach_contact_clients;
CREATE POLICY tenant_isolation ON outreach_contact_clients FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE outreach_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE outreach_contacts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON outreach_contacts;
CREATE POLICY tenant_isolation ON outreach_contacts FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE outreach_coupons ENABLE ROW LEVEL SECURITY;
ALTER TABLE outreach_coupons FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON outreach_coupons;
CREATE POLICY tenant_isolation ON outreach_coupons FOR ALL USING (campaign_id IN (SELECT id FROM outreach_campaigns)) WITH CHECK (campaign_id IN (SELECT id FROM outreach_campaigns));

ALTER TABLE outreach_inboxes ENABLE ROW LEVEL SECURITY;
ALTER TABLE outreach_inboxes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON outreach_inboxes;
CREATE POLICY tenant_isolation ON outreach_inboxes FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE outreach_mailboxes ENABLE ROW LEVEL SECURITY;
ALTER TABLE outreach_mailboxes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON outreach_mailboxes;
CREATE POLICY tenant_isolation ON outreach_mailboxes FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE outreach_press_releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE outreach_press_releases FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON outreach_press_releases;
CREATE POLICY tenant_isolation ON outreach_press_releases FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE outreach_prospect_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE outreach_prospect_state FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON outreach_prospect_state;
CREATE POLICY tenant_isolation ON outreach_prospect_state FOR ALL USING (campaign_id IN (SELECT id FROM outreach_campaigns)) WITH CHECK (campaign_id IN (SELECT id FROM outreach_campaigns));

ALTER TABLE outreach_reply_catchup ENABLE ROW LEVEL SECURITY;
ALTER TABLE outreach_reply_catchup FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON outreach_reply_catchup;
CREATE POLICY tenant_isolation ON outreach_reply_catchup FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE outreach_reply_poll_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE outreach_reply_poll_state FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON outreach_reply_poll_state;
CREATE POLICY tenant_isolation ON outreach_reply_poll_state FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE outreach_sends ENABLE ROW LEVEL SECURITY;
ALTER TABLE outreach_sends FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON outreach_sends;
CREATE POLICY tenant_isolation ON outreach_sends FOR ALL USING (campaign_id IN (SELECT id FROM outreach_campaigns)) WITH CHECK (campaign_id IN (SELECT id FROM outreach_campaigns));

ALTER TABLE outreach_sequences ENABLE ROW LEVEL SECURITY;
ALTER TABLE outreach_sequences FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON outreach_sequences;
CREATE POLICY tenant_isolation ON outreach_sequences FOR ALL USING (campaign_id IN (SELECT id FROM outreach_campaigns)) WITH CHECK (campaign_id IN (SELECT id FROM outreach_campaigns));

ALTER TABLE outreach_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE outreach_tasks FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON outreach_tasks;
CREATE POLICY tenant_isolation ON outreach_tasks FOR ALL USING (campaign_id IN (SELECT id FROM outreach_campaigns)) WITH CHECK (campaign_id IN (SELECT id FROM outreach_campaigns));

ALTER TABLE pairing_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE pairing_tokens FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pairing_tokens;
CREATE POLICY tenant_isolation ON pairing_tokens FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE pr_client_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE pr_client_settings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pr_client_settings;
CREATE POLICY tenant_isolation ON pr_client_settings FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE pr_contact_dedup_dismissed ENABLE ROW LEVEL SECURITY;
ALTER TABLE pr_contact_dedup_dismissed FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pr_contact_dedup_dismissed;
CREATE POLICY tenant_isolation ON pr_contact_dedup_dismissed FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE pr_contact_moves ENABLE ROW LEVEL SECURITY;
ALTER TABLE pr_contact_moves FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pr_contact_moves;
CREATE POLICY tenant_isolation ON pr_contact_moves FOR ALL USING (contact_id IN (SELECT id FROM outreach_contacts)) WITH CHECK (contact_id IN (SELECT id FROM outreach_contacts));

ALTER TABLE pr_coverage_searches ENABLE ROW LEVEL SECURITY;
ALTER TABLE pr_coverage_searches FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pr_coverage_searches;
CREATE POLICY tenant_isolation ON pr_coverage_searches FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE pr_editorial_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE pr_editorial_log FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pr_editorial_log;
CREATE POLICY tenant_isolation ON pr_editorial_log FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE pr_engagement ENABLE ROW LEVEL SECURITY;
ALTER TABLE pr_engagement FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pr_engagement;
CREATE POLICY tenant_isolation ON pr_engagement FOR ALL USING (contact_id IN (SELECT id FROM outreach_contacts)) WITH CHECK (contact_id IN (SELECT id FROM outreach_contacts));

ALTER TABLE pr_journalist_suggestions ENABLE ROW LEVEL SECURITY;
ALTER TABLE pr_journalist_suggestions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pr_journalist_suggestions;
CREATE POLICY tenant_isolation ON pr_journalist_suggestions FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE pr_outlet_articles ENABLE ROW LEVEL SECURITY;
ALTER TABLE pr_outlet_articles FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pr_outlet_articles;
CREATE POLICY tenant_isolation ON pr_outlet_articles FOR ALL USING (outlet_id IN (SELECT id FROM pr_outlets)) WITH CHECK (outlet_id IN (SELECT id FROM pr_outlets));

ALTER TABLE pr_outlet_dedup_dismissals ENABLE ROW LEVEL SECURITY;
ALTER TABLE pr_outlet_dedup_dismissals FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pr_outlet_dedup_dismissals;
CREATE POLICY tenant_isolation ON pr_outlet_dedup_dismissals FOR ALL USING (outlet_a IN (SELECT id FROM pr_outlets)) WITH CHECK (outlet_a IN (SELECT id FROM pr_outlets));

ALTER TABLE pr_outlets ENABLE ROW LEVEL SECURITY;
ALTER TABLE pr_outlets FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pr_outlets;
CREATE POLICY tenant_isolation ON pr_outlets FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE pr_press_releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE pr_press_releases FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pr_press_releases;
CREATE POLICY tenant_isolation ON pr_press_releases FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE pr_sent_thanks ENABLE ROW LEVEL SECURITY;
ALTER TABLE pr_sent_thanks FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pr_sent_thanks;
CREATE POLICY tenant_isolation ON pr_sent_thanks FOR ALL USING (contact_id IN (SELECT id FROM outreach_contacts)) WITH CHECK (contact_id IN (SELECT id FROM outreach_contacts));

ALTER TABLE pr_thank_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE pr_thank_feedback FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON pr_thank_feedback;
CREATE POLICY tenant_isolation ON pr_thank_feedback FOR ALL USING (contact_id IN (SELECT id FROM outreach_contacts)) WITH CHECK (contact_id IN (SELECT id FROM outreach_contacts));

ALTER TABLE press_interest_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE press_interest_alerts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON press_interest_alerts;
CREATE POLICY tenant_isolation ON press_interest_alerts FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE press_release_emails ENABLE ROW LEVEL SECURITY;
ALTER TABLE press_release_emails FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON press_release_emails;
CREATE POLICY tenant_isolation ON press_release_emails FOR ALL USING (contact_id IN (SELECT id FROM outreach_contacts)) WITH CHECK (contact_id IN (SELECT id FROM outreach_contacts));

ALTER TABLE programmatic_briefs ENABLE ROW LEVEL SECURITY;
ALTER TABLE programmatic_briefs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON programmatic_briefs;
CREATE POLICY tenant_isolation ON programmatic_briefs FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE programmatic_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE programmatic_runs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON programmatic_runs;
CREATE POLICY tenant_isolation ON programmatic_runs FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE proof_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE proof_items FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON proof_items;
CREATE POLICY tenant_isolation ON proof_items FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE proposal_methods ENABLE ROW LEVEL SECURITY;
ALTER TABLE proposal_methods FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON proposal_methods;
CREATE POLICY tenant_isolation ON proposal_methods FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE proposal_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE proposal_views FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON proposal_views;
CREATE POLICY tenant_isolation ON proposal_views FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE proposals FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON proposals;
CREATE POLICY tenant_isolation ON proposals FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE prospecting_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE prospecting_audit FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON prospecting_audit;
CREATE POLICY tenant_isolation ON prospecting_audit FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE prospecting_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE prospecting_campaigns FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON prospecting_campaigns;
CREATE POLICY tenant_isolation ON prospecting_campaigns FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE prospecting_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE prospecting_identities FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON prospecting_identities;
CREATE POLICY tenant_isolation ON prospecting_identities FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE prospecting_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE prospecting_messages FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON prospecting_messages;
CREATE POLICY tenant_isolation ON prospecting_messages FOR ALL USING (prospect_id IN (SELECT id FROM prospecting_prospects)) WITH CHECK (prospect_id IN (SELECT id FROM prospecting_prospects));

ALTER TABLE prospecting_optout_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE prospecting_optout_tokens FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON prospecting_optout_tokens;
CREATE POLICY tenant_isolation ON prospecting_optout_tokens FOR ALL USING (prospect_id IN (SELECT id FROM prospecting_prospects)) WITH CHECK (prospect_id IN (SELECT id FROM prospecting_prospects));

ALTER TABLE prospecting_prospects ENABLE ROW LEVEL SECURITY;
ALTER TABLE prospecting_prospects FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON prospecting_prospects;
CREATE POLICY tenant_isolation ON prospecting_prospects FOR ALL USING (campaign_id IN (SELECT id FROM prospecting_campaigns)) WITH CHECK (campaign_id IN (SELECT id FROM prospecting_campaigns));

ALTER TABLE prospecting_suppression ENABLE ROW LEVEL SECURITY;
ALTER TABLE prospecting_suppression FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON prospecting_suppression;
CREATE POLICY tenant_isolation ON prospecting_suppression FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE quick_win_dismissed ENABLE ROW LEVEL SECURITY;
ALTER TABLE quick_win_dismissed FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON quick_win_dismissed;
CREATE POLICY tenant_isolation ON quick_win_dismissed FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE recording_clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE recording_clients FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON recording_clients;
CREATE POLICY tenant_isolation ON recording_clients FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE recording_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE recording_views FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON recording_views;
CREATE POLICY tenant_isolation ON recording_views FOR ALL USING (recording_id IN (SELECT id FROM recordings)) WITH CHECK (recording_id IN (SELECT id FROM recordings));

ALTER TABLE recordings ENABLE ROW LEVEL SECURITY;
ALTER TABLE recordings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON recordings;
CREATE POLICY tenant_isolation ON recordings FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE reel_check_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE reel_check_results FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON reel_check_results;
CREATE POLICY tenant_isolation ON reel_check_results FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE reports FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON reports;
CREATE POLICY tenant_isolation ON reports FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE seo_drift_baselines ENABLE ROW LEVEL SECURITY;
ALTER TABLE seo_drift_baselines FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON seo_drift_baselines;
CREATE POLICY tenant_isolation ON seo_drift_baselines FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE seo_fanout_queries ENABLE ROW LEVEL SECURITY;
ALTER TABLE seo_fanout_queries FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON seo_fanout_queries;
CREATE POLICY tenant_isolation ON seo_fanout_queries FOR ALL USING (run_id IN (SELECT id FROM seo_fanout_runs)) WITH CHECK (run_id IN (SELECT id FROM seo_fanout_runs));

ALTER TABLE seo_fanout_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE seo_fanout_runs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON seo_fanout_runs;
CREATE POLICY tenant_isolation ON seo_fanout_runs FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE seo_keywords ENABLE ROW LEVEL SECURITY;
ALTER TABLE seo_keywords FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON seo_keywords;
CREATE POLICY tenant_isolation ON seo_keywords FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE seo_manual_metrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE seo_manual_metrics FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON seo_manual_metrics;
CREATE POLICY tenant_isolation ON seo_manual_metrics FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE seo_rank_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE seo_rank_history FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON seo_rank_history;
CREATE POLICY tenant_isolation ON seo_rank_history FOR ALL USING (keyword_id IN (SELECT id FROM seo_keywords)) WITH CHECK (keyword_id IN (SELECT id FROM seo_keywords));

ALTER TABLE shopify_app_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE shopify_app_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON shopify_app_events;
CREATE POLICY tenant_isolation ON shopify_app_events FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE site_audit_issues ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_audit_issues FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON site_audit_issues;
CREATE POLICY tenant_isolation ON site_audit_issues FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE site_audit_page_keywords ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_audit_page_keywords FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON site_audit_page_keywords;
CREATE POLICY tenant_isolation ON site_audit_page_keywords FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE site_audits ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_audits FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON site_audits;
CREATE POLICY tenant_isolation ON site_audits FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE snapshot_lead_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE snapshot_lead_images FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON snapshot_lead_images;
CREATE POLICY tenant_isolation ON snapshot_lead_images FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE snapshot_leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE snapshot_leads FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON snapshot_leads;
CREATE POLICY tenant_isolation ON snapshot_leads FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE social_audits ENABLE ROW LEVEL SECURITY;
ALTER TABLE social_audits FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON social_audits;
CREATE POLICY tenant_isolation ON social_audits FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE social_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE social_batches FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON social_batches;
CREATE POLICY tenant_isolation ON social_batches FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE social_dm_bot ENABLE ROW LEVEL SECURITY;
ALTER TABLE social_dm_bot FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON social_dm_bot;
CREATE POLICY tenant_isolation ON social_dm_bot FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE social_dm_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE social_dm_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON social_dm_events;
CREATE POLICY tenant_isolation ON social_dm_events FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE social_dm_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE social_dm_links FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON social_dm_links;
CREATE POLICY tenant_isolation ON social_dm_links FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE social_dm_optouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE social_dm_optouts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON social_dm_optouts;
CREATE POLICY tenant_isolation ON social_dm_optouts FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE social_dm_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE social_dm_templates FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON social_dm_templates;
CREATE POLICY tenant_isolation ON social_dm_templates FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE social_post_engagement ENABLE ROW LEVEL SECURITY;
ALTER TABLE social_post_engagement FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON social_post_engagement;
CREATE POLICY tenant_isolation ON social_post_engagement FOR ALL USING (post_id IN (SELECT id FROM social_posts)) WITH CHECK (post_id IN (SELECT id FROM social_posts));

ALTER TABLE social_post_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE social_post_media FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON social_post_media;
CREATE POLICY tenant_isolation ON social_post_media FOR ALL USING (post_id IN (SELECT id FROM social_posts)) WITH CHECK (post_id IN (SELECT id FROM social_posts));

ALTER TABLE social_post_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE social_post_plans FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON social_post_plans;
CREATE POLICY tenant_isolation ON social_post_plans FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE social_post_publications ENABLE ROW LEVEL SECURITY;
ALTER TABLE social_post_publications FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON social_post_publications;
CREATE POLICY tenant_isolation ON social_post_publications FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE social_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE social_posts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON social_posts;
CREATE POLICY tenant_isolation ON social_posts FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE strategist_briefing_recommendations ENABLE ROW LEVEL SECURITY;
ALTER TABLE strategist_briefing_recommendations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON strategist_briefing_recommendations;
CREATE POLICY tenant_isolation ON strategist_briefing_recommendations FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE strategist_briefings ENABLE ROW LEVEL SECURITY;
ALTER TABLE strategist_briefings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON strategist_briefings;
CREATE POLICY tenant_isolation ON strategist_briefings FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE strategist_recommendations ENABLE ROW LEVEL SECURITY;
ALTER TABLE strategist_recommendations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON strategist_recommendations;
CREATE POLICY tenant_isolation ON strategist_recommendations FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE strategist_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE strategist_reports FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON strategist_reports;
CREATE POLICY tenant_isolation ON strategist_reports FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE strategist_steer_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE strategist_steer_notes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON strategist_steer_notes;
CREATE POLICY tenant_isolation ON strategist_steer_notes FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE strategy_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE strategy_templates FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON strategy_templates;
CREATE POLICY tenant_isolation ON strategy_templates FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE subreddit_research ENABLE ROW LEVEL SECURITY;
ALTER TABLE subreddit_research FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON subreddit_research;
CREATE POLICY tenant_isolation ON subreddit_research FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE swipe_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE swipe_items FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON swipe_items;
CREATE POLICY tenant_isolation ON swipe_items FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE tender_bid_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE tender_bid_files FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON tender_bid_files;
CREATE POLICY tenant_isolation ON tender_bid_files FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE tender_chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE tender_chat_messages FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON tender_chat_messages;
CREATE POLICY tenant_isolation ON tender_chat_messages FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE tender_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE tender_notices FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON tender_notices;
CREATE POLICY tenant_isolation ON tender_notices FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE tender_org_profile ENABLE ROW LEVEL SECURITY;
ALTER TABLE tender_org_profile FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON tender_org_profile;
CREATE POLICY tenant_isolation ON tender_org_profile FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE tender_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE tender_settings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON tender_settings;
CREATE POLICY tenant_isolation ON tender_settings FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE tender_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE tender_sources FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON tender_sources;
CREATE POLICY tenant_isolation ON tender_sources FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE time_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE time_entries FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON time_entries;
CREATE POLICY tenant_isolation ON time_entries FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE transcripts ENABLE ROW LEVEL SECURITY;
ALTER TABLE transcripts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON transcripts;
CREATE POLICY tenant_isolation ON transcripts FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE trending_sounds_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE trending_sounds_snapshots FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON trending_sounds_snapshots;
CREATE POLICY tenant_isolation ON trending_sounds_snapshots FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE url_gap_keywords ENABLE ROW LEVEL SECURITY;
ALTER TABLE url_gap_keywords FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON url_gap_keywords;
CREATE POLICY tenant_isolation ON url_gap_keywords FOR ALL USING (run_id IN (SELECT id FROM url_gap_runs)) WITH CHECK (run_id IN (SELECT id FROM url_gap_runs));

ALTER TABLE url_gap_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE url_gap_runs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON url_gap_runs;
CREATE POLICY tenant_isolation ON url_gap_runs FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE usage_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE usage_snapshots FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON usage_snapshots;
CREATE POLICY tenant_isolation ON usage_snapshots FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE user_clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_clients FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON user_clients;
CREATE POLICY tenant_isolation ON user_clients FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON users;
CREATE POLICY tenant_isolation ON users FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);

ALTER TABLE video_clips ENABLE ROW LEVEL SECURITY;
ALTER TABLE video_clips FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON video_clips;
CREATE POLICY tenant_isolation ON video_clips FOR ALL USING (project_id IN (SELECT id FROM video_projects)) WITH CHECK (project_id IN (SELECT id FROM video_projects));

ALTER TABLE video_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE video_jobs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON video_jobs;
CREATE POLICY tenant_isolation ON video_jobs FOR ALL USING (project_id IN (SELECT id FROM video_projects)) WITH CHECK (project_id IN (SELECT id FROM video_projects));

ALTER TABLE video_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE video_projects FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON video_projects;
CREATE POLICY tenant_isolation ON video_projects FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE visualise_exports ENABLE ROW LEVEL SECURITY;
ALTER TABLE visualise_exports FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON visualise_exports;
CREATE POLICY tenant_isolation ON visualise_exports FOR ALL USING (step_id IN (SELECT id FROM visualise_steps)) WITH CHECK (step_id IN (SELECT id FROM visualise_steps));

ALTER TABLE visualise_inputs ENABLE ROW LEVEL SECURITY;
ALTER TABLE visualise_inputs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON visualise_inputs;
CREATE POLICY tenant_isolation ON visualise_inputs FOR ALL USING (project_id IN (SELECT id FROM visualise_projects)) WITH CHECK (project_id IN (SELECT id FROM visualise_projects));

ALTER TABLE visualise_presets ENABLE ROW LEVEL SECURITY;
ALTER TABLE visualise_presets FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON visualise_presets;
CREATE POLICY tenant_isolation ON visualise_presets FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE visualise_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE visualise_projects FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON visualise_projects;
CREATE POLICY tenant_isolation ON visualise_projects FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE visualise_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE visualise_steps FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON visualise_steps;
CREATE POLICY tenant_isolation ON visualise_steps FOR ALL USING (variant_id IN (SELECT id FROM visualise_variants)) WITH CHECK (variant_id IN (SELECT id FROM visualise_variants));

ALTER TABLE visualise_variants ENABLE ROW LEVEL SECURITY;
ALTER TABLE visualise_variants FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON visualise_variants;
CREATE POLICY tenant_isolation ON visualise_variants FOR ALL USING (project_id IN (SELECT id FROM visualise_projects)) WITH CHECK (project_id IN (SELECT id FROM visualise_projects));

ALTER TABLE wp_connect_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE wp_connect_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON wp_connect_events;
CREATE POLICY tenant_isolation ON wp_connect_events FOR ALL USING (client_id IN (SELECT id FROM clients)) WITH CHECK (client_id IN (SELECT id FROM clients));

ALTER TABLE xero_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE xero_connections FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON xero_connections;
CREATE POLICY tenant_isolation ON xero_connections FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);
