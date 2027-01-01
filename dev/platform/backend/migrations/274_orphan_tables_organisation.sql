-- Give every orphaned table a tenant, so the policies in the next migration
-- have something to match on.
--
-- The plan for this phase said "RLS on every table carrying client_id". That
-- wording would have produced a gate that looks finished and is not. Measured
-- against the real schema: 215 base tables, 166 reachable from a tenant either
-- directly or through a foreign key chain, 49 not reachable at all. Seven of
-- those are legitimately global (schema_migrations, platform_settings,
-- organisations, error_log, oauth_used_states, security_audit_runs,
-- shopify_gdpr_requests). The other 42 are in here, plus contact_tidy_runs, whose only foreign key is
-- user_id: an actor reference, not an owner, so it gets its own column too.
--
-- They are not edge cases. They include xero_connections, which holds Xero
-- OAuth tokens, the whole 14-table acct_* accounting subsystem, and the
-- tender, proposal, opportunity, lead and booking tables. Whole features whose
-- data would have sat outside the boundary while every client_id table sat
-- inside it.
--
-- The column is denormalised onto every table rather than reached by joining
-- to a parent. Several of these are children of other orphans and could have
-- inherited through a foreign key, but a mixed scheme means two shapes of
-- policy to audit instead of one, and the whole value of this phase is being
-- able to look at the policies and see that they are right. One shape, 42
-- times, is worth more than a clever scheme that needs a diagram to check.
--
-- The default reads the tenant out of the connection, so an insert inside a
-- request context supplies it without any call site changing. The column is
-- added without a default first and given one afterwards: ADD COLUMN with a
-- non-constant default rewrites the whole table, and setting it separately is
-- a catalogue change.
--
-- Deliberately still NULLABLE. NOT NULL is the right end state, and it is the
-- better failure mode: an insert with no tenant should fail loudly rather than
-- quietly create a row that no policy will ever match and no user will ever
-- see again. But the crons have no request and therefore no context, so NOT
-- NULL today would break every overnight job the moment this deploys. That
-- constraint lands in Phase C, with the crons, and not before.

ALTER TABLE acct_bank_accounts ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE acct_bank_accounts ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE acct_bank_accounts SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_acct_bank_accounts_organisation ON acct_bank_accounts(organisation_id);

ALTER TABLE acct_confirmations ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE acct_confirmations ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE acct_confirmations SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_acct_confirmations_organisation ON acct_confirmations(organisation_id);

ALTER TABLE acct_digests ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE acct_digests ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE acct_digests SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_acct_digests_organisation ON acct_digests(organisation_id);

ALTER TABLE acct_drive_subfolders ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE acct_drive_subfolders ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE acct_drive_subfolders SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_acct_drive_subfolders_organisation ON acct_drive_subfolders(organisation_id);

ALTER TABLE acct_extension_tokens ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE acct_extension_tokens ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE acct_extension_tokens SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_acct_extension_tokens_organisation ON acct_extension_tokens(organisation_id);

ALTER TABLE acct_fx_events ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE acct_fx_events ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE acct_fx_events SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_acct_fx_events_organisation ON acct_fx_events(organisation_id);

ALTER TABLE acct_invoice_matches ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE acct_invoice_matches ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE acct_invoice_matches SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_acct_invoice_matches_organisation ON acct_invoice_matches(organisation_id);

ALTER TABLE acct_precode_log ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE acct_precode_log ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE acct_precode_log SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_acct_precode_log_organisation ON acct_precode_log(organisation_id);

ALTER TABLE acct_reconcile_queue ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE acct_reconcile_queue ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE acct_reconcile_queue SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_acct_reconcile_queue_organisation ON acct_reconcile_queue(organisation_id);

ALTER TABLE acct_rules ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE acct_rules ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE acct_rules SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_acct_rules_organisation ON acct_rules(organisation_id);

ALTER TABLE acct_supplier_codings ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE acct_supplier_codings ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE acct_supplier_codings SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_acct_supplier_codings_organisation ON acct_supplier_codings(organisation_id);

ALTER TABLE acct_suppliers ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE acct_suppliers ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE acct_suppliers SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_acct_suppliers_organisation ON acct_suppliers(organisation_id);

ALTER TABLE acct_tax_deadlines ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE acct_tax_deadlines ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE acct_tax_deadlines SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_acct_tax_deadlines_organisation ON acct_tax_deadlines(organisation_id);

ALTER TABLE acct_vat_exceptions ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE acct_vat_exceptions ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE acct_vat_exceptions SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_acct_vat_exceptions_organisation ON acct_vat_exceptions(organisation_id);

ALTER TABLE ai_task_budgets ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE ai_task_budgets ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE ai_task_budgets SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_ai_task_budgets_organisation ON ai_task_budgets(organisation_id);

