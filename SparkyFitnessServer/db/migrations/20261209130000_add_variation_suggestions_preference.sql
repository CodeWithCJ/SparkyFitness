-- Migration: Let a person turn off the "try a variation" suggestion (#3167).
-- File: SparkyFitnessServer/db/migrations/20261209130000_add_variation_suggestions_preference.sql
--
-- One optional switch on user_preferences, on by default so nothing changes for
-- anyone who does not touch it. Additive and re-runnable; the existing owner
-- policy on user_preferences covers it.

ALTER TABLE public.user_preferences
  ADD COLUMN IF NOT EXISTS variation_suggestions_enabled BOOLEAN NOT NULL DEFAULT TRUE;

COMMENT ON COLUMN public.user_preferences.variation_suggestions_enabled IS 'Show the "you have done this in most recent workouts, try a variation?" suggestion during workouts.';
