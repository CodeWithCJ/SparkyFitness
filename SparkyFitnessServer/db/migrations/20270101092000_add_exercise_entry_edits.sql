-- A fix a person made to a recorded activity (trimming the drive home off a
-- run). The entry and its telemetry hold the fixed values; `original` keeps
-- what was recorded so the fix can be undone, and the rule is applied again
-- when a sync writes the recording back. exercise_entry_id goes NULL, not
-- away, when a sync deletes the entry to add it again.
CREATE TABLE IF NOT EXISTS exercise_entry_edits (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
    exercise_entry_id UUID REFERENCES exercise_entries(id) ON DELETE SET NULL,
    source TEXT,
    source_id TEXT,
    kind TEXT NOT NULL CHECK (kind IN ('trim')),
    keep_from TIMESTAMP WITH TIME ZONE NOT NULL,
    keep_to TIMESTAMP WITH TIME ZONE NOT NULL,
    original JSONB NOT NULL,
    applied JSONB NOT NULL,
    created_by_user_id UUID REFERENCES "user"(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CONSTRAINT exercise_entry_edits_window CHECK (keep_to > keep_from)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_exercise_entry_edits_entry
    ON exercise_entry_edits (exercise_entry_id, kind)
    WHERE exercise_entry_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_exercise_entry_edits_user_source
    ON exercise_entry_edits (user_id, source, source_id);
