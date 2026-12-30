-- Migration: Create exercise_entry_map_lines (thinned routes for the activity map)

-- One row per recorded track: its route thinned to a few short lines, so the
-- map of everywhere someone has been never reads or sends the full tracks.
-- Derived data: the server fills it from exercise_entry_gps_points and
-- replaces a row when `track_revision` no longer matches. `lines` is empty for
-- an indoor workout, so the fill does not come back to it. The row goes with
-- its track, which goes with its entry. Owner-only in rls_policies.sql.
CREATE TABLE IF NOT EXISTS public.exercise_entry_map_lines (
    exercise_entry_id UUID NOT NULL PRIMARY KEY
        REFERENCES public.exercise_entry_gps_points(exercise_entry_id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    sport VARCHAR(30) NOT NULL,
    lines TEXT[] NOT NULL,
    distance_meters DOUBLE PRECISION NOT NULL,
    track_revision TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_exercise_entry_map_lines_user_id
    ON public.exercise_entry_map_lines (user_id);
