-- Migration: Create gym_machines and link workout preset exercises to a machine
-- Date: 2026-12-06
-- Issue: #3990 (stage 1: machine inventory + preset links)

-- The gym machines a person trains on: a name, the number or code printed on
-- the machine (label, e.g. "R04"), an optional brand and the person's own
-- settings (seat height, pads, grip) as free text.
CREATE TABLE IF NOT EXISTS public.gym_machines (
    id UUID DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL,
    label VARCHAR(30),
    brand VARCHAR(120),
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    -- Audit columns: deleting the delegate who made a change keeps the row.
    created_by_user_id UUID REFERENCES public."user"(id) ON DELETE SET NULL,
    updated_by_user_id UUID REFERENCES public."user"(id) ON DELETE SET NULL
);

ALTER TABLE public.gym_machines
    DROP CONSTRAINT IF EXISTS gym_machines_notes_length_check;
ALTER TABLE public.gym_machines
    ADD CONSTRAINT gym_machines_notes_length_check
    CHECK (notes IS NULL OR char_length(notes) <= 1000);

CREATE INDEX IF NOT EXISTS idx_gym_machines_user_id
    ON public.gym_machines(user_id);

-- A preset exercise can name the machine it is done on. Deleting the machine
-- only clears the link; the preset and its exercises stay as they are.
ALTER TABLE public.workout_preset_exercises
    ADD COLUMN IF NOT EXISTS machine_id UUID
    REFERENCES public.gym_machines(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_workout_preset_exercises_machine_id
    ON public.workout_preset_exercises(machine_id)
    WHERE machine_id IS NOT NULL;
