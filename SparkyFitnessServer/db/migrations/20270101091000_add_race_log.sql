-- Migration: Race log. Every race, past and coming, is a row in `races`.
-- The race the running goals count down to moves there too: run_goals keeps
-- only a pointer to it, so a race lives in one place and stays after it is run.
-- Date: 2026-12-31

CREATE TABLE IF NOT EXISTS public.races (
    id UUID DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    name VARCHAR(100),
    race_date DATE NOT NULL,
    -- The official (advertised) distance, stored metric.
    distance_km NUMERIC(7, 3)
        CHECK (distance_km IS NULL OR (distance_km > 0 AND distance_km <= 1000)),
    surface VARCHAR(10) NOT NULL DEFAULT 'road'
        CHECK (surface IN ('road', 'trail', 'track')),
    goal_seconds INTEGER CHECK (goal_seconds IS NULL OR goal_seconds > 0),
    official_seconds INTEGER
        CHECK (official_seconds IS NULL OR official_seconds > 0),
    place INTEGER CHECK (place IS NULL OR place > 0),
    field_size INTEGER CHECK (field_size IS NULL OR field_size > 0),
    category VARCHAR(50),
    notes VARCHAR(2000),
    -- The run in the diary. Deleting it keeps the race.
    exercise_entry_id UUID
        REFERENCES public.exercise_entries(id) ON DELETE SET NULL,
    -- Set once the person has answered "is this your race?", so it is asked once.
    result_prompted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_races_user_date
    ON public.races (user_id, race_date DESC);

ALTER TABLE public.run_goals
    ADD COLUMN IF NOT EXISTS race_id UUID
        REFERENCES public.races(id) ON DELETE SET NULL;

-- Move each person's current race into its first row, then drop the old
-- columns. Guarded so a second run finds nothing to do.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'run_goals'
           AND column_name = 'race_date'
    ) THEN
        WITH moved AS (
            SELECT id AS goal_id, gen_random_uuid() AS race_id
              FROM public.run_goals
             WHERE race_date IS NOT NULL AND race_id IS NULL
        ), inserted AS (
            INSERT INTO public.races (id, user_id, name, race_date, distance_km)
            SELECT m.race_id, g.user_id, g.race_name, g.race_date,
                   g.race_distance_km
              FROM moved m JOIN public.run_goals g ON g.id = m.goal_id
        )
        UPDATE public.run_goals g SET race_id = m.race_id
          FROM moved m WHERE g.id = m.goal_id;

        ALTER TABLE public.run_goals
            DROP CONSTRAINT IF EXISTS chk_run_goals_race_has_date,
            DROP COLUMN IF EXISTS race_name,
            DROP COLUMN IF EXISTS race_date,
            DROP COLUMN IF EXISTS race_distance_km;
    END IF;
END $$;

-- A finished race counts towards the race badges, so a change to one has the
-- person's achievements worked out again.
CREATE OR REPLACE FUNCTION public.queue_xp_days_for_race() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  race public.races;
BEGIN
  IF TG_OP = 'DELETE' THEN
    race := OLD;
  ELSE
    race := NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM public.global_settings WHERE enable_achievements)
     -- Deleting an account deletes its races; nothing is left to score.
     AND EXISTS (SELECT 1 FROM public."user" u WHERE u.id = race.user_id)
     AND (race.official_seconds IS NOT NULL
          OR (TG_OP = 'UPDATE' AND OLD.official_seconds IS NOT NULL)) THEN
    INSERT INTO public.xp_score_queue (user_id, day)
    VALUES (race.user_id, race.race_date);
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS queue_xp_days_race ON public.races;
CREATE TRIGGER queue_xp_days_race AFTER INSERT OR UPDATE OR DELETE ON public.races
    FOR EACH ROW EXECUTE FUNCTION public.queue_xp_days_for_race();
