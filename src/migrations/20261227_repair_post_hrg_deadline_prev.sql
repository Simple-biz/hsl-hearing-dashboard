-- migrate:up

-- [HSLD-13-ST54] Before [HSLD-13-ST51], saving the same Post-HRG deadline
-- again set post_hrg_deadline_prev to that same date. Rebuild it from the
-- history: the latest date there that differs from the current one, or NULL
-- when there is none. Only rows where prev equals the current date change.
UPDATE hearings h
   SET post_hrg_deadline_prev = (
     SELECT y.deadline
       FROM post_hrg_deadline_history y
      WHERE y.hearing_id = h.id AND y.deadline <> h.post_hrg_deadline
      ORDER BY y.set_at DESC, y.id DESC
      LIMIT 1
   )
 WHERE h.post_hrg_deadline_prev = h.post_hrg_deadline;

-- migrate:down

-- The old values were all equal to the current deadline and carried no
-- meaning. To bring them back, copy them from the pre-migration backup branch.
SELECT 1;
