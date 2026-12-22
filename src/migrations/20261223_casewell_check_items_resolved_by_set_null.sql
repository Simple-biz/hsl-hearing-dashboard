-- migrate:up

-- [HSLD-12-ST6] Deleting a user who resolved a Casewell Check item failed on
-- this foreign key, which had no ON DELETE action. Clear the reference
-- instead, the same rule rep_docs_acknowledged_by uses. The item keeps its
-- status and resolved_at as history.
ALTER TABLE casewell_check_items
  DROP CONSTRAINT IF EXISTS casewell_check_items_resolved_by_fkey,
  ADD CONSTRAINT casewell_check_items_resolved_by_fkey
    FOREIGN KEY (resolved_by) REFERENCES users(id) ON DELETE SET NULL;

-- migrate:down

ALTER TABLE casewell_check_items
  DROP CONSTRAINT IF EXISTS casewell_check_items_resolved_by_fkey,
  ADD CONSTRAINT casewell_check_items_resolved_by_fkey
    FOREIGN KEY (resolved_by) REFERENCES users(id);
