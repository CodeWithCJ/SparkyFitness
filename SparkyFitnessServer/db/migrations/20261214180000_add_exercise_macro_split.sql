-- Batch migration for #1955, #1929 and #2898. Re-runnable.
--
-- #1955: split exercise calories across macros (custom split).
-- #1929: extra calories while breastfeeding.
-- Past days predate both choices, so the column defaults keep today's
-- behaviour ('goal' split, breastfeeding 'off').

ALTER TABLE public.user_preferences
  ADD COLUMN IF NOT EXISTS exercise_macro_split_mode TEXT NOT NULL DEFAULT 'goal',
  ADD COLUMN IF NOT EXISTS exercise_macro_split SMALLINT[] NOT NULL DEFAULT '{0,100,0}',
  ADD COLUMN IF NOT EXISTS breastfeeding_mode TEXT NOT NULL DEFAULT 'off',
  ADD COLUMN IF NOT EXISTS breastfeeding_baby_birth_date DATE,
  ADD COLUMN IF NOT EXISTS breastfeeding_kcal_override SMALLINT;
ALTER TABLE public.user_preferences DROP CONSTRAINT IF EXISTS user_preferences_exercise_macro_split_mode_check;
ALTER TABLE public.user_preferences ADD CONSTRAINT user_preferences_exercise_macro_split_mode_check
  CHECK (exercise_macro_split_mode IN ('goal', 'custom'));
ALTER TABLE public.user_preferences DROP CONSTRAINT IF EXISTS user_preferences_exercise_macro_split_check;
ALTER TABLE public.user_preferences ADD CONSTRAINT user_preferences_exercise_macro_split_check
  CHECK (cardinality(exercise_macro_split) = 3
         AND 0 <= ALL (exercise_macro_split) AND 100 >= ALL (exercise_macro_split)
         AND exercise_macro_split[1] + exercise_macro_split[2] + exercise_macro_split[3] = 100);
ALTER TABLE public.user_preferences DROP CONSTRAINT IF EXISTS user_preferences_breastfeeding_mode_check;
ALTER TABLE public.user_preferences ADD CONSTRAINT user_preferences_breastfeeding_mode_check
  CHECK (breastfeeding_mode IN ('off', 'exclusive', 'partial'));
ALTER TABLE public.user_preferences DROP CONSTRAINT IF EXISTS user_preferences_breastfeeding_kcal_override_check;
ALTER TABLE public.user_preferences ADD CONSTRAINT user_preferences_breastfeeding_kcal_override_check
  CHECK (breastfeeding_kcal_override IS NULL OR breastfeeding_kcal_override BETWEEN 0 AND 1500);
ALTER TABLE public.user_preferences DROP CONSTRAINT IF EXISTS user_preferences_breastfeeding_birth_date_check;
ALTER TABLE public.user_preferences ADD CONSTRAINT user_preferences_breastfeeding_birth_date_check
  CHECK (breastfeeding_baby_birth_date IS NULL OR breastfeeding_baby_birth_date >= DATE '2000-01-01');

ALTER TABLE public.user_calorie_rule_history
  ADD COLUMN IF NOT EXISTS exercise_macro_split_mode TEXT NOT NULL DEFAULT 'goal',
  ADD COLUMN IF NOT EXISTS exercise_macro_split SMALLINT[] NOT NULL DEFAULT '{0,100,0}',
  ADD COLUMN IF NOT EXISTS breastfeeding_mode TEXT NOT NULL DEFAULT 'off',
  ADD COLUMN IF NOT EXISTS breastfeeding_baby_birth_date DATE,
  ADD COLUMN IF NOT EXISTS breastfeeding_kcal_override SMALLINT;
ALTER TABLE public.user_calorie_rule_history DROP CONSTRAINT IF EXISTS user_calorie_rule_history_exercise_macro_split_mode_check;
ALTER TABLE public.user_calorie_rule_history ADD CONSTRAINT user_calorie_rule_history_exercise_macro_split_mode_check
  CHECK (exercise_macro_split_mode IN ('goal', 'custom'));
ALTER TABLE public.user_calorie_rule_history DROP CONSTRAINT IF EXISTS user_calorie_rule_history_exercise_macro_split_check;
ALTER TABLE public.user_calorie_rule_history ADD CONSTRAINT user_calorie_rule_history_exercise_macro_split_check
  CHECK (cardinality(exercise_macro_split) = 3
         AND 0 <= ALL (exercise_macro_split) AND 100 >= ALL (exercise_macro_split)
         AND exercise_macro_split[1] + exercise_macro_split[2] + exercise_macro_split[3] = 100);
