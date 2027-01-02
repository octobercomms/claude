-- Let a public proposal link find the row its token names.
--
-- Migration 276 gave users and clients a SELECT-only escape so a request could
-- work out who it belongs to before it knows its tenant. Every public route
-- scoped in that pass resolves through a table whose policy reads
-- `client_id IN (SELECT id FROM clients)`, so opening clients opened the chain
-- behind it and nothing else needed a policy of its own. Measured on
-- 2 Jan 2027, as the app role (owner, FORCE, no tenant set):
--
--   pr_client_settings  1 row   <- via the clients subquery
--   proposals           0 rows  <- nothing to route through
--
-- proposals is the exception, because its policy compares app.organisation_id
-- directly. No subquery, so no chain, so the escape never reaches it and the
-- token lookup matches nothing. A visitor sent a proposal gets 404.
--
-- SELECT only, and only this table. Policies are permissive and OR together,
-- so this widens reads under the escape and nothing else: accepting a
-- proposal still writes inside the tenant that the token resolved to.
--
-- Same flag as 276 rather than a new one, because this is the same question
-- that migration asked — which tenant is this request for — and a second flag
-- for the same reason would mean two things to check when reading a policy
-- instead of one.

DROP POLICY IF EXISTS identity_lookup ON proposals;
CREATE POLICY identity_lookup ON proposals
  FOR SELECT USING (current_setting('app.identity_lookup', true) = 'on');
