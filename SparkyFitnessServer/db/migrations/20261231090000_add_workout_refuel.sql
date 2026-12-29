-- Workout refuel: add part of a day's logged workouts to an adaptive calorie
-- goal. 0 is off, so nobody's targets change on upgrade. Re-runnable.

ALTER TABLE public.user_preferences
  ADD COLUMN IF NOT EXISTS workout_refuel_percentage SMALLINT NOT NULL DEFAULT 0;
ALTER TABLE public.user_preferences DROP CONSTRAINT IF EXISTS user_preferences_workout_refuel_percentage_check;
ALTER TABLE public.user_preferences ADD CONSTRAINT user_preferences_workout_refuel_percentage_check
  CHECK (workout_refuel_percentage BETWEEN 0 AND 100);

-- Past days keep the setting they had (#1795).
ALTER TABLE public.user_calorie_rule_history
  ADD COLUMN IF NOT EXISTS workout_refuel_percentage SMALLINT NOT NULL DEFAULT 0;
ALTER TABLE public.user_calorie_rule_history DROP CONSTRAINT IF EXISTS user_calorie_rule_history_workout_refuel_percentage_check;
ALTER TABLE public.user_calorie_rule_history ADD CONSTRAINT user_calorie_rule_history_workout_refuel_percentage_check
  CHECK (workout_refuel_percentage BETWEEN 0 AND 100);

-- Records every column the history table shares with user_preferences, read from
-- the catalog. The earlier versions listed the columns by hand in five places,
-- so a version that did not know a column silently recorded its default.
CREATE OR REPLACE FUNCTION public.record_calorie_rule_change() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  zone TEXT;
  rule_columns TEXT;
  rule_values TEXT;
  rule_updates TEXT;
  changed BOOLEAN;
  prior_preferences public.user_preferences%ROWTYPE;
  new_preferences public.user_preferences%ROWTYPE;
BEGIN
  SELECT
    string_agg(format('%I', h.attname), ', ' ORDER BY h.attnum),
    string_agg(format('($1).%I', h.attname), ', ' ORDER BY h.attnum),
    string_agg(format('%1$I = EXCLUDED.%1$I', h.attname), ', ' ORDER BY h.attnum)
  INTO rule_columns, rule_values, rule_updates
  FROM pg_attribute h
  JOIN pg_attribute p
    ON p.attrelid = 'public.user_preferences'::regclass
   AND p.attname = h.attname
   AND p.attnum > 0 AND NOT p.attisdropped
  WHERE h.attrelid = 'public.user_calorie_rule_history'::regclass
    AND h.attnum > 0 AND NOT h.attisdropped
    AND h.attname NOT IN ('id', 'user_id', 'effective_date', 'created_at', 'updated_at');

  new_preferences := NEW;

  IF TG_OP = 'INSERT' THEN
    -- Recreated preferences must replace the latest recorded settings. An
    -- initially enabled opt-in also needs an off baseline for past days.
    IF NOT NEW.adjust_macros_with_exercise
       AND NOT NEW.auto_update_macros_with_weigh_in
       AND NEW.calorie_cycling_mode = 'off'
       AND NEW.exercise_macro_split_mode = 'goal'
       AND NEW.breastfeeding_mode = 'off'
       AND NEW.calorie_burn_dedup_mode = 'off'
       AND NEW.workout_refuel_percentage = 0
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
    prior_preferences.calorie_burn_dedup_mode := 'off';
    prior_preferences.workout_refuel_percentage := 0;
  ELSE
    prior_preferences := OLD;
    EXECUTE format(
      'SELECT ROW(%s) IS DISTINCT FROM ROW(%s)',
      rule_values, replace(rule_values, '($1).', '($2).')
    ) INTO changed USING prior_preferences, new_preferences;
    IF NOT changed THEN
      RETURN NULL;
    END IF;
  END IF;

  -- Keep the rules before the first change. Even an initially enabled opt-in
  -- starts today; it must not change targets for earlier diary dates.
  EXECUTE format(
    'INSERT INTO public.user_calorie_rule_history (user_id, effective_date, %s)
     SELECT ($1).user_id, ''-infinity'', %s
     WHERE NOT EXISTS (
       SELECT 1 FROM public.user_calorie_rule_history WHERE user_id = ($1).user_id
     )',
    rule_columns, rule_values
  ) USING prior_preferences;

  -- An unknown zone would make AT TIME ZONE fail the whole preference update.
  -- Case-insensitive, because the server accepts any casing Intl accepts.
  zone := COALESCE(
    (SELECT name FROM pg_timezone_names
     WHERE lower(name) = lower(NEW.timezone) LIMIT 1),
    'UTC'
  );

  -- A change applies from today in the user's zone; a second change on the
  -- same day replaces the first.
  EXECUTE format(
    'INSERT INTO public.user_calorie_rule_history (user_id, effective_date, %s)
     SELECT ($1).user_id, $2, %s
     ON CONFLICT (user_id, effective_date) DO UPDATE SET %s, updated_at = now()',
    rule_columns, rule_values, rule_updates
  ) USING new_preferences, (now() AT TIME ZONE zone)::date;

  RETURN NULL;
END;
$$;

-- No column list here either: the function compares the shared columns itself.
DROP TRIGGER IF EXISTS record_calorie_rule_change ON public.user_preferences;
CREATE TRIGGER record_calorie_rule_change
    AFTER UPDATE ON public.user_preferences
    FOR EACH ROW
    EXECUTE FUNCTION public.record_calorie_rule_change();
