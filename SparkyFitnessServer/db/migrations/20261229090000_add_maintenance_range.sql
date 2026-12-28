-- Migration: Keeping weight off
-- Date: 2026-12-29

-- The range a person in maintenance wants to stay in, beside their goal weight.
-- maintenance_started_on is the day the range was last saved.
-- maintenance_dismissed_on is the day they chose "Not now" (with the trend
-- weight then), or said no to picking a range (no range and no trend).
ALTER TABLE public.onboarding_data
    ADD COLUMN IF NOT EXISTS maintenance_low_kg NUMERIC(5,2),
    ADD COLUMN IF NOT EXISTS maintenance_high_kg NUMERIC(5,2),
    ADD COLUMN IF NOT EXISTS maintenance_started_on DATE,
    ADD COLUMN IF NOT EXISTS maintenance_dismissed_on DATE,
    ADD COLUMN IF NOT EXISTS maintenance_dismissed_trend_kg NUMERIC(5,2);
