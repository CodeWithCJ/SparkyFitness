-- Consolidated re-runnable migration for the WIP implementation plans batch:
--   #2613 Calorie burn deduplication preference
--   #2503 Daily data completeness status
--   #4033 Journal notes
--   #2455 Admin-only custom food source

-- #2613: Which source wins when workouts overlap. Off by default so existing
-- users' historical totals do not change on upgrade.
ALTER TABLE public.user_preferences
  ADD COLUMN IF NOT EXISTS calorie_burn_dedup_mode TEXT NOT NULL DEFAULT 'off';

ALTER TABLE public.user_preferences
  DROP CONSTRAINT IF EXISTS user_preferences_calorie_burn_dedup_mode_check;

ALTER TABLE public.user_preferences
  ADD CONSTRAINT user_preferences_calorie_burn_dedup_mode_check
  CHECK (calorie_burn_dedup_mode IN ('off', 'prefer_wearable', 'prefer_sparky'));

-- #4033: Personalized reflection prompts for the Journal editor; NULL uses the
-- built-in localized prompts. Stored apart from general preferences so they
-- get the same owner-only RLS boundary as journal notes and pictures.
CREATE TABLE IF NOT EXISTS public.journal_user_settings (
  user_id UUID PRIMARY KEY REFERENCES public."user"(id) ON DELETE CASCADE,
  journal_prompts TEXT[],
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT journal_user_settings_prompts_check
    CHECK (journal_prompts IS NULL OR cardinality(journal_prompts) <= 20)
);

DROP TRIGGER IF EXISTS update_journal_user_settings_updated_at
  ON public.journal_user_settings;
CREATE TRIGGER update_journal_user_settings_updated_at
  BEFORE UPDATE ON public.journal_user_settings
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- Move prompts out of user_preferences when a dev database already applied the
-- first version of this migration, then remove the old column.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'user_preferences'
       AND column_name = 'journal_prompts'
  ) THEN
    INSERT INTO public.journal_user_settings (user_id, journal_prompts)
    SELECT user_id, journal_prompts
      FROM public.user_preferences
     WHERE journal_prompts IS NOT NULL
    ON CONFLICT (user_id) DO UPDATE
      SET journal_prompts = EXCLUDED.journal_prompts;
    ALTER TABLE public.user_preferences
      DROP CONSTRAINT IF EXISTS user_preferences_journal_prompts_check;
    ALTER TABLE public.user_preferences DROP COLUMN journal_prompts;
  END IF;
END $$;

-- Past days keep the dedup mode they were logged with (#1795).
ALTER TABLE public.user_calorie_rule_history
  ADD COLUMN IF NOT EXISTS calorie_burn_dedup_mode TEXT NOT NULL DEFAULT 'off';

ALTER TABLE public.user_calorie_rule_history
  DROP CONSTRAINT IF EXISTS user_calorie_rule_history_calorie_burn_dedup_mode_check;

ALTER TABLE public.user_calorie_rule_history
  ADD CONSTRAINT user_calorie_rule_history_calorie_burn_dedup_mode_check
  CHECK (calorie_burn_dedup_mode IN ('off', 'prefer_wearable', 'prefer_sparky'));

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
       AND NEW.calorie_burn_dedup_mode = 'off'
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
      breastfeeding_baby_birth_date, breastfeeding_kcal_override, calorie_burn_dedup_mode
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
      prior_preferences.breastfeeding_baby_birth_date, prior_preferences.breastfeeding_kcal_override, prior_preferences.calorie_burn_dedup_mode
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
    breastfeeding_baby_birth_date, breastfeeding_kcal_override, calorie_burn_dedup_mode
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
    NEW.breastfeeding_baby_birth_date, NEW.breastfeeding_kcal_override, NEW.calorie_burn_dedup_mode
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
    calorie_burn_dedup_mode = EXCLUDED.calorie_burn_dedup_mode,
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
        OLD.breastfeeding_baby_birth_date, OLD.breastfeeding_kcal_override, OLD.calorie_burn_dedup_mode
      ) IS DISTINCT FROM ROW(
        NEW.goal_mode, NEW.goal_mode_calculation_method, NEW.goal_mode_custom_percentage,
        NEW.goal_mode_weekly_change_kg, NEW.calorie_goal_adjustment_mode, NEW.exercise_calorie_percentage,
        NEW.tdee_allow_negative_adjustment, NEW.calorie_safety_floor_mode,
        NEW.calorie_safety_floor_value, NEW.adaptive_activity_separate, NEW.bmr_algorithm,
        NEW.activity_level, NEW.use_external_bmr, NEW.include_bmr_in_net_calories, NEW.adjust_macros_with_exercise,
        NEW.auto_update_macros_with_weigh_in, NEW.calorie_cycling_mode, NEW.calorie_cycling_offsets,
        NEW.exercise_macro_split_mode, NEW.exercise_macro_split, NEW.breastfeeding_mode,
        NEW.breastfeeding_baby_birth_date, NEW.breastfeeding_kcal_override, NEW.calorie_burn_dedup_mode
      )
    )
    EXECUTE FUNCTION public.record_calorie_rule_change();

