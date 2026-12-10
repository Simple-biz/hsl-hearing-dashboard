-- migrate:up

-- [HSLD-12] Casewell Check review items. The POC sync cron's Casewell sweep
-- writes one row per thing a reviewer should look at; the Casewell Check
-- modal reads them, and the apply/dismiss/link actions close them.
--
--   kind = 'differs'        a linked hearing's column differs from Casewell
--                           (field = the hearings column, casewell_value = the
--                           value to propose). The dash's own value is never
--                           stored: the modal reads it live, so an item fixed
--                           by hand since the sweep drops out on its own.
--   kind = 'unlinked'       a hearing with no casewell_client_id; casewell_value
--                           holds the candidate clients as JSON text.
--   kind = 'casewell_only'  a Casewell client with a hearing date and no dash
--                           hearing; casewell_value holds its fields as JSON text.
--
-- Persisted rather than a live diff so Dismiss sticks across sweeps: at most
-- one active (open or dismissed) item per hearing+field, per unlinked
-- hearing, and per Casewell-only client, so a repeated sweep updates the item
-- instead of adding a second one. Applied and resolved rows stay as history.

CREATE TABLE IF NOT EXISTS casewell_check_items (
  id                  SERIAL PRIMARY KEY,
  kind                TEXT NOT NULL CHECK (kind IN ('differs', 'unlinked', 'casewell_only')),
  hearing_id          INTEGER REFERENCES hearings(id) ON DELETE CASCADE,
  casewell_client_id  BIGINT,
  field               TEXT,
  casewell_value      TEXT,
  status              TEXT NOT NULL DEFAULT 'open'
                        CHECK (status IN ('open', 'applied', 'dismissed', 'resolved')),
  detected_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at         TIMESTAMPTZ,
  resolved_by         INTEGER REFERENCES users(id),
  CHECK (
    (kind = 'differs' AND hearing_id IS NOT NULL AND field IS NOT NULL)
    OR (kind = 'unlinked' AND hearing_id IS NOT NULL)
    OR (kind = 'casewell_only' AND casewell_client_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_casewell_check_items_differs
  ON casewell_check_items (hearing_id, field)
  WHERE kind = 'differs' AND status IN ('open', 'dismissed');

CREATE UNIQUE INDEX IF NOT EXISTS uq_casewell_check_items_unlinked
  ON casewell_check_items (hearing_id)
  WHERE kind = 'unlinked' AND status IN ('open', 'dismissed');

CREATE UNIQUE INDEX IF NOT EXISTS uq_casewell_check_items_casewell_only
  ON casewell_check_items (casewell_client_id)
  WHERE kind = 'casewell_only' AND status IN ('open', 'dismissed');

CREATE INDEX IF NOT EXISTS idx_casewell_check_items_status
  ON casewell_check_items (status, kind);

-- migrate:down

DROP TABLE IF EXISTS casewell_check_items;
