-- Issues #2839, #2613, #3972: which source wrote each check-in value, and the
-- person's own ranking of those sources.
--
-- Additive only: no existing row changes. A value with no row here was stored
-- before this table existed, so its source is unknown and never blocks a write.

-- One row per recorded value. Keyed by the check-in row, so deleting a day's
-- check-in also forgets who wrote it and a later sync starts clean.
CREATE TABLE IF NOT EXISTS public.check_in_measurement_sources (
    check_in_measurement_id UUID NOT NULL
        REFERENCES public.check_in_measurements(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    field TEXT NOT NULL,
    source TEXT NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (check_in_measurement_id, field)
);

CREATE INDEX IF NOT EXISTS idx_check_in_measurement_sources_user_source
    ON public.check_in_measurement_sources (user_id, source);

COMMENT ON TABLE public.check_in_measurement_sources IS 'The source (manual, Withings, garmin, ...) of each value in check_in_measurements. No row means the source is unknown.';
COMMENT ON COLUMN public.check_in_measurement_sources.field IS 'The check_in_measurements column the source wrote.';

ALTER TABLE public.user_preferences
    ADD COLUMN IF NOT EXISTS measurement_source_priority TEXT[] NOT NULL DEFAULT '{}';

COMMENT ON COLUMN public.user_preferences.measurement_source_priority IS 'Sources of body measurements and daily Active Calories, highest first. A lower source does not replace a higher one''s value for the day. Empty: the last write wins.';
