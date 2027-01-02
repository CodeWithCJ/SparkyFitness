-- Migration: Create training_blocks, a person's season: the blocks of training
-- that lead up to a race, in order. run_programs holds one program at a time,
-- so the later ones wait here and are started by the person, one by one. A
-- block is a built-in program, except the last one, which is a race plan.
-- Date: 2026-12-23

CREATE TABLE IF NOT EXISTS public.training_blocks (
    id UUID DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    position SMALLINT NOT NULL,
    kind VARCHAR(10) NOT NULL CHECK (kind IN ('program', 'race')),
    -- The built-in program; NULL for the race block.
    program_id VARCHAR(50),
    -- The race and how much the person ran when they planned it; race block only.
    race_distance VARCHAR(10)
        CHECK (race_distance IS NULL OR race_distance IN ('5k', '10k', 'half', 'marathon')),
    start_level VARCHAR(12)
        CHECK (start_level IS NULL OR start_level IN ('new', 'some', 'regular', 'experienced')),
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    -- Weekdays, 0 = Sunday. Empty lifting days leave the lifting plan alone.
    run_days SMALLINT[] NOT NULL DEFAULT '{}'
        CHECK (run_days <@ ARRAY[0, 1, 2, 3, 4, 5, 6]::smallint[]),
    lifting_days SMALLINT[] NOT NULL DEFAULT '{}'
        CHECK (lifting_days <@ ARRAY[0, 1, 2, 3, 4, 5, 6]::smallint[]),
    status VARCHAR(10) NOT NULL DEFAULT 'waiting'
        CHECK (status IN ('waiting', 'started', 'skipped')),
    -- What run_programs.program_id was set to when the block started.
    started_program_id VARCHAR(50),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_training_blocks_position UNIQUE (user_id, position),
    CONSTRAINT chk_training_blocks_dates CHECK (end_date >= start_date),
    CONSTRAINT chk_training_blocks_kind CHECK (
        (kind = 'program' AND program_id IS NOT NULL)
        OR (kind = 'race' AND race_distance IS NOT NULL AND start_level IS NOT NULL)
    )
);
