-- Platform super admin, as a flag on the user and nothing else.
--
-- Daniel's decision, 1 January 2027: crossing into another tenant is his
-- alone, not October's. October Communications is a tenant of Corbel in
-- exactly the same way a licensee is, so a power that belongs to the operator
-- of the platform cannot live on October's organisation record. If it did,
-- every October employee would inherit it, which is the opposite of what was
-- asked for.
--
-- It is deliberately NOT a value of users.role. That column is a Postgres enum
-- of admin, viewer and client, and it is the tenant's own business: a
-- licensee's office manager is meant to manage their own staff's roles. A
-- platform power reachable by editing a role would be privilege escalation by
-- design, and requestContext.isSuperAdmin() was written against
-- role = 'super_admin', a value the enum cannot even hold, so it was dead and
-- permanently false. That function goes in this commit.
--
-- There is no endpoint that grants this flag, on purpose. Attack surface for
-- no benefit: it is set once, by hand, on one row. Do not add a grant route
-- because a user-management screen looks incomplete without one.
--
--   UPDATE users SET is_platform_admin = TRUE WHERE username = '<your login>';
--
-- The migration grants it to nobody. It cannot safely guess: on a licensee's
-- first boot the bootstrap admin is the LICENSEE's admin, so any automatic
-- grant would hand the platform to the customer.

ALTER TABLE users ADD COLUMN IF NOT EXISTS is_platform_admin BOOLEAN NOT NULL DEFAULT FALSE;

-- Every crossing is recorded at the moment of intent. The log is written by
-- the switch endpoint, and the endpoint is the only way to obtain the claim,
-- so the record cannot be bypassed by setting a header or editing a cookie.
--
-- organisation_id is the admin's OWN organisation, not the one being entered.
-- That is what makes this readable by October and invisible to the licensee
-- being inspected, under the ordinary policy and with no special case. The
-- tenant entered is target_organisation_id, and it is NULL for a return home.
CREATE TABLE IF NOT EXISTS platform_act_as_log (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id        UUID NOT NULL REFERENCES organisations(id),
  user_id                UUID NOT NULL REFERENCES users(id),
  target_organisation_id UUID REFERENCES organisations(id),
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE platform_act_as_log ALTER COLUMN organisation_id SET DEFAULT NULLIF(current_setting('app.organisation_id', true), '')::uuid;
CREATE INDEX IF NOT EXISTS platform_act_as_log_user_idx ON platform_act_as_log (user_id, created_at DESC);

ALTER TABLE platform_act_as_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_act_as_log FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON platform_act_as_log;
CREATE POLICY tenant_isolation ON platform_act_as_log FOR ALL USING (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid) WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true),'')::uuid);
