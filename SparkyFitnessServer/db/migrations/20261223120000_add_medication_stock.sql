-- Medication stock tracking (#4413). What is left is computed on read:
-- stock_quantity minus the doses taken since stock_counted_at, so no dose write
-- has to touch these columns. A NULL stock_quantity means not tracked.
ALTER TABLE public.medications
  ADD COLUMN IF NOT EXISTS stock_quantity NUMERIC,
  ADD COLUMN IF NOT EXISTS stock_counted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS stock_units_per_dose NUMERIC,
  ADD COLUMN IF NOT EXISTS low_stock_threshold NUMERIC,
  ADD COLUMN IF NOT EXISTS low_stock_days INTEGER;
