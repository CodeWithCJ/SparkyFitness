-- Walking load per day, saved so reports do not add up months of step samples
-- on every read. Derived data: `inputs_key` fingerprints the steps and
-- workouts a row was worked out from, and a row whose key no longer matches is
-- worked out again. Safe to empty at any time.
CREATE TABLE IF NOT EXISTS public.daily_walking_loads (
    user_id uuid NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    kind text NOT NULL,
    entry_date date NOT NULL,
    walking_load double precision NOT NULL,
    inputs_key text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, kind, entry_date),
    CONSTRAINT daily_walking_loads_kind_check CHECK (kind IN ('training', 'strain')),
    CONSTRAINT daily_walking_loads_load_check CHECK (walking_load >= 0)
);
