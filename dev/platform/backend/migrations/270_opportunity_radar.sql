-- Opportunity Radar: awards, open calls and submission deadlines.
--
-- Why this exists: RIBA announced an Architecture in India showcase and Studio
-- Saar, a Caro client, was not in it. The open call went to RIBA members and
-- never reached the account team, so the opportunity was lost without anyone
-- knowing it existed. The brief is docs/corbel/briefs/opportunity-radar.md and it
-- outranks any plan that disagrees with it.
--
-- A source is a URL plus a parsing rule plus a frequency, held in a row, so
-- adding a body is config rather than a deploy. Only `parser_type` needs code,
-- and there are two of them: 'rss' and 'page'.

-- ---------------------------------------------------------------------------
-- Sources
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS opp_sources (
  id                 UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name               TEXT NOT NULL,
  issuing_body       TEXT NOT NULL,
  url                TEXT NOT NULL,
  -- 'rss' reads a feed; 'page' extracts a configured region of HTML.
  parser_type        TEXT NOT NULL DEFAULT 'rss',
  -- { selector, link_pattern, user_agent, min_link_text } — all optional. The
  -- page parser falls back to <main> and then <body> when no selector is given.
  parser_config      JSONB NOT NULL DEFAULT '{}'::jsonb,
  check_frequency    TEXT NOT NULL DEFAULT 'daily',
  active             BOOLEAN NOT NULL DEFAULT true,
  -- Why a source is off, so nobody switches it back on without reading this.
  inactive_reason    TEXT,
  last_checked       TIMESTAMPTZ,
  last_status        TEXT,
  -- Hash of the extracted region, not the page: a cookie banner or a nav
  -- rebuild must not read as a new open call.
  last_hash          TEXT,
  -- robots.txt state, refreshed on a cadence rather than per request.
  robots_checked_at  TIMESTAMPTZ,
  robots_allowed     BOOLEAN,
  robots_crawl_delay INTEGER,
  -- Cloudflare Content-Signal verbatim, e.g. 'search=yes,ai-train=no,use=reference'.
  content_signal     TEXT,
  -- false means poll and alert by keyword with no model call for this source.
  allow_ai_extract   BOOLEAN NOT NULL DEFAULT true,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_opp_sources_active ON opp_sources(active) WHERE active = true;

-- ---------------------------------------------------------------------------
-- Opportunities
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS opportunities (
  id                 UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  source_id          UUID NOT NULL REFERENCES opp_sources(id) ON DELETE CASCADE,
  -- Stable per source: a feed guid, or the absolute item URL for a page source.
  external_ref       TEXT NOT NULL,
  title              TEXT,
  -- open_call | award_entry | exhibition_submission | noise. Text, not an enum,
  -- so adding press_callout later is a prompt change and not a migration.
  type               TEXT,
  issuing_body       TEXT,
  url                TEXT,
  opened_at          DATE,
  deadline           DATE,
  eligibility_text   TEXT,
  entry_fee          NUMERIC(12,2),
  -- Whatever the body quotes. Never converted.
  currency           TEXT,
  first_seen         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- new | reviewed | entering | entered | declined | missed, plus two words
  -- that exist so the missed count stays honest:
  --   closed_before_seen, whose deadline had already passed when we first found
  --   it. That is not a miss by the agency and must not be counted as one.
  --   awaiting_outcome, which closed while marked entering. Somebody committed
  --   to it, so it is not a miss either; it is a question for a person, and the
  --   quarterly review needs it apart from both.
  status             TEXT NOT NULL DEFAULT 'new',
  raw_content        TEXT,
  content_hash       TEXT,
  -- Set when a field could not be read. A wrong deadline is worse than none,
  -- so nothing here is ever guessed to fill a column.
  needs_manual_check BOOLEAN NOT NULL DEFAULT false,
  extracted_at       TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (source_id, external_ref)
);

CREATE INDEX IF NOT EXISTS idx_opportunities_deadline ON opportunities(deadline);
CREATE INDEX IF NOT EXISTS idx_opportunities_status ON opportunities(status);
CREATE INDEX IF NOT EXISTS idx_opportunities_unextracted ON opportunities(extracted_at) WHERE extracted_at IS NULL;

-- ---------------------------------------------------------------------------
-- Client profiles — what makes a client eligible, and who acts
-- ---------------------------------------------------------------------------
-- Keyed on clients(id) rather than carrying a client_name, so there is one list
-- of clients in Corbel and not two that drift.
CREATE TABLE IF NOT EXISTS opp_client_profiles (
  client_id      UUID PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
  sectors        TEXT[] NOT NULL DEFAULT '{}',
  project_types  TEXT[] NOT NULL DEFAULT '{}',
  regions        TEXT[] NOT NULL DEFAULT '{}',
  memberships    TEXT[] NOT NULL DEFAULT '{}',
  practice_size  TEXT,
  eligible_awards TEXT[] NOT NULL DEFAULT '{}',
  notes          TEXT,
  -- An alert with no named owner is the inbox problem in a new place, so a
  -- profile without an owner_email gets no alerts and the digest names it.
  owner_email    TEXT,
  owner_name     TEXT,
  owner_user_id  UUID REFERENCES users(id) ON DELETE SET NULL,
  active         BOOLEAN NOT NULL DEFAULT true,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------------
-- Matches — the part that makes this worth building rather than buying
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS opp_matches (
  id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  opportunity_id UUID NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
  client_id      UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  match_score    NUMERIC(3,2),
  -- Stored, not recomputed: the account lead reads why Corbel thinks the client
  -- qualifies before spending a day on an entry, and the reason has to be the
  -- one the decision was made on.
  match_reason   TEXT,
  -- opportunities.content_hash at the time this was scored. When an item's
  -- content changes the score is stale, but only a match nobody has touched
  -- gets re-scored: a human decision outranks a fresh model opinion.
  scored_hash    TEXT,
  owner_user_id  UUID REFERENCES users(id) ON DELETE SET NULL,
  -- new | reviewed | entering | entered | declined | missed | awaiting_outcome
  -- (per client). awaiting_outcome is set by the sweep when a match marked
  -- entering passes its deadline: entered or not, it is not a miss.
  status         TEXT NOT NULL DEFAULT 'new',
  -- What happened after entering: won | shortlisted | lost. Separate from
  -- status because "entered" is a fact about us and "won" is a fact about the
  -- result, and the quarterly review needs to count them apart.
  outcome        TEXT,
  decided_at     TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (opportunity_id, client_id)
);

CREATE INDEX IF NOT EXISTS idx_opp_matches_client ON opp_matches(client_id);
CREATE INDEX IF NOT EXISTS idx_opp_matches_status ON opp_matches(status);

-- ---------------------------------------------------------------------------
-- Alerts — one row per thing actually sent
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS opp_alerts (
  id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  match_id       UUID NOT NULL REFERENCES opp_matches(id) ON DELETE CASCADE,
  channel        TEXT NOT NULL DEFAULT 'email',
  sent_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  recipient      TEXT NOT NULL,
  -- new | d30 | d14 | d3 | missed
  reminder_stage TEXT NOT NULL,
  -- The unique key is the de-duplication: a restart mid-run re-reads rather
  -- than re-sends, and a cron that fires twice cannot chase twice.
  UNIQUE (match_id, reminder_stage, recipient)
);

-- ---------------------------------------------------------------------------
-- Settings — one row
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS opp_settings (
  id                SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  -- 0.6 because a number had to be chosen, not because 0.6 is right. What
  -- tunes it is the gap between what Corbel alerts on and what the team acts on.
  match_threshold   NUMERIC(3,2) NOT NULL DEFAULT 0.60,
  shared_recipients JSONB NOT NULL DEFAULT '[]'::jsonb,
  digest_day        TEXT NOT NULL DEFAULT 'monday',
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO opp_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- The launch sources, as verified against the live sites on 10 December 2026
-- ---------------------------------------------------------------------------
-- Every parser_type below was established by fetching the source, not assumed.
-- Four publish a feed. Eight do not and are read as a page region. One refuses
-- bots and ships inactive with the reason in the row.
--
-- The RIBA paths are riba.org/explore/*, NOT the architecture.com paths in the
-- original brief: architecture.com redirects to riba.org and the briefed
-- /awards-and-competitions path is a 404.

INSERT INTO opp_sources (name, issuing_body, url, parser_type, parser_config, check_frequency, active, inactive_reason)
VALUES
  -- Patterns are the item paths each listing actually links to, counted off the
  -- live pages: 27 links under /explore/awards/ on the awards page, and so on.
  -- A looser pattern pulled in the page's own nav and a Microsoft Forms link.
  ('RIBA — awards', 'RIBA', 'https://www.riba.org/explore/awards/', 'page',
   '{"link_pattern": "/explore/awards/"}'::jsonb, 'daily', true, NULL),

  ('RIBA — competitions', 'RIBA', 'https://www.riba.org/explore/competitions/', 'page',
   '{"link_pattern": "/explore/competitions/"}'::jsonb, 'daily', true, NULL),

  ('RIBA — exhibitions', 'RIBA', 'https://www.riba.org/explore/exhibitions/', 'page',
   '{"link_pattern": "/explore/exhibitions/"}'::jsonb, 'daily', true, NULL),

  ('RIBA — what''s on', 'RIBA', 'https://www.riba.org/whats-on/', 'page',
   '{"link_pattern": "/whats-on/"}'::jsonb, 'daily', true, NULL),

  ('Architects'' Journal', 'Architects'' Journal', 'https://www.architectsjournal.co.uk/feed', 'rss',
   '{}'::jsonb, 'daily', true, NULL),

  ('Architecture Foundation', 'Architecture Foundation', 'https://architecturefoundation.org.uk/news.rss', 'rss',
   '{}'::jsonb, 'daily', true, NULL),

  ('Dezeen (incl. Dezeen Awards)', 'Dezeen', 'https://www.dezeen.com/feed/', 'rss',
   '{}'::jsonb, 'daily', true, NULL),

  ('Architecture Today', 'Architecture Today', 'https://architecturetoday.co.uk/feed/', 'rss',
   '{}'::jsonb, 'daily', true, NULL),

  -- These three served an HTML shell and built the listing in the browser:
  -- LDF's <main> held 1,576 characters and produced zero candidate links. They
  -- fetch through utils/fetchHtml, which renders only when the cheap path comes
  -- back a shell. If no renderer is configured the poll still runs and
  -- last_status says the region looked like a shell, rather than reporting a
  -- quiet week.
  ('Design Museum — what''s on', 'Design Museum', 'https://designmuseum.org/whats-on', 'page',
   '{"render": true, "link_pattern": "/whats-on/|/exhibitions-and-displays/"}'::jsonb, 'daily', true, NULL),

  ('London Design Festival', 'London Design Festival', 'https://londondesignfestival.com/', 'page',
   '{"render": true}'::jsonb, 'daily', true, NULL),

  -- WAF moves to a new per-year path each cycle, so the year lives in the row.
  ('World Architecture Festival', 'World Architecture Festival', 'https://www.worldarchitecturefestival.com/', 'page',
   '{"render": true}'::jsonb, 'daily', true, NULL),

  ('Civic Trust Awards', 'Civic Trust Awards', 'https://www.civictrustawards.org.uk/', 'page',
   '{"link_pattern": "/news/|/the-award|/winners"}'::jsonb, 'daily', true, NULL),

  -- Ships OFF. ribaj.com answers 403 to any non-browser UA, site-wide, both
  -- feed paths included, while its robots.txt says `User-agent: *` / `Allow: /`.
  -- So the stated policy permits the fetch and a bot-detection layer refuses
  -- it. Defeating that by posing as a browser is Daniel's call, not a default:
  -- set parser_config.user_agent and flip active if he wants it. The cleaner
  -- route is forwarding the RIBA member bulletin to an address Corbel reads.
  ('RIBA Journal', 'RIBA Journal', 'https://www.ribaj.com/', 'page',
   '{}'::jsonb, 'daily', false,
   '403 to every bot UA, site-wide, including /feed and /rss. robots.txt allows * at /, so this is bot detection rather than a stated refusal. Needs a decision on user agent, or the member bulletin forwarded in.')
ON CONFLICT DO NOTHING;
