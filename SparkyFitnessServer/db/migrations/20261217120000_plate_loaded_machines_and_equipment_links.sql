-- Migration: Plate-loaded gym machines, bars as rows, and exercise equipment links
-- Date: 2026-12-17
-- Builds on #3990 (gym machines) and the plate inventory.
--
-- Every statement can run again, so a database that already ran this PR's
-- earlier 20261214150000_add_plate_loading_to_gym_machines.sql runs this file
-- too and ends in the same state as a fresh one.

-- 1. Plate-loaded machines -------------------------------------------------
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

-- Lets an exercise link point at a machine of the same person (composite key).
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'gym_machines_user_id_id_key'
          AND conrelid = 'public.gym_machines'::regclass
    ) THEN
        ALTER TABLE public.gym_machines
            ADD CONSTRAINT gym_machines_user_id_id_key UNIQUE (user_id, id);
    END IF;
END $$;

-- 2. Bars as rows -----------------------------------------------------------
-- Bars were a JSON list in plate_inventories.bars. They get their own rows so
-- an exercise can point at one with a real foreign key. The id is the
-- inventory's own bar id (`preset-<kind>` for the standard bars, the same
-- text for everyone, otherwise made by the app), so the key is per person.
-- The JSON column is still written on every save for now, so an older server
-- after a rollback still reads the right bars.
CREATE TABLE IF NOT EXISTS public.plate_bars (
    user_id UUID NOT NULL,
    id VARCHAR(64) NOT NULL,
    name VARCHAR(60),
    kind VARCHAR(10) NOT NULL,
    weight NUMERIC(7, 3) NOT NULL,
    -- The person's order of their bars.
    position SMALLINT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by_user_id UUID REFERENCES public."user"(id) ON DELETE SET NULL,
    updated_by_user_id UUID REFERENCES public."user"(id) ON DELETE SET NULL,
    CONSTRAINT plate_bars_pkey PRIMARY KEY (user_id, id),
    -- A bar belongs to an inventory; resetting the inventory removes its bars.
    CONSTRAINT plate_bars_inventory_fkey FOREIGN KEY (user_id)
        REFERENCES public.plate_inventories(user_id) ON DELETE CASCADE,
    CONSTRAINT plate_bars_id_check CHECK (char_length(id) >= 1),
    CONSTRAINT plate_bars_name_check
        CHECK (name IS NULL OR char_length(btrim(name)) >= 1),
    CONSTRAINT plate_bars_kind_check
        CHECK (kind IN ('barbell', 'womens', 'ez', 'trap', 'other')),
    CONSTRAINT plate_bars_weight_check CHECK (weight >= 0 AND weight <= 100)
);

-- Row-level security is on from the start, so the application role sees no
-- bar until the owner-only policy from rls_policies.sql is in place.
ALTER TABLE public.plate_bars ENABLE ROW LEVEL SECURITY;

-- Copy the bars saved so far, in their order. Only bars the API could have
-- saved are copied, so an odd stored value cannot stop the migration; a bar
-- already copied is left as it is.
INSERT INTO public.plate_bars (
    user_id, id, name, kind, weight, position,
    created_by_user_id, updated_by_user_id
)
SELECT
    pi.user_id,
    b.bar->>'id',
    NULLIF(left(btrim(b.bar->>'name'), 60), ''),
    b.bar->>'kind',
    round((b.bar->>'weight')::numeric, 3),
    (b.ord - 1)::smallint,
    pi.created_by_user_id,
    pi.updated_by_user_id
FROM public.plate_inventories pi
CROSS JOIN LATERAL jsonb_array_elements(pi.bars) WITH ORDINALITY AS b(bar, ord)
WHERE jsonb_typeof(b.bar) = 'object'
  AND char_length(b.bar->>'id') BETWEEN 1 AND 64
  AND b.bar->>'kind' IN ('barbell', 'womens', 'ez', 'trap', 'other')
  AND jsonb_typeof(b.bar->'weight') = 'number'
  AND (b.bar->>'weight')::numeric BETWEEN 0 AND 100
  AND b.ord <= 32767
ON CONFLICT (user_id, id) DO NOTHING;

-- 3. Exercise equipment links ----------------------------------------------
-- The bar or plate-loaded machine a person uses for an exercise, so the plate
-- calculator loads it. One row per person and exercise. It is per person, not
-- a column on exercises, because an exercise can be shared or public and the
-- bar is the person's own. Deleting the exercise, the bar or the machine
-- removes the link.
CREATE TABLE IF NOT EXISTS public.exercise_equipment_links (
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    exercise_id UUID NOT NULL REFERENCES public.exercises(id) ON DELETE CASCADE,
    bar_id VARCHAR(64),
    gym_machine_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT exercise_equipment_links_pkey PRIMARY KEY (user_id, exercise_id),
    CONSTRAINT exercise_equipment_links_bar_fkey FOREIGN KEY (user_id, bar_id)
        REFERENCES public.plate_bars(user_id, id) ON DELETE CASCADE,
    CONSTRAINT exercise_equipment_links_machine_fkey
        FOREIGN KEY (user_id, gym_machine_id)
        REFERENCES public.gym_machines(user_id, id) ON DELETE CASCADE,
    CONSTRAINT exercise_equipment_links_one_target
        CHECK (num_nonnulls(bar_id, gym_machine_id) = 1)
);

ALTER TABLE public.exercise_equipment_links ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_exercise_equipment_links_exercise_id
    ON public.exercise_equipment_links(exercise_id);
CREATE INDEX IF NOT EXISTS idx_exercise_equipment_links_bar
    ON public.exercise_equipment_links(user_id, bar_id)
    WHERE bar_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_exercise_equipment_links_machine
    ON public.exercise_equipment_links(user_id, gym_machine_id)
    WHERE gym_machine_id IS NOT NULL;

-- 4. Name matching is gone ---------------------------------------------------
-- The earlier version of this change matched bars and machines to exercises
-- by name and read bar names through this function.
DROP FUNCTION IF EXISTS public.plate_inventory_bar_names(uuid);
