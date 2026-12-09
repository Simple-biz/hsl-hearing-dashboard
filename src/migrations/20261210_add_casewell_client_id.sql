-- migrate:up

-- Casewell client id on hearings and archived_hearings: Casewell's own
-- clients.id (ClientListItem.id in the Casewell partner API). This is the
-- durable link between a hearing and its Casewell client, replacing the
-- Chronicle id parsed from chronicle_link, since Chronicle is being retired
-- and newer Casewell clients have no legacy_client_id.
--
-- Soft foreign key: Casewell is a separate database, so this is not enforced
-- by Postgres. Only ids read from the Casewell API are ever written here.
-- Many hearings can share one client (reschedules, separate claims), so the
-- plain index is not unique. Nullable: hearings with no confident match stay
-- NULL until reviewed.
--
-- On archived_hearings too, so archive/unarchive carry the link across
-- instead of dropping it.

ALTER TABLE hearings ADD COLUMN IF NOT EXISTS casewell_client_id BIGINT;
ALTER TABLE archived_hearings ADD COLUMN IF NOT EXISTS casewell_client_id BIGINT;
CREATE INDEX IF NOT EXISTS idx_hearings_casewell_client_id ON hearings (casewell_client_id);
CREATE INDEX IF NOT EXISTS idx_archived_hearings_casewell_client_id ON archived_hearings (casewell_client_id);

-- migrate:down

DROP INDEX IF EXISTS idx_archived_hearings_casewell_client_id;
DROP INDEX IF EXISTS idx_hearings_casewell_client_id;
ALTER TABLE archived_hearings DROP COLUMN IF EXISTS casewell_client_id;
ALTER TABLE hearings DROP COLUMN IF EXISTS casewell_client_id;
