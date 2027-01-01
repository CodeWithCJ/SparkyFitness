-- File: rls_policies.sql
-- =============================================================================
-- THIS FILE IS THE SINGLE SOURCE OF TRUTH FOR ALL RLS POLICIES IN THE APPLICATION.
-- Server startup applies it after migrations whenever it, or the policies it defines in the database, changed.
-- This script is generated from the db_schema_backup.sql to ensure all custom policies are included.
-- =============================================================================

-- Step 1: Purge all existing RLS policies from the public schema in a single operation.
DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN SELECT * FROM pg_policies WHERE schemaname = 'public'
  LOOP
    EXECUTE 'DROP POLICY IF EXISTS ' || quote_ident(pol.policyname) || ' ON ' || quote_ident(pol.schemaname) || '.' || quote_ident(pol.tablename);
  END LOOP;
END $$;

-- Step 2: Enable RLS on all relevant tables to ensure consistent security state.
DO $$
DECLARE
  table_name text;
BEGIN
  FOR table_name IN SELECT unnest(ARRAY[
    'ai_service_settings',
    'check_in_measurements',
    'check_in_measurement_sources',
    'check_in_photos',
    'custom_categories',
    'custom_measurements',
    'lab_markers',
    'lab_marker_aliases',
    'lab_marker_names',
    'lab_results',
    'lab_reports',
    'immunizations',
    'exercise_entries',
    'workout_link_memories',
    'exercise_entry_sets',
    'exercise_entry_activity_details',
    'exercises',
    'exercise_preset_entries',
    'external_data_providers',
    'family_access',
    'food_entries',
    'food_entry_meals',
    'meal_copy_operations',
    'measurement_sources_seen',
    'food_favorites',
    'food_source_sync_jobs',
    'food_source_sync_job_items',
    'food_variants',
    'foods',
    'garmin_exercise_links',
    'garmin_water_pushes',
    'garmin_weight_pushes',
    'goal_presets',
    'intervals_nutrition_pushes',
    'meal_foods',
    'meal_plan_template_assignments',
    'meal_plan_templates',
    'meal_plans',
    'meals',
    'meal_types',
    'mood_entries',
    'mindfulness_sessions',
    'breathing_patterns',
    'oral_care_sessions',
    'run_programs',
    'run_goals',
    'races',
    'training_blocks',
    'training_breaks',
    'shoes',
    'bikes',
    'bike_components',
    'plate_inventories',
    'plate_bars',
    'exercise_movement_guides',
    'gym_machines',
    'exercise_equipment_links',
    'custom_reports',
    'user_webhooks',
    'lab_report_scan_jobs',
    'action_tags',
    'shopping_list_items',
    'injuries',
    'injury_checkins',
    'live_shares',
    'meal_share_links',
    'meal_share_redemptions',
    'custom_run_programs',
    'fitness_tests',
    'routes',
    'onboarding_data',
    'onboarding_status',
    'openfoodfacts_product_read_rate_limit',
    'openfoodfacts_sync_queue',
    'profiles',
    'rate_limit',
    'sparky_chat_history',
    'sparky_chats',
    'food_assistant_preferences',
    'food_assistant_tasks',
    'food_assistant_operations',
    'coach_profile',
    'user_coaches',
    'coach_nudges',
    'admin_activity_logs',
    'account_invites',
    'child_accounts',
    'child_account_parents',
    'account_recovery_codes',
    'account_recovery_contacts',
    'account_recovery_requests',
    'account_security_events',
    'api_key',
    'jwks',
    'oauth_client',
    'oauth_resource',
    'oauth_client_resource',
    'oauth_refresh_token',
    'oauth_access_token',
    'oauth_consent',
    'oauth_authorization_revocation',
    'oauth_client_assertion',
    'user_calorie_rule_history',
    'user_goals',
    'user_ignored_updates',
    'user_meal_visibilities',
    'user_nutrient_display_preferences',
    'user_oidc_links',
    'user_preferences',
    'user_water_containers',
    'water_intake',
    'water_intake_entries',
    'daily_completeness_status',
    'journal_entries',
    'journal_entry_photos',
    'journal_user_settings',
    'custom_food_source_config',
    'weekly_goal_plans',
    'workout_plan_assignment_sets',
    'workout_plan_template_assignments',
    'workout_plan_templates',
    'workout_preset_exercise_sets',
    'workout_preset_exercises',
    'workout_presets',
    'sleep_entries',
    'recovery_v4_morning_snapshots',
    'sleep_entry_stages',
    'fasting_logs',
    'user_custom_nutrients',
    'user_nutrient_goal_preferences',
    'user_allergen_preferences',
    'user_dashboard_layouts',
    'sleep_need_calculations',
    'daily_sleep_need',
    'daily_walking_loads',
    'day_classification_cache',
    'medications',
    'medication_schedules',
    'medication_entries',
    'medication_pens',
    'injection_entries',
    'medication_titration_steps',
    'user_custom_symptoms',
    'symptom_entries',
    'user_medication_display_preferences',
    'user_symptom_options',
    'symptom_entry_treatments',
    'symptom_entry_photos',
    'symptom_free_days',
    'bowel_movements',
    'bowel_no_movement_days',
    'cycle_settings',
    'cycle_daily_entries',
    'cycles',
    'user_cycle_display_preferences',
    'cycle_test_entries',
    'pregnancies',
    'pregnancy_kick_sessions',
    'pregnancy_contractions',
    'pregnancy_photos',
    'pregnancy_checklist_state',
    'health_appointments',
    'user_custom_moods',
    'user_mood_display_preferences',
    'passkey_registration_tickets',
    'exercise_entry_laps',
    'exercise_entry_gps_points',
    'exercise_entry_map_lines',
    'exercise_entry_distance_series',
    'exercise_entry_edits',
    'exercise_entry_hr_zones',
    'workout_feedback',
    'health_metric_samples',
    'vitals_entries',
    'daily_health_metrics',
    'user_fasting_preferences',
    'challenges',
    'challenge_members',
    'challenge_daily_scores',
    'challenge_activity_cards',
    'challenge_results',
    'challenge_rule_changes',
    'challenge_score_queue',
    'xp_profile',
    'xp_daily',
    'xp_weekly',
    'xp_bests',
    'user_badges',
    'award_events',
    'xp_score_queue',
    'xp_leaderboard_members',
    'social_profiles',
    'social_follows',
    'social_blocks',
    'social_posts',
    'social_post_attachments',
    'social_post_photos',
    'social_comments',
    'social_likes',
    'social_saves',
    'social_notifications',
    'social_reports'
  ]::text[])
  LOOP
    EXECUTE 'ALTER TABLE public.' || quote_ident(table_name) || ' ENABLE ROW LEVEL SECURITY;';
  END LOOP;
END $$;

-- Step 3: Define reusable helper functions for common RLS conditions.
CREATE OR REPLACE FUNCTION current_user_id() RETURNS uuid
LANGUAGE sql STABLE
AS $function$
  SELECT NULLIF(current_setting('app.user_id', true), '')::uuid;
$function$;

CREATE OR REPLACE FUNCTION authenticated_user_id() RETURNS uuid
LANGUAGE sql STABLE
AS $function$
  SELECT NULLIF(current_setting('app.authenticated_user_id', true), '')::uuid;
$function$;


 CREATE OR REPLACE FUNCTION public.get_accessible_users(p_user_id UUID)
    RETURNS TABLE(
        user_id UUID,
        full_name TEXT,
        email TEXT,
        permissions JSONB,
        access_end_date TIMESTAMP WITH TIME ZONE
    ) AS $func$
    BEGIN
      RETURN QUERY
      SELECT
        fa.owner_user_id,
        p.full_name,
        u.email::TEXT,
        fa.access_permissions,
        fa.access_end_date
      FROM public.family_access fa
      JOIN public.profiles p ON p.id = fa.owner_user_id
      JOIN public."user" u ON u.id = fa.owner_user_id
      WHERE fa.family_user_id = p_user_id
        AND fa.is_active = true
        AND (fa.access_end_date IS NULL OR fa.access_end_date > now())
        AND has_any_meaningful_permission(fa.access_permissions);
    END;
    $func$ LANGUAGE plpgsql STABLE;

 CREATE OR REPLACE FUNCTION public.find_user_by_email(p_email TEXT)
    RETURNS UUID AS $func$
    DECLARE
        v_user_id UUID;
    BEGIN
        SELECT id INTO v_user_id
        FROM public."user"
        WHERE LOWER(email) = LOWER(p_email)
        LIMIT 1;

        RETURN v_user_id;
    END;
    $func$ LANGUAGE plpgsql STABLE SECURITY DEFINER;

CREATE OR REPLACE FUNCTION has_family_access(owner_uuid uuid, perm text) RETURNS bool
LANGUAGE sql STABLE
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.family_access fa
    WHERE fa.owner_user_id = owner_uuid
    AND fa.family_user_id = authenticated_user_id()
    AND fa.is_active = true
    AND (fa.access_end_date IS NULL OR fa.access_end_date > now())
    AND (fa.access_permissions ->> perm)::boolean = true
  );
$function$;

CREATE OR REPLACE FUNCTION has_family_access_or(owner_uuid uuid, perms text[]) RETURNS bool
LANGUAGE sql STABLE
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.family_access fa
    WHERE fa.owner_user_id = owner_uuid
    AND fa.family_user_id = authenticated_user_id()
    AND fa.is_active = true
    AND (fa.access_end_date IS NULL OR fa.access_end_date > now())
    AND EXISTS (
      SELECT 1 FROM unnest(perms) p
      WHERE (fa.access_permissions ->> p)::boolean = true
    )
  );
$function$;

CREATE OR REPLACE FUNCTION has_diary_access(owner_uuid uuid) RETURNS bool
LANGUAGE sql STABLE
AS $function$
  SELECT authenticated_user_id() = owner_uuid OR EXISTS (
    SELECT 1 FROM public.family_access fa
    WHERE fa.owner_user_id = owner_uuid
    AND fa.family_user_id = authenticated_user_id()
    AND fa.is_active = true
    AND (fa.access_end_date IS NULL OR fa.access_end_date > now())
    AND (fa.access_permissions->>'can_manage_diary')::boolean = true
  );
$function$;

-- Centralized helper: returns true if the given permissions JSONB contains
-- at least one meaningful delegation permission. Used by has_profile_read_access
-- and get_accessible_users to avoid duplicating the permission key list.
CREATE OR REPLACE FUNCTION has_any_meaningful_permission(perms jsonb) RETURNS bool
LANGUAGE sql IMMUTABLE
AS $function$
  SELECT (
    (perms->>'can_manage_diary')::boolean = true OR
    (perms->>'can_manage_checkin')::boolean = true OR
    (perms->>'can_view_reports')::boolean = true OR
    (perms->>'can_manage_medications')::boolean = true OR
    (perms->>'can_manage_symptoms')::boolean = true
  );
$function$;

CREATE OR REPLACE FUNCTION has_profile_read_access(owner_uuid uuid) RETURNS bool
LANGUAGE sql STABLE
AS $function$
  -- Owner always has access. Family delegates require at least one meaningful permission
  -- (diary, checkin, medications, or reports) to read profile/layout/onboarding data.
  -- A bare family_access row with no permissions does not grant read access.
  SELECT authenticated_user_id() = owner_uuid OR EXISTS (
    SELECT 1 FROM public.family_access fa
    WHERE fa.owner_user_id = owner_uuid
    AND fa.family_user_id = authenticated_user_id()
    AND fa.is_active = true
    AND (fa.access_end_date IS NULL OR fa.access_end_date > now())
    AND has_any_meaningful_permission(fa.access_permissions)
  );
