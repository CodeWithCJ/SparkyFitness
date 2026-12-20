-- Migration: Link a shoe to a piece of Garmin gear
-- Date: 2026-12-05

-- The Garmin gear id a pair stands for, stored without dashes and in lower
-- case (Garmin writes the same id both ways). Runs synced from Garmin that
-- carry this gear are linked to the pair.
ALTER TABLE public.shoes
    ADD COLUMN IF NOT EXISTS garmin_gear_uuid VARCHAR(64);

-- A piece of gear belongs to at most one pair per user.
CREATE UNIQUE INDEX IF NOT EXISTS idx_shoes_user_garmin_gear
    ON public.shoes(user_id, garmin_gear_uuid)
    WHERE garmin_gear_uuid IS NOT NULL;
