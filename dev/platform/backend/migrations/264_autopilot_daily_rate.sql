-- Running at 30 to 50 articles a week instead of 5.
--
-- The autopilot was built for a client blog: weekly, fortnightly or monthly,
-- capped at 5 per run. October's own content engine needs an order of
-- magnitude more, and the cap was a guess rather than a limit anything real
-- imposed.
--
-- The real limit is money. There is already a per-article budget check inside
-- the run loop, so the cap here is a ceiling on ambition rather than the thing
-- keeping spend sane: a run of 40 that hits the monthly task cap at article 12
-- stops at 12 and says so.
ALTER TABLE content_autopilot
  ADD COLUMN IF NOT EXISTS daily_cap INT NOT NULL DEFAULT 0;

COMMENT ON COLUMN content_autopilot.daily_cap IS
  '0 = use posts_per_run. Above 0, the most articles one run may write, for the daily cadence.';
