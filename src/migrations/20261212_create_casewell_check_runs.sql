-- migrate:up

-- [HSLD-12a] One row per complete Casewell Check sweep (written by the POC
-- sync cron after it writes casewell_check_items). The Casewell Check modal
-- reads the latest row to say how fresh its data is ("as of 12 minutes ago");
-- the counts double as a run history. No PHI: counts and timings only.
CREATE TABLE IF NOT EXISTS casewell_check_runs (
  id             SERIAL PRIMARY KEY,
  finished_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  differs        INTEGER NOT NULL,
  unlinked       INTEGER NOT NULL,
  casewell_only  INTEGER NOT NULL,
  upserted       INTEGER NOT NULL,
  resolved       INTEGER NOT NULL
);

-- migrate:down

DROP TABLE IF EXISTS casewell_check_runs;
