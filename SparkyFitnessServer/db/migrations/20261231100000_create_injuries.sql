-- Migration: Create injuries and injury_checkins (injury and pain tracking)

-- An injury is one sore area followed over time; a check-in is one 0-10 pain
-- rating about it. Both are the person's own: owner-only in rls_policies.sql.
CREATE TABLE IF NOT EXISTS public.injuries (
    id UUID DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    area VARCHAR(30) NOT NULL,
    side VARCHAR(10) NOT NULL,
    started_on DATE NOT NULL,
    recovered_on DATE,
    feeling VARCHAR(200),
    note TEXT,
    advice TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT injuries_side_check CHECK (side IN ('left', 'right', 'both', 'none')),
    CONSTRAINT injuries_dates_check
        CHECK (recovered_on IS NULL OR recovered_on >= started_on),
    -- Lets a check-in prove its injury belongs to the same person.
    CONSTRAINT injuries_id_user_key UNIQUE (id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_injuries_user_id
    ON public.injuries (user_id);

CREATE TABLE IF NOT EXISTS public.injury_checkins (
    id UUID DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    injury_id UUID NOT NULL,
    moment VARCHAR(20) NOT NULL,
    pain SMALLINT NOT NULL,
    entry_date DATE NOT NULL,
    checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    exercise_entry_id UUID REFERENCES public.exercise_entries(id) ON DELETE SET NULL,
    CONSTRAINT injury_checkins_injury_fkey FOREIGN KEY (injury_id, user_id)
        REFERENCES public.injuries (id, user_id) ON DELETE CASCADE,
    CONSTRAINT injury_checkins_moment_check
        CHECK (moment IN ('during', 'after', 'nextMorning', 'other')),
    CONSTRAINT injury_checkins_pain_check CHECK (pain BETWEEN 0 AND 10)
);

CREATE INDEX IF NOT EXISTS idx_injury_checkins_injury
    ON public.injury_checkins (injury_id, entry_date);
CREATE INDEX IF NOT EXISTS idx_injury_checkins_user_id
    ON public.injury_checkins (user_id);
