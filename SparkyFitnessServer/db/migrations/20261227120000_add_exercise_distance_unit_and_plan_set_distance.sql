-- Distance units per exercise and distance targets in workout plans.
--
-- 1. exercises.distance_unit (#4307, #3732): the unit this exercise's distance
--    is typed and shown in ('km', 'miles' or 'm'), so a rower can count metres
--    while everything else stays in miles. NULL follows the account's distance
--    unit, so existing rows need no backfill. Display only: every distance
--    stays stored in kilometres, so diary entries take no copy of it and read
--    the exercise's current value.
-- 2. workout_plan_assignment_sets.distance (#4344): the target distance (km)
--    of a planned cardio set, as workout_preset_exercise_sets already has.
--
-- No new table, so the RLS policies are unchanged. Safe to run again.

ALTER TABLE public.exercises
  ADD COLUMN IF NOT EXISTS distance_unit text;

ALTER TABLE public.exercises
  DROP CONSTRAINT IF EXISTS exercises_distance_unit_check;

ALTER TABLE public.exercises
  ADD CONSTRAINT exercises_distance_unit_check
  CHECK (distance_unit IN ('km', 'miles', 'm')) NOT VALID;

COMMENT ON COLUMN public.exercises.distance_unit IS
  'Unit this exercise''s distance is typed and shown in: km, miles or m. NULL = the account''s distance unit. Stored distances stay in km.';

ALTER TABLE public.workout_plan_assignment_sets
  ADD COLUMN IF NOT EXISTS distance numeric;

COMMENT ON COLUMN public.workout_plan_assignment_sets.distance IS
  'Target distance in km; meaningful on duration_distance and weight_distance sets.';
