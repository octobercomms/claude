-- Letting the autopilot publish, as an option, off by default.
--
-- Daniel, after finding that Byword auto-publishes: "build it as an option, off
-- by default".
--
-- The earlier claim that this could never publish was too broad, and I said so.
-- Google's scaled content abuse policy is method-agnostic — it targets pages
-- made to manipulate rankings rather than help users, whoever pressed publish —
-- so a review gate is a choice about who carries the risk, not a rule. These
-- articles go out under a client's byline, which is why the default stays
-- draft, but the choice belongs to Daniel rather than to me.
--
-- Two gates, not one. This column is the platform asking. The site decides:
-- the plugin only honours 'publish' when its own allow_platform_publish
-- setting is on, which is off by default and lives in WordPress. So turning
-- this on alone changes nothing until someone with access to the client's site
-- agrees.
ALTER TABLE content_autopilot
  ADD COLUMN IF NOT EXISTS publish_mode TEXT NOT NULL DEFAULT 'draft';

-- What actually happened, per run, so "it published" is never an assumption.
-- A run can ask to publish and get drafts back because the site has not opted
-- in, and that difference has to be visible.
ALTER TABLE content_autopilot_runs
  ADD COLUMN IF NOT EXISTS published INT NOT NULL DEFAULT 0;
