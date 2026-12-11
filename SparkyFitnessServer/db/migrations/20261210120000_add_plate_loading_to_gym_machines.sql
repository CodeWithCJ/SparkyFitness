-- Migration: Plate-loaded gym machines for the plate calculator
-- Date: 2026-12-10
-- Builds on #3990 (gym machines).

-- A plate-loaded machine has a starting resistance (the sled or carriage the
-- lifter moves before any plate, stored in kg like every weight) and the
-- weight horns plates are loaded on. The plate calculator takes a logged
-- total, subtracts the starting resistance and splits the plates evenly
-- across the horns. Existing machines stay not plate loaded, so nothing
-- changes until a person turns it on.
ALTER TABLE public.gym_machines
    ADD COLUMN IF NOT EXISTS plate_loaded BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS base_weight_kg NUMERIC(7, 3),
    ADD COLUMN IF NOT EXISTS weight_horns SMALLINT NOT NULL DEFAULT 2;

ALTER TABLE public.gym_machines
    DROP CONSTRAINT IF EXISTS gym_machines_base_weight_kg_check;
ALTER TABLE public.gym_machines
    ADD CONSTRAINT gym_machines_base_weight_kg_check
    CHECK (base_weight_kg IS NULL OR (base_weight_kg >= 0 AND base_weight_kg <= 1000));

ALTER TABLE public.gym_machines
    DROP CONSTRAINT IF EXISTS gym_machines_weight_horns_check;
ALTER TABLE public.gym_machines
    ADD CONSTRAINT gym_machines_weight_horns_check
    CHECK (weight_horns BETWEEN 1 AND 8);