DROP TRIGGER IF EXISTS record_calorie_rule_change_on_insert ON public.user_preferences;
CREATE TRIGGER record_calorie_rule_change_on_insert
    AFTER INSERT ON public.user_preferences
    FOR EACH ROW
    EXECUTE FUNCTION public.record_calorie_rule_change();

-- #2503: Explicit daily completeness confirmations. Unconfirmed days are derived
-- from the diary tables at read time and have no row here.
CREATE TABLE IF NOT EXISTS public.daily_completeness_status (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  entry_date DATE NOT NULL,
  category TEXT NOT NULL,
  status TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT daily_completeness_status_category_check
    CHECK (category IN ('food', 'drinks', 'medication', 'supplements')),
  CONSTRAINT daily_completeness_status_status_check
    CHECK (status IN ('complete', 'complete_none', 'partial')),
  CONSTRAINT daily_completeness_status_user_date_category_key
    UNIQUE (user_id, entry_date, category)
);

DROP TRIGGER IF EXISTS update_daily_completeness_status_updated_at
  ON public.daily_completeness_status;
CREATE TRIGGER update_daily_completeness_status_updated_at
  BEFORE UPDATE ON public.daily_completeness_status
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- #4033: General-purpose journal notes, separate from symptoms. The Journal
-- tab adds a Markdown editor, tags, drafts, an entry time and pictures.
CREATE TABLE IF NOT EXISTS public.journal_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  entry_date DATE NOT NULL,
  entry_time TIME NOT NULL DEFAULT '12:00',
  category TEXT NOT NULL DEFAULT 'reflection',
  title TEXT NOT NULL DEFAULT '',
  entry_text TEXT NOT NULL DEFAULT '',
  tags TEXT[] NOT NULL DEFAULT '{}',
  is_draft BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT journal_entries_category_check
    CHECK (char_length(btrim(category)) BETWEEN 1 AND 40),
  CONSTRAINT journal_entries_content_check
    CHECK (char_length(btrim(title)) > 0 OR char_length(btrim(entry_text)) > 0)
);

-- Bring an earlier copy of this table up to date when a dev database already
-- applied the first version of this migration.
ALTER TABLE public.journal_entries
  ADD COLUMN IF NOT EXISTS entry_time TIME NOT NULL DEFAULT '12:00',
  ADD COLUMN IF NOT EXISTS title TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS is_draft BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.journal_entries
  ALTER COLUMN entry_text SET DEFAULT '',
  ALTER COLUMN category SET DEFAULT 'reflection';

ALTER TABLE public.journal_entries
  DROP CONSTRAINT IF EXISTS journal_entries_entry_text_not_blank;

ALTER TABLE public.journal_entries
  DROP CONSTRAINT IF EXISTS journal_entries_category_check;

UPDATE public.journal_entries
   SET category = CASE category
     WHEN 'diet' THEN 'nutrition'
     WHEN 'exercise' THEN 'fitness'
     ELSE 'general'
   END
 WHERE category IN ('diet', 'weight', 'exercise');