ALTER TABLE public.user_calorie_rule_history DROP CONSTRAINT IF EXISTS user_calorie_rule_history_breastfeeding_mode_check;
ALTER TABLE public.user_calorie_rule_history ADD CONSTRAINT user_calorie_rule_history_breastfeeding_mode_check
  CHECK (breastfeeding_mode IN ('off', 'exclusive', 'partial'));
ALTER TABLE public.user_calorie_rule_history DROP CONSTRAINT IF EXISTS user_calorie_rule_history_breastfeeding_kcal_override_check;
ALTER TABLE public.user_calorie_rule_history ADD CONSTRAINT user_calorie_rule_history_breastfeeding_kcal_override_check
  CHECK (breastfeeding_kcal_override IS NULL OR breastfeeding_kcal_override BETWEEN 0 AND 1500);
ALTER TABLE public.user_calorie_rule_history DROP CONSTRAINT IF EXISTS user_calorie_rule_history_breastfeeding_birth_date_check;
ALTER TABLE public.user_calorie_rule_history ADD CONSTRAINT user_calorie_rule_history_breastfeeding_birth_date_check
  CHECK (breastfeeding_baby_birth_date IS NULL OR breastfeeding_baby_birth_date >= DATE '2000-01-01');

CREATE OR REPLACE FUNCTION public.record_calorie_rule_change() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  zone TEXT;
  prior_preferences public.user_preferences%ROWTYPE;
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Recreated preferences must replace the latest recorded settings. An
    -- initially enabled opt-in also needs an off baseline for past days.
    IF NOT NEW.adjust_macros_with_exercise
       AND NOT NEW.auto_update_macros_with_weigh_in
       AND NEW.calorie_cycling_mode = 'off'
       AND NEW.exercise_macro_split_mode = 'goal'
       AND NEW.breastfeeding_mode = 'off'
       AND NOT EXISTS (
         SELECT 1 FROM public.user_calorie_rule_history WHERE user_id = NEW.user_id
       ) THEN
      RETURN NULL;
    END IF;
    prior_preferences := NEW;
    prior_preferences.adjust_macros_with_exercise := FALSE;
    prior_preferences.auto_update_macros_with_weigh_in := FALSE;
    prior_preferences.calorie_cycling_mode := 'off';
    prior_preferences.calorie_cycling_offsets := '{0,0,0,0,0,0,0}';
    prior_preferences.exercise_macro_split_mode := 'goal';
    prior_preferences.breastfeeding_mode := 'off';
  ELSE
    prior_preferences := OLD;
  END IF;

  -- Keep the rules before the first change. Even an initially enabled opt-in
  -- starts today; it must not change targets for earlier diary dates.
  INSERT INTO public.user_calorie_rule_history (
      user_id, effective_date,
      goal_mode, goal_mode_calculation_method, goal_mode_custom_percentage,
      goal_mode_weekly_change_kg, calorie_goal_adjustment_mode, exercise_calorie_percentage,
      tdee_allow_negative_adjustment, calorie_safety_floor_mode,
      calorie_safety_floor_value, adaptive_activity_separate, bmr_algorithm,
      activity_level, use_external_bmr, include_bmr_in_net_calories, adjust_macros_with_exercise,
      auto_update_macros_with_weigh_in, calorie_cycling_mode, calorie_cycling_offsets,
      exercise_macro_split_mode, exercise_macro_split, breastfeeding_mode,
      breastfeeding_baby_birth_date, breastfeeding_kcal_override
    )
    SELECT
      prior_preferences.user_id, '-infinity',
      prior_preferences.goal_mode, prior_preferences.goal_mode_calculation_method, prior_preferences.goal_mode_custom_percentage,
      prior_preferences.goal_mode_weekly_change_kg, prior_preferences.calorie_goal_adjustment_mode, prior_preferences.exercise_calorie_percentage,
      prior_preferences.tdee_allow_negative_adjustment, prior_preferences.calorie_safety_floor_mode,
      prior_preferences.calorie_safety_floor_value, prior_preferences.adaptive_activity_separate, prior_preferences.bmr_algorithm,
      prior_preferences.activity_level, prior_preferences.use_external_bmr, prior_preferences.include_bmr_in_net_calories, prior_preferences.adjust_macros_with_exercise,
      prior_preferences.auto_update_macros_with_weigh_in, prior_preferences.calorie_cycling_mode, prior_preferences.calorie_cycling_offsets,
      prior_preferences.exercise_macro_split_mode, prior_preferences.exercise_macro_split, prior_preferences.breastfeeding_mode,
      prior_preferences.breastfeeding_baby_birth_date, prior_preferences.breastfeeding_kcal_override
    WHERE NOT EXISTS (
      SELECT 1 FROM public.user_calorie_rule_history WHERE user_id = prior_preferences.user_id
    );

  -- An unknown zone would make AT TIME ZONE fail the whole preference update.
  -- Case-insensitive, because the server accepts any casing Intl accepts.
  zone := COALESCE(
    (SELECT name FROM pg_timezone_names
     WHERE lower(name) = lower(NEW.timezone) LIMIT 1),
    'UTC'
  );

  -- A change applies from today in the user's zone; a second change on the
  -- same day replaces the first.
  INSERT INTO public.user_calorie_rule_history (
    user_id, effective_date,
    goal_mode, goal_mode_calculation_method, goal_mode_custom_percentage,
    goal_mode_weekly_change_kg, calorie_goal_adjustment_mode, exercise_calorie_percentage,
    tdee_allow_negative_adjustment, calorie_safety_floor_mode,
    calorie_safety_floor_value, adaptive_activity_separate, bmr_algorithm,
    activity_level, use_external_bmr, include_bmr_in_net_calories, adjust_macros_with_exercise,
    auto_update_macros_with_weigh_in, calorie_cycling_mode, calorie_cycling_offsets,
    exercise_macro_split_mode, exercise_macro_split, breastfeeding_mode,
    breastfeeding_baby_birth_date, breastfeeding_kcal_override
  )
  VALUES (
    NEW.user_id, (now() AT TIME ZONE zone)::date,
    NEW.goal_mode, NEW.goal_mode_calculation_method, NEW.goal_mode_custom_percentage,
    NEW.goal_mode_weekly_change_kg, NEW.calorie_goal_adjustment_mode, NEW.exercise_calorie_percentage,
    NEW.tdee_allow_negative_adjustment, NEW.calorie_safety_floor_mode,
    NEW.calorie_safety_floor_value, NEW.adaptive_activity_separate, NEW.bmr_algorithm,
    NEW.activity_level, NEW.use_external_bmr, NEW.include_bmr_in_net_calories, NEW.adjust_macros_with_exercise,
    NEW.auto_update_macros_with_weigh_in, NEW.calorie_cycling_mode, NEW.calorie_cycling_offsets,
    NEW.exercise_macro_split_mode, NEW.exercise_macro_split, NEW.breastfeeding_mode,
    NEW.breastfeeding_baby_birth_date, NEW.breastfeeding_kcal_override
  )
  ON CONFLICT (user_id, effective_date) DO UPDATE SET
    goal_mode = EXCLUDED.goal_mode,
    goal_mode_calculation_method = EXCLUDED.goal_mode_calculation_method,
    goal_mode_custom_percentage = EXCLUDED.goal_mode_custom_percentage,
    goal_mode_weekly_change_kg = EXCLUDED.goal_mode_weekly_change_kg,
    calorie_goal_adjustment_mode = EXCLUDED.calorie_goal_adjustment_mode,
    exercise_calorie_percentage = EXCLUDED.exercise_calorie_percentage,
    tdee_allow_negative_adjustment = EXCLUDED.tdee_allow_negative_adjustment,
    calorie_safety_floor_mode = EXCLUDED.calorie_safety_floor_mode,
    calorie_safety_floor_value = EXCLUDED.calorie_safety_floor_value,
    adaptive_activity_separate = EXCLUDED.adaptive_activity_separate,
    bmr_algorithm = EXCLUDED.bmr_algorithm,
    activity_level = EXCLUDED.activity_level,
    use_external_bmr = EXCLUDED.use_external_bmr,
    include_bmr_in_net_calories = EXCLUDED.include_bmr_in_net_calories,
    adjust_macros_with_exercise = EXCLUDED.adjust_macros_with_exercise,
    auto_update_macros_with_weigh_in = EXCLUDED.auto_update_macros_with_weigh_in,
    calorie_cycling_mode = EXCLUDED.calorie_cycling_mode,
    calorie_cycling_offsets = EXCLUDED.calorie_cycling_offsets,
    exercise_macro_split_mode = EXCLUDED.exercise_macro_split_mode,
    exercise_macro_split = EXCLUDED.exercise_macro_split,
    breastfeeding_mode = EXCLUDED.breastfeeding_mode,
    breastfeeding_baby_birth_date = EXCLUDED.breastfeeding_baby_birth_date,
    breastfeeding_kcal_override = EXCLUDED.breastfeeding_kcal_override,
    updated_at = now();

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS record_calorie_rule_change ON public.user_preferences;
CREATE TRIGGER record_calorie_rule_change
    AFTER UPDATE ON public.user_preferences
    FOR EACH ROW
    WHEN (
      ROW(
        OLD.goal_mode, OLD.goal_mode_calculation_method, OLD.goal_mode_custom_percentage,
        OLD.goal_mode_weekly_change_kg, OLD.calorie_goal_adjustment_mode, OLD.exercise_calorie_percentage,
        OLD.tdee_allow_negative_adjustment, OLD.calorie_safety_floor_mode,
        OLD.calorie_safety_floor_value, OLD.adaptive_activity_separate, OLD.bmr_algorithm,
        OLD.activity_level, OLD.use_external_bmr, OLD.include_bmr_in_net_calories, OLD.adjust_macros_with_exercise,
        OLD.auto_update_macros_with_weigh_in, OLD.calorie_cycling_mode, OLD.calorie_cycling_offsets,
        OLD.exercise_macro_split_mode, OLD.exercise_macro_split, OLD.breastfeeding_mode,
        OLD.breastfeeding_baby_birth_date, OLD.breastfeeding_kcal_override
      ) IS DISTINCT FROM ROW(
        NEW.goal_mode, NEW.goal_mode_calculation_method, NEW.goal_mode_custom_percentage,
        NEW.goal_mode_weekly_change_kg, NEW.calorie_goal_adjustment_mode, NEW.exercise_calorie_percentage,
        NEW.tdee_allow_negative_adjustment, NEW.calorie_safety_floor_mode,
        NEW.calorie_safety_floor_value, NEW.adaptive_activity_separate, NEW.bmr_algorithm,
        NEW.activity_level, NEW.use_external_bmr, NEW.include_bmr_in_net_calories, NEW.adjust_macros_with_exercise,
        NEW.auto_update_macros_with_weigh_in, NEW.calorie_cycling_mode, NEW.calorie_cycling_offsets,
        NEW.exercise_macro_split_mode, NEW.exercise_macro_split, NEW.breastfeeding_mode,
        NEW.breastfeeding_baby_birth_date, NEW.breastfeeding_kcal_override
      )
    )
    EXECUTE FUNCTION public.record_calorie_rule_change();

