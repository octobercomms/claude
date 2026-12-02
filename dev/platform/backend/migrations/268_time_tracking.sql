-- Time tracking, for retainer burn.
--
-- The question this exists to answer is not "how many hours did we do" but
-- "which clients are we over-servicing", which is the one that protects margin.
-- So a retainer is a first-class row, not a number typed into a report.
--
-- Three decisions worth stating, because each is load-bearing and none is
-- obvious from the column names.

-- 1. A RETAINER HAS DATES. Retainers change, and a change must not rewrite
--    history: November's burn has to keep being measured against November's
--    retainer after the January increase. So the retainer that applies is the
--    one effective over the month being reported, not the newest row.
CREATE TABLE IF NOT EXISTS client_retainers (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  client_id         UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  -- The retainer itself. Hours is what burn is measured against; fee is here so
  -- an effective-hourly-rate view can be added without a second migration, and
  -- is nullable because a client can be on hours with the fee held elsewhere.
  hours_per_month   NUMERIC(7,2) NOT NULL CHECK (hours_per_month > 0),
  fee_amount        NUMERIC(12,2) CHECK (fee_amount IS NULL OR fee_amount >= 0),
  -- 2. CURRENCY IS PER RETAINER AND NEVER CONVERTED. October bills in GBP, USD
  --    and EUR, and a total that adds them is worse than no total: it is a
  --    number that looks right. Burn is reported inside one currency or not at
  --    all, and the service refuses to sum across them.
  currency          CHAR(3) NOT NULL DEFAULT 'GBP' CHECK (currency IN ('GBP', 'USD', 'EUR')),
  effective_from    DATE NOT NULL,
  effective_to      DATE,          -- NULL = still current
  note              TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (effective_to IS NULL OR effective_to >= effective_from)
);

CREATE INDEX IF NOT EXISTS idx_client_retainers_client
  ON client_retainers(client_id, effective_from DESC);

-- One current retainer per client. Without this a second "current" row makes
-- burn depend on row order, which is the kind of wrong that reports a
-- comfortable number on a client being given away.
CREATE UNIQUE INDEX IF NOT EXISTS uq_client_retainers_current
  ON client_retainers(client_id) WHERE effective_to IS NULL;

CREATE TABLE IF NOT EXISTS time_entries (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  client_id     UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  -- SET NULL, not CASCADE: deleting a user must not delete the hours they
  -- logged against a client, which are a record of work done and may already
  -- have been invoiced.
  user_id       UUID REFERENCES users(id) ON DELETE SET NULL,
  -- Timer entries carry both; manual entries carry neither.
  started_at    TIMESTAMPTZ,
  ended_at      TIMESTAMPTZ,
  -- 3. MINUTES IS THE SOURCE OF TRUTH once an entry is closed, computed from
  --    server time when a timer stops. The timestamps are kept for the audit
  --    trail, but an edited duration must not fight them: if a timer ran over
  --    lunch and the 90 minutes is corrected to 40, the report has to say 40.
  --    NULL means a timer is still running, which is also how a running timer
  --    is found — so burn counts closed entries only and cannot jump the
  --    moment somebody presses start.
  minutes       INTEGER CHECK (minutes IS NULL OR (minutes > 0 AND minutes <= 1440)),
  -- The day the work counts against, separate from started_at so that work
  -- past midnight lands on the right day and a manual entry needs no
  -- timestamps at all.
  entry_date    DATE NOT NULL,
  note          TEXT,
  source        VARCHAR(8) NOT NULL DEFAULT 'manual' CHECK (source IN ('timer', 'manual')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- A running timer has a start and no end; anything closed has both or
  -- neither. This is what stops a half-written row counting as nothing.
  CHECK (
    (minutes IS NULL AND started_at IS NOT NULL AND ended_at IS NULL)   -- running
    OR (minutes IS NOT NULL)                                            -- closed
  )
);

CREATE INDEX IF NOT EXISTS idx_time_entries_client_date
  ON time_entries(client_id, entry_date DESC);
CREATE INDEX IF NOT EXISTS idx_time_entries_user_date
  ON time_entries(user_id, entry_date DESC);

-- One running timer per person. Two would double-count the same hour, and the
-- UI would have no honest way to show which is "the" timer.
CREATE UNIQUE INDEX IF NOT EXISTS uq_time_entries_one_running
  ON time_entries(user_id) WHERE minutes IS NULL;

CREATE TRIGGER update_time_entries_updated_at BEFORE UPDATE ON time_entries
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
