-- Routine fields on yes/no custom categories (#3463). A routine is an
-- existing boolean custom category with a schedule; no new table or RLS
-- policy is needed (the check-in policy on custom_categories already covers
-- these columns). Every existing row gets is_routine = false.
ALTER TABLE public.custom_categories
  ADD COLUMN IF NOT EXISTS is_routine boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS routine_group text,
  ADD COLUMN IF NOT EXISTS notes text,
  ADD COLUMN IF NOT EXISTS schedule_type text,
  ADD COLUMN IF NOT EXISTS schedule_days_of_week smallint[],
  ADD COLUMN IF NOT EXISTS schedule_interval_days integer,
  ADD COLUMN IF NOT EXISTS schedule_start_date date,
  ADD COLUMN IF NOT EXISTS reminder_times text[];

DO $$ BEGIN
  ALTER TABLE public.custom_categories
    ADD CONSTRAINT custom_categories_schedule_type_check
    CHECK (schedule_type IS NULL OR schedule_type IN ('daily','specific_days','every_n_days'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE public.custom_categories
    ADD CONSTRAINT custom_categories_schedule_interval_days_check
    CHECK (schedule_interval_days IS NULL OR schedule_interval_days BETWEEN 1 AND 365);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE public.custom_categories
    ADD CONSTRAINT custom_categories_routine_boolean_check
    CHECK (NOT is_routine OR data_type = 'boolean');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE public.custom_categories
    ADD CONSTRAINT custom_categories_routine_group_length_check
    CHECK (routine_group IS NULL OR char_length(routine_group) <= 40);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE public.custom_categories
    ADD CONSTRAINT custom_categories_notes_length_check
    CHECK (notes IS NULL OR char_length(notes) <= 500);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
