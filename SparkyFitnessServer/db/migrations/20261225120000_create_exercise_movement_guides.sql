-- Migration: Create exercise_movement_guides, a person's own rep counting
-- guides for camera and watch (#2758).
-- Date: 2026-12-25

-- One row per person, exercise, source and view. guide holds a few numbers
-- validated by the API (shared saveMovementGuideBodySchema), with the 3D
-- figure's positions for one rep so it can be played again: never video.
CREATE TABLE IF NOT EXISTS public.exercise_movement_guides (
    id UUID DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    exercise_id UUID NOT NULL REFERENCES public.exercises(id) ON DELETE CASCADE,
    source VARCHAR(10) NOT NULL,
    view VARCHAR(10) NOT NULL,
    guide JSONB NOT NULL,
    reps_taught INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by_user_id UUID REFERENCES public."user"(id),
    updated_by_user_id UUID REFERENCES public."user"(id),
    CONSTRAINT exercise_movement_guides_unique
      UNIQUE (user_id, exercise_id, source, view),
    CONSTRAINT exercise_movement_guides_source_check
      CHECK (source IN ('camera', 'watch')),
    CONSTRAINT exercise_movement_guides_view_check
      CHECK (view IN ('front', 'side', 'diagonal', 'wrist')),
    CONSTRAINT exercise_movement_guides_guide_check
      CHECK (jsonb_typeof(guide) = 'object')
);

CREATE INDEX IF NOT EXISTS exercise_movement_guides_exercise_idx
    ON public.exercise_movement_guides (exercise_id);
