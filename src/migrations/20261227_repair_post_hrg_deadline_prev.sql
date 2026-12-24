-- migrate:up

-- [HSLD-13-ST54] Before [HSLD-13-ST51], saving the same Post-HRG deadline
-- again set post_hrg_deadline_prev to that same date and
-- post_hrg_deadline_changed_by to whoever re-saved. Rebuild both from the
-- history (ST53 has already removed its repeat rows): prev is the latest date
-- there that differs from the current one, or NULL when there is none;
-- changed_by is who set the current date. Only rows where prev equals the
-- current date change. Archived hearings had none on dev-env.
UPDATE hearings h
   SET post_hrg_deadline_prev = (
         SELECT y.deadline
           FROM post_hrg_deadline_history y
          WHERE y.hearing_id = h.id AND y.deadline <> h.post_hrg_deadline
          ORDER BY y.set_at DESC, y.id DESC
          LIMIT 1
       ),
       post_hrg_deadline_changed_by = COALESCE((
         SELECT y.set_by
           FROM post_hrg_deadline_history y
          WHERE y.hearing_id = h.id AND y.deadline = h.post_hrg_deadline
          ORDER BY y.set_at DESC, y.id DESC
          LIMIT 1
       ), h.post_hrg_deadline_changed_by)
 WHERE h.post_hrg_deadline_prev = h.post_hrg_deadline;

-- migrate:down

-- The old values were all equal to the current deadline and carried no
-- meaning. To bring them back, copy them from the pre-migration backup branch.
SELECT 1;
