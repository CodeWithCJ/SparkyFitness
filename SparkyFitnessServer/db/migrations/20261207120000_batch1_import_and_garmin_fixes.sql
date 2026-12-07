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
UPDATE public.custom_categories
SET measurement_type = 'minutes'
WHERE name = 'Recovery Time'
  AND measurement_type = 'hours';

-- ... and convert stored Garmin rows to whole hours. Garmin's longest recovery is
-- 4 days (96 h), so only a value above 96 can still be minutes; a row already
-- converted (at most 96) is left alone, which keeps a second run harmless.
UPDATE public.daily_health_metrics
SET recovery_time_hours = ROUND(recovery_time_hours / 60.0)
WHERE source_provider = 'garmin'
  AND recovery_time_hours > 96;