$function$;

CREATE OR REPLACE FUNCTION has_diary_read_access(owner_uuid uuid) RETURNS bool
LANGUAGE sql STABLE
AS $function$
  SELECT authenticated_user_id() = owner_uuid OR EXISTS (
    SELECT 1 FROM public.family_access fa
    WHERE fa.owner_user_id = owner_uuid
    AND fa.family_user_id = authenticated_user_id()
    AND fa.is_active = true
    AND (fa.access_end_date IS NULL OR fa.access_end_date > now())
    AND (
      (fa.access_permissions->>'can_manage_diary')::boolean = true OR
      (fa.access_permissions->>'can_view_reports')::boolean = true
    )
  );
$function$;

CREATE OR REPLACE FUNCTION has_checkin_read_access(owner_uuid uuid) RETURNS bool
LANGUAGE sql STABLE
AS $function$
  SELECT authenticated_user_id() = owner_uuid OR EXISTS (
    SELECT 1 FROM public.family_access fa
    WHERE fa.owner_user_id = owner_uuid
    AND fa.family_user_id = authenticated_user_id()
    AND fa.is_active = true
    AND (fa.access_end_date IS NULL OR fa.access_end_date > now())
    AND (
      (fa.access_permissions->>'can_manage_checkin')::boolean = true OR
      (fa.access_permissions->>'can_view_reports')::boolean = true
    )
  );
$function$;

CREATE OR REPLACE FUNCTION public.has_medication_access(owner_uuid uuid) RETURNS boolean
LANGUAGE sql STABLE
AS $$
  SELECT authenticated_user_id() = owner_uuid OR EXISTS (
    SELECT 1 FROM public.family_access fa
    WHERE fa.owner_user_id = owner_uuid
    AND fa.family_user_id = authenticated_user_id()
    AND fa.is_active = true
    AND (fa.access_end_date IS NULL OR fa.access_end_date > now())
    AND (fa.access_permissions->>'can_manage_medications')::boolean = true
  );
$$;

