-- Let authentication find out who is calling, before it can know the tenant.
--
-- Migration 275 put a policy on users and clients, and in doing so broke every
-- login on the platform. The reason is a loop rather than an oversight:
--
--   a query is scoped by the tenant on its connection
--   the tenant comes from the authenticated user
--   finding the authenticated user means reading the users table
--   which is a query, which is scoped by the tenant on its connection
--
-- Measured, not predicted: as an ordinary role with no tenant set,
-- `SELECT ... FROM users WHERE username = $1` returns 0 rows where the same
-- query inside a tenant returns 1. Login would answer "invalid credentials" to
-- everyone, and middleware/auth.js would answer "User no longer exists" to
-- every request carrying a perfectly good token. The application would be
-- unusable, with the database behaving exactly as instructed.
--
-- So identity lookup gets an escape, and the shape of the escape is the whole
-- point:
--
-- SELECT ONLY. Policies are permissive and OR together, so a second policy
-- FOR SELECT widens reads and nothing else. Writes stay strictly tenant-scoped
-- under tenant_isolation. An escape that could also write would be a way to
-- move a user between organisations.
--
-- TWO TABLES. pairing_tokens and connectors read their tenant through
-- `client_id IN (SELECT id FROM clients)`, and that subquery is itself subject
-- to the policies on clients, so they inherit this escape the same way they
-- inherit the tenant filter. The WordPress pairing exchange and the Shopify
-- shop resolution therefore work without naming them here.
--
-- OPT-IN PER QUERY. The flag is off unless something sets it, and the only
-- thing that sets it is db.identityQuery(), which sets it for exactly one
-- statement inside one transaction and never leaves it on. Auditing this is
-- `grep -rn identityQuery src/`, and the answer should stay in single figures.
--
-- This is a self-granted bypass and worth naming as such. The alternative was
-- a role with BYPASSRLS owning a SECURITY DEFINER function, which is tighter
-- and cannot be created by the migrations: deploy.sh runs them as the app's
-- own user, which is not a superuser, and creating a BYPASSRLS role needs one.
-- Given a bypass that is visible in the policy text and greppable in the code,
-- against one that cannot be installed by the deploy at all, this is the one
-- that exists.

CREATE POLICY identity_lookup ON users
  FOR SELECT USING (current_setting('app.identity_lookup', true) = 'on');

CREATE POLICY identity_lookup ON clients
  FOR SELECT USING (current_setting('app.identity_lookup', true) = 'on');
