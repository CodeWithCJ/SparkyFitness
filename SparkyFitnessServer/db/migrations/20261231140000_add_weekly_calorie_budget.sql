-- Weekly calorie budget: an opt-in mode that carries the calories a person ate
-- above or below their targets earlier in the week forward over the days left.
-- The week's budget is the sum of that week's daily targets; each remaining
-- day's target moves by its share of (allowance so far - eaten so far), capped
-- at `weekly_calorie_budget_max_shift_percent` of the day's own target and
-- never below the safety floor. The maths is the shared
-- `weeklyBudgetDayTarget` (shared/src/utils/weeklyCalorieBudget.ts). Off by
-- default, so nobody's targets change until they turn it on.

ALTER TABLE public.user_preferences
ADD COLUMN IF NOT EXISTS weekly_calorie_budget_enabled BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.user_preferences
ADD COLUMN IF NOT EXISTS weekly_calorie_budget_max_shift_percent SMALLINT NOT NULL DEFAULT 20;

ALTER TABLE public.user_preferences
DROP CONSTRAINT IF EXISTS chk_weekly_calorie_budget_max_shift_percent;
ALTER TABLE public.user_preferences
ADD CONSTRAINT chk_weekly_calorie_budget_max_shift_percent
  CHECK (weekly_calorie_budget_max_shift_percent BETWEEN 5 AND 50);

-- A past day's target uses the budget settings in force on that day (#1795),
-- including where its week started. Days recorded before this migration
-- predate the feature and stay off.
ALTER TABLE public.user_calorie_rule_history
ADD COLUMN IF NOT EXISTS weekly_calorie_budget_enabled BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.user_calorie_rule_history
ADD COLUMN IF NOT EXISTS weekly_calorie_budget_max_shift_percent SMALLINT NOT NULL DEFAULT 20;

ALTER TABLE public.user_calorie_rule_history
ADD COLUMN IF NOT EXISTS first_day_of_week SMALLINT;

-- Existing history rows take the account's current first day of the week, so
-- recording the week start does not regroup any week. Guarded, so a re-run
-- leaves rows written since alone.
UPDATE public.user_calorie_rule_history h
   SET first_day_of_week = p.first_day_of_week
  FROM public.user_preferences p
 WHERE p.user_id = h.user_id
   AND h.first_day_of_week IS NULL
   AND p.first_day_of_week IS NOT NULL;

-- Records every column the history table shares with user_preferences, read from
-- the catalog. Only the opt-in lines for the weekly budget are new here.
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
       AND NOT NEW.weekly_calorie_budget_enabled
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
    prior_preferences.weekly_calorie_budget_enabled := FALSE;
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