CREATE OR REPLACE FUNCTION public.has_medication_read_access(owner_uuid uuid) RETURNS boolean
LANGUAGE sql STABLE
AS $$
  SELECT authenticated_user_id() = owner_uuid OR EXISTS (
    SELECT 1 FROM public.family_access fa
    WHERE fa.owner_user_id = owner_uuid
    AND fa.family_user_id = authenticated_user_id()
    AND fa.is_active = true
    AND (fa.access_end_date IS NULL OR fa.access_end_date > now())
    AND (
      (fa.access_permissions->>'can_manage_medications')::boolean = true OR
      (fa.access_permissions->>'can_view_reports')::boolean = true
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.has_symptom_access(owner_uuid uuid) RETURNS boolean
LANGUAGE sql STABLE
AS $$
  SELECT authenticated_user_id() = owner_uuid OR EXISTS (
    SELECT 1 FROM public.family_access fa
    WHERE fa.owner_user_id = owner_uuid
    AND fa.family_user_id = authenticated_user_id()
    AND fa.is_active = true
    AND (fa.access_end_date IS NULL OR fa.access_end_date > now())
    AND (fa.access_permissions->>'can_manage_symptoms')::boolean = true
  );
$$;

CREATE OR REPLACE FUNCTION public.has_symptom_read_access(owner_uuid uuid) RETURNS boolean
LANGUAGE sql STABLE
AS $$
  SELECT authenticated_user_id() = owner_uuid OR EXISTS (
    SELECT 1 FROM public.family_access fa
    WHERE fa.owner_user_id = owner_uuid
    AND fa.family_user_id = authenticated_user_id()
    AND fa.is_active = true
    AND (fa.access_end_date IS NULL OR fa.access_end_date > now())
    AND (
      (fa.access_permissions->>'can_manage_symptoms')::boolean = true OR
      (fa.access_permissions->>'can_view_reports')::boolean = true
    )
  );
$$;

CREATE OR REPLACE FUNCTION has_library_access_with_public(owner_uuid uuid, is_shared bool, perms text[]) RETURNS bool
LANGUAGE sql STABLE
AS $function$
  SELECT authenticated_user_id() = owner_uuid 
      OR is_shared 
      OR EXISTS (
        SELECT 1 FROM public.family_access fa
        WHERE fa.owner_user_id = owner_uuid
        AND fa.family_user_id = authenticated_user_id()
        AND fa.is_active = true
        AND (fa.access_end_date IS NULL OR fa.access_end_date > now())
        AND (
          EXISTS (
            SELECT 1 FROM unnest(perms) p
            WHERE (fa.access_permissions ->> p)::boolean = true
            AND (
              p <> 'can_manage_diary'
              OR current_user_id() = owner_uuid
            )
          )
        )
      );
$function$;

DROP FUNCTION IF EXISTS public.set_app_context(UUID, UUID);
CREATE OR REPLACE FUNCTION public.set_app_context(p_user_id UUID, p_authenticated_user_id UUID)
RETURNS void AS $$
BEGIN
  -- app.user_id is used by RLS to determine whose data is being accessed
  PERFORM set_config('app.user_id', p_user_id::text, false);
  
  -- app.authenticated_user_id is the actual logged-in user
  PERFORM set_config('app.authenticated_user_id', p_authenticated_user_id::text, false);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP FUNCTION IF EXISTS public.can_access_user_data(UUID, TEXT, UUID);
CREATE OR REPLACE FUNCTION public.can_access_user_data(
    target_user_id UUID,
    permission_type TEXT,
    auth_user_id UUID
) RETURNS BOOLEAN AS $func$
BEGIN
  -- Self access
  IF target_user_id = auth_user_id THEN
    RETURN TRUE;
  END IF;

  -- Family access check
  RETURN EXISTS (
    SELECT 1
    FROM public.family_access fa
    WHERE fa.family_user_id = auth_user_id
      AND fa.owner_user_id = target_user_id
      AND fa.is_active = TRUE
      AND (fa.access_end_date IS NULL OR fa.access_end_date > NOW())
      AND (
        (fa.access_permissions->>permission_type)::BOOLEAN = TRUE
        OR
        -- Mapping for common permission names
        (permission_type = 'diary' AND (fa.access_permissions->>'can_manage_diary')::BOOLEAN = TRUE)
        OR
        (permission_type = 'checkin' AND (fa.access_permissions->>'can_manage_checkin')::BOOLEAN = TRUE)
        OR
        (permission_type = 'reports' AND (fa.access_permissions->>'can_view_reports')::BOOLEAN = TRUE)
        OR
        -- Inheritance: reports permission grants read access to others
        (permission_type IN ('calorie', 'diary', 'mood', 'sleep', 'exercise', 'water', 'checkin')
         AND (COALESCE((fa.access_permissions->>'reports')::BOOLEAN, FALSE)
              OR COALESCE((fa.access_permissions->>'can_view_reports')::BOOLEAN, FALSE)))
      )
  );
END;
$func$ LANGUAGE plpgsql STABLE;

-- Helper function to check if authenticated user is admin
CREATE OR REPLACE FUNCTION is_admin() RETURNS boolean
LANGUAGE sql STABLE
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public."user" u
    WHERE u.id = authenticated_user_id()
    AND u.role = 'admin'
  );
$function$;

-- Challenges: is the signed-in person (never a delegate acting for someone)
-- a member of the challenge? SECURITY DEFINER so the check does not recurse
-- through challenge_members' own policy.
CREATE OR REPLACE FUNCTION public.is_challenge_member(p_challenge_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.challenge_members m
    WHERE m.challenge_id = p_challenge_id
      AND m.user_id = authenticated_user_id()
  );
$function$;

-- Meal share links: the one live link whose code hashes to p_code_hash, for
-- the person opening it. SECURITY DEFINER because the row belongs to the
-- link's owner (owner-only policy); it answers only for an exact sha256 of a
-- 128-bit code, only while the link is live, and never returns the stored
-- (encrypted) code. The row is held FOR SHARE until the caller's transaction
-- ends, so a copy that read it finishes before the owner's stop or new link.
CREATE OR REPLACE FUNCTION public.meal_share_link_by_hash(p_code_hash text)
RETURNS TABLE (meal_id uuid, user_id uuid, snapshot jsonb, expires_at timestamptz)
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT l.meal_id, l.user_id, l.snapshot, l.expires_at
    FROM public.meal_share_links l
   WHERE l.code_hash = p_code_hash
     AND l.expires_at > NOW()
     FOR SHARE;
$function$;

-- Foods: which of these foods, all owned by the current profile, does another
-- account still use (a family member logged, planned or saved one in their
-- own account, or put it on an action tag)? merge_foods refuses to merge such
-- a food. SECURITY DEFINER because those rows are hidden by their owners'
-- policies; it only answers for the caller's own foods and returns ids only.
CREATE OR REPLACE FUNCTION public.foods_used_by_other_accounts(p_food_ids uuid[]) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT f.id FROM public.foods f
  WHERE f.id = ANY(p_food_ids)
    AND f.user_id = current_user_id()
    AND (
      EXISTS (SELECT 1 FROM public.food_entries e
               WHERE e.food_id = f.id AND e.user_id <> f.user_id)
      OR EXISTS (SELECT 1 FROM public.meal_foods mf
                   JOIN public.meals m ON m.id = mf.meal_id
                  WHERE mf.food_id = f.id AND m.user_id <> f.user_id)
      OR EXISTS (SELECT 1 FROM public.meal_plans p
                  WHERE p.food_id = f.id AND p.user_id <> f.user_id)
      OR EXISTS (SELECT 1 FROM public.meal_plan_template_assignments a
                   JOIN public.meal_plan_templates t ON t.id = a.template_id
                  WHERE a.food_id = f.id AND t.user_id <> f.user_id)
      OR EXISTS (SELECT 1 FROM public.recipe_food_mappings r
                  WHERE r.food_id = f.id AND r.user_id <> f.user_id)
      OR EXISTS (SELECT 1 FROM public.user_water_containers w
                  WHERE w.linked_food_id = f.id AND w.user_id <> f.user_id)
      OR EXISTS (SELECT 1 FROM public.food_favorites fav
                  WHERE fav.food_id = f.id AND fav.user_id <> f.user_id)
      OR EXISTS (SELECT 1 FROM public.shopping_list_items sl
                  WHERE sl.food_id = f.id AND sl.user_id <> f.user_id)
      OR EXISTS (SELECT 1 FROM public.action_tags tag
                  WHERE tag.action->>'type' = 'food'
                    AND lower(tag.action->>'food_id') = f.id::text
                    AND tag.user_id <> f.user_id)
    )
  ORDER BY f.id;
$function$;

-- Exercises: which of these exercises, all owned by the current profile, does
-- another account still use (a family member logged one in their own diary,
-- or put it in their own workout preset or plan)? merge_exercises refuses to
-- merge such an exercise. SECURITY DEFINER for the same reason as
-- foods_used_by_other_accounts; it only answers for the caller's own
-- exercises and returns ids only.
CREATE OR REPLACE FUNCTION public.exercises_used_by_other_accounts(p_exercise_ids uuid[]) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT x.id FROM public.exercises x
  WHERE x.id = ANY(p_exercise_ids)
    AND x.user_id = current_user_id()
    AND (
      EXISTS (SELECT 1 FROM public.exercise_entries e
               WHERE e.exercise_id = x.id AND e.user_id <> x.user_id)
      OR EXISTS (SELECT 1 FROM public.workout_preset_exercises wpe
                   JOIN public.workout_presets wp ON wp.id = wpe.workout_preset_id
                  WHERE wpe.exercise_id = x.id AND wp.user_id <> x.user_id)
      OR EXISTS (SELECT 1 FROM public.workout_plan_template_assignments a
                   JOIN public.workout_plan_templates t ON t.id = a.template_id
                  WHERE a.exercise_id = x.id AND t.user_id <> x.user_id)
      OR EXISTS (SELECT 1 FROM public.exercise_movement_guides g
                  WHERE g.exercise_id = x.id AND g.user_id <> x.user_id)
    )
  ORDER BY x.id;
$function$;

-- Step 4: Define generic policy creation functions.
CREATE OR REPLACE FUNCTION create_owner_policy(table_name text, id_column text DEFAULT 'user_id') RETURNS void
LANGUAGE plpgsql
AS $_$
BEGIN
  EXECUTE format('DROP POLICY IF EXISTS owner_policy ON public.%I;', table_name);
  EXECUTE format('DROP POLICY IF EXISTS owner_select_policy ON public.%I;', table_name);
  EXECUTE format('DROP POLICY IF EXISTS owner_modify_policy ON public.%I;', table_name);
  EXECUTE format('DROP POLICY IF EXISTS select_policy ON public.%I;', table_name);
  EXECUTE format('DROP POLICY IF EXISTS modify_policy ON public.%I;', table_name);

  EXECUTE format('
    CREATE POLICY owner_policy ON public.%I FOR ALL TO PUBLIC
    USING (%I = authenticated_user_id())
    WITH CHECK (%I = authenticated_user_id());
  ', table_name, id_column, id_column);
END;
$_$;

CREATE OR REPLACE FUNCTION create_shared_owner_policy(table_name text, id_column text DEFAULT 'user_id') RETURNS void
LANGUAGE plpgsql
AS $_$
BEGIN
  EXECUTE format('DROP POLICY IF EXISTS owner_policy ON public.%I;', table_name);
  EXECUTE format('DROP POLICY IF EXISTS owner_select_policy ON public.%I;', table_name);
  EXECUTE format('DROP POLICY IF EXISTS owner_modify_policy ON public.%I;', table_name);
  EXECUTE format('DROP POLICY IF EXISTS select_policy ON public.%I;', table_name);
  EXECUTE format('DROP POLICY IF EXISTS modify_policy ON public.%I;', table_name);

  EXECUTE format('
    CREATE POLICY select_policy ON public.%I FOR SELECT TO PUBLIC
    USING (%I = current_user_id());
  ', table_name, id_column);

  EXECUTE format('
    CREATE POLICY modify_policy ON public.%I FOR ALL TO PUBLIC
    USING (%I = authenticated_user_id())
    WITH CHECK (%I = authenticated_user_id());
  ', table_name, id_column, id_column);
END;
$_$;

CREATE OR REPLACE FUNCTION create_diary_policy(table_name text) RETURNS void
LANGUAGE plpgsql
AS $_$
BEGIN
  EXECUTE format('DROP POLICY IF EXISTS select_policy ON public.%I;', table_name);
  EXECUTE format('DROP POLICY IF EXISTS modify_policy ON public.%I;', table_name);

  EXECUTE format('
    CREATE POLICY select_policy ON public.%I FOR SELECT TO PUBLIC
    USING (has_diary_read_access(user_id));
    CREATE POLICY modify_policy ON public.%I FOR ALL TO PUBLIC
    USING (has_diary_access(user_id))
    WITH CHECK (has_diary_access(user_id));
  ', table_name, table_name);
END;
$_$;

CREATE OR REPLACE FUNCTION create_checkin_policy(table_name text) RETURNS void
LANGUAGE plpgsql
AS $_$
BEGIN
  EXECUTE format('DROP POLICY IF EXISTS select_policy ON public.%I;', table_name);
  EXECUTE format('DROP POLICY IF EXISTS modify_policy ON public.%I;', table_name);

  EXECUTE format('
    CREATE POLICY select_policy ON public.%I FOR SELECT TO PUBLIC
    USING (has_checkin_read_access(user_id));
    CREATE POLICY modify_policy ON public.%I FOR ALL TO PUBLIC
    USING (authenticated_user_id() = user_id OR has_family_access(user_id, ''can_manage_checkin''))
    WITH CHECK (authenticated_user_id() = user_id OR has_family_access(user_id, ''can_manage_checkin''));
  ', table_name, table_name);
END;
$_$;

CREATE OR REPLACE FUNCTION create_library_policy(table_name text, shared_column text, permissions text[]) RETURNS void
LANGUAGE plpgsql
AS $_$
DECLARE
  quoted_permissions text;
  shared_expression text;
BEGIN
  -- Quote each permission name to ensure valid ARRAY syntax
  SELECT array_to_string(ARRAY(
    SELECT quote_literal(p) FROM unnest(permissions) p
  ), ',') INTO quoted_permissions;

  -- Use boolean false if shared_column is 'false', otherwise treat as column name
  IF shared_column = 'false' THEN
    shared_expression := 'false';
  ELSE
    shared_expression := quote_ident(shared_column);
  END IF;
  
  EXECUTE format('
    CREATE POLICY select_policy ON public.%I FOR SELECT TO PUBLIC
    USING (has_library_access_with_public(user_id, %s, ARRAY[%s]));
    CREATE POLICY modify_policy ON public.%I FOR ALL TO PUBLIC
    USING (authenticated_user_id() = user_id)
    WITH CHECK (authenticated_user_id() = user_id);
  ', table_name, shared_expression, quoted_permissions, table_name);
END;
$_$;

CREATE OR REPLACE FUNCTION public.create_medication_policy(table_name text) RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  EXECUTE format('DROP POLICY IF EXISTS select_policy ON public.%I;', table_name);
  EXECUTE format('DROP POLICY IF EXISTS modify_policy ON public.%I;', table_name);

  EXECUTE format('
    CREATE POLICY select_policy ON public.%I FOR SELECT TO PUBLIC
    USING (has_medication_read_access(user_id));
    CREATE POLICY modify_policy ON public.%I FOR ALL TO PUBLIC
    USING (has_medication_access(user_id))
    WITH CHECK (has_medication_access(user_id));
  ', table_name, table_name);
END;
$$;

CREATE OR REPLACE FUNCTION public.create_symptom_policy(table_name text) RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  EXECUTE format('DROP POLICY IF EXISTS select_policy ON public.%I;', table_name);
  EXECUTE format('DROP POLICY IF EXISTS modify_policy ON public.%I;', table_name);

  EXECUTE format('
    CREATE POLICY select_policy ON public.%I FOR SELECT TO PUBLIC
    USING (has_symptom_read_access(user_id));
    CREATE POLICY modify_policy ON public.%I FOR ALL TO PUBLIC
    USING (has_symptom_access(user_id))
    WITH CHECK (has_symptom_access(user_id));
  ', table_name, table_name);
END;
$$;

-- Step 5: Apply policies to all tables.
-- Custom policy for ai_service_settings to support admin-global + user-owned settings.
-- This also protects supports_audio_input and voice-provider credentials: a
-- transcription request must resolve settings under the authenticated actor.
-- Drop ALL possible old policy names before recreating
DROP POLICY IF EXISTS owner_policy ON public.ai_service_settings;
DROP POLICY IF EXISTS select_policy ON public.ai_service_settings;
DROP POLICY IF EXISTS modify_policy ON public.ai_service_settings;
DROP POLICY IF EXISTS ai_service_settings_select_policy ON public.ai_service_settings;
DROP POLICY IF EXISTS ai_service_settings_insert_policy ON public.ai_service_settings;
DROP POLICY IF EXISTS ai_service_settings_update_policy ON public.ai_service_settings;
DROP POLICY IF EXISTS ai_service_settings_delete_policy ON public.ai_service_settings;
-- SELECT policy: All authenticated users can read public settings, users can read their own
CREATE POLICY ai_service_settings_select_policy ON public.ai_service_settings FOR SELECT TO PUBLIC
USING (
  (is_public = TRUE AND authenticated_user_id() IS NOT NULL) OR 
  (is_public = FALSE AND user_id = authenticated_user_id())
);
-- INSERT policy: Users can create their own settings, admins can create public settings
CREATE POLICY ai_service_settings_insert_policy ON public.ai_service_settings FOR INSERT TO PUBLIC
WITH CHECK (
  (is_public = FALSE AND user_id = authenticated_user_id()) OR
  (is_public = TRUE AND is_admin())
);
-- UPDATE policy: Users can update their own settings, admins can update public settings
CREATE POLICY ai_service_settings_update_policy ON public.ai_service_settings FOR UPDATE TO PUBLIC
USING (
  (is_public = FALSE AND user_id = authenticated_user_id()) OR
  (is_public = TRUE AND is_admin())
)
WITH CHECK (
  (is_public = FALSE AND user_id = authenticated_user_id()) OR
  (is_public = TRUE AND is_admin())
);
-- DELETE policy: Users can delete their own settings, admins can delete public settings
CREATE POLICY ai_service_settings_delete_policy ON public.ai_service_settings FOR DELETE TO PUBLIC
USING (
  (is_public = FALSE AND user_id = authenticated_user_id()) OR
  (is_public = TRUE AND is_admin())
);

-- Owner-only access tables
-- Tier 1: Strictly Private (no delegation allowed)
SELECT create_owner_policy('api_key', 'reference_id');
SELECT create_owner_policy('user_oidc_links');
SELECT create_owner_policy('sparky_chat_history');
SELECT create_owner_policy('sparky_chats');
SELECT create_owner_policy('food_assistant_preferences');
SELECT create_owner_policy('food_assistant_tasks');
SELECT create_owner_policy('food_assistant_operations');
SELECT create_owner_policy('coach_profile');
SELECT create_owner_policy('user_coaches');
SELECT create_owner_policy('coach_nudges');

-- Fixed mornings are private and cannot be updated. The owner can purge
-- imported data by source. Account deletion cascades through the foreign key.
CREATE POLICY owner_select_policy ON public.recovery_v4_morning_snapshots FOR SELECT TO PUBLIC
USING (user_id = authenticated_user_id() AND user_id = current_user_id());
CREATE POLICY owner_insert_policy ON public.recovery_v4_morning_snapshots FOR INSERT TO PUBLIC
WITH CHECK (user_id = authenticated_user_id() AND user_id = current_user_id());
CREATE POLICY owner_delete_policy ON public.recovery_v4_morning_snapshots FOR DELETE TO PUBLIC
USING (user_id = authenticated_user_id() AND user_id = current_user_id());

-- Profiles: delegates can read (with any meaningful permission) but only owner can write.
-- Delegates do not need to modify another user's profile to manage their diary.
CREATE POLICY select_policy ON public.profiles FOR SELECT TO PUBLIC USING (has_profile_read_access(id));
CREATE POLICY modify_policy ON public.profiles FOR ALL TO PUBLIC USING (authenticated_user_id() = id) WITH CHECK (authenticated_user_id() = id);

-- max_heart_rate, resting_heart_rate, hr_zone_method, hr_zone_custom_floors and
-- hr_zone_display_count
-- (heart rate zones) also follow these policies: only the owner writes them.
-- Delegates can read the row, but the /api/v2/heart-rate-zones route is
-- owner-only and refuses a delegated context for reads as well.
-- voice_input_enabled and active_voice_ai_service_id follow these existing
-- owner-write/delegate-read preference policies. Reading
-- a provider selection does not grant access to its private ai_service_settings row.
-- Weekly weight goals are ordinary calculation preferences on this row: the
-- existing profile-read and owner-write policies cover them without new grants.
-- adaptive_activity_separate inherits the existing preference read/write rules.
-- adjust_macros_with_exercise uses the same owner-write, delegate-read rules.
-- calorie_cycling_mode and calorie_cycling_offsets inherit the existing preference read/write rules.
-- use_move_ring_active_calories inherits the existing preference read/write rules.
-- default_temperature_unit inherits the existing preference read/write rules.
-- running_critical_power_watts inherits the existing preference read/write rules.
-- cycling_ftp_watts inherits the existing preference read/write rules.
-- oral_care_daily_target and oral_care_target_seconds inherit the existing preference read/write rules.
-- bac_distribution_formula, bac_elimination_rate and bac_display_unit inherit the existing preference read/write rules.
-- feature_choices (optional features per platform, #3487) inherits the existing preference read/write rules.
CREATE POLICY select_policy ON public.user_preferences FOR SELECT TO PUBLIC USING (has_profile_read_access(user_id));
CREATE POLICY modify_policy ON public.user_preferences FOR ALL TO PUBLIC
USING (authenticated_user_id() = user_id)
WITH CHECK (authenticated_user_id() = user_id);
-- The calorie and percentage-macro settings each past day used (#1795), written by a trigger when
-- user_preferences changes, so they follow the same owner-write/delegate-read rules.
CREATE POLICY select_policy ON public.user_calorie_rule_history FOR SELECT TO PUBLIC USING (has_profile_read_access(user_id));
CREATE POLICY modify_policy ON public.user_calorie_rule_history FOR ALL TO PUBLIC
USING (authenticated_user_id() = user_id)
WITH CHECK (authenticated_user_id() = user_id);

SELECT create_diary_policy('user_goals');
SELECT create_diary_policy('weekly_goal_plans');
-- user_water_containers now references foods / food_variants / meal_types
-- (linked_food_id, linked_variant_id, linked_meal_type_id -- #2115). No
-- policy change needed: both sides are diary-scoped -- this table is
-- create_diary_policy, and foods below is create_library_policy with
-- can_manage_diary in its permission array, so a delegate with can_manage_diary
-- already has full access to both.
SELECT create_diary_policy('user_water_containers');
SELECT create_diary_policy('user_custom_nutrients');
SELECT create_diary_policy('user_nutrient_goal_preferences');
SELECT create_diary_policy('user_allergen_preferences');
-- Starred foods/meals follow the diary context: the favorites routes are mounted
-- behind checkPermissionMiddleware('diary'), and the food-search screen a delegate
-- sees is already scoped to the user they are acting for (recent/frequent entries
-- included). An owner-only policy here would authorize the delegate at the route
-- layer and then hide every row at the RLS layer.
SELECT create_diary_policy('food_favorites');

-- Nutrient display preferences: delegates can read but only owner can rearrange their own columns.
CREATE POLICY select_policy ON public.user_nutrient_display_preferences FOR SELECT TO PUBLIC USING (has_profile_read_access(user_id));
CREATE POLICY modify_policy ON public.user_nutrient_display_preferences FOR ALL TO PUBLIC
USING (authenticated_user_id() = user_id)
WITH CHECK (authenticated_user_id() = user_id);

-- Dashboard layouts: delegates can read but only owner can rearrange their own dashboard.
CREATE POLICY select_policy ON public.user_dashboard_layouts FOR SELECT TO PUBLIC USING (has_profile_read_access(user_id));
CREATE POLICY modify_policy ON public.user_dashboard_layouts FOR ALL TO PUBLIC
USING (authenticated_user_id() = user_id)
WITH CHECK (authenticated_user_id() = user_id);
SELECT create_diary_policy('goal_presets');
SELECT create_diary_policy('meal_plans');
SELECT create_checkin_policy('mood_entries');

-- Admin Activity Logs: Only the admin who performed the action or other admins can view
CREATE POLICY admin_only_select ON public.admin_activity_logs FOR SELECT TO PUBLIC
USING (admin_user_id = current_user_id() OR is_admin());
CREATE POLICY admin_only_insert ON public.admin_activity_logs FOR INSERT TO PUBLIC
WITH CHECK (admin_user_id = current_user_id() AND is_admin());

-- Diary access tables
SELECT create_checkin_policy('check_in_measurements');
SELECT create_checkin_policy('check_in_measurement_sources');
-- Sources available to rank: only the owner ranks them, so only the owner reads
-- them. A synced body measurement (check-in) and a synced Active Calories total
-- (diary) both add to it, so a delegate who may write either may add a source.
CREATE POLICY select_policy ON public.measurement_sources_seen FOR SELECT TO PUBLIC
USING (authenticated_user_id() = user_id);
CREATE POLICY insert_policy ON public.measurement_sources_seen FOR INSERT TO PUBLIC
WITH CHECK (has_diary_access(user_id) OR has_family_access(user_id, 'can_manage_checkin'));
SELECT create_checkin_policy('check_in_photos');
-- Custom categories/measurements are surfaced through the check-in feature and
-- every /measurements route is guarded by checkPermissionMiddleware('checkin'),
-- so their RLS must use the check-in policy. The previous diary policy required
-- can_manage_diary to write, which blocked check-in delegates (e.g. the GLP-1
-- daily check-in) from saving even though the route allowed them.
--
-- Synced reproductive categories (menstruation_flow, menstruation_period,
-- ovulation_test, cervical_mucus, intermenstrual_bleeding) belong to the
-- Cycle & Pregnancy hub (Tier 1 — owner-only) and are never shared or
-- delegated, matching symptom_entries (source = 'cycle').
CREATE OR REPLACE FUNCTION is_owner_only_custom_category(category_uuid uuid) RETURNS bool
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $function$
  -- Fail closed (true) if the category row is missing so orphaned measurements
  -- remain owner-only rather than becoming visible to delegates.
  SELECT COALESCE(
    (
      SELECT c.name IN (
        'menstruation_flow',
        'menstruation_period',
        'ovulation_test',
        'cervical_mucus',
        'intermenstrual_bleeding'
      )
      FROM public.custom_categories c
      WHERE c.id = category_uuid
    ),
    true
  );
$function$;

SELECT create_checkin_policy('custom_categories');
DROP POLICY IF EXISTS select_policy ON public.custom_categories;
DROP POLICY IF EXISTS modify_policy ON public.custom_categories;
CREATE POLICY select_policy ON public.custom_categories FOR SELECT TO PUBLIC
USING (
  has_checkin_read_access(user_id)
  AND (
    name NOT IN (
      'menstruation_flow',
      'menstruation_period',
      'ovulation_test',
      'cervical_mucus',
      'intermenstrual_bleeding'
    )
    OR authenticated_user_id() = user_id
  )
);
CREATE POLICY modify_policy ON public.custom_categories FOR ALL TO PUBLIC
USING (
  (authenticated_user_id() = user_id OR has_family_access(user_id, 'can_manage_checkin'))
  AND (
    name NOT IN (
      'menstruation_flow',
      'menstruation_period',
      'ovulation_test',
      'cervical_mucus',
      'intermenstrual_bleeding'
    )
    OR authenticated_user_id() = user_id
  )
)
WITH CHECK (
  (authenticated_user_id() = user_id OR has_family_access(user_id, 'can_manage_checkin'))
  AND (
    name NOT IN (
      'menstruation_flow',
      'menstruation_period',
      'ovulation_test',
      'cervical_mucus',
      'intermenstrual_bleeding'
    )
    OR authenticated_user_id() = user_id
  )
);

SELECT create_checkin_policy('custom_measurements');
DROP POLICY IF EXISTS select_policy ON public.custom_measurements;
DROP POLICY IF EXISTS modify_policy ON public.custom_measurements;
CREATE POLICY select_policy ON public.custom_measurements FOR SELECT TO PUBLIC
USING (
  has_checkin_read_access(user_id)
  AND (
    authenticated_user_id() = user_id
    OR NOT is_owner_only_custom_category(category_id)
  )
);
CREATE POLICY modify_policy ON public.custom_measurements FOR ALL TO PUBLIC
USING (
  (authenticated_user_id() = user_id OR has_family_access(user_id, 'can_manage_checkin'))
  AND (
    authenticated_user_id() = user_id
    OR NOT is_owner_only_custom_category(category_id)
  )
)
WITH CHECK (
  (authenticated_user_id() = user_id OR has_family_access(user_id, 'can_manage_checkin'))
  AND (
    authenticated_user_id() = user_id
    OR NOT is_owner_only_custom_category(category_id)
  )
);
SELECT create_diary_policy('exercise_entries');
SELECT create_diary_policy('workout_link_memories');
-- Running shoes belong to the exercise diary, so diary delegates manage them.
SELECT create_diary_policy('shoes');
-- Bikes and their components are the same kind of equipment: diary delegates manage them.
SELECT create_diary_policy('bikes');
SELECT create_diary_policy('bike_components');
-- Plate inventories are the person's own gear: owner-only, no delegates.
SELECT create_owner_policy('plate_inventories');
SELECT create_owner_policy('plate_bars');
-- Gym machines (#3990) are exercise gear like shoes: diary delegates manage
-- them, report viewers read them.
SELECT create_diary_policy('gym_machines');
-- Which bar or plate-loaded machine a person uses for an exercise: their own
-- plate calculator setting, owner-only like the plate inventory.
SELECT create_owner_policy('exercise_equipment_links');
-- Saved report definitions are the person's own: owner-only, no delegates.
SELECT create_owner_policy('custom_reports');
SELECT create_owner_policy('user_webhooks');
SELECT create_owner_policy('lab_report_scan_jobs');
-- Bulk food source sync jobs belong to the person who started them: owner-only.
SELECT create_owner_policy('food_source_sync_jobs');
SELECT create_owner_policy('food_source_sync_job_items');
-- NFC tag actions can span diary, check-in and medication data, so they are
-- owner-only: a delegate must not define an action that logs on the owner's behalf.
SELECT create_owner_policy('action_tags');
SELECT create_owner_policy('shopping_list_items');
SELECT create_owner_policy('daily_walking_loads');
-- Injuries and pain ratings are sensitive health notes: owner-only.
SELECT create_owner_policy('injuries');
SELECT create_owner_policy('injury_checkins');
-- A live location: owner-only. Someone with the link has no account; the public
-- route finds the row by the link's hash on the system client.
SELECT create_owner_policy('live_shares');
-- The admin AI tools run SQL as this role, always in a read-only transaction.
-- Nothing else reads this table that way, so no AI ever sees a link or position.
DROP POLICY IF EXISTS live_shares_no_read_only_policy ON public.live_shares;
CREATE POLICY live_shares_no_read_only_policy ON public.live_shares
AS RESTRICTIVE FOR ALL TO PUBLIC
USING (current_setting('transaction_read_only') = 'off');
-- Movement guides describe the person's own body (#2758): owner-only.
SELECT create_owner_policy('exercise_movement_guides');
-- Meal share links: owner-only. Opening a link is done by the server, which
-- reads the one row whose code hash matches and copies its snapshot into the
-- opener's own library under their own context.
SELECT create_owner_policy('meal_share_links');
-- Which copy a person got from a link: their own rows only.
SELECT create_owner_policy('meal_share_redemptions');
-- Custom policy for exercise_entries to allow access if linked to an owned exercise_preset_entry
CREATE POLICY select_exercise_preset_entry_linked_policy ON public.exercise_entries FOR SELECT TO PUBLIC
USING (
  exercise_preset_entry_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.exercise_preset_entries epe
    WHERE epe.id = exercise_entries.exercise_preset_entry_id AND has_diary_read_access(epe.user_id)
  )
);
-- The modify policy for exercise_entries is already handled by create_diary_policy('exercise_entries')

-- Provider session identities (including Hevy source_id) use the same diary
-- owner/delegate policy; a provider ID never grants access to another owner.
SELECT create_diary_policy('exercise_preset_entries');

-- Workout feedback (#1560) follows the diary rows it describes: readable by
-- the owner and diary/report delegates, writable by the owner and
-- can_manage_diary delegates. WITH CHECK also pins the referenced
-- session/exercise to the same owner, so a row can never attach feedback to
-- someone else's workout.
CREATE POLICY select_policy ON public.workout_feedback FOR SELECT TO PUBLIC
USING (has_diary_read_access(user_id));
CREATE POLICY modify_policy ON public.workout_feedback FOR ALL TO PUBLIC
USING (has_diary_access(user_id))
WITH CHECK (
  has_diary_access(user_id) AND (
    (exercise_preset_entry_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.exercise_preset_entries epe
      WHERE epe.id = workout_feedback.exercise_preset_entry_id
        AND epe.user_id = workout_feedback.user_id
    ))
    OR
    (exercise_entry_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.exercise_entries ee
      WHERE ee.id = workout_feedback.exercise_entry_id
        AND ee.user_id = workout_feedback.user_id
    ))
  )
);
SELECT create_diary_policy('food_entry_meals');
SELECT create_diary_policy('meal_copy_operations');
SELECT create_checkin_policy('sleep_entries');
SELECT create_checkin_policy('sleep_entry_stages');
SELECT create_diary_policy('water_intake');
SELECT create_diary_policy('water_intake_entries');
-- Daily completeness markers (#2503) follow diary access.
SELECT create_diary_policy('daily_completeness_status');
-- Journal notes, pictures, and reflection prompts (#4033) are personal:
-- owner-only, never delegated, even with Manage Diary or View Reports.
SELECT create_owner_policy('journal_entries');
SELECT create_owner_policy('journal_entry_photos');
SELECT create_owner_policy('journal_user_settings');

-- Admin-only instance-wide custom food source config (#2455). No user row is
-- exposed to non-admins; only the owner pool and admins may read or change it.
DROP POLICY IF EXISTS admin_only_select ON public.custom_food_source_config;
DROP POLICY IF EXISTS admin_only_modify ON public.custom_food_source_config;
CREATE POLICY admin_only_select ON public.custom_food_source_config FOR SELECT TO PUBLIC
USING (is_admin());
CREATE POLICY admin_only_modify ON public.custom_food_source_config FOR ALL TO PUBLIC
USING (is_admin())
WITH CHECK (is_admin());

-- Library access tables
SELECT create_library_policy('exercises', 'shared_with_public', ARRAY['can_view_exercise_library', 'can_manage_diary']);
SELECT create_library_policy('foods', 'shared_with_public', ARRAY['can_view_food_library', 'can_manage_diary']);
SELECT create_library_policy('meals', 'is_public', ARRAY['can_view_food_library', 'can_manage_diary']);
SELECT create_library_policy('meal_plan_templates', 'false', ARRAY['can_view_food_library']);
SELECT create_library_policy('workout_plan_templates', 'false', ARRAY['can_view_exercise_library']);
SELECT create_library_policy('workout_presets', 'is_public', ARRAY['can_view_exercise_library','can_manage_diary']);

-- Medication & GLP-1 tracker (see migration 20260624000000_add_medication_glp1_schema.sql).
-- These tables are managed by create_medication_policy at the bottom of this file (Tier 3).
-- Do NOT apply create_library_policy or create_diary_policy to medication tables.
SELECT create_owner_policy('user_medication_display_preferences');
SELECT create_owner_policy('openfoodfacts_sync_queue');

-- Cycle & Pregnancy hub (see migration 20260702180000_add_cycle_tracking_schema.sql).
-- Tier 1 — owner-only. Deliberately stricter than medications: this reproductive
-- health data is NEVER shared or delegated in v1 (no family/caregiver access).
SELECT create_owner_policy('cycle_settings');
SELECT create_owner_policy('cycle_daily_entries');
SELECT create_owner_policy('cycles');
SELECT create_owner_policy('user_cycle_display_preferences');
SELECT create_owner_policy('cycle_test_entries');

-- Pregnancy mode (see migration 20260702200000_add_pregnancy_schema.sql). Tier 1
-- owner-only. health_appointments is generic but still owner-only in v1.
SELECT create_owner_policy('pregnancies');
SELECT create_owner_policy('pregnancy_kick_sessions');
SELECT create_owner_policy('pregnancy_contractions');
SELECT create_owner_policy('pregnancy_photos');
SELECT create_owner_policy('pregnancy_checklist_state');
SELECT create_owner_policy('health_appointments');
SELECT create_owner_policy('run_programs');
SELECT create_owner_policy('run_goals');
SELECT create_owner_policy('races');
SELECT create_owner_policy('training_blocks');
SELECT create_owner_policy('training_breaks');
SELECT create_owner_policy('custom_run_programs');
-- Running fitness tests (5K, 30-minute run, Cooper) and the paces they gave: personal training data, owner-only.
SELECT create_owner_policy('fitness_tests');
-- Lines of the activity map show where someone lives, so unlike the tracks they come from they are never delegated.
SELECT create_owner_policy('exercise_entry_map_lines');
-- Recipe integration provenance and source-food mappings are never delegated.
SELECT create_owner_policy('recipe_imports');
SELECT create_owner_policy('recipe_food_mappings');
SELECT create_owner_policy('routes');
-- Intervals.icu nutrition push log: owner-only, never shared.
SELECT create_owner_policy('intervals_nutrition_pushes');
-- Garmin weight push log: owner-only, never shared.
SELECT create_owner_policy('garmin_weight_pushes');
-- Garmin water push log: owner-only, never shared.
SELECT create_owner_policy('garmin_water_pushes');
-- Exercises sent to Garmin under each Garmin code: owner-only, never shared.
SELECT create_owner_policy('garmin_exercise_links');

-- User-defined mood tags. Mood is check-in data (mood_entries uses the check-in
-- policy), and custom check-in definitions like custom_categories are shared with
-- check-in delegates — so custom moods follow the same check-in policy for
-- consistency (a delegate managing the owner's check-in sees the owner's moods).
SELECT create_checkin_policy('user_custom_moods');
SELECT create_checkin_policy('mindfulness_sessions');
SELECT create_checkin_policy('breathing_patterns');
-- Oral care (brushing, flossing, ...) is check-in data like mindfulness (#1862).
SELECT create_checkin_policy('oral_care_sessions');
-- Lab results are check-in data. Built-in markers live in @workspace/shared; only a
-- user's own markers and their results are stored, both under the check-in policy.
SELECT create_checkin_policy('lab_markers');
SELECT create_checkin_policy('lab_marker_aliases');
SELECT create_checkin_policy('lab_marker_names');
SELECT create_checkin_policy('lab_results');
SELECT create_checkin_policy('lab_reports');
-- Immunization records (#2765) are check-in data like lab results.
SELECT create_checkin_policy('immunizations');

-- Mood display preferences: personal picker config, owner-only.
SELECT create_owner_policy('user_mood_display_preferences');

-- Fasting preferences: personal targets and auto-calculation config, owner-only.
SELECT create_owner_policy('user_fasting_preferences');


-- Custom policies for special cases
CREATE POLICY select_policy ON public.exercise_entry_sets FOR SELECT TO PUBLIC
USING (EXISTS (SELECT 1 FROM public.exercise_entries ee WHERE ee.id = exercise_entry_sets.exercise_entry_id AND has_diary_read_access(ee.user_id)));
CREATE POLICY modify_policy ON public.exercise_entry_sets FOR ALL TO PUBLIC
USING (EXISTS (SELECT 1 FROM public.exercise_entries ee WHERE ee.id = exercise_entry_sets.exercise_entry_id AND has_diary_access(ee.user_id)))
WITH CHECK (EXISTS (SELECT 1 FROM public.exercise_entries ee WHERE ee.id = exercise_entry_sets.exercise_entry_id AND has_diary_access(ee.user_id)));

SELECT create_diary_policy('exercise_entry_laps');
SELECT create_diary_policy('exercise_entry_gps_points');
SELECT create_diary_policy('exercise_entry_distance_series');
SELECT create_diary_policy('exercise_entry_edits');
SELECT create_diary_policy('exercise_entry_hr_zones');

SELECT create_checkin_policy('health_metric_samples');
SELECT create_checkin_policy('vitals_entries');
SELECT create_checkin_policy('daily_health_metrics');

-- Provider configs: admin-global (is_public) OR own OR family delegation
-- Drop any old policy names first (idempotent)
DROP POLICY IF EXISTS select_policy ON public.external_data_providers;
DROP POLICY IF EXISTS modify_policy ON public.external_data_providers;
DROP POLICY IF EXISTS insert_policy ON public.external_data_providers;
DROP POLICY IF EXISTS update_policy ON public.external_data_providers;
DROP POLICY IF EXISTS delete_policy ON public.external_data_providers;

-- SELECT: admin-global (authenticated users), own, or explicit family delegation
CREATE POLICY select_policy ON public.external_data_providers FOR SELECT TO PUBLIC
USING (
  -- Admin-created global providers: all authenticated users can see them if active
  (is_public = TRUE AND is_active = TRUE AND authenticated_user_id() IS NOT NULL)
  -- Owner always sees their own providers
  OR (is_public = FALSE AND authenticated_user_id() = user_id)
  OR (
    -- Explicit family delegation: share_external_providers permission, non-strictly-private only, must be active
    is_public = FALSE AND is_active = TRUE AND has_family_access(user_id, 'share_external_providers') AND EXISTS (
      SELECT 1 FROM public.external_provider_types ept
      WHERE ept.id = external_data_providers.provider_type
      AND ept.is_strictly_private = FALSE
    )
  )
);

-- INSERT: users create their own (is_public=FALSE), admins create global (is_public=TRUE)
CREATE POLICY insert_policy ON public.external_data_providers FOR INSERT TO PUBLIC
WITH CHECK (
  (is_public = FALSE AND user_id = authenticated_user_id()) OR
  (is_public = TRUE AND is_admin())
);

-- UPDATE: users update own, admins update global
CREATE POLICY update_policy ON public.external_data_providers FOR UPDATE TO PUBLIC
USING (
  (is_public = FALSE AND user_id = authenticated_user_id()) OR
  (is_public = TRUE AND is_admin())
)
WITH CHECK (
  (is_public = FALSE AND user_id = authenticated_user_id()) OR
  (is_public = TRUE AND is_admin())
);

-- DELETE: users delete own, admins delete global
CREATE POLICY delete_policy ON public.external_data_providers FOR DELETE TO PUBLIC
USING (
  (is_public = FALSE AND user_id = authenticated_user_id()) OR
  (is_public = TRUE AND is_admin())
);


CREATE POLICY select_policy ON public.family_access FOR SELECT TO PUBLIC
USING (authenticated_user_id() = owner_user_id OR authenticated_user_id() = family_user_id);
-- Parent links are written only by the server. A child under 18 cannot start or
-- widen a share; they can switch one off or delete it.
CREATE POLICY insert_policy ON public.family_access FOR INSERT TO PUBLIC
WITH CHECK (
  authenticated_user_id() = owner_user_id
  AND NOT is_parent_link
  AND NOT is_restricted_child(owner_user_id)
);
CREATE POLICY update_policy ON public.family_access FOR UPDATE TO PUBLIC
USING (authenticated_user_id() = owner_user_id AND NOT is_parent_link)
WITH CHECK (
  authenticated_user_id() = owner_user_id
  AND NOT is_parent_link
  AND (NOT is_active OR NOT is_restricted_child(owner_user_id))
);
CREATE POLICY delete_policy ON public.family_access FOR DELETE TO PUBLIC
USING (authenticated_user_id() = owner_user_id AND NOT is_parent_link);

-- Account management (#3006): read your own rows. Every write goes through the
-- server after its own checks, so there is no write policy.
CREATE POLICY admin_only_select ON public.account_invites FOR SELECT TO PUBLIC
USING (is_admin());
CREATE POLICY select_policy ON public.child_accounts FOR SELECT TO PUBLIC
USING (authenticated_user_id() = child_user_id);
CREATE POLICY select_policy ON public.child_account_parents FOR SELECT TO PUBLIC
USING (authenticated_user_id() = child_user_id OR authenticated_user_id() = parent_user_id);
CREATE POLICY select_policy ON public.account_recovery_codes FOR SELECT TO PUBLIC
USING (authenticated_user_id() = user_id);
CREATE POLICY select_policy ON public.account_recovery_contacts FOR SELECT TO PUBLIC
USING (authenticated_user_id() = user_id OR authenticated_user_id() = contact_user_id);
CREATE POLICY select_policy ON public.account_recovery_requests FOR SELECT TO PUBLIC
USING (authenticated_user_id() = user_id OR authenticated_user_id() = contact_user_id);
CREATE POLICY select_policy ON public.account_security_events FOR SELECT TO PUBLIC
USING (authenticated_user_id() = user_id);

CREATE POLICY select_policy ON public.food_entries FOR SELECT TO PUBLIC
USING (has_diary_read_access(user_id));
CREATE POLICY insert_policy ON public.food_entries FOR INSERT TO PUBLIC
WITH CHECK (
  has_diary_access(user_id) AND (
    (food_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.foods f WHERE f.id = food_entries.food_id)) OR
    (meal_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.meals m WHERE m.id = food_entries.meal_id)) OR
    (food_id IS NULL AND meal_id IS NULL AND variant_id IS NULL)
  )
);
CREATE POLICY update_policy ON public.food_entries FOR UPDATE TO PUBLIC
USING (has_diary_access(user_id))
WITH CHECK (has_diary_access(user_id));
CREATE POLICY delete_policy ON public.food_entries FOR DELETE TO PUBLIC
USING (has_diary_access(user_id));

CREATE POLICY select_policy ON public.food_variants FOR SELECT TO PUBLIC
USING (
  EXISTS (
    SELECT 1 FROM public.foods f
    WHERE f.id = food_variants.food_id
      AND has_library_access_with_public(f.user_id, f.shared_with_public, ARRAY['can_view_food_library', 'can_manage_diary'])
  )
);
-- Food variants are library data: only the owner of the parent food may write
-- them. Delegates (even can_manage_diary) get read-only access via select_policy
-- so they can pick serving sizes while logging, but cannot mutate the library.
CREATE POLICY modify_policy ON public.food_variants FOR ALL TO PUBLIC
USING (
  EXISTS (
    SELECT 1 FROM public.foods f
    WHERE f.id = food_variants.food_id
      AND authenticated_user_id() = f.user_id
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.foods f
    WHERE f.id = food_variants.food_id
      AND authenticated_user_id() = f.user_id
  )
);

-- meal_foods is polymorphic: a row references either a food (item_type='food')
-- or another meal (item_type='meal', a reusable sub-meal). Read access follows
-- the parent meal. Write access requires the caller owns the parent meal AND the
-- referenced ingredient is accessible to them: a food they can view, or a child
-- meal they have library access to (prevents linking a meal you cannot see).
CREATE POLICY select_policy ON public.meal_foods FOR SELECT TO PUBLIC
USING (EXISTS (SELECT 1 FROM public.meals m WHERE m.id = meal_foods.meal_id AND has_library_access_with_public(m.user_id, m.is_public, ARRAY['can_view_food_library', 'can_manage_diary'])));
CREATE POLICY modify_policy ON public.meal_foods FOR ALL TO PUBLIC
USING (
  EXISTS (SELECT 1 FROM public.meals m WHERE m.id = meal_foods.meal_id AND authenticated_user_id() = m.user_id)
)
WITH CHECK (
  EXISTS (SELECT 1 FROM public.meals m WHERE m.id = meal_foods.meal_id AND authenticated_user_id() = m.user_id)
  AND (
    (meal_foods.food_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.foods f WHERE f.id = meal_foods.food_id))
    OR
    (meal_foods.child_meal_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.meals cm WHERE cm.id = meal_foods.child_meal_id AND has_library_access_with_public(cm.user_id, cm.is_public, ARRAY['can_view_food_library', 'can_manage_diary'])))
  )
);

CREATE POLICY owner_policy ON public.meal_plan_template_assignments FOR ALL TO PUBLIC
USING (EXISTS (SELECT 1 FROM public.meal_plan_templates mpt WHERE mpt.id = meal_plan_template_assignments.template_id AND has_diary_access(mpt.user_id)) AND
       (((item_type = 'food') AND EXISTS (SELECT 1 FROM public.foods f WHERE f.id = meal_plan_template_assignments.food_id)) OR
        ((item_type = 'meal') AND EXISTS (SELECT 1 FROM public.meals m WHERE m.id = meal_plan_template_assignments.meal_id))))
WITH CHECK (EXISTS (SELECT 1 FROM public.meal_plan_templates mpt WHERE mpt.id = meal_plan_template_assignments.template_id AND has_diary_access(mpt.user_id)) AND
           (((item_type = 'food') AND EXISTS (SELECT 1 FROM public.foods f WHERE f.id = meal_plan_template_assignments.food_id)) OR
            ((item_type = 'meal') AND EXISTS (SELECT 1 FROM public.meals m WHERE m.id = meal_plan_template_assignments.meal_id))));

CREATE POLICY owner_policy ON public.workout_plan_assignment_sets FOR ALL TO PUBLIC
USING (EXISTS (SELECT 1 FROM public.workout_plan_template_assignments wpta WHERE wpta.id = workout_plan_assignment_sets.assignment_id))
WITH CHECK (EXISTS (SELECT 1 FROM public.workout_plan_template_assignments wpta WHERE wpta.id = workout_plan_assignment_sets.assignment_id));

CREATE POLICY owner_policy ON public.workout_plan_template_assignments FOR ALL TO PUBLIC
USING (EXISTS (SELECT 1 FROM public.workout_plan_templates wpt WHERE wpt.id = workout_plan_template_assignments.template_id AND has_diary_access(wpt.user_id)))
WITH CHECK (EXISTS (SELECT 1 FROM public.workout_plan_templates wpt WHERE wpt.id = workout_plan_template_assignments.template_id AND has_diary_access(wpt.user_id)));

CREATE POLICY select_policy ON public.workout_preset_exercise_sets FOR SELECT TO PUBLIC
USING (EXISTS (SELECT 1 FROM public.workout_preset_exercises wpe WHERE wpe.id = workout_preset_exercise_sets.workout_preset_exercise_id));
CREATE POLICY modify_policy ON public.workout_preset_exercise_sets FOR ALL TO PUBLIC
USING (EXISTS (
  SELECT 1 FROM public.workout_preset_exercises wpe
  JOIN public.workout_presets wp ON wp.id = wpe.workout_preset_id
  WHERE wpe.id = workout_preset_exercise_sets.workout_preset_exercise_id
    AND authenticated_user_id() = wp.user_id
))
WITH CHECK (EXISTS (
  SELECT 1 FROM public.workout_preset_exercises wpe
  JOIN public.workout_presets wp ON wp.id = wpe.workout_preset_id
  WHERE wpe.id = workout_preset_exercise_sets.workout_preset_exercise_id
    AND authenticated_user_id() = wp.user_id
));

CREATE POLICY select_policy ON public.workout_preset_exercises FOR SELECT TO PUBLIC
USING (EXISTS (SELECT 1 FROM public.workout_presets wp WHERE wp.id = workout_preset_exercises.workout_preset_id));
CREATE POLICY modify_policy ON public.workout_preset_exercises FOR ALL TO PUBLIC
USING (EXISTS (
  SELECT 1 FROM public.workout_presets wp
  WHERE wp.id = workout_preset_exercises.workout_preset_id
    AND authenticated_user_id() = wp.user_id
))
WITH CHECK (EXISTS (
  SELECT 1 FROM public.workout_presets wp
  WHERE wp.id = workout_preset_exercises.workout_preset_id
    AND authenticated_user_id() = wp.user_id
    -- A linked machine must belong to the preset's owner.
    AND (
      workout_preset_exercises.machine_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.gym_machines gm
        WHERE gm.id = workout_preset_exercises.machine_id
          AND gm.user_id = wp.user_id
      )
    )
));

-- Strictly Private (Tier 1)
SELECT create_owner_policy('user_ignored_updates');

-- Meal types: access if user_id is null (system) or if user has diary access
CREATE POLICY select_policy ON public.meal_types FOR SELECT TO PUBLIC
USING (user_id IS NULL OR has_diary_read_access(user_id));
CREATE POLICY modify_policy ON public.meal_types FOR ALL TO PUBLIC
USING (user_id = authenticated_user_id())
WITH CHECK (user_id = authenticated_user_id());

-- Activity details: access if linked exercise entry or preset entry is accessible
CREATE POLICY select_policy ON public.exercise_entry_activity_details FOR SELECT TO PUBLIC
USING (
  (exercise_entry_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.exercise_entries ee WHERE ee.id = exercise_entry_id AND has_diary_read_access(ee.user_id))) OR
  (exercise_preset_entry_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.exercise_preset_entries epe WHERE epe.id = exercise_preset_entry_id AND has_diary_read_access(epe.user_id)))
);
CREATE POLICY modify_policy ON public.exercise_entry_activity_details FOR ALL TO PUBLIC
USING (
  (exercise_entry_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.exercise_entries ee WHERE ee.id = exercise_entry_id AND has_diary_access(ee.user_id))) OR
  (exercise_preset_entry_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.exercise_preset_entries epe WHERE epe.id = exercise_preset_entry_id AND has_diary_access(epe.user_id)))
)
WITH CHECK (
  (exercise_entry_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.exercise_entries ee WHERE ee.id = exercise_entry_id AND has_diary_access(ee.user_id))) OR
  (exercise_preset_entry_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.exercise_preset_entries epe WHERE epe.id = exercise_preset_entry_id AND has_diary_access(epe.user_id)))
);

-- Shared View-Only (Tier 2)
SELECT create_checkin_policy('fasting_logs');
SELECT create_diary_policy('user_meal_visibilities');
SELECT create_checkin_policy('sleep_need_calculations');
SELECT create_checkin_policy('daily_sleep_need');
-- Day classification is a sleep/wellness (check-in) feature, used only by the
-- sleep-science service. It must use the check-in policy so check-in delegates
-- can manage it; the previous diary policy was a misclassification.
SELECT create_checkin_policy('day_classification_cache');
-- Onboarding data/status: delegates can read (to avoid repeated onboarding prompts when viewing
-- another user's diary) but only the account owner can submit or reset their own onboarding.
CREATE POLICY select_policy ON public.onboarding_data FOR SELECT TO PUBLIC USING (has_profile_read_access(user_id));
CREATE POLICY modify_policy ON public.onboarding_data FOR ALL TO PUBLIC
USING (authenticated_user_id() = user_id)
WITH CHECK (authenticated_user_id() = user_id);

CREATE POLICY select_policy ON public.onboarding_status FOR SELECT TO PUBLIC USING (has_profile_read_access(user_id));
CREATE POLICY modify_policy ON public.onboarding_status FOR ALL TO PUBLIC
USING (authenticated_user_id() = user_id)
WITH CHECK (authenticated_user_id() = user_id);

-- Medications (Tier 3 - Delegate Writable with medications permission)
SELECT create_medication_policy('medications');
SELECT create_medication_policy('medication_schedules');
SELECT create_medication_policy('medication_entries');
SELECT create_medication_policy('medication_pens');
SELECT create_medication_policy('injection_entries');
SELECT create_medication_policy('medication_titration_steps');

-- Symptoms (Tier 3 - Delegate Writable with symptoms permission)
SELECT create_symptom_policy('user_custom_symptoms');
SELECT create_symptom_policy('user_symptom_options');
SELECT create_symptom_policy('symptom_entry_treatments');
SELECT create_symptom_policy('symptom_entry_photos');
SELECT create_symptom_policy('symptom_free_days');
-- Bowel tracking (#4798) uses the symptom permission: the same data was logged
-- as symptoms before, and check-in access must not reveal it.
SELECT create_symptom_policy('bowel_movements');
SELECT create_symptom_policy('bowel_no_movement_days');

-- symptom_entries also stores cycle-hub symptoms (source = 'cycle'). Cycle data
-- is owner-only (Tier 1), so those rows are hidden from every delegate even
-- when the delegate holds the symptoms permission.
DROP POLICY IF EXISTS select_policy ON public.symptom_entries;
DROP POLICY IF EXISTS modify_policy ON public.symptom_entries;
CREATE POLICY select_policy ON public.symptom_entries FOR SELECT TO PUBLIC
USING (has_symptom_read_access(user_id) AND (source <> 'cycle' OR authenticated_user_id() = user_id));
CREATE POLICY modify_policy ON public.symptom_entries FOR ALL TO PUBLIC
USING (has_symptom_access(user_id) AND (source <> 'cycle' OR authenticated_user_id() = user_id))
WITH CHECK (has_symptom_access(user_id) AND (source <> 'cycle' OR authenticated_user_id() = user_id));

-- Medications Display Preferences (Tier 2 - Owner-Only Write, Delegate Read)
CREATE POLICY select_policy ON public.user_medication_display_preferences FOR SELECT TO PUBLIC USING (has_medication_read_access(user_id));
CREATE POLICY modify_policy ON public.user_medication_display_preferences FOR ALL TO PUBLIC USING (authenticated_user_id() = user_id) WITH CHECK (authenticated_user_id() = user_id);

-- MCP OAuth tables (system/internal). Better Auth and the explicit OAuth
-- repositories use the owner pool, which bypasses RLS. Deny the app role so
-- signing keys, client secrets, grants, and tokens can never be reached by a
-- user-scoped query even if a future GRANT is too broad.
CREATE POLICY deny_all_policy ON public.jwks FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE POLICY deny_all_policy ON public.oauth_client FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE POLICY deny_all_policy ON public.oauth_resource FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE POLICY deny_all_policy ON public.oauth_client_resource FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE POLICY deny_all_policy ON public.oauth_refresh_token FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE POLICY deny_all_policy ON public.oauth_access_token FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE POLICY deny_all_policy ON public.oauth_consent FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE POLICY deny_all_policy ON public.oauth_authorization_revocation FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE POLICY deny_all_policy ON public.oauth_client_assertion FOR ALL TO PUBLIC USING (false) WITH CHECK (false);

-- Passkey registration tickets (Tier 3 - system/internal). These short-lived,
-- single-use rows are only ever read/written by getSystemClient (which bypasses
-- RLS). Deny the app role entirely as defense-in-depth so a stray GRANT can
-- never expose session material to user-scoped queries.
CREATE POLICY deny_all_policy ON public.passkey_registration_tickets FOR ALL TO PUBLIC USING (false) WITH CHECK (false);

-- Open Food Facts product-read rate limit (Tier 1 - system/internal). The
-- singleton contains only cross-instance lease/cooldown state and is accessed
-- via getSystemClient. User-scoped and delegated queries must never mutate it.
CREATE POLICY deny_all_policy ON public.openfoodfacts_product_read_rate_limit FOR ALL TO PUBLIC USING (false) WITH CHECK (false);

-- Sign-in rate limit counters (Tier 1 - system/internal). Better Auth uses its
-- own owner pool, which bypasses RLS; the rows hold client addresses, so the
-- app role is denied entirely.
CREATE POLICY deny_all_policy ON public.rate_limit FOR ALL TO PUBLIC USING (false) WITH CHECK (false);

-- Challenges (Tier 2 - member-read, server-write). Joining is the consent:
-- members read the challenge, its members' display names, scores, workout
-- cards, results and rules log, and nothing else of each other. Rows are
-- written only by the server's owner pool after the service has checked
-- membership and the host role in code, so the app role gets no write policy.
-- Family delegation does not apply: is_challenge_member checks the signed-in
-- person only.
CREATE POLICY select_policy ON public.challenges FOR SELECT TO PUBLIC
USING (is_challenge_member(id));
CREATE POLICY select_policy ON public.challenge_members FOR SELECT TO PUBLIC
USING (is_challenge_member(challenge_id));
CREATE POLICY select_policy ON public.challenge_daily_scores FOR SELECT TO PUBLIC
USING (is_challenge_member(challenge_id));
CREATE POLICY select_policy ON public.challenge_activity_cards FOR SELECT TO PUBLIC
USING (is_challenge_member(challenge_id));
CREATE POLICY select_policy ON public.challenge_results FOR SELECT TO PUBLIC
USING (is_challenge_member(challenge_id));
CREATE POLICY select_policy ON public.challenge_rule_changes FOR SELECT TO PUBLIC
USING (is_challenge_member(challenge_id));
-- The score queue is internal to the score job (and its trigger).
CREATE POLICY deny_all_policy ON public.challenge_score_queue FOR ALL TO PUBLIC USING (false) WITH CHECK (false);

-- =============================================================================
-- Social
--
-- Every check uses authenticated_user_id(): a delegate or switched account never
-- reads or writes Social as someone else. The helpers are SECURITY DEFINER so
-- they can look at rows the caller cannot, and they answer yes or no only.
-- =============================================================================

-- Child accounts arrive with account management; until that function exists,
-- nobody is a child.
CREATE OR REPLACE FUNCTION public.social_is_child(p_user_id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  result boolean := FALSE;
BEGIN
  IF to_regprocedure('public.is_restricted_child(uuid)') IS NOT NULL THEN
    EXECUTE 'SELECT public.is_restricted_child($1)' INTO result USING p_user_id;
  END IF;
  RETURN COALESCE(result, FALSE);
END;
$function$;

CREATE OR REPLACE FUNCTION public.social_is_member(p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.social_profiles WHERE user_id = p_user_id);
$function$;

-- A block in either direction between the signed-in person and p_other.
CREATE OR REPLACE FUNCTION public.social_is_blocked(p_other uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.social_blocks b
    WHERE b.kind = 'block'
      AND ((b.user_id = authenticated_user_id() AND b.target_id = p_other)
        OR (b.user_id = p_other AND b.target_id = authenticated_user_id()))
  );
$function$;

-- p_owner gave the signed-in person the "see my Social posts" family grant.
CREATE OR REPLACE FUNCTION public.social_has_family_grant(p_owner uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.family_access fa
    WHERE fa.owner_user_id = p_owner
      AND fa.family_user_id = authenticated_user_id()
      AND fa.is_active = TRUE
      AND (fa.access_end_date IS NULL OR fa.access_end_date > now())
      -- Compared as text: the owner writes this JSON, and a cast would let a
      -- stray value fail other people's queries.
      -- The child's link to a parent always includes it, also one made by a
      -- server older than Social, which wrote no key. The link the other way
      -- (parent as owner) does not: it is not the parent sharing their posts.
      AND ((fa.is_parent_link AND public.social_is_child(fa.owner_user_id))
           OR fa.access_permissions ->> 'can_view_social' = 'true')
  );
$function$;

-- The one visibility rule, from a post's own columns.
CREATE OR REPLACE FUNCTION public.social_post_row_visible(
  p_author uuid, p_audience text, p_hidden_at timestamptz
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT CASE
    WHEN p_author = authenticated_user_id() THEN TRUE
    WHEN p_hidden_at IS NOT NULL THEN FALSE
    WHEN NOT public.social_is_member(authenticated_user_id()) THEN FALSE
    WHEN public.social_is_blocked(p_author) THEN FALSE
    WHEN p_audience = 'family' THEN public.social_has_family_grant(p_author)
    WHEN p_audience IN ('public', 'followers') THEN
      NOT public.social_is_child(p_author)
      AND (p_audience = 'public' OR EXISTS (
        SELECT 1 FROM public.social_follows f
        WHERE f.follower_id = authenticated_user_id()
          AND f.followee_id = p_author
          AND f.status = 'accepted'))
    ELSE FALSE
  END;
$function$;

CREATE OR REPLACE FUNCTION public.can_view_social_post(p_post_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.social_posts p
    WHERE p.id = p_post_id
      AND public.social_post_row_visible(p.user_id, p.audience, p.hidden_at)
  );
$function$;

-- Every comment of a post the reader may see, also those a block hides.
CREATE OR REPLACE FUNCTION public.social_comment_total(p_post_id uuid)
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT COUNT(*)::int FROM public.social_comments c
  WHERE c.post_id = p_post_id AND public.can_view_social_post(p_post_id);
$function$;

CREATE OR REPLACE FUNCTION public.social_owns_post(p_post_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.social_posts p
    WHERE p.id = p_post_id AND p.user_id = authenticated_user_id()
  );
$function$;

-- Only Everyone posts, or your own, can be re-shared.
CREATE OR REPLACE FUNCTION public.can_repost_social_post(p_post_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.social_posts p
    WHERE p.id = p_post_id
      AND p.is_repost = FALSE
      AND (p.user_id = authenticated_user_id()
        OR (p.audience = 'public'
          AND public.social_post_row_visible(p.user_id, p.audience, p.hidden_at)))
  );
$function$;

CREATE OR REPLACE FUNCTION public.social_allows_open_follow(p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.social_profiles
    WHERE user_id = p_user_id AND open_follow
  );
$function$;

-- The profile picture of a Social member, and nothing else from their profile.
CREATE OR REPLACE FUNCTION public.social_avatar_url(p_user_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT pr.avatar_url FROM public.profiles pr
  WHERE pr.id = p_user_id
    AND public.social_is_member(p_user_id)
    AND NOT public.social_is_blocked(p_user_id);
$function$;

-- Counts only: who follows whom stays visible to the two people involved.
CREATE OR REPLACE FUNCTION public.social_follow_counts(p_user_id uuid)
RETURNS TABLE (follower_count int, following_count int)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT
    (SELECT COUNT(*)::int FROM public.social_follows
      WHERE followee_id = p_user_id AND status = 'accepted'),
    (SELECT COUNT(*)::int FROM public.social_follows
      WHERE follower_id = p_user_id AND status = 'accepted')
  WHERE p_user_id = authenticated_user_id()
     OR (public.social_is_member(authenticated_user_id())
         AND public.social_is_member(p_user_id)
         AND NOT public.social_is_blocked(p_user_id));
$function$;

CREATE POLICY select_policy ON public.social_profiles FOR SELECT USING (
  user_id = authenticated_user_id()
  -- So the person who blocked or muted someone can see who that is and undo
  -- it. A mute does not get past the other person's block.
  OR EXISTS (SELECT 1 FROM public.social_blocks b
              WHERE b.user_id = authenticated_user_id()
                AND b.target_id = social_profiles.user_id
                AND (b.kind = 'block'
                     OR NOT public.social_is_blocked(b.target_id)))
  OR (public.social_is_member(authenticated_user_id())
      AND NOT public.social_is_blocked(user_id)
      AND (NOT public.social_is_child(user_id)
           OR public.social_has_family_grant(user_id)))
);
CREATE POLICY insert_policy ON public.social_profiles FOR INSERT
  WITH CHECK (user_id = authenticated_user_id());
CREATE POLICY update_policy ON public.social_profiles FOR UPDATE
  USING (user_id = authenticated_user_id())
  WITH CHECK (user_id = authenticated_user_id());
CREATE POLICY delete_policy ON public.social_profiles FOR DELETE
  USING (user_id = authenticated_user_id());

-- A follow is the follower's request; only the person followed can accept it.
CREATE POLICY select_policy ON public.social_follows FOR SELECT USING (
  authenticated_user_id() IN (follower_id, followee_id)
);
CREATE POLICY insert_policy ON public.social_follows FOR INSERT WITH CHECK (
  follower_id = authenticated_user_id()
  AND public.social_is_member(follower_id)
  AND public.social_is_member(followee_id)
  AND NOT public.social_is_blocked(followee_id)
  AND NOT public.social_is_child(follower_id)
  AND NOT public.social_is_child(followee_id)
  AND (status = 'pending' OR public.social_allows_open_follow(followee_id))
);
CREATE POLICY update_policy ON public.social_follows FOR UPDATE
  USING (followee_id = authenticated_user_id())
  WITH CHECK (followee_id = authenticated_user_id());
CREATE POLICY delete_policy ON public.social_follows FOR DELETE USING (
  authenticated_user_id() IN (follower_id, followee_id)
);

CREATE POLICY owner_policy ON public.social_blocks FOR ALL
  USING (user_id = authenticated_user_id())
  WITH CHECK (user_id = authenticated_user_id());

CREATE POLICY select_policy ON public.social_posts FOR SELECT USING (
  public.social_post_row_visible(user_id, audience, hidden_at)
);
CREATE POLICY insert_policy ON public.social_posts FOR INSERT WITH CHECK (
  user_id = authenticated_user_id()
  AND public.social_is_member(user_id)
  AND (audience IN ('family', 'private') OR NOT public.social_is_child(user_id))
  AND (repost_of IS NULL OR public.can_repost_social_post(repost_of))
);
CREATE POLICY update_policy ON public.social_posts FOR UPDATE
  USING (user_id = authenticated_user_id())
  WITH CHECK (
    user_id = authenticated_user_id()
    AND (audience IN ('family', 'private') OR NOT public.social_is_child(user_id))
  );
CREATE POLICY delete_policy ON public.social_posts FOR DELETE
  USING (user_id = authenticated_user_id());

CREATE POLICY select_policy ON public.social_post_attachments FOR SELECT
  USING (public.can_view_social_post(post_id));
CREATE POLICY modify_policy ON public.social_post_attachments FOR ALL
  USING (public.social_owns_post(post_id))
  WITH CHECK (public.social_owns_post(post_id));

CREATE POLICY select_policy ON public.social_post_photos FOR SELECT
  USING (public.can_view_social_post(post_id));
CREATE POLICY modify_policy ON public.social_post_photos FOR ALL
  USING (public.social_owns_post(post_id))
  WITH CHECK (public.social_owns_post(post_id));

CREATE POLICY select_policy ON public.social_comments FOR SELECT USING (
  public.can_view_social_post(post_id)
  AND (user_id = authenticated_user_id()
       OR (hidden_at IS NULL AND NOT public.social_is_blocked(user_id)))
);
CREATE POLICY insert_policy ON public.social_comments FOR INSERT WITH CHECK (
  user_id = authenticated_user_id()
  AND public.social_is_member(user_id)
  AND public.can_view_social_post(post_id)
);
CREATE POLICY update_policy ON public.social_comments FOR UPDATE
  USING (user_id = authenticated_user_id())
  WITH CHECK (user_id = authenticated_user_id());
-- The writer, or the author of the post it is on.
CREATE POLICY delete_policy ON public.social_comments FOR DELETE USING (
  user_id = authenticated_user_id() OR public.social_owns_post(post_id)
);

CREATE POLICY select_policy ON public.social_likes FOR SELECT USING (
  public.can_view_social_post(post_id) AND NOT public.social_is_blocked(user_id)
);
CREATE POLICY insert_policy ON public.social_likes FOR INSERT WITH CHECK (
  user_id = authenticated_user_id()
  AND public.social_is_member(user_id)
  AND public.can_view_social_post(post_id)
);
CREATE POLICY delete_policy ON public.social_likes FOR DELETE
  USING (user_id = authenticated_user_id());

CREATE POLICY owner_policy ON public.social_saves FOR ALL
  USING (user_id = authenticated_user_id())
  WITH CHECK (
    user_id = authenticated_user_id() AND public.can_view_social_post(post_id)
  );

-- Written by the person who acted; read, marked read and removed by the person
-- told. The actor may also remove their own (an unlike, a withdrawn request).
CREATE POLICY select_policy ON public.social_notifications FOR SELECT USING (
  authenticated_user_id() IN (user_id, actor_id)
);
CREATE POLICY insert_policy ON public.social_notifications FOR INSERT WITH CHECK (
  actor_id = authenticated_user_id()
  AND user_id <> actor_id
  AND NOT public.social_is_blocked(user_id)
);
CREATE POLICY update_policy ON public.social_notifications FOR UPDATE
  USING (user_id = authenticated_user_id())
  WITH CHECK (user_id = authenticated_user_id());
CREATE POLICY delete_policy ON public.social_notifications FOR DELETE USING (
  authenticated_user_id() IN (user_id, actor_id)
);

-- Admins read and resolve reports through the server's owner pool.
CREATE POLICY select_policy ON public.social_reports FOR SELECT
  USING (reporter_id = authenticated_user_id());
CREATE POLICY insert_policy ON public.social_reports FOR INSERT
  WITH CHECK (reporter_id = authenticated_user_id() AND status = 'open');

-- =============================================================================
-- Achievements (owner-read, server-write)
--
-- A person reads their own XP and badges; a family delegate never does, so
-- every check uses authenticated_user_id(). Only the server's owner pool
-- writes, so nobody can award themselves anything: the app role gets no write
-- policy.
-- =============================================================================
CREATE POLICY select_policy ON public.xp_profile FOR SELECT TO PUBLIC
USING (user_id = authenticated_user_id());
CREATE POLICY select_policy ON public.xp_daily FOR SELECT TO PUBLIC
USING (user_id = authenticated_user_id());
CREATE POLICY select_policy ON public.xp_weekly FOR SELECT TO PUBLIC
USING (user_id = authenticated_user_id());
CREATE POLICY select_policy ON public.xp_bests FOR SELECT TO PUBLIC
USING (user_id = authenticated_user_id());
CREATE POLICY select_policy ON public.user_badges FOR SELECT TO PUBLIC
USING (user_id = authenticated_user_id());
CREATE POLICY select_policy ON public.xp_leaderboard_members FOR SELECT TO PUBLIC
USING (user_id = authenticated_user_id());
-- The project's own limited-time awards: the same for everyone signed in.
CREATE POLICY select_policy ON public.award_events FOR SELECT TO PUBLIC
USING (authenticated_user_id() IS NOT NULL);
-- Internal to the score job and its triggers.
CREATE POLICY deny_all_policy ON public.xp_score_queue FOR ALL TO PUBLIC USING (false) WITH CHECK (false);

-- The only way to see anyone else's XP: the people who joined, to someone who
-- joined, acting as themselves. It returns names and points, never an id.
CREATE OR REPLACE FUNCTION public.xp_leaderboard(p_from date, p_to date)
RETURNS TABLE(handle text, total_xp integer, period_xp integer, is_me boolean)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT m.handle::text,
         COALESCE(p.total_xp, 0),
         COALESCE((SELECT SUM(d.xp + d.quest_xp) FROM public.xp_daily d
                    WHERE d.user_id = m.user_id AND d.day BETWEEN p_from AND p_to), 0)::integer,
         m.user_id = authenticated_user_id()
    FROM public.xp_leaderboard_members m
    JOIN public."user" u ON u.id = m.user_id AND u.banned IS NOT TRUE
    LEFT JOIN public.xp_profile p ON p.user_id = m.user_id
   WHERE current_user_id() = authenticated_user_id()
     AND EXISTS (SELECT 1 FROM public.xp_leaderboard_members me
                  WHERE me.user_id = authenticated_user_id() AND NOT me.hidden)
     AND NOT public.social_is_child(authenticated_user_id())
     AND NOT m.hidden
     AND NOT public.social_is_child(m.user_id)
     AND NOT public.social_is_blocked(m.user_id);
$function$;

-- The one thing a member changes on their own board row: hidden while the
-- feature is off on every app. The app role cannot write the table itself.
CREATE OR REPLACE FUNCTION public.xp_set_leaderboard_hidden(p_hidden boolean)
RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  UPDATE public.xp_leaderboard_members
     SET hidden = p_hidden
   WHERE user_id = authenticated_user_id()
     AND current_user_id() = authenticated_user_id()
     AND hidden <> p_hidden;
$function$;
