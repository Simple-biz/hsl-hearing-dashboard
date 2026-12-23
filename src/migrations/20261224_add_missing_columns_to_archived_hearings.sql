-- migrate:up

-- [HSLD-13-ST11] Archiving copied only 38 of the 62 hearing columns, so
-- unarchiving lost links, POC, engagement, the Post-HRG fields and every
-- workflow timestamp. These are the missing columns, with the same types as
-- in hearings. They stay nullable with no default: rows archived before this
-- migration have no value, and unarchive falls back to the hearings default
-- for the columns that are NOT NULL there.
ALTER TABLE archived_hearings
  ADD COLUMN IF NOT EXISTS medical_records_team         VARCHAR(100),
  ADD COLUMN IF NOT EXISTS mr_team_assigned_at          TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS date_added                   TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS created_at                   TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at                   TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS mr_hearing_status            VARCHAR(50),
  ADD COLUMN IF NOT EXISTS moa                          BOOLEAN,
  ADD COLUMN IF NOT EXISTS five_day                     BOOLEAN,
  ADD COLUMN IF NOT EXISTS assignment_timestamp         TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS credited                     BOOLEAN,
  ADD COLUMN IF NOT EXISTS post_hrg_dev_status          VARCHAR,
  ADD COLUMN IF NOT EXISTS post_hrg_requirements        TEXT,
  ADD COLUMN IF NOT EXISTS post_hrg_deadline_prev       DATE,
  ADD COLUMN IF NOT EXISTS post_hrg_deadline_changed_by VARCHAR,
  ADD COLUMN IF NOT EXISTS chronicle_link               TEXT,
  ADD COLUMN IF NOT EXISTS ovh_link                     TEXT,
  ADD COLUMN IF NOT EXISTS task_assigned_at             TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rep_docs_complete_at         TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS fee_agreement_complete_at    TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS five_day_notice_at           TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS phi_sheet_complete_at        TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS post_hrg_report              BOOLEAN,
  ADD COLUMN IF NOT EXISTS post_hrg_report_at           TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS client_engagement            TEXT,
  ADD COLUMN IF NOT EXISTS poc                          TEXT,
  ADD COLUMN IF NOT EXISTS poc_synced_at                TIMESTAMPTZ;

-- migrate:down

ALTER TABLE archived_hearings
  DROP COLUMN IF EXISTS medical_records_team,
  DROP COLUMN IF EXISTS mr_team_assigned_at,
  DROP COLUMN IF EXISTS date_added,
  DROP COLUMN IF EXISTS created_at,
  DROP COLUMN IF EXISTS updated_at,
  DROP COLUMN IF EXISTS mr_hearing_status,
  DROP COLUMN IF EXISTS moa,
  DROP COLUMN IF EXISTS five_day,
  DROP COLUMN IF EXISTS assignment_timestamp,
  DROP COLUMN IF EXISTS credited,
  DROP COLUMN IF EXISTS post_hrg_dev_status,
  DROP COLUMN IF EXISTS post_hrg_requirements,
  DROP COLUMN IF EXISTS post_hrg_deadline_prev,
  DROP COLUMN IF EXISTS post_hrg_deadline_changed_by,
  DROP COLUMN IF EXISTS chronicle_link,
  DROP COLUMN IF EXISTS ovh_link,
  DROP COLUMN IF EXISTS task_assigned_at,
  DROP COLUMN IF EXISTS rep_docs_complete_at,
  DROP COLUMN IF EXISTS fee_agreement_complete_at,
  DROP COLUMN IF EXISTS five_day_notice_at,
  DROP COLUMN IF EXISTS phi_sheet_complete_at,
  DROP COLUMN IF EXISTS post_hrg_report,
  DROP COLUMN IF EXISTS post_hrg_report_at,
  DROP COLUMN IF EXISTS client_engagement,
  DROP COLUMN IF EXISTS poc,
  DROP COLUMN IF EXISTS poc_synced_at;
