-- Migration: Saved gyms (what each training place has)
-- Date: 2026-12-28

CREATE TABLE IF NOT EXISTS public.gyms (
    id UUID DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    name VARCHAR(80) NOT NULL,
    -- Canonical equipment names and gym features; bodyweight is always there.
    equipment TEXT[] NOT NULL DEFAULT '{}',
    features TEXT[] NOT NULL DEFAULT '{}',
    max_dumbbell_kg NUMERIC(6,2),
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    -- Audit columns: deleting the delegate who made a change keeps the row.
    created_by_user_id UUID REFERENCES public."user"(id) ON DELETE SET NULL,
    updated_by_user_id UUID REFERENCES public."user"(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_gyms_user_id ON public.gyms(user_id);

-- One default gym per person.
CREATE UNIQUE INDEX IF NOT EXISTS gyms_one_default_per_user
    ON public.gyms(user_id) WHERE is_default;

-- Deleting a gym only clears these links: machines and past workouts stay.
ALTER TABLE public.gym_machines
    ADD COLUMN IF NOT EXISTS gym_id UUID
    REFERENCES public.gyms(id) ON DELETE SET NULL;

ALTER TABLE public.exercise_preset_entries
    ADD COLUMN IF NOT EXISTS gym_id UUID
    REFERENCES public.gyms(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_gym_machines_gym_id
    ON public.gym_machines(gym_id) WHERE gym_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_exercise_preset_entries_gym_id
    ON public.exercise_preset_entries(gym_id) WHERE gym_id IS NOT NULL;
