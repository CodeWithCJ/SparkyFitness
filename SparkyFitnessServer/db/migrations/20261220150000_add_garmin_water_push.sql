-- Migration: Opt-in push of water intake to Garmin Connect.
-- Date: 2026-12-20
--
-- user_preferences.garmin_push_water is the opt-in (off by default).
-- garmin_water_pushes holds, per day, how much water this app has added to
-- Garmin's hydration total so far. Garmin keeps one running total per day, so
-- the push sends only the difference from this, and the Garmin sync takes it
-- back off Garmin's total so a drink logged here is not counted twice.

ALTER TABLE public.user_preferences
  ADD COLUMN IF NOT EXISTS garmin_push_water BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS public.garmin_water_pushes (
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    entry_date DATE NOT NULL,
    water_ml NUMERIC(10,3) NOT NULL,
    pushed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, entry_date)
);
