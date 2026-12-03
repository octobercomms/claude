-- A coverage entry keeps the publisher's own description of the piece.
--
-- "Log coverage from a link" already stored headline, date, outlet and
-- journalist. Those four identify a piece; they do not show it. An AM looking
-- at the editorial log, or a client reading a coverage report, wants to see
-- what ran: the hero image, the standfirst, and whether the piece is readable
-- without a subscription.
--
-- All of this comes from the <script type="application/ld+json"> NewsArticle
-- block the publisher emits for Google News and social cards, which is served
-- to everyone because being read by machines that are not logged in is its
-- entire purpose.
--
-- WHAT IS DELIBERATELY NOT HERE: a column for the article text. The extractor
-- drops articleBody and wp-json content.rendered whether or not the publisher
-- served them. A log records that a piece ran and what the publisher's own
-- standfirst says it said; reading the piece is what story_url is for. Adding
-- a body column later would be the moment that stopped being true, so there
-- is no column to fill.
--
--   standfirst      the publisher's public summary (og:description / JSON-LD
--                   description). Written to be reproduced: it is what a
--                   social card shows.
--   hero_image_url  the article's own lead image, by URL. Not copied to our
--                   storage; the log points at the publisher's copy.
--   access          'free' | 'paywalled' | 'unknown'. The publisher's own
--                   declaration via isAccessibleForFree, which Google asks
--                   for on metered content. 'unknown' when they say nothing,
--                   never assumed free.
--   captured_json   what the extractor read and which source produced it, so
--                   a wrong field is traceable and the AM can see whether the
--                   row rests on structured data or on a model filling gaps.
--   captured_at     when that happened. A capture from 2026 against a page
--                   rewritten since is still evidence of what ran.

ALTER TABLE pr_editorial_log
  ADD COLUMN IF NOT EXISTS standfirst     TEXT,
  ADD COLUMN IF NOT EXISTS hero_image_url TEXT,
  ADD COLUMN IF NOT EXISTS access         VARCHAR(20),
  ADD COLUMN IF NOT EXISTS captured_json  JSONB,
  ADD COLUMN IF NOT EXISTS captured_at    TIMESTAMPTZ;

-- Reports group by what the client is able to open, so this is filtered on.
CREATE INDEX IF NOT EXISTS pr_editorial_log_access_idx
  ON pr_editorial_log (client_id, access);
