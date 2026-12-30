-- Use the step goal Garmin set for each day (daily_health_metrics.step_goal)
-- in place of the fixed one. Off by default. Re-runnable.

ALTER TABLE public.user_preferences
  ADD COLUMN IF NOT EXISTS use_garmin_step_goal BOOLEAN NOT NULL DEFAULT FALSE;
