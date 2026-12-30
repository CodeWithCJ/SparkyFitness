-- Pace and RPE targets for cardio, and the plan a logged set was done against
-- (#4344).
--
-- 1. workout_preset_exercise_sets / workout_plan_assignment_sets
--    target_pace: planned pace in seconds per kilometre. Clients show it per
--    km or per mile.
--    target_rpe: planned effort, 1 to 10.
-- 2. exercise_entry_sets.planned: what the template asked for when the
--    workout was started, as {duration, distance, pace, rpe} (seconds, km,
--    seconds per km, RPE). It is a copy, so editing or deleting the template
--    later does not change what an old workout is compared with. NULL = the
--    set had no plan, which is every existing row.
--
-- No new table, so the RLS policies are unchanged. Safe to run again.

ALTER TABLE public.workout_preset_exercise_sets
  ADD COLUMN IF NOT EXISTS target_pace numeric,
  ADD COLUMN IF NOT EXISTS target_rpe numeric(3,1);

ALTER TABLE public.workout_plan_assignment_sets
  ADD COLUMN IF NOT EXISTS target_pace numeric,
  ADD COLUMN IF NOT EXISTS target_rpe numeric(3,1);

ALTER TABLE public.exercise_entry_sets
  ADD COLUMN IF NOT EXISTS planned jsonb;

ALTER TABLE public.workout_preset_exercise_sets
  DROP CONSTRAINT IF EXISTS workout_preset_exercise_sets_target_pace_check,
  DROP CONSTRAINT IF EXISTS workout_preset_exercise_sets_target_rpe_check;
ALTER TABLE public.workout_preset_exercise_sets
  ADD CONSTRAINT workout_preset_exercise_sets_target_pace_check
    CHECK (target_pace > 0) NOT VALID,
  ADD CONSTRAINT workout_preset_exercise_sets_target_rpe_check
    CHECK (target_rpe BETWEEN 1 AND 10) NOT VALID;

ALTER TABLE public.workout_plan_assignment_sets
  DROP CONSTRAINT IF EXISTS workout_plan_assignment_sets_target_pace_check,
  DROP CONSTRAINT IF EXISTS workout_plan_assignment_sets_target_rpe_check;
ALTER TABLE public.workout_plan_assignment_sets
  ADD CONSTRAINT workout_plan_assignment_sets_target_pace_check
    CHECK (target_pace > 0) NOT VALID,
  ADD CONSTRAINT workout_plan_assignment_sets_target_rpe_check
    CHECK (target_rpe BETWEEN 1 AND 10) NOT VALID;

COMMENT ON COLUMN public.workout_preset_exercise_sets.target_pace IS
  'Target pace of a cardio set in seconds per km.';
COMMENT ON COLUMN public.workout_preset_exercise_sets.target_rpe IS
  'Target effort (RPE 1-10) of a cardio set.';
COMMENT ON COLUMN public.workout_plan_assignment_sets.target_pace IS
  'Target pace of a cardio set in seconds per km.';
COMMENT ON COLUMN public.workout_plan_assignment_sets.target_rpe IS
  'Target effort (RPE 1-10) of a cardio set.';
COMMENT ON COLUMN public.exercise_entry_sets.planned IS
  'The template''s targets when the workout was started: {duration (s), distance (km), pace (s/km), rpe}. NULL = no plan.';
