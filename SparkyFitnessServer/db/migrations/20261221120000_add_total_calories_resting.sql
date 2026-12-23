-- The resting part of a device's Total Calories snapshot, for sources that
-- report one with the total (Garmin). It advances only with total_calories
-- and total_calories_captured_at, so Device Projection never reads a resting
-- figure from one sync against another sync's capture time, and bmr_calories
-- stays the day's plain resting measurement, merged as before.
--
-- No backfill: a row written before this column could pair bmr_calories with
-- a different sync's total, so existing rows use BMR until the next total.
ALTER TABLE daily_health_metrics
ADD COLUMN IF NOT EXISTS total_calories_resting NUMERIC;
