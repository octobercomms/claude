-- 277 — name the tenant that owns anonymous public submissions.
--
-- The snapshot form and the booking page are reached by visitors with no login
-- and no token, so nothing in the request says whose lead or booking it is.
-- Under migration 275 that is not a silent failure: snapshot_leads and bookings
-- carry organisation_id directly with the default from 274, so an insert with
-- no tenant gets NULL and WITH CHECK refuses it. The visitor gets an error.
--
-- Daniel settled the question on 1 January 2027: that funnel is October's own
-- lead generation, not a per-licensee feature. The code already agreed with him
-- before he said so, which is why this was worth asking rather than guessing:
-- snapshot_leads carries no client_id anywhere and every bookings query is
-- unscoped, i.e. one calendar and one lead list.
--
-- It is still stored as a setting rather than written into the code, because
-- October is a tenant of Corbel in the same way a licensee is. Which tenant
-- owns the public funnel is a fact about this install, not about the software.
-- If a licensee ever gets their own funnel, the resolution changes (most likely
-- to the request host, matching the microsite subdomain plan) and the routes do
-- not, because they already ask a function rather than read a constant.
--
-- platform_settings has RLS off, as does organisations, so this is readable
-- with no tenant established. That is what makes the lookup possible at all.
--
-- Idempotent, and deliberately does not overwrite an existing value: if someone
-- has already pointed this at another organisation, re-running migrations must
-- not quietly move every future public lead back to October.

-- MAILFLOW_INGEST_ORGANISATION is the same answer to a different question:
-- whose outreach the mailflow ingest feeds. It authenticates with a single
-- platform-wide secret (MAILFLOW_INGEST_TOKEN), so today it is October's by
-- construction. Kept as its own key because the two diverge the moment a
-- licensee gets either their own funnel or their own ingest token.
INSERT INTO platform_settings (key, value, updated_at)
SELECT
  k.key,
  (
    -- Prefer the organisation seeded as October in 272. Fall back to the oldest
    -- active one, which on any real install is October, since it predates every
    -- licensee. Both branches are explicit so a wrong value is visible in the
    -- settings table rather than inferred at request time.
    SELECT id::text FROM organisations
     WHERE is_active = TRUE
     ORDER BY (slug = 'october') DESC, created_at
     LIMIT 1
  ),
  NOW()
FROM (VALUES ('PUBLIC_FUNNEL_ORGANISATION'), ('MAILFLOW_INGEST_ORGANISATION')) AS k(key)
WHERE EXISTS (SELECT 1 FROM organisations WHERE is_active = TRUE)
  AND NOT EXISTS (
    SELECT 1 FROM platform_settings ps WHERE ps.key = k.key
  );
