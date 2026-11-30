-- Auto-drafting SEO articles to WordPress, with art direction.
--
-- Daniel, 30 November: "do the cron to auto draft to wordpress - also images
-- ... i'd love to define a style - perhaps a moodboard of images, so it stays
-- within a style? like i would on weavy? that way they are really good quality
-- images and not just tacky AI graphs".
--
-- Nothing here publishes anything live. The autopilot's last step is the
-- October MI plugin's /draft route, which hard-codes post_status = 'draft', so
-- the output is a filled Drafts queue in wp-admin and a human still presses
-- Publish. That is deliberate: a generator posting straight to a client's live
-- site is the scaled content abuse Google penalises, and the existing pipeline
-- was built around the same rule.

-- ── 1. The schedule ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS content_autopilot (
  client_id      UUID PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
  enabled        BOOLEAN NOT NULL DEFAULT false,
  cadence        TEXT NOT NULL DEFAULT 'weekly',   -- weekly | fortnightly | monthly
  day_of_week    INT NOT NULL DEFAULT 1,           -- 1 = Monday, ISO
  posts_per_run  INT NOT NULL DEFAULT 1,
  -- Which WordPress to push to. A wordpress_plugin connector: the WooCommerce
  -- REST path cannot create posts (its keys only authenticate the wc/
  -- namespaces), so the plugin channel is the only one that works.
  connector_id   UUID REFERENCES connectors(id) ON DELETE SET NULL,
  with_image     BOOLEAN NOT NULL DEFAULT true,
  last_run_at    TIMESTAMPTZ,
  last_error     TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── 2. What each run did ────────────────────────────────────────────────────
-- A run that quietly does nothing is the failure mode of every scheduled job:
-- the AM believes the blog is filling itself and finds out in a quarterly
-- review that it stopped in week two. Every attempt is recorded, including the
-- ones that produced nothing and why.
CREATE TABLE IF NOT EXISTS content_autopilot_runs (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  client_id   UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  started_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  status      TEXT NOT NULL DEFAULT 'running',  -- running | ok | skipped | failed
  -- Why a run produced nothing, in words an account manager can act on:
  -- "no planned topics left", "no WordPress connection", "image budget spent".
  detail      TEXT,
  drafted     INT NOT NULL DEFAULT 0,
  pushed      INT NOT NULL DEFAULT 0,
  draft_ids   JSONB NOT NULL DEFAULT '[]'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_content_autopilot_runs_client
  ON content_autopilot_runs(client_id, started_at DESC);

-- ── 3. The moodboard ────────────────────────────────────────────────────────
-- Reference images define the look, the way a style frame does in Weavy. They
-- are not pasted into the prompt: Claude reads them once and writes a style
-- brief (palette, line, texture, composition, what to avoid), which is then
-- locked into every image prompt for this client. One of them also travels to
-- Firefly as its styleReference.
--
-- Deriving a brief once and reusing it, rather than re-reading the board per
-- image, is what makes the look consistent across posts: the same sentences
-- condition every generation, so run-to-run drift is the model's sampling
-- rather than a fresh interpretation of the board each time.
CREATE TABLE IF NOT EXISTS content_image_styles (
  client_id   UUID PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
  -- The human's own direction, in their words. Always wins over the derived
  -- brief, and is fed to Claude when deriving it.
  notes       TEXT,
  style_brief TEXT,          -- Claude's reading of the board
  derived_at  TIMESTAMPTZ,
  -- Which reference travels to the generator as styleReference.
  anchor_id   UUID,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS content_style_references (
  id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  client_id  UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  file_path  TEXT NOT NULL,      -- local, under the client's upload folder
  source_url TEXT,               -- where it came from, if anywhere
  caption    TEXT,
  position   INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_content_style_refs_client
  ON content_style_references(client_id, position);

-- ── 4. The image on a draft ─────────────────────────────────────────────────
ALTER TABLE content_drafts ADD COLUMN IF NOT EXISTS hero_image_path TEXT;
ALTER TABLE content_drafts ADD COLUMN IF NOT EXISTS hero_image_prompt TEXT;
ALTER TABLE content_drafts ADD COLUMN IF NOT EXISTS hero_image_alt TEXT;
-- Which run made it, so an AM looking at a draft can see it was not hand-made.
ALTER TABLE content_drafts ADD COLUMN IF NOT EXISTS autopilot_run_id UUID;

-- ── 5. A budget this can be stopped with ────────────────────────────────────
-- The autopilot spends money on a schedule with nobody watching, which is the
-- one shape of AI spend that can run for a month before anyone notices. It is
-- gated per article, not per run, because a run of five starts under the cap
-- and can finish well over it.
--
-- content_draft is new: the draft generator never set a feature, so it
-- defaulted to report_narrative and every blog post ever written has billed
-- against reporting. Historic rows stay where they are; from now on they land
-- here.
INSERT INTO ai_task_budgets (task, label, features, monthly_cap_usd)
VALUES
  ('content_autopilot',
   'SEO content autopilot',
   ARRAY['content_draft', 'content_image_style'],
   NULL)
ON CONFLICT (task) DO NOTHING;
