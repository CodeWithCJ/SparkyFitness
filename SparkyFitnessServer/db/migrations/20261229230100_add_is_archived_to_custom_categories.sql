ALTER TABLE public.custom_categories
  ADD COLUMN IF NOT EXISTS is_archived boolean NOT NULL DEFAULT false;
