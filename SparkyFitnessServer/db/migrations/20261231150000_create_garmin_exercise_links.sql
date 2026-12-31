-- Migration: Remember which exercise was sent to Garmin under each Garmin code.
-- Date: 2026-12-29
--
-- Garmin Connect knows an exercise only by its own category and exercise code,
-- so "Rope Press-down" comes back as TRICEPS_EXTENSION / ROPE_PRESSDOWN. This
-- keeps, per person, the exercise last sent under each code, so the sync logs
-- what comes back under that exercise instead of creating a new one (#4720).
-- garmin_exercise is '' when only the category was sent (a machine fly goes up
-- as a plain FLYE).

CREATE TABLE IF NOT EXISTS public.garmin_exercise_links (
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    garmin_category VARCHAR(100) NOT NULL,
    garmin_exercise VARCHAR(150) NOT NULL DEFAULT '',
    exercise_id UUID NOT NULL REFERENCES public.exercises(id) ON DELETE CASCADE,
    sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, garmin_category, garmin_exercise)
);

CREATE INDEX IF NOT EXISTS idx_garmin_exercise_links_exercise
    ON public.garmin_exercise_links (exercise_id);
