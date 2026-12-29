-- migrate:up

-- [HSLD-11-ST3] One hearing row per Casewell client, hearing date and claim
-- type. Benedict decided 2026-12-29 that a T2 row and a T16 row for the same
-- client and date are separate hearings, so claim_type is part of the key.
--
-- Apply only after the duplicate query returns zero rows:
--   SELECT casewell_client_id, hearing_date, claim_type FROM hearings
--    WHERE casewell_client_id IS NOT NULL
--    GROUP BY 1, 2, 3 HAVING COUNT(*) > 1;
-- Extra copies are archived through the app's archive action, never deleted.
--
-- Rows with a NULL casewell_client_id (or a NULL claim_type) are not checked,
-- since Postgres treats NULLs as distinct: unlinked hearings are left to the
-- Casewell Check review.

CREATE UNIQUE INDEX IF NOT EXISTS uq_hearings_casewell_client_date_claim_type
  ON hearings (casewell_client_id, hearing_date, claim_type);

-- migrate:down

DROP INDEX IF EXISTS uq_hearings_casewell_client_date_claim_type;
