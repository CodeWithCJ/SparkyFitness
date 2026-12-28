-- Migration: Record how a fast ended (#2521). Additive; re-runnable.
-- File: SparkyFitnessServer/db/migrations/20261208120000_add_fasting_outcome_and_reason.sql
--
-- All columns are optional. fasting_logs keeps its existing check-in RLS policy,
-- so no policy change is needed. The value lists mirror FASTING_OUTCOMES and
-- FASTING_END_REASONS in shared/src/schemas/api/FastingOutcome.api.zod.ts.

ALTER TABLE public.fasting_logs
  ADD COLUMN IF NOT EXISTS outcome TEXT
    CHECK (outcome IN ('completed', 'ended_early', 'extended', 'interrupted', 'manual')),
  ADD COLUMN IF NOT EXISTS end_reason TEXT
    CHECK (end_reason IN (
      'target_reached', 'hunger', 'cravings', 'social', 'work', 'travel',
      'exercise', 'felt_unwell', 'medication', 'consumed_calories', 'forgot',
      'chose_to_end', 'sleep_schedule', 'other'
    )),
  ADD COLUMN IF NOT EXISTS secondary_reasons TEXT[]
    CHECK (secondary_reasons <@ ARRAY[
      'target_reached', 'hunger', 'cravings', 'social', 'work', 'travel',
      'exercise', 'felt_unwell', 'medication', 'consumed_calories', 'forgot',
      'chose_to_end', 'sleep_schedule', 'other'
    ]::text[]),
  ADD COLUMN IF NOT EXISTS difficulty SMALLINT
    CHECK (difficulty BETWEEN 0 AND 10),
  ADD COLUMN IF NOT EXISTS notes TEXT
    CHECK (char_length(notes) <= 1000);

COMMENT ON COLUMN public.fasting_logs.outcome IS 'How the fast ended: completed, ended_early, extended, interrupted or manual. Optional.';
COMMENT ON COLUMN public.fasting_logs.end_reason IS 'Main reason the fast ended. Optional.';
COMMENT ON COLUMN public.fasting_logs.secondary_reasons IS 'Other reasons that contributed. Optional.';
COMMENT ON COLUMN public.fasting_logs.difficulty IS 'How hard the fast was, 0 (easy) to 10 (very hard). Optional.';
COMMENT ON COLUMN public.fasting_logs.notes IS 'Free-text note about how the fast ended. Optional.';
