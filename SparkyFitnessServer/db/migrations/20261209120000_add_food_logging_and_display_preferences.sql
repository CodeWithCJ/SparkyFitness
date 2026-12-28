-- Migration: Food logging defaults and nutrient display mode (#3929, #2792, #2435).
-- File: SparkyFitnessServer/db/migrations/20261209120000_add_food_logging_and_display_preferences.sql
--
-- Four display and default preferences on user_preferences. Additive and
-- re-runnable; the existing owner policy on user_preferences covers them.

ALTER TABLE public.user_preferences
  ADD COLUMN IF NOT EXISTS default_food_quantity_mode TEXT NOT NULL DEFAULT 'current'
    CHECK (default_food_quantity_mode IN ('current', 'serving', 'last_used', 'blank')),
  ADD COLUMN IF NOT EXISTS nutrient_display_mode TEXT NOT NULL DEFAULT 'consumed'
    CHECK (nutrient_display_mode IN ('consumed', 'remaining', 'both')),
  ADD COLUMN IF NOT EXISTS default_food_share_public BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS default_exercise_share_public BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN public.user_preferences.default_food_quantity_mode IS 'Where the quantity starts when logging a food: current, serving, last_used or blank.';
COMMENT ON COLUMN public.user_preferences.nutrient_display_mode IS 'How nutrient totals show against goals on the web diary: consumed, remaining or both.';
COMMENT ON COLUMN public.user_preferences.default_food_share_public IS 'New foods the person creates are shared publicly unless they choose otherwise.';
COMMENT ON COLUMN public.user_preferences.default_exercise_share_public IS 'New exercises the person creates are shared publicly unless they choose otherwise.';
