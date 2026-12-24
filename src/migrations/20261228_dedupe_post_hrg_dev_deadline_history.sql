-- migrate:up

-- [HSLD-13-ST55] Before ST55, saving the same Post-HRG Dev deadline again
-- added a history row each time. Delete a row only when its deadline equals
-- the row just before it for the same Post-HRG Dev row, as [HSLD-13-ST53] did
-- for hearings, so the first time each date was set is kept. Nothing
-- references these rows.
DELETE FROM post_hrg_dev_deadline_history d
USING (
  SELECT id, deadline,
         LAG(deadline) OVER (PARTITION BY phd_row_id ORDER BY set_at, id) AS prev
    FROM post_hrg_dev_deadline_history
   WHERE phd_row_id IS NOT NULL  -- rows of unrelated records must not group together
) o
WHERE d.id = o.id AND o.deadline = o.prev;

-- migrate:down

-- The deleted rows are repeats with no meaning of their own. To bring them
-- back, copy them from the pre-migration backup branch.
SELECT 1;
