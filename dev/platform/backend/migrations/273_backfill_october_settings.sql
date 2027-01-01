-- Give October its own copy of its settings, before the tenant context is
-- wired into requests.
--
-- getSetting() resolves a tenant key from organisation_settings and
-- deliberately does NOT fall back to platform_settings inside a request. That
-- is the rule that keeps a licensee with no HeyGen key from quietly spending
-- October's credits, and it is correct.
--
-- It also means the order of these two changes decides whether the live app
-- keeps working. Migration 272 created organisation_settings but backfilled
-- only clients and users, so October's provider keys are still in
-- platform_settings and nowhere else. Wire the context first and every
-- non-platform key resolves to null on the next deploy: no Claude, no HeyGen,
-- no FAL, no Gemini, across the whole app, for the only tenant there is.
--
-- So this runs first, and the wiring follows it.
--
-- Every key is copied, not just the tenant ones. The platform/tenant split
-- lives in a JS Set in src/utils/settings.js, and a copy of that list in SQL
-- would drift from it the first time somebody adds a key: the failure would be
-- a missing value in production, found by a user. isPlatformKey() is tested
-- before organisation_settings is ever read, so a platform key sitting in this
-- table is never consulted. Copying everything is the option whose failure
-- mode is a few unread rows rather than a dead feature.
--
-- Values are copied verbatim. They are encrypted, and readFrom() decrypts the
-- same way whichever table it read from, so re-encrypting would be wrong as
-- well as unnecessary.

INSERT INTO organisation_settings (organisation_id, key, value, updated_at)
SELECT
  (SELECT id FROM organisations WHERE slug = 'october'),
  ps.key,
  ps.value,
  NOW()
FROM platform_settings ps
WHERE EXISTS (SELECT 1 FROM organisations WHERE slug = 'october')
ON CONFLICT (organisation_id, key) DO NOTHING;
