-- migrate:up

-- [HSLD-13-ST32] Archiving deletes the hearing, and the foreign keys then
-- delete its Rep Docs row, reschedule and deadline history and reminders
-- (ON DELETE CASCADE) and detach its Post-HRG Dev records (SET NULL).
-- This column holds a snapshot of those rows, taken in the same statement as
-- the archive, so unarchive can put them back. Nullable: rows archived before
-- this migration have no snapshot and restore as they did before.
ALTER TABLE archived_hearings
  ADD COLUMN IF NOT EXISTS linked_records JSONB;

-- migrate:down

ALTER TABLE archived_hearings
  DROP COLUMN IF EXISTS linked_records;
