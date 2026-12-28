-- Migration: Add an optional weight stack to gym machines
-- Date: 2026-12-11
-- Issue: #3990 (stage 3: weight stacks + snapping suggestions to them)

-- The weights a machine can be set to, as printed on it: the unit, ranges of
-- evenly spaced pin positions and optional add-on weights, e.g.
-- {"unit": "kg", "ranges": [{"from": 4, "step": 4, "to": 24},
--  {"from": 29, "step": 5, "to": 109}], "add_ons": [2.5]}.
-- The API validates the shape (machineWeightStackSchema in
-- shared/src/schemas/api/GymMachines.api.zod.ts). NULL: no stack known, and
-- suggestions are rounded to plate steps as before.
ALTER TABLE public.gym_machines
    ADD COLUMN IF NOT EXISTS weight_stack JSONB;

ALTER TABLE public.gym_machines
    DROP CONSTRAINT IF EXISTS gym_machines_weight_stack_object_check;
ALTER TABLE public.gym_machines
    ADD CONSTRAINT gym_machines_weight_stack_object_check
    CHECK (weight_stack IS NULL OR jsonb_typeof(weight_stack) = 'object');
