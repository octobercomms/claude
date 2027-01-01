-- Close the hole 274 left open on purpose.
--
-- 274 added organisation_id to 43 tables and deliberately left it NULLABLE,
-- with this reason in its header: "the crons have no request and therefore no
-- context, so NOT NULL today would break every overnight job the moment this
-- deploys. That constraint lands in Phase C, with the crons, and not before."
--
-- Phase C is done. All 60 jobs now run inside a tenant's context through
-- runForEachTenant, and the five that are genuinely platform-level are marked
-- and run with no tenant but touch none of these tables. So the constraint
-- lands here.
--
-- Two steps, in this order, because the second fails without the first.
--
-- The backfill assigns every tenantless row to the install's organisation.
-- That is only correct while the install has one tenant with data, which is
-- true today: October is the only organisation, and Caro ran a separate
-- install on their own box that is being deleted rather than merged. Doing it
-- now, before a licensee exists, is what makes it safe; the same statement run
-- a year from now would quietly hand a licensee's orphaned rows to October.
-- The NOT NULL that follows is what stops the situation recurring, so this
-- backfill is a one-time correction and not a policy.
--
-- Why it matters rather than being tidiness: under 275 a row whose
-- organisation_id is NULL matches no policy, so it is invisible to every
-- tenant including its rightful owner. Nothing errors. Nothing is logged. The
-- row is simply not in the answer any more. NOT NULL converts that into an
-- insert that fails loudly at the point of the mistake.
--
-- outreach_contacts is in this list too. It got its column in 278, backfilled
-- from its client, then from any client it was pitched for, then from the
-- install; by the time this runs it has no NULLs left to fill.

UPDATE acct_bank_accounts SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE acct_bank_accounts ALTER COLUMN organisation_id SET NOT NULL;
UPDATE acct_confirmations SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE acct_confirmations ALTER COLUMN organisation_id SET NOT NULL;
UPDATE acct_digests SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE acct_digests ALTER COLUMN organisation_id SET NOT NULL;
UPDATE acct_drive_subfolders SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE acct_drive_subfolders ALTER COLUMN organisation_id SET NOT NULL;
UPDATE acct_extension_tokens SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE acct_extension_tokens ALTER COLUMN organisation_id SET NOT NULL;
UPDATE acct_fx_events SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE acct_fx_events ALTER COLUMN organisation_id SET NOT NULL;
UPDATE acct_invoice_matches SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE acct_invoice_matches ALTER COLUMN organisation_id SET NOT NULL;
UPDATE acct_precode_log SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE acct_precode_log ALTER COLUMN organisation_id SET NOT NULL;
UPDATE acct_reconcile_queue SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE acct_reconcile_queue ALTER COLUMN organisation_id SET NOT NULL;
UPDATE acct_rules SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE acct_rules ALTER COLUMN organisation_id SET NOT NULL;
UPDATE acct_supplier_codings SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE acct_supplier_codings ALTER COLUMN organisation_id SET NOT NULL;
UPDATE acct_suppliers SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE acct_suppliers ALTER COLUMN organisation_id SET NOT NULL;
UPDATE acct_tax_deadlines SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE acct_tax_deadlines ALTER COLUMN organisation_id SET NOT NULL;
UPDATE acct_vat_exceptions SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE acct_vat_exceptions ALTER COLUMN organisation_id SET NOT NULL;
UPDATE ai_task_budgets SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE ai_task_budgets ALTER COLUMN organisation_id SET NOT NULL;
UPDATE booking_settings SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE booking_settings ALTER COLUMN organisation_id SET NOT NULL;
UPDATE bookings SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE bookings ALTER COLUMN organisation_id SET NOT NULL;
UPDATE checker_samples SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE checker_samples ALTER COLUMN organisation_id SET NOT NULL;
UPDATE contact_tidy_runs SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE contact_tidy_runs ALTER COLUMN organisation_id SET NOT NULL;
UPDATE ooo_scanned_messages SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE ooo_scanned_messages ALTER COLUMN organisation_id SET NOT NULL;
UPDATE ooo_suggestions SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE ooo_suggestions ALTER COLUMN organisation_id SET NOT NULL;
UPDATE opp_settings SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE opp_settings ALTER COLUMN organisation_id SET NOT NULL;
UPDATE opp_sources SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE opp_sources ALTER COLUMN organisation_id SET NOT NULL;
UPDATE opportunities SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE opportunities ALTER COLUMN organisation_id SET NOT NULL;
UPDATE outreach_contacts SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE outreach_contacts ALTER COLUMN organisation_id SET NOT NULL;
UPDATE outreach_inboxes SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE outreach_inboxes ALTER COLUMN organisation_id SET NOT NULL;
UPDATE outreach_reply_poll_state SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE outreach_reply_poll_state ALTER COLUMN organisation_id SET NOT NULL;
UPDATE pr_contact_dedup_dismissed SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE pr_contact_dedup_dismissed ALTER COLUMN organisation_id SET NOT NULL;
UPDATE pr_outlets SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE pr_outlets ALTER COLUMN organisation_id SET NOT NULL;
UPDATE proof_items SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE proof_items ALTER COLUMN organisation_id SET NOT NULL;
UPDATE proposal_methods SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE proposal_methods ALTER COLUMN organisation_id SET NOT NULL;
UPDATE proposal_views SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE proposal_views ALTER COLUMN organisation_id SET NOT NULL;
UPDATE proposals SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE proposals ALTER COLUMN organisation_id SET NOT NULL;
UPDATE snapshot_lead_images SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE snapshot_lead_images ALTER COLUMN organisation_id SET NOT NULL;
UPDATE snapshot_leads SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE snapshot_leads ALTER COLUMN organisation_id SET NOT NULL;
UPDATE strategy_templates SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE strategy_templates ALTER COLUMN organisation_id SET NOT NULL;
UPDATE tender_bid_files SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE tender_bid_files ALTER COLUMN organisation_id SET NOT NULL;
UPDATE tender_chat_messages SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE tender_chat_messages ALTER COLUMN organisation_id SET NOT NULL;
UPDATE tender_notices SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE tender_notices ALTER COLUMN organisation_id SET NOT NULL;
UPDATE tender_org_profile SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE tender_org_profile ALTER COLUMN organisation_id SET NOT NULL;
UPDATE tender_settings SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE tender_settings ALTER COLUMN organisation_id SET NOT NULL;
UPDATE tender_sources SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE tender_sources ALTER COLUMN organisation_id SET NOT NULL;
UPDATE usage_snapshots SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE usage_snapshots ALTER COLUMN organisation_id SET NOT NULL;
UPDATE xero_connections SET organisation_id = (SELECT id FROM organisations WHERE is_active = TRUE ORDER BY (slug = 'october') DESC, created_at LIMIT 1) WHERE organisation_id IS NULL;
ALTER TABLE xero_connections ALTER COLUMN organisation_id SET NOT NULL;
