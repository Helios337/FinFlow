-- The data was made when the image was built. Move its dates forward to now, or
-- every case would look overdue a few days after a deploy.
BEGIN;
CREATE TEMP TABLE age AS SELECT now() - max(created_at) AS gap FROM case_events;
UPDATE exception_cases SET
    created_at = created_at + gap,
    updated_at = updated_at + gap,
    due_at = due_at + gap,
    resolved_at = resolved_at + gap
FROM age;
UPDATE case_events SET created_at = created_at + gap FROM age;
COMMIT;
