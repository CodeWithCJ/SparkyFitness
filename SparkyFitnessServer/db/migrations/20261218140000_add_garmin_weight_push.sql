-- Migration: Opt-in push of weight and body composition to Garmin Connect.
-- Date: 2026-12-05
--
-- user_preferences.garmin_push_weight is the opt-in (off by default).
-- garmin_weight_pushes holds what was last sent to Garmin for each day, so a
-- weigh-in is never sent twice and a changed value is sent again.

ALTER TABLE public.user_preferences
  ADD COLUMN IF NOT EXISTS garmin_push_weight BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS public.garmin_weight_pushes (
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    entry_date DATE NOT NULL,
    weight_kg NUMERIC NOT NULL,
    body_fat_percentage NUMERIC,
    pushed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, entry_date)
);
