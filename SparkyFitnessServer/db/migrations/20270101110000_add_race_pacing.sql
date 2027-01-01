-- Migration: Race pacing. How a race's pacing plan spreads the effort, and the
-- saved route whose hills it follows. The splits themselves are worked out from
-- these and the goal time, never stored.
-- Date: 2026-12-31

ALTER TABLE public.races
    ADD COLUMN IF NOT EXISTS pacing_strategy VARCHAR(20),
    -- Deleting the route leaves the race with a flat plan.
    ADD COLUMN IF NOT EXISTS pacing_route_id UUID
        REFERENCES public.routes(id) ON DELETE SET NULL;

ALTER TABLE public.races
    DROP CONSTRAINT IF EXISTS races_pacing_strategy_check;
ALTER TABLE public.races
    ADD CONSTRAINT races_pacing_strategy_check
    CHECK (pacing_strategy IS NULL
           OR pacing_strategy IN ('even', 'faster_finish'));
