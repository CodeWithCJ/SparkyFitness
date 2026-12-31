-- Migration: Create training_breaks, a person's time off from training (sick,
-- away or just a break). The run program and streaks hold still on these days.
-- The reason can be health data, so the rows are the owner's alone.
-- Date: 2026-12-28

CREATE TABLE IF NOT EXISTS public.training_breaks (
    id UUID DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    reason TEXT NOT NULL CHECK (reason IN ('sick', 'away', 'break')),
    start_date DATE NOT NULL,
    -- The last day off, or NULL while the person is not sure when they are back.
    end_date DATE,
    activity TEXT NOT NULL DEFAULT 'none' CHECK (activity IN ('none', 'easy')),
    -- The last day the person said they are still off.
    checked_on DATE,
    -- The day the person said they feel better, after being sick.
    cleared_on DATE,
    -- How the person chose to come back, and the day they did.
    return_choice TEXT CHECK (return_choice IN ('ease', 'skip')),
    resolved_on DATE,
    -- The run program eased for the way back, and the workout it ends before.
    return_program_id TEXT,
    return_run_target INTEGER CHECK (return_run_target IS NULL OR return_run_target >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_training_breaks_dates
        CHECK (end_date IS NULL OR end_date >= start_date),
    -- Sick means rest: no easy training is offered.
    CONSTRAINT chk_training_breaks_sick_rests
        CHECK (reason <> 'sick' OR activity = 'none')
);

CREATE INDEX IF NOT EXISTS idx_training_breaks_user_start
    ON public.training_breaks (user_id, start_date);
