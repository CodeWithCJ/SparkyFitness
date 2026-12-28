-- Failure handling and an AMRAP bonus for weight progression (#3834). Every
-- column is nullable and null means off, so existing presets are unchanged.
--
-- failures_allowed: consecutive sessions that may miss the goal before a
-- deload (0 deloads after the first miss). The count is derived from the
-- exercise's recent history, never stored.
-- deload_percent: percentage taken off on a deload; null uses 10.
-- amrap_bonus_reps: reps on the last working AMRAP set that earn a larger
-- increment; amrap_bonus_multiplier is that increment's multiple (null = 2).
-- The ranges match FAILURES_ALLOWED_MAX and friends in
-- shared/src/types/progression.ts. The two decimals are unconstrained numeric
-- so a value the API accepts (a 1.25x multiplier) is stored as sent rather
-- than rounded, and only the range checks bound them.

ALTER TABLE public.workout_preset_exercises
  ADD COLUMN IF NOT EXISTS failures_allowed smallint,
  ADD COLUMN IF NOT EXISTS deload_percent numeric,
  ADD COLUMN IF NOT EXISTS amrap_bonus_reps smallint,
  ADD COLUMN IF NOT EXISTS amrap_bonus_multiplier numeric;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conname = 'workout_preset_exercises_failures_allowed_range'
                   AND conrelid = 'public.workout_preset_exercises'::regclass) THEN
    ALTER TABLE public.workout_preset_exercises
      ADD CONSTRAINT workout_preset_exercises_failures_allowed_range
      CHECK (failures_allowed IS NULL OR (failures_allowed >= 0 AND failures_allowed <= 5));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conname = 'workout_preset_exercises_deload_percent_range'
                   AND conrelid = 'public.workout_preset_exercises'::regclass) THEN
    ALTER TABLE public.workout_preset_exercises
      ADD CONSTRAINT workout_preset_exercises_deload_percent_range
      CHECK (deload_percent IS NULL OR (deload_percent >= 1 AND deload_percent <= 50));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conname = 'workout_preset_exercises_amrap_bonus_reps_range'
                   AND conrelid = 'public.workout_preset_exercises'::regclass) THEN
    ALTER TABLE public.workout_preset_exercises
      ADD CONSTRAINT workout_preset_exercises_amrap_bonus_reps_range
      CHECK (amrap_bonus_reps IS NULL OR (amrap_bonus_reps >= 1 AND amrap_bonus_reps <= 100));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conname = 'workout_preset_exercises_amrap_bonus_multiplier_range'
                   AND conrelid = 'public.workout_preset_exercises'::regclass) THEN
    ALTER TABLE public.workout_preset_exercises
      ADD CONSTRAINT workout_preset_exercises_amrap_bonus_multiplier_range
      CHECK (amrap_bonus_multiplier IS NULL OR (amrap_bonus_multiplier > 1 AND amrap_bonus_multiplier <= 5));
  END IF;
END $$;

COMMENT ON COLUMN public.workout_preset_exercises.failures_allowed IS 'Consecutive missed sessions held before a deload (weight progression only); null = off';
COMMENT ON COLUMN public.workout_preset_exercises.deload_percent IS 'Percent taken off the weight on a deload; null = 10';
COMMENT ON COLUMN public.workout_preset_exercises.amrap_bonus_reps IS 'Reps on the last working AMRAP set that earn the bonus increment; null = off';
COMMENT ON COLUMN public.workout_preset_exercises.amrap_bonus_multiplier IS 'Increment multiple for the AMRAP bonus; null = 2';