ALTER TABLE public.journal_entries
  ADD CONSTRAINT journal_entries_category_check
  CHECK (char_length(btrim(category)) BETWEEN 1 AND 40);

ALTER TABLE public.journal_entries
  DROP CONSTRAINT IF EXISTS journal_entries_content_check;
ALTER TABLE public.journal_entries
  ADD CONSTRAINT journal_entries_content_check
  CHECK (char_length(btrim(title)) > 0 OR char_length(btrim(entry_text)) > 0);

DROP INDEX IF EXISTS idx_journal_entries_user_date;
CREATE INDEX IF NOT EXISTS idx_journal_entries_user_timeline
  ON public.journal_entries (user_id, entry_date DESC, entry_time DESC, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_journal_entries_user_category_date
  ON public.journal_entries (user_id, category, entry_date DESC);

CREATE INDEX IF NOT EXISTS idx_journal_entries_tags
  ON public.journal_entries USING GIN (tags);

DROP TRIGGER IF EXISTS update_journal_entries_updated_at
  ON public.journal_entries;
CREATE TRIGGER update_journal_entries_updated_at
  BEFORE UPDATE ON public.journal_entries
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- Pictures placed inside journal entries. The entry Markdown holds the picture
-- link; this table holds the private file and the saved display size.
CREATE TABLE IF NOT EXISTS public.journal_entry_photos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  journal_entry_id UUID REFERENCES public.journal_entries(id) ON DELETE CASCADE,
  file_path TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  caption TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT journal_entry_photos_dimensions_check
    CHECK ((width IS NULL OR width > 0) AND (height IS NULL OR height > 0))
);

CREATE INDEX IF NOT EXISTS idx_journal_entry_photos_entry
  ON public.journal_entry_photos (journal_entry_id);
CREATE INDEX IF NOT EXISTS idx_journal_entry_photos_user
  ON public.journal_entry_photos (user_id);

DROP TRIGGER IF EXISTS update_journal_entry_photos_updated_at
  ON public.journal_entry_photos;
CREATE TRIGGER update_journal_entry_photos_updated_at
  BEFORE UPDATE ON public.journal_entry_photos
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- #2455: Instance-wide admin-only custom HTTP/JSON food source. Singleton row
-- (id = 1). Header values are stored encrypted (AES-256-GCM, same helper as
-- external provider credentials) and masked in API responses.
CREATE TABLE IF NOT EXISTS public.custom_food_source_config (
  id INTEGER PRIMARY KEY DEFAULT 1,
  name TEXT NOT NULL,
  search_url_template TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT 'GET',
  headers_ciphertext TEXT,
  headers_iv TEXT,
  headers_auth_tag TEXT,
  body_template TEXT,
  results_path TEXT NOT NULL DEFAULT '',
  field_map JSONB NOT NULL DEFAULT '{}'::JSONB,
  nutrition_basis TEXT NOT NULL DEFAULT 'perServing',
  updated_by_user_id UUID REFERENCES public."user"(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT custom_food_source_config_single_row CHECK (id = 1),
  CONSTRAINT custom_food_source_config_method_check
    CHECK (method IN ('GET', 'POST')),
  CONSTRAINT custom_food_source_config_nutrition_basis_check
    CHECK (nutrition_basis IN ('per100g', 'perServing'))
);

DROP TRIGGER IF EXISTS update_custom_food_source_config_updated_at
  ON public.custom_food_source_config;
CREATE TRIGGER update_custom_food_source_config_updated_at
  BEFORE UPDATE ON public.custom_food_source_config
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- Register the 'custom' provider type for food search.
INSERT INTO public.external_provider_types (id, display_name, description)
VALUES (
  'custom',
  'Custom Food Source',
  'Instance-wide HTTP/JSON food search source configured by an administrator.'
)
ON CONFLICT (id) DO UPDATE SET
  display_name = EXCLUDED.display_name,
  description = EXCLUDED.description;

UPDATE public.external_provider_types
SET categories = ARRAY['food'],
    required_fields = ARRAY[]::VARCHAR[],
    is_strictly_private = FALSE,
    supports_barcode = FALSE
WHERE id = 'custom';
