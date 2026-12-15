-- Issue #4046: how long a meal lasts before an automatically calculated fast
-- starts. 0 keeps the previous behaviour (the fast starts at the last food's
-- time). Capped at 60 minutes: a completed automatic fast is matched to its
-- stored row within 60 minutes of its start, so a longer offset would stop
-- matching rows saved before the setting changed.
ALTER TABLE public.user_fasting_preferences
    ADD COLUMN IF NOT EXISTS meal_duration_minutes INTEGER NOT NULL DEFAULT 0;

ALTER TABLE public.user_fasting_preferences
    DROP CONSTRAINT IF EXISTS user_fasting_preferences_meal_duration_check;
ALTER TABLE public.user_fasting_preferences
    ADD CONSTRAINT user_fasting_preferences_meal_duration_check
    CHECK (meal_duration_minutes >= 0 AND meal_duration_minutes <= 60);

COMMENT ON COLUMN public.user_fasting_preferences.meal_duration_minutes IS 'Minutes after the last food of a meal before an automatically calculated fast starts (0 to 60). The meal keeps its own time.';