DROP TRIGGER IF EXISTS record_calorie_rule_change_on_insert ON public.user_preferences;
CREATE TRIGGER record_calorie_rule_change_on_insert
    AFTER INSERT ON public.user_preferences
    FOR EACH ROW
    EXECUTE FUNCTION public.record_calorie_rule_change();

-- #2898: a drink can link to a saved meal instead of a food.
ALTER TABLE public.user_water_containers ADD COLUMN IF NOT EXISTS linked_meal_id uuid;
ALTER TABLE public.water_intake_entries ADD COLUMN IF NOT EXISTS food_entry_meal_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_water_containers_linked_meal_id_fkey') THEN
    ALTER TABLE public.user_water_containers ADD CONSTRAINT user_water_containers_linked_meal_id_fkey
      FOREIGN KEY (linked_meal_id) REFERENCES public.meals(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_water_containers_one_link') THEN
    ALTER TABLE public.user_water_containers ADD CONSTRAINT user_water_containers_one_link
      CHECK (linked_food_id IS NULL OR linked_meal_id IS NULL);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'water_intake_entries_food_entry_meal_id_fkey') THEN
    ALTER TABLE public.water_intake_entries ADD CONSTRAINT water_intake_entries_food_entry_meal_id_fkey
      FOREIGN KEY (food_entry_meal_id) REFERENCES public.food_entry_meals(id) ON DELETE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_uwc_linked_meal_id
  ON public.user_water_containers (linked_meal_id) WHERE linked_meal_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_wie_food_entry_meal_id
  ON public.water_intake_entries (food_entry_meal_id) WHERE food_entry_meal_id IS NOT NULL;

COMMENT ON COLUMN public.user_water_containers.linked_meal_id IS
  'Saved meal this drink logs on each press (#2898). Never set together with linked_food_id. Cleared when the meal is deleted.';
COMMENT ON COLUMN public.water_intake_entries.food_entry_meal_id IS
  'Meal logged by a meal-linked drink (#2898). Deleting the logged meal removes the drink too.';
