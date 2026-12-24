-- migrate:up

-- [HSLD-13-ST53] Before [HSLD-13-ST51], saving the same Post-HRG deadline
-- again added a history row each time. Delete a row only when its deadline
-- equals the row just before it for the same hearing, so the first time each
-- date was set is kept. Nothing references these rows.
-- Accepted in [HSLD-03-PR13]: clearing a deadline writes no history row, so
-- a date set again after a clear also counts as a repeat and its row goes.
-- The date stays right; only who re-set it is lost.
DELETE FROM post_hrg_deadline_history d
USING (
  SELECT id, deadline,
         LAG(deadline) OVER (PARTITION BY hearing_id ORDER BY set_at, id) AS prev
    FROM post_hrg_deadline_history
) o
WHERE d.id = o.id AND o.deadline = o.prev;

-- migrate:down

-- The deleted rows are repeats with no meaning of their own. To bring them
-- back, copy them from the pre-migration backup branch.
SELECT 1;
