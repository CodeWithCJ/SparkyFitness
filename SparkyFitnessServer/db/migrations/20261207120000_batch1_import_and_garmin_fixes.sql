-- Migration: Batch 1 data fixes (#3904, #3847). No schema change; re-runnable.
-- File: SparkyFitnessServer/db/migrations/20261207120000_batch1_import_and_garmin_fixes.sql

-- #3904: foods the diary CSV import auto-created were flagged is_quick_food, which
-- every food search filters out. They are library foods (the next import reuses
-- them by name), so make them searchable. Diary entries reference food ids and
-- are not affected.
UPDATE public.foods
SET is_quick_food = FALSE,
    updated_at = now()
WHERE provider_type = 'csv_import'
  AND is_quick_food = TRUE;

-- #3847: Garmin reports recovery time in minutes, but the "Recovery Time" custom
-- category was created in hours and daily_health_metrics.recovery_time_hours held
-- the raw minutes. Relabel the category (its values already are minutes) ...
-- Only a category fed solely by Garmin is relabeled: one a person made by hand,
-- or that also holds their own entries, keeps its unit (its values were never
-- Garmin minutes).
UPDATE public.custom_categories c
SET measurement_type = 'minutes'
WHERE c.name = 'Recovery Time'
  AND c.measurement_type = 'hours'
  AND EXISTS (
    SELECT 1 FROM public.custom_measurements m
    WHERE m.category_id = c.id AND m.source = 'garmin'
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.custom_measurements m
    WHERE m.category_id = c.id AND m.source <> 'garmin'
  );

-- ... and convert stored Garmin rows to whole hours, once. Every row written
-- before the processor changed holds raw minutes, whatever its size (a short
-- recovery of 45 minutes included), so the conversion cannot select rows by
-- value. A marker on the column says it has been done, so a second run (this
-- file is re-runnable) leaves the converted hours alone.
DO $$
BEGIN
  IF COALESCE(
       col_description(
         'public.daily_health_metrics'::regclass,
         (SELECT attnum FROM pg_attribute
           WHERE attrelid = 'public.daily_health_metrics'::regclass
             AND attname = 'recovery_time_hours')
       ),
       ''
     ) NOT LIKE '%[garmin-minutes-converted]%' THEN
    UPDATE public.daily_health_metrics
    SET recovery_time_hours = ROUND(recovery_time_hours / 60.0)
    WHERE source_provider = 'garmin'
      AND recovery_time_hours IS NOT NULL;
    COMMENT ON COLUMN public.daily_health_metrics.recovery_time_hours IS
      'Recovery time in whole hours. Garmin rows were converted from minutes by migration 20261207120000 [garmin-minutes-converted].';
  END IF;
END $$;
