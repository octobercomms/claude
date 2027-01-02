-- Page types, and scoring a draft before it reaches WordPress.
--
-- Two changes, from Daniel on 30 November. First, where search is going:
-- generic "what is" posts are the thing losing clicks, and comparison, cost
-- and decision-stage pages are what still works. The autopilot wrote one shape
-- of document, a guide, whatever the keyword was. Now the queue carries a type
-- and the type changes what gets written.
--
-- Second: "yoast often suggests lots of things to make it a better post ... so
-- what we build is hitting all of that." Every draft is now scored against
-- Yoast's checks and against the citation-structure check Corbel already had, and
-- a draft that fails gets one rewrite against the specific failures before it
-- is pushed. The scores are stored so an article that still falls short is
-- visible rather than being discovered in wp-admin.

ALTER TABLE content_topic_clusters ADD COLUMN IF NOT EXISTS page_type TEXT NOT NULL DEFAULT 'guide';
ALTER TABLE content_drafts        ADD COLUMN IF NOT EXISTS page_type TEXT NOT NULL DEFAULT 'guide';

-- 0-100, the share of Yoast checks that came back green.
ALTER TABLE content_drafts ADD COLUMN IF NOT EXISTS yoast_score INT;
-- The full per-check result, so the editor can show what is still orange
-- without re-running the analysis.
ALTER TABLE content_drafts ADD COLUMN IF NOT EXISTS yoast_checks JSONB;
-- citationStructure.scorePage on the rendered HTML: is this shaped so an
-- answer engine can lift a quote out of it.
ALTER TABLE content_drafts ADD COLUMN IF NOT EXISTS citation_score INT;
-- How many rewrite passes it took. A client whose articles always need one is
-- a brief problem, not a model problem, and this is the only way to see it.
ALTER TABLE content_drafts ADD COLUMN IF NOT EXISTS revisions INT NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_content_drafts_scores
  ON content_drafts(client_id, yoast_score);
