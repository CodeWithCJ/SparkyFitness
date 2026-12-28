-- Migration: Keep a wearable's own sleep details and overnight series.
-- File: SparkyFitnessServer/db/migrations/20261210120000_add_sleep_device_details.sql
--
-- Garmin reports more about a night than its totals: the score breakdown and
-- feedback, its sleep need, nap time, breathing disruption and skin
-- temperature (device_details), and overnight series no health metric sample
-- carries: movement, restless moments, breathing rate, SpO2 and breathing
-- disruptions (overnight_series). Both are written with the night by the sync
-- that owns it and replaced on every re-sync. Heart rate, HRV, stress and
-- Body Battery stay in health_metric_samples.
--
-- Additive and re-runnable; the existing owner policies on sleep_entries
-- cover both columns. Readers list their columns, so overnight_series is only
-- read by the one-night endpoint.

ALTER TABLE public.sleep_entries
  ADD COLUMN IF NOT EXISTS device_details JSONB,
  ADD COLUMN IF NOT EXISTS overnight_series JSONB;

COMMENT ON COLUMN public.sleep_entries.device_details IS 'The device''s own sleep details: score breakdown and feedback, sleep need, nap seconds, breathing disruption severity, skin temperature deviation. Shape: SleepDeviceDetails in shared/src/schemas/api/SleepNight.api.zod.ts.';
COMMENT ON COLUMN public.sleep_entries.overnight_series IS 'Overnight series the device reported that no health metric sample carries: movement, restless moments, breathing rate, SpO2, breathing disruptions. Shape: SleepOvernightSeries in shared/src/schemas/api/SleepNight.api.zod.ts.';
