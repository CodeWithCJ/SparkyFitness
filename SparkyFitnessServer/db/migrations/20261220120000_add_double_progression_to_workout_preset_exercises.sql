-- Double progression on preset exercises: the reps of each working set climb
-- through a rep range, and once every set reaches the top the weight goes up
-- and the sets start again at the bottom. The mode itself is a new value of
-- the existing progression_mode column (varchar, no check), and rep_goal stays
-- the reps per set that trigger the weight increase, so it is the top of the
-- range. Both new columns are nullable, so existing presets are unchanged.
--
-- rep_range_min: bottom of the rep range; null = 8 (and a null rep_goal
-- counts as 12 in this mode, as an empty fixed-mode goal counts as 8).
-- rep_step: reps each working set goes up by from one session to the next;
-- null = 1.
-- The ranges match REP_RANGE_MIN_MAX and REP_STEP_MAX in
-- shared/src/types/progression.ts.

ALTER TABLE public.workout_preset_exercises
  ADD COLUMN IF NOT EXISTS rep_range_min smallint,
  ADD COLUMN IF NOT EXISTS rep_step smallint;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conname = 'workout_preset_exercises_rep_range_min_range'
                   AND conrelid = 'public.workout_preset_exercises'::regclass) THEN
    ALTER TABLE public.workout_preset_exercises
      ADD CONSTRAINT workout_preset_exercises_rep_range_min_range
      CHECK (rep_range_min IS NULL OR (rep_range_min >= 1 AND rep_range_min <= 100));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conname = 'workout_preset_exercises_rep_step_range'
                   AND conrelid = 'public.workout_preset_exercises'::regclass) THEN
    ALTER TABLE public.workout_preset_exercises
      ADD CONSTRAINT workout_preset_exercises_rep_step_range
      CHECK (rep_step IS NULL OR (rep_step >= 1 AND rep_step <= 10));
  END IF;
END $$;

COMMENT ON COLUMN public.workout_preset_exercises.rep_range_min IS 'Double progression: bottom of the rep range (rep_goal is the top, null = 12); null = 8';
COMMENT ON COLUMN public.workout_preset_exercises.rep_step IS 'Double progression: reps each working set goes up by per session; null = 1';
