-- Deciding what happens to the pages that already exist.
--
-- Before a single new page is written. Running the audit first will shrink the
-- plan, which is the point: some of the thousand already exist in worse form,
-- and the old posts hold the real numbers the new ones need.
--
-- The decision needs two facts about every URL and Corbel only had one. It could
-- already tell which pages are THIN, via content_audits. It could not tell
-- which are quietly EARNING, because Search Console was pulled for reporting
-- and never stored per page. Those are different questions and only one of
-- them should govern a delete.
--
-- The classic migration failure is removing pages that were bringing traffic
-- nobody was looking at. The second is redirecting everything to the homepage,
-- which Google treats as a soft 404 and which throws away whatever the old
-- page had.

CREATE TABLE IF NOT EXISTS gsc_page_stats (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  client_id   UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  page_url    TEXT NOT NULL,
  clicks      INT NOT NULL DEFAULT 0,
  impressions INT NOT NULL DEFAULT 0,
  ctr         NUMERIC(8,5),
  position    NUMERIC(8,3),
  -- The window these numbers cover, so a stale snapshot is visible rather
  -- than being read as "this page earns nothing".
  start_date  DATE NOT NULL,
  end_date    DATE NOT NULL,
  fetched_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (client_id, page_url, start_date, end_date)
);
CREATE INDEX IF NOT EXISTS idx_gsc_page_stats_client
  ON gsc_page_stats(client_id, clicks DESC);

-- Old URL to new URL, and what to do with it.
--
-- Recorded rather than applied: Corbel does not own the client's redirects, and
-- the output is a list somebody puts into the site. A redirect Corbel thought it
-- had made and had not is worse than no redirect at all.
CREATE TABLE IF NOT EXISTS content_redirects (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  client_id   UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  from_url    TEXT NOT NULL,
  to_url      TEXT,
  -- keep | rewrite | merge | redirect | gone
  action      TEXT NOT NULL,
  -- Why, in words an account manager can act on.
  reason      TEXT,
  clicks      INT NOT NULL DEFAULT 0,
  impressions INT NOT NULL DEFAULT 0,
  thin_score  INT,
  -- Set when somebody has actually put it live on the site.
  applied_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (client_id, from_url)
);
CREATE INDEX IF NOT EXISTS idx_content_redirects_client
  ON content_redirects(client_id, action);

-- Which WordPress post type the autopilot pushes to. 'post' keeps every
-- existing client exactly as it is; October's own engine uses the Answers
-- type so a thousand generated pages do not bury the blog.
ALTER TABLE content_autopilot ADD COLUMN IF NOT EXISTS post_type TEXT NOT NULL DEFAULT 'post';
