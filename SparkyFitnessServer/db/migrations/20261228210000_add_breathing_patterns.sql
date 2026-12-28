-- Saved breathing patterns, and the pattern a breathing session used (#3888).

CREATE TABLE IF NOT EXISTS public.breathing_patterns (
    id UUID DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    name VARCHAR(60) NOT NULL,
    inhale SMALLINT NOT NULL CHECK (inhale BETWEEN 1 AND 60),
    hold_in SMALLINT NOT NULL DEFAULT 0 CHECK (hold_in BETWEEN 0 AND 60),
    exhale SMALLINT NOT NULL CHECK (exhale BETWEEN 1 AND 60),
    hold_out SMALLINT NOT NULL DEFAULT 0 CHECK (hold_out BETWEEN 0 AND 60),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Saving under a name the person already has replaces that pattern.
CREATE UNIQUE INDEX IF NOT EXISTS idx_breathing_patterns_user_name
    ON public.breathing_patterns (user_id, LOWER(name));

COMMENT ON TABLE public.breathing_patterns IS
    'Breathing patterns a person saved for the breathing guide, in seconds per step.';

ALTER TABLE public.mindfulness_sessions
    ADD COLUMN IF NOT EXISTS breath_pattern JSONB;

COMMENT ON COLUMN public.mindfulness_sessions.breath_pattern IS
    'The breathing pattern used: {key, name, inhale, hold_in, exhale, hold_out}. A copy, not a reference to breathing_patterns. NULL when not known.';
