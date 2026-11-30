-- The facts only October knows.
--
-- Every agency answers "what does PR cost for an architecture practice" with
-- "it depends, get in touch". Answering it with a number is the whole reason
-- these pages are worth publishing: an answer engine quotes the page that
-- states a figure and skips the one that does not.
--
-- Daniel writes about thirty of these once. He does not write a thousand
-- answers. The generator uses them across the whole set, the way the
-- illustration style brief conditions every image: written once, applied
-- everywhere, so the set is consistent rather than reinvented per page.
CREATE TABLE IF NOT EXISTS content_knowledge (
  id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  client_id  UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  -- NULL means it applies to every sector. A fee band for architects does not.
  sector     TEXT,
  -- fee | timeline | outcome | opinion | objection | caveat
  kind       TEXT NOT NULL DEFAULT 'fact',
  fact       TEXT NOT NULL,
  -- The year a figure applies to. A 2026 fee band on a page in 2028 is worse
  -- than no figure, and the page has to be able to say which year it means.
  year       INT,
  -- Off rather than deleted, so a fact can be retired without losing what was
  -- true when a page was written.
  active     BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_content_knowledge_client
  ON content_knowledge(client_id, sector, active);

-- Which sector a queued topic is for, so the writer loads the right facts.
-- Parsed out of the rationale string before this, which worked until somebody
-- edited a rationale.
ALTER TABLE content_topic_clusters ADD COLUMN IF NOT EXISTS sector TEXT;
