-- Migration: bowel tracking (#4798)
-- Date: 2027-01-01
-- Re-runnable: every statement is guarded.

CREATE TABLE IF NOT EXISTS public.bowel_movements (
    id UUID DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    entry_date DATE NOT NULL,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    -- Bristol Stool Scale; NULL for "not sure".
    bristol_type SMALLINT CHECK (bristol_type BETWEEN 1 AND 7),
    amount VARCHAR(10) CHECK (amount IN ('small', 'medium', 'large')),
    colour VARCHAR(10) CHECK (colour IN ('brown', 'yellow', 'green', 'black', 'red', 'pale')),
    -- 0 none, 1 mild, 2 moderate, 3 severe
    urgency SMALLINT CHECK (urgency BETWEEN 0 AND 3),
    pain SMALLINT CHECK (pain BETWEEN 0 AND 10),
    -- 0 none, 1 mild, 2 severe
    straining SMALLINT NOT NULL DEFAULT 0 CHECK (straining BETWEEN 0 AND 2),
    incomplete BOOLEAN NOT NULL DEFAULT FALSE,
    blood BOOLEAN NOT NULL DEFAULT FALSE,
    mucus BOOLEAN NOT NULL DEFAULT FALSE,
    duration_seconds INTEGER CHECK (duration_seconds BETWEEN 1 AND 14400),
    notes TEXT,
    -- A random id the app or browser makes for each new entry (not a user or
    -- login id). If it sends the same entry again, e.g. after a lost reply,
    -- the unique index below keeps one row.
    client_id UUID,
    -- The symptom entry this was copied from. No foreign key: deleting the
    -- symptom entry must not make the copy importable again.
    source_symptom_entry_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by_user_id UUID REFERENCES public."user"(id) ON DELETE SET NULL,
    updated_by_user_id UUID REFERENCES public."user"(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_bowel_movements_user_date
    ON public.bowel_movements(user_id, entry_date);

CREATE UNIQUE INDEX IF NOT EXISTS idx_bowel_movements_user_client_id
    ON public.bowel_movements(user_id, client_id)
    WHERE client_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_bowel_movements_user_source_symptom
    ON public.bowel_movements(user_id, source_symptom_entry_id)
    WHERE source_symptom_entry_id IS NOT NULL;

-- Days the person marked "no movement": a real zero, unlike a day with no rows.
CREATE TABLE IF NOT EXISTS public.bowel_no_movement_days (
    id UUID DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    entry_date DATE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by_user_id UUID REFERENCES public."user"(id) ON DELETE SET NULL,
    updated_by_user_id UUID REFERENCES public."user"(id) ON DELETE SET NULL,
    CONSTRAINT uq_bowel_no_movement_days_user_date UNIQUE (user_id, entry_date)
);