ALTER TABLE booking_settings ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE booking_settings ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE booking_settings SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_booking_settings_organisation ON booking_settings(organisation_id);

ALTER TABLE bookings ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE bookings ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE bookings SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_bookings_organisation ON bookings(organisation_id);

ALTER TABLE checker_samples ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE checker_samples ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE checker_samples SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_checker_samples_organisation ON checker_samples(organisation_id);

ALTER TABLE contact_tidy_runs ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE contact_tidy_runs ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE contact_tidy_runs SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_contact_tidy_runs_organisation ON contact_tidy_runs(organisation_id);

ALTER TABLE ooo_scanned_messages ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE ooo_scanned_messages ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE ooo_scanned_messages SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_ooo_scanned_messages_organisation ON ooo_scanned_messages(organisation_id);

ALTER TABLE ooo_suggestions ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE ooo_suggestions ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE ooo_suggestions SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_ooo_suggestions_organisation ON ooo_suggestions(organisation_id);

ALTER TABLE opp_settings ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE opp_settings ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE opp_settings SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_opp_settings_organisation ON opp_settings(organisation_id);

ALTER TABLE opp_sources ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE opp_sources ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE opp_sources SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_opp_sources_organisation ON opp_sources(organisation_id);

ALTER TABLE opportunities ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE opportunities ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE opportunities SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_opportunities_organisation ON opportunities(organisation_id);

ALTER TABLE outreach_inboxes ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE outreach_inboxes ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE outreach_inboxes SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_outreach_inboxes_organisation ON outreach_inboxes(organisation_id);

ALTER TABLE outreach_reply_poll_state ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE outreach_reply_poll_state ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE outreach_reply_poll_state SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_outreach_reply_poll_state_organisation ON outreach_reply_poll_state(organisation_id);

ALTER TABLE pr_contact_dedup_dismissed ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE pr_contact_dedup_dismissed ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE pr_contact_dedup_dismissed SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_pr_contact_dedup_dismissed_organisation ON pr_contact_dedup_dismissed(organisation_id);

ALTER TABLE pr_outlets ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE pr_outlets ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE pr_outlets SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_pr_outlets_organisation ON pr_outlets(organisation_id);

ALTER TABLE proof_items ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE proof_items ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE proof_items SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_proof_items_organisation ON proof_items(organisation_id);

ALTER TABLE proposal_methods ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE proposal_methods ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE proposal_methods SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_proposal_methods_organisation ON proposal_methods(organisation_id);

ALTER TABLE proposal_views ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE proposal_views ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE proposal_views SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_proposal_views_organisation ON proposal_views(organisation_id);

ALTER TABLE proposals ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE proposals ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE proposals SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_proposals_organisation ON proposals(organisation_id);

ALTER TABLE snapshot_lead_images ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE snapshot_lead_images ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE snapshot_lead_images SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_snapshot_lead_images_organisation ON snapshot_lead_images(organisation_id);

ALTER TABLE snapshot_leads ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE snapshot_leads ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE snapshot_leads SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_snapshot_leads_organisation ON snapshot_leads(organisation_id);

ALTER TABLE strategy_templates ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE strategy_templates ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE strategy_templates SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_strategy_templates_organisation ON strategy_templates(organisation_id);

ALTER TABLE tender_bid_files ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE tender_bid_files ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE tender_bid_files SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_tender_bid_files_organisation ON tender_bid_files(organisation_id);

ALTER TABLE tender_chat_messages ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE tender_chat_messages ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE tender_chat_messages SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_tender_chat_messages_organisation ON tender_chat_messages(organisation_id);

ALTER TABLE tender_notices ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE tender_notices ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE tender_notices SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_tender_notices_organisation ON tender_notices(organisation_id);

ALTER TABLE tender_org_profile ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE tender_org_profile ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE tender_org_profile SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_tender_org_profile_organisation ON tender_org_profile(organisation_id);

ALTER TABLE tender_settings ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE tender_settings ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE tender_settings SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_tender_settings_organisation ON tender_settings(organisation_id);

ALTER TABLE tender_sources ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE tender_sources ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE tender_sources SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_tender_sources_organisation ON tender_sources(organisation_id);

ALTER TABLE usage_snapshots ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE usage_snapshots ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE usage_snapshots SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_usage_snapshots_organisation ON usage_snapshots(organisation_id);

ALTER TABLE xero_connections ADD COLUMN IF NOT EXISTS organisation_id UUID REFERENCES organisations(id);
ALTER TABLE xero_connections ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
UPDATE xero_connections SET organisation_id = (SELECT id FROM organisations WHERE slug = 'october') WHERE organisation_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_xero_connections_organisation ON xero_connections(organisation_id);
