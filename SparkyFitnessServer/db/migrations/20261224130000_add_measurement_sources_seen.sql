-- Every synced source that has sent body measurements or daily Active Calories,
-- so the owner can rank it. A day's value keeps only its latest source, so a
-- source that another one overwrote could otherwise no longer be found.
--
-- Additive only: no existing row changes.

CREATE TABLE IF NOT EXISTS public.measurement_sources_seen (
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    source TEXT NOT NULL,
    PRIMARY KEY (user_id, source)
);

COMMENT ON TABLE public.measurement_sources_seen IS 'Synced sources (Withings, garmin, ...) that have sent a body measurement or daily Active Calories, kept or not. Steps alone do not count: they are never ranked.';

-- Start from what is still recorded. The person's own entries are not ranked.
INSERT INTO public.measurement_sources_seen (user_id, source)
SELECT user_id, trim(source)
FROM (
    SELECT user_id, source
    FROM public.check_in_measurement_sources
    WHERE field <> 'steps'
    UNION
    SELECT user_id, source
    FROM public.exercise_entries
    WHERE exercise_name = 'Active Calories'
) written
WHERE user_id IS NOT NULL
  AND trim(source) <> ''
  AND lower(trim(source)) NOT IN ('manual', 'sparky', 'workout preset', 'workout plan')
ON CONFLICT DO NOTHING;
