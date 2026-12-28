-- One workout from many sources (#3262): which groups of details each row of a
-- link supplies to the merged workout. NULL means the default for its side.
ALTER TABLE public.exercise_entries
  ADD COLUMN IF NOT EXISTS link_supplies text[];

ALTER TABLE public.exercise_entries
  DROP CONSTRAINT IF EXISTS exercise_entries_link_supplies_check;

ALTER TABLE public.exercise_entries
  ADD CONSTRAINT exercise_entries_link_supplies_check
  CHECK (link_supplies <@ ARRAY['exercises', 'route', 'heart_rate']::text[]);

-- A link whose synced copy a sync removed, so it can be made again when that
-- copy comes back with the same provider id.
CREATE TABLE IF NOT EXISTS public.workout_link_memories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  surviving_entry_id uuid NOT NULL
    REFERENCES public.exercise_entries(id) ON DELETE CASCADE,
  source text NOT NULL,
  source_ids text[] NOT NULL,
  entry_date date NOT NULL,
  resolution text NOT NULL,
  custom_calories numeric,
  surviving_supplies text[],
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workout_link_memories_survivor_key UNIQUE (surviving_entry_id)
);

-- Closed until db/rls_policies.sql installs the diary policies.
ALTER TABLE public.workout_link_memories ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_workout_link_memories_user
  ON public.workout_link_memories (user_id);
