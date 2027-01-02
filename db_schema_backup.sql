--
-- PostgreSQL database dump
--

\restrict SparkyFitnessSchemaBackup

-- Dumped from database version 18.3
-- Dumped by pg_dump version 18.3

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: auth; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA auth;


--
-- Name: system; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA system;


--
-- Name: unaccent; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA public;


--
-- Name: EXTENSION unaccent; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION unaccent IS 'text search dictionary that removes accents';


--
-- Name: authenticated_user_id(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.authenticated_user_id() RETURNS uuid
    LANGUAGE sql STABLE
    AS $$
  SELECT NULLIF(current_setting('app.authenticated_user_id', true), '')::uuid;
$$;


--
-- Name: calculate_mid_sleep(bigint, bigint); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.calculate_mid_sleep(sleep_start_ts bigint, sleep_end_ts bigint) RETURNS time without time zone
    LANGUAGE plpgsql IMMUTABLE
    AS $$
DECLARE
    mid_ts BIGINT;
    mid_time TIMESTAMP WITH TIME ZONE;
BEGIN
    IF sleep_start_ts IS NULL OR sleep_end_ts IS NULL THEN
        RETURN NULL;
    END IF;

    mid_ts := sleep_start_ts + (sleep_end_ts - sleep_start_ts) / 2;
    mid_time := TO_TIMESTAMP(mid_ts / 1000.0);

    RETURN mid_time::TIME;
END;
$$;


--
-- Name: FUNCTION calculate_mid_sleep(sleep_start_ts bigint, sleep_end_ts bigint); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.calculate_mid_sleep(sleep_start_ts bigint, sleep_end_ts bigint) IS 'Calculates mid-sleep point from timestamps (milliseconds)';


--
-- Name: can_access_user_data(uuid, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.can_access_user_data(target_user_id uuid, permission_type text, auth_user_id uuid) RETURNS boolean
    LANGUAGE plpgsql STABLE
    AS $$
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
$$;


--
-- Name: can_repost_social_post(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.can_repost_social_post(p_post_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.social_posts p
    WHERE p.id = p_post_id
      AND p.is_repost = FALSE
      AND (p.user_id = authenticated_user_id()
        OR (p.audience = 'public'
          AND public.social_post_row_visible(p.user_id, p.audience, p.hidden_at)))
  );
$$;


--
-- Name: can_view_social_post(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.can_view_social_post(p_post_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.social_posts p
    WHERE p.id = p_post_id
      AND public.social_post_row_visible(p.user_id, p.audience, p.hidden_at)
  );
$$;


--
-- Name: check_family_access(uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.check_family_access(p_family_user_id uuid, p_owner_user_id uuid, p_permission text) RETURNS boolean
    LANGUAGE plpgsql
    AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1
    FROM public.family_access
    WHERE family_user_id = p_family_user_id
      AND owner_user_id = p_owner_user_id
      AND is_active = true
      AND (access_end_date IS NULL OR access_end_date > now())
      AND (access_permissions->p_permission)::boolean = true
  );
END;
$$;


--
-- Name: claim_person_handle(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.claim_person_handle() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  social TEXT;
BEGIN
  -- Person before handle, everywhere, so a join and a Social save of one
  -- account wait for each other and nothing deadlocks.
  PERFORM pg_advisory_xact_lock(hashtextextended('person_handle_owner:' || NEW.user_id, 0));
  IF TG_TABLE_NAME = 'xp_leaderboard_members' THEN
    -- A Social profile saved since the server read it wins.
    SELECT handle INTO social FROM public.social_profiles WHERE user_id = NEW.user_id;
    IF FOUND THEN
      NEW.handle := social;
    END IF;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('person_handle:' || NEW.handle, 0));
  IF TG_TABLE_NAME = 'social_profiles' THEN
    IF EXISTS (SELECT 1 FROM public.xp_leaderboard_members
                WHERE handle = NEW.handle AND user_id <> NEW.user_id) THEN
      RAISE unique_violation USING CONSTRAINT = 'uq_social_profiles_handle';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM public.social_profiles
                 WHERE handle = NEW.handle AND user_id <> NEW.user_id) THEN
    RAISE unique_violation USING CONSTRAINT = 'uq_xp_leaderboard_handle';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: cleanup_openfoodfacts_queue_on_opt_out(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cleanup_openfoodfacts_queue_on_opt_out() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  DELETE FROM public.openfoodfacts_sync_queue WHERE user_id = NEW.user_id;
  RETURN NULL;
END;
$$;


--
-- Name: cleanup_openfoodfacts_queue_on_preference_delete(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cleanup_openfoodfacts_queue_on_preference_delete() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  DELETE FROM public.openfoodfacts_sync_queue WHERE user_id = OLD.user_id;
  RETURN NULL;
END;
$$;


--
-- Name: clear_old_chat_history(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.clear_old_chat_history() RETURNS void
    LANGUAGE plpgsql
    AS $$
BEGIN
  -- Delete chat history entries older than 7 days for users who have set auto_clear_history to '7days'
  DELETE FROM public.sparky_chat_history
  WHERE user_id IN (
    SELECT user_id
    FROM public.user_preferences
    WHERE auto_clear_history = '7days'
  )
  AND created_at < now() - interval '7 days';
END;
$$;


--
-- Name: create_checkin_policy(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_checkin_policy(table_name text) RETURNS void
    LANGUAGE plpgsql
    AS $$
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
$$;


--
-- Name: create_default_external_data_providers(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_default_external_data_providers(p_user_id uuid) RETURNS void
    LANGUAGE plpgsql
    AS $$
BEGIN
  -- No-op: default providers are now instance-level global records (is_public = TRUE).
  -- See create_global_default_providers() for the one-time seeding logic.
  NULL;
END;
$$;


--
-- Name: create_diary_policy(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_diary_policy(table_name text) RETURNS void
    LANGUAGE plpgsql
    AS $$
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
$$;


--
-- Name: create_global_default_providers(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_global_default_providers(p_admin_user_id uuid) RETURNS void
    LANGUAGE plpgsql
    AS $$
BEGIN
  -- Free Exercise DB
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'Free Exercise DB', 'free-exercise-db', TRUE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE;

  -- Wger
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'Wger', 'wger', TRUE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE;

  -- Open Food Facts
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'Open Food Facts', 'openfoodfacts', TRUE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE;

  -- Swiss Food Database
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'Swiss Food Database', 'swissfood', TRUE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE;

  -- Canadian Nutrient File
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'Canadian Nutrient File', 'canadian-nutrient-file', TRUE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE;

  -- Swedish Food Agency (Livsmedelsverket)
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'Swedish Food Agency (Livsmedelsverket)', 'livsmedelsverket', TRUE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE;

  -- NIH Dietary Supplement Label Database
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'NIH Dietary Supplement Label Database', 'dsld', TRUE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE;

  -- German Nutrient Database (BLS)
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'German Nutrient Database (BLS)', 'bls', FALSE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE
    WHERE external_data_providers.provider_type = 'bls';

  -- Finnish Food Composition Database (Fineli)
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'Finnish Food Composition Database (Fineli)', 'fineli', FALSE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE
    WHERE external_data_providers.provider_type = 'fineli';

  -- Norwegian Food Composition Table (Matvaretabellen)
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'Norwegian Food Composition Table (Matvaretabellen)', 'matvaretabellen', FALSE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE
    WHERE external_data_providers.provider_type = 'matvaretabellen';

  -- UK Composition of Foods (CoFID)
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'UK Composition of Foods (CoFID)', 'cofid', FALSE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE
    WHERE external_data_providers.provider_type = 'cofid';

  -- Danish Food Composition Database (Frida)
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'Danish Food Composition Database (Frida)', 'frida', FALSE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE
    WHERE external_data_providers.provider_type = 'frida';

  -- Australian Food and Nutrient Database (AUSNUT)
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'Australian Food and Nutrient Database (AUSNUT)', 'ausnut', FALSE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE
    WHERE external_data_providers.provider_type = 'ausnut';

  -- French Food Composition Table (Ciqual)
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'French Food Composition Table (Ciqual)', 'ciqual', FALSE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE
    WHERE external_data_providers.provider_type = 'ciqual';

  -- OpenNutrition
  INSERT INTO public.external_data_providers (
    user_id, provider_name, provider_type, is_active, is_public, created_at, updated_at
  ) VALUES (
    p_admin_user_id, 'OpenNutrition', 'opennutrition', FALSE, TRUE, now(), now()
  ) ON CONFLICT (user_id, provider_name) DO UPDATE SET is_public = TRUE
    WHERE external_data_providers.provider_type = 'opennutrition';
END;
$$;


--
-- Name: create_library_policy(text, text, text[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_library_policy(table_name text, shared_column text, permissions text[]) RETURNS void
    LANGUAGE plpgsql
    AS $$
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
$$;


--
-- Name: create_medication_policy(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_medication_policy(table_name text) RETURNS void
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


--
-- Name: create_owner_centric_all_policy(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_owner_centric_all_policy(table_name text) RETURNS void
    LANGUAGE plpgsql
    AS $_$
BEGIN
    EXECUTE format('
        DROP POLICY IF EXISTS %1$s_all_policy ON public.%1$s;
        CREATE POLICY %1$s_all_policy ON public.%1$s
        FOR ALL
        TO PUBLIC
        USING (user_id = current_setting(''app.user_id'')::uuid)
        WITH CHECK (user_id = current_setting(''app.user_id'')::uuid);
    ', table_name);
END;
$_$;


--
-- Name: create_owner_centric_id_policy(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_owner_centric_id_policy(table_name text) RETURNS void
    LANGUAGE plpgsql
    AS $_$
BEGIN
    EXECUTE format('
        DROP POLICY IF EXISTS %1$s_all_policy ON public.%1$s;
        CREATE POLICY %1$s_all_policy ON public.%1$s
        FOR ALL
        TO PUBLIC
        USING (id = current_setting(''app.user_id'')::uuid)
        WITH CHECK (id = current_setting(''app.user_id'')::uuid);
    ', table_name);
END;
$_$;


--
-- Name: create_owner_policy(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_owner_policy(table_name text, id_column text DEFAULT 'user_id'::text) RETURNS void
    LANGUAGE plpgsql
    AS $$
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
$$;


--
-- Name: create_shared_owner_policy(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_shared_owner_policy(table_name text, id_column text DEFAULT 'user_id'::text) RETURNS void
    LANGUAGE plpgsql
    AS $$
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
$$;


--
-- Name: create_symptom_policy(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_symptom_policy(table_name text) RETURNS void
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


--
-- Name: create_user_centric_policy(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_user_centric_policy(table_name text) RETURNS void
    LANGUAGE plpgsql
    AS $_$
BEGIN
    EXECUTE format('
        DROP POLICY IF EXISTS %1$s_user_policy ON public.%1$s;
        CREATE POLICY %1$s_user_policy ON public.%1$s
        FOR ALL
        USING (user_id = current_setting(''app.user_id'')::uuid)
        WITH CHECK (user_id = current_setting(''app.user_id'')::uuid);
    ', table_name);
END;
$_$;


--
-- Name: create_user_preferences(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_user_preferences() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  INSERT INTO public.user_preferences (user_id)
  VALUES (NEW.id)
  ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$$;


--
-- Name: current_user_id(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.current_user_id() RETURNS uuid
    LANGUAGE sql STABLE
    AS $$
  SELECT NULLIF(current_setting('app.user_id', true), '')::uuid;
$$;


--
-- Name: delete_morning_for_removed_sleep_entry(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.delete_morning_for_removed_sleep_entry() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
    IF TG_RELID <> 'public.sleep_entries'::regclass
       OR TG_OP <> 'DELETE'
       OR current_setting('sparky.explicit_sleep_deletion', true) IS DISTINCT FROM 'on' THEN
        RETURN OLD;
    END IF;
    DELETE FROM public.recovery_v4_morning_snapshots AS morning
    WHERE morning.user_id = OLD.user_id
      AND OLD.id = ANY(morning.sleep_entry_ids);
    RETURN OLD;
END;
$$;


--
-- Name: eligible_openfoodfacts_foods(uuid[], uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.eligible_openfoodfacts_foods(target_food_ids uuid[] DEFAULT NULL::uuid[], target_user_id uuid DEFAULT NULL::uuid) RETURNS TABLE(food_id uuid, user_id uuid)
    LANGUAGE sql STABLE
    AS $$
  SELECT food.id, food.user_id
    FROM public.foods food
    JOIN public.user_preferences preferences
      ON preferences.user_id = food.user_id
     AND preferences.auto_contribute_openfoodfacts = TRUE
    JOIN public.global_settings settings
      ON settings.id = 1
     AND settings.allow_openfoodfacts_contributions = TRUE
   WHERE food.user_id IS NOT NULL
     AND (target_food_ids IS NULL OR food.id = ANY(target_food_ids))
     AND (target_user_id IS NULL OR food.user_id = target_user_id)
     AND food.is_custom IS TRUE
     AND (food.provider_type IS NULL OR LOWER(BTRIM(food.provider_type)) = 'custom')
     AND NULLIF(BTRIM(food.name), '') IS NOT NULL
     AND public.normalize_openfoodfacts_gtin(food.barcode) IS NOT NULL
     AND EXISTS (
       SELECT 1
         FROM public.food_variants variant
        WHERE variant.food_id = food.id
          AND variant.is_default IS TRUE
          AND variant.serving_size > 0
          AND LOWER(BTRIM(variant.serving_unit)) IN (
            'g', 'kg', 'mg', 'oz', 'lb', 'lbs',
            'ml', 'l', 'liter', 'liters', 'cup', 'cups', 'tbsp', 'tsp'
          )
     );
$$;


--
-- Name: exercises_used_by_other_accounts(uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.exercises_used_by_other_accounts(p_exercise_ids uuid[]) RETURNS SETOF uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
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
$$;


--
-- Name: find_user_by_email(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.find_user_by_email(p_email text) RETURNS uuid
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    AS $$
    DECLARE
        v_user_id UUID;
    BEGIN
        SELECT id INTO v_user_id
        FROM public."user"
        WHERE LOWER(email) = LOWER(p_email)
        LIMIT 1;

        RETURN v_user_id;
    END;
    $$;


--
-- Name: fn_sync_mfa_totp_flag(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_sync_mfa_totp_flag() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF (TG_OP = 'INSERT') THEN
        UPDATE "user" SET mfa_totp_enabled = TRUE WHERE id = NEW.user_id;
    ELSIF (TG_OP = 'DELETE') THEN
        UPDATE "user" SET mfa_totp_enabled = FALSE WHERE id = OLD.user_id;
    END IF;
    RETURN NULL;
END;
$$;


--
-- Name: fn_sync_user_mfa_global(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_sync_user_mfa_global() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    -- If global 2FA is turned off, force our custom flags to false
    IF (NEW.two_factor_enabled = FALSE AND OLD.two_factor_enabled = TRUE) THEN
        NEW.mfa_totp_enabled := FALSE;
        NEW.mfa_email_enabled := FALSE;
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: follow_social_handle(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.follow_social_handle() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  UPDATE public.xp_leaderboard_members
     SET handle = NEW.handle
   WHERE user_id = NEW.user_id AND handle <> NEW.handle;
  RETURN NULL;
END;
$$;


--
-- Name: foods_used_by_other_accounts(uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.foods_used_by_other_accounts(p_food_ids uuid[]) RETURNS SETOF uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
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
$$;


--
-- Name: get_accessible_users(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_accessible_users(p_user_id uuid) RETURNS TABLE(user_id uuid, full_name text, email text, permissions jsonb, access_end_date timestamp with time zone)
    LANGUAGE plpgsql STABLE
    AS $$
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
    $$;


--
-- Name: get_goals_for_date(uuid, date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_goals_for_date(p_user_id uuid, p_date date) RETURNS TABLE(calories numeric, protein numeric, carbs numeric, fat numeric, water_goal integer, saturated_fat numeric, polyunsaturated_fat numeric, monounsaturated_fat numeric, trans_fat numeric, cholesterol numeric, sodium numeric, potassium numeric, dietary_fiber numeric, sugars numeric, vitamin_a numeric, vitamin_c numeric, calcium numeric, iron numeric)
    LANGUAGE plpgsql
    AS $$
BEGIN
  -- First try to get goal for the exact date
  RETURN QUERY
  SELECT g.calories, g.protein, g.carbs, g.fat, g.water_goal,
         g.saturated_fat, g.polyunsaturated_fat, g.monounsaturated_fat, g.trans_fat,
         g.cholesterol, g.sodium, g.potassium, g.dietary_fiber, g.sugars,
         g.vitamin_a, g.vitamin_c, g.calcium, g.iron
  FROM public.user_goals g
  WHERE g.user_id = p_user_id AND g.goal_date = p_date
  LIMIT 1;

  -- If no exact date goal found, get the most recent goal before this date
  IF NOT FOUND THEN
    RETURN QUERY
    SELECT g.calories, g.protein, g.carbs, g.fat, g.water_goal,
           g.saturated_fat, g.polyunsaturated_fat, g.monounsaturated_fat, g.trans_fat,
           g.cholesterol, g.sodium, g.potassium, g.dietary_fiber, g.sugars,
           g.vitamin_a, g.vitamin_c, g.calcium, g.iron
    FROM public.user_goals g
    WHERE g.user_id = p_user_id
      AND (g.goal_date < p_date OR g.goal_date IS NULL)
    ORDER BY g.goal_date DESC NULLS LAST
    LIMIT 1;
  END IF;

  -- If still no goal found, return default values
  IF NOT FOUND THEN
    RETURN QUERY
    SELECT 2000::NUMERIC, 150::NUMERIC, 250::NUMERIC, 67::NUMERIC, 8::INTEGER,
           20::NUMERIC, 10::NUMERIC, 25::NUMERIC, 0::NUMERIC,
           300::NUMERIC, 2300::NUMERIC, 3500::NUMERIC, 25::NUMERIC, 50::NUMERIC,
           900::NUMERIC, 90::NUMERIC, 1000::NUMERIC, 18::NUMERIC;
  END IF;
END;
$$;


--
-- Name: handle_new_user(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.handle_new_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
BEGIN
  -- Ensure onboarding_status exists
  INSERT INTO public.onboarding_status (user_id)
  VALUES (new.id)
  ON CONFLICT (user_id) DO NOTHING;

  -- NOTE: default external data providers are now global (is_public = TRUE).
  -- They are seeded once when the first admin is created; no per-user rows needed.

  RETURN new;
END;
$$;


--
-- Name: has_any_meaningful_permission(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.has_any_meaningful_permission(perms jsonb) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    AS $$
  SELECT (
    (perms->>'can_manage_diary')::boolean = true OR
    (perms->>'can_manage_checkin')::boolean = true OR
    (perms->>'can_view_reports')::boolean = true OR
    (perms->>'can_manage_medications')::boolean = true OR
    (perms->>'can_manage_symptoms')::boolean = true
  );
$$;


--
-- Name: has_checkin_read_access(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.has_checkin_read_access(owner_uuid uuid) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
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
$$;


--
-- Name: has_diary_access(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.has_diary_access(owner_uuid uuid) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
  SELECT authenticated_user_id() = owner_uuid OR EXISTS (
    SELECT 1 FROM public.family_access fa
    WHERE fa.owner_user_id = owner_uuid
    AND fa.family_user_id = authenticated_user_id()
    AND fa.is_active = true
    AND (fa.access_end_date IS NULL OR fa.access_end_date > now())
    AND (fa.access_permissions->>'can_manage_diary')::boolean = true
  );
$$;


--
-- Name: has_diary_read_access(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.has_diary_read_access(owner_uuid uuid) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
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
$$;


--
-- Name: has_family_access(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.has_family_access(owner_uuid uuid, perm text) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.family_access fa
    WHERE fa.owner_user_id = owner_uuid
    AND fa.family_user_id = authenticated_user_id()
    AND fa.is_active = true
    AND (fa.access_end_date IS NULL OR fa.access_end_date > now())
    AND (fa.access_permissions ->> perm)::boolean = true
  );
$$;


--
-- Name: has_family_access_or(uuid, text[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.has_family_access_or(owner_uuid uuid, perms text[]) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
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
$$;


--
-- Name: has_library_access_with_public(uuid, boolean, text[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.has_library_access_with_public(owner_uuid uuid, is_shared boolean, perms text[]) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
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
$$;


--
-- Name: has_medication_access(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.has_medication_access(owner_uuid uuid) RETURNS boolean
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


--
-- Name: has_medication_read_access(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.has_medication_read_access(owner_uuid uuid) RETURNS boolean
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


--
-- Name: has_profile_read_access(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.has_profile_read_access(owner_uuid uuid) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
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
$$;


--
-- Name: has_symptom_access(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.has_symptom_access(owner_uuid uuid) RETURNS boolean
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


--
-- Name: has_symptom_read_access(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.has_symptom_read_access(owner_uuid uuid) RETURNS boolean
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


--
-- Name: is_admin(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_admin() RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM public."user" u
    WHERE u.id = authenticated_user_id()
    AND u.role = 'admin'
  );
$$;


--
-- Name: is_challenge_member(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_challenge_member(p_challenge_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.challenge_members m
    WHERE m.challenge_id = p_challenge_id
      AND m.user_id = authenticated_user_id()
  );
$$;


--
-- Name: is_owner_only_custom_category(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_owner_only_custom_category(category_uuid uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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
$$;


--
-- Name: is_restricted_child(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_restricted_child(p_user_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.child_accounts c
    JOIN public.child_account_parents p ON p.child_user_id = c.child_user_id
    WHERE c.child_user_id = p_user_id AND c.ends_at > now() AND p.status = 'active'
  );
$$;


--
-- Name: keep_child_calorie_floor(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.keep_child_calorie_floor() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF public.is_restricted_child(NEW.user_id) THEN
    NEW.calorie_safety_floor_mode := 'standard';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: keep_child_date_of_birth(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.keep_child_date_of_birth() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.date_of_birth IS DISTINCT FROM OLD.date_of_birth
     AND public.authenticated_user_id() = NEW.id
     AND public.is_restricted_child(NEW.id) THEN
    NEW.date_of_birth := OLD.date_of_birth;
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: keep_child_non_admin(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.keep_child_non_admin() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.role = 'admin' AND OLD.role IS DISTINCT FROM 'admin'
     AND public.is_restricted_child(NEW.id) THEN
    NEW.role := OLD.role;
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: manage_goal_timeline(uuid, date, numeric, numeric, numeric, numeric, integer, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.manage_goal_timeline(p_user_id uuid, p_start_date date, p_calories numeric, p_protein numeric, p_carbs numeric, p_fat numeric, p_water_goal integer, p_saturated_fat numeric DEFAULT 20, p_polyunsaturated_fat numeric DEFAULT 10, p_monounsaturated_fat numeric DEFAULT 25, p_trans_fat numeric DEFAULT 0, p_cholesterol numeric DEFAULT 300, p_sodium numeric DEFAULT 2300, p_potassium numeric DEFAULT 3500, p_dietary_fiber numeric DEFAULT 25, p_sugars numeric DEFAULT 50, p_vitamin_a numeric DEFAULT 900, p_vitamin_c numeric DEFAULT 90, p_calcium numeric DEFAULT 1000, p_iron numeric DEFAULT 18) RETURNS void
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_end_date DATE;
  v_current_date DATE;
BEGIN
  -- If editing a past date (before today), only update that specific date
  IF p_start_date < CURRENT_DATE THEN
    INSERT INTO public.user_goals (
      user_id, goal_date, calories, protein, carbs, fat, water_goal,
      saturated_fat, polyunsaturated_fat, monounsaturated_fat, trans_fat,
      cholesterol, sodium, potassium, dietary_fiber, sugars,
      vitamin_a, vitamin_c, calcium, iron
    )
    VALUES (
      p_user_id, p_start_date, p_calories, p_protein, p_carbs, p_fat, p_water_goal,
      p_saturated_fat, p_polyunsaturated_fat, p_monounsaturated_fat, p_trans_fat,
      p_cholesterol, p_sodium, p_potassium, p_dietary_fiber, p_sugars,
      p_vitamin_a, p_vitamin_c, p_calcium, p_iron
    )
    ON CONFLICT (user_id, COALESCE(goal_date, '1900-01-01'::date))
    DO UPDATE SET
      calories = EXCLUDED.calories,
      protein = EXCLUDED.protein,
      carbs = EXCLUDED.carbs,
      fat = EXCLUDED.fat,
      water_goal = EXCLUDED.water_goal,
      saturated_fat = EXCLUDED.saturated_fat,
      polyunsaturated_fat = EXCLUDED.polyunsaturated_fat,
      monounsaturated_fat = EXCLUDED.monounsaturated_fat,
      trans_fat = EXCLUDED.trans_fat,
      cholesterol = EXCLUDED.cholesterol,
      sodium = EXCLUDED.sodium,
      potassium = EXCLUDED.potassium,
      dietary_fiber = EXCLUDED.dietary_fiber,
      sugars = EXCLUDED.sugars,
      vitamin_a = EXCLUDED.vitamin_a,
      vitamin_c = EXCLUDED.vitamin_c,
      calcium = EXCLUDED.calcium,
      iron = EXCLUDED.iron,
      updated_at = now();
    RETURN;
  END IF;

  -- For today or future dates: delete 6 months and insert new goals
  v_end_date := p_start_date + INTERVAL '6 months';

  -- Delete all existing goals from start date for 6 months
  DELETE FROM public.user_goals
  WHERE user_id = p_user_id
    AND goal_date >= p_start_date
    AND goal_date < v_end_date
    AND goal_date IS NOT NULL;

  -- Insert new goals for each day in the 6-month range
  v_current_date := v_end_date; -- Start from end date and go backwards to avoid conflicts
  WHILE v_current_date >= p_start_date LOOP
    INSERT INTO public.user_goals (
      user_id, goal_date, calories, protein, carbs, fat, water_goal,
      saturated_fat, polyunsaturated_fat, monounsaturated_fat, trans_fat,
      cholesterol, sodium, potassium, dietary_fiber, sugars,
      vitamin_a, vitamin_c, calcium, iron
    )
    VALUES (
      p_user_id, v_current_date, p_calories, p_protein, p_carbs, p_fat, p_water_goal,
      p_saturated_fat, p_polyunsaturated_fat, p_monounsaturated_fat, p_trans_fat,
      p_cholesterol, p_sodium, p_potassium, p_dietary_fiber, p_sugars,
      p_vitamin_a, p_vitamin_c, p_calcium, p_iron
    );

    v_current_date := v_current_date - 1;
  END LOOP;

  -- Remove the default goal (NULL goal_date) to avoid conflicts
  DELETE FROM public.user_goals
  WHERE user_id = p_user_id AND goal_date IS NULL;
END;
$$;


--
-- Name: mark_xp_rescore_on_disable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mark_xp_rescore_on_disable() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  -- Anything scored may change while it is off, so it all resumes from the
  -- start day. The time in the reason tells a scoring run that is under way
  -- that the switch moved after the run read it.
  UPDATE public.xp_profile
     SET rescore_from = COALESCE(start_day, CURRENT_DATE - 1),
         rescore_reason = CASE WHEN NEW.enable_achievements THEN 'on ' ELSE 'off ' END
                          || extract(epoch FROM clock_timestamp())::text;
  RETURN NULL;
END;
$$;


--
-- Name: meal_share_link_by_hash(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.meal_share_link_by_hash(p_code_hash text) RETURNS TABLE(meal_id uuid, user_id uuid, snapshot jsonb, expires_at timestamp with time zone)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT l.meal_id, l.user_id, l.snapshot, l.expires_at
    FROM public.meal_share_links l
   WHERE l.code_hash = p_code_hash
     AND l.expires_at > NOW()
     FOR SHARE;
$$;


--
-- Name: normalize_openfoodfacts_gtin(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.normalize_openfoodfacts_gtin(raw_code text) RETURNS text
    LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE
    AS $_$
DECLARE
  normalized TEXT := BTRIM(raw_code);
  weighted_sum INTEGER;
  expected_check_digit INTEGER;
BEGIN
  IF normalized !~ '^[0-9]+$'
     OR normalized ~ '^0+$'
     OR CHAR_LENGTH(normalized) NOT IN (8, 9, 10, 11, 12, 13, 14) THEN
    RETURN NULL;
  END IF;

  IF CHAR_LENGTH(normalized) BETWEEN 9 AND 12 THEN
    normalized := LPAD(normalized, 13, '0');
  ELSIF CHAR_LENGTH(normalized) = 14 AND LEFT(normalized, 1) = '0' THEN
    normalized := SUBSTRING(normalized FROM 2);
  END IF;

  IF LEFT(normalized, 1) = '2'
     OR (CHAR_LENGTH(normalized) = 13 AND LEFT(normalized, 2) = '02') THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(
           SUM(
             SUBSTRING(normalized FROM position FOR 1)::INTEGER *
             CASE
               WHEN (CHAR_LENGTH(normalized) - position) % 2 = 1 THEN 3
               ELSE 1
             END
           ),
           0
         )
    INTO weighted_sum
    FROM GENERATE_SERIES(1, CHAR_LENGTH(normalized) - 1) AS position;

  expected_check_digit := (10 - (weighted_sum % 10)) % 10;
  IF expected_check_digit <> RIGHT(normalized, 1)::INTEGER THEN
    RETURN NULL;
  END IF;

  RETURN normalized;
END;
$_$;


--
-- Name: queue_challenge_member_day(uuid, date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.queue_challenge_member_day(p_user_id uuid, p_day date) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF p_user_id IS NULL OR p_day IS NULL THEN
    RETURN;
  END IF;
  INSERT INTO public.challenge_score_queue (challenge_id, user_id, day)
  SELECT m.challenge_id, m.user_id, p_day
    FROM public.challenge_members m
    JOIN public.challenges c ON c.id = m.challenge_id
   WHERE m.user_id = p_user_id
     AND c.ended_at IS NULL
     AND p_day >= c.start_date
     AND (c.end_date IS NULL OR p_day <= c.end_date)
  ON CONFLICT (challenge_id, user_id, day)
    DO UPDATE SET queued_at = EXCLUDED.queued_at;
END;
$$;


--
-- Name: queue_challenge_scores(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.queue_challenge_scores() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    PERFORM public.queue_challenge_member_day(OLD.user_id, OLD.entry_date);
  END IF;
  IF TG_OP <> 'DELETE' AND (
    TG_OP = 'INSERT'
    OR NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.entry_date IS DISTINCT FROM OLD.entry_date
  ) THEN
    PERFORM public.queue_challenge_member_day(NEW.user_id, NEW.entry_date);
  END IF;
  RETURN NULL;
END;
$$;


--
-- Name: queue_challenge_scores_for_sets(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.queue_challenge_scores_for_sets() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  changed RECORD;
BEGIN
  IF TG_OP = 'INSERT' THEN
    FOR changed IN
      SELECT DISTINCT e.user_id, e.entry_date
        FROM new_sets n
        JOIN public.exercise_entries e ON e.id = n.exercise_entry_id
       WHERE n.completed_at IS NOT NULL OR n.started_at IS NOT NULL
    LOOP
      PERFORM public.queue_challenge_member_day(changed.user_id, changed.entry_date);
    END LOOP;
  ELSIF TG_OP = 'DELETE' THEN
    -- A set removed with its entry finds no entry: the entry's own trigger
    -- queued the day.
    FOR changed IN
      SELECT DISTINCT e.user_id, e.entry_date
        FROM old_sets o
        JOIN public.exercise_entries e ON e.id = o.exercise_entry_id
       WHERE o.completed_at IS NOT NULL OR o.started_at IS NOT NULL
    LOOP
      PERFORM public.queue_challenge_member_day(changed.user_id, changed.entry_date);
    END LOOP;
  ELSE
    FOR changed IN
      SELECT DISTINCT e.user_id, e.entry_date
        FROM new_sets n
        JOIN old_sets o ON o.id = n.id
        JOIN public.exercise_entries e
          ON e.id IN (n.exercise_entry_id, o.exercise_entry_id)
       WHERE n.completed_at IS DISTINCT FROM o.completed_at
          OR n.started_at IS DISTINCT FROM o.started_at
          OR n.exercise_entry_id IS DISTINCT FROM o.exercise_entry_id
    LOOP
      PERFORM public.queue_challenge_member_day(changed.user_id, changed.entry_date);
    END LOOP;
  END IF;
  RETURN NULL;
END;
$$;


--
-- Name: queue_openfoodfacts_food_updates(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.queue_openfoodfacts_food_updates() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  changed_food_ids UUID[];
BEGIN
  SELECT ARRAY_AGG(changed.id)
    INTO changed_food_ids
    FROM (
      SELECT new_food.id
        FROM new_foods new_food
        JOIN old_foods old_food ON old_food.id = new_food.id
       WHERE old_food.user_id IS DISTINCT FROM new_food.user_id
          OR old_food.name IS DISTINCT FROM new_food.name
          OR old_food.brand IS DISTINCT FROM new_food.brand
          OR old_food.barcode IS DISTINCT FROM new_food.barcode
          OR old_food.is_custom IS DISTINCT FROM new_food.is_custom
          OR old_food.provider_type IS DISTINCT FROM new_food.provider_type
    ) changed;

  PERFORM public.refresh_openfoodfacts_sync_queue(changed_food_ids);
  RETURN NULL;
END;
$$;


--
-- Name: queue_openfoodfacts_variant_deletes(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.queue_openfoodfacts_variant_deletes() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  changed_food_ids UUID[];
BEGIN
  SELECT ARRAY_AGG(DISTINCT variant.food_id)
    INTO changed_food_ids
    FROM old_variants variant
   WHERE variant.is_default IS TRUE;

  PERFORM public.refresh_openfoodfacts_sync_queue(changed_food_ids);
  RETURN NULL;
END;
$$;


--
-- Name: queue_openfoodfacts_variant_inserts(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.queue_openfoodfacts_variant_inserts() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  changed_food_ids UUID[];
BEGIN
  SELECT ARRAY_AGG(DISTINCT variant.food_id)
    INTO changed_food_ids
    FROM new_variants variant
   WHERE variant.is_default IS TRUE;

  PERFORM public.refresh_openfoodfacts_sync_queue(changed_food_ids);
  RETURN NULL;
END;
$$;


--
-- Name: queue_openfoodfacts_variant_updates(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.queue_openfoodfacts_variant_updates() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  changed_food_ids UUID[];
BEGIN
  SELECT ARRAY_AGG(DISTINCT changed.food_id)
    INTO changed_food_ids
    FROM (
      SELECT old_variant.food_id
        FROM old_variants old_variant
        JOIN new_variants new_variant ON new_variant.id = old_variant.id
       WHERE (old_variant.is_default IS TRUE OR new_variant.is_default IS TRUE)
         AND (
           old_variant.food_id IS DISTINCT FROM new_variant.food_id OR
           old_variant.serving_size IS DISTINCT FROM new_variant.serving_size OR
           old_variant.serving_unit IS DISTINCT FROM new_variant.serving_unit OR
           old_variant.calories IS DISTINCT FROM new_variant.calories OR
           old_variant.protein IS DISTINCT FROM new_variant.protein OR
           old_variant.carbs IS DISTINCT FROM new_variant.carbs OR
           old_variant.fat IS DISTINCT FROM new_variant.fat OR
           old_variant.saturated_fat IS DISTINCT FROM new_variant.saturated_fat OR
           old_variant.trans_fat IS DISTINCT FROM new_variant.trans_fat OR
           old_variant.cholesterol IS DISTINCT FROM new_variant.cholesterol OR
           old_variant.sodium IS DISTINCT FROM new_variant.sodium OR
           old_variant.potassium IS DISTINCT FROM new_variant.potassium OR
           old_variant.dietary_fiber IS DISTINCT FROM new_variant.dietary_fiber OR
           old_variant.sugars IS DISTINCT FROM new_variant.sugars OR
           old_variant.vitamin_a IS DISTINCT FROM new_variant.vitamin_a OR
           old_variant.vitamin_c IS DISTINCT FROM new_variant.vitamin_c OR
           old_variant.calcium IS DISTINCT FROM new_variant.calcium OR
           old_variant.iron IS DISTINCT FROM new_variant.iron OR
           old_variant.is_default IS DISTINCT FROM new_variant.is_default
         )
      UNION
      SELECT new_variant.food_id
        FROM old_variants old_variant
        JOIN new_variants new_variant ON new_variant.id = old_variant.id
       WHERE (old_variant.is_default IS TRUE OR new_variant.is_default IS TRUE)
         AND old_variant.food_id IS DISTINCT FROM new_variant.food_id
    ) changed;

  PERFORM public.refresh_openfoodfacts_sync_queue(changed_food_ids);
  RETURN NULL;
END;
$$;


--
-- Name: queue_xp_days(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.queue_xp_days() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  cols TEXT := TG_ARGV[0];
  keep TEXT := COALESCE(TG_ARGV[1], 'TRUE');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.global_settings WHERE enable_achievements) THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    EXECUTE format(
      'INSERT INTO public.xp_score_queue (user_id, day)
       SELECT DISTINCT d.user_id, d.day
         FROM old_rows o
         JOIN new_rows n ON n.id = o.id
        CROSS JOIN LATERAL (VALUES (o.user_id, o.entry_date), (n.user_id, n.entry_date)) AS d(user_id, day)
        WHERE ((%s) OR (%s))
          AND ROW(o.user_id, o.entry_date, %s) IS DISTINCT FROM ROW(n.user_id, n.entry_date, %s)
          AND d.user_id IS NOT NULL AND d.day IS NOT NULL',
      replace(keep, '@', 'o'), replace(keep, '@', 'n'),
      replace(cols, '@', 'o'), replace(cols, '@', 'n'));
  ELSE
    EXECUTE format(
      'INSERT INTO public.xp_score_queue (user_id, day)
       SELECT DISTINCT r.user_id, r.entry_date
         FROM %I r
        WHERE (%s) AND r.user_id IS NOT NULL AND r.entry_date IS NOT NULL',
      CASE TG_OP WHEN 'INSERT' THEN 'new_rows' ELSE 'old_rows' END,
      replace(keep, '@', 'r'));
  END IF;
  RETURN NULL;
END;
$$;


--
-- Name: queue_xp_days_for_race(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.queue_xp_days_for_race() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  race public.races;
BEGIN
  IF TG_OP = 'DELETE' THEN
    race := OLD;
  ELSE
    race := NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM public.global_settings WHERE enable_achievements)
     -- Deleting an account deletes its races; nothing is left to score.
     AND EXISTS (SELECT 1 FROM public."user" u WHERE u.id = race.user_id)
     AND (race.official_seconds IS NOT NULL
          OR (TG_OP = 'UPDATE' AND OLD.official_seconds IS NOT NULL)) THEN
    INSERT INTO public.xp_score_queue (user_id, day)
    VALUES (race.user_id, race.race_date);
  END IF;
  RETURN NULL;
END;
$$;


--
-- Name: queue_xp_days_for_routine(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.queue_xp_days_for_routine() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.global_settings WHERE enable_achievements) THEN
    INSERT INTO public.xp_score_queue (user_id, day)
    SELECT DISTINCT m.user_id, m.entry_date
      FROM public.custom_measurements m
     WHERE m.category_id = OLD.id AND m.value = 'true'
       AND m.user_id IS NOT NULL AND m.entry_date IS NOT NULL;
  END IF;
  -- A delete has to hand the row back to go ahead.
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$;


--
-- Name: queue_xp_days_for_sets(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.queue_xp_days_for_sets() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.global_settings WHERE enable_achievements) THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.xp_score_queue (user_id, day)
    SELECT DISTINCT e.user_id, e.entry_date
      FROM new_rows n JOIN public.exercise_entries e ON e.id = n.exercise_entry_id
     WHERE e.entry_date IS NOT NULL;
  ELSIF TG_OP = 'DELETE' THEN
    INSERT INTO public.xp_score_queue (user_id, day)
    SELECT DISTINCT e.user_id, e.entry_date
      FROM old_rows o JOIN public.exercise_entries e ON e.id = o.exercise_entry_id
     WHERE e.entry_date IS NOT NULL;
  ELSE
    INSERT INTO public.xp_score_queue (user_id, day)
    SELECT DISTINCT e.user_id, e.entry_date
      FROM new_rows n
      JOIN old_rows o ON o.id = n.id
      JOIN public.exercise_entries e ON e.id IN (n.exercise_entry_id, o.exercise_entry_id)
     WHERE ROW(n.exercise_entry_id, n.set_type, n.reps, n.weight, n.completed_at, n.started_at, n.duration, n.distance)
           IS DISTINCT FROM
           ROW(o.exercise_entry_id, o.set_type, o.reps, o.weight, o.completed_at, o.started_at, o.duration, o.distance)
       AND e.entry_date IS NOT NULL;
  END IF;
  RETURN NULL;
END;
$$;


--
-- Name: record_calorie_rule_change(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_calorie_rule_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $_$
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
$_$;


--
-- Name: refresh_openfoodfacts_sync_queue(uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.refresh_openfoodfacts_sync_queue(changed_food_ids uuid[]) RETURNS void
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF COALESCE(CARDINALITY(changed_food_ids), 0) = 0 THEN
    RETURN;
  END IF;

  DELETE FROM public.openfoodfacts_sync_queue queue
   WHERE queue.food_id = ANY(changed_food_ids)
     AND NOT EXISTS (
       SELECT 1
         FROM public.eligible_openfoodfacts_foods(changed_food_ids, NULL) eligible
        WHERE eligible.food_id = queue.food_id
     );

  INSERT INTO public.openfoodfacts_sync_queue (food_id, user_id)
  SELECT eligible.food_id, eligible.user_id
    FROM public.eligible_openfoodfacts_foods(changed_food_ids, NULL) eligible
  ON CONFLICT (food_id) DO UPDATE
  SET user_id = EXCLUDED.user_id,
      revision = nextval('public.openfoodfacts_sync_revision_seq'),
      status = 'pending',
      attempt_count = 0,
      next_attempt_at = NOW(),
      lease_expires_at = NULL,
      last_error = NULL,
      updated_at = NOW();
END;
$$;


--
-- Name: seed_global_providers_for_first_admin(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.seed_global_providers_for_first_admin() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
BEGIN
  -- Only seed if this user is the admin (first ever user)
  IF NEW.role = 'admin' AND NOT EXISTS (
    SELECT 1 FROM public.external_data_providers WHERE is_public = TRUE LIMIT 1
  ) THEN
    PERFORM public.create_global_default_providers(NEW.id);
    RAISE NOTICE 'Global default providers seeded for first admin: %', NEW.id;
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: set_app_context(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_app_context(p_user_id uuid, p_authenticated_user_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
BEGIN
  -- app.user_id is used by RLS to determine whose data is being accessed
  PERFORM set_config('app.user_id', p_user_id::text, false);
  
  -- app.authenticated_user_id is the actual logged-in user
  PERFORM set_config('app.authenticated_user_id', p_authenticated_user_id::text, false);
END;
$$;


--
-- Name: set_first_user_as_admin(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_first_user_as_admin() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM "user" WHERE role = 'admin') THEN
        -- Two first sign-ups at once: the second waits here until the first
        -- commits, then looks again and finds an admin.
        PERFORM pg_advisory_xact_lock(hashtext('sparkyfitness:first-admin'));
        IF NOT EXISTS (SELECT 1 FROM "user" WHERE role = 'admin')
           AND NOT EXISTS (
               SELECT 1
                 FROM "user" u
                 LEFT JOIN profiles p ON p.id = u.id
                WHERE NOT COALESCE(p.is_demo_account, false)
           )
        THEN
            NEW.role := 'admin';
            RAISE NOTICE 'First user detected: %, assigning admin role.', NEW.id;
        END IF;
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: set_medication_strength_changed_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_medication_strength_changed_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.strength_value IS DISTINCT FROM OLD.strength_value
     OR NEW.strength_unit IS DISTINCT FROM OLD.strength_unit THEN
    NEW.strength_changed_at := now();
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: set_openfoodfacts_backfill_on_global_enable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_openfoodfacts_backfill_on_global_enable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  UPDATE public.user_preferences
     SET openfoodfacts_backfill_pending = TRUE,
         updated_at = NOW()
   WHERE auto_contribute_openfoodfacts IS TRUE;
  RETURN NEW;
END;
$$;


--
-- Name: set_openfoodfacts_backfill_on_preference_insert(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_openfoodfacts_backfill_on_preference_insert() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.openfoodfacts_backfill_pending := NEW.auto_contribute_openfoodfacts;
  RETURN NEW;
END;
$$;


--
-- Name: set_openfoodfacts_backfill_on_preference_update(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_openfoodfacts_backfill_on_preference_update() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.auto_contribute_openfoodfacts IS DISTINCT FROM NEW.auto_contribute_openfoodfacts THEN
    NEW.openfoodfacts_backfill_pending := NEW.auto_contribute_openfoodfacts;
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: set_updated_at_timestamp(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_updated_at_timestamp() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;


--
-- Name: set_user_id(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_user_id(user_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
BEGIN
  PERFORM set_config('app.user_id', user_id::text, false);
END;
$$;


--
-- Name: sf_try_numeric(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.sf_try_numeric(txt text) RETURNS numeric
    LANGUAGE sql IMMUTABLE
    AS $_$
-- The regex alone is not enough: it accepts values like '1e1000000' whose ::numeric
-- cast raises out-of-range, which would error the whole report this helper exists to
-- protect. Bound the exponent so the cast can never overflow.
SELECT CASE
    WHEN txt ~ '^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]{1,4})?$'
     AND length(txt) <= 64 THEN txt::numeric
    ELSE NULL
END;
$_$;


--
-- Name: sf_volume_unit_to_ml(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.sf_volume_unit_to_ml(unit text) RETURNS numeric
    LANGUAGE sql IMMUTABLE
    AS $$
SELECT CASE lower(btrim(coalesce(unit, '')))
    WHEN 'ml'     THEN 1
    WHEN 'l'      THEN 1000
    WHEN 'liter'  THEN 1000
    WHEN 'liters' THEN 1000
    WHEN 'cup'    THEN 236.588
    WHEN 'cups'   THEN 236.588
    WHEN 'tbsp'   THEN 14.7868
    WHEN 'tsp'    THEN 4.92892
    WHEN 'fl oz'  THEN 29.5735
    WHEN 'floz'   THEN 29.5735
    WHEN 'fl_oz'  THEN 29.5735
    ELSE NULL          -- 'oz' is a WEIGHT ounce in the food vocabulary
END::numeric;
$$;


--
-- Name: FUNCTION sf_volume_unit_to_ml(unit text); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.sf_volume_unit_to_ml(unit text) IS 'Food serving unit -> millilitres, NULL for non-volume units. Returns NULL for ''oz'' by design: in the food vocabulary oz is a weight ounce. The water-container vocabulary is separate and treats oz as fluid.';


--
-- Name: social_allows_open_follow(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.social_allows_open_follow(p_user_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.social_profiles
    WHERE user_id = p_user_id AND open_follow
  );
$$;


--
-- Name: social_avatar_url(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.social_avatar_url(p_user_id uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT pr.avatar_url FROM public.profiles pr
  WHERE pr.id = p_user_id
    AND public.social_is_member(p_user_id)
    AND NOT public.social_is_blocked(p_user_id);
$$;


--
-- Name: social_comment_total(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.social_comment_total(p_post_id uuid) RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT COUNT(*)::int FROM public.social_comments c
  WHERE c.post_id = p_post_id AND public.can_view_social_post(p_post_id);
$$;


--
-- Name: social_follow_counts(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.social_follow_counts(p_user_id uuid) RETURNS TABLE(follower_count integer, following_count integer)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT
    (SELECT COUNT(*)::int FROM public.social_follows
      WHERE followee_id = p_user_id AND status = 'accepted'),
    (SELECT COUNT(*)::int FROM public.social_follows
      WHERE follower_id = p_user_id AND status = 'accepted')
  WHERE p_user_id = authenticated_user_id()
     OR (public.social_is_member(authenticated_user_id())
         AND public.social_is_member(p_user_id)
         AND NOT public.social_is_blocked(p_user_id));
$$;


--
-- Name: social_guard_moderation(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.social_guard_moderation() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF NULLIF(current_setting('app.authenticated_user_id', true), '') IS NOT NULL
     AND ((TG_OP = 'INSERT' AND NEW.hidden_at IS NOT NULL)
          OR (TG_OP = 'UPDATE' AND NEW.hidden_at IS DISTINCT FROM OLD.hidden_at)) THEN
    RAISE EXCEPTION 'hidden_at is set by moderation only' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: social_has_family_grant(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.social_has_family_grant(p_owner uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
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
$$;


--
-- Name: social_is_blocked(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.social_is_blocked(p_other uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.social_blocks b
    WHERE b.kind = 'block'
      AND ((b.user_id = authenticated_user_id() AND b.target_id = p_other)
        OR (b.user_id = p_other AND b.target_id = authenticated_user_id()))
  );
$$;


--
-- Name: social_is_child(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.social_is_child(p_user_id uuid) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $_$
DECLARE
  result boolean := FALSE;
BEGIN
  IF to_regprocedure('public.is_restricted_child(uuid)') IS NOT NULL THEN
    EXECUTE 'SELECT public.is_restricted_child($1)' INTO result USING p_user_id;
  END IF;
  RETURN COALESCE(result, FALSE);
END;
$_$;


--
-- Name: social_is_member(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.social_is_member(p_user_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (SELECT 1 FROM public.social_profiles WHERE user_id = p_user_id);
$$;


--
-- Name: social_owns_post(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.social_owns_post(p_post_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.social_posts p
    WHERE p.id = p_post_id AND p.user_id = authenticated_user_id()
  );
$$;


--
-- Name: social_post_row_visible(uuid, text, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.social_post_row_visible(p_author uuid, p_audience text, p_hidden_at timestamp with time zone) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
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
$$;


--
-- Name: trigger_set_timestamp(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.trigger_set_timestamp() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;


--
-- Name: update_external_data_providers_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_external_data_providers_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;


--
-- Name: update_timestamp(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_timestamp() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;


--
-- Name: update_updated_at_column(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_updated_at_column() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;


--
-- Name: xp_leaderboard(date, date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.xp_leaderboard(p_from date, p_to date) RETURNS TABLE(handle text, total_xp integer, period_xp integer, is_me boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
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
$$;


--
-- Name: xp_set_leaderboard_hidden(boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.xp_set_leaderboard_hidden(p_hidden boolean) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  UPDATE public.xp_leaderboard_members
     SET hidden = p_hidden
   WHERE user_id = authenticated_user_id()
     AND current_user_id() = authenticated_user_id()
     AND hidden <> p_hidden;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: users; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.users (
    id uuid NOT NULL,
    email text,
    password_hash text NOT NULL,
    raw_user_meta_data jsonb,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    role character varying(50) DEFAULT 'user'::character varying NOT NULL,
    password_reset_token character varying(255),
    password_reset_expires bigint,
    is_active boolean DEFAULT true,
    last_login_at timestamp with time zone,
    mfa_secret text,
    mfa_totp_enabled boolean DEFAULT false,
    mfa_email_enabled boolean DEFAULT false,
    mfa_recovery_codes jsonb,
    mfa_enforced boolean DEFAULT false,
    magic_link_token text,
    magic_link_expires timestamp with time zone,
    email_mfa_code text,
    email_mfa_expires_at timestamp with time zone
);


--
-- Name: account; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.account (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    account_id text NOT NULL,
    provider_id text NOT NULL,
    user_id uuid NOT NULL,
    access_token text,
    refresh_token text,
    id_token text,
    access_token_expires_at timestamp without time zone,
    refresh_token_expires_at timestamp without time zone,
    scope text,
    password text,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: TABLE account; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.account IS 'Better Auth account table - stores credentials and OIDC links';


--
-- Name: account_invites; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.account_invites (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email text NOT NULL,
    token_hash text NOT NULL,
    email_sent boolean DEFAULT false NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    accepted_at timestamp with time zone,
    revoked_at timestamp with time zone
);


--
-- Name: account_recovery_codes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.account_recovery_codes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    code_hash text NOT NULL,
    used_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: account_recovery_contacts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.account_recovery_contacts (
    user_id uuid NOT NULL,
    contact_user_id uuid,
    contact_email text NOT NULL,
    wait_days integer DEFAULT 7 NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    accepted_at timestamp with time zone,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    CONSTRAINT account_recovery_contacts_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text, 'active'::text]))),
    CONSTRAINT account_recovery_contacts_wait_days_check CHECK ((wait_days = ANY (ARRAY[3, 7, 14])))
);


--
-- Name: account_recovery_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.account_recovery_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    contact_user_id uuid NOT NULL,
    status text DEFAULT 'waiting'::text NOT NULL,
    available_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone,
    CONSTRAINT account_recovery_requests_status_check CHECK ((status = ANY (ARRAY['waiting'::text, 'cancelled'::text, 'completed'::text])))
);


--
-- Name: account_security_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.account_security_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    actor_user_id uuid,
    event_type text NOT NULL,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    event_day date DEFAULT ((now() AT TIME ZONE 'UTC'::text))::date NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: action_tags; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.action_tags (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    tag_code character varying(64) NOT NULL,
    label character varying(120) NOT NULL,
    action jsonb NOT NULL,
    ask_before_running boolean DEFAULT false NOT NULL,
    last_run_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id uuid,
    updated_by_user_id uuid,
    allow_amount_adjustment boolean DEFAULT false NOT NULL,
    allow_custom_timestamp boolean DEFAULT false NOT NULL,
    tap_to_log boolean DEFAULT false NOT NULL,
    preset_amounts jsonb,
    CONSTRAINT action_tags_action_check CHECK (((jsonb_typeof(action) = 'object'::text) AND (action ? 'type'::text))),
    CONSTRAINT action_tags_code_check CHECK ((char_length((tag_code)::text) >= 16))
);


--
-- Name: admin_activity_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.admin_activity_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    admin_user_id uuid,
    target_user_id uuid,
    action_type character varying(255) NOT NULL,
    details jsonb,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: ai_service_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ai_service_settings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    service_type text NOT NULL,
    service_name text NOT NULL,
    custom_url text,
    is_active boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    system_prompt text DEFAULT ''::text,
    model_name text,
    encrypted_api_key text,
    api_key_iv text,
    api_key_tag text,
    is_public boolean DEFAULT false CONSTRAINT ai_service_settings_is_global_not_null NOT NULL,
    chat_tool_profile text DEFAULT 'full'::text NOT NULL,
    supports_audio_input boolean DEFAULT false NOT NULL,
    reasoning_effort text DEFAULT 'medium'::text NOT NULL,
    request_timeout_seconds integer,
    CONSTRAINT ai_service_settings_chat_tool_profile_check CHECK ((chat_tool_profile = ANY (ARRAY['full'::text, 'core'::text]))),
    CONSTRAINT ai_service_settings_reasoning_effort_check CHECK ((reasoning_effort = ANY (ARRAY['low'::text, 'medium'::text, 'high'::text, 'xhigh'::text, 'max'::text]))),
    CONSTRAINT ai_service_settings_request_timeout_check CHECK (((request_timeout_seconds IS NULL) OR ((request_timeout_seconds >= 30) AND (request_timeout_seconds <= 1800)))),
    CONSTRAINT check_public_settings_user_id_null CHECK ((((is_public = true) AND (user_id IS NULL)) OR ((is_public = false) AND (user_id IS NOT NULL))))
);


--
-- Name: COLUMN ai_service_settings.supports_audio_input; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.ai_service_settings.supports_audio_input IS 'User/admin assertion that this configured model accepts audio input for voice transcription.';


--
-- Name: api_key; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.api_key (
    id text NOT NULL,
    name text,
    key text NOT NULL,
    reference_id uuid CONSTRAINT api_key_user_id_not_null NOT NULL,
    metadata text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    expires_at timestamp with time zone,
    last_used_at timestamp with time zone,
    start text,
    prefix text,
    refill_interval integer,
    refill_amount integer,
    last_refill_at timestamp with time zone,
    enabled boolean DEFAULT true,
    rate_limit_enabled boolean DEFAULT true,
    rate_limit_time_window integer DEFAULT 60000,
    rate_limit_max integer DEFAULT 100,
    request_count integer DEFAULT 0,
    remaining integer,
    last_request timestamp with time zone,
    permissions text,
    config_id text
);


--
-- Name: TABLE api_key; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.api_key IS 'Better Auth API key table - replaces legacy user_api_keys';


--
-- Name: COLUMN api_key.reference_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.api_key.reference_id IS 'Renamed from user_id to match Better Auth 1.5 API Key plugin requirement';


--
-- Name: COLUMN api_key.config_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.api_key.config_id IS 'Added for Better Auth 1.5 multi-config support';


--
-- Name: award_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.award_events (
    id character varying(60) NOT NULL,
    active boolean DEFAULT true NOT NULL,
    title character varying(60) NOT NULL,
    description character varying(280) NOT NULL,
    starts date NOT NULL,
    ends date NOT NULL,
    goal character varying(20) NOT NULL,
    target integer NOT NULL,
    icon character varying(20) NOT NULL,
    color character varying(20) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chk_award_events_dates CHECK ((ends >= starts)),
    CONSTRAINT chk_award_events_target CHECK ((target > 0))
);


--
-- Name: backup_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.backup_settings (
    id integer NOT NULL,
    backup_enabled boolean DEFAULT false NOT NULL,
    backup_days text[] DEFAULT '{}'::text[] NOT NULL,
    backup_time text DEFAULT '02:00'::text NOT NULL,
    retention_days integer DEFAULT 7 NOT NULL,
    last_backup_status text,
    last_backup_timestamp timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: backup_settings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.backup_settings_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: backup_settings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.backup_settings_id_seq OWNED BY public.backup_settings.id;


--
-- Name: bike_components; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.bike_components (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    bike_id uuid NOT NULL,
    component_type character varying(30) NOT NULL,
    name character varying(120) NOT NULL,
    installed_on date NOT NULL,
    expected_life_km numeric(9,2),
    expected_life_hours numeric(8,2),
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    retired_on date,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id uuid,
    updated_by_user_id uuid,
    CONSTRAINT bike_components_life_check CHECK ((((expected_life_km IS NOT NULL) OR (expected_life_hours IS NOT NULL)) AND ((expected_life_km IS NULL) OR (expected_life_km > (0)::numeric)) AND ((expected_life_hours IS NULL) OR (expected_life_hours > (0)::numeric)))),
    CONSTRAINT bike_components_retired_check CHECK (((((status)::text = 'retired'::text) = (retired_on IS NOT NULL)) AND ((retired_on IS NULL) OR (retired_on >= installed_on)))),
    CONSTRAINT bike_components_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'retired'::character varying])::text[]))),
    CONSTRAINT bike_components_type_check CHECK (((component_type)::text = ANY ((ARRAY['chain'::character varying, 'cassette'::character varying, 'tires'::character varying, 'brake_pads'::character varying, 'cables'::character varying, 'bar_tape'::character varying, 'custom'::character varying])::text[])))
);


--
-- Name: bikes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.bikes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    name character varying(120) NOT NULL,
    brand character varying(120),
    model character varying(120),
    purchase_date date,
    purchase_price numeric(10,2),
    starting_distance_km numeric(9,2) DEFAULT 0 NOT NULL,
    starting_moving_time_seconds integer DEFAULT 0 NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    is_default boolean DEFAULT false NOT NULL,
    retired_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id uuid,
    updated_by_user_id uuid,
    CONSTRAINT bikes_starting_check CHECK (((starting_distance_km >= (0)::numeric) AND (starting_moving_time_seconds >= 0))),
    CONSTRAINT bikes_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'retired'::character varying])::text[])))
);


--
-- Name: bowel_movements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.bowel_movements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    entry_date date NOT NULL,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    bristol_type smallint,
    amount character varying(10),
    colour character varying(10),
    urgency smallint,
    pain smallint,
    straining smallint DEFAULT 0 NOT NULL,
    incomplete boolean DEFAULT false NOT NULL,
    blood boolean DEFAULT false NOT NULL,
    mucus boolean DEFAULT false NOT NULL,
    duration_seconds integer,
    notes text,
    client_id uuid,
    source_symptom_entry_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id uuid,
    updated_by_user_id uuid,
    CONSTRAINT bowel_movements_amount_check CHECK (((amount)::text = ANY ((ARRAY['small'::character varying, 'medium'::character varying, 'large'::character varying])::text[]))),
    CONSTRAINT bowel_movements_bristol_type_check CHECK (((bristol_type >= 1) AND (bristol_type <= 7))),
    CONSTRAINT bowel_movements_colour_check CHECK (((colour)::text = ANY ((ARRAY['brown'::character varying, 'yellow'::character varying, 'green'::character varying, 'black'::character varying, 'red'::character varying, 'pale'::character varying])::text[]))),
    CONSTRAINT bowel_movements_duration_seconds_check CHECK (((duration_seconds >= 1) AND (duration_seconds <= 14400))),
    CONSTRAINT bowel_movements_pain_check CHECK (((pain >= 0) AND (pain <= 10))),
    CONSTRAINT bowel_movements_straining_check CHECK (((straining >= 0) AND (straining <= 2))),
    CONSTRAINT bowel_movements_urgency_check CHECK (((urgency >= 0) AND (urgency <= 3)))
);


--
-- Name: bowel_no_movement_days; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.bowel_no_movement_days (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    entry_date date NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id uuid,
    updated_by_user_id uuid
);


--
-- Name: breathing_patterns; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.breathing_patterns (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    name character varying(60) NOT NULL,
    inhale smallint NOT NULL,
    hold_in smallint DEFAULT 0 NOT NULL,
    exhale smallint NOT NULL,
    hold_out smallint DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT breathing_patterns_exhale_check CHECK (((exhale >= 1) AND (exhale <= 60))),
    CONSTRAINT breathing_patterns_hold_in_check CHECK (((hold_in >= 0) AND (hold_in <= 60))),
    CONSTRAINT breathing_patterns_hold_out_check CHECK (((hold_out >= 0) AND (hold_out <= 60))),
    CONSTRAINT breathing_patterns_inhale_check CHECK (((inhale >= 1) AND (inhale <= 60)))
);


--
-- Name: TABLE breathing_patterns; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.breathing_patterns IS 'Breathing patterns a person saved for the breathing guide, in seconds per step.';


--
-- Name: challenge_activity_cards; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.challenge_activity_cards (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    challenge_id uuid NOT NULL,
    user_id uuid NOT NULL,
    exercise_entry_id uuid NOT NULL,
    day date NOT NULL,
    activity_type character varying(30) NOT NULL,
    name character varying(255),
    minutes double precision DEFAULT 0 NOT NULL,
    distance_meters double precision,
    pace_seconds_per_km double precision,
    avg_heart_rate smallint,
    max_heart_rate smallint,
    points double precision DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: challenge_daily_scores; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.challenge_daily_scores (
    challenge_id uuid NOT NULL,
    user_id uuid NOT NULL,
    day date NOT NULL,
    total double precision DEFAULT 0 NOT NULL,
    effort double precision DEFAULT 0 NOT NULL,
    step_points double precision DEFAULT 0 NOT NULL,
    pr_bonus double precision DEFAULT 0 NOT NULL,
    streak_bonus double precision DEFAULT 0 NOT NULL,
    beat_average_bonus double precision DEFAULT 0 NOT NULL,
    minutes double precision DEFAULT 0 NOT NULL,
    steps integer DEFAULT 0 NOT NULL,
    workouts smallint DEFAULT 0 NOT NULL,
    eligible boolean DEFAULT true NOT NULL,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: challenge_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.challenge_members (
    challenge_id uuid NOT NULL,
    user_id uuid NOT NULL,
    role character varying(10) DEFAULT 'member'::character varying NOT NULL,
    display_name character varying(40) NOT NULL,
    goal_type character varying(20) DEFAULT 'stay_active'::character varying NOT NULL,
    share_routes boolean DEFAULT false NOT NULL,
    joined_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chk_challenge_members_display_name CHECK ((btrim((display_name)::text) <> ''::text)),
    CONSTRAINT chk_challenge_members_goal_type CHECK (((goal_type)::text = ANY ((ARRAY['lose_weight'::character varying, 'build_muscle'::character varying, 'endurance'::character varying, 'stay_active'::character varying])::text[]))),
    CONSTRAINT chk_challenge_members_role CHECK (((role)::text = ANY ((ARRAY['host'::character varying, 'member'::character varying])::text[])))
);


--
-- Name: challenge_results; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.challenge_results (
    challenge_id uuid NOT NULL,
    period_start date NOT NULL,
    period_end date NOT NULL,
    user_id uuid NOT NULL,
    display_name character varying(40) NOT NULL,
    rank smallint NOT NULL,
    total double precision NOT NULL,
    minutes double precision DEFAULT 0 NOT NULL,
    is_winner boolean DEFAULT false NOT NULL,
    reached_on date,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    finalized_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chk_challenge_results_period CHECK ((period_end >= period_start))
);


--
-- Name: challenge_rule_changes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.challenge_rule_changes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    seq bigint NOT NULL,
    challenge_id uuid NOT NULL,
    changed_by_user_id uuid,
    effective_from date NOT NULL,
    rules jsonb NOT NULL,
    previous_rules jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: challenge_rule_changes_seq_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.challenge_rule_changes ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.challenge_rule_changes_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: challenge_score_queue; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.challenge_score_queue (
    challenge_id uuid NOT NULL,
    user_id uuid NOT NULL,
    day date NOT NULL,
    queued_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: challenges; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.challenges (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_user_id uuid,
    name character varying(80) NOT NULL,
    description character varying(500),
    emoji character varying(16),
    template character varying(40),
    rules jsonb NOT NULL,
    rules_version smallint DEFAULT 1 NOT NULL,
    start_date date NOT NULL,
    end_date date,
    time_zone character varying(64) DEFAULT 'UTC'::character varying NOT NULL,
    member_limit smallint DEFAULT 50 NOT NULL,
    late_join boolean DEFAULT true NOT NULL,
    invite_code_hash character varying(64),
    invite_expires_at timestamp with time zone,
    ended_at timestamp with time zone,
    frozen_period_starts date[] DEFAULT '{}'::date[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chk_challenges_dates CHECK (((end_date IS NULL) OR (end_date >= start_date))),
    CONSTRAINT chk_challenges_length CHECK (((end_date IS NULL) OR ((end_date - start_date) < 365))),
    CONSTRAINT chk_challenges_member_limit CHECK (((member_limit >= 2) AND (member_limit <= 200))),
    CONSTRAINT chk_challenges_name CHECK ((btrim((name)::text) <> ''::text))
);


--
-- Name: check_in_measurement_sources; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.check_in_measurement_sources (
    check_in_measurement_id uuid NOT NULL,
    user_id uuid NOT NULL,
    field text NOT NULL,
    source text NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: TABLE check_in_measurement_sources; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.check_in_measurement_sources IS 'The source (manual, Withings, garmin, ...) of each value in check_in_measurements. No row means the source is unknown.';


--
-- Name: COLUMN check_in_measurement_sources.field; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.check_in_measurement_sources.field IS 'The check_in_measurements column the source wrote.';


--
-- Name: check_in_measurements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.check_in_measurements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    entry_date date DEFAULT CURRENT_DATE NOT NULL,
    weight numeric,
    neck numeric,
    waist numeric,
    hips numeric,
    steps integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    height numeric,
    body_fat_percentage numeric,
    created_by_user_id uuid,
    updated_by_user_id uuid,
    muscle_mass_kg numeric(5,2),
    bone_mass_kg numeric(5,2),
    body_water_percentage numeric(5,2),
    bmr numeric(6,1),
    resting_heart_rate smallint,
    body_water_mass_kg numeric,
    CONSTRAINT check_in_measurements_bmr_check CHECK (((bmr IS NULL) OR ((bmr >= (600)::numeric) AND (bmr <= (6000)::numeric)))),
    CONSTRAINT check_in_measurements_resting_heart_rate_check CHECK (((resting_heart_rate IS NULL) OR ((resting_heart_rate >= 25) AND (resting_heart_rate <= 250))))
);


--
-- Name: COLUMN check_in_measurements.bmr; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.check_in_measurements.bmr IS 'Basal Metabolic Rate (BMR) in kcal, measured from smart weight scale or synced from health provider. Applies only to its own entry_date; days without a reading fall back to the user''s BMR formula.';


--
-- Name: COLUMN check_in_measurements.body_water_mass_kg; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.check_in_measurements.body_water_mass_kg IS 'Water mass in kg, as received or calculated once from the paired or same-day weight. NULL when unknown. Independent of later weight edits.';


--
-- Name: check_in_photos; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.check_in_photos (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    check_in_measurement_id uuid,
    entry_date date NOT NULL,
    photo_type character varying(5) NOT NULL,
    file_path text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT check_in_photos_type_check CHECK (((photo_type)::text = ANY ((ARRAY['front'::character varying, 'back'::character varying, 'side'::character varying])::text[])))
);


--
-- Name: child_account_parents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.child_account_parents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    child_user_id uuid NOT NULL,
    parent_user_id uuid,
    parent_email text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    accepted_at timestamp with time zone,
    CONSTRAINT child_account_parents_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text, 'active'::text])))
);


--
-- Name: child_accounts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.child_accounts (
    child_user_id uuid NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    dob_editable_until timestamp with time zone NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: coach_nudges; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.coach_nudges (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    coach_id uuid NOT NULL,
    local_day date NOT NULL,
    checkin_slot time without time zone NOT NULL,
    rule_key text NOT NULL,
    because jsonb DEFAULT '[]'::jsonb NOT NULL,
    source text NOT NULL,
    template_key text,
    template_params jsonb,
    chat_message_id uuid NOT NULL,
    read_at timestamp with time zone,
    kind text DEFAULT 'gap'::text NOT NULL,
    reaction smallint,
    reaction_at timestamp with time zone,
    suggestion jsonb,
    suggestion_status text,
    suggestion_resolved_at timestamp with time zone,
    question text,
    question_ref text,
    answer jsonb,
    answered_at timestamp with time zone,
    exercise_entry_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chk_coach_nudges_kind CHECK ((kind = ANY (ARRAY['gap'::text, 'win'::text, 'outlook'::text]))),
    CONSTRAINT chk_coach_nudges_question CHECK (((question IS NULL) OR (question = ANY (ARRAY['energy'::text, 'mood'::text, 'focus'::text, 'habit_done'::text])))),
    CONSTRAINT chk_coach_nudges_reaction CHECK (((reaction IS NULL) OR (reaction = ANY (ARRAY['-1'::integer, 1])))),
    CONSTRAINT chk_coach_nudges_source CHECK ((source = ANY (ARRAY['ai'::text, 'template'::text, 'template_fallback'::text]))),
    CONSTRAINT chk_coach_nudges_suggestion CHECK ((((suggestion IS NULL) = (suggestion_status IS NULL)) AND ((suggestion_status IS NULL) OR (suggestion_status = ANY (ARRAY['pending'::text, 'applied'::text, 'dismissed'::text, 'expired'::text])))))
);


--
-- Name: coach_profile; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.coach_profile (
    user_id uuid NOT NULL,
    diet_type text,
    foods_avoid text,
    foods_prefer text,
    tone text,
    notes text,
    checkin_times time without time zone[] DEFAULT ARRAY['08:00:00'::time without time zone, '13:00:00'::time without time zone, '19:00:00'::time without time zone] NOT NULL,
    max_messages_per_day smallint DEFAULT 3 NOT NULL,
    paused_until date,
    pause_reason text,
    last_checkin_at timestamp with time zone,
    last_event_scan_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chk_coach_profile_diet_type CHECK (((diet_type IS NULL) OR (diet_type = ANY (ARRAY['omnivore'::text, 'vegetarian'::text, 'vegan'::text, 'pescatarian'::text, 'keto'::text, 'halal'::text, 'kosher'::text, 'other'::text])))),
    CONSTRAINT chk_coach_profile_lengths CHECK (((length(foods_avoid) <= 500) AND (length(foods_prefer) <= 500) AND (length(notes) <= 1000))),
    CONSTRAINT chk_coach_profile_max_messages CHECK (((max_messages_per_day >= 1) AND (max_messages_per_day <= 50))),
    CONSTRAINT chk_coach_profile_pause_reason CHECK (((pause_reason IS NULL) OR (pause_reason = ANY (ARRAY['sick'::text, 'travel'::text, 'injury'::text, 'other'::text])))),
    CONSTRAINT chk_coach_profile_times CHECK (((cardinality(checkin_times) >= 1) AND (cardinality(checkin_times) <= 4))),
    CONSTRAINT chk_coach_profile_tone CHECK (((tone IS NULL) OR (tone = ANY (ARRAY['friendly'::text, 'direct'::text, 'encouraging'::text, 'neutral'::text]))))
);


--
-- Name: custom_categories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.custom_categories (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    name character varying(50) NOT NULL,
    measurement_type character varying(50) NOT NULL,
    frequency text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    data_type text DEFAULT 'numeric'::text,
    created_by_user_id uuid,
    updated_by_user_id uuid,
    display_name character varying(100),
    is_routine boolean DEFAULT false NOT NULL,
    routine_group text,
    notes text,
    schedule_type text,
    schedule_days_of_week smallint[],
    schedule_interval_days integer,
    schedule_start_date date,
    reminder_times text[],
    is_archived boolean DEFAULT false NOT NULL,
    CONSTRAINT custom_categories_frequency_check CHECK ((frequency = ANY (ARRAY['All'::text, 'Daily'::text, 'Hourly'::text]))),
    CONSTRAINT custom_categories_notes_length_check CHECK (((notes IS NULL) OR (char_length(notes) <= 500))),
    CONSTRAINT custom_categories_routine_boolean_check CHECK (((NOT is_routine) OR (data_type = 'boolean'::text))),
    CONSTRAINT custom_categories_routine_group_length_check CHECK (((routine_group IS NULL) OR (char_length(routine_group) <= 40))),
    CONSTRAINT custom_categories_schedule_interval_days_check CHECK (((schedule_interval_days IS NULL) OR ((schedule_interval_days >= 1) AND (schedule_interval_days <= 365)))),
    CONSTRAINT custom_categories_schedule_type_check CHECK (((schedule_type IS NULL) OR (schedule_type = ANY (ARRAY['daily'::text, 'specific_days'::text, 'every_n_days'::text]))))
);


--
-- Name: COLUMN custom_categories.display_name; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.custom_categories.display_name IS 'User-editable display name for the category. If NULL, the name field is used for display. The name field serves as the stable identifier for syncing and lookups.';


--
-- Name: custom_food_source_config; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.custom_food_source_config (
    id integer DEFAULT 1 NOT NULL,
    name text NOT NULL,
    search_url_template text NOT NULL,
    method text DEFAULT 'GET'::text NOT NULL,
    headers_ciphertext text,
    headers_iv text,
    headers_auth_tag text,
    body_template text,
    results_path text DEFAULT ''::text NOT NULL,
    field_map jsonb DEFAULT '{}'::jsonb NOT NULL,
    nutrition_basis text DEFAULT 'perServing'::text NOT NULL,
    updated_by_user_id uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT custom_food_source_config_method_check CHECK ((method = ANY (ARRAY['GET'::text, 'POST'::text]))),
    CONSTRAINT custom_food_source_config_nutrition_basis_check CHECK ((nutrition_basis = ANY (ARRAY['per100g'::text, 'perServing'::text]))),
    CONSTRAINT custom_food_source_config_single_row CHECK ((id = 1))
);


--
-- Name: custom_measurements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.custom_measurements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    category_id uuid NOT NULL,
    value text NOT NULL,
    entry_date date NOT NULL,
    entry_hour integer,
    entry_timestamp timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    notes text,
    created_by_user_id uuid,
    updated_by_user_id uuid,
    source character varying(50) DEFAULT 'manual'::character varying NOT NULL
);


--
-- Name: custom_reports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.custom_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    name text NOT NULL,
    config jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT custom_reports_config_check CHECK ((jsonb_typeof(config) = 'object'::text)),
    CONSTRAINT custom_reports_name_check CHECK (((char_length(btrim(name)) >= 1) AND (char_length(btrim(name)) <= 80)))
);


--
-- Name: TABLE custom_reports; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.custom_reports IS 'A person''s saved report definitions for Reports > Custom. Owner-only; formulas are stored as text and evaluated by the apps, never by the server.';


--
-- Name: custom_run_programs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.custom_run_programs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    name character varying(60) NOT NULL,
    activity character varying(10) DEFAULT 'run'::character varying NOT NULL,
    workouts jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT custom_run_programs_activity_check CHECK (((activity)::text = ANY ((ARRAY['run'::character varying, 'walk'::character varying])::text[])))
);


--
-- Name: cycle_daily_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cycle_daily_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    entry_date date NOT NULL,
    flow_level character varying(20),
    product_usage jsonb DEFAULT '{}'::jsonb NOT NULL,
    cervical_mucus character varying(20),
    unusual_discharge text[] DEFAULT '{}'::text[] NOT NULL,
    energy smallint,
    libido smallint,
    notes text,
    custom_fields jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    intercourse boolean,
    intercourse_protected boolean,
    cervical_position character varying(30)
);


--
-- Name: cycle_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cycle_settings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    mode character varying(20) DEFAULT 'standard'::character varying NOT NULL,
    avg_cycle_length_override smallint,
    avg_period_length_override smallint,
    luteal_phase_length smallint DEFAULT 14 NOT NULL,
    birth_control_method character varying(20) DEFAULT 'none'::character varying NOT NULL,
    conditions text[] DEFAULT '{}'::text[] NOT NULL,
    show_fertile_window boolean DEFAULT true NOT NULL,
    preferred_products text[] DEFAULT '{pad,tampon}'::text[] NOT NULL,
    dismissed_prompts text[] DEFAULT '{}'::text[] NOT NULL,
    terminology character varying(20) DEFAULT 'default'::character varying NOT NULL,
    discreet_mode boolean DEFAULT false NOT NULL,
    onboarded_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: cycle_test_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cycle_test_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    entry_date date NOT NULL,
    tested_at timestamp with time zone DEFAULT now() NOT NULL,
    test_type character varying(10) NOT NULL,
    result character varying(10) NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    tc_ratio numeric(4,2)
);


--
-- Name: cycles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cycles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    start_date date NOT NULL,
    end_date date,
    period_length smallint,
    cycle_length smallint,
    is_excluded boolean DEFAULT false NOT NULL,
    source character varying(20) DEFAULT 'derived'::character varying NOT NULL,
    birth_control_method character varying(20),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: daily_completeness_status; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.daily_completeness_status (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    entry_date date NOT NULL,
    category text NOT NULL,
    status text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT daily_completeness_status_category_check CHECK ((category = ANY (ARRAY['food'::text, 'drinks'::text, 'medication'::text, 'supplements'::text]))),
    CONSTRAINT daily_completeness_status_status_check CHECK ((status = ANY (ARRAY['complete'::text, 'complete_none'::text, 'partial'::text])))
);


--
-- Name: daily_health_metrics; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.daily_health_metrics (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    entry_date date NOT NULL,
    source_provider text NOT NULL,
    device_name text,
    total_steps integer,
    step_goal integer,
    total_distance_meters numeric(10,2),
    floors_ascended integer,
    floors_descended integer,
    active_calories numeric(8,2),
    bmr_calories numeric(8,2),
    total_calories numeric(8,2),
    highly_active_seconds integer,
    active_seconds integer,
    sedentary_seconds integer,
    moderate_intensity_minutes integer,
    vigorous_intensity_minutes integer,
    exercise_minutes integer,
    stand_hours integer,
    resting_heart_rate integer,
    heart_rate_recovery_1min integer,
    vo2_max numeric(4,1),
    fitness_age numeric(4,1),
    lactate_threshold_bpm integer,
    lactate_threshold_speed_mps numeric(6,2),
    walking_asymmetry_percentage numeric(5,2),
    hill_score integer,
    race_prediction_5k_seconds integer,
    race_prediction_10k_seconds integer,
    race_prediction_half_marathon_seconds integer,
    race_prediction_marathon_seconds integer,
    recovery_time_hours integer,
    training_readiness_score integer,
    endurance_score integer,
    weekly_training_load numeric(7,2),
    acute_training_load numeric(7,2),
    chronic_training_load numeric(7,2),
    acwr_ratio numeric(4,2),
    avg_stress_level integer,
    max_stress_level integer,
    body_battery_charged integer,
    body_battery_drained integer,
    body_battery_highest integer,
    body_battery_lowest integer,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    total_calories_captured_at timestamp with time zone,
    total_mindful_minutes integer,
    total_calories_resting numeric
);


--
-- Name: COLUMN daily_health_metrics.recovery_time_hours; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.daily_health_metrics.recovery_time_hours IS 'Recovery time in whole hours. Garmin rows were converted from minutes by migration 20261207120000 [garmin-minutes-converted].';


--
-- Name: daily_sleep_need; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.daily_sleep_need (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    target_date date NOT NULL,
    calculated_at timestamp with time zone DEFAULT now(),
    baseline_need numeric(4,2) NOT NULL,
    strain_addition numeric(4,2) DEFAULT 0,
    debt_addition numeric(4,2) DEFAULT 0,
    nap_subtraction numeric(4,2) DEFAULT 0,
    total_need numeric(4,2) NOT NULL,
    training_load_score numeric(5,2),
    current_debt_hours numeric(4,2),
    nap_minutes integer DEFAULT 0,
    recovery_score_yesterday integer
);


--
-- Name: TABLE daily_sleep_need; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.daily_sleep_need IS 'Daily sleep need cache with WHOOP-style decomposition';


--
-- Name: daily_walking_loads; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.daily_walking_loads (
    user_id uuid NOT NULL,
    kind text NOT NULL,
    entry_date date NOT NULL,
    walking_load double precision NOT NULL,
    inputs_key text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT daily_walking_loads_kind_check CHECK ((kind = ANY (ARRAY['training'::text, 'strain'::text]))),
    CONSTRAINT daily_walking_loads_load_check CHECK ((walking_load >= (0)::double precision))
);


--
-- Name: day_classification_cache; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.day_classification_cache (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    day_of_week smallint NOT NULL,
    classified_as character varying(10) NOT NULL,
    mean_wake_hour numeric(5,2),
    variance_minutes numeric(6,2),
    sample_count integer,
    last_updated timestamp with time zone DEFAULT now(),
    CONSTRAINT day_classification_cache_classified_as_check CHECK (((classified_as)::text = ANY ((ARRAY['workday'::character varying, 'freeday'::character varying])::text[]))),
    CONSTRAINT day_classification_cache_day_of_week_check CHECK (((day_of_week >= 0) AND (day_of_week <= 6)))
);


--
-- Name: TABLE day_classification_cache; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.day_classification_cache IS 'Automatic weekday classification cache';


--
-- Name: COLUMN day_classification_cache.day_of_week; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.day_classification_cache.day_of_week IS '0=Sun, 1=Mon, 2=Tue, 3=Wed, 4=Thu, 5=Fri, 6=Sat';


--
-- Name: exercise_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.exercise_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    exercise_id uuid,
    duration_minutes numeric NOT NULL,
    calories_burned numeric NOT NULL,
    entry_date date DEFAULT CURRENT_DATE,
    notes text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    workout_plan_assignment_id integer,
    image_url text,
    created_by_user_id uuid,
    exercise_name text,
    calories_per_hour numeric,
    updated_by_user_id uuid,
    category text,
    source character varying(50),
    source_id character varying(255),
    force character varying(50),
    level character varying(50),
    mechanic character varying(50),
    equipment text,
    primary_muscles text,
    secondary_muscles text,
    instructions text,
    images text,
    distance numeric,
    avg_heart_rate numeric,
    exercise_preset_entry_id uuid,
    sort_order integer DEFAULT 0,
    steps integer,
    water_estimated integer,
    superset_group integer,
    entry_time time without time zone,
    modality text,
    max_heart_rate numeric,
    heart_rate_recovery_1min integer,
    avg_respiration_brpm numeric(5,2),
    max_respiration_brpm numeric(5,2),
    avg_speed_mps numeric(6,2),
    max_speed_mps numeric(6,2),
    avg_cadence numeric,
    max_cadence numeric,
    avg_power_watts numeric(6,2),
    max_power_watts numeric(6,2),
    normalized_power_watts numeric(6,2),
    tss_score numeric(6,2),
    intensity_factor numeric(4,3),
    ground_contact_time_ms numeric(5,1),
    vertical_oscillation_mm numeric(5,1),
    stride_length_cm numeric(5,1),
    avg_temperature_celsius numeric(4,1),
    max_temperature_celsius numeric(4,1),
    elevation_gain_meters numeric(7,2),
    elevation_loss_meters numeric(7,2),
    floors_climbed numeric,
    stroke_count integer,
    training_load numeric(6,2),
    aerobic_training_effect numeric(3,1),
    anaerobic_training_effect numeric(3,1),
    vo2_max_estimate numeric(4,1),
    moving_time_seconds integer,
    elapsed_time_seconds integer,
    work_time_seconds integer,
    resting_calories numeric(8,2),
    active_calories numeric(8,2),
    avg_moving_speed_mps numeric(6,2),
    min_elevation_meters numeric(7,2),
    max_elevation_meters numeric(7,2),
    weather_temp_celsius numeric(4,1),
    weather_condition text,
    weather_wind_speed_mps numeric(5,2),
    weather_humidity_percentage numeric(5,2),
    gear_name text,
    gear_external_id text,
    watch_telemetry_observed_at timestamp with time zone,
    watch_duration_minutes numeric,
    record_timezone text,
    shoe_id uuid,
    manual_fields text[],
    workout_effort smallint,
    calories_applied numeric,
    calorie_link_id uuid,
    calorie_link_resolution text,
    health_activity_type text,
    load_convention text DEFAULT 'total'::text NOT NULL,
    exclude_from_vo2_estimate boolean,
    hr_source text,
    calorie_link_role text,
    bike_id uuid,
    bodyweight_percentage numeric(5,2) DEFAULT 100 NOT NULL,
    link_supplies text[],
    CONSTRAINT chk_exercise_entries_calorie_link_resolution CHECK (((calorie_link_resolution IS NULL) OR (calorie_link_resolution = ANY (ARRAY['sparkyfitness'::text, 'synced'::text, 'higher'::text, 'lower'::text, 'average'::text, 'custom'::text])))),
    CONSTRAINT chk_exercise_entries_calories_applied CHECK (((calories_applied IS NULL) OR (calories_applied >= (0)::numeric))),
    CONSTRAINT chk_exercise_entries_workout_effort CHECK (((workout_effort IS NULL) OR ((workout_effort >= 1) AND (workout_effort <= 10)))),
    CONSTRAINT exercise_entries_health_activity_type_format_check CHECK (((health_activity_type IS NULL) OR (health_activity_type ~ '^[a-z][a-z_]{1,39}$'::text))),
    CONSTRAINT exercise_entries_hr_source_check CHECK (((hr_source IS NULL) OR (hr_source = ANY (ARRAY['watch'::text, 'headphones'::text])))),
    CONSTRAINT exercise_entries_link_supplies_check CHECK ((link_supplies <@ ARRAY['exercises'::text, 'route'::text, 'heart_rate'::text])),
    CONSTRAINT exercise_entries_modality_check CHECK ((modality = ANY (ARRAY['weight_reps'::text, 'reps_only'::text, 'bodyweight_reps'::text, 'weight_duration'::text, 'weight_distance'::text, 'duration'::text, 'duration_distance'::text])))
);


--
-- Name: COLUMN exercise_entries.steps; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.exercise_entries.steps IS 'Number of steps recorded during this activity, sourced from Garmin or other providers.';


--
-- Name: COLUMN exercise_entries.superset_group; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.exercise_entries.superset_group IS 'Client-assigned superset group key, scoped to the parent exercise_preset_entry. NULL = not in a superset. Members share the value and are kept adjacent via sort_order.';


--
-- Name: COLUMN exercise_entries.entry_time; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.exercise_entries.entry_time IS 'Optional wall-clock local start time of the exercise session (no timezone). NULL = not recorded.';


--
-- Name: COLUMN exercise_entries.record_timezone; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.exercise_entries.record_timezone IS 'IANA timezone entry_time is expressed in (e.g. America/New_York). NULL when unknown; read paths fall back to the profile timezone.';


--
-- Name: COLUMN exercise_entries.health_activity_type; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.exercise_entries.health_activity_type IS 'Snapshot of exercises.health_activity_type when the entry was created (#1750); used once the exercise is deleted.';


--
-- Name: COLUMN exercise_entries.load_convention; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.exercise_entries.load_convention IS 'Copy of the exercise load_convention at logging time; updated for the owner''s entries when the exercise setting changes.';


--
-- Name: exercise_entry_activity_details; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.exercise_entry_activity_details (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    exercise_entry_id uuid,
    provider_name text NOT NULL,
    detail_type text NOT NULL,
    detail_data jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    created_by_user_id uuid,
    updated_by_user_id uuid,
    exercise_preset_entry_id uuid,
    CONSTRAINT chk_exercise_entry_id_or_preset_id CHECK ((((exercise_entry_id IS NOT NULL) AND (exercise_preset_entry_id IS NULL)) OR ((exercise_entry_id IS NULL) AND (exercise_preset_entry_id IS NOT NULL))))
);


--
-- Name: exercise_entry_distance_series; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.exercise_entry_distance_series (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    exercise_entry_id uuid NOT NULL,
    entry_date date NOT NULL,
    points jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: exercise_entry_edits; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.exercise_entry_edits (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    exercise_entry_id uuid,
    source text,
    source_id text,
    kind text NOT NULL,
    keep_from timestamp with time zone NOT NULL,
    keep_to timestamp with time zone NOT NULL,
    original jsonb NOT NULL,
    applied jsonb NOT NULL,
    created_by_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT exercise_entry_edits_kind_check CHECK ((kind = 'trim'::text)),
    CONSTRAINT exercise_entry_edits_window CHECK ((keep_to > keep_from))
);


--
-- Name: exercise_entry_gps_points; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.exercise_entry_gps_points (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    exercise_entry_id uuid NOT NULL,
    entry_date date NOT NULL,
    points jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: exercise_entry_hr_zones; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.exercise_entry_hr_zones (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    exercise_entry_id uuid NOT NULL,
    entry_date date NOT NULL,
    zone_index integer NOT NULL,
    zone_lower_bpm integer,
    zone_upper_bpm integer,
    seconds_in_zone integer NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    zone_method text,
    CONSTRAINT exercise_entry_hr_zones_zone_method_check CHECK (((zone_method IS NULL) OR (zone_method = ANY (ARRAY['percent_max'::text, 'heart_rate_reserve'::text, 'custom'::text, 'device'::text]))))
);


--
-- Name: COLUMN exercise_entry_hr_zones.zone_method; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.exercise_entry_hr_zones.zone_method IS 'Method the zone bounds were computed with when stored; device = zones supplied by the recording device (Garmin, Apple).';


--
-- Name: exercise_entry_laps; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.exercise_entry_laps (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    exercise_entry_id uuid NOT NULL,
    entry_date date NOT NULL,
    lap_index integer NOT NULL,
    start_time timestamp with time zone NOT NULL,
    end_time timestamp with time zone NOT NULL,
    duration_seconds integer NOT NULL,
    distance_meters numeric(10,2),
    calories numeric(8,2),
    avg_heart_rate numeric,
    max_heart_rate numeric,
    avg_respiration_brpm numeric(5,2),
    max_respiration_brpm numeric(5,2),
    avg_speed_mps numeric(6,2),
    max_speed_mps numeric(6,2),
    avg_cadence numeric,
    avg_power_watts numeric(6,2),
    elevation_gain_meters numeric(7,2),
    elevation_loss_meters numeric(7,2),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    moving_time_seconds integer,
    avg_moving_speed_mps numeric(6,2),
    lap_type text,
    CONSTRAINT chk_exercise_entry_laps_lap_type CHECK ((lap_type = ANY (ARRAY['warmup'::text, 'active'::text, 'recovery'::text, 'rest'::text, 'cooldown'::text])))
);


--
-- Name: exercise_entry_map_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.exercise_entry_map_lines (
    exercise_entry_id uuid NOT NULL,
    user_id uuid NOT NULL,
    sport character varying(30) NOT NULL,
    lines text[] NOT NULL,
    distance_meters double precision NOT NULL,
    track_revision text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: exercise_entry_sets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.exercise_entry_sets (
    id integer NOT NULL,
    exercise_entry_id uuid NOT NULL,
    set_number integer NOT NULL,
    set_type text DEFAULT 'Working Set'::text,
    reps integer,
    weight numeric(10,2),
    duration integer,
    rest_time integer,
    notes text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    rpe numeric(3,1),
    completed_at timestamp with time zone,
    is_pr boolean DEFAULT false NOT NULL,
    distance numeric,
    rir numeric(3,1),
    started_at timestamp with time zone,
    side text,
    planned jsonb
);


--
-- Name: COLUMN exercise_entry_sets.rpe; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.exercise_entry_sets.rpe IS 'Rate of Perceived Exertion (usually 1-10 scale)';


--
-- Name: COLUMN exercise_entry_sets.completed_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.exercise_entry_sets.completed_at IS 'Client-recorded moment the set was checked off during a live workout. NULL = not completed.';


--
-- Name: COLUMN exercise_entry_sets.is_pr; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.exercise_entry_sets.is_pr IS 'Whether this set was a personal record (heavier than the prior best weight, or more reps at the top weight) when checked off during a live workout. Warmup sets never earn PRs.';


--
-- Name: COLUMN exercise_entry_sets.rir; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.exercise_entry_sets.rir IS 'Reps In Reserve (0-10 scale)';


--
-- Name: COLUMN exercise_entry_sets.started_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.exercise_entry_sets.started_at IS 'Client-recorded moment the set was started during a live workout. NULL = no start recorded. An update that omits the field keeps the stored value.';


--
-- Name: COLUMN exercise_entry_sets.side; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.exercise_entry_sets.side IS 'Side the set was performed on: left or right. NULL = both sides together (bilateral).';


--
-- Name: COLUMN exercise_entry_sets.planned; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.exercise_entry_sets.planned IS 'The template''s targets when the workout was started: {duration (s), distance (km), pace (s/km), rpe}. NULL = no plan.';


--
-- Name: exercise_entry_sets_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.exercise_entry_sets_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: exercise_entry_sets_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.exercise_entry_sets_id_seq OWNED BY public.exercise_entry_sets.id;


--
-- Name: exercise_equipment_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.exercise_equipment_links (
    user_id uuid NOT NULL,
    exercise_id uuid NOT NULL,
    bar_id character varying(64),
    gym_machine_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT exercise_equipment_links_one_target CHECK ((num_nonnulls(bar_id, gym_machine_id) = 1))
);


--
-- Name: exercise_movement_guides; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.exercise_movement_guides (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    exercise_id uuid NOT NULL,
    source character varying(10) NOT NULL,
    view character varying(10) NOT NULL,
    guide jsonb NOT NULL,
    reps_taught integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id uuid,
    updated_by_user_id uuid,
    CONSTRAINT exercise_movement_guides_guide_check CHECK ((jsonb_typeof(guide) = 'object'::text)),
    CONSTRAINT exercise_movement_guides_source_check CHECK (((source)::text = ANY ((ARRAY['camera'::character varying, 'watch'::character varying])::text[]))),
    CONSTRAINT exercise_movement_guides_view_check CHECK (((view)::text = ANY ((ARRAY['front'::character varying, 'side'::character varying, 'diagonal'::character varying, 'wrist'::character varying])::text[])))
);


--
-- Name: exercise_preset_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.exercise_preset_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    workout_preset_id integer,
    name character varying(255) NOT NULL,
    description text,
    entry_date date NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    created_by_user_id uuid,
    notes text,
    source text DEFAULT 'manual'::text NOT NULL,
    location character varying(255),
    workout_format character varying(20) DEFAULT 'standard'::character varying NOT NULL,
    source_id text,
    finished_at timestamp with time zone,
    revision integer DEFAULT 1 NOT NULL,
    CONSTRAINT chk_exercise_preset_entries_format CHECK (((workout_format)::text = ANY ((ARRAY['standard'::character varying, 'interval'::character varying, 'tabata'::character varying, 'amrap'::character varying, 'emom'::character varying, 'for_time'::character varying])::text[])))
);


--
-- Name: COLUMN exercise_preset_entries.location; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.exercise_preset_entries.location IS 'Optional location or gym name for the workout session';


--
-- Name: COLUMN exercise_preset_entries.workout_format; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.exercise_preset_entries.workout_format IS 'Workout format of the source preset at the time the session was logged; not updated when the preset is edited or deleted';


--
-- Name: COLUMN exercise_preset_entries.finished_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.exercise_preset_entries.finished_at IS 'Client-stamped moment the live workout session was ended. NULL = still planned or in progress. Split point between the derived partial and completed statuses.';


--
-- Name: COLUMN exercise_preset_entries.revision; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.exercise_preset_entries.revision IS 'Monotonic write counter for optimistic concurrency, incremented on every update. A client presenting an older revision is rejected with 409 instead of overwriting newer edits.';


--
-- Name: exercises; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.exercises (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    category text DEFAULT 'general'::text,
    calories_per_hour numeric DEFAULT 300,
    description text,
    user_id uuid,
    is_custom boolean DEFAULT false,
    shared_with_public boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    source_external_id text,
    source character varying(50) NOT NULL,
    source_id character varying(255),
    force character varying(50),
    level character varying(50),
    mechanic character varying(50),
    equipment text,
    primary_muscles text,
    secondary_muscles text,
    instructions text,
    images text,
    is_quick_exercise boolean DEFAULT false,
    modality text DEFAULT 'weight_reps'::text NOT NULL,
    health_activity_type text,
    load_convention text DEFAULT 'total'::text NOT NULL,
    bodyweight_percentage numeric(5,2) DEFAULT 100 NOT NULL,
    distance_unit text,
    CONSTRAINT exercises_bodyweight_percentage_check CHECK (((bodyweight_percentage > (0)::numeric) AND (bodyweight_percentage <= (200)::numeric))),
    CONSTRAINT exercises_health_activity_type_format_check CHECK (((health_activity_type IS NULL) OR (health_activity_type ~ '^[a-z][a-z_]{1,39}$'::text))),
    CONSTRAINT exercises_modality_check CHECK ((modality = ANY (ARRAY['weight_reps'::text, 'reps_only'::text, 'bodyweight_reps'::text, 'weight_duration'::text, 'weight_distance'::text, 'duration'::text, 'duration_distance'::text])))
);


--
-- Name: COLUMN exercises.health_activity_type; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.exercises.health_activity_type IS 'Apple Health / Health Connect activity type key for write-back (#1750); NULL = automatic.';


--
-- Name: COLUMN exercises.load_convention; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.exercises.load_convention IS 'How logged weight and reps count toward volume: total, per_hand (weight is one of two dumbbells) or per_side (reps are per side).';


--
-- Name: COLUMN exercises.distance_unit; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.exercises.distance_unit IS 'Unit this exercise''s distance is typed and shown in: km, miles or m. NULL = the account''s distance unit. Stored distances stay in km.';


--
-- Name: external_data_providers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.external_data_providers (
    id uuid DEFAULT gen_random_uuid() CONSTRAINT food_data_providers_id_not_null NOT NULL,
    user_id uuid CONSTRAINT food_data_providers_user_id_not_null NOT NULL,
    provider_name text CONSTRAINT food_data_providers_provider_name_not_null NOT NULL,
    provider_type text CONSTRAINT food_data_providers_provider_type_not_null NOT NULL,
    app_id text,
    app_key text,
    is_active boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    encrypted_app_id text,
    app_id_iv text,
    app_id_tag text,
    encrypted_app_key text,
    app_key_iv text,
    app_key_tag text,
    base_url text,
    token_expires_at timestamp with time zone,
    external_user_id text,
    encrypted_garth_dump text,
    garth_dump_iv text,
    garth_dump_tag text,
    encrypted_access_token text,
    access_token_iv text,
    access_token_tag text,
    encrypted_refresh_token text,
    refresh_token_iv text,
    refresh_token_tag text,
    scope text,
    last_sync_at timestamp with time zone,
    sync_frequency text DEFAULT 'manual'::text,
    oauth_state text,
    sort_order integer,
    is_public boolean DEFAULT false NOT NULL,
    sync_started_at timestamp with time zone,
    fit_downloads_day date,
    fit_downloads_used integer DEFAULT 0 NOT NULL,
    provider_options jsonb,
    sync_attempted_at timestamp with time zone
);


--
-- Name: COLUMN external_data_providers.provider_type; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.external_data_providers.provider_type IS 'References the external_provider_types table. Refactored from a CHECK constraint to a lookup table.';


--
-- Name: COLUMN external_data_providers.sort_order; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.external_data_providers.sort_order IS 'Manual display order for provider selection UI (lower value appears first).';


--
-- Name: external_provider_types; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.external_provider_types (
    id character varying(50) NOT NULL,
    display_name character varying(100) NOT NULL,
    description text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    is_strictly_private boolean DEFAULT true,
    categories character varying(50)[],
    required_fields character varying(50)[],
    field_labels jsonb,
    supports_barcode boolean DEFAULT false NOT NULL
);


--
-- Name: family_access; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.family_access (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_user_id uuid NOT NULL,
    family_user_id uuid,
    family_email text NOT NULL,
    access_permissions jsonb DEFAULT '{"can_manage_diary": false, "can_view_food_library": false, "can_view_exercise_library": false}'::jsonb NOT NULL,
    access_start_date timestamp with time zone DEFAULT now() NOT NULL,
    access_end_date timestamp with time zone,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    status text DEFAULT 'pending'::text,
    is_parent_link boolean DEFAULT false NOT NULL,
    CONSTRAINT family_access_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text, 'active'::text, 'inactive'::text])))
);


--
-- Name: fasting_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fasting_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    start_time timestamp with time zone NOT NULL,
    end_time timestamp with time zone,
    target_end_time timestamp with time zone,
    duration_minutes integer,
    fasting_type character varying(50),
    status character varying(20),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    client_id uuid,
    outcome text,
    end_reason text,
    secondary_reasons text[],
    difficulty smallint,
    notes text,
    CONSTRAINT fasting_logs_difficulty_check CHECK (((difficulty >= 0) AND (difficulty <= 10))),
    CONSTRAINT fasting_logs_end_reason_check CHECK ((end_reason = ANY (ARRAY['target_reached'::text, 'hunger'::text, 'cravings'::text, 'social'::text, 'work'::text, 'travel'::text, 'exercise'::text, 'felt_unwell'::text, 'medication'::text, 'consumed_calories'::text, 'forgot'::text, 'chose_to_end'::text, 'sleep_schedule'::text, 'other'::text]))),
    CONSTRAINT fasting_logs_notes_check CHECK ((char_length(notes) <= 1000)),
    CONSTRAINT fasting_logs_outcome_check CHECK ((outcome = ANY (ARRAY['completed'::text, 'ended_early'::text, 'extended'::text, 'interrupted'::text, 'manual'::text]))),
    CONSTRAINT fasting_logs_secondary_reasons_check CHECK ((secondary_reasons <@ ARRAY['target_reached'::text, 'hunger'::text, 'cravings'::text, 'social'::text, 'work'::text, 'travel'::text, 'exercise'::text, 'felt_unwell'::text, 'medication'::text, 'consumed_calories'::text, 'forgot'::text, 'chose_to_end'::text, 'sleep_schedule'::text, 'other'::text])),
    CONSTRAINT fasting_logs_status_check CHECK (((status)::text = ANY ((ARRAY['ACTIVE'::character varying, 'COMPLETED'::character varying, 'CANCELLED'::character varying])::text[])))
);


--
-- Name: COLUMN fasting_logs.client_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.fasting_logs.client_id IS 'Client-minted idempotency key from replayable clients. NULL for fasts not created with a client key.';


--
-- Name: COLUMN fasting_logs.outcome; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.fasting_logs.outcome IS 'How the fast ended: completed, ended_early, extended, interrupted or manual. Optional.';


--
-- Name: COLUMN fasting_logs.end_reason; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.fasting_logs.end_reason IS 'Main reason the fast ended. Optional.';


--
-- Name: COLUMN fasting_logs.secondary_reasons; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.fasting_logs.secondary_reasons IS 'Other reasons that contributed. Optional.';


--
-- Name: COLUMN fasting_logs.difficulty; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.fasting_logs.difficulty IS 'How hard the fast was, 0 (easy) to 10 (very hard). Optional.';


--
-- Name: COLUMN fasting_logs.notes; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.fasting_logs.notes IS 'Free-text note about how the fast ended. Optional.';


--
-- Name: fitness_tests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fitness_tests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    test_type character varying(10) NOT NULL,
    test_date date NOT NULL,
    exercise_entry_id uuid,
    distance_meters numeric(9,1) NOT NULL,
    duration_seconds integer NOT NULL,
    split_distance_meters numeric(9,1),
    result_value numeric(9,1) NOT NULL,
    threshold_pace_seconds_per_km integer NOT NULL,
    equivalent_5k_seconds integer NOT NULL,
    paces jsonb DEFAULT '{}'::jsonb NOT NULL,
    surface character varying(10) DEFAULT 'outdoor'::character varying NOT NULL,
    incline_percent numeric(3,1),
    incline_adjusted boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT fitness_tests_distance_meters_check CHECK ((distance_meters > (0)::numeric)),
    CONSTRAINT fitness_tests_duration_seconds_check CHECK ((duration_seconds > 0)),
    CONSTRAINT fitness_tests_incline_percent_check CHECK (((incline_percent IS NULL) OR ((incline_percent >= (0)::numeric) AND (incline_percent <= (15)::numeric)))),
    CONSTRAINT fitness_tests_split_distance_meters_check CHECK (((split_distance_meters IS NULL) OR (split_distance_meters >= (0)::numeric))),
    CONSTRAINT fitness_tests_surface_check CHECK (((surface)::text = ANY ((ARRAY['outdoor'::character varying, 'indoor'::character varying])::text[]))),
    CONSTRAINT fitness_tests_test_type_check CHECK (((test_type)::text = ANY ((ARRAY['5k'::character varying, '30min'::character varying, 'cooper'::character varying])::text[])))
);


--
-- Name: food_assistant_operations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.food_assistant_operations (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    task_id uuid NOT NULL,
    kind text NOT NULL,
    request_hash text NOT NULL,
    before_state jsonb NOT NULL,
    after_state jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: food_assistant_preferences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.food_assistant_preferences (
    user_id uuid NOT NULL,
    key text NOT NULL,
    value text NOT NULL,
    source_quote text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT food_assistant_preferences_key_check CHECK (((length(key) >= 1) AND (length(key) <= 100))),
    CONSTRAINT food_assistant_preferences_value_check CHECK (((length(value) >= 1) AND (length(value) <= 2000))),
    CONSTRAINT food_assistant_preferences_version_check CHECK ((version > 0))
);


--
-- Name: food_assistant_tasks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.food_assistant_tasks (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    kind text NOT NULL,
    title text NOT NULL,
    creation_hash text NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    checkpoint jsonb NOT NULL,
    result jsonb,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT food_assistant_tasks_check CHECK (((status <> 'complete'::text) OR (result IS NOT NULL))),
    CONSTRAINT food_assistant_tasks_checkpoint_check CHECK ((jsonb_typeof(checkpoint) = 'object'::text)),
    CONSTRAINT food_assistant_tasks_kind_check CHECK ((kind = ANY (ARRAY['recipe'::text, 'meal_plan'::text, 'diary'::text, 'shopping'::text, 'analysis'::text]))),
    CONSTRAINT food_assistant_tasks_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'running'::text, 'awaiting_input'::text, 'complete'::text, 'cancelled'::text, 'failed'::text]))),
    CONSTRAINT food_assistant_tasks_title_check CHECK (((length(title) >= 1) AND (length(title) <= 200))),
    CONSTRAINT food_assistant_tasks_version_check CHECK ((version > 0))
);


--
-- Name: food_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.food_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    food_id uuid,
    quantity numeric DEFAULT 1 NOT NULL,
    unit text DEFAULT 'g'::text,
    entry_date date DEFAULT CURRENT_DATE NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    variant_id uuid,
    meal_plan_template_id uuid,
    created_by_user_id uuid,
    food_name text,
    brand_name text,
    serving_size numeric,
    serving_unit text,
    calories numeric,
    protein numeric,
    carbs numeric,
    fat numeric,
    saturated_fat numeric,
    polyunsaturated_fat numeric,
    monounsaturated_fat numeric,
    trans_fat numeric,
    cholesterol numeric,
    sodium numeric,
    potassium numeric,
    dietary_fiber numeric,
    sugars numeric,
    vitamin_a numeric,
    vitamin_c numeric,
    calcium numeric,
    iron numeric,
    glycemic_index text,
    updated_by_user_id uuid,
    meal_id uuid,
    food_entry_meal_id uuid,
    custom_nutrients jsonb DEFAULT '{}'::jsonb,
    meal_type_id uuid NOT NULL,
    allergens text[],
    traces text[],
    source character varying(50),
    source_id character varying(255),
    entry_time time without time zone,
    images jsonb DEFAULT '[]'::jsonb NOT NULL,
    notes text,
    caffeine_mg numeric,
    water_ml numeric,
    alcohol_g numeric,
    cooked_quantity numeric,
    client_id uuid,
    added_sugars numeric,
    CONSTRAINT chk_food_or_meal_id CHECK (((food_id IS NULL) OR (meal_id IS NULL))),
    CONSTRAINT food_entries_cooked_quantity_positive CHECK (((cooked_quantity IS NULL) OR (cooked_quantity > (0)::numeric))),
    CONSTRAINT food_entries_images_is_array CHECK ((jsonb_typeof(images) = 'array'::text)),
    CONSTRAINT food_entries_serving_size_positive CHECK ((serving_size > (0)::numeric))
);


--
-- Name: COLUMN food_entries.source; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.food_entries.source IS 'Provider that produced this entry (e.g. ''health_connect''). NULL for manual/web entries.';


--
-- Name: COLUMN food_entries.source_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.food_entries.source_id IS 'Provider-stable record id for idempotent re-sync. NULL for manual/web entries.';


--
-- Name: COLUMN food_entries.entry_time; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.food_entries.entry_time IS 'Optional wall-clock local time of day the food was eaten (no timezone). NULL = not recorded.';


--
-- Name: COLUMN food_entries.notes; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.food_entries.notes IS 'Per-occurrence markdown note for a single diary entry. Never derived from foods.notes.';


--
-- Name: COLUMN food_entries.caffeine_mg; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.food_entries.caffeine_mg IS 'Log-time snapshot of the variant''s caffeine_mg. NULL on rows predating this column.';


--
-- Name: COLUMN food_entries.water_ml; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.food_entries.water_ml IS 'Log-time snapshot of the variant''s water_ml. NULL on rows predating this column.';


--
-- Name: COLUMN food_entries.alcohol_g; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.food_entries.alcohol_g IS 'Log-time snapshot of the variant''s alcohol_g. NULL on rows predating this column.';


--
-- Name: COLUMN food_entries.cooked_quantity; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.food_entries.cooked_quantity IS 'Cooked weight eaten, in the same unit as quantity (the raw weight). NULL when the entry was not weighed cooked.';


--
-- Name: COLUMN food_entries.client_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.food_entries.client_id IS 'Client-minted idempotency key from the mobile offline queue. NULL for entries not created through a replayable client.';


--
-- Name: COLUMN food_entries.added_sugars; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.food_entries.added_sugars IS 'Log-time snapshot of the variant''s added_sugars. NULL on rows predating this column or when the variant did not know it.';


--
-- Name: food_entry_meals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.food_entry_meals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    meal_template_id uuid,
    entry_date date NOT NULL,
    name character varying(255) NOT NULL,
    description text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    created_by_user_id uuid NOT NULL,
    updated_by_user_id uuid NOT NULL,
    quantity numeric DEFAULT 1.0 NOT NULL,
    unit text DEFAULT 'serving'::text,
    meal_type_id uuid NOT NULL,
    legacy_serving_unit_math boolean DEFAULT false NOT NULL,
    entry_time time without time zone,
    images jsonb DEFAULT '[]'::jsonb NOT NULL,
    notes text,
    entry_total_servings numeric,
    client_id uuid,
    CONSTRAINT food_entry_meals_entry_total_servings_positive CHECK (((entry_total_servings IS NULL) OR (entry_total_servings > (0)::numeric))),
    CONSTRAINT food_entry_meals_images_is_array CHECK ((jsonb_typeof(images) = 'array'::text))
);


--
-- Name: COLUMN food_entry_meals.quantity; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.food_entry_meals.quantity IS 'Amount of the meal consumed (e.g., 0.5 for half serving, 500 for 500ml)';


--
-- Name: COLUMN food_entry_meals.unit; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.food_entry_meals.unit IS 'Unit of measurement for the consumed quantity (should match meals.serving_unit)';


--
-- Name: COLUMN food_entry_meals.legacy_serving_unit_math; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.food_entry_meals.legacy_serving_unit_math IS 'TRUE for diary entries logged before the serving-model migration where unit=''serving'' had special-case multiplier semantics. Read by foodEntryService recompute/unscale paths.';


--
-- Name: COLUMN food_entry_meals.entry_time; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.food_entry_meals.entry_time IS 'Optional wall-clock local time of day the logged meal was eaten (no timezone). NULL = not recorded.';


--
-- Name: COLUMN food_entry_meals.notes; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.food_entry_meals.notes IS 'Per-occurrence markdown note for a single logged meal. Never derived from meals.notes.';


--
-- Name: COLUMN food_entry_meals.entry_total_servings; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.food_entry_meals.entry_total_servings IS 'Snapshotted total dish yield of the meal in its unit when logged. NULL falls back to the live meal template.';


--
-- Name: COLUMN food_entry_meals.client_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.food_entry_meals.client_id IS 'Client-minted idempotency key from the mobile offline queue. NULL for meals not created through a replayable client.';


--
-- Name: food_favorites; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.food_favorites (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    food_id uuid,
    meal_id uuid,
    created_at timestamp with time zone DEFAULT now(),
    CONSTRAINT food_favorites_one_target CHECK ((((food_id IS NOT NULL) AND (meal_id IS NULL)) OR ((food_id IS NULL) AND (meal_id IS NOT NULL))))
);


--
-- Name: food_source_sync_job_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.food_source_sync_job_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    job_id uuid NOT NULL,
    user_id uuid NOT NULL,
    food_id uuid NOT NULL,
    food_name text NOT NULL,
    provider_type text,
    status text DEFAULT 'pending'::text NOT NULL,
    outcome text,
    reason text,
    detail jsonb,
    attempts integer DEFAULT 0 NOT NULL,
    diary_entries_updated integer DEFAULT 0 NOT NULL,
    locked_at timestamp with time zone,
    claim_token uuid,
    processed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT food_source_sync_job_items_attempts_check CHECK (((attempts >= 0) AND (diary_entries_updated >= 0))),
    CONSTRAINT food_source_sync_job_items_outcome_check CHECK (((outcome IS NULL) OR (outcome = ANY (ARRAY['updated'::text, 'unchanged'::text, 'skipped'::text, 'failed'::text])))),
    CONSTRAINT food_source_sync_job_items_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'processing'::text, 'done'::text, 'cancelled'::text])))
);


--
-- Name: TABLE food_source_sync_job_items; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.food_source_sync_job_items IS 'One food inside a food_source_sync_jobs row, with its processing state and outcome (updated, unchanged, skipped with reason, or failed). Owner-only; food_name is snapshotted so results survive a food being removed.';


--
-- Name: food_source_sync_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.food_source_sync_jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    cancel_requested boolean DEFAULT false NOT NULL,
    options jsonb DEFAULT '{"sync_diary_photos": false, "update_diary_entries": false}'::jsonb NOT NULL,
    total_items integer DEFAULT 0 NOT NULL,
    processed_items integer DEFAULT 0 NOT NULL,
    updated_items integer DEFAULT 0 NOT NULL,
    unchanged_items integer DEFAULT 0 NOT NULL,
    skipped_items integer DEFAULT 0 NOT NULL,
    failed_items integer DEFAULT 0 NOT NULL,
    error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    started_at timestamp with time zone,
    finished_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT food_source_sync_jobs_counts_check CHECK (((total_items >= 0) AND (processed_items >= 0) AND (updated_items >= 0) AND (unchanged_items >= 0) AND (skipped_items >= 0) AND (failed_items >= 0))),
    CONSTRAINT food_source_sync_jobs_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'done'::text, 'failed'::text, 'cancelled'::text])))
);


--
-- Name: TABLE food_source_sync_jobs; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.food_source_sync_jobs IS 'One bulk "Sync from source" job for a person: options, progress counts and final status. Owner-only; finished jobs are swept after 7 days.';


--
-- Name: food_variants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.food_variants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    food_id uuid NOT NULL,
    serving_size numeric DEFAULT 1 NOT NULL,
    serving_unit text DEFAULT 'g'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    calories numeric DEFAULT 0,
    protein numeric DEFAULT 0,
    carbs numeric DEFAULT 0,
    fat numeric DEFAULT 0,
    saturated_fat numeric DEFAULT 0,
    polyunsaturated_fat numeric DEFAULT 0,
    monounsaturated_fat numeric DEFAULT 0,
    trans_fat numeric DEFAULT 0,
    cholesterol numeric DEFAULT 0,
    sodium numeric DEFAULT 0,
    potassium numeric DEFAULT 0,
    dietary_fiber numeric DEFAULT 0,
    sugars numeric DEFAULT 0,
    vitamin_a numeric DEFAULT 0,
    vitamin_c numeric DEFAULT 0,
    calcium numeric DEFAULT 0,
    iron numeric DEFAULT 0,
    is_default boolean DEFAULT false,
    glycemic_index text,
    custom_nutrients jsonb DEFAULT '{}'::jsonb,
    source text DEFAULT 'manual'::text NOT NULL,
    ai_confidence text,
    allergens text[],
    traces text[],
    caffeine_mg numeric DEFAULT 0,
    water_ml numeric DEFAULT 0,
    alcohol_g numeric DEFAULT 0,
    abv_percent numeric,
    added_sugars numeric,
    CONSTRAINT food_variants_abv_percent_range CHECK (((abv_percent IS NULL) OR ((abv_percent >= (0)::numeric) AND (abv_percent <= (100)::numeric)))),
    CONSTRAINT food_variants_added_sugars_nonnegative CHECK (((added_sugars IS NULL) OR (added_sugars >= (0)::numeric))),
    CONSTRAINT food_variants_ai_confidence_check CHECK (((ai_confidence = ANY (ARRAY['high'::text, 'medium'::text, 'low'::text])) OR (ai_confidence IS NULL))),
    CONSTRAINT food_variants_glycemic_index_check CHECK ((glycemic_index = ANY (ARRAY['None'::text, 'Very Low'::text, 'Low'::text, 'Medium'::text, 'High'::text, 'Very High'::text]))),
    CONSTRAINT food_variants_serving_size_positive CHECK ((serving_size > (0)::numeric)),
    CONSTRAINT food_variants_source_check CHECK ((source = ANY (ARRAY['manual'::text, 'ai_estimate'::text, 'imported'::text])))
);


--
-- Name: COLUMN food_variants.caffeine_mg; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.food_variants.caffeine_mg IS 'Caffeine in milligrams per serving_size of this variant. First-class column rather than a custom nutrient so it can be trended, goal-tracked, and imported from providers by alias (see shared/src/nutrients/micronutrientCatalog.ts, fixedField: caffeine_mg).';


--
-- Name: COLUMN food_variants.water_ml; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.food_variants.water_ml IS 'Water content in millilitres per serving_size of this variant. 0/NULL means "unknown"; readers then fall back to the logged volume when the entry''s unit is a volume unit (see public.sf_volume_unit_to_ml). NOTE: ''oz'' in the food unit vocabulary is a WEIGHT ounce and is NOT a volume fallback; ''fl oz'' is.';


--
-- Name: COLUMN food_variants.alcohol_g; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.food_variants.alcohol_g IS 'Grams of pure ethanol per serving_size. INFORMATIONAL ONLY -- never converted to calories; the calories column already includes them. Standard-drink counts are derived from user_preferences.standard_drink_grams, never stored.';


--
-- Name: COLUMN food_variants.abv_percent; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.food_variants.abv_percent IS 'Alcohol by volume, 0-100. Derivation metadata for alcohol_g (grams = volume_ml * abv/100 * 0.789), not a nutrient. NOTE: OpenFoodFacts'' alcohol_100g field is ABV and maps HERE, not to alcohol_g. USDA nutrient 1018 is grams/100 g and maps to alcohol_g.';


--
-- Name: COLUMN food_variants.added_sugars; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.food_variants.added_sugars IS 'Grams of added sugars per serving_size, like sugars. NULL = unknown, which is not the same as 0: an unknown value must not pass the added-sugar warnings.';


--
-- Name: foods; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.foods (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    name text NOT NULL,
    brand text,
    barcode text,
    provider_external_id text,
    is_custom boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    shared_with_public boolean DEFAULT false,
    provider_type text,
    is_quick_food boolean DEFAULT false NOT NULL,
    provider_verified boolean DEFAULT false NOT NULL,
    images jsonb DEFAULT '[]'::jsonb NOT NULL,
    notes text,
    client_id uuid,
    fruit_veg_legume_percent numeric,
    provider_nutriscore_grade text,
    nutri_score_category text,
    CONSTRAINT foods_fruit_veg_legume_percent_check CHECK (((fruit_veg_legume_percent IS NULL) OR ((fruit_veg_legume_percent >= (0)::numeric) AND (fruit_veg_legume_percent <= (100)::numeric)))),
    CONSTRAINT foods_images_is_array CHECK ((jsonb_typeof(images) = 'array'::text)),
    CONSTRAINT foods_nutri_score_category_check CHECK (((nutri_score_category IS NULL) OR (nutri_score_category = ANY (ARRAY['general'::text, 'beverage'::text, 'fat_oil_nut'::text, 'cheese'::text, 'red_meat'::text])))),
    CONSTRAINT foods_provider_nutriscore_grade_check CHECK (((provider_nutriscore_grade IS NULL) OR (provider_nutriscore_grade = ANY (ARRAY['a'::text, 'b'::text, 'c'::text, 'd'::text, 'e'::text]))))
);


--
-- Name: COLUMN foods.notes; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.foods.notes IS 'Owner-authored markdown reference note for this food (e.g. how it is ordered or prepared).';


--
-- Name: COLUMN foods.client_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.foods.client_id IS 'Client-minted idempotency key from the mobile offline queue. NULL for foods not created through a replayable client.';


--
-- Name: COLUMN foods.fruit_veg_legume_percent; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.foods.fruit_veg_legume_percent IS 'Share of fruit, vegetables and legumes (0-100) for the Nutri-Score positive component. NULL = unknown, scored as 0.';


--
-- Name: COLUMN foods.provider_nutriscore_grade; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.foods.provider_nutriscore_grade IS 'Nutri-Score grade as published by Open Food Facts. Set only by the server''s import path, never from a client payload. Preferred over the computed grade when present.';


--
-- Name: COLUMN foods.nutri_score_category; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.foods.nutri_score_category IS 'Which Nutri-Score algorithm applies: general, beverage, fat_oil_nut, cheese or red_meat. NULL = general. A volume serving unit never implies a beverage (soup and nut butters are measured by volume too).';


--
-- Name: garmin_exercise_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.garmin_exercise_links (
    user_id uuid NOT NULL,
    garmin_category character varying(100) NOT NULL,
    garmin_exercise character varying(150) DEFAULT ''::character varying NOT NULL,
    exercise_id uuid NOT NULL,
    sent_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: garmin_water_pushes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.garmin_water_pushes (
    user_id uuid NOT NULL,
    entry_date date NOT NULL,
    water_ml numeric(10,3) NOT NULL,
    pushed_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: garmin_weight_pushes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.garmin_weight_pushes (
    user_id uuid NOT NULL,
    entry_date date NOT NULL,
    weight_kg numeric NOT NULL,
    body_fat_percentage numeric,
    pushed_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: global_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.global_settings (
    id integer DEFAULT 1 NOT NULL,
    enable_email_password_login boolean DEFAULT true NOT NULL,
    is_oidc_active boolean DEFAULT false NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    mfa_mandatory boolean DEFAULT false,
    allow_user_ai_config boolean DEFAULT true NOT NULL,
    default_vision_ai_service_id uuid,
    allow_openfoodfacts_contributions boolean DEFAULT false NOT NULL,
    allow_private_network_ai boolean DEFAULT false NOT NULL,
    allow_private_network_food_providers boolean DEFAULT false NOT NULL,
    public_api_docs boolean DEFAULT false NOT NULL,
    dev_tools_enabled boolean DEFAULT false NOT NULL,
    mock_data_enabled boolean DEFAULT false NOT NULL,
    enable_passkey_login boolean DEFAULT true NOT NULL,
    mcp_oauth_enabled boolean DEFAULT false NOT NULL,
    mcp_oauth_allowed_redirect_uris text[] DEFAULT ARRAY['https://claude.ai/api/mcp/auth_callback'::text, 'https://claude.com/api/mcp/auth_callback'::text, 'https://oauth-redirect.googleusercontent.com/r/*'::text, 'https://oauth-redirect-sandbox.googleusercontent.com/r/*'::text, 'https://oauth-redirect-test.googleusercontent.com/r/*'::text, 'https://oauth-redirect.googleusercontent.com/a/*'::text, 'https://oauth-redirect-sandbox.googleusercontent.com/a/*'::text, 'https://oauth-redirect-test.googleusercontent.com/a/*'::text, 'http://localhost:*'::text, 'http://127.0.0.1:*'::text, 'http://[::1]:*'::text] NOT NULL,
    enable_version_check boolean DEFAULT true NOT NULL,
    enable_magic_link_login boolean DEFAULT true NOT NULL,
    enable_challenges boolean DEFAULT true NOT NULL,
    enable_child_accounts boolean DEFAULT false NOT NULL,
    enable_social boolean DEFAULT true NOT NULL,
    social_blocked_words text,
    social_report_contact text,
    enable_achievements boolean DEFAULT true NOT NULL,
    CONSTRAINT single_row_check CHECK ((id = 1))
);


--
-- Name: COLUMN global_settings.allow_openfoodfacts_contributions; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.global_settings.allow_openfoodfacts_contributions IS 'Server-wide gate for Open Food Facts contributions. Each single-food upload requires owner confirmation.';


--
-- Name: goal_presets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.goal_presets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    preset_name character varying(255) NOT NULL,
    calories numeric,
    protein numeric,
    carbs numeric,
    fat numeric,
    water_goal numeric(10,3),
    saturated_fat numeric,
    polyunsaturated_fat numeric,
    monounsaturated_fat numeric,
    trans_fat numeric,
    cholesterol numeric,
    sodium numeric,
    potassium numeric,
    dietary_fiber numeric,
    sugars numeric,
    vitamin_a numeric,
    vitamin_c numeric,
    calcium numeric,
    iron numeric,
    target_exercise_calories_burned numeric,
    target_exercise_duration_minutes integer,
    protein_percentage numeric,
    carbs_percentage numeric,
    fat_percentage numeric,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    breakfast_percentage numeric,
    lunch_percentage numeric,
    dinner_percentage numeric,
    snacks_percentage numeric,
    custom_nutrients jsonb DEFAULT '{}'::jsonb,
    custom_meal_percentages jsonb DEFAULT '{}'::jsonb,
    caffeine_mg numeric,
    alcohol_g numeric,
    target_steps integer,
    added_sugars numeric,
    protein_g_per_kg numeric(6,3),
    carbs_g_per_kg numeric(6,3),
    fat_g_per_kg numeric(6,3),
    macro_reference_weight_kg numeric(6,3)
);


--
-- Name: COLUMN goal_presets.added_sugars; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.goal_presets.added_sugars IS 'Daily added-sugars ceiling in grams. NULL means no limit set.';


--
-- Name: gym_machines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.gym_machines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    name character varying(120) NOT NULL,
    label character varying(30),
    brand character varying(120),
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id uuid,
    updated_by_user_id uuid,
    image_url text,
    weight_stack jsonb,
    plate_loaded boolean DEFAULT false NOT NULL,
    base_weight_kg numeric(7,3),
    weight_horns smallint DEFAULT 2 NOT NULL,
    CONSTRAINT gym_machines_base_weight_kg_check CHECK (((base_weight_kg IS NULL) OR ((base_weight_kg >= (0)::numeric) AND (base_weight_kg <= (1000)::numeric)))),
    CONSTRAINT gym_machines_notes_length_check CHECK (((notes IS NULL) OR (char_length(notes) <= 1000))),
    CONSTRAINT gym_machines_weight_horns_check CHECK (((weight_horns >= 1) AND (weight_horns <= 8))),
    CONSTRAINT gym_machines_weight_stack_object_check CHECK (((weight_stack IS NULL) OR (jsonb_typeof(weight_stack) = 'object'::text)))
);


--
-- Name: health_appointments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.health_appointments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    pregnancy_id uuid,
    scheduled_at timestamp with time zone NOT NULL,
    appointment_type character varying(50) DEFAULT 'other'::character varying NOT NULL,
    title text,
    location text,
    notes text,
    outcome jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: health_metric_samples; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.health_metric_samples (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    metric text NOT NULL,
    entry_date date NOT NULL,
    source_provider text NOT NULL,
    device_name text,
    samples jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT chk_health_metric_samples_metric CHECK ((metric = ANY (ARRAY['heart_rate'::text, 'hrv'::text, 'respiration'::text, 'spo2'::text, 'stress'::text, 'body_battery'::text, 'skin_temperature'::text, 'blood_glucose'::text, 'steps'::text])))
);


--
-- Name: immunizations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.immunizations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    vaccine_name text NOT NULL,
    vaccine_code text,
    administered_on date NOT NULL,
    dose_number integer,
    lot_number text,
    administered_by text,
    site text,
    next_due_on date,
    notes text,
    source text DEFAULT 'manual'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id uuid,
    updated_by_user_id uuid,
    CONSTRAINT immunizations_dose_number_check CHECK (((dose_number IS NULL) OR ((dose_number >= 1) AND (dose_number <= 20)))),
    CONSTRAINT immunizations_due_after_given_check CHECK (((next_due_on IS NULL) OR (next_due_on >= administered_on))),
    CONSTRAINT immunizations_source_check CHECK ((source = ANY (ARRAY['manual'::text, 'import'::text])))
);


--
-- Name: TABLE immunizations; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.immunizations IS 'One vaccine a person has had: name, date, dose, lot, who gave it and an optional next-due date.';


--
-- Name: COLUMN immunizations.vaccine_code; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.immunizations.vaccine_code IS 'Optional standard vaccine code (for example a CDC CVX code). Free text; not validated.';


--
-- Name: COLUMN immunizations.source; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.immunizations.source IS 'How the record got here: manual, or import (read from a PDF or photo).';


--
-- Name: injection_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.injection_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    medication_id uuid,
    user_id uuid NOT NULL,
    pen_id uuid,
    injected_at timestamp with time zone DEFAULT now() NOT NULL,
    entry_date date DEFAULT CURRENT_DATE NOT NULL,
    site character varying(40),
    dose_mg numeric,
    notes text,
    source character varying(50) DEFAULT 'manual'::character varying NOT NULL,
    custom_fields jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    client_id uuid
);


--
-- Name: COLUMN injection_entries.client_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.injection_entries.client_id IS 'Client-minted idempotency key from the mobile offline queue. NULL for entries not created through a replayable client.';


--
-- Name: injuries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.injuries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    area character varying(30) NOT NULL,
    side character varying(10) NOT NULL,
    started_on date NOT NULL,
    recovered_on date,
    feeling character varying(200),
    note text,
    advice text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT injuries_dates_check CHECK (((recovered_on IS NULL) OR (recovered_on >= started_on))),
    CONSTRAINT injuries_side_check CHECK (((side)::text = ANY ((ARRAY['left'::character varying, 'right'::character varying, 'both'::character varying, 'none'::character varying])::text[])))
);


--
-- Name: injury_checkins; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.injury_checkins (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    injury_id uuid NOT NULL,
    moment character varying(20) NOT NULL,
    pain smallint NOT NULL,
    entry_date date NOT NULL,
    checked_at timestamp with time zone DEFAULT now() NOT NULL,
    exercise_entry_id uuid,
    CONSTRAINT injury_checkins_moment_check CHECK (((moment)::text = ANY ((ARRAY['during'::character varying, 'after'::character varying, 'nextMorning'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT injury_checkins_pain_check CHECK (((pain >= 0) AND (pain <= 10)))
);


--
-- Name: intervals_nutrition_pushes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.intervals_nutrition_pushes (
    user_id uuid NOT NULL,
    entry_date date NOT NULL,
    kcal_consumed integer,
    protein numeric,
    carbohydrates numeric,
    fat_total numeric,
    pushed_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: journal_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.journal_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    entry_date date NOT NULL,
    entry_time time without time zone DEFAULT '12:00:00'::time without time zone NOT NULL,
    category text DEFAULT 'reflection'::text NOT NULL,
    title text DEFAULT ''::text NOT NULL,
    entry_text text DEFAULT ''::text NOT NULL,
    tags text[] DEFAULT '{}'::text[] NOT NULL,
    is_draft boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    client_id uuid,
    CONSTRAINT journal_entries_category_check CHECK (((char_length(btrim(category)) >= 1) AND (char_length(btrim(category)) <= 40))),
    CONSTRAINT journal_entries_content_check CHECK (((char_length(btrim(title)) > 0) OR (char_length(btrim(entry_text)) > 0)))
);


--
-- Name: COLUMN journal_entries.client_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.journal_entries.client_id IS 'Client-minted idempotency key from the mobile offline queue. NULL for entries not created through a replayable client.';


--
-- Name: journal_entry_photos; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.journal_entry_photos (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    journal_entry_id uuid,
    file_path text NOT NULL,
    width integer,
    height integer,
    caption text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT journal_entry_photos_dimensions_check CHECK ((((width IS NULL) OR (width > 0)) AND ((height IS NULL) OR (height > 0))))
);


--
-- Name: journal_user_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.journal_user_settings (
    user_id uuid NOT NULL,
    journal_prompts text[],
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT journal_user_settings_prompts_check CHECK (((journal_prompts IS NULL) OR (cardinality(journal_prompts) <= 20)))
);


--
-- Name: jwks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.jwks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    public_key text NOT NULL,
    private_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone,
    alg text,
    crv text
);


--
-- Name: lab_marker_aliases; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.lab_marker_aliases (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    alias_name text,
    alias_marker_key text,
    marker_key text,
    custom_marker_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id uuid,
    updated_by_user_id uuid,
    CONSTRAINT lab_marker_aliases_not_self_check CHECK (((alias_marker_key IS NULL) OR (marker_key IS NULL) OR (alias_marker_key <> marker_key))),
    CONSTRAINT lab_marker_aliases_one_alias_check CHECK (((alias_name IS NOT NULL) <> (alias_marker_key IS NOT NULL))),
    CONSTRAINT lab_marker_aliases_one_target_check CHECK (((marker_key IS NOT NULL) <> (custom_marker_id IS NOT NULL)))
);


--
-- Name: TABLE lab_marker_aliases; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.lab_marker_aliases IS 'Other names of a lab marker, saved when markers are merged. Imports use them before the built-in names.';


--
-- Name: COLUMN lab_marker_aliases.alias_name; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.lab_marker_aliases.alias_name IS 'A name a report may print (matched in any case). NULL when the alias is a built-in marker.';


--
-- Name: COLUMN lab_marker_aliases.alias_marker_key; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.lab_marker_aliases.alias_marker_key IS 'A built-in marker merged into another marker. NULL when the alias is a name.';


--
-- Name: lab_marker_names; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.lab_marker_names (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    marker_key text NOT NULL,
    display_name text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id uuid,
    updated_by_user_id uuid,
    CONSTRAINT lab_marker_names_display_name_check CHECK (((length(btrim(display_name)) >= 1) AND (length(btrim(display_name)) <= 120)))
);


--
-- Name: TABLE lab_marker_names; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.lab_marker_names IS 'A user''s own name for a built-in lab marker, shown in place of the catalog name.';


--
-- Name: COLUMN lab_marker_names.marker_key; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.lab_marker_names.marker_key IS 'The built-in marker key (LAB_MARKER_PRESETS in @workspace/shared).';


--
-- Name: lab_markers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.lab_markers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    name text NOT NULL,
    unit text DEFAULT ''::text NOT NULL,
    ref_range_low double precision,
    ref_range_high double precision,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id uuid,
    updated_by_user_id uuid,
    CONSTRAINT lab_markers_ref_range_check CHECK (((ref_range_low IS NULL) OR (ref_range_high IS NULL) OR (ref_range_low <= ref_range_high)))
);


--
-- Name: TABLE lab_markers; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.lab_markers IS 'A user''s own lab markers. Built-in markers are identified by key in @workspace/shared and are not stored.';


--
-- Name: COLUMN lab_markers.ref_range_low; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.lab_markers.ref_range_low IS 'Default lower reference bound, in the marker unit. NULL when unknown.';


--
-- Name: lab_report_scan_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.lab_report_scan_jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    status text DEFAULT 'running'::text NOT NULL,
    result jsonb,
    http_status integer,
    error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '01:00:00'::interval) NOT NULL,
    CONSTRAINT lab_report_scan_jobs_status_check CHECK ((status = ANY (ARRAY['running'::text, 'done'::text, 'failed'::text])))
);


--
-- Name: TABLE lab_report_scan_jobs; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.lab_report_scan_jobs IS 'A lab report scan running or finished for one person, so the app can poll instead of holding one long request open. Owner-only; the result is removed once read and every row expires after an hour.';


--
-- Name: lab_reports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.lab_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    lab_name text,
    collected_on date,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id uuid,
    updated_by_user_id uuid,
    client_request_id uuid,
    origin text DEFAULT 'imported'::text NOT NULL,
    collected_time time without time zone,
    revision integer DEFAULT 1 NOT NULL,
    CONSTRAINT lab_reports_origin_check CHECK ((origin = ANY (ARRAY['imported'::text, 'manual'::text, 'csv'::text]))),
    CONSTRAINT lab_reports_revision_check CHECK ((revision > 0)),
    CONSTRAINT lab_reports_time_check CHECK (((collected_time IS NULL) OR ((collected_time < '24:00:00'::time without time zone) AND (EXTRACT(second FROM collected_time) = (0)::numeric))))
);


--
-- Name: TABLE lab_reports; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.lab_reports IS 'One group of lab results. The original document is not stored.';


--
-- Name: COLUMN lab_reports.client_request_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.lab_reports.client_request_id IS 'Per-user key for retrying a report save. Older imports may omit it.';


--
-- Name: COLUMN lab_reports.origin; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.lab_reports.origin IS 'Import deletion covers imported and csv reports. Manual reports are kept.';


--
-- Name: COLUMN lab_reports.collected_time; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.lab_reports.collected_time IS 'Local collection time to the minute as printed, NULL if unknown.';


--
-- Name: lab_results; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.lab_results (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    marker_key text,
    custom_marker_id uuid,
    entry_date date DEFAULT CURRENT_DATE NOT NULL,
    value_numeric double precision,
    value_text text,
    unit text DEFAULT ''::text NOT NULL,
    ref_range_low double precision,
    ref_range_high double precision,
    lab_name text,
    notes text,
    source text DEFAULT 'manual'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id uuid,
    updated_by_user_id uuid,
    report_id uuid,
    report_position integer,
    fasting boolean,
    CONSTRAINT lab_results_one_marker_check CHECK (((marker_key IS NOT NULL) <> (custom_marker_id IS NOT NULL))),
    CONSTRAINT lab_results_position_check CHECK (((report_position IS NULL) OR ((report_id IS NOT NULL) AND (report_position >= 0)))),
    CONSTRAINT lab_results_ref_range_check CHECK (((ref_range_low IS NULL) OR (ref_range_high IS NULL) OR (ref_range_low <= ref_range_high))),
    CONSTRAINT lab_results_source_check CHECK ((source = ANY (ARRAY['manual'::text, 'report'::text, 'fhir'::text]))),
    CONSTRAINT lab_results_value_check CHECK (((value_numeric IS NOT NULL) OR (value_text IS NOT NULL)))
);


--
-- Name: TABLE lab_results; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.lab_results IS 'One lab result for a built-in marker (marker_key) or a custom marker (custom_marker_id). Keeps its own unit and reference range as printed by the lab.';


--
-- Name: COLUMN lab_results.value_text; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.lab_results.value_text IS 'Qualitative result (e.g. Negative, Trace) when there is no number.';


--
-- Name: COLUMN lab_results.source; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.lab_results.source IS 'How the result got here: manual, report (imported from a PDF or photo) or fhir.';


--
-- Name: COLUMN lab_results.report_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.lab_results.report_id IS 'The report this result belongs to. NULL for standalone results. Deleting a report deletes its results.';


--
-- Name: COLUMN lab_results.report_position; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.lab_results.report_position IS 'Zero-based row within a report, NULL for older or standalone results.';


--
-- Name: COLUMN lab_results.fasting; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.lab_results.fasting IS 'Whether the sample was taken fasting. NULL when not recorded.';


--
-- Name: meal_copy_operations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.meal_copy_operations (
    user_id uuid NOT NULL,
    client_id uuid NOT NULL,
    request_hash text,
    copied integer DEFAULT 0 NOT NULL,
    skipped_empty integer DEFAULT 0 NOT NULL
);


--
-- Name: meal_foods; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.meal_foods (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    meal_id uuid NOT NULL,
    food_id uuid,
    variant_id uuid,
    quantity numeric NOT NULL,
    unit character varying(50) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    serving_size numeric,
    serving_unit text,
    calories numeric,
    protein numeric,
    carbs numeric,
    fat numeric,
    saturated_fat numeric,
    polyunsaturated_fat numeric,
    monounsaturated_fat numeric,
    trans_fat numeric,
    cholesterol numeric,
    sodium numeric,
    potassium numeric,
    dietary_fiber numeric,
    sugars numeric,
    vitamin_a numeric,
    vitamin_c numeric,
    calcium numeric,
    iron numeric,
    glycemic_index text,
    custom_nutrients jsonb,
    child_meal_id uuid,
    item_type character varying(50) DEFAULT 'food'::character varying NOT NULL,
    caffeine_mg numeric,
    water_ml numeric,
    alcohol_g numeric,
    added_sugars numeric,
    CONSTRAINT chk_meal_foods_item_type CHECK (((((item_type)::text = 'food'::text) AND (food_id IS NOT NULL) AND (child_meal_id IS NULL)) OR (((item_type)::text = 'meal'::text) AND (food_id IS NULL))))
);


--
-- Name: COLUMN meal_foods.caffeine_mg; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.meal_foods.caffeine_mg IS 'Log-time snapshot of the variant''s caffeine_mg. NULL on rows predating this column.';


--
-- Name: COLUMN meal_foods.water_ml; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.meal_foods.water_ml IS 'Log-time snapshot of the variant''s water_ml. NULL on rows predating this column.';


--
-- Name: COLUMN meal_foods.alcohol_g; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.meal_foods.alcohol_g IS 'Log-time snapshot of the variant''s alcohol_g. NULL on rows predating this column.';


--
-- Name: COLUMN meal_foods.added_sugars; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.meal_foods.added_sugars IS 'Log-time snapshot of the variant''s added_sugars. NULL on rows predating this column.';


--
-- Name: meal_plan_template_assignments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.meal_plan_template_assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    template_id uuid NOT NULL,
    day_of_week integer NOT NULL,
    meal_id uuid,
    item_type character varying(50) DEFAULT 'meal'::character varying NOT NULL,
    food_id uuid,
    variant_id uuid,
    quantity numeric(10,2),
    unit character varying(50),
    meal_type_id uuid NOT NULL,
    CONSTRAINT chk_item_type_and_id CHECK (((((item_type)::text = 'meal'::text) AND (meal_id IS NOT NULL) AND (food_id IS NULL)) OR (((item_type)::text = 'food'::text) AND (food_id IS NOT NULL) AND (meal_id IS NULL))))
);


--
-- Name: meal_plan_templates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.meal_plan_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    plan_name character varying(255) NOT NULL,
    description text,
    start_date date NOT NULL,
    end_date date,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: meal_plans; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.meal_plans (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    meal_id uuid,
    food_id uuid,
    variant_id uuid,
    quantity numeric,
    unit character varying(50),
    plan_date date NOT NULL,
    is_template boolean DEFAULT false,
    template_name character varying(255),
    day_of_week integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    meal_type_id uuid NOT NULL,
    note character varying(200),
    logged_food_entry_id uuid,
    logged_food_entry_meal_id uuid,
    CONSTRAINT chk_meal_or_food CHECK ((((meal_id IS NOT NULL) AND (food_id IS NULL) AND (variant_id IS NULL) AND (note IS NULL) AND ((quantity IS NULL) = (unit IS NULL))) OR ((meal_id IS NULL) AND (food_id IS NOT NULL) AND (variant_id IS NOT NULL) AND (quantity IS NOT NULL) AND (unit IS NOT NULL) AND (note IS NULL)) OR ((meal_id IS NULL) AND (food_id IS NULL) AND (variant_id IS NULL) AND (quantity IS NULL) AND (unit IS NULL) AND (note IS NOT NULL) AND (char_length(btrim((note)::text)) > 0))))
);


--
-- Name: meal_share_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.meal_share_links (
    meal_id uuid NOT NULL,
    user_id uuid NOT NULL,
    code_hash character varying(64) NOT NULL,
    encrypted_code text,
    code_iv text,
    code_tag text,
    snapshot jsonb NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chk_meal_share_links_snapshot_object CHECK ((jsonb_typeof(snapshot) = 'object'::text))
);


--
-- Name: meal_share_redemptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.meal_share_redemptions (
    user_id uuid NOT NULL,
    code_hash character varying(64) NOT NULL,
    meal_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: meal_types; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.meal_types (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    user_id uuid,
    sort_order integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT now(),
    is_visible boolean DEFAULT true NOT NULL,
    show_in_quick_log boolean DEFAULT true,
    default_time time without time zone
);


--
-- Name: COLUMN meal_types.default_time; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.meal_types.default_time IS 'Base default time of day for this meal slot, used to prefill diary entry times. For system meal types this is a global base; per-user values live in user_meal_visibilities.default_time.';


--
-- Name: meals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.meals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    name character varying(255) NOT NULL,
    description text,
    is_public boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    shared_with_public boolean DEFAULT false,
    serving_size numeric DEFAULT 1.0 NOT NULL,
    serving_unit text DEFAULT 'serving'::text NOT NULL,
    total_servings numeric DEFAULT 1.0 NOT NULL,
    images jsonb DEFAULT '[]'::jsonb NOT NULL,
    notes text,
    prep_minutes integer,
    cook_minutes integer,
    source_url text,
    tags text[] DEFAULT '{}'::text[] NOT NULL,
    recipe_steps jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT chk_meals_cook_minutes CHECK (((cook_minutes IS NULL) OR ((cook_minutes >= 0) AND (cook_minutes <= 10080)))),
    CONSTRAINT chk_meals_prep_minutes CHECK (((prep_minutes IS NULL) OR ((prep_minutes >= 0) AND (prep_minutes <= 10080)))),
    CONSTRAINT chk_meals_recipe_steps CHECK (((jsonb_typeof(recipe_steps) = 'array'::text) AND (jsonb_array_length(recipe_steps) <= 200))),
    CONSTRAINT chk_meals_source_url CHECK (((source_url IS NULL) OR ((length(source_url) <= 2048) AND (source_url ~* '^https?://'::text)))),
    CONSTRAINT chk_meals_tags CHECK ((cardinality(tags) <= 30)),
    CONSTRAINT meals_images_is_array CHECK ((jsonb_typeof(images) = 'array'::text))
);


--
-- Name: COLUMN meals.serving_size; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.meals.serving_size IS 'Quantity of one serving in serving_unit (e.g. 250 for a 250 ml serving, or 1 when serving_unit = ''serving''). Same semantic as food_variants.serving_size.';


--
-- Name: COLUMN meals.serving_unit; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.meals.serving_unit IS 'Unit of measurement for the serving size (e.g., g, ml, serving, oz, cup)';


--
-- Name: COLUMN meals.total_servings; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.meals.total_servings IS 'How many servings the recipe yields. Full recipe quantity = serving_size × total_servings.';


--
-- Name: COLUMN meals.notes; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.meals.notes IS 'Owner-authored markdown reference note for this meal (e.g. a recipe).';


--
-- Name: measurement_sources_seen; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.measurement_sources_seen (
    user_id uuid NOT NULL,
    source text NOT NULL
);


--
-- Name: TABLE measurement_sources_seen; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.measurement_sources_seen IS 'Synced sources (Withings, garmin, ...) that have sent a body measurement or daily Active Calories, kept or not. Steps alone do not count: they are never ranked.';


--
-- Name: medication_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.medication_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    medication_id uuid,
    schedule_id uuid,
    user_id uuid NOT NULL,
    status character varying(20) DEFAULT 'taken'::character varying NOT NULL,
    taken_at timestamp with time zone DEFAULT now() NOT NULL,
    scheduled_for timestamp with time zone,
    entry_date date DEFAULT CURRENT_DATE NOT NULL,
    med_name_snapshot text,
    dose_amount_snapshot numeric,
    dose_unit_snapshot character varying(20),
    notes text,
    source character varying(50) DEFAULT 'manual'::character varying NOT NULL,
    custom_fields jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    nutrients_snapshot jsonb,
    source_id text,
    client_id uuid,
    strength_value_snapshot numeric,
    strength_unit_snapshot character varying(20),
    CONSTRAINT medication_entries_nutrients_snapshot_is_object CHECK (((nutrients_snapshot IS NULL) OR (jsonb_typeof(nutrients_snapshot) = 'object'::text)))
);


--
-- Name: COLUMN medication_entries.nutrients_snapshot; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.medication_entries.nutrients_snapshot IS 'Per-dose nutrient payload snapshotted at log time so daily nutrient history is immutable and independent of later edits to the medication. NULL for non-supplement entries (e.g. GLP-1 injections).';


--
-- Name: COLUMN medication_entries.source_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.medication_entries.source_id IS 'Provider-stable record id for an imported dose (e.g. Apple Health dose event uuid). Re-syncing the same sample updates this row. NULL for a dose logged by hand or by an API client.';


--
-- Name: COLUMN medication_entries.client_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.medication_entries.client_id IS 'Client-minted idempotency key from the mobile offline queue. NULL for entries not created through a replayable client.';


--
-- Name: COLUMN medication_entries.strength_value_snapshot; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.medication_entries.strength_value_snapshot IS 'Strength of one unit when the dose was logged, copied by the server from the medication. NULL when not known.';


--
-- Name: COLUMN medication_entries.strength_unit_snapshot; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.medication_entries.strength_unit_snapshot IS 'Unit of strength_value_snapshot, such as mg.';


--
-- Name: medication_pens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.medication_pens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    medication_id uuid NOT NULL,
    user_id uuid NOT NULL,
    kind character varying(10) DEFAULT 'pen'::character varying NOT NULL,
    label text,
    dose_mg numeric,
    concentration_mg_ml numeric,
    volume_ml numeric,
    doses_total integer,
    doses_used integer DEFAULT 0 NOT NULL,
    status character varying(20) DEFAULT 'sealed'::character varying NOT NULL,
    opened_at date,
    expiry_date date,
    bud_date date,
    reorder_flag boolean DEFAULT false NOT NULL,
    reorder_threshold integer,
    notes text,
    source character varying(50) DEFAULT 'manual'::character varying NOT NULL,
    custom_fields jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: medication_route_types; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.medication_route_types (
    id character varying(50) NOT NULL,
    display_name character varying(100) NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: medication_schedule_types; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.medication_schedule_types (
    id character varying(50) NOT NULL,
    display_name character varying(100) NOT NULL,
    description text,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: medication_schedules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.medication_schedules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    medication_id uuid NOT NULL,
    user_id uuid NOT NULL,
    schedule_type_id character varying(50) NOT NULL,
    time_of_day time without time zone,
    dose_amount numeric,
    days_of_week integer[],
    interval_days integer,
    day_of_month integer,
    cycle_on_days integer,
    cycle_off_days integer,
    with_meal character varying(20),
    prn_reason text,
    prn_max_per_day integer,
    start_date date,
    end_date date,
    active boolean DEFAULT true NOT NULL,
    source character varying(50) DEFAULT 'manual'::character varying NOT NULL,
    custom_fields jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: medication_titration_steps; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.medication_titration_steps (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    medication_id uuid NOT NULL,
    user_id uuid NOT NULL,
    dose_mg numeric NOT NULL,
    dose_unit character varying(20) DEFAULT 'mg'::character varying NOT NULL,
    start_date date,
    planned_weeks integer,
    step_order integer DEFAULT 0 NOT NULL,
    status character varying(20) DEFAULT 'planned'::character varying NOT NULL,
    is_taper boolean DEFAULT false NOT NULL,
    note text,
    source character varying(50) DEFAULT 'manual'::character varying NOT NULL,
    custom_fields jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: medication_types; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.medication_types (
    id character varying(50) NOT NULL,
    display_name character varying(100) NOT NULL,
    description text,
    is_injectable boolean DEFAULT false NOT NULL,
    counting_unit_default character varying(20),
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: medications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.medications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    name text NOT NULL,
    display_name text,
    type_id character varying(50),
    route_id character varying(50),
    strength_value numeric,
    strength_unit character varying(20),
    dose_amount numeric,
    dose_unit character varying(20),
    rxnorm_rxcui character varying(20),
    ndc character varying(20),
    prescriber text,
    pharmacy text,
    rx_number text,
    reason_text text,
    effectiveness_rating smallint,
    color character varying(20),
    icon character varying(50),
    photo_path text,
    is_active boolean DEFAULT true NOT NULL,
    is_quick boolean DEFAULT false NOT NULL,
    is_glp1 boolean DEFAULT false NOT NULL,
    notes text,
    source character varying(50) DEFAULT 'manual'::character varying NOT NULL,
    custom_fields jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    is_supplement boolean DEFAULT false NOT NULL,
    nutrients jsonb DEFAULT '{}'::jsonb NOT NULL,
    source_id text,
    stock_quantity numeric,
    stock_counted_at timestamp with time zone,
    stock_units_per_dose numeric,
    low_stock_threshold numeric,
    low_stock_days integer,
    refill_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    strength_changed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT medications_nutrients_is_object CHECK ((jsonb_typeof(nutrients) = 'object'::text))
);


--
-- Name: COLUMN medications.nutrients; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.medications.nutrients IS 'Fixed-key and custom nutrient amounts per one dose; custom nutrients are stored under custom_nutrients.';


--
-- Name: COLUMN medications.source_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.medications.source_id IS 'Provider-stable record id for an imported medication (e.g. Apple Health medication concept identifier). NULL for a row made in SparkyFitness.';


--
-- Name: COLUMN medications.refill_ids; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.medications.refill_ids IS 'Client-minted keys of recent stock refills, newest first, so a repeated upload is not added twice.';


--
-- Name: COLUMN medications.strength_changed_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.medications.strength_changed_at IS 'When strength_value or strength_unit last changed, set by a trigger.';


--
-- Name: mindfulness_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mindfulness_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    entry_date date DEFAULT CURRENT_DATE NOT NULL,
    start_time timestamp with time zone,
    end_time timestamp with time zone,
    duration_seconds integer NOT NULL,
    session_type character varying(50) DEFAULT 'meditation'::character varying NOT NULL,
    provider character varying(50) DEFAULT 'manual'::character varying NOT NULL,
    external_id character varying(255),
    heart_rate_avg numeric(5,1),
    heart_rate_start integer,
    heart_rate_end integer,
    hrv_rmssd numeric(5,1),
    stress_level_start integer,
    stress_level_end integer,
    mood_entry_id uuid,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id uuid,
    updated_by_user_id uuid,
    breath_pattern jsonb
);


--
-- Name: COLUMN mindfulness_sessions.breath_pattern; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.mindfulness_sessions.breath_pattern IS 'The breathing pattern used: {key, name, inhale, hold_in, exhale, hold_out}. A copy, not a reference to breathing_patterns. NULL when not known.';


--
-- Name: mood_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mood_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    mood_value integer,
    notes text,
    entry_date date DEFAULT CURRENT_DATE NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id uuid,
    updated_by_user_id uuid,
    mood_tags text[] DEFAULT '{}'::text[] NOT NULL,
    energy_value smallint,
    focus_value smallint,
    entry_timestamp timestamp with time zone DEFAULT now() NOT NULL,
    source text DEFAULT 'manual'::text NOT NULL,
    client_id uuid,
    CONSTRAINT mood_entries_energy_value_range CHECK (((energy_value IS NULL) OR ((energy_value >= 1) AND (energy_value <= 5)))),
    CONSTRAINT mood_entries_focus_value_range CHECK (((focus_value IS NULL) OR ((focus_value >= 1) AND (focus_value <= 5)))),
    CONSTRAINT mood_entries_has_content CHECK (((mood_value IS NOT NULL) OR (energy_value IS NOT NULL) OR (focus_value IS NOT NULL) OR ((notes IS NOT NULL) AND (notes ~ '\S'::text)) OR (array_to_string(mood_tags, ''::text) ~ '\S'::text))),
    CONSTRAINT mood_entries_known_source CHECK ((source = ANY (ARRAY['manual'::text, 'garmin'::text, 'import'::text])))
);


--
-- Name: COLUMN mood_entries.client_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.mood_entries.client_id IS 'Client-minted idempotency key from the mobile offline queue. NULL for entries not created through a replayable client.';


--
-- Name: oauth_access_token; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.oauth_access_token (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    token text NOT NULL,
    client_id text NOT NULL,
    session_id uuid,
    user_id uuid,
    reference_id text,
    authorization_code_id text,
    resources text,
    requested_user_info_claims text,
    refresh_id uuid,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked timestamp with time zone,
    confirmation jsonb,
    scopes text NOT NULL
);


--
-- Name: oauth_authorization_revocation; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.oauth_authorization_revocation (
    user_id uuid NOT NULL,
    client_id text NOT NULL,
    revoked_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: oauth_client; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.oauth_client (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    client_id text NOT NULL,
    client_secret text,
    client_discovery_id text,
    disabled boolean DEFAULT false NOT NULL,
    skip_consent boolean,
    enable_end_session boolean,
    subject_type text,
    scopes text,
    client_credentials_scopes text DEFAULT '[]'::text NOT NULL,
    user_id uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    name text,
    uri text,
    icon text,
    contacts text,
    tos text,
    policy text,
    software_id text,
    software_version text,
    software_statement text,
    redirect_uris text NOT NULL,
    post_logout_redirect_uris text,
    backchannel_logout_uri text,
    backchannel_logout_session_required boolean,
    token_endpoint_auth_method text,
    application_type text,
    jwks text,
    jwks_uri text,
    grant_types text,
    response_types text,
    require_pkce boolean,
    dpop_bound_access_tokens boolean DEFAULT false NOT NULL,
    reference_id text,
    metadata jsonb
);


--
-- Name: oauth_client_assertion; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.oauth_client_assertion (
    id text NOT NULL,
    expires_at timestamp with time zone NOT NULL
);


--
-- Name: oauth_client_resource; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.oauth_client_resource (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    client_id text NOT NULL,
    resource_id text NOT NULL,
    metadata jsonb,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: oauth_consent; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.oauth_consent (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    client_id text NOT NULL,
    user_id uuid,
    reference_id text,
    resources text,
    requested_user_info_claims text,
    scopes text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: oauth_refresh_token; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.oauth_refresh_token (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    token text NOT NULL,
    client_id text NOT NULL,
    session_id uuid,
    user_id uuid NOT NULL,
    reference_id text,
    authorization_code_id text,
    resources text,
    requested_user_info_claims text,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked timestamp with time zone,
    rotated_at timestamp with time zone,
    rotation_replay_response text,
    rotation_replay_expires_at timestamp with time zone,
    auth_time timestamp with time zone,
    confirmation jsonb,
    scopes text NOT NULL
);


--
-- Name: oauth_resource; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.oauth_resource (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    identifier text NOT NULL,
    name text NOT NULL,
    access_token_ttl integer,
    refresh_token_ttl integer,
    signing_algorithm text,
    signing_key_id text,
    allowed_scopes text,
    custom_claims jsonb,
    dpop_bound_access_tokens_required boolean DEFAULT false NOT NULL,
    disabled boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    policy_version integer DEFAULT 1 NOT NULL,
    metadata jsonb
);


--
-- Name: oidc_providers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.oidc_providers (
    id integer NOT NULL,
    issuer_url text NOT NULL,
    client_id text NOT NULL,
    encrypted_client_secret text,
    client_secret_iv text,
    client_secret_tag text,
    redirect_uris text[] NOT NULL,
    scope text NOT NULL,
    token_endpoint_auth_method text DEFAULT 'client_secret_post'::text NOT NULL,
    response_types text[] DEFAULT ARRAY['code'::text] NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    auto_register boolean DEFAULT false NOT NULL,
    display_name text,
    logo_url text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    signing_algorithm character varying(50) DEFAULT 'RS256'::character varying,
    profile_signing_algorithm character varying(50),
    timeout integer DEFAULT 3500
);


--
-- Name: oidc_providers_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.oidc_providers_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: oidc_providers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.oidc_providers_id_seq OWNED BY public.oidc_providers.id;


--
-- Name: onboarding_data; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.onboarding_data (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    sex character varying(10),
    primary_goal character varying(20),
    current_weight numeric(5,2),
    height numeric(5,2),
    birth_date date,
    body_fat_range character varying(20),
    target_weight numeric(5,2),
    meals_per_day integer,
    activity_level character varying(20),
    add_burned_calories boolean,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    target_weight_date date,
    target_weight_set_on date,
    target_body_fat_percentage numeric(4,1),
    CONSTRAINT onboarding_data_target_body_fat_percentage_range CHECK (((target_body_fat_percentage IS NULL) OR ((target_body_fat_percentage >= (3)::numeric) AND (target_body_fat_percentage <= (60)::numeric))))
);


--
-- Name: COLUMN onboarding_data.target_weight_date; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.onboarding_data.target_weight_date IS 'Calendar day the person wants to reach target_weight. Advisory only: it suggests a weekly pace and never changes calorie goals by itself.';


--
-- Name: COLUMN onboarding_data.target_weight_set_on; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.onboarding_data.target_weight_set_on IS 'Calendar day (profile timezone) the goal weight or its date last changed; the start of the planned path.';


--
-- Name: COLUMN onboarding_data.target_body_fat_percentage; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.onboarding_data.target_body_fat_percentage IS 'Target body fat percentage (3 to 60), or NULL for no goal. Set beside target_weight on the Goals page; drives the Body Fat % chart goal line and projected goal date.';


--
-- Name: onboarding_status; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.onboarding_status (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    full_name text,
    onboarding_complete boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    onboarding_skipped boolean DEFAULT false NOT NULL
);


--
-- Name: openfoodfacts_product_read_rate_limit; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.openfoodfacts_product_read_rate_limit (
    id smallint DEFAULT 1 NOT NULL,
    next_product_read_at timestamp with time zone DEFAULT '1970-01-01 00:00:00+00'::timestamp with time zone CONSTRAINT openfoodfacts_product_read_rate_l_next_product_read_at_not_null NOT NULL,
    reservation_token uuid,
    reservation_expires_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT openfoodfacts_product_read_rate_limit_reservation_check CHECK (((reservation_token IS NULL) = (reservation_expires_at IS NULL))),
    CONSTRAINT openfoodfacts_product_read_rate_limit_singleton_check CHECK ((id = 1))
);


--
-- Name: TABLE openfoodfacts_product_read_rate_limit; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.openfoodfacts_product_read_rate_limit IS 'System-only singleton leasing and spacing all Open Food Facts Product Opener product reads across server instances.';


--
-- Name: openfoodfacts_sync_revision_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.openfoodfacts_sync_revision_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: openfoodfacts_sync_queue; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.openfoodfacts_sync_queue (
    food_id uuid NOT NULL,
    user_id uuid NOT NULL,
    revision bigint DEFAULT nextval('public.openfoodfacts_sync_revision_seq'::regclass) NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempt_count integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    lease_expires_at timestamp with time zone,
    last_error text,
    last_succeeded_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT openfoodfacts_sync_queue_attempt_count_check CHECK ((attempt_count >= 0)),
    CONSTRAINT openfoodfacts_sync_queue_revision_check CHECK ((revision > 0)),
    CONSTRAINT openfoodfacts_sync_queue_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'processing'::text, 'failed'::text, 'succeeded'::text])))
);


--
-- Name: TABLE openfoodfacts_sync_queue; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.openfoodfacts_sync_queue IS 'Durable, revision-safe state and history for automatic Open Food Facts product contributions.';


--
-- Name: oral_care_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.oral_care_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    entry_date date DEFAULT CURRENT_DATE NOT NULL,
    start_time timestamp with time zone,
    end_time timestamp with time zone,
    duration_seconds integer,
    care_type character varying(30) DEFAULT 'brushing'::character varying NOT NULL,
    custom_label character varying(50),
    provider character varying(50) DEFAULT 'manual'::character varying NOT NULL,
    external_id character varying(255),
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id uuid,
    updated_by_user_id uuid,
    CONSTRAINT chk_oral_care_sessions_care_type CHECK (((care_type)::text = ANY ((ARRAY['brushing'::character varying, 'flossing'::character varying, 'mouthwash'::character varying, 'tongue_cleaning'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT chk_oral_care_sessions_custom_label CHECK (((((care_type)::text = 'other'::text) AND (custom_label IS NOT NULL) AND (btrim((custom_label)::text) <> ''::text)) OR (((care_type)::text <> 'other'::text) AND (custom_label IS NULL)))),
    CONSTRAINT chk_oral_care_sessions_time_order CHECK (((start_time IS NULL) OR (end_time IS NULL) OR (end_time >= start_time))),
    CONSTRAINT oral_care_sessions_duration_seconds_check CHECK (((duration_seconds IS NULL) OR (duration_seconds > 0)))
);


--
-- Name: passkey; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.passkey (
    id text NOT NULL,
    name text,
    public_key text NOT NULL,
    user_id uuid NOT NULL,
    credential_id text NOT NULL,
    counter integer NOT NULL,
    device_type text NOT NULL,
    backed_up boolean NOT NULL,
    transports text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    aaguid text
);


--
-- Name: passkey_registration_tickets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.passkey_registration_tickets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    ticket_hash text NOT NULL,
    user_id uuid NOT NULL,
    session_token text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: plate_bars; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.plate_bars (
    user_id uuid NOT NULL,
    id character varying(64) NOT NULL,
    name character varying(60),
    kind character varying(10) NOT NULL,
    weight numeric(7,3) NOT NULL,
    "position" smallint DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id uuid,
    updated_by_user_id uuid,
    CONSTRAINT plate_bars_id_check CHECK ((char_length((id)::text) >= 1)),
    CONSTRAINT plate_bars_kind_check CHECK (((kind)::text = ANY ((ARRAY['barbell'::character varying, 'womens'::character varying, 'ez'::character varying, 'trap'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT plate_bars_name_check CHECK (((name IS NULL) OR (char_length(btrim((name)::text)) >= 1))),
    CONSTRAINT plate_bars_weight_check CHECK (((weight >= (0)::numeric) AND (weight <= (100)::numeric)))
);


--
-- Name: plate_inventories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.plate_inventories (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    weight_unit character varying(3) DEFAULT 'kg'::character varying NOT NULL,
    bars jsonb DEFAULT '[]'::jsonb NOT NULL,
    plates jsonb DEFAULT '[]'::jsonb NOT NULL,
    collars_enabled boolean DEFAULT false NOT NULL,
    collar_weight numeric(7,3) DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id uuid,
    updated_by_user_id uuid,
    CONSTRAINT plate_inventories_bars_check CHECK ((jsonb_typeof(bars) = 'array'::text)),
    CONSTRAINT plate_inventories_collar_check CHECK ((collar_weight >= (0)::numeric)),
    CONSTRAINT plate_inventories_plates_check CHECK ((jsonb_typeof(plates) = 'array'::text)),
    CONSTRAINT plate_inventories_unit_check CHECK (((weight_unit)::text = ANY ((ARRAY['kg'::character varying, 'lbs'::character varying])::text[])))
);


--
-- Name: pregnancies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pregnancies (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    due_date date NOT NULL,
    due_date_basis character varying(20) DEFAULT 'lmp'::character varying NOT NULL,
    lmp_date date,
    conception_date date,
    fetus_count smallint DEFAULT 1 NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    ended_on date,
    outcome character varying(30),
    prenatal_medication_id uuid,
    supplement_medication_id uuid,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: pregnancy_checklist_state; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pregnancy_checklist_state (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    pregnancy_id uuid NOT NULL,
    template_key text,
    custom_title text,
    week smallint DEFAULT 0 NOT NULL,
    completed_at timestamp with time zone,
    dismissed boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: pregnancy_contractions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pregnancy_contractions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    pregnancy_id uuid NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    ended_at timestamp with time zone,
    intensity smallint,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: pregnancy_kick_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pregnancy_kick_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    pregnancy_id uuid NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    ended_at timestamp with time zone,
    kick_count smallint DEFAULT 0 NOT NULL,
    kick_times timestamp with time zone[] DEFAULT '{}'::timestamp with time zone[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: pregnancy_photos; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pregnancy_photos (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    pregnancy_id uuid NOT NULL,
    week smallint NOT NULL,
    entry_date date DEFAULT CURRENT_DATE NOT NULL,
    file_path text NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.profiles (
    id uuid NOT NULL,
    full_name text,
    avatar_url text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    date_of_birth date,
    phone text,
    bio text,
    phone_number character varying(20),
    gender character varying(10),
    sleep_need_method character varying(30) DEFAULT 'mctq_corrected'::character varying,
    sleep_need_confidence character varying(10) DEFAULT 'low'::character varying,
    sleep_need_based_on_days integer DEFAULT 0,
    sleep_need_last_calculated timestamp with time zone,
    sd_workday_hours numeric(4,2),
    sd_freeday_hours numeric(4,2),
    baseline_sleep_need numeric(4,2) DEFAULT 8.25,
    social_jetlag_hours numeric(4,2),
    menstruation_status text,
    is_demo_account boolean DEFAULT false NOT NULL,
    CONSTRAINT profiles_menstruation_status_check CHECK (((menstruation_status IS NULL) OR (menstruation_status = ANY (ARRAY['menstruating'::text, 'not_menstruating'::text, 'postmenopausal'::text]))))
);


--
-- Name: COLUMN profiles.sleep_need_method; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.profiles.sleep_need_method IS 'Method used: mctq_corrected, rise_percentile, satiation_point, manual, default';


--
-- Name: COLUMN profiles.sleep_need_confidence; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.profiles.sleep_need_confidence IS 'Calculation confidence: low, medium, high';


--
-- Name: COLUMN profiles.sleep_need_based_on_days; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.profiles.sleep_need_based_on_days IS 'Number of days used in last calculation';


--
-- Name: COLUMN profiles.sleep_need_last_calculated; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.profiles.sleep_need_last_calculated IS 'Timestamp of last sleep need calculation';


--
-- Name: COLUMN profiles.sd_workday_hours; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.profiles.sd_workday_hours IS 'Average sleep on workdays (SD_W)';


--
-- Name: COLUMN profiles.sd_freeday_hours; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.profiles.sd_freeday_hours IS 'Average sleep on free days (SD_F)';


--
-- Name: COLUMN profiles.baseline_sleep_need; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.profiles.baseline_sleep_need IS 'Calculated baseline need (without dynamic adjustments)';


--
-- Name: COLUMN profiles.social_jetlag_hours; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.profiles.social_jetlag_hours IS 'Calculated Social Jetlag (|MSF - MSW|)';


--
-- Name: races; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.races (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    name character varying(100),
    race_date date NOT NULL,
    distance_km numeric(7,3),
    surface character varying(10) DEFAULT 'road'::character varying NOT NULL,
    goal_seconds integer,
    official_seconds integer,
    place integer,
    field_size integer,
    category character varying(50),
    notes character varying(2000),
    exercise_entry_id uuid,
    result_prompted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT races_distance_km_check CHECK (((distance_km IS NULL) OR ((distance_km > (0)::numeric) AND (distance_km <= (1000)::numeric)))),
    CONSTRAINT races_field_size_check CHECK (((field_size IS NULL) OR (field_size > 0))),
    CONSTRAINT races_goal_seconds_check CHECK (((goal_seconds IS NULL) OR (goal_seconds > 0))),
    CONSTRAINT races_official_seconds_check CHECK (((official_seconds IS NULL) OR (official_seconds > 0))),
    CONSTRAINT races_place_check CHECK (((place IS NULL) OR (place > 0))),
    CONSTRAINT races_surface_check CHECK (((surface)::text = ANY ((ARRAY['road'::character varying, 'trail'::character varying, 'track'::character varying])::text[])))
);


--
-- Name: rate_limit; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rate_limit (
    id uuid NOT NULL,
    key text NOT NULL,
    count integer NOT NULL,
    last_request bigint NOT NULL
);


--
-- Name: recipe_food_mappings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recipe_food_mappings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    provider_id uuid NOT NULL,
    source_food_key text NOT NULL,
    food_id uuid NOT NULL,
    variant_id uuid NOT NULL,
    quantity_per_source_unit double precision NOT NULL,
    unit text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT recipe_food_mappings_quantity_per_source_unit_check CHECK (((quantity_per_source_unit > (0)::double precision) AND (quantity_per_source_unit < 'Infinity'::double precision))),
    CONSTRAINT recipe_food_mappings_unit_check CHECK ((length(unit) > 0))
);


--
-- Name: recipe_imports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recipe_imports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    meal_id uuid NOT NULL,
    provider_id uuid NOT NULL,
    source jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT recipe_imports_source_check CHECK ((jsonb_typeof(source) = 'object'::text))
);


--
-- Name: recovery_v4_morning_snapshots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recovery_v4_morning_snapshots (
    user_id uuid NOT NULL,
    wake_date date NOT NULL,
    snapshot jsonb NOT NULL,
    finalized_at timestamp with time zone DEFAULT now() NOT NULL,
    sleep_entry_ids uuid[] DEFAULT ARRAY[]::uuid[] NOT NULL,
    CONSTRAINT recovery_v4_morning_snapshot_valid CHECK ((
CASE
    WHEN (jsonb_typeof((snapshot -> 'score'::text)) = 'number'::text) THEN ((jsonb_typeof(snapshot) = 'object'::text) AND ((snapshot ->> 'date'::text) = to_char((wake_date)::timestamp with time zone, 'YYYY-MM-DD'::text)) AND ((snapshot ->> 'status'::text) = 'ok'::text) AND ((((snapshot ->> 'score'::text))::numeric >= (0)::numeric) AND (((snapshot ->> 'score'::text))::numeric <= (100)::numeric)) AND (NOT (snapshot ? 'appleHealthNight'::text)))
    ELSE false
END IS TRUE))
);


--
-- Name: routes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.routes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    name character varying(100) NOT NULL,
    activity character varying(10) DEFAULT 'run'::character varying NOT NULL,
    source character varying(10) DEFAULT 'drawn'::character varying NOT NULL,
    distance_m double precision DEFAULT 0 NOT NULL,
    elevation_gain_m double precision,
    points jsonb DEFAULT '[]'::jsonb NOT NULL,
    cues jsonb DEFAULT '[]'::jsonb NOT NULL,
    source_exercise_entry_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT routes_activity_check CHECK (((activity)::text = ANY ((ARRAY['run'::character varying, 'walk'::character varying, 'ride'::character varying, 'hike'::character varying])::text[]))),
    CONSTRAINT routes_cues_check CHECK ((jsonb_typeof(cues) = 'array'::text)),
    CONSTRAINT routes_distance_m_check CHECK ((distance_m >= (0)::double precision)),
    CONSTRAINT routes_elevation_gain_m_check CHECK (((elevation_gain_m IS NULL) OR (elevation_gain_m >= (0)::double precision))),
    CONSTRAINT routes_points_check CHECK ((jsonb_typeof(points) = 'array'::text)),
    CONSTRAINT routes_source_check CHECK (((source)::text = ANY ((ARRAY['drawn'::character varying, 'gpx'::character varying, 'activity'::character varying, 'generated'::character varying])::text[])))
);


--
-- Name: run_goals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.run_goals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    weekly_distance_km numeric(6,1),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    race_id uuid,
    CONSTRAINT run_goals_weekly_distance_km_check CHECK (((weekly_distance_km IS NULL) OR ((weekly_distance_km > (0)::numeric) AND (weekly_distance_km <= (1000)::numeric))))
);


--
-- Name: run_programs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.run_programs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    program_id character varying(50) NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    next_index integer DEFAULT 0 NOT NULL,
    workouts jsonb DEFAULT '[]'::jsonb NOT NULL,
    adjustment_log jsonb DEFAULT '[]'::jsonb NOT NULL,
    effort_log jsonb DEFAULT '[]'::jsonb NOT NULL,
    completion_log jsonb DEFAULT '[]'::jsonb NOT NULL,
    run_days smallint[] DEFAULT '{}'::smallint[] NOT NULL,
    start_date date,
    end_date date,
    last_done_date date,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    name character varying(60),
    activity character varying(10),
    CONSTRAINT chk_run_programs_end_after_start CHECK (((end_date IS NULL) OR (start_date IS NULL) OR (end_date >= start_date))),
    CONSTRAINT run_programs_activity_check CHECK (((activity IS NULL) OR ((activity)::text = ANY ((ARRAY['run'::character varying, 'walk'::character varying])::text[])))),
    CONSTRAINT run_programs_next_index_check CHECK ((next_index >= 0)),
    CONSTRAINT run_programs_run_days_check CHECK ((run_days <@ ARRAY[(0)::smallint, (1)::smallint, (2)::smallint, (3)::smallint, (4)::smallint, (5)::smallint, (6)::smallint]))
);


--
-- Name: session; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.session (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    expires_at timestamp without time zone NOT NULL,
    token text NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    ip_address text,
    user_agent text,
    user_id uuid NOT NULL,
    impersonated_by uuid
);


--
-- Name: TABLE session; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.session IS 'Better Auth session table';


--
-- Name: shoes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.shoes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    name character varying(120) NOT NULL,
    brand character varying(120),
    model character varying(120),
    nickname character varying(120),
    purchase_date date,
    purchase_price numeric(10,2),
    starting_distance_km numeric(9,2) DEFAULT 0 NOT NULL,
    retirement_distance_km numeric(9,2) DEFAULT 800 NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    is_default boolean DEFAULT false NOT NULL,
    retired_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id uuid,
    updated_by_user_id uuid,
    garmin_gear_uuid character varying(64),
    CONSTRAINT shoes_distances_check CHECK (((starting_distance_km >= (0)::numeric) AND (retirement_distance_km > (0)::numeric))),
    CONSTRAINT shoes_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'retired'::character varying])::text[])))
);


--
-- Name: shopping_list_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.shopping_list_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    name character varying(200) NOT NULL,
    quantity numeric(12,3),
    unit character varying(40),
    checked boolean DEFAULT false NOT NULL,
    food_id uuid,
    meal_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT shopping_list_items_name_check CHECK ((char_length(btrim((name)::text)) > 0)),
    CONSTRAINT shopping_list_items_quantity_check CHECK (((quantity IS NULL) OR ((quantity > (0)::numeric) AND (quantity < (1000000)::numeric))))
);


--
-- Name: sleep_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sleep_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    entry_date date NOT NULL,
    bedtime timestamp with time zone NOT NULL,
    wake_time timestamp with time zone NOT NULL,
    duration_in_seconds integer NOT NULL,
    time_asleep_in_seconds integer,
    sleep_score numeric,
    source character varying(50) NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    deep_sleep_seconds integer,
    light_sleep_seconds integer,
    rem_sleep_seconds integer,
    awake_sleep_seconds integer,
    average_spo2_value numeric,
    lowest_spo2_value numeric,
    highest_spo2_value numeric,
    average_respiration_value numeric,
    lowest_respiration_value numeric,
    highest_respiration_value numeric,
    awake_count integer,
    avg_sleep_stress numeric,
    restless_moments_count integer,
    avg_overnight_hrv numeric,
    body_battery_change numeric,
    resting_heart_rate numeric,
    created_by_user_id uuid,
    updated_by_user_id uuid,
    record_timezone text,
    record_utc_offset_minutes integer,
    sparky_sleep_score numeric(5,2),
    device_details jsonb,
    overnight_series jsonb,
    CONSTRAINT sleep_entries_sparky_sleep_score_check CHECK (((sparky_sleep_score IS NULL) OR ((sparky_sleep_score >= (0)::numeric) AND (sparky_sleep_score <= (100)::numeric))))
);


--
-- Name: COLUMN sleep_entries.record_timezone; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.sleep_entries.record_timezone IS 'IANA timezone the entry was recorded in (e.g. America/New_York). NULL when the source provided no zone; read paths fall back to record_utc_offset_minutes, then the profile timezone.';


--
-- Name: COLUMN sleep_entries.record_utc_offset_minutes; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.sleep_entries.record_utc_offset_minutes IS 'UTC offset in minutes at recording time (e.g. -300). Used when record_timezone is absent; NULL when the source provided no zone information.';


--
-- Name: COLUMN sleep_entries.device_details; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.sleep_entries.device_details IS 'The device''s own sleep details: score breakdown and feedback, sleep need, nap seconds, breathing disruption severity, skin temperature deviation. Shape: SleepDeviceDetails in shared/src/schemas/api/SleepNight.api.zod.ts.';


--
-- Name: COLUMN sleep_entries.overnight_series; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.sleep_entries.overnight_series IS 'Overnight series the device reported that no health metric sample carries: movement, restless moments, breathing rate, SpO2, breathing disruptions. Shape: SleepOvernightSeries in shared/src/schemas/api/SleepNight.api.zod.ts.';


--
-- Name: sleep_entry_stages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sleep_entry_stages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    entry_id uuid NOT NULL,
    user_id uuid NOT NULL,
    stage_type character varying(50) NOT NULL,
    start_time timestamp with time zone NOT NULL,
    end_time timestamp with time zone NOT NULL,
    duration_in_seconds integer NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    created_by_user_id uuid,
    updated_by_user_id uuid
);


--
-- Name: sleep_need_calculations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sleep_need_calculations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    calculated_at timestamp with time zone DEFAULT now(),
    method character varying(30) NOT NULL,
    calculated_need numeric(4,2) NOT NULL,
    confidence character varying(10) NOT NULL,
    based_on_days integer NOT NULL,
    sd_workday numeric(4,2),
    sd_freeday numeric(4,2),
    sd_week numeric(4,2),
    social_jetlag_hours numeric(4,2),
    mid_sleep_workday time without time zone,
    mid_sleep_freeday time without time zone,
    mid_sleep_corrected time without time zone,
    workdays_count integer,
    freedays_count integer,
    data_start_date date,
    data_end_date date
);


--
-- Name: TABLE sleep_need_calculations; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.sleep_need_calculations IS 'History of sleep need calculations with MCTQ parameters';


--
-- Name: social_blocks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.social_blocks (
    user_id uuid NOT NULL,
    target_id uuid NOT NULL,
    kind text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT social_blocks_kind_check CHECK ((kind = ANY (ARRAY['block'::text, 'mute'::text]))),
    CONSTRAINT social_blocks_self_check CHECK ((user_id <> target_id))
);


--
-- Name: social_comments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.social_comments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    post_id uuid NOT NULL,
    user_id uuid NOT NULL,
    parent_id uuid,
    client_id uuid,
    body text NOT NULL,
    edited_at timestamp with time zone,
    hidden_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT social_comments_body_check CHECK (((char_length(body) >= 1) AND (char_length(body) <= 1000)))
);


--
-- Name: social_follows; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.social_follows (
    follower_id uuid NOT NULL,
    followee_id uuid NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    accepted_at timestamp with time zone,
    CONSTRAINT social_follows_self_check CHECK ((follower_id <> followee_id)),
    CONSTRAINT social_follows_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text])))
);


--
-- Name: social_likes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.social_likes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    post_id uuid NOT NULL,
    comment_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: social_notifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.social_notifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    type text NOT NULL,
    post_id uuid,
    comment_id uuid,
    read_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT social_notifications_type_check CHECK ((type = ANY (ARRAY['follow_request'::text, 'follow'::text, 'follow_accepted'::text, 'post_like'::text, 'comment_like'::text, 'comment'::text, 'reply'::text, 'mention'::text, 'repost'::text])))
);


--
-- Name: social_post_attachments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.social_post_attachments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    post_id uuid NOT NULL,
    "position" smallint DEFAULT 0 NOT NULL,
    kind text NOT NULL,
    snapshot jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT social_post_attachments_kind_check CHECK ((kind = ANY (ARRAY['food'::text, 'meal'::text, 'workout'::text, 'day'::text, 'award'::text])))
);


--
-- Name: social_post_photos; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.social_post_photos (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    post_id uuid NOT NULL,
    "position" smallint DEFAULT 0 NOT NULL,
    file_name text NOT NULL,
    thumbnail_name text NOT NULL,
    width integer NOT NULL,
    height integer NOT NULL,
    alt_text text,
    attachment_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT social_post_photos_alt_check CHECK (((alt_text IS NULL) OR (char_length(alt_text) <= 300)))
);


--
-- Name: social_posts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.social_posts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    client_id uuid,
    audience text NOT NULL,
    body text DEFAULT ''::text NOT NULL,
    place_name text,
    place_latitude double precision,
    place_longitude double precision,
    is_repost boolean DEFAULT false NOT NULL,
    repost_of uuid,
    edited_at timestamp with time zone,
    hidden_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT social_posts_audience_check CHECK ((audience = ANY (ARRAY['public'::text, 'followers'::text, 'family'::text, 'private'::text]))),
    CONSTRAINT social_posts_body_check CHECK ((char_length(body) <= 5000)),
    CONSTRAINT social_posts_place_name_check CHECK (((place_name IS NULL) OR (char_length(place_name) <= 120))),
    CONSTRAINT social_posts_place_point_check CHECK ((((place_latitude IS NULL) AND (place_longitude IS NULL)) OR ((place_name IS NOT NULL) AND ((place_latitude >= ('-90'::integer)::double precision) AND (place_latitude <= (90)::double precision)) AND ((place_longitude >= ('-180'::integer)::double precision) AND (place_longitude <= (180)::double precision)))))
);


--
-- Name: social_profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.social_profiles (
    user_id uuid NOT NULL,
    handle text NOT NULL,
    display_name text NOT NULL,
    bio text,
    default_audience text DEFAULT 'followers'::text NOT NULL,
    open_follow boolean DEFAULT false NOT NULL,
    hide_nutrition boolean DEFAULT false NOT NULL,
    accepted_rules_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT social_profiles_audience_check CHECK ((default_audience = ANY (ARRAY['public'::text, 'followers'::text, 'family'::text, 'private'::text]))),
    CONSTRAINT social_profiles_bio_check CHECK (((bio IS NULL) OR (char_length(bio) <= 300))),
    CONSTRAINT social_profiles_display_name_check CHECK (((char_length(display_name) >= 1) AND (char_length(display_name) <= 60))),
    CONSTRAINT social_profiles_handle_check CHECK ((handle ~ '^[a-z0-9_]{3,30}$'::text))
);


--
-- Name: social_reports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.social_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    reporter_id uuid NOT NULL,
    target_user_id uuid NOT NULL,
    post_id uuid,
    comment_id uuid,
    reason text NOT NULL,
    details text,
    content_excerpt text,
    status text DEFAULT 'open'::text NOT NULL,
    resolved_by uuid,
    resolved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT social_reports_details_check CHECK (((details IS NULL) OR (char_length(details) <= 1000))),
    CONSTRAINT social_reports_reason_check CHECK ((reason = ANY (ARRAY['spam'::text, 'harassment'::text, 'hate'::text, 'violence'::text, 'sexual'::text, 'self_harm'::text, 'other'::text]))),
    CONSTRAINT social_reports_status_check CHECK ((status = ANY (ARRAY['open'::text, 'resolved'::text, 'dismissed'::text])))
);


--
-- Name: social_saves; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.social_saves (
    user_id uuid NOT NULL,
    post_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: sparky_chat_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sparky_chat_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    session_id uuid DEFAULT gen_random_uuid() NOT NULL,
    message_type text NOT NULL,
    content text NOT NULL,
    image_url text,
    metadata jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    message text,
    response text,
    parts jsonb,
    chat_id uuid,
    CONSTRAINT sparky_chat_history_coach_chat_check CHECK (((chat_id IS NULL) OR ((metadata ->> 'coach_id'::text) IS NULL))),
    CONSTRAINT sparky_chat_history_message_type_check CHECK ((message_type = ANY (ARRAY['user'::text, 'assistant'::text])))
);


--
-- Name: COLUMN sparky_chat_history.parts; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.sparky_chat_history.parts IS 'Stores multimodal message parts (text, image, etc.) as an array of objects. Compatible with Vercel AI SDK CoreMessage parts.';


--
-- Name: sparky_chats; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sparky_chats (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    account_user_id uuid NOT NULL,
    title character varying(100),
    is_original boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: sso_provider; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sso_provider (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    provider_id text NOT NULL,
    issuer text NOT NULL,
    client_id text,
    client_secret text,
    discovery_endpoint text,
    authorization_endpoint text,
    token_endpoint text,
    jwks_endpoint text,
    userinfo_endpoint text,
    scopes text,
    additional_config text,
    domain text DEFAULT 'default.internal'::text NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    oidc_config jsonb,
    saml_config text,
    user_id uuid,
    organization_id text,
    trust_email_verified boolean DEFAULT false NOT NULL
);


--
-- Name: symptom_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.symptom_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    medication_id uuid,
    symptom_id uuid,
    symptom_name_snapshot text NOT NULL,
    severity numeric,
    severity_label character varying(40),
    logged_at timestamp with time zone DEFAULT now() NOT NULL,
    entry_date date DEFAULT CURRENT_DATE NOT NULL,
    body_location character varying(60),
    context_text text,
    bristol_type smallint,
    source character varying(50) DEFAULT 'manual'::character varying NOT NULL,
    custom_fields jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    started_at timestamp with time zone,
    ended_at timestamp with time zone,
    body_locations text[] DEFAULT '{}'::text[] NOT NULL,
    qualities text[] DEFAULT '{}'::text[] NOT NULL,
    associated_symptoms text[] DEFAULT '{}'::text[] NOT NULL,
    triggers text[] DEFAULT '{}'::text[] NOT NULL,
    phases jsonb DEFAULT '{}'::jsonb NOT NULL,
    impact character varying(20),
    peak_severity numeric,
    severity_timeline jsonb DEFAULT '[]'::jsonb NOT NULL,
    impact_timeline jsonb DEFAULT '[]'::jsonb NOT NULL,
    client_id uuid,
    CONSTRAINT symptom_entries_episode_order_check CHECK (((ended_at IS NULL) OR (started_at IS NULL) OR (ended_at >= started_at))),
    CONSTRAINT symptom_entries_impact_check CHECK (((impact IS NULL) OR ((impact)::text = ANY ((ARRAY['none'::character varying, 'mild'::character varying, 'moderate'::character varying, 'severe'::character varying])::text[]))))
);


--
-- Name: COLUMN symptom_entries.client_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.symptom_entries.client_id IS 'Client-minted idempotency key from the mobile offline queue. NULL for entries not created through a replayable client.';


--
-- Name: symptom_entry_photos; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.symptom_entry_photos (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    symptom_entry_id uuid NOT NULL,
    file_path text NOT NULL,
    caption text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: symptom_entry_treatments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.symptom_entry_treatments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    symptom_entry_id uuid NOT NULL,
    kind character varying(20) DEFAULT 'relief'::character varying NOT NULL,
    medication_id uuid,
    medication_entry_id uuid,
    name_snapshot text NOT NULL,
    dose_snapshot text,
    taken_at timestamp with time zone,
    effectiveness character varying(10),
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT symptom_entry_treatments_effectiveness_check CHECK (((effectiveness IS NULL) OR ((effectiveness)::text = ANY ((ARRAY['none'::character varying, 'partial'::character varying, 'full'::character varying])::text[])))),
    CONSTRAINT symptom_entry_treatments_kind_check CHECK (((kind)::text = ANY ((ARRAY['medication'::character varying, 'relief'::character varying])::text[])))
);


--
-- Name: symptom_free_days; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.symptom_free_days (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    entry_date date NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: training_blocks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.training_blocks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    "position" smallint NOT NULL,
    kind character varying(10) NOT NULL,
    program_id character varying(50),
    race_distance character varying(10),
    start_level character varying(12),
    start_date date NOT NULL,
    end_date date NOT NULL,
    run_days smallint[] DEFAULT '{}'::smallint[] NOT NULL,
    lifting_days smallint[] DEFAULT '{}'::smallint[] NOT NULL,
    status character varying(10) DEFAULT 'waiting'::character varying NOT NULL,
    started_program_id character varying(50),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chk_training_blocks_dates CHECK ((end_date >= start_date)),
    CONSTRAINT chk_training_blocks_kind CHECK (((((kind)::text = 'program'::text) AND (program_id IS NOT NULL)) OR (((kind)::text = 'race'::text) AND (race_distance IS NOT NULL) AND (start_level IS NOT NULL)))),
    CONSTRAINT training_blocks_kind_check CHECK (((kind)::text = ANY ((ARRAY['program'::character varying, 'race'::character varying])::text[]))),
    CONSTRAINT training_blocks_lifting_days_check CHECK ((lifting_days <@ ARRAY[(0)::smallint, (1)::smallint, (2)::smallint, (3)::smallint, (4)::smallint, (5)::smallint, (6)::smallint])),
    CONSTRAINT training_blocks_race_distance_check CHECK (((race_distance IS NULL) OR ((race_distance)::text = ANY ((ARRAY['5k'::character varying, '10k'::character varying, 'half'::character varying, 'marathon'::character varying])::text[])))),
    CONSTRAINT training_blocks_run_days_check CHECK ((run_days <@ ARRAY[(0)::smallint, (1)::smallint, (2)::smallint, (3)::smallint, (4)::smallint, (5)::smallint, (6)::smallint])),
    CONSTRAINT training_blocks_start_level_check CHECK (((start_level IS NULL) OR ((start_level)::text = ANY ((ARRAY['new'::character varying, 'some'::character varying, 'regular'::character varying, 'experienced'::character varying])::text[])))),
    CONSTRAINT training_blocks_status_check CHECK (((status)::text = ANY ((ARRAY['waiting'::character varying, 'started'::character varying, 'skipped'::character varying])::text[])))
);


--
-- Name: training_breaks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.training_breaks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    reason text NOT NULL,
    start_date date NOT NULL,
    end_date date,
    activity text DEFAULT 'none'::text NOT NULL,
    checked_on date,
    cleared_on date,
    return_choice text,
    resolved_on date,
    return_program_id text,
    return_run_target integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chk_training_breaks_dates CHECK (((end_date IS NULL) OR (end_date >= start_date))),
    CONSTRAINT chk_training_breaks_sick_rests CHECK (((reason <> 'sick'::text) OR (activity = 'none'::text))),
    CONSTRAINT training_breaks_activity_check CHECK ((activity = ANY (ARRAY['none'::text, 'easy'::text]))),
    CONSTRAINT training_breaks_reason_check CHECK ((reason = ANY (ARRAY['sick'::text, 'away'::text, 'break'::text]))),
    CONSTRAINT training_breaks_return_choice_check CHECK ((return_choice = ANY (ARRAY['ease'::text, 'skip'::text]))),
    CONSTRAINT training_breaks_return_run_target_check CHECK (((return_run_target IS NULL) OR (return_run_target >= 0)))
);


--
-- Name: two_factor; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.two_factor (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    secret text,
    backup_codes text,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    verified boolean DEFAULT true NOT NULL,
    failed_verification_count integer DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone
);


--
-- Name: user; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."user" (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email text NOT NULL,
    email_verified boolean DEFAULT false NOT NULL,
    name text,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    two_factor_enabled boolean DEFAULT false,
    banned boolean DEFAULT false,
    ban_reason text,
    ban_expires timestamp with time zone,
    role text DEFAULT 'user'::text,
    mfa_email_enabled boolean DEFAULT false,
    mfa_enforced boolean DEFAULT false,
    magic_link_token text,
    magic_link_expires timestamp with time zone,
    mfa_totp_enabled boolean DEFAULT false,
    image text,
    last_login_at timestamp with time zone
);


--
-- Name: TABLE "user"; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public."user" IS 'Better Auth user table - migrated from auth.users';


--
-- Name: COLUMN "user".image; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public."user".image IS 'Profile image URL synced from Better Auth / OIDC providers';


--
-- Name: user_allergen_preferences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_allergen_preferences (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    allergen_name text NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: user_badges; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_badges (
    user_id uuid NOT NULL,
    badge character varying(80) NOT NULL,
    tier smallint DEFAULT 1 NOT NULL,
    source character varying(20) DEFAULT 'live'::character varying NOT NULL,
    year smallint,
    earned_on date NOT NULL,
    awarded_at timestamp with time zone DEFAULT now() NOT NULL,
    seen_at timestamp with time zone,
    CONSTRAINT chk_user_badges_source CHECK (((source)::text = ANY ((ARRAY['live'::character varying, 'event'::character varying, 'early_supporter'::character varying])::text[])))
);


--
-- Name: user_calorie_rule_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_calorie_rule_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    effective_date date NOT NULL,
    goal_mode character varying(50),
    goal_mode_calculation_method character varying(50),
    goal_mode_custom_percentage integer,
    goal_mode_weekly_change_kg double precision,
    calorie_goal_adjustment_mode text,
    exercise_calorie_percentage integer,
    tdee_allow_negative_adjustment boolean,
    calorie_safety_floor_mode text,
    calorie_safety_floor_value integer,
    adaptive_activity_separate boolean,
    bmr_algorithm text,
    activity_level character varying(20),
    use_external_bmr boolean,
    include_bmr_in_net_calories boolean,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    adjust_macros_with_exercise boolean DEFAULT false NOT NULL,
    calorie_cycling_mode text DEFAULT 'off'::text NOT NULL,
    calorie_cycling_offsets smallint[] DEFAULT '{0,0,0,0,0,0,0}'::smallint[] NOT NULL,
    auto_update_macros_with_weigh_in boolean DEFAULT false CONSTRAINT user_calorie_rule_history_auto_update_macros_with_weig_not_null NOT NULL,
    exercise_macro_split_mode text DEFAULT 'goal'::text NOT NULL,
    exercise_macro_split smallint[] DEFAULT '{0,100,0}'::smallint[] NOT NULL,
    breastfeeding_mode text DEFAULT 'off'::text NOT NULL,
    breastfeeding_baby_birth_date date,
    breastfeeding_kcal_override smallint,
    calorie_burn_dedup_mode text DEFAULT 'off'::text NOT NULL,
    workout_refuel_percentage smallint DEFAULT 0 NOT NULL,
    weekly_calorie_budget_enabled boolean DEFAULT false CONSTRAINT user_calorie_rule_history_weekly_calorie_budget_enable_not_null NOT NULL,
    weekly_calorie_budget_max_shift_percent smallint DEFAULT 20 CONSTRAINT user_calorie_rule_history_weekly_calorie_budget_max_sh_not_null NOT NULL,
    first_day_of_week smallint,
    CONSTRAINT user_calorie_rule_history_breastfeeding_birth_date_check CHECK (((breastfeeding_baby_birth_date IS NULL) OR (breastfeeding_baby_birth_date >= '2000-01-01'::date))),
    CONSTRAINT user_calorie_rule_history_breastfeeding_kcal_override_check CHECK (((breastfeeding_kcal_override IS NULL) OR ((breastfeeding_kcal_override >= 0) AND (breastfeeding_kcal_override <= 1500)))),
    CONSTRAINT user_calorie_rule_history_breastfeeding_mode_check CHECK ((breastfeeding_mode = ANY (ARRAY['off'::text, 'exclusive'::text, 'partial'::text]))),
    CONSTRAINT user_calorie_rule_history_calorie_burn_dedup_mode_check CHECK ((calorie_burn_dedup_mode = ANY (ARRAY['off'::text, 'prefer_wearable'::text, 'prefer_sparky'::text]))),
    CONSTRAINT user_calorie_rule_history_exercise_macro_split_check CHECK (((cardinality(exercise_macro_split) = 3) AND (0 <= ALL (exercise_macro_split)) AND (100 >= ALL (exercise_macro_split)) AND (((exercise_macro_split[1] + exercise_macro_split[2]) + exercise_macro_split[3]) = 100))),
    CONSTRAINT user_calorie_rule_history_exercise_macro_split_mode_check CHECK ((exercise_macro_split_mode = ANY (ARRAY['goal'::text, 'custom'::text]))),
    CONSTRAINT user_calorie_rule_history_workout_refuel_percentage_check CHECK (((workout_refuel_percentage >= 0) AND (workout_refuel_percentage <= 100)))
);


--
-- Name: TABLE user_calorie_rule_history; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.user_calorie_rule_history IS 'The calorie settings in force from effective_date on, so a past day keeps the target it was logged against. Written by a trigger on user_preferences.';


--
-- Name: user_coaches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_coaches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    builtin_key text,
    name text,
    instructions text,
    tool_categories text[] DEFAULT '{}'::text[] NOT NULL,
    mode text DEFAULT 'rules'::text NOT NULL,
    rules jsonb DEFAULT '{"rules": [], "version": 1}'::jsonb NOT NULL,
    ai_rule text,
    settings jsonb DEFAULT '{}'::jsonb NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    sort_order smallint DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    write_mode text,
    CONSTRAINT chk_user_coaches_ai_rule CHECK (((mode <> 'ai_judge'::text) OR (ai_rule IS NOT NULL))),
    CONSTRAINT chk_user_coaches_builtin_key CHECK (((builtin_key IS NULL) OR (builtin_key ~ '^[a-z][a-z0-9_]{0,39}$'::text))),
    CONSTRAINT chk_user_coaches_kind CHECK ((((builtin_key IS NOT NULL) AND (name IS NULL) AND (mode = 'rules'::text)) OR ((builtin_key IS NULL) AND (name IS NOT NULL)))),
    CONSTRAINT chk_user_coaches_lengths CHECK ((((name IS NULL) OR ((length(name) >= 1) AND (length(name) <= 40))) AND ((instructions IS NULL) OR (length(instructions) <= 1000)) AND ((ai_rule IS NULL) OR (length(ai_rule) <= 500)))),
    CONSTRAINT chk_user_coaches_mode CHECK ((mode = ANY (ARRAY['rules'::text, 'ai_judge'::text]))),
    CONSTRAINT user_coaches_write_mode_check CHECK ((write_mode = ANY (ARRAY['always_allow'::text, 'ask_for_edit_delete'::text, 'always_ask'::text, 'read_only'::text])))
);


--
-- Name: user_custom_moods; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_custom_moods (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    name text NOT NULL,
    display_name text,
    icon character varying(40),
    color character varying(20),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: user_custom_nutrients; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_custom_nutrients (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    name text NOT NULL,
    unit text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    aliases jsonb DEFAULT '[]'::jsonb NOT NULL
);


--
-- Name: user_custom_symptoms; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_custom_symptoms (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    name text NOT NULL,
    display_name text,
    scale_type character varying(20) DEFAULT '1-10'::character varying NOT NULL,
    unit character varying(20),
    is_glp1_flagged boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    category character varying(30) DEFAULT 'general'::character varying NOT NULL,
    template character varying(30) DEFAULT 'generic'::character varying NOT NULL,
    sections jsonb DEFAULT '{}'::jsonb NOT NULL,
    custom_field_defs jsonb DEFAULT '[]'::jsonb NOT NULL,
    is_episodic boolean DEFAULT false NOT NULL,
    color character varying(20),
    icon character varying(40),
    is_pinned boolean DEFAULT false NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    is_archived boolean DEFAULT false NOT NULL
);


--
-- Name: user_cycle_display_preferences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_cycle_display_preferences (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    view_group character varying(255) NOT NULL,
    platform character varying(50) DEFAULT 'web'::character varying NOT NULL,
    visible_items jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: user_dashboard_layouts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_dashboard_layouts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    page_key text NOT NULL,
    layout jsonb NOT NULL,
    hidden jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: user_fasting_preferences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_fasting_preferences (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    auto_calculate boolean DEFAULT false NOT NULL,
    default_protocol text DEFAULT '16-8'::text NOT NULL,
    target_fasting_hours numeric(4,1) DEFAULT 16.0 NOT NULL,
    target_eating_hours numeric(4,1) DEFAULT 8.0 NOT NULL,
    calorie_threshold integer DEFAULT 10 NOT NULL,
    pre_end_alert_minutes integer DEFAULT 30 NOT NULL,
    eating_window_alert boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    meal_duration_minutes integer DEFAULT 0 NOT NULL,
    CONSTRAINT user_fasting_preferences_calorie_threshold_check CHECK (((calorie_threshold >= 0) AND (calorie_threshold <= 500))),
    CONSTRAINT user_fasting_preferences_eating_hours_check CHECK (((target_eating_hours >= (0)::numeric) AND (target_eating_hours <= (24)::numeric))),
    CONSTRAINT user_fasting_preferences_fasting_hours_check CHECK (((target_fasting_hours > (0)::numeric) AND (target_fasting_hours <= (168)::numeric))),
    CONSTRAINT user_fasting_preferences_meal_duration_check CHECK (((meal_duration_minutes >= 0) AND (meal_duration_minutes <= 60))),
    CONSTRAINT user_fasting_preferences_pre_end_alert_check CHECK (((pre_end_alert_minutes >= 0) AND (pre_end_alert_minutes <= 180)))
);


--
-- Name: TABLE user_fasting_preferences; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.user_fasting_preferences IS 'Per-user preferences for intermittent fasting targets, auto-calculation from food entries, and notification timing.';


--
-- Name: COLUMN user_fasting_preferences.auto_calculate; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_fasting_preferences.auto_calculate IS 'Whether fasting windows and current fasting status are automatically calculated from food entries.';


--
-- Name: COLUMN user_fasting_preferences.calorie_threshold; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_fasting_preferences.calorie_threshold IS 'Minimum calories in a food entry required to break a fast (ignoring plain water, black coffee, etc.).';


--
-- Name: COLUMN user_fasting_preferences.pre_end_alert_minutes; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_fasting_preferences.pre_end_alert_minutes IS 'Advance warning notification in minutes before the target fasting goal is reached.';


--
-- Name: COLUMN user_fasting_preferences.meal_duration_minutes; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_fasting_preferences.meal_duration_minutes IS 'Minutes after the last food of a meal before an automatically calculated fast starts (0 to 60). The meal keeps its own time.';


--
-- Name: user_goals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_goals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    goal_date date,
    calories numeric DEFAULT 2000,
    protein numeric DEFAULT 150,
    carbs numeric DEFAULT 250,
    fat numeric DEFAULT 67,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    saturated_fat numeric DEFAULT 20,
    polyunsaturated_fat numeric DEFAULT 10,
    monounsaturated_fat numeric DEFAULT 25,
    trans_fat numeric DEFAULT 0,
    cholesterol numeric DEFAULT 300,
    sodium numeric DEFAULT 2300,
    potassium numeric DEFAULT 3500,
    dietary_fiber numeric DEFAULT 25,
    sugars numeric DEFAULT 50,
    vitamin_a numeric DEFAULT 900,
    vitamin_c numeric DEFAULT 90,
    calcium numeric DEFAULT 1000,
    iron numeric DEFAULT 18,
    target_exercise_calories_burned numeric,
    target_exercise_duration_minutes integer,
    protein_percentage numeric,
    carbs_percentage numeric,
    fat_percentage numeric,
    breakfast_percentage numeric,
    lunch_percentage numeric,
    dinner_percentage numeric,
    snacks_percentage numeric,
    water_goal_ml numeric(10,3),
    custom_nutrients jsonb DEFAULT '{}'::jsonb,
    custom_meal_percentages jsonb DEFAULT '{}'::jsonb,
    caffeine_mg numeric,
    alcohol_g numeric,
    target_steps integer,
    added_sugars numeric,
    protein_g_per_kg numeric(6,3),
    carbs_g_per_kg numeric(6,3),
    fat_g_per_kg numeric(6,3),
    macro_reference_weight_kg numeric(6,3)
);


--
-- Name: COLUMN user_goals.caffeine_mg; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_goals.caffeine_mg IS 'Daily caffeine ceiling in mg. NULL means "use the default" (400, FDA: not generally associated with dangerous effects in healthy adults). Direction defaults to "maximum" via shared BUILTIN_MAXIMUM_GOAL_NUTRIENTS.';


--
-- Name: COLUMN user_goals.alcohol_g; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_goals.alcohol_g IS 'Daily ethanol ceiling in grams. NULL means "use the default" (28 g = 2 US standard drinks, the higher of the two sex-specific US Dietary Guidelines figures -- a default that scolds is worse than one the user raises). Displayed as standard drinks via user_preferences.standard_drink_grams.';


--
-- Name: COLUMN user_goals.added_sugars; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_goals.added_sugars IS 'Daily added-sugars ceiling in grams. NULL means no limit set.';


--
-- Name: user_ignored_updates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_ignored_updates (
    user_id uuid NOT NULL,
    variant_id uuid NOT NULL,
    ignored_at_timestamp timestamp with time zone NOT NULL
);


--
-- Name: user_meal_visibilities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_meal_visibilities (
    user_id uuid NOT NULL,
    meal_type_id uuid NOT NULL,
    is_visible boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT now(),
    show_in_quick_log boolean DEFAULT true,
    default_time time without time zone
);


--
-- Name: COLUMN user_meal_visibilities.default_time; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_meal_visibilities.default_time IS 'Per-user override of meal_types.default_time (same pattern as is_visible/show_in_quick_log).';


--
-- Name: user_medication_display_preferences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_medication_display_preferences (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    view_group character varying(255) NOT NULL,
    platform character varying(50) DEFAULT 'web'::character varying NOT NULL,
    visible_items jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: user_mood_display_preferences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_mood_display_preferences (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    platform character varying(50) DEFAULT 'web'::character varying NOT NULL,
    hidden_moods text[] DEFAULT '{}'::text[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: user_nutrient_display_preferences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_nutrient_display_preferences (
    id integer NOT NULL,
    user_id uuid NOT NULL,
    view_group character varying(255) NOT NULL,
    platform character varying(50) NOT NULL,
    visible_nutrients jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: user_nutrient_display_preferences_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.user_nutrient_display_preferences_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: user_nutrient_display_preferences_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.user_nutrient_display_preferences_id_seq OWNED BY public.user_nutrient_display_preferences.id;


--
-- Name: user_nutrient_goal_preferences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_nutrient_goal_preferences (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    nutrient_key text NOT NULL,
    goal_type text NOT NULL,
    target_min numeric,
    target_max numeric,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT user_nutrient_goal_preferences_goal_type_check CHECK ((goal_type = ANY (ARRAY['minimum'::text, 'maximum'::text, 'target'::text]))),
    CONSTRAINT user_nutrient_goal_preferences_target_band CHECK (((goal_type <> 'target'::text) OR ((target_min IS NOT NULL) AND (target_max IS NOT NULL) AND (target_min <= target_max))))
);


--
-- Name: user_oidc_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_oidc_links (
    id integer NOT NULL,
    user_id uuid NOT NULL,
    oidc_provider_id integer NOT NULL,
    oidc_sub text NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: user_oidc_links_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.user_oidc_links_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: user_oidc_links_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.user_oidc_links_id_seq OWNED BY public.user_oidc_links.id;


--
-- Name: user_preferences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_preferences (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    date_format text DEFAULT 'MM/DD/YYYY'::text NOT NULL,
    default_weight_unit text DEFAULT 'kg'::text NOT NULL,
    default_measurement_unit text DEFAULT 'cm'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    auto_clear_history text DEFAULT 'never'::text,
    logging_level text DEFAULT 'ERROR'::text,
    timezone text,
    default_food_data_provider_id uuid,
    item_display_limit integer DEFAULT 10 CONSTRAINT user_preferences_food_display_limit_not_null NOT NULL,
    water_display_unit character varying(50) DEFAULT 'ml'::character varying,
    bmr_algorithm text DEFAULT 'Mifflin-St Jeor'::text NOT NULL,
    body_fat_algorithm text DEFAULT 'U.S. Navy'::text NOT NULL,
    include_bmr_in_net_calories boolean DEFAULT false NOT NULL,
    default_distance_unit character varying(20) DEFAULT 'km'::character varying NOT NULL,
    language character varying(10) DEFAULT 'en'::character varying,
    calorie_goal_adjustment_mode text DEFAULT 'dynamic'::text,
    energy_unit character varying(4) DEFAULT 'kcal'::character varying NOT NULL,
    fat_breakdown_algorithm text DEFAULT 'AHA_GUIDELINES'::text NOT NULL,
    mineral_calculation_algorithm text DEFAULT 'RDA_STANDARD'::text NOT NULL,
    vitamin_calculation_algorithm text DEFAULT 'RDA_STANDARD'::text NOT NULL,
    sugar_calculation_algorithm text DEFAULT 'WHO_GUIDELINES'::text NOT NULL,
    auto_scale_open_food_facts_imports boolean DEFAULT false,
    exercise_calorie_percentage integer DEFAULT 100,
    activity_level character varying(20) DEFAULT 'not_much'::character varying,
    tdee_allow_negative_adjustment boolean DEFAULT false,
    default_barcode_provider_id uuid,
    auto_scale_online_imports boolean DEFAULT true,
    first_day_of_week smallint DEFAULT 0,
    barcode_fallback_open_food_facts boolean DEFAULT true,
    show_net_carbs boolean DEFAULT false NOT NULL,
    ai_assisted_conversions boolean DEFAULT true NOT NULL,
    use_external_bmr boolean DEFAULT false NOT NULL,
    goal_mode character varying(50) DEFAULT 'maintain'::character varying NOT NULL,
    goal_mode_calculation_method character varying(50) DEFAULT 'manual'::character varying NOT NULL,
    goal_mode_custom_percentage integer DEFAULT 0 NOT NULL,
    active_ai_service_id uuid,
    add_exercise_water_to_goal boolean DEFAULT false NOT NULL,
    measurement_decimal_places integer DEFAULT 0 NOT NULL,
    active_vision_ai_service_id uuid,
    added_sugar_algorithm text DEFAULT 'WHO_IDEAL'::text NOT NULL,
    time_format text DEFAULT 'h:mm A'::text NOT NULL,
    food_search_all_providers_default boolean DEFAULT false NOT NULL,
    calorie_safety_floor_mode text DEFAULT 'standard'::text NOT NULL,
    calorie_safety_floor_value integer DEFAULT 1200 NOT NULL,
    auto_contribute_openfoodfacts boolean DEFAULT false NOT NULL,
    openfoodfacts_backfill_pending boolean DEFAULT false NOT NULL,
    openfoodfacts_product_language text DEFAULT 'en'::text NOT NULL,
    chart_scale_mode text DEFAULT 'time'::text NOT NULL,
    add_food_water_to_intake boolean DEFAULT false NOT NULL,
    standard_drink_grams numeric(5,2) DEFAULT 14.00 NOT NULL,
    weekly_alcohol_limit_g numeric(7,2),
    caffeine_half_life_hours numeric(3,1) DEFAULT 5.0 NOT NULL,
    target_bedtime time without time zone DEFAULT '22:30:00'::time without time zone NOT NULL,
    adaptive_workout_suggestions boolean DEFAULT true NOT NULL,
    active_voice_ai_service_id uuid,
    voice_input_enabled boolean DEFAULT true NOT NULL,
    adaptive_activity_separate boolean DEFAULT false NOT NULL,
    max_heart_rate smallint,
    resting_heart_rate smallint,
    hr_zone_method text DEFAULT 'percent_max'::text NOT NULL,
    hr_zone_custom_floors smallint[],
    goal_mode_weekly_change_kg double precision DEFAULT 0 NOT NULL,
    adjust_macros_with_exercise boolean DEFAULT false NOT NULL,
    hr_zone_display_count smallint DEFAULT 5 NOT NULL,
    use_move_ring_active_calories boolean DEFAULT false NOT NULL,
    default_temperature_unit text DEFAULT 'celsius'::text NOT NULL,
    default_glucose_unit text DEFAULT 'mmol/L'::text NOT NULL,
    calorie_cycling_mode text DEFAULT 'off'::text NOT NULL,
    calorie_cycling_offsets smallint[] DEFAULT '{0,0,0,0,0,0,0}'::smallint[] NOT NULL,
    oral_care_daily_target smallint DEFAULT 2 NOT NULL,
    oral_care_target_seconds integer DEFAULT 120 NOT NULL,
    intervals_push_nutrition boolean DEFAULT false NOT NULL,
    bac_distribution_formula text DEFAULT 'watson'::text NOT NULL,
    bac_elimination_rate numeric(4,3) DEFAULT 0.150 NOT NULL,
    bac_display_unit text DEFAULT 'permille'::text NOT NULL,
    chat_mcp_server_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    feature_choices jsonb DEFAULT '{}'::jsonb NOT NULL,
    front_of_pack_region text DEFAULT 'none'::text NOT NULL,
    weight_trend_smoothing text DEFAULT 'sma'::text NOT NULL,
    weight_trend_ema_alpha double precision DEFAULT 0.25 NOT NULL,
    auto_update_macros_with_weigh_in boolean DEFAULT false NOT NULL,
    default_food_quantity_mode text DEFAULT 'current'::text NOT NULL,
    nutrient_display_mode text DEFAULT 'consumed'::text NOT NULL,
    default_food_share_public boolean DEFAULT false NOT NULL,
    default_exercise_share_public boolean DEFAULT false NOT NULL,
    variation_suggestions_enabled boolean DEFAULT true NOT NULL,
    carb_display_basis text DEFAULT 'total'::text NOT NULL,
    default_food_serving_unit text DEFAULT 'metric'::text NOT NULL,
    exercise_macro_split_mode text DEFAULT 'goal'::text NOT NULL,
    exercise_macro_split smallint[] DEFAULT '{0,100,0}'::smallint[] NOT NULL,
    breastfeeding_mode text DEFAULT 'off'::text NOT NULL,
    breastfeeding_baby_birth_date date,
    breastfeeding_kcal_override smallint,
    calorie_burn_dedup_mode text DEFAULT 'off'::text NOT NULL,
    running_critical_power_watts integer,
    garmin_push_weight boolean DEFAULT false NOT NULL,
    garmin_push_water boolean DEFAULT false NOT NULL,
    chat_write_mode text DEFAULT 'ask_for_edit_delete'::text NOT NULL,
    measurement_source_priority text[] DEFAULT '{}'::text[] NOT NULL,
    cycling_ftp_watts integer,
    workout_refuel_percentage smallint DEFAULT 0 NOT NULL,
    use_garmin_step_goal boolean DEFAULT false NOT NULL,
    weekly_calorie_budget_enabled boolean DEFAULT false NOT NULL,
    weekly_calorie_budget_max_shift_percent smallint DEFAULT 20 CONSTRAINT user_preferences_weekly_calorie_budget_max_shift_perce_not_null NOT NULL,
    CONSTRAINT check_energy_unit CHECK (((energy_unit)::text = ANY ((ARRAY['kcal'::character varying, 'kJ'::character varying])::text[]))),
    CONSTRAINT chk_user_preferences_glucose_unit CHECK ((default_glucose_unit = ANY (ARRAY['mmol/L'::text, 'mg/dL'::text]))),
    CONSTRAINT chk_user_preferences_oral_care_daily_target CHECK (((oral_care_daily_target >= 1) AND (oral_care_daily_target <= 6))),
    CONSTRAINT chk_user_preferences_oral_care_target_seconds CHECK (((oral_care_target_seconds >= 30) AND (oral_care_target_seconds <= 600))),
    CONSTRAINT chk_weekly_calorie_budget_max_shift_percent CHECK (((weekly_calorie_budget_max_shift_percent >= 5) AND (weekly_calorie_budget_max_shift_percent <= 50))),
    CONSTRAINT logging_level_check CHECK ((logging_level = ANY (ARRAY['DEBUG'::text, 'INFO'::text, 'WARN'::text, 'ERROR'::text, 'SILENT'::text]))),
    CONSTRAINT user_preferences_bac_display_unit_check CHECK ((bac_display_unit = ANY (ARRAY['permille'::text, 'percent'::text]))),
    CONSTRAINT user_preferences_bac_distribution_formula_check CHECK ((bac_distribution_formula = ANY (ARRAY['widmark'::text, 'watson'::text, 'seidl'::text, 'forrest'::text]))),
    CONSTRAINT user_preferences_bac_elimination_rate_range CHECK (((bac_elimination_rate >= 0.1) AND (bac_elimination_rate <= 0.25))),
    CONSTRAINT user_preferences_breastfeeding_birth_date_check CHECK (((breastfeeding_baby_birth_date IS NULL) OR (breastfeeding_baby_birth_date >= '2000-01-01'::date))),
    CONSTRAINT user_preferences_breastfeeding_kcal_override_check CHECK (((breastfeeding_kcal_override IS NULL) OR ((breastfeeding_kcal_override >= 0) AND (breastfeeding_kcal_override <= 1500)))),
    CONSTRAINT user_preferences_breastfeeding_mode_check CHECK ((breastfeeding_mode = ANY (ARRAY['off'::text, 'exclusive'::text, 'partial'::text]))),
    CONSTRAINT user_preferences_caffeine_half_life_range CHECK (((caffeine_half_life_hours >= 2.0) AND (caffeine_half_life_hours <= 8.0))),
    CONSTRAINT user_preferences_calorie_burn_dedup_mode_check CHECK ((calorie_burn_dedup_mode = ANY (ARRAY['off'::text, 'prefer_wearable'::text, 'prefer_sparky'::text]))),
    CONSTRAINT user_preferences_calorie_cycling_mode_check CHECK ((calorie_cycling_mode = ANY (ARRAY['off'::text, 'training_rest'::text, 'custom'::text]))),
    CONSTRAINT user_preferences_calorie_cycling_offsets_check CHECK (((cardinality(calorie_cycling_offsets) = 7) AND ('-40'::integer <= ALL (calorie_cycling_offsets)) AND (40 >= ALL (calorie_cycling_offsets)))),
    CONSTRAINT user_preferences_calorie_safety_floor_mode_check CHECK ((calorie_safety_floor_mode = ANY (ARRAY['standard'::text, 'custom'::text, 'disabled'::text]))),
    CONSTRAINT user_preferences_calorie_safety_floor_value_check CHECK (((calorie_safety_floor_value >= 800) AND (calorie_safety_floor_value <= 5000))),
    CONSTRAINT user_preferences_carb_display_basis_check CHECK ((carb_display_basis = ANY (ARRAY['total'::text, 'excluding_fiber'::text]))),
    CONSTRAINT user_preferences_chart_scale_mode_check CHECK ((chart_scale_mode = ANY (ARRAY['time'::text, 'point'::text]))),
    CONSTRAINT user_preferences_chat_write_mode_check CHECK ((chat_write_mode = ANY (ARRAY['always_allow'::text, 'ask_for_edit_delete'::text, 'always_ask'::text, 'read_only'::text]))),
    CONSTRAINT user_preferences_cycling_ftp_watts_check CHECK (((cycling_ftp_watts IS NULL) OR ((cycling_ftp_watts >= 50) AND (cycling_ftp_watts <= 600)))),
    CONSTRAINT user_preferences_default_food_quantity_mode_check CHECK ((default_food_quantity_mode = ANY (ARRAY['current'::text, 'serving'::text, 'last_used'::text, 'blank'::text]))),
    CONSTRAINT user_preferences_default_food_serving_unit_check CHECK ((default_food_serving_unit = ANY (ARRAY['metric'::text, 'imperial'::text]))),
    CONSTRAINT user_preferences_default_temperature_unit_check CHECK ((default_temperature_unit = ANY (ARRAY['celsius'::text, 'fahrenheit'::text]))),
    CONSTRAINT user_preferences_exercise_macro_split_check CHECK (((cardinality(exercise_macro_split) = 3) AND (0 <= ALL (exercise_macro_split)) AND (100 >= ALL (exercise_macro_split)) AND (((exercise_macro_split[1] + exercise_macro_split[2]) + exercise_macro_split[3]) = 100))),
    CONSTRAINT user_preferences_exercise_macro_split_mode_check CHECK ((exercise_macro_split_mode = ANY (ARRAY['goal'::text, 'custom'::text]))),
    CONSTRAINT user_preferences_feature_choices_no_cycle CHECK (((NOT (COALESCE((feature_choices -> 'web'::text), '{}'::jsonb) ? 'cycle'::text)) AND (NOT (COALESCE((feature_choices -> 'mobile'::text), '{}'::jsonb) ? 'cycle'::text)))),
    CONSTRAINT user_preferences_feature_choices_platforms CHECK (((jsonb_typeof(feature_choices) = 'object'::text) AND (((feature_choices - 'web'::text) - 'mobile'::text) = '{}'::jsonb) AND (jsonb_typeof(COALESCE((feature_choices -> 'web'::text), '{}'::jsonb)) = 'object'::text) AND (jsonb_typeof(COALESCE((feature_choices -> 'mobile'::text), '{}'::jsonb)) = 'object'::text))),
    CONSTRAINT user_preferences_front_of_pack_region_check CHECK ((front_of_pack_region = ANY (ARRAY['none'::text, 'brazil'::text, 'chile'::text, 'mexico'::text]))),
    CONSTRAINT user_preferences_hr_zone_custom_floors_check CHECK (((hr_zone_custom_floors IS NULL) OR (array_length(hr_zone_custom_floors, 1) = 5))),
    CONSTRAINT user_preferences_hr_zone_display_count_check CHECK ((hr_zone_display_count = ANY (ARRAY[4, 5]))),
    CONSTRAINT user_preferences_hr_zone_method_check CHECK ((hr_zone_method = ANY (ARRAY['percent_max'::text, 'heart_rate_reserve'::text, 'custom'::text]))),
    CONSTRAINT user_preferences_max_heart_rate_check CHECK (((max_heart_rate IS NULL) OR ((max_heart_rate >= 100) AND (max_heart_rate <= 250)))),
    CONSTRAINT user_preferences_nutrient_display_mode_check CHECK ((nutrient_display_mode = ANY (ARRAY['consumed'::text, 'remaining'::text, 'both'::text]))),
    CONSTRAINT user_preferences_openfoodfacts_product_language_check CHECK ((openfoodfacts_product_language ~ '^[a-z]{2}$'::text)),
    CONSTRAINT user_preferences_resting_heart_rate_check CHECK (((resting_heart_rate IS NULL) OR ((resting_heart_rate >= 25) AND (resting_heart_rate <= 150)))),
    CONSTRAINT user_preferences_running_critical_power_watts_check CHECK (((running_critical_power_watts IS NULL) OR ((running_critical_power_watts >= 50) AND (running_critical_power_watts <= 600)))),
    CONSTRAINT user_preferences_standard_drink_grams_range CHECK (((standard_drink_grams > (0)::numeric) AND (standard_drink_grams <= (50)::numeric))),
    CONSTRAINT user_preferences_time_format_check CHECK ((time_format = ANY (ARRAY['HH:mm'::text, 'h:mm A'::text, 'h:mm a'::text]))),
    CONSTRAINT user_preferences_timezone_not_empty CHECK (((timezone IS NULL) OR (timezone <> ''::text))),
    CONSTRAINT user_preferences_weekly_alcohol_limit_positive CHECK (((weekly_alcohol_limit_g IS NULL) OR (weekly_alcohol_limit_g > (0)::numeric))),
    CONSTRAINT user_preferences_weekly_weight_goal_range CHECK ((((goal_mode_weekly_change_kg >= ('-2'::integer)::double precision) AND (goal_mode_weekly_change_kg <= (2)::double precision)) AND (abs(((goal_mode_weekly_change_kg * (1000)::double precision) - round((goal_mode_weekly_change_kg * (1000)::double precision)))) < (0.000001)::double precision))),
    CONSTRAINT user_preferences_weight_trend_ema_alpha_check CHECK (((weight_trend_ema_alpha >= (0.05)::double precision) AND (weight_trend_ema_alpha <= (0.5)::double precision))),
    CONSTRAINT user_preferences_weight_trend_smoothing_check CHECK ((weight_trend_smoothing = ANY (ARRAY['sma'::text, 'ema'::text]))),
    CONSTRAINT user_preferences_workout_refuel_percentage_check CHECK (((workout_refuel_percentage >= 0) AND (workout_refuel_percentage <= 100)))
);


--
-- Name: COLUMN user_preferences.auto_scale_open_food_facts_imports; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.auto_scale_open_food_facts_imports IS 'When enabled, OpenFoodFacts imports will automatically scale nutrition values from per-100g to the serving size provided by the product';


--
-- Name: COLUMN user_preferences.auto_scale_online_imports; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.auto_scale_online_imports IS 'When enabled, nutrition values from all online database imports will auto-scale when the serving size is changed in the Edit Food Details dialog';


--
-- Name: COLUMN user_preferences.first_day_of_week; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.first_day_of_week IS 'Start day of the week: 0 for Sunday (USA standard), 1 for Monday (ISO 8601).';


--
-- Name: COLUMN user_preferences.calorie_safety_floor_mode; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.calorie_safety_floor_mode IS 'Controls adaptive calorie target clamping: standard, custom, or disabled.';


--
-- Name: COLUMN user_preferences.calorie_safety_floor_value; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.calorie_safety_floor_value IS 'Custom calorie safety floor in kcal when calorie_safety_floor_mode is custom.';


--
-- Name: COLUMN user_preferences.auto_contribute_openfoodfacts; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.auto_contribute_openfoodfacts IS 'Dormant food-owner preference for a future automatic Open Food Facts contribution release.';


--
-- Name: COLUMN user_preferences.openfoodfacts_backfill_pending; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.openfoodfacts_backfill_pending IS 'Dormant internal cursor flag for a future bounded automatic catalog backfill.';


--
-- Name: COLUMN user_preferences.openfoodfacts_product_language; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.openfoodfacts_product_language IS 'Two-letter language code printed on the product packaging and used for Open Food Facts product names.';


--
-- Name: COLUMN user_preferences.chart_scale_mode; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.chart_scale_mode IS 'Date-axis layout for report charts: time (continuous, gaps preserved) or point (categorical, entries evenly spaced).';


--
-- Name: COLUMN user_preferences.add_food_water_to_intake; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.add_food_water_to_intake IS 'When true, water_ml on logged food entries (explicit column, or the volume fallback via sf_volume_unit_to_ml) is folded into the daily water total alongside water_intake_entries. A food entry already represented by a linked water_intake_entries row (food_entry_id) is excluded, so nothing double-counts. Default false: opt-in only, so no existing user sees a change on upgrade.';


--
-- Name: COLUMN user_preferences.standard_drink_grams; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.standard_drink_grams IS 'Grams of ethanol in one standard drink for this user''s jurisdiction. US 14, UK 8 (one unit), AU/EU 10, CA 13.45, JP 20. Display divisor only.';


--
-- Name: COLUMN user_preferences.weekly_alcohol_limit_g; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.weekly_alcohol_limit_g IS 'Optional weekly ethanol ceiling in grams (NULL = none). Weekly because every published guideline is weekly (UK CMO: 14 units/week) and the daily goal system has no weekly concept. Rolled up from reportRepository.getDailyNutritionTotalsRange, not a stored aggregate.';


--
-- Name: COLUMN user_preferences.caffeine_half_life_hours; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.caffeine_half_life_hours IS 'Elimination half-life used for the "active caffeine" estimate, 2-8 h, default 5. Population estimate, not a measurement.';


--
-- Name: COLUMN user_preferences.target_bedtime; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.target_bedtime IS 'The user''s intended bedtime, local wall-clock. First consumer is the caffeine cutoff; deliberately generic so a future sleep-goal feature reuses it rather than adding a second bedtime.';


--
-- Name: COLUMN user_preferences.adaptive_workout_suggestions; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.adaptive_workout_suggestions IS 'When true, workout suggestions adapt to session feedback (difficulty, pain). When false, progression behaves exactly as before feedback existed.';


--
-- Name: COLUMN user_preferences.voice_input_enabled; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.voice_input_enabled IS 'Shows voice input in web and mobile chat. Disabling preserves the selected Voice configuration.';


--
-- Name: COLUMN user_preferences.adaptive_activity_separate; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.adaptive_activity_separate IS 'Opt-in for Dynamic + Adaptive: learn a baseline without recorded activity and credit daily activity separately.';


--
-- Name: COLUMN user_preferences.max_heart_rate; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.max_heart_rate IS 'Max heart rate the person set, in bpm. NULL derives it from date of birth.';


--
-- Name: COLUMN user_preferences.resting_heart_rate; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.resting_heart_rate IS 'Resting heart rate the person set, in bpm. Needed for the heart_rate_reserve method.';


--
-- Name: COLUMN user_preferences.hr_zone_method; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.hr_zone_method IS 'How the five zone floors are worked out: percent_max, heart_rate_reserve (Karvonen) or custom.';


--
-- Name: COLUMN user_preferences.hr_zone_custom_floors; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.hr_zone_custom_floors IS 'Five ascending bpm floors, zone 1 first, used when hr_zone_method is custom.';


--
-- Name: COLUMN user_preferences.goal_mode_weekly_change_kg; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.goal_mode_weekly_change_kg IS 'Signed kilograms per week for goal_mode=weekly: negative loses, positive gains, zero maintains. Stored to gram precision; does not change existing percentage goals.';


--
-- Name: COLUMN user_preferences.hr_zone_display_count; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.hr_zone_display_count IS 'Heart rate bands shown in reports and settings: 5 zones or 4 tiers (zones 1-2 merged as Light). Storage and training load always use five zones.';


--
-- Name: COLUMN user_preferences.use_move_ring_active_calories; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.use_move_ring_active_calories IS 'iPhone sync reads daily active calories from the Apple Move ring instead of the Apple Health Active Energy total.';


--
-- Name: COLUMN user_preferences.default_temperature_unit; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.default_temperature_unit IS 'Unit temperatures are shown in: celsius or fahrenheit. Stored temperatures stay in °C.';


--
-- Name: COLUMN user_preferences.bac_distribution_formula; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.bac_distribution_formula IS 'How the estimated blood alcohol curve works out Widmark''s r from the profile: widmark, watson (default), seidl or forrest.';


--
-- Name: COLUMN user_preferences.bac_elimination_rate; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.bac_elimination_rate IS 'Alcohol elimination for the estimated blood alcohol curve, per mille per hour, 0.10-0.25, default 0.15. Population estimate, not a measurement.';


--
-- Name: COLUMN user_preferences.bac_display_unit; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.bac_display_unit IS 'Unit the estimated blood alcohol is shown in: permille (default) or percent. Display only; the server works in per mille.';


--
-- Name: COLUMN user_preferences.feature_choices; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.feature_choices IS 'Explicit on/off choices for optional features, one map per platform ({"web": {...}, "mobile": {...}}), keyed by feature id (the shared OPTIONAL_FEATURES registry; well-formed ids a newer app knows are kept too). A missing platform or key uses the registry default; cycle is never stored here. Read and written only through /api/user-preferences/features. UI only: no route reads it to block access.';


--
-- Name: COLUMN user_preferences.weight_trend_smoothing; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.weight_trend_smoothing IS 'Smoothing of the weight trend line on charts: sma (7-day average) or ema (exponential). Display only.';


--
-- Name: COLUMN user_preferences.weight_trend_ema_alpha; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.weight_trend_ema_alpha IS 'Share of each new day blended into the ema trend, 0.05 to 0.5. Read only when weight_trend_smoothing is ema.';


--
-- Name: COLUMN user_preferences.default_food_quantity_mode; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.default_food_quantity_mode IS 'Where the quantity starts when logging a food: current, serving, last_used or blank.';


--
-- Name: COLUMN user_preferences.nutrient_display_mode; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.nutrient_display_mode IS 'How nutrient totals show against goals on the web diary: consumed, remaining or both.';


--
-- Name: COLUMN user_preferences.default_food_share_public; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.default_food_share_public IS 'New foods the person creates are shared publicly unless they choose otherwise.';


--
-- Name: COLUMN user_preferences.default_exercise_share_public; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.default_exercise_share_public IS 'New exercises the person creates are shared publicly unless they choose otherwise.';


--
-- Name: COLUMN user_preferences.variation_suggestions_enabled; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.variation_suggestions_enabled IS 'Show the "you have done this in most recent workouts, try a variation?" suggestion during workouts.';


--
-- Name: COLUMN user_preferences.running_critical_power_watts; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.running_critical_power_watts IS 'Runner''s own critical power in watts (50 to 600), the base of the five running power zones. NULL = estimate from the run.';


--
-- Name: COLUMN user_preferences.measurement_source_priority; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.measurement_source_priority IS 'Sources of body measurements and daily Active Calories, highest first. A lower source does not replace a higher one''s value for the day. Empty: the last write wins.';


--
-- Name: COLUMN user_preferences.cycling_ftp_watts; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_preferences.cycling_ftp_watts IS 'Rider''s own threshold power (FTP) in watts (50 to 600), the base of the seven cycling power zones. NULL = estimate from recent rides.';


--
-- Name: user_symptom_options; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_symptom_options (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    kind character varying(30) NOT NULL,
    name text NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    is_hidden boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT user_symptom_options_kind_check CHECK (((kind)::text = ANY ((ARRAY['location'::character varying, 'head_location'::character varying, 'quality'::character varying, 'associated'::character varying, 'trigger'::character varying, 'relief'::character varying])::text[])))
);


--
-- Name: user_water_containers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_water_containers (
    id integer NOT NULL,
    user_id uuid NOT NULL,
    name character varying(255) NOT NULL,
    volume numeric(10,3) NOT NULL,
    unit character varying(50) NOT NULL,
    is_primary boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    servings_per_container integer DEFAULT 1 NOT NULL,
    hydration_factor numeric(4,3) DEFAULT 1.000 NOT NULL,
    linked_food_id uuid,
    linked_variant_id uuid,
    linked_meal_type_id uuid,
    linked_quantity numeric DEFAULT 1 NOT NULL,
    is_quick_add boolean DEFAULT false NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    linked_meal_id uuid,
    CONSTRAINT user_water_containers_hydration_factor_range CHECK (((hydration_factor >= (0)::numeric) AND (hydration_factor <= (2)::numeric))),
    CONSTRAINT user_water_containers_one_link CHECK (((linked_food_id IS NULL) OR (linked_meal_id IS NULL)))
);


--
-- Name: COLUMN user_water_containers.volume; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_water_containers.volume IS 'Millilitres one press of "+" logs for an UNLINKED container. On a LINKED container it is instead an override meaning "the glass holds more liquid than the food itself" -- a cordial concentrate, an electrolyte tablet, a powder -- and 0 means "no override, take the volume from the linked food".';


--
-- Name: COLUMN user_water_containers.hydration_factor; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_water_containers.hydration_factor IS 'Multiplier applied to this container''s water credit (0-2, default 1.0). Scales ONLY hydration; a linked food''s calories, macros, caffeine and alcohol always count in full.';


--
-- Name: COLUMN user_water_containers.linked_food_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_water_containers.linked_food_id IS 'When set, pressing "+" on this container also logs this food to the diary and links the two rows. SET NULL on food deletion so the container survives as a plain water container.';


--
-- Name: COLUMN user_water_containers.linked_quantity; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_water_containers.linked_quantity IS 'How much of the linked food one press of "+" logs, in the linked variant''s own serving unit. Replaces servings_per_container for linked containers: the diary entry, and every nutrient on it, scales with this. Meaningless without linked_food_id; always 1 for unlinked containers.';


--
-- Name: COLUMN user_water_containers.is_quick_add; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_water_containers.is_quick_add IS 'True for a quick-add drink preset: rendered as a tile grid rather than in the hydration carousel, and never eligible to be the primary container.';


--
-- Name: COLUMN user_water_containers.sort_order; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_water_containers.sort_order IS 'User-arranged order within its group (presets or containers). Ties fall back to created_at.';


--
-- Name: COLUMN user_water_containers.linked_meal_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_water_containers.linked_meal_id IS 'Saved meal this drink logs on each press (#2898). Never set together with linked_food_id. Cleared when the meal is deleted.';


--
-- Name: user_water_containers_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.user_water_containers_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: user_water_containers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.user_water_containers_id_seq OWNED BY public.user_water_containers.id;


--
-- Name: user_webhooks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_webhooks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    name text NOT NULL,
    url text NOT NULL,
    secret text,
    events text[] DEFAULT ARRAY['food.logged'::text, 'exercise.logged'::text, 'water.logged'::text, 'checkin.logged'::text, 'fasting.completed'::text] NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    last_triggered_at timestamp with time zone,
    last_status integer,
    last_error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: v_mctq_analysis; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.v_mctq_analysis AS
 SELECT se.user_id,
    se.entry_date AS date,
    EXTRACT(dow FROM se.entry_date) AS day_of_week,
        CASE
            WHEN (dcc.classified_as IS NOT NULL) THEN dcc.classified_as
            WHEN (EXTRACT(dow FROM se.entry_date) = ANY (ARRAY[(0)::numeric, (6)::numeric])) THEN 'freeday'::character varying
            ELSE 'workday'::character varying
        END AS day_type,
    ((se.duration_in_seconds)::numeric / 3600.0) AS tst_hours,
        CASE
            WHEN ((se.bedtime IS NOT NULL) AND (se.wake_time IS NOT NULL)) THEN ((se.bedtime + ((se.wake_time - se.bedtime) / (2)::double precision)))::time without time zone
            ELSE NULL::time without time zone
        END AS mid_sleep,
    se.bedtime,
    se.wake_time,
        CASE
            WHEN (se.wake_time IS NOT NULL) THEN (EXTRACT(hour FROM se.wake_time) + (EXTRACT(minute FROM se.wake_time) / 60.0))
            ELSE NULL::numeric
        END AS wake_hour
   FROM (public.sleep_entries se
     LEFT JOIN public.day_classification_cache dcc ON (((se.user_id = dcc.user_id) AND (EXTRACT(dow FROM se.entry_date) = (dcc.day_of_week)::numeric))))
  WHERE ((se.bedtime IS NOT NULL) AND (se.wake_time IS NOT NULL) AND (se.duration_in_seconds > 0));


--
-- Name: VIEW v_mctq_analysis; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON VIEW public.v_mctq_analysis IS 'View for MCTQ analysis with day classification and TST';


--
-- Name: v_mctq_stats; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.v_mctq_stats AS
 WITH recent_data AS (
         SELECT v_mctq_analysis.user_id,
            v_mctq_analysis.day_type,
            v_mctq_analysis.tst_hours,
            v_mctq_analysis.mid_sleep,
            v_mctq_analysis.wake_hour
           FROM public.v_mctq_analysis
          WHERE ((v_mctq_analysis.date >= (CURRENT_DATE - '90 days'::interval)) AND (v_mctq_analysis.tst_hours IS NOT NULL) AND ((v_mctq_analysis.tst_hours >= (3)::numeric) AND (v_mctq_analysis.tst_hours <= (14)::numeric)))
        ), workday_stats AS (
         SELECT recent_data.user_id,
            avg(recent_data.tst_hours) AS sd_workday,
            avg((EXTRACT(hour FROM recent_data.mid_sleep) + (EXTRACT(minute FROM recent_data.mid_sleep) / 60.0))) AS msw_hour,
            count(*) AS workday_count
           FROM recent_data
          WHERE ((recent_data.day_type)::text = 'workday'::text)
          GROUP BY recent_data.user_id
        ), freeday_stats AS (
         SELECT recent_data.user_id,
            avg(recent_data.tst_hours) AS sd_freeday,
            avg((EXTRACT(hour FROM recent_data.mid_sleep) + (EXTRACT(minute FROM recent_data.mid_sleep) / 60.0))) AS msf_hour,
            count(*) AS freeday_count
           FROM recent_data
          WHERE ((recent_data.day_type)::text = 'freeday'::text)
          GROUP BY recent_data.user_id
        )
 SELECT COALESCE(w.user_id, f.user_id) AS user_id,
    round(w.sd_workday, 2) AS sd_workday,
    round(f.sd_freeday, 2) AS sd_freeday,
    round(((((5)::numeric * COALESCE(w.sd_workday, (7)::numeric)) + ((2)::numeric * COALESCE(f.sd_freeday, (8)::numeric))) / (7)::numeric), 2) AS sd_week,
        CASE
            WHEN (f.sd_freeday > w.sd_workday) THEN round((f.sd_freeday - ((f.sd_freeday - ((((5)::numeric * w.sd_workday) + ((2)::numeric * f.sd_freeday)) / (7)::numeric)) / (2)::numeric)), 2)
            ELSE round(((((5)::numeric * COALESCE(w.sd_workday, (7)::numeric)) + ((2)::numeric * COALESCE(f.sd_freeday, (8)::numeric))) / (7)::numeric), 2)
        END AS sleep_need_ideal,
    round(abs((COALESCE(f.msf_hour, (4)::numeric) - COALESCE(w.msw_hour, (3)::numeric))), 2) AS social_jetlag_hours,
    w.workday_count,
    f.freeday_count,
        CASE
            WHEN ((COALESCE(w.workday_count, (0)::bigint) >= 40) AND (COALESCE(f.freeday_count, (0)::bigint) >= 16)) THEN 'high'::text
            WHEN ((COALESCE(w.workday_count, (0)::bigint) >= 20) AND (COALESCE(f.freeday_count, (0)::bigint) >= 8)) THEN 'medium'::text
            ELSE 'low'::text
        END AS confidence
   FROM (workday_stats w
     FULL JOIN freeday_stats f ON ((w.user_id = f.user_id)));


--
-- Name: VIEW v_mctq_stats; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON VIEW public.v_mctq_stats IS 'Aggregated MCTQ stats per user with ideal Sleep Need calculation';


--
-- Name: verification; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.verification (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    identifier text NOT NULL,
    value text NOT NULL,
    expires_at timestamp without time zone NOT NULL,
    created_at timestamp without time zone,
    updated_at timestamp without time zone
);


--
-- Name: TABLE verification; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.verification IS 'Better Auth verification table';


--
-- Name: vitals_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.vitals_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    entry_date date NOT NULL,
    "timestamp" timestamp with time zone NOT NULL,
    systolic_mmhg numeric(5,1),
    diastolic_mmhg numeric(5,1),
    blood_glucose_mgdl numeric(5,1),
    body_temperature_celsius numeric(4,2),
    meal_context text,
    source_provider text NOT NULL,
    device_name text,
    external_id text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    pulse_bpm smallint,
    arm text,
    body_position text,
    note text,
    context_overrides text[] DEFAULT '{}'::text[] NOT NULL,
    CONSTRAINT vitals_entries_pulse_bpm_check CHECK (((pulse_bpm IS NULL) OR ((pulse_bpm >= 25) AND (pulse_bpm <= 250))))
);


--
-- Name: water_intake; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.water_intake (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    entry_date date DEFAULT CURRENT_DATE NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    water_ml numeric(10,3),
    created_by_user_id uuid,
    updated_by_user_id uuid,
    source character varying(50) DEFAULT 'manual'::character varying NOT NULL
);


--
-- Name: water_intake_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.water_intake_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    entry_date date DEFAULT CURRENT_DATE NOT NULL,
    water_ml numeric(10,3) NOT NULL,
    container_id integer,
    container_name character varying(255),
    source character varying(50) DEFAULT 'manual'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id uuid,
    logged_at timestamp with time zone DEFAULT now() NOT NULL,
    source_id character varying(255),
    food_entry_id uuid,
    hydration_factor numeric(4,3),
    client_id uuid,
    food_entry_meal_id uuid
);


--
-- Name: COLUMN water_intake_entries.source_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.water_intake_entries.source_id IS 'Provider-stable record id for idempotent re-sync (e.g. HealthKit uuid, Health Connect metadata.id). NULL for manual or pre-migration synced entries.';


--
-- Name: COLUMN water_intake_entries.food_entry_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.water_intake_entries.food_entry_id IS 'Set when this drink was logged by a container linked to a food (#2115): the diary entry created alongside it. A food entry referenced here is EXCLUDED from the food-derived water sum, so its water is counted exactly once -- here, scaled by hydration_factor. NULL for every manual or provider-synced drink.';


--
-- Name: COLUMN water_intake_entries.hydration_factor; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.water_intake_entries.hydration_factor IS 'The factor in force when this drink was logged, snapshotted like container_name so later container edits do not rewrite history. NULL on rows predating the column (treat as 1.0).';


--
-- Name: COLUMN water_intake_entries.client_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.water_intake_entries.client_id IS 'Client-minted idempotency key from the mobile offline queue. NULL for entries not created through a replayable client.';


--
-- Name: COLUMN water_intake_entries.food_entry_meal_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.water_intake_entries.food_entry_meal_id IS 'Meal logged by a meal-linked drink (#2898). Deleting the logged meal removes the drink too.';


--
-- Name: weekly_goal_plans; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.weekly_goal_plans (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    plan_name character varying(255) NOT NULL,
    start_date date NOT NULL,
    end_date date,
    is_active boolean DEFAULT true NOT NULL,
    monday_preset_id uuid,
    tuesday_preset_id uuid,
    wednesday_preset_id uuid,
    thursday_preset_id uuid,
    friday_preset_id uuid,
    saturday_preset_id uuid,
    sunday_preset_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: workout_feedback; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workout_feedback (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    exercise_preset_entry_id uuid,
    exercise_entry_id uuid,
    difficulty text,
    pain boolean DEFAULT false NOT NULL,
    pain_note text,
    created_by_user_id uuid,
    updated_by_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT workout_feedback_difficulty_check CHECK (((difficulty IS NULL) OR (difficulty = ANY (ARRAY['too_easy'::text, 'just_right'::text, 'too_hard'::text])))),
    CONSTRAINT workout_feedback_one_target CHECK (((exercise_preset_entry_id IS NULL) <> (exercise_entry_id IS NULL))),
    CONSTRAINT workout_feedback_pain_note_length CHECK (((pain_note IS NULL) OR (char_length(pain_note) <= 500))),
    CONSTRAINT workout_feedback_pain_note_requires_pain CHECK (((pain_note IS NULL) OR pain))
);


--
-- Name: TABLE workout_feedback; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.workout_feedback IS 'How a logged workout (or one exercise in it) felt: difficulty and an optional pain flag/note. Drives adaptive workout suggestions.';


--
-- Name: COLUMN workout_feedback.difficulty; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.workout_feedback.difficulty IS 'too_easy | just_right | too_hard; null when only pain was reported.';


--
-- Name: COLUMN workout_feedback.pain_note; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.workout_feedback.pain_note IS 'Free-text pain/discomfort detail. Shared like the diary it describes.';


--
-- Name: workout_link_memories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workout_link_memories (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    surviving_entry_id uuid NOT NULL,
    source text NOT NULL,
    source_ids text[] NOT NULL,
    entry_date date NOT NULL,
    resolution text NOT NULL,
    custom_calories numeric,
    surviving_supplies text[],
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: workout_plan_assignment_sets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workout_plan_assignment_sets (
    id integer NOT NULL,
    assignment_id integer NOT NULL,
    set_number integer NOT NULL,
    set_type text DEFAULT 'Working Set'::text,
    reps integer,
    weight numeric(10,2),
    duration integer,
    rest_time integer,
    notes text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    distance numeric,
    target_pace numeric,
    target_rpe numeric(3,1)
);


--
-- Name: COLUMN workout_plan_assignment_sets.distance; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.workout_plan_assignment_sets.distance IS 'Target distance in km; meaningful on duration_distance and weight_distance sets.';


--
-- Name: COLUMN workout_plan_assignment_sets.target_pace; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.workout_plan_assignment_sets.target_pace IS 'Target pace of a cardio set in seconds per km.';


--
-- Name: COLUMN workout_plan_assignment_sets.target_rpe; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.workout_plan_assignment_sets.target_rpe IS 'Target effort (RPE 1-10) of a cardio set.';


--
-- Name: workout_plan_assignment_sets_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.workout_plan_assignment_sets_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: workout_plan_assignment_sets_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.workout_plan_assignment_sets_id_seq OWNED BY public.workout_plan_assignment_sets.id;


--
-- Name: workout_plan_template_assignments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workout_plan_template_assignments (
    id integer NOT NULL,
    template_id integer NOT NULL,
    day_of_week integer,
    workout_preset_id integer,
    exercise_id uuid,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    sort_order integer DEFAULT 0,
    session_index integer,
    session_name character varying(100),
    proposals_applied_at timestamp with time zone,
    CONSTRAINT chk_workout_assignment_type CHECK ((((workout_preset_id IS NOT NULL) AND (exercise_id IS NULL)) OR ((workout_preset_id IS NULL) AND (exercise_id IS NOT NULL))))
);


--
-- Name: workout_plan_template_assignments_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.workout_plan_template_assignments_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: workout_plan_template_assignments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.workout_plan_template_assignments_id_seq OWNED BY public.workout_plan_template_assignments.id;


--
-- Name: workout_plan_templates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workout_plan_templates (
    id integer NOT NULL,
    user_id uuid NOT NULL,
    plan_name character varying(255) NOT NULL,
    description text,
    start_date date,
    end_date date,
    is_active boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    schedule_type character varying(20) DEFAULT 'sequential'::character varying NOT NULL,
    entry_mode character varying(20) DEFAULT 'prompt'::character varying NOT NULL,
    training_days smallint[] DEFAULT '{}'::smallint[] NOT NULL,
    CONSTRAINT chk_workout_plan_entry_mode CHECK (((entry_mode)::text = ANY ((ARRAY['prompt'::character varying, 'prefill'::character varying])::text[]))),
    CONSTRAINT chk_workout_plan_schedule_type CHECK (((schedule_type)::text = ANY ((ARRAY['weekly'::character varying, 'sequential'::character varying])::text[]))),
    CONSTRAINT chk_workout_plan_training_days CHECK ((training_days <@ ARRAY[(0)::smallint, (1)::smallint, (2)::smallint, (3)::smallint, (4)::smallint, (5)::smallint, (6)::smallint]))
);


--
-- Name: workout_plan_templates_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.workout_plan_templates_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: workout_plan_templates_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.workout_plan_templates_id_seq OWNED BY public.workout_plan_templates.id;


--
-- Name: workout_preset_exercise_sets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workout_preset_exercise_sets (
    id integer NOT NULL,
    workout_preset_exercise_id integer CONSTRAINT workout_preset_exercise_set_workout_preset_exercise_id_not_null NOT NULL,
    set_number integer NOT NULL,
    set_type text DEFAULT 'Working Set'::text,
    reps integer,
    weight numeric(10,2),
    duration integer,
    rest_time integer,
    notes text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    distance numeric,
    target_pace numeric,
    target_rpe numeric(3,1)
);


--
-- Name: COLUMN workout_preset_exercise_sets.target_pace; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.workout_preset_exercise_sets.target_pace IS 'Target pace of a cardio set in seconds per km.';


--
-- Name: COLUMN workout_preset_exercise_sets.target_rpe; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.workout_preset_exercise_sets.target_rpe IS 'Target effort (RPE 1-10) of a cardio set.';


--
-- Name: workout_preset_exercise_sets_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.workout_preset_exercise_sets_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: workout_preset_exercise_sets_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.workout_preset_exercise_sets_id_seq OWNED BY public.workout_preset_exercise_sets.id;


--
-- Name: workout_preset_exercises; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workout_preset_exercises (
    id integer NOT NULL,
    workout_preset_id integer NOT NULL,
    exercise_id uuid NOT NULL,
    image_url text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    sort_order integer DEFAULT 0,
    superset_group integer,
    progression_mode character varying(30) DEFAULT 'rep_goal'::character varying,
    rep_goal integer,
    increment_type character varying(20) DEFAULT 'weight'::character varying,
    increment_value numeric(6,2) DEFAULT 2.5,
    equipment_brand character varying(100) DEFAULT NULL::character varying,
    ramp_increment numeric(6,2),
    failures_allowed smallint,
    deload_percent numeric,
    amrap_bonus_reps smallint,
    amrap_bonus_multiplier numeric,
    machine_id uuid,
    rep_range_min smallint,
    rep_step smallint,
    CONSTRAINT workout_preset_exercises_amrap_bonus_multiplier_range CHECK (((amrap_bonus_multiplier IS NULL) OR ((amrap_bonus_multiplier > (1)::numeric) AND (amrap_bonus_multiplier <= (5)::numeric)))),
    CONSTRAINT workout_preset_exercises_amrap_bonus_reps_range CHECK (((amrap_bonus_reps IS NULL) OR ((amrap_bonus_reps >= 1) AND (amrap_bonus_reps <= 100)))),
    CONSTRAINT workout_preset_exercises_deload_percent_range CHECK (((deload_percent IS NULL) OR ((deload_percent >= (1)::numeric) AND (deload_percent <= (50)::numeric)))),
    CONSTRAINT workout_preset_exercises_failures_allowed_range CHECK (((failures_allowed IS NULL) OR ((failures_allowed >= 0) AND (failures_allowed <= 5)))),
    CONSTRAINT workout_preset_exercises_rep_range_min_range CHECK (((rep_range_min IS NULL) OR ((rep_range_min >= 1) AND (rep_range_min <= 100)))),
    CONSTRAINT workout_preset_exercises_rep_step_range CHECK (((rep_step IS NULL) OR ((rep_step >= 1) AND (rep_step <= 10))))
);


--
-- Name: COLUMN workout_preset_exercises.superset_group; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.workout_preset_exercises.superset_group IS 'Client-assigned superset group key, scoped to the parent workout preset. NULL = not in a superset. Members share the value and are kept adjacent via sort_order.';


--
-- Name: COLUMN workout_preset_exercises.ramp_increment; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.workout_preset_exercises.ramp_increment IS 'Kg added to each successive working set within one session (negative ramps down); null = off';


--
-- Name: COLUMN workout_preset_exercises.failures_allowed; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.workout_preset_exercises.failures_allowed IS 'Consecutive missed sessions held before a deload (weight progression only); null = off';


--
-- Name: COLUMN workout_preset_exercises.deload_percent; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.workout_preset_exercises.deload_percent IS 'Percent taken off the weight on a deload; null = 10';


--
-- Name: COLUMN workout_preset_exercises.amrap_bonus_reps; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.workout_preset_exercises.amrap_bonus_reps IS 'Reps on the last working AMRAP set that earn the bonus increment; null = off';


--
-- Name: COLUMN workout_preset_exercises.amrap_bonus_multiplier; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.workout_preset_exercises.amrap_bonus_multiplier IS 'Increment multiple for the AMRAP bonus; null = 2';


--
-- Name: COLUMN workout_preset_exercises.rep_range_min; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.workout_preset_exercises.rep_range_min IS 'Double progression: bottom of the rep range (rep_goal is the top, null = 12); null = 8';


--
-- Name: COLUMN workout_preset_exercises.rep_step; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.workout_preset_exercises.rep_step IS 'Double progression: reps each working set goes up by per session; null = 1';


--
-- Name: workout_preset_exercises_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.workout_preset_exercises_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: workout_preset_exercises_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.workout_preset_exercises_id_seq OWNED BY public.workout_preset_exercises.id;


--
-- Name: workout_presets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workout_presets (
    id integer NOT NULL,
    user_id uuid NOT NULL,
    name character varying(255) NOT NULL,
    description text,
    is_public boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    workout_format character varying(20) DEFAULT 'standard'::character varying NOT NULL,
    time_cap_seconds integer,
    CONSTRAINT chk_workout_presets_format CHECK (((workout_format)::text = ANY ((ARRAY['standard'::character varying, 'interval'::character varying, 'tabata'::character varying, 'amrap'::character varying, 'emom'::character varying, 'for_time'::character varying])::text[])))
);


--
-- Name: workout_presets_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.workout_presets_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: workout_presets_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.workout_presets_id_seq OWNED BY public.workout_presets.id;


--
-- Name: xp_bests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.xp_bests (
    user_id uuid NOT NULL,
    kind character varying(10) NOT NULL,
    item_key text NOT NULL,
    day date NOT NULL,
    value double precision NOT NULL,
    attempts smallint NOT NULL,
    name text,
    CONSTRAINT chk_xp_bests_kind CHECK (((kind)::text = ANY ((ARRAY['lift'::character varying, 'distance'::character varying, 'pace'::character varying])::text[])))
);


--
-- Name: xp_daily; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.xp_daily (
    user_id uuid NOT NULL,
    day date NOT NULL,
    xp smallint DEFAULT 0 NOT NULL,
    quest_xp smallint DEFAULT 0 NOT NULL,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    facts jsonb DEFAULT '{}'::jsonb NOT NULL,
    rules_version smallint NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: xp_leaderboard_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.xp_leaderboard_members (
    user_id uuid NOT NULL,
    handle text NOT NULL,
    hidden boolean DEFAULT false NOT NULL,
    joined_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chk_xp_leaderboard_handle CHECK ((handle ~ '^[a-z0-9_]{3,30}$'::text))
);


--
-- Name: xp_profile; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.xp_profile (
    user_id uuid NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    start_day date,
    total_xp integer DEFAULT 0 NOT NULL,
    last_seen_level smallint DEFAULT 1 NOT NULL,
    badge_progress jsonb DEFAULT '{}'::jsonb NOT NULL,
    rescore_from date,
    rescore_reason character varying(40),
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: xp_score_queue; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.xp_score_queue (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    day date NOT NULL,
    queued_at timestamp with time zone DEFAULT now() NOT NULL,
    claimed_until timestamp with time zone
);


--
-- Name: xp_score_queue_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.xp_score_queue ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.xp_score_queue_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: xp_weekly; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.xp_weekly (
    user_id uuid NOT NULL,
    week_start date NOT NULL,
    quests jsonb DEFAULT '[]'::jsonb NOT NULL,
    active_days smallint DEFAULT 0 NOT NULL,
    streak_weeks smallint DEFAULT 0 NOT NULL,
    streak_passes smallint DEFAULT 0 NOT NULL,
    streak_towards_pass smallint DEFAULT 0 NOT NULL,
    used_pass boolean DEFAULT false NOT NULL,
    rules_version smallint NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: bulk_imports; Type: TABLE; Schema: system; Owner: -
--

CREATE TABLE system.bulk_imports (
    user_id uuid NOT NULL,
    kind text NOT NULL,
    status jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: food_catalog_items; Type: TABLE; Schema: system; Owner: -
--

CREATE TABLE system.food_catalog_items (
    source_key text NOT NULL,
    external_id text NOT NULL,
    release_version text NOT NULL,
    names jsonb NOT NULL,
    search_text text NOT NULL,
    nutrients jsonb NOT NULL,
    basis text DEFAULT '100g'::text NOT NULL,
    household_measures jsonb DEFAULT '[]'::jsonb NOT NULL,
    group_code text
);


--
-- Name: food_catalog_sources; Type: TABLE; Schema: system; Owner: -
--

CREATE TABLE system.food_catalog_sources (
    source_key text NOT NULL,
    display_name text NOT NULL,
    version text,
    languages text[] DEFAULT '{}'::text[] NOT NULL,
    nutrient_dictionary jsonb DEFAULT '{}'::jsonb NOT NULL,
    column_mapping jsonb DEFAULT '{}'::jsonb NOT NULL,
    release_meta jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: rate_limit_windows; Type: TABLE; Schema: system; Owner: -
--

CREATE TABLE system.rate_limit_windows (
    key text NOT NULL,
    window_start timestamp with time zone NOT NULL,
    count integer NOT NULL,
    expires_at timestamp with time zone NOT NULL
);


--
-- Name: rls_policy_state; Type: TABLE; Schema: system; Owner: -
--

CREATE TABLE system.rls_policy_state (
    id boolean DEFAULT true NOT NULL,
    file_sha256 text NOT NULL,
    catalog_fingerprint text NOT NULL,
    applied_at timestamp with time zone NOT NULL,
    CONSTRAINT rls_policy_state_id_check CHECK (id)
);


--
-- Name: scheduled_jobs; Type: TABLE; Schema: system; Owner: -
--

CREATE TABLE system.scheduled_jobs (
    name text NOT NULL,
    last_slot timestamp with time zone NOT NULL,
    claimed_by text NOT NULL,
    claimed_at timestamp with time zone NOT NULL
);


--
-- Name: schema_migrations; Type: TABLE; Schema: system; Owner: -
--

CREATE TABLE system.schema_migrations (
    id integer NOT NULL,
    name character varying(255) NOT NULL,
    applied_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: schema_migrations_id_seq; Type: SEQUENCE; Schema: system; Owner: -
--

CREATE SEQUENCE system.schema_migrations_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: schema_migrations_id_seq; Type: SEQUENCE OWNED BY; Schema: system; Owner: -
--

ALTER SEQUENCE system.schema_migrations_id_seq OWNED BY system.schema_migrations.id;


--
-- Name: set_duration_premigration_backup; Type: TABLE; Schema: system; Owner: -
--

CREATE TABLE system.set_duration_premigration_backup (
    table_name text NOT NULL,
    set_id integer NOT NULL,
    duration_old numeric NOT NULL
);


--
-- Name: backup_settings id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.backup_settings ALTER COLUMN id SET DEFAULT nextval('public.backup_settings_id_seq'::regclass);


--
-- Name: exercise_entry_sets id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entry_sets ALTER COLUMN id SET DEFAULT nextval('public.exercise_entry_sets_id_seq'::regclass);


--
-- Name: oidc_providers id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oidc_providers ALTER COLUMN id SET DEFAULT nextval('public.oidc_providers_id_seq'::regclass);


--
-- Name: user_nutrient_display_preferences id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_nutrient_display_preferences ALTER COLUMN id SET DEFAULT nextval('public.user_nutrient_display_preferences_id_seq'::regclass);


--
-- Name: user_oidc_links id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_oidc_links ALTER COLUMN id SET DEFAULT nextval('public.user_oidc_links_id_seq'::regclass);


--
-- Name: user_water_containers id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_water_containers ALTER COLUMN id SET DEFAULT nextval('public.user_water_containers_id_seq'::regclass);


--
-- Name: workout_plan_assignment_sets id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_plan_assignment_sets ALTER COLUMN id SET DEFAULT nextval('public.workout_plan_assignment_sets_id_seq'::regclass);


--
-- Name: workout_plan_template_assignments id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_plan_template_assignments ALTER COLUMN id SET DEFAULT nextval('public.workout_plan_template_assignments_id_seq'::regclass);


--
-- Name: workout_plan_templates id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_plan_templates ALTER COLUMN id SET DEFAULT nextval('public.workout_plan_templates_id_seq'::regclass);


--
-- Name: workout_preset_exercise_sets id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_preset_exercise_sets ALTER COLUMN id SET DEFAULT nextval('public.workout_preset_exercise_sets_id_seq'::regclass);


--
-- Name: workout_preset_exercises id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_preset_exercises ALTER COLUMN id SET DEFAULT nextval('public.workout_preset_exercises_id_seq'::regclass);


--
-- Name: workout_presets id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_presets ALTER COLUMN id SET DEFAULT nextval('public.workout_presets_id_seq'::regclass);


--
-- Name: schema_migrations id; Type: DEFAULT; Schema: system; Owner: -
--

ALTER TABLE ONLY system.schema_migrations ALTER COLUMN id SET DEFAULT nextval('system.schema_migrations_id_seq'::regclass);


--
-- Name: users users_email_key; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.users
    ADD CONSTRAINT users_email_key UNIQUE (email);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: account_invites account_invites_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account_invites
    ADD CONSTRAINT account_invites_pkey PRIMARY KEY (id);


--
-- Name: account_invites account_invites_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account_invites
    ADD CONSTRAINT account_invites_token_hash_key UNIQUE (token_hash);


--
-- Name: account account_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account
    ADD CONSTRAINT account_pkey PRIMARY KEY (id);


--
-- Name: account_recovery_codes account_recovery_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account_recovery_codes
    ADD CONSTRAINT account_recovery_codes_pkey PRIMARY KEY (id);


--
-- Name: account_recovery_contacts account_recovery_contacts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account_recovery_contacts
    ADD CONSTRAINT account_recovery_contacts_pkey PRIMARY KEY (id);


--
-- Name: account_recovery_requests account_recovery_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account_recovery_requests
    ADD CONSTRAINT account_recovery_requests_pkey PRIMARY KEY (id);


--
-- Name: account_security_events account_security_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account_security_events
    ADD CONSTRAINT account_security_events_pkey PRIMARY KEY (id);


--
-- Name: action_tags action_tags_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.action_tags
    ADD CONSTRAINT action_tags_pkey PRIMARY KEY (id);


--
-- Name: action_tags action_tags_user_code_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.action_tags
    ADD CONSTRAINT action_tags_user_code_unique UNIQUE (user_id, tag_code);


--
-- Name: admin_activity_logs admin_activity_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_activity_logs
    ADD CONSTRAINT admin_activity_logs_pkey PRIMARY KEY (id);


--
-- Name: ai_service_settings ai_service_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_service_settings
    ADD CONSTRAINT ai_service_settings_pkey PRIMARY KEY (id);


--
-- Name: api_key api_key_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.api_key
    ADD CONSTRAINT api_key_pkey PRIMARY KEY (id);


--
-- Name: award_events award_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.award_events
    ADD CONSTRAINT award_events_pkey PRIMARY KEY (id);


--
-- Name: backup_settings backup_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.backup_settings
    ADD CONSTRAINT backup_settings_pkey PRIMARY KEY (id);


--
-- Name: bike_components bike_components_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bike_components
    ADD CONSTRAINT bike_components_pkey PRIMARY KEY (id);


--
-- Name: bikes bikes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bikes
    ADD CONSTRAINT bikes_pkey PRIMARY KEY (id);


--
-- Name: bowel_movements bowel_movements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bowel_movements
    ADD CONSTRAINT bowel_movements_pkey PRIMARY KEY (id);


--
-- Name: bowel_no_movement_days bowel_no_movement_days_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bowel_no_movement_days
    ADD CONSTRAINT bowel_no_movement_days_pkey PRIMARY KEY (id);


--
-- Name: breathing_patterns breathing_patterns_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.breathing_patterns
    ADD CONSTRAINT breathing_patterns_pkey PRIMARY KEY (id);


--
-- Name: challenge_activity_cards challenge_activity_cards_entry_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.challenge_activity_cards
    ADD CONSTRAINT challenge_activity_cards_entry_key UNIQUE (challenge_id, exercise_entry_id);


--
-- Name: challenge_activity_cards challenge_activity_cards_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.challenge_activity_cards
    ADD CONSTRAINT challenge_activity_cards_pkey PRIMARY KEY (id);


--
-- Name: challenge_daily_scores challenge_daily_scores_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.challenge_daily_scores
    ADD CONSTRAINT challenge_daily_scores_pkey PRIMARY KEY (challenge_id, user_id, day);


--
-- Name: challenge_members challenge_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.challenge_members
    ADD CONSTRAINT challenge_members_pkey PRIMARY KEY (challenge_id, user_id);


--
-- Name: challenge_results challenge_results_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.challenge_results
    ADD CONSTRAINT challenge_results_pkey PRIMARY KEY (challenge_id, period_start, user_id);


--
-- Name: challenge_rule_changes challenge_rule_changes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.challenge_rule_changes
    ADD CONSTRAINT challenge_rule_changes_pkey PRIMARY KEY (id);


--
-- Name: challenge_score_queue challenge_score_queue_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.challenge_score_queue
    ADD CONSTRAINT challenge_score_queue_pkey PRIMARY KEY (challenge_id, user_id, day);


--
-- Name: challenges challenges_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.challenges
    ADD CONSTRAINT challenges_pkey PRIMARY KEY (id);


--
-- Name: check_in_measurement_sources check_in_measurement_sources_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.check_in_measurement_sources
    ADD CONSTRAINT check_in_measurement_sources_pkey PRIMARY KEY (check_in_measurement_id, field);


--
-- Name: check_in_measurements check_in_measurements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.check_in_measurements
    ADD CONSTRAINT check_in_measurements_pkey PRIMARY KEY (id);


--
-- Name: check_in_photos check_in_photos_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.check_in_photos
    ADD CONSTRAINT check_in_photos_pkey PRIMARY KEY (id);


--
-- Name: check_in_photos check_in_photos_user_date_type_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.check_in_photos
    ADD CONSTRAINT check_in_photos_user_date_type_unique UNIQUE (user_id, entry_date, photo_type);


--
-- Name: child_account_parents child_account_parents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.child_account_parents
    ADD CONSTRAINT child_account_parents_pkey PRIMARY KEY (id);


--
-- Name: child_accounts child_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.child_accounts
    ADD CONSTRAINT child_accounts_pkey PRIMARY KEY (child_user_id);


--
-- Name: exercise_entries chk_exercise_entries_calorie_link_role; Type: CHECK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public.exercise_entries
    ADD CONSTRAINT chk_exercise_entries_calorie_link_role CHECK (((calorie_link_role IS NULL) OR ((calorie_link_id IS NOT NULL) AND (calorie_link_role = ANY (ARRAY['primary'::text, 'secondary'::text]))))) NOT VALID;


--
-- Name: meal_plans chk_meal_plans_quantity; Type: CHECK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public.meal_plans
    ADD CONSTRAINT chk_meal_plans_quantity CHECK (((quantity IS NULL) OR ((quantity > (0)::numeric) AND (quantity < (100000)::numeric)))) NOT VALID;


--
-- Name: vitals_entries chk_vitals_arm; Type: CHECK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public.vitals_entries
    ADD CONSTRAINT chk_vitals_arm CHECK (((arm IS NULL) OR (arm = ANY (ARRAY['left'::text, 'right'::text])))) NOT VALID;


--
-- Name: vitals_entries chk_vitals_body_position; Type: CHECK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public.vitals_entries
    ADD CONSTRAINT chk_vitals_body_position CHECK (((body_position IS NULL) OR (body_position = ANY (ARRAY['sitting'::text, 'standing'::text, 'lying'::text, 'reclining'::text])))) NOT VALID;


--
-- Name: vitals_entries chk_vitals_bp_range; Type: CHECK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public.vitals_entries
    ADD CONSTRAINT chk_vitals_bp_range CHECK ((((systolic_mmhg IS NULL) OR ((systolic_mmhg >= (30)::numeric) AND (systolic_mmhg <= (300)::numeric))) AND ((diastolic_mmhg IS NULL) OR ((diastolic_mmhg >= (10)::numeric) AND (diastolic_mmhg <= (200)::numeric))))) NOT VALID;


--
-- Name: coach_nudges coach_nudges_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.coach_nudges
    ADD CONSTRAINT coach_nudges_pkey PRIMARY KEY (id);


--
-- Name: coach_profile coach_profile_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.coach_profile
    ADD CONSTRAINT coach_profile_pkey PRIMARY KEY (user_id);


--
-- Name: custom_food_source_config custom_food_source_config_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.custom_food_source_config
    ADD CONSTRAINT custom_food_source_config_pkey PRIMARY KEY (id);


--
-- Name: custom_reports custom_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.custom_reports
    ADD CONSTRAINT custom_reports_pkey PRIMARY KEY (id);


--
-- Name: custom_run_programs custom_run_programs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.custom_run_programs
    ADD CONSTRAINT custom_run_programs_pkey PRIMARY KEY (id);


--
-- Name: cycle_daily_entries cycle_daily_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cycle_daily_entries
    ADD CONSTRAINT cycle_daily_entries_pkey PRIMARY KEY (id);


--
-- Name: cycle_settings cycle_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cycle_settings
    ADD CONSTRAINT cycle_settings_pkey PRIMARY KEY (id);


--
-- Name: cycle_settings cycle_settings_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cycle_settings
    ADD CONSTRAINT cycle_settings_user_id_key UNIQUE (user_id);


--
-- Name: cycle_test_entries cycle_test_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cycle_test_entries
    ADD CONSTRAINT cycle_test_entries_pkey PRIMARY KEY (id);


--
-- Name: cycles cycles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cycles
    ADD CONSTRAINT cycles_pkey PRIMARY KEY (id);


--
-- Name: daily_completeness_status daily_completeness_status_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.daily_completeness_status
    ADD CONSTRAINT daily_completeness_status_pkey PRIMARY KEY (id);


--
-- Name: daily_completeness_status daily_completeness_status_user_date_category_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.daily_completeness_status
    ADD CONSTRAINT daily_completeness_status_user_date_category_key UNIQUE (user_id, entry_date, category);


--
-- Name: daily_health_metrics daily_health_metrics_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.daily_health_metrics
    ADD CONSTRAINT daily_health_metrics_pkey PRIMARY KEY (id);


--
-- Name: daily_sleep_need daily_sleep_need_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.daily_sleep_need
    ADD CONSTRAINT daily_sleep_need_pkey PRIMARY KEY (id);


--
-- Name: daily_sleep_need daily_sleep_need_user_id_target_date_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.daily_sleep_need
    ADD CONSTRAINT daily_sleep_need_user_id_target_date_key UNIQUE (user_id, target_date);


--
-- Name: daily_walking_loads daily_walking_loads_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.daily_walking_loads
    ADD CONSTRAINT daily_walking_loads_pkey PRIMARY KEY (user_id, kind, entry_date);


--
-- Name: day_classification_cache day_classification_cache_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.day_classification_cache
    ADD CONSTRAINT day_classification_cache_pkey PRIMARY KEY (id);


--
-- Name: day_classification_cache day_classification_cache_user_id_day_of_week_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.day_classification_cache
    ADD CONSTRAINT day_classification_cache_user_id_day_of_week_key UNIQUE (user_id, day_of_week);


--
-- Name: exercise_entries exercise_entries_load_convention_check; Type: CHECK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public.exercise_entries
    ADD CONSTRAINT exercise_entries_load_convention_check CHECK ((load_convention = ANY (ARRAY['total'::text, 'per_hand'::text, 'per_side'::text]))) NOT VALID;


--
-- Name: exercise_entries exercise_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entries
    ADD CONSTRAINT exercise_entries_pkey PRIMARY KEY (id);


--
-- Name: exercise_entry_activity_details exercise_entry_activity_details_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entry_activity_details
    ADD CONSTRAINT exercise_entry_activity_details_pkey PRIMARY KEY (id);


--
-- Name: exercise_entry_distance_series exercise_entry_distance_series_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entry_distance_series
    ADD CONSTRAINT exercise_entry_distance_series_pkey PRIMARY KEY (id);


--
-- Name: exercise_entry_edits exercise_entry_edits_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entry_edits
    ADD CONSTRAINT exercise_entry_edits_pkey PRIMARY KEY (id);


--
-- Name: exercise_entry_gps_points exercise_entry_gps_points_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entry_gps_points
    ADD CONSTRAINT exercise_entry_gps_points_pkey PRIMARY KEY (id);


--
-- Name: exercise_entry_hr_zones exercise_entry_hr_zones_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entry_hr_zones
    ADD CONSTRAINT exercise_entry_hr_zones_pkey PRIMARY KEY (id);


--
-- Name: exercise_entry_laps exercise_entry_laps_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entry_laps
    ADD CONSTRAINT exercise_entry_laps_pkey PRIMARY KEY (id);


--
-- Name: exercise_entry_map_lines exercise_entry_map_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entry_map_lines
    ADD CONSTRAINT exercise_entry_map_lines_pkey PRIMARY KEY (exercise_entry_id);


--
-- Name: exercise_entry_sets exercise_entry_sets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entry_sets
    ADD CONSTRAINT exercise_entry_sets_pkey PRIMARY KEY (id);


--
-- Name: exercise_entry_sets exercise_entry_sets_side_check; Type: CHECK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public.exercise_entry_sets
    ADD CONSTRAINT exercise_entry_sets_side_check CHECK ((side = ANY (ARRAY['left'::text, 'right'::text]))) NOT VALID;


--
-- Name: exercise_equipment_links exercise_equipment_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_equipment_links
    ADD CONSTRAINT exercise_equipment_links_pkey PRIMARY KEY (user_id, exercise_id);


--
-- Name: exercise_movement_guides exercise_movement_guides_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_movement_guides
    ADD CONSTRAINT exercise_movement_guides_pkey PRIMARY KEY (id);


--
-- Name: exercise_movement_guides exercise_movement_guides_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_movement_guides
    ADD CONSTRAINT exercise_movement_guides_unique UNIQUE (user_id, exercise_id, source, view);


--
-- Name: exercise_preset_entries exercise_preset_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_preset_entries
    ADD CONSTRAINT exercise_preset_entries_pkey PRIMARY KEY (id);


--
-- Name: exercises exercises_distance_unit_check; Type: CHECK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public.exercises
    ADD CONSTRAINT exercises_distance_unit_check CHECK ((distance_unit = ANY (ARRAY['km'::text, 'miles'::text, 'm'::text]))) NOT VALID;


--
-- Name: exercises exercises_load_convention_check; Type: CHECK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public.exercises
    ADD CONSTRAINT exercises_load_convention_check CHECK ((load_convention = ANY (ARRAY['total'::text, 'per_hand'::text, 'per_side'::text]))) NOT VALID;


--
-- Name: exercises exercises_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercises
    ADD CONSTRAINT exercises_pkey PRIMARY KEY (id);


--
-- Name: external_data_providers external_data_providers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_data_providers
    ADD CONSTRAINT external_data_providers_pkey PRIMARY KEY (id);


--
-- Name: external_provider_types external_provider_types_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_provider_types
    ADD CONSTRAINT external_provider_types_pkey PRIMARY KEY (id);


--
-- Name: fasting_logs fasting_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fasting_logs
    ADD CONSTRAINT fasting_logs_pkey PRIMARY KEY (id);


--
-- Name: fitness_tests fitness_tests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fitness_tests
    ADD CONSTRAINT fitness_tests_pkey PRIMARY KEY (id);


--
-- Name: food_assistant_operations food_assistant_operations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_assistant_operations
    ADD CONSTRAINT food_assistant_operations_pkey PRIMARY KEY (user_id, id);


--
-- Name: food_assistant_preferences food_assistant_preferences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_assistant_preferences
    ADD CONSTRAINT food_assistant_preferences_pkey PRIMARY KEY (user_id, key);


--
-- Name: food_assistant_tasks food_assistant_tasks_id_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_assistant_tasks
    ADD CONSTRAINT food_assistant_tasks_id_user_id_key UNIQUE (id, user_id);


--
-- Name: food_assistant_tasks food_assistant_tasks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_assistant_tasks
    ADD CONSTRAINT food_assistant_tasks_pkey PRIMARY KEY (id);


--
-- Name: food_entries food_entries_amounts_finite_nonnegative; Type: CHECK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public.food_entries
    ADD CONSTRAINT food_entries_amounts_finite_nonnegative CHECK (((calories >= (0)::numeric) AND (calories < 'Infinity'::numeric) AND ((protein >= (0)::numeric) AND (protein < 'Infinity'::numeric)) AND ((carbs >= (0)::numeric) AND (carbs < 'Infinity'::numeric)) AND ((fat >= (0)::numeric) AND (fat < 'Infinity'::numeric)) AND ((saturated_fat >= (0)::numeric) AND (saturated_fat < 'Infinity'::numeric)) AND ((polyunsaturated_fat >= (0)::numeric) AND (polyunsaturated_fat < 'Infinity'::numeric)) AND ((monounsaturated_fat >= (0)::numeric) AND (monounsaturated_fat < 'Infinity'::numeric)) AND ((trans_fat >= (0)::numeric) AND (trans_fat < 'Infinity'::numeric)) AND ((cholesterol >= (0)::numeric) AND (cholesterol < 'Infinity'::numeric)) AND ((sodium >= (0)::numeric) AND (sodium < 'Infinity'::numeric)) AND ((potassium >= (0)::numeric) AND (potassium < 'Infinity'::numeric)) AND ((dietary_fiber >= (0)::numeric) AND (dietary_fiber < 'Infinity'::numeric)) AND ((sugars >= (0)::numeric) AND (sugars < 'Infinity'::numeric)) AND ((vitamin_a >= (0)::numeric) AND (vitamin_a < 'Infinity'::numeric)) AND ((vitamin_c >= (0)::numeric) AND (vitamin_c < 'Infinity'::numeric)) AND ((calcium >= (0)::numeric) AND (calcium < 'Infinity'::numeric)) AND ((iron >= (0)::numeric) AND (iron < 'Infinity'::numeric)) AND ((caffeine_mg >= (0)::numeric) AND (caffeine_mg < 'Infinity'::numeric)) AND ((water_ml >= (0)::numeric) AND (water_ml < 'Infinity'::numeric)) AND ((alcohol_g >= (0)::numeric) AND (alcohol_g < 'Infinity'::numeric)) AND ((added_sugars >= (0)::numeric) AND (added_sugars < 'Infinity'::numeric)) AND ((serving_size >= (0)::numeric) AND (serving_size < 'Infinity'::numeric)) AND ((quantity >= (0)::numeric) AND (quantity < 'Infinity'::numeric)) AND ((cooked_quantity >= (0)::numeric) AND (cooked_quantity < 'Infinity'::numeric)))) NOT VALID;


--
-- Name: food_entries food_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_entries
    ADD CONSTRAINT food_entries_pkey PRIMARY KEY (id);


--
-- Name: food_entry_meals food_entry_meals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_entry_meals
    ADD CONSTRAINT food_entry_meals_pkey PRIMARY KEY (id);


--
-- Name: food_favorites food_favorites_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_favorites
    ADD CONSTRAINT food_favorites_pkey PRIMARY KEY (id);


--
-- Name: food_favorites food_favorites_unique_food; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_favorites
    ADD CONSTRAINT food_favorites_unique_food UNIQUE (user_id, food_id);


--
-- Name: food_favorites food_favorites_unique_meal; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_favorites
    ADD CONSTRAINT food_favorites_unique_meal UNIQUE (user_id, meal_id);


--
-- Name: food_source_sync_job_items food_source_sync_job_items_job_food_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_source_sync_job_items
    ADD CONSTRAINT food_source_sync_job_items_job_food_key UNIQUE (job_id, food_id);


--
-- Name: food_source_sync_job_items food_source_sync_job_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_source_sync_job_items
    ADD CONSTRAINT food_source_sync_job_items_pkey PRIMARY KEY (id);


--
-- Name: food_source_sync_jobs food_source_sync_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_source_sync_jobs
    ADD CONSTRAINT food_source_sync_jobs_pkey PRIMARY KEY (id);


--
-- Name: food_variants food_variants_amounts_finite_nonnegative; Type: CHECK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public.food_variants
    ADD CONSTRAINT food_variants_amounts_finite_nonnegative CHECK (((calories >= (0)::numeric) AND (calories < 'Infinity'::numeric) AND ((protein >= (0)::numeric) AND (protein < 'Infinity'::numeric)) AND ((carbs >= (0)::numeric) AND (carbs < 'Infinity'::numeric)) AND ((fat >= (0)::numeric) AND (fat < 'Infinity'::numeric)) AND ((saturated_fat >= (0)::numeric) AND (saturated_fat < 'Infinity'::numeric)) AND ((polyunsaturated_fat >= (0)::numeric) AND (polyunsaturated_fat < 'Infinity'::numeric)) AND ((monounsaturated_fat >= (0)::numeric) AND (monounsaturated_fat < 'Infinity'::numeric)) AND ((trans_fat >= (0)::numeric) AND (trans_fat < 'Infinity'::numeric)) AND ((cholesterol >= (0)::numeric) AND (cholesterol < 'Infinity'::numeric)) AND ((sodium >= (0)::numeric) AND (sodium < 'Infinity'::numeric)) AND ((potassium >= (0)::numeric) AND (potassium < 'Infinity'::numeric)) AND ((dietary_fiber >= (0)::numeric) AND (dietary_fiber < 'Infinity'::numeric)) AND ((sugars >= (0)::numeric) AND (sugars < 'Infinity'::numeric)) AND ((vitamin_a >= (0)::numeric) AND (vitamin_a < 'Infinity'::numeric)) AND ((vitamin_c >= (0)::numeric) AND (vitamin_c < 'Infinity'::numeric)) AND ((calcium >= (0)::numeric) AND (calcium < 'Infinity'::numeric)) AND ((iron >= (0)::numeric) AND (iron < 'Infinity'::numeric)) AND ((caffeine_mg >= (0)::numeric) AND (caffeine_mg < 'Infinity'::numeric)) AND ((water_ml >= (0)::numeric) AND (water_ml < 'Infinity'::numeric)) AND ((alcohol_g >= (0)::numeric) AND (alcohol_g < 'Infinity'::numeric)) AND ((added_sugars >= (0)::numeric) AND (added_sugars < 'Infinity'::numeric)) AND ((serving_size >= (0)::numeric) AND (serving_size < 'Infinity'::numeric)))) NOT VALID;


--
-- Name: food_variants food_variants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_variants
    ADD CONSTRAINT food_variants_pkey PRIMARY KEY (id);


--
-- Name: foods foods_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.foods
    ADD CONSTRAINT foods_pkey PRIMARY KEY (id);


--
-- Name: garmin_exercise_links garmin_exercise_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.garmin_exercise_links
    ADD CONSTRAINT garmin_exercise_links_pkey PRIMARY KEY (user_id, garmin_category, garmin_exercise);


--
-- Name: garmin_water_pushes garmin_water_pushes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.garmin_water_pushes
    ADD CONSTRAINT garmin_water_pushes_pkey PRIMARY KEY (user_id, entry_date);


--
-- Name: garmin_weight_pushes garmin_weight_pushes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.garmin_weight_pushes
    ADD CONSTRAINT garmin_weight_pushes_pkey PRIMARY KEY (user_id, entry_date);


--
-- Name: global_settings global_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.global_settings
    ADD CONSTRAINT global_settings_pkey PRIMARY KEY (id);


--
-- Name: goal_presets goal_presets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.goal_presets
    ADD CONSTRAINT goal_presets_pkey PRIMARY KEY (id);


--
-- Name: goal_presets goal_presets_unique_name_per_user; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.goal_presets
    ADD CONSTRAINT goal_presets_unique_name_per_user UNIQUE (user_id, preset_name);


--
-- Name: gym_machines gym_machines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gym_machines
    ADD CONSTRAINT gym_machines_pkey PRIMARY KEY (id);


--
-- Name: gym_machines gym_machines_user_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gym_machines
    ADD CONSTRAINT gym_machines_user_id_id_key UNIQUE (user_id, id);


--
-- Name: health_appointments health_appointments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.health_appointments
    ADD CONSTRAINT health_appointments_pkey PRIMARY KEY (id);


--
-- Name: health_metric_samples health_metric_samples_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.health_metric_samples
    ADD CONSTRAINT health_metric_samples_pkey PRIMARY KEY (id);


--
-- Name: immunizations immunizations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.immunizations
    ADD CONSTRAINT immunizations_pkey PRIMARY KEY (id);


--
-- Name: injection_entries injection_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.injection_entries
    ADD CONSTRAINT injection_entries_pkey PRIMARY KEY (id);


--
-- Name: injuries injuries_id_user_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.injuries
    ADD CONSTRAINT injuries_id_user_key UNIQUE (id, user_id);


--
-- Name: injuries injuries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.injuries
    ADD CONSTRAINT injuries_pkey PRIMARY KEY (id);


--
-- Name: injury_checkins injury_checkins_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.injury_checkins
    ADD CONSTRAINT injury_checkins_pkey PRIMARY KEY (id);


--
-- Name: intervals_nutrition_pushes intervals_nutrition_pushes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.intervals_nutrition_pushes
    ADD CONSTRAINT intervals_nutrition_pushes_pkey PRIMARY KEY (user_id, entry_date);


--
-- Name: journal_entries journal_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.journal_entries
    ADD CONSTRAINT journal_entries_pkey PRIMARY KEY (id);


--
-- Name: journal_entry_photos journal_entry_photos_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.journal_entry_photos
    ADD CONSTRAINT journal_entry_photos_pkey PRIMARY KEY (id);


--
-- Name: journal_user_settings journal_user_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.journal_user_settings
    ADD CONSTRAINT journal_user_settings_pkey PRIMARY KEY (user_id);


--
-- Name: jwks jwks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.jwks
    ADD CONSTRAINT jwks_pkey PRIMARY KEY (id);


--
-- Name: lab_marker_aliases lab_marker_aliases_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lab_marker_aliases
    ADD CONSTRAINT lab_marker_aliases_pkey PRIMARY KEY (id);


--
-- Name: lab_marker_names lab_marker_names_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lab_marker_names
    ADD CONSTRAINT lab_marker_names_pkey PRIMARY KEY (id);


--
-- Name: lab_markers lab_markers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lab_markers
    ADD CONSTRAINT lab_markers_pkey PRIMARY KEY (id);


--
-- Name: lab_report_scan_jobs lab_report_scan_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lab_report_scan_jobs
    ADD CONSTRAINT lab_report_scan_jobs_pkey PRIMARY KEY (id);


--
-- Name: lab_reports lab_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lab_reports
    ADD CONSTRAINT lab_reports_pkey PRIMARY KEY (id);


--
-- Name: lab_results lab_results_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lab_results
    ADD CONSTRAINT lab_results_pkey PRIMARY KEY (id);


--
-- Name: meal_copy_operations meal_copy_operations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_copy_operations
    ADD CONSTRAINT meal_copy_operations_pkey PRIMARY KEY (user_id, client_id);


--
-- Name: meal_foods meal_foods_amounts_finite_nonnegative; Type: CHECK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public.meal_foods
    ADD CONSTRAINT meal_foods_amounts_finite_nonnegative CHECK (((calories >= (0)::numeric) AND (calories < 'Infinity'::numeric) AND ((protein >= (0)::numeric) AND (protein < 'Infinity'::numeric)) AND ((carbs >= (0)::numeric) AND (carbs < 'Infinity'::numeric)) AND ((fat >= (0)::numeric) AND (fat < 'Infinity'::numeric)) AND ((saturated_fat >= (0)::numeric) AND (saturated_fat < 'Infinity'::numeric)) AND ((polyunsaturated_fat >= (0)::numeric) AND (polyunsaturated_fat < 'Infinity'::numeric)) AND ((monounsaturated_fat >= (0)::numeric) AND (monounsaturated_fat < 'Infinity'::numeric)) AND ((trans_fat >= (0)::numeric) AND (trans_fat < 'Infinity'::numeric)) AND ((cholesterol >= (0)::numeric) AND (cholesterol < 'Infinity'::numeric)) AND ((sodium >= (0)::numeric) AND (sodium < 'Infinity'::numeric)) AND ((potassium >= (0)::numeric) AND (potassium < 'Infinity'::numeric)) AND ((dietary_fiber >= (0)::numeric) AND (dietary_fiber < 'Infinity'::numeric)) AND ((sugars >= (0)::numeric) AND (sugars < 'Infinity'::numeric)) AND ((vitamin_a >= (0)::numeric) AND (vitamin_a < 'Infinity'::numeric)) AND ((vitamin_c >= (0)::numeric) AND (vitamin_c < 'Infinity'::numeric)) AND ((calcium >= (0)::numeric) AND (calcium < 'Infinity'::numeric)) AND ((iron >= (0)::numeric) AND (iron < 'Infinity'::numeric)) AND ((caffeine_mg >= (0)::numeric) AND (caffeine_mg < 'Infinity'::numeric)) AND ((water_ml >= (0)::numeric) AND (water_ml < 'Infinity'::numeric)) AND ((alcohol_g >= (0)::numeric) AND (alcohol_g < 'Infinity'::numeric)) AND ((added_sugars >= (0)::numeric) AND (added_sugars < 'Infinity'::numeric)) AND ((serving_size >= (0)::numeric) AND (serving_size < 'Infinity'::numeric)) AND ((quantity >= (0)::numeric) AND (quantity < 'Infinity'::numeric)))) NOT VALID;


--
-- Name: meal_foods meal_foods_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_foods
    ADD CONSTRAINT meal_foods_pkey PRIMARY KEY (id);


--
-- Name: meal_plan_template_assignments meal_plan_template_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_plan_template_assignments
    ADD CONSTRAINT meal_plan_template_assignments_pkey PRIMARY KEY (id);


--
-- Name: meal_plan_templates meal_plan_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_plan_templates
    ADD CONSTRAINT meal_plan_templates_pkey PRIMARY KEY (id);


--
-- Name: meal_plans meal_plans_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_plans
    ADD CONSTRAINT meal_plans_pkey PRIMARY KEY (id);


--
-- Name: meal_share_links meal_share_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_share_links
    ADD CONSTRAINT meal_share_links_pkey PRIMARY KEY (meal_id);


--
-- Name: meal_share_redemptions meal_share_redemptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_share_redemptions
    ADD CONSTRAINT meal_share_redemptions_pkey PRIMARY KEY (user_id, code_hash);


--
-- Name: meal_types meal_types_name_user_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_types
    ADD CONSTRAINT meal_types_name_user_unique UNIQUE NULLS NOT DISTINCT (name, user_id);


--
-- Name: meal_types meal_types_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_types
    ADD CONSTRAINT meal_types_pkey PRIMARY KEY (id);


--
-- Name: meals meals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meals
    ADD CONSTRAINT meals_pkey PRIMARY KEY (id);


--
-- Name: measurement_sources_seen measurement_sources_seen_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.measurement_sources_seen
    ADD CONSTRAINT measurement_sources_seen_pkey PRIMARY KEY (user_id, source);


--
-- Name: medication_entries medication_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.medication_entries
    ADD CONSTRAINT medication_entries_pkey PRIMARY KEY (id);


--
-- Name: medication_pens medication_pens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.medication_pens
    ADD CONSTRAINT medication_pens_pkey PRIMARY KEY (id);


--
-- Name: medication_route_types medication_route_types_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.medication_route_types
    ADD CONSTRAINT medication_route_types_pkey PRIMARY KEY (id);


--
-- Name: medication_schedule_types medication_schedule_types_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.medication_schedule_types
    ADD CONSTRAINT medication_schedule_types_pkey PRIMARY KEY (id);


--
-- Name: medication_schedules medication_schedules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.medication_schedules
    ADD CONSTRAINT medication_schedules_pkey PRIMARY KEY (id);


--
-- Name: medication_titration_steps medication_titration_steps_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.medication_titration_steps
    ADD CONSTRAINT medication_titration_steps_pkey PRIMARY KEY (id);


--
-- Name: medication_types medication_types_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.medication_types
    ADD CONSTRAINT medication_types_pkey PRIMARY KEY (id);


--
-- Name: medications medications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.medications
    ADD CONSTRAINT medications_pkey PRIMARY KEY (id);


--
-- Name: mindfulness_sessions mindfulness_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mindfulness_sessions
    ADD CONSTRAINT mindfulness_sessions_pkey PRIMARY KEY (id);


--
-- Name: mood_entries mood_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mood_entries
    ADD CONSTRAINT mood_entries_pkey PRIMARY KEY (id);


--
-- Name: oauth_access_token oauth_access_token_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_access_token
    ADD CONSTRAINT oauth_access_token_pkey PRIMARY KEY (id);


--
-- Name: oauth_access_token oauth_access_token_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_access_token
    ADD CONSTRAINT oauth_access_token_token_key UNIQUE (token);


--
-- Name: oauth_authorization_revocation oauth_authorization_revocation_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_authorization_revocation
    ADD CONSTRAINT oauth_authorization_revocation_pkey PRIMARY KEY (user_id, client_id);


--
-- Name: oauth_client_assertion oauth_client_assertion_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_client_assertion
    ADD CONSTRAINT oauth_client_assertion_pkey PRIMARY KEY (id);


--
-- Name: oauth_client oauth_client_client_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_client
    ADD CONSTRAINT oauth_client_client_id_key UNIQUE (client_id);


--
-- Name: oauth_client oauth_client_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_client
    ADD CONSTRAINT oauth_client_pkey PRIMARY KEY (id);


--
-- Name: oauth_client_resource oauth_client_resource_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_client_resource
    ADD CONSTRAINT oauth_client_resource_pkey PRIMARY KEY (id);


--
-- Name: oauth_client_resource oauth_client_resource_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_client_resource
    ADD CONSTRAINT oauth_client_resource_unique UNIQUE (client_id, resource_id);


--
-- Name: oauth_consent oauth_consent_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_consent
    ADD CONSTRAINT oauth_consent_pkey PRIMARY KEY (id);


--
-- Name: oauth_refresh_token oauth_refresh_token_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_refresh_token
    ADD CONSTRAINT oauth_refresh_token_pkey PRIMARY KEY (id);


--
-- Name: oauth_refresh_token oauth_refresh_token_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_refresh_token
    ADD CONSTRAINT oauth_refresh_token_token_key UNIQUE (token);


--
-- Name: oauth_resource oauth_resource_identifier_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_resource
    ADD CONSTRAINT oauth_resource_identifier_key UNIQUE (identifier);


--
-- Name: oauth_resource oauth_resource_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_resource
    ADD CONSTRAINT oauth_resource_pkey PRIMARY KEY (id);


--
-- Name: oidc_providers oidc_providers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oidc_providers
    ADD CONSTRAINT oidc_providers_pkey PRIMARY KEY (id);


--
-- Name: onboarding_data onboarding_data_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.onboarding_data
    ADD CONSTRAINT onboarding_data_pkey PRIMARY KEY (id);


--
-- Name: onboarding_data onboarding_data_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.onboarding_data
    ADD CONSTRAINT onboarding_data_user_id_key UNIQUE (user_id);


--
-- Name: onboarding_status onboarding_status_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.onboarding_status
    ADD CONSTRAINT onboarding_status_pkey PRIMARY KEY (id);


--
-- Name: onboarding_status onboarding_status_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.onboarding_status
    ADD CONSTRAINT onboarding_status_user_id_key UNIQUE (user_id);


--
-- Name: openfoodfacts_product_read_rate_limit openfoodfacts_product_read_rate_limit_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.openfoodfacts_product_read_rate_limit
    ADD CONSTRAINT openfoodfacts_product_read_rate_limit_pkey PRIMARY KEY (id);


--
-- Name: openfoodfacts_sync_queue openfoodfacts_sync_queue_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.openfoodfacts_sync_queue
    ADD CONSTRAINT openfoodfacts_sync_queue_pkey PRIMARY KEY (food_id);


--
-- Name: oral_care_sessions oral_care_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oral_care_sessions
    ADD CONSTRAINT oral_care_sessions_pkey PRIMARY KEY (id);


--
-- Name: passkey passkey_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.passkey
    ADD CONSTRAINT passkey_pkey PRIMARY KEY (id);


--
-- Name: passkey_registration_tickets passkey_registration_tickets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.passkey_registration_tickets
    ADD CONSTRAINT passkey_registration_tickets_pkey PRIMARY KEY (id);


--
-- Name: passkey_registration_tickets passkey_registration_tickets_ticket_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.passkey_registration_tickets
    ADD CONSTRAINT passkey_registration_tickets_ticket_hash_key UNIQUE (ticket_hash);


--
-- Name: plate_bars plate_bars_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.plate_bars
    ADD CONSTRAINT plate_bars_pkey PRIMARY KEY (user_id, id);


--
-- Name: plate_inventories plate_inventories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.plate_inventories
    ADD CONSTRAINT plate_inventories_pkey PRIMARY KEY (id);


--
-- Name: plate_inventories plate_inventories_user_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.plate_inventories
    ADD CONSTRAINT plate_inventories_user_unique UNIQUE (user_id);


--
-- Name: pregnancies pregnancies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pregnancies
    ADD CONSTRAINT pregnancies_pkey PRIMARY KEY (id);


--
-- Name: pregnancy_checklist_state pregnancy_checklist_state_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pregnancy_checklist_state
    ADD CONSTRAINT pregnancy_checklist_state_pkey PRIMARY KEY (id);


--
-- Name: pregnancy_contractions pregnancy_contractions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pregnancy_contractions
    ADD CONSTRAINT pregnancy_contractions_pkey PRIMARY KEY (id);


--
-- Name: pregnancy_kick_sessions pregnancy_kick_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pregnancy_kick_sessions
    ADD CONSTRAINT pregnancy_kick_sessions_pkey PRIMARY KEY (id);


--
-- Name: pregnancy_photos pregnancy_photos_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pregnancy_photos
    ADD CONSTRAINT pregnancy_photos_pkey PRIMARY KEY (id);


--
-- Name: races races_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.races
    ADD CONSTRAINT races_pkey PRIMARY KEY (id);


--
-- Name: rate_limit rate_limit_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rate_limit
    ADD CONSTRAINT rate_limit_key_key UNIQUE (key);


--
-- Name: rate_limit rate_limit_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rate_limit
    ADD CONSTRAINT rate_limit_pkey PRIMARY KEY (id);


--
-- Name: recipe_food_mappings recipe_food_mappings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipe_food_mappings
    ADD CONSTRAINT recipe_food_mappings_pkey PRIMARY KEY (id);


--
-- Name: recipe_food_mappings recipe_food_mappings_user_id_provider_id_source_food_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipe_food_mappings
    ADD CONSTRAINT recipe_food_mappings_user_id_provider_id_source_food_key_key UNIQUE (user_id, provider_id, source_food_key);


--
-- Name: recipe_imports recipe_imports_meal_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipe_imports
    ADD CONSTRAINT recipe_imports_meal_id_key UNIQUE (meal_id);


--
-- Name: recipe_imports recipe_imports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipe_imports
    ADD CONSTRAINT recipe_imports_pkey PRIMARY KEY (id);


--
-- Name: recovery_v4_morning_snapshots recovery_v4_morning_snapshots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recovery_v4_morning_snapshots
    ADD CONSTRAINT recovery_v4_morning_snapshots_pkey PRIMARY KEY (user_id, wake_date);


--
-- Name: routes routes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.routes
    ADD CONSTRAINT routes_pkey PRIMARY KEY (id);


--
-- Name: run_goals run_goals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.run_goals
    ADD CONSTRAINT run_goals_pkey PRIMARY KEY (id);


--
-- Name: run_programs run_programs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.run_programs
    ADD CONSTRAINT run_programs_pkey PRIMARY KEY (id);


--
-- Name: session session_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session
    ADD CONSTRAINT session_pkey PRIMARY KEY (id);


--
-- Name: session session_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session
    ADD CONSTRAINT session_token_key UNIQUE (token);


--
-- Name: shoes shoes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shoes
    ADD CONSTRAINT shoes_pkey PRIMARY KEY (id);


--
-- Name: shopping_list_items shopping_list_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shopping_list_items
    ADD CONSTRAINT shopping_list_items_pkey PRIMARY KEY (id);


--
-- Name: sleep_entries sleep_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sleep_entries
    ADD CONSTRAINT sleep_entries_pkey PRIMARY KEY (id);


--
-- Name: sleep_entry_stages sleep_entry_stages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sleep_entry_stages
    ADD CONSTRAINT sleep_entry_stages_pkey PRIMARY KEY (id);


--
-- Name: sleep_need_calculations sleep_need_calculations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sleep_need_calculations
    ADD CONSTRAINT sleep_need_calculations_pkey PRIMARY KEY (id);


--
-- Name: social_blocks social_blocks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_blocks
    ADD CONSTRAINT social_blocks_pkey PRIMARY KEY (user_id, target_id, kind);


--
-- Name: social_comments social_comments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_comments
    ADD CONSTRAINT social_comments_pkey PRIMARY KEY (id);


--
-- Name: social_follows social_follows_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_follows
    ADD CONSTRAINT social_follows_pkey PRIMARY KEY (follower_id, followee_id);


--
-- Name: social_likes social_likes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_likes
    ADD CONSTRAINT social_likes_pkey PRIMARY KEY (id);


--
-- Name: social_notifications social_notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_notifications
    ADD CONSTRAINT social_notifications_pkey PRIMARY KEY (id);


--
-- Name: social_post_attachments social_post_attachments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_post_attachments
    ADD CONSTRAINT social_post_attachments_pkey PRIMARY KEY (id);


--
-- Name: social_post_photos social_post_photos_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_post_photos
    ADD CONSTRAINT social_post_photos_pkey PRIMARY KEY (id);


--
-- Name: social_posts social_posts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_posts
    ADD CONSTRAINT social_posts_pkey PRIMARY KEY (id);


--
-- Name: social_profiles social_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_profiles
    ADD CONSTRAINT social_profiles_pkey PRIMARY KEY (user_id);


--
-- Name: social_reports social_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_reports
    ADD CONSTRAINT social_reports_pkey PRIMARY KEY (id);


--
-- Name: social_saves social_saves_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_saves
    ADD CONSTRAINT social_saves_pkey PRIMARY KEY (user_id, post_id);


--
-- Name: sparky_chats sparky_chats_id_user_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sparky_chats
    ADD CONSTRAINT sparky_chats_id_user_key UNIQUE (id, user_id);


--
-- Name: sparky_chats sparky_chats_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sparky_chats
    ADD CONSTRAINT sparky_chats_pkey PRIMARY KEY (id);


--
-- Name: sso_provider sso_provider_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sso_provider
    ADD CONSTRAINT sso_provider_pkey PRIMARY KEY (id);


--
-- Name: sso_provider sso_provider_provider_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sso_provider
    ADD CONSTRAINT sso_provider_provider_id_key UNIQUE (provider_id);


--
-- Name: symptom_entries symptom_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.symptom_entries
    ADD CONSTRAINT symptom_entries_pkey PRIMARY KEY (id);


--
-- Name: symptom_entry_photos symptom_entry_photos_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.symptom_entry_photos
    ADD CONSTRAINT symptom_entry_photos_pkey PRIMARY KEY (id);


--
-- Name: symptom_entry_treatments symptom_entry_treatments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.symptom_entry_treatments
    ADD CONSTRAINT symptom_entry_treatments_pkey PRIMARY KEY (id);


--
-- Name: symptom_free_days symptom_free_days_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.symptom_free_days
    ADD CONSTRAINT symptom_free_days_pkey PRIMARY KEY (id);


--
-- Name: training_blocks training_blocks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.training_blocks
    ADD CONSTRAINT training_blocks_pkey PRIMARY KEY (id);


--
-- Name: training_breaks training_breaks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.training_breaks
    ADD CONSTRAINT training_breaks_pkey PRIMARY KEY (id);


--
-- Name: two_factor two_factor_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.two_factor
    ADD CONSTRAINT two_factor_pkey PRIMARY KEY (id);


--
-- Name: two_factor two_factor_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.two_factor
    ADD CONSTRAINT two_factor_user_id_key UNIQUE (user_id);


--
-- Name: cycle_daily_entries unique_user_cycle_day; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cycle_daily_entries
    ADD CONSTRAINT unique_user_cycle_day UNIQUE (user_id, entry_date);


--
-- Name: user_cycle_display_preferences unique_user_cycle_display; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_cycle_display_preferences
    ADD CONSTRAINT unique_user_cycle_display UNIQUE (user_id, view_group, platform);


--
-- Name: cycles unique_user_cycle_start; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cycles
    ADD CONSTRAINT unique_user_cycle_start UNIQUE (user_id, start_date);


--
-- Name: user_medication_display_preferences unique_user_med_display; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_medication_display_preferences
    ADD CONSTRAINT unique_user_med_display UNIQUE (user_id, view_group, platform);


--
-- Name: user_mood_display_preferences unique_user_mood_display; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_mood_display_preferences
    ADD CONSTRAINT unique_user_mood_display UNIQUE (user_id, platform);


--
-- Name: user_custom_moods unique_user_mood_name; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_custom_moods
    ADD CONSTRAINT unique_user_mood_name UNIQUE (user_id, name);


--
-- Name: user_custom_nutrients unique_user_nutrient_name; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_custom_nutrients
    ADD CONSTRAINT unique_user_nutrient_name UNIQUE (user_id, name);


--
-- Name: external_data_providers unique_user_provider; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_data_providers
    ADD CONSTRAINT unique_user_provider UNIQUE (user_id, provider_name);


--
-- Name: symptom_free_days unique_user_symptom_free_day; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.symptom_free_days
    ADD CONSTRAINT unique_user_symptom_free_day UNIQUE (user_id, entry_date);


--
-- Name: user_custom_symptoms unique_user_symptom_name; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_custom_symptoms
    ADD CONSTRAINT unique_user_symptom_name UNIQUE (user_id, name);


--
-- Name: user_symptom_options unique_user_symptom_option; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_symptom_options
    ADD CONSTRAINT unique_user_symptom_option UNIQUE (user_id, kind, name);


--
-- Name: bowel_no_movement_days uq_bowel_no_movement_days_user_date; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bowel_no_movement_days
    ADD CONSTRAINT uq_bowel_no_movement_days_user_date UNIQUE (user_id, entry_date);


--
-- Name: coach_nudges uq_coach_nudges_daily; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.coach_nudges
    ADD CONSTRAINT uq_coach_nudges_daily UNIQUE (user_id, coach_id, rule_key, local_day);


--
-- Name: daily_health_metrics uq_daily_health_metrics; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.daily_health_metrics
    ADD CONSTRAINT uq_daily_health_metrics UNIQUE (user_id, entry_date, source_provider);


--
-- Name: exercise_entry_distance_series uq_exercise_entry_distance_series; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entry_distance_series
    ADD CONSTRAINT uq_exercise_entry_distance_series UNIQUE (exercise_entry_id);


--
-- Name: exercise_entry_gps_points uq_exercise_entry_gps_points; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entry_gps_points
    ADD CONSTRAINT uq_exercise_entry_gps_points UNIQUE (exercise_entry_id);


--
-- Name: exercise_entry_hr_zones uq_exercise_entry_hr_zone; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entry_hr_zones
    ADD CONSTRAINT uq_exercise_entry_hr_zone UNIQUE (exercise_entry_id, zone_index);


--
-- Name: exercise_entry_laps uq_exercise_entry_lap; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entry_laps
    ADD CONSTRAINT uq_exercise_entry_lap UNIQUE (exercise_entry_id, lap_index);


--
-- Name: health_metric_samples uq_health_metric_samples; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.health_metric_samples
    ADD CONSTRAINT uq_health_metric_samples UNIQUE (user_id, metric, entry_date, source_provider);


--
-- Name: run_goals uq_run_goals_user; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.run_goals
    ADD CONSTRAINT uq_run_goals_user UNIQUE (user_id);


--
-- Name: run_programs uq_run_programs_user; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.run_programs
    ADD CONSTRAINT uq_run_programs_user UNIQUE (user_id);


--
-- Name: training_blocks uq_training_blocks_position; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.training_blocks
    ADD CONSTRAINT uq_training_blocks_position UNIQUE (user_id, "position");


--
-- Name: user_coaches uq_user_coaches_owner_id; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_coaches
    ADD CONSTRAINT uq_user_coaches_owner_id UNIQUE (user_id, id);


--
-- Name: vitals_entries uq_vitals_entry; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vitals_entries
    ADD CONSTRAINT uq_vitals_entry UNIQUE (user_id, source_provider, "timestamp");


--
-- Name: user_allergen_preferences user_allergen_preferences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_allergen_preferences
    ADD CONSTRAINT user_allergen_preferences_pkey PRIMARY KEY (id);


--
-- Name: user_allergen_preferences user_allergen_preferences_user_id_allergen_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_allergen_preferences
    ADD CONSTRAINT user_allergen_preferences_user_id_allergen_name_key UNIQUE (user_id, allergen_name);


--
-- Name: user_badges user_badges_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_badges
    ADD CONSTRAINT user_badges_pkey PRIMARY KEY (user_id, badge, tier);


--
-- Name: user_calorie_rule_history user_calorie_rule_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_calorie_rule_history
    ADD CONSTRAINT user_calorie_rule_history_pkey PRIMARY KEY (id);


--
-- Name: user_calorie_rule_history user_calorie_rule_history_user_day_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_calorie_rule_history
    ADD CONSTRAINT user_calorie_rule_history_user_day_key UNIQUE (user_id, effective_date);


--
-- Name: user_coaches user_coaches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_coaches
    ADD CONSTRAINT user_coaches_pkey PRIMARY KEY (id);


--
-- Name: user_custom_moods user_custom_moods_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_custom_moods
    ADD CONSTRAINT user_custom_moods_pkey PRIMARY KEY (id);


--
-- Name: user_custom_nutrients user_custom_nutrients_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_custom_nutrients
    ADD CONSTRAINT user_custom_nutrients_pkey PRIMARY KEY (id);


--
-- Name: user_custom_symptoms user_custom_symptoms_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_custom_symptoms
    ADD CONSTRAINT user_custom_symptoms_pkey PRIMARY KEY (id);


--
-- Name: user_cycle_display_preferences user_cycle_display_preferences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_cycle_display_preferences
    ADD CONSTRAINT user_cycle_display_preferences_pkey PRIMARY KEY (id);


--
-- Name: user_dashboard_layouts user_dashboard_layouts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_dashboard_layouts
    ADD CONSTRAINT user_dashboard_layouts_pkey PRIMARY KEY (id);


--
-- Name: user_dashboard_layouts user_dashboard_layouts_user_page_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_dashboard_layouts
    ADD CONSTRAINT user_dashboard_layouts_user_page_unique UNIQUE (user_id, page_key);


--
-- Name: user user_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."user"
    ADD CONSTRAINT user_email_key UNIQUE (email);


--
-- Name: user_fasting_preferences user_fasting_preferences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_fasting_preferences
    ADD CONSTRAINT user_fasting_preferences_pkey PRIMARY KEY (id);


--
-- Name: user_fasting_preferences user_fasting_preferences_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_fasting_preferences
    ADD CONSTRAINT user_fasting_preferences_user_id_key UNIQUE (user_id);


--
-- Name: user_ignored_updates user_ignored_updates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_ignored_updates
    ADD CONSTRAINT user_ignored_updates_pkey PRIMARY KEY (user_id, variant_id);


--
-- Name: user_meal_visibilities user_meal_visibilities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_meal_visibilities
    ADD CONSTRAINT user_meal_visibilities_pkey PRIMARY KEY (user_id, meal_type_id);


--
-- Name: user_medication_display_preferences user_medication_display_preferences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_medication_display_preferences
    ADD CONSTRAINT user_medication_display_preferences_pkey PRIMARY KEY (id);


--
-- Name: user_mood_display_preferences user_mood_display_preferences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_mood_display_preferences
    ADD CONSTRAINT user_mood_display_preferences_pkey PRIMARY KEY (id);


--
-- Name: user_nutrient_display_preferences user_nutrient_display_preferenc_user_id_view_group_platform_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_nutrient_display_preferences
    ADD CONSTRAINT user_nutrient_display_preferenc_user_id_view_group_platform_key UNIQUE (user_id, view_group, platform);


--
-- Name: user_nutrient_display_preferences user_nutrient_display_preferences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_nutrient_display_preferences
    ADD CONSTRAINT user_nutrient_display_preferences_pkey PRIMARY KEY (id);


--
-- Name: user_nutrient_goal_preferences user_nutrient_goal_preferences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_nutrient_goal_preferences
    ADD CONSTRAINT user_nutrient_goal_preferences_pkey PRIMARY KEY (id);


--
-- Name: user_nutrient_goal_preferences user_nutrient_goal_preferences_user_key_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_nutrient_goal_preferences
    ADD CONSTRAINT user_nutrient_goal_preferences_user_key_unique UNIQUE (user_id, nutrient_key);


--
-- Name: user_oidc_links user_oidc_links_oidc_provider_id_oidc_sub_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_oidc_links
    ADD CONSTRAINT user_oidc_links_oidc_provider_id_oidc_sub_key UNIQUE (oidc_provider_id, oidc_sub);


--
-- Name: user_oidc_links user_oidc_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_oidc_links
    ADD CONSTRAINT user_oidc_links_pkey PRIMARY KEY (id);


--
-- Name: user user_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."user"
    ADD CONSTRAINT user_pkey PRIMARY KEY (id);


--
-- Name: user_preferences user_preferences_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_preferences
    ADD CONSTRAINT user_preferences_user_id_key UNIQUE (user_id);


--
-- Name: user_symptom_options user_symptom_options_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_symptom_options
    ADD CONSTRAINT user_symptom_options_pkey PRIMARY KEY (id);


--
-- Name: user_water_containers user_water_containers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_water_containers
    ADD CONSTRAINT user_water_containers_pkey PRIMARY KEY (id);


--
-- Name: user_webhooks user_webhooks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_webhooks
    ADD CONSTRAINT user_webhooks_pkey PRIMARY KEY (id);


--
-- Name: verification verification_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.verification
    ADD CONSTRAINT verification_pkey PRIMARY KEY (id);


--
-- Name: vitals_entries vitals_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vitals_entries
    ADD CONSTRAINT vitals_entries_pkey PRIMARY KEY (id);


--
-- Name: water_intake_entries water_intake_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.water_intake_entries
    ADD CONSTRAINT water_intake_entries_pkey PRIMARY KEY (id);


--
-- Name: water_intake water_intake_user_date_source_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.water_intake
    ADD CONSTRAINT water_intake_user_date_source_unique UNIQUE (user_id, entry_date, source);


--
-- Name: weekly_goal_plans weekly_goal_plans_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.weekly_goal_plans
    ADD CONSTRAINT weekly_goal_plans_pkey PRIMARY KEY (id);


--
-- Name: workout_feedback workout_feedback_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_feedback
    ADD CONSTRAINT workout_feedback_pkey PRIMARY KEY (id);


--
-- Name: workout_link_memories workout_link_memories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_link_memories
    ADD CONSTRAINT workout_link_memories_pkey PRIMARY KEY (id);


--
-- Name: workout_link_memories workout_link_memories_survivor_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_link_memories
    ADD CONSTRAINT workout_link_memories_survivor_key UNIQUE (surviving_entry_id);


--
-- Name: workout_plan_assignment_sets workout_plan_assignment_sets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_plan_assignment_sets
    ADD CONSTRAINT workout_plan_assignment_sets_pkey PRIMARY KEY (id);


--
-- Name: workout_plan_assignment_sets workout_plan_assignment_sets_target_pace_check; Type: CHECK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public.workout_plan_assignment_sets
    ADD CONSTRAINT workout_plan_assignment_sets_target_pace_check CHECK ((target_pace > (0)::numeric)) NOT VALID;


--
-- Name: workout_plan_assignment_sets workout_plan_assignment_sets_target_rpe_check; Type: CHECK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public.workout_plan_assignment_sets
    ADD CONSTRAINT workout_plan_assignment_sets_target_rpe_check CHECK (((target_rpe >= (1)::numeric) AND (target_rpe <= (10)::numeric))) NOT VALID;


--
-- Name: workout_plan_template_assignments workout_plan_template_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_plan_template_assignments
    ADD CONSTRAINT workout_plan_template_assignments_pkey PRIMARY KEY (id);


--
-- Name: workout_plan_templates workout_plan_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_plan_templates
    ADD CONSTRAINT workout_plan_templates_pkey PRIMARY KEY (id);


--
-- Name: workout_preset_exercise_sets workout_preset_exercise_sets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_preset_exercise_sets
    ADD CONSTRAINT workout_preset_exercise_sets_pkey PRIMARY KEY (id);


--
-- Name: workout_preset_exercise_sets workout_preset_exercise_sets_target_pace_check; Type: CHECK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public.workout_preset_exercise_sets
    ADD CONSTRAINT workout_preset_exercise_sets_target_pace_check CHECK ((target_pace > (0)::numeric)) NOT VALID;


--
-- Name: workout_preset_exercise_sets workout_preset_exercise_sets_target_rpe_check; Type: CHECK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public.workout_preset_exercise_sets
    ADD CONSTRAINT workout_preset_exercise_sets_target_rpe_check CHECK (((target_rpe >= (1)::numeric) AND (target_rpe <= (10)::numeric))) NOT VALID;


--
-- Name: workout_preset_exercises workout_preset_exercises_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_preset_exercises
    ADD CONSTRAINT workout_preset_exercises_pkey PRIMARY KEY (id);


--
-- Name: workout_presets workout_presets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_presets
    ADD CONSTRAINT workout_presets_pkey PRIMARY KEY (id);


--
-- Name: xp_bests xp_bests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.xp_bests
    ADD CONSTRAINT xp_bests_pkey PRIMARY KEY (user_id, day, kind, item_key);


--
-- Name: xp_daily xp_daily_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.xp_daily
    ADD CONSTRAINT xp_daily_pkey PRIMARY KEY (user_id, day);


--
-- Name: xp_leaderboard_members xp_leaderboard_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.xp_leaderboard_members
    ADD CONSTRAINT xp_leaderboard_members_pkey PRIMARY KEY (user_id);


--
-- Name: xp_profile xp_profile_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.xp_profile
    ADD CONSTRAINT xp_profile_pkey PRIMARY KEY (user_id);


--
-- Name: xp_score_queue xp_score_queue_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.xp_score_queue
    ADD CONSTRAINT xp_score_queue_pkey PRIMARY KEY (id);


--
-- Name: xp_weekly xp_weekly_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.xp_weekly
    ADD CONSTRAINT xp_weekly_pkey PRIMARY KEY (user_id, week_start);


--
-- Name: bulk_imports bulk_imports_pkey; Type: CONSTRAINT; Schema: system; Owner: -
--

ALTER TABLE ONLY system.bulk_imports
    ADD CONSTRAINT bulk_imports_pkey PRIMARY KEY (user_id, kind);


--
-- Name: food_catalog_items food_catalog_items_pkey; Type: CONSTRAINT; Schema: system; Owner: -
--

ALTER TABLE ONLY system.food_catalog_items
    ADD CONSTRAINT food_catalog_items_pkey PRIMARY KEY (source_key, external_id, release_version);


--
-- Name: food_catalog_sources food_catalog_sources_pkey; Type: CONSTRAINT; Schema: system; Owner: -
--

ALTER TABLE ONLY system.food_catalog_sources
    ADD CONSTRAINT food_catalog_sources_pkey PRIMARY KEY (source_key);


--
-- Name: rate_limit_windows rate_limit_windows_pkey; Type: CONSTRAINT; Schema: system; Owner: -
--

ALTER TABLE ONLY system.rate_limit_windows
    ADD CONSTRAINT rate_limit_windows_pkey PRIMARY KEY (key);


--
-- Name: rls_policy_state rls_policy_state_pkey; Type: CONSTRAINT; Schema: system; Owner: -
--

ALTER TABLE ONLY system.rls_policy_state
    ADD CONSTRAINT rls_policy_state_pkey PRIMARY KEY (id);


--
-- Name: scheduled_jobs scheduled_jobs_pkey; Type: CONSTRAINT; Schema: system; Owner: -
--

ALTER TABLE ONLY system.scheduled_jobs
    ADD CONSTRAINT scheduled_jobs_pkey PRIMARY KEY (name);


--
-- Name: schema_migrations schema_migrations_name_key; Type: CONSTRAINT; Schema: system; Owner: -
--

ALTER TABLE ONLY system.schema_migrations
    ADD CONSTRAINT schema_migrations_name_key UNIQUE (name);


--
-- Name: schema_migrations schema_migrations_pkey; Type: CONSTRAINT; Schema: system; Owner: -
--

ALTER TABLE ONLY system.schema_migrations
    ADD CONSTRAINT schema_migrations_pkey PRIMARY KEY (id);


--
-- Name: set_duration_premigration_backup set_duration_premigration_backup_pkey; Type: CONSTRAINT; Schema: system; Owner: -
--

ALTER TABLE ONLY system.set_duration_premigration_backup
    ADD CONSTRAINT set_duration_premigration_backup_pkey PRIMARY KEY (table_name, set_id);


--
-- Name: idx_magic_link_token; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX idx_magic_link_token ON auth.users USING btree (magic_link_token);


--
-- Name: account_recovery_codes_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX account_recovery_codes_user_idx ON public.account_recovery_codes USING btree (user_id);


--
-- Name: account_recovery_contacts_email_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX account_recovery_contacts_email_idx ON public.account_recovery_contacts USING btree (user_id, lower(contact_email));


--
-- Name: account_recovery_requests_waiting_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX account_recovery_requests_waiting_idx ON public.account_recovery_requests USING btree (user_id) WHERE (status = 'waiting'::text);


--
-- Name: account_security_events_daily_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX account_security_events_daily_idx ON public.account_security_events USING btree (user_id, actor_user_id, event_type, event_day) WHERE (event_type = ANY (ARRAY['account_opened'::text, 'admin_signed_in'::text]));


--
-- Name: account_security_events_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX account_security_events_user_idx ON public.account_security_events USING btree (user_id, created_at DESC);


--
-- Name: check_in_measurements_user_date_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX check_in_measurements_user_date_unique ON public.check_in_measurements USING btree (user_id, entry_date);


--
-- Name: child_account_parents_email_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX child_account_parents_email_idx ON public.child_account_parents USING btree (child_user_id, lower(parent_email));


--
-- Name: child_account_parents_parent_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX child_account_parents_parent_idx ON public.child_account_parents USING btree (parent_user_id);


--
-- Name: custom_categories_user_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX custom_categories_user_name_key ON public.custom_categories USING btree (user_id, name);


--
-- Name: exercise_movement_guides_exercise_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX exercise_movement_guides_exercise_idx ON public.exercise_movement_guides USING btree (exercise_id);


--
-- Name: exercise_preset_entries_provider_identity_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX exercise_preset_entries_provider_identity_idx ON public.exercise_preset_entries USING btree (user_id, source, source_id) WHERE (source_id IS NOT NULL);


--
-- Name: food_assistant_operations_task; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX food_assistant_operations_task ON public.food_assistant_operations USING btree (user_id, task_id, created_at);


--
-- Name: food_assistant_tasks_user_updated; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX food_assistant_tasks_user_updated ON public.food_assistant_tasks USING btree (user_id, updated_at DESC);


--
-- Name: idx_account_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_account_user_id ON public.account USING btree (user_id);


--
-- Name: idx_action_tags_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_action_tags_user_id ON public.action_tags USING btree (user_id);


--
-- Name: idx_ai_service_settings_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ai_service_settings_active ON public.ai_service_settings USING btree (user_id, is_active);


--
-- Name: idx_ai_service_settings_active_public; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ai_service_settings_active_public ON public.ai_service_settings USING btree (is_active, is_public) WHERE ((is_active = true) AND (is_public = true));


--
-- Name: idx_ai_service_settings_is_public; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ai_service_settings_is_public ON public.ai_service_settings USING btree (is_public) WHERE (is_public = true);


--
-- Name: idx_ai_service_settings_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ai_service_settings_user_id ON public.ai_service_settings USING btree (user_id);


--
-- Name: idx_api_key_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_api_key_key ON public.api_key USING btree (key);


--
-- Name: idx_api_key_prefix; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_api_key_prefix ON public.api_key USING btree (prefix);


--
-- Name: idx_api_key_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_api_key_user_id ON public.api_key USING btree (reference_id);


--
-- Name: idx_assignment_sets_assignment_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_assignment_sets_assignment_id ON public.workout_plan_assignment_sets USING btree (assignment_id);


--
-- Name: idx_bike_components_bike; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_bike_components_bike ON public.bike_components USING btree (bike_id, status);


--
-- Name: idx_bike_components_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_bike_components_user ON public.bike_components USING btree (user_id);


--
-- Name: idx_bikes_user_default; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_bikes_user_default ON public.bikes USING btree (user_id) WHERE is_default;


--
-- Name: idx_bikes_user_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_bikes_user_status ON public.bikes USING btree (user_id, status);


--
-- Name: idx_bowel_movements_user_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_bowel_movements_user_client_id ON public.bowel_movements USING btree (user_id, client_id) WHERE (client_id IS NOT NULL);


--
-- Name: idx_bowel_movements_user_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_bowel_movements_user_date ON public.bowel_movements USING btree (user_id, entry_date);


--
-- Name: idx_bowel_movements_user_source_symptom; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_bowel_movements_user_source_symptom ON public.bowel_movements USING btree (user_id, source_symptom_entry_id) WHERE (source_symptom_entry_id IS NOT NULL);


--
-- Name: idx_breathing_patterns_user_name; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_breathing_patterns_user_name ON public.breathing_patterns USING btree (user_id, lower((name)::text));


--
-- Name: idx_challenge_activity_cards_challenge_day; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_challenge_activity_cards_challenge_day ON public.challenge_activity_cards USING btree (challenge_id, day);


--
-- Name: idx_challenge_activity_cards_entry; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_challenge_activity_cards_entry ON public.challenge_activity_cards USING btree (exercise_entry_id);


--
-- Name: idx_challenge_members_one_host; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_challenge_members_one_host ON public.challenge_members USING btree (challenge_id) WHERE ((role)::text = 'host'::text);


--
-- Name: idx_challenge_members_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_challenge_members_user ON public.challenge_members USING btree (user_id);


--
-- Name: idx_challenge_results_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_challenge_results_user ON public.challenge_results USING btree (user_id);


--
-- Name: idx_challenge_rule_changes_challenge; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_challenge_rule_changes_challenge ON public.challenge_rule_changes USING btree (challenge_id, effective_from, seq);


--
-- Name: idx_challenge_score_queue_queued_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_challenge_score_queue_queued_at ON public.challenge_score_queue USING btree (queued_at);


--
-- Name: idx_challenges_invite_code_hash; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_challenges_invite_code_hash ON public.challenges USING btree (invite_code_hash) WHERE (invite_code_hash IS NOT NULL);


--
-- Name: idx_challenges_owner; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_challenges_owner ON public.challenges USING btree (owner_user_id);


--
-- Name: idx_check_in_measurement_sources_user_source; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_check_in_measurement_sources_user_source ON public.check_in_measurement_sources USING btree (user_id, source);


--
-- Name: idx_coach_nudges_reaction; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_coach_nudges_reaction ON public.coach_nudges USING btree (user_id, coach_id, rule_key) WHERE (reaction = '-1'::integer);


--
-- Name: idx_coach_nudges_unread; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_coach_nudges_unread ON public.coach_nudges USING btree (user_id, coach_id) WHERE (read_at IS NULL);


--
-- Name: idx_coach_nudges_user_day; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_coach_nudges_user_day ON public.coach_nudges USING btree (user_id, local_day);


--
-- Name: idx_custom_categories_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_custom_categories_user_id ON public.custom_categories USING btree (user_id);


--
-- Name: idx_custom_measurements_category_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_custom_measurements_category_id ON public.custom_measurements USING btree (category_id);


--
-- Name: idx_custom_measurements_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_custom_measurements_date ON public.custom_measurements USING btree (entry_date);


--
-- Name: idx_custom_measurements_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_custom_measurements_user_id ON public.custom_measurements USING btree (user_id);


--
-- Name: idx_custom_measurements_user_timestamp; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_custom_measurements_user_timestamp ON public.custom_measurements USING btree (user_id, entry_timestamp);


--
-- Name: idx_custom_reports_user_name; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_custom_reports_user_name ON public.custom_reports USING btree (user_id, lower(name));


--
-- Name: idx_custom_run_programs_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_custom_run_programs_user ON public.custom_run_programs USING btree (user_id);


--
-- Name: idx_cycle_daily_entries_user_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_cycle_daily_entries_user_date ON public.cycle_daily_entries USING btree (user_id, entry_date);


--
-- Name: idx_cycle_daily_entries_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_cycle_daily_entries_user_id ON public.cycle_daily_entries USING btree (user_id);


--
-- Name: idx_cycle_settings_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_cycle_settings_user_id ON public.cycle_settings USING btree (user_id);


--
-- Name: idx_cycle_test_entries_user_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_cycle_test_entries_user_date ON public.cycle_test_entries USING btree (user_id, entry_date);


--
-- Name: idx_cycle_test_entries_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_cycle_test_entries_user_id ON public.cycle_test_entries USING btree (user_id);


--
-- Name: idx_cycles_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_cycles_user_id ON public.cycles USING btree (user_id);


--
-- Name: idx_cycles_user_start; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_cycles_user_start ON public.cycles USING btree (user_id, start_date);


--
-- Name: idx_daily_sleep_need_lookup; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_daily_sleep_need_lookup ON public.daily_sleep_need USING btree (user_id, target_date DESC);


--
-- Name: idx_day_classification_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_day_classification_user ON public.day_classification_cache USING btree (user_id);


--
-- Name: idx_exercise_entries_bike_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_exercise_entries_bike_id ON public.exercise_entries USING btree (bike_id) WHERE (bike_id IS NOT NULL);


--
-- Name: idx_exercise_entries_calorie_link_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_exercise_entries_calorie_link_id ON public.exercise_entries USING btree (calorie_link_id) WHERE (calorie_link_id IS NOT NULL);


--
-- Name: idx_exercise_entries_exercise_preset_entry_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_exercise_entries_exercise_preset_entry_id ON public.exercise_entries USING btree (exercise_preset_entry_id);


--
-- Name: idx_exercise_entries_shoe_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_exercise_entries_shoe_id ON public.exercise_entries USING btree (shoe_id) WHERE (shoe_id IS NOT NULL);


--
-- Name: idx_exercise_entries_user_id_entry_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_exercise_entries_user_id_entry_date ON public.exercise_entries USING btree (user_id, entry_date);


--
-- Name: idx_exercise_entry_activity_details_entry_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_exercise_entry_activity_details_entry_id ON public.exercise_entry_activity_details USING btree (exercise_entry_id);


--
-- Name: idx_exercise_entry_activity_details_provider_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_exercise_entry_activity_details_provider_type ON public.exercise_entry_activity_details USING btree (provider_name, detail_type);


--
-- Name: idx_exercise_entry_distance_series_user_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_exercise_entry_distance_series_user_date ON public.exercise_entry_distance_series USING btree (user_id, entry_date DESC);


--
-- Name: idx_exercise_entry_edits_user_source; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_exercise_entry_edits_user_source ON public.exercise_entry_edits USING btree (user_id, source, source_id);


--
-- Name: idx_exercise_entry_gps_points_user_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_exercise_entry_gps_points_user_date ON public.exercise_entry_gps_points USING btree (user_id, entry_date DESC);


--
-- Name: idx_exercise_entry_hr_zones_user_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_exercise_entry_hr_zones_user_date ON public.exercise_entry_hr_zones USING btree (user_id, entry_date DESC);


--
-- Name: idx_exercise_entry_laps_user_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_exercise_entry_laps_user_date ON public.exercise_entry_laps USING btree (user_id, entry_date DESC);


--
-- Name: idx_exercise_entry_map_lines_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_exercise_entry_map_lines_user_id ON public.exercise_entry_map_lines USING btree (user_id);


--
-- Name: idx_exercise_entry_sets_entry_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_exercise_entry_sets_entry_id ON public.exercise_entry_sets USING btree (exercise_entry_id);


--
-- Name: idx_exercise_equipment_links_bar; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_exercise_equipment_links_bar ON public.exercise_equipment_links USING btree (user_id, bar_id) WHERE (bar_id IS NOT NULL);


--
-- Name: idx_exercise_equipment_links_exercise_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_exercise_equipment_links_exercise_id ON public.exercise_equipment_links USING btree (exercise_id);


--
-- Name: idx_exercise_equipment_links_machine; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_exercise_equipment_links_machine ON public.exercise_equipment_links USING btree (user_id, gym_machine_id) WHERE (gym_machine_id IS NOT NULL);


--
-- Name: idx_exercise_preset_entries_entry_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_exercise_preset_entries_entry_date ON public.exercise_preset_entries USING btree (entry_date);


--
-- Name: idx_exercise_preset_entries_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_exercise_preset_entries_user_id ON public.exercise_preset_entries USING btree (user_id);


--
-- Name: idx_exercises_is_quick_exercise; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_exercises_is_quick_exercise ON public.exercises USING btree (is_quick_exercise);


--
-- Name: idx_exercises_source; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_exercises_source ON public.exercises USING btree (source);


--
-- Name: idx_exercises_user_source_source_id_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_exercises_user_source_source_id_unique ON public.exercises USING btree (user_id, source, source_id) WHERE ((source IS NOT NULL) AND (source_id IS NOT NULL));


--
-- Name: idx_external_data_providers_is_public; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_external_data_providers_is_public ON public.external_data_providers USING btree (is_public);


--
-- Name: idx_fasting_logs_user_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_fasting_logs_user_client_id ON public.fasting_logs USING btree (user_id, client_id) WHERE (client_id IS NOT NULL);


--
-- Name: idx_fitness_tests_user_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_fitness_tests_user_date ON public.fitness_tests USING btree (user_id, test_date DESC, created_at DESC);


--
-- Name: idx_food_entries_food_entry_meal_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_food_entries_food_entry_meal_id ON public.food_entries USING btree (food_entry_meal_id);


--
-- Name: idx_food_entries_user_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_food_entries_user_client_id ON public.food_entries USING btree (user_id, client_id) WHERE (client_id IS NOT NULL);


--
-- Name: idx_food_entries_user_id_entry_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_food_entries_user_id_entry_date ON public.food_entries USING btree (user_id, entry_date) INCLUDE (food_id);


--
-- Name: idx_food_entries_user_source_source_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_food_entries_user_source_source_id ON public.food_entries USING btree (user_id, source, source_id) WHERE ((source IS NOT NULL) AND (source_id IS NOT NULL));


--
-- Name: idx_food_entry_meals_meal_template_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_food_entry_meals_meal_template_id ON public.food_entry_meals USING btree (meal_template_id);


--
-- Name: idx_food_entry_meals_user_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_food_entry_meals_user_client_id ON public.food_entry_meals USING btree (user_id, client_id) WHERE (client_id IS NOT NULL);


--
-- Name: idx_food_entry_meals_user_id_entry_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_food_entry_meals_user_id_entry_date ON public.food_entry_meals USING btree (user_id, entry_date);


--
-- Name: idx_food_favorites_food_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_food_favorites_food_id ON public.food_favorites USING btree (food_id) WHERE (food_id IS NOT NULL);


--
-- Name: idx_food_favorites_meal_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_food_favorites_meal_id ON public.food_favorites USING btree (meal_id) WHERE (meal_id IS NOT NULL);


--
-- Name: idx_food_favorites_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_food_favorites_user_id ON public.food_favorites USING btree (user_id);


--
-- Name: idx_food_source_sync_job_items_job_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_food_source_sync_job_items_job_status ON public.food_source_sync_job_items USING btree (job_id, status, created_at);


--
-- Name: idx_food_source_sync_jobs_finished; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_food_source_sync_jobs_finished ON public.food_source_sync_jobs USING btree (finished_at) WHERE (finished_at IS NOT NULL);


--
-- Name: idx_food_source_sync_jobs_status_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_food_source_sync_jobs_status_created ON public.food_source_sync_jobs USING btree (status, created_at);


--
-- Name: idx_food_source_sync_jobs_user_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_food_source_sync_jobs_user_status ON public.food_source_sync_jobs USING btree (user_id, status);


--
-- Name: idx_food_variants_default_lookup; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_food_variants_default_lookup ON public.food_variants USING btree (food_id, is_default, updated_at DESC, id);


--
-- Name: idx_food_variants_food_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_food_variants_food_id ON public.food_variants USING btree (food_id);


--
-- Name: idx_foods_is_quick_food_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_foods_is_quick_food_name ON public.foods USING btree (is_quick_food, name);


--
-- Name: idx_foods_provider_external_id_provider_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_foods_provider_external_id_provider_type ON public.foods USING btree (provider_external_id, provider_type);


--
-- Name: idx_foods_provider_type_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_foods_provider_type_user_id ON public.foods USING btree (provider_type, user_id) WHERE (provider_type IS NOT NULL);


--
-- Name: idx_foods_shared_public_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_foods_shared_public_name ON public.foods USING btree (shared_with_public, is_quick_food, name);


--
-- Name: idx_foods_user_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_foods_user_client_id ON public.foods USING btree (user_id, client_id) WHERE (client_id IS NOT NULL);


--
-- Name: idx_garmin_exercise_links_exercise; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_garmin_exercise_links_exercise ON public.garmin_exercise_links USING btree (exercise_id);


--
-- Name: idx_gym_machines_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gym_machines_user_id ON public.gym_machines USING btree (user_id);


--
-- Name: idx_health_appointments_scheduled; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_health_appointments_scheduled ON public.health_appointments USING btree (user_id, scheduled_at);


--
-- Name: idx_health_appointments_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_health_appointments_user_id ON public.health_appointments USING btree (user_id);


--
-- Name: idx_immunizations_user_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_immunizations_user_date ON public.immunizations USING btree (user_id, administered_on DESC);


--
-- Name: idx_immunizations_user_due; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_immunizations_user_due ON public.immunizations USING btree (user_id, next_due_on) WHERE (next_due_on IS NOT NULL);


--
-- Name: idx_injection_entries_injected_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_injection_entries_injected_at ON public.injection_entries USING btree (user_id, injected_at);


--
-- Name: idx_injection_entries_medication_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_injection_entries_medication_id ON public.injection_entries USING btree (medication_id);


--
-- Name: idx_injection_entries_user_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_injection_entries_user_client_id ON public.injection_entries USING btree (user_id, client_id) WHERE (client_id IS NOT NULL);


--
-- Name: idx_injection_entries_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_injection_entries_user_id ON public.injection_entries USING btree (user_id);


--
-- Name: idx_injuries_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_injuries_user_id ON public.injuries USING btree (user_id);


--
-- Name: idx_injury_checkins_injury; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_injury_checkins_injury ON public.injury_checkins USING btree (injury_id, entry_date);


--
-- Name: idx_injury_checkins_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_injury_checkins_user_id ON public.injury_checkins USING btree (user_id);


--
-- Name: idx_journal_entries_tags; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_journal_entries_tags ON public.journal_entries USING gin (tags);


--
-- Name: idx_journal_entries_user_category_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_journal_entries_user_category_date ON public.journal_entries USING btree (user_id, category, entry_date DESC);


--
-- Name: idx_journal_entries_user_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_journal_entries_user_client_id ON public.journal_entries USING btree (user_id, client_id) WHERE (client_id IS NOT NULL);


--
-- Name: idx_journal_entries_user_timeline; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_journal_entries_user_timeline ON public.journal_entries USING btree (user_id, entry_date DESC, entry_time DESC, created_at DESC, id DESC);


--
-- Name: idx_journal_entry_photos_entry; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_journal_entry_photos_entry ON public.journal_entry_photos USING btree (journal_entry_id);


--
-- Name: idx_journal_entry_photos_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_journal_entry_photos_user ON public.journal_entry_photos USING btree (user_id);


--
-- Name: idx_lab_marker_aliases_custom_marker; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_lab_marker_aliases_custom_marker ON public.lab_marker_aliases USING btree (custom_marker_id) WHERE (custom_marker_id IS NOT NULL);


--
-- Name: idx_lab_marker_aliases_user_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_lab_marker_aliases_user_key ON public.lab_marker_aliases USING btree (user_id, alias_marker_key) WHERE (alias_marker_key IS NOT NULL);


--
-- Name: idx_lab_marker_aliases_user_name; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_lab_marker_aliases_user_name ON public.lab_marker_aliases USING btree (user_id, lower(alias_name)) WHERE (alias_name IS NOT NULL);


--
-- Name: idx_lab_marker_names_user_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_lab_marker_names_user_key ON public.lab_marker_names USING btree (user_id, marker_key);


--
-- Name: idx_lab_marker_names_user_name; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_lab_marker_names_user_name ON public.lab_marker_names USING btree (user_id, lower(display_name));


--
-- Name: idx_lab_markers_user_name; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_lab_markers_user_name ON public.lab_markers USING btree (user_id, lower(name));


--
-- Name: idx_lab_report_scan_jobs_expires; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_lab_report_scan_jobs_expires ON public.lab_report_scan_jobs USING btree (expires_at);


--
-- Name: idx_lab_report_scan_jobs_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_lab_report_scan_jobs_user ON public.lab_report_scan_jobs USING btree (user_id);


--
-- Name: idx_lab_reports_user_client_request; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_lab_reports_user_client_request ON public.lab_reports USING btree (user_id, client_request_id) WHERE (client_request_id IS NOT NULL);


--
-- Name: idx_lab_reports_user_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_lab_reports_user_created ON public.lab_reports USING btree (user_id, created_at DESC);


--
-- Name: idx_lab_results_report; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_lab_results_report ON public.lab_results USING btree (report_id) WHERE (report_id IS NOT NULL);


--
-- Name: idx_lab_results_user_custom_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_lab_results_user_custom_date ON public.lab_results USING btree (user_id, custom_marker_id, entry_date DESC) WHERE (custom_marker_id IS NOT NULL);


--
-- Name: idx_lab_results_user_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_lab_results_user_date ON public.lab_results USING btree (user_id, entry_date DESC);


--
-- Name: idx_lab_results_user_key_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_lab_results_user_key_date ON public.lab_results USING btree (user_id, marker_key, entry_date DESC) WHERE (marker_key IS NOT NULL);


--
-- Name: idx_meal_foods_child_meal_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_meal_foods_child_meal_id ON public.meal_foods USING btree (child_meal_id);


--
-- Name: idx_meal_plans_logged_food_entry_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_meal_plans_logged_food_entry_id ON public.meal_plans USING btree (logged_food_entry_id) WHERE (logged_food_entry_id IS NOT NULL);


--
-- Name: idx_meal_plans_logged_food_entry_meal_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_meal_plans_logged_food_entry_meal_id ON public.meal_plans USING btree (logged_food_entry_meal_id) WHERE (logged_food_entry_meal_id IS NOT NULL);


--
-- Name: idx_meal_plans_user_plan_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_meal_plans_user_plan_date ON public.meal_plans USING btree (user_id, plan_date);


--
-- Name: idx_meal_share_links_code_hash; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_meal_share_links_code_hash ON public.meal_share_links USING btree (code_hash);


--
-- Name: idx_meal_share_links_expires; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_meal_share_links_expires ON public.meal_share_links USING btree (expires_at);


--
-- Name: idx_meal_share_links_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_meal_share_links_user ON public.meal_share_links USING btree (user_id);


--
-- Name: idx_meal_share_redemptions_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_meal_share_redemptions_created ON public.meal_share_redemptions USING btree (created_at);


--
-- Name: idx_meal_share_redemptions_meal; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_meal_share_redemptions_meal ON public.meal_share_redemptions USING btree (meal_id);


--
-- Name: idx_meals_tags; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_meals_tags ON public.meals USING gin (tags);


--
-- Name: idx_medication_entries_entry_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_medication_entries_entry_date ON public.medication_entries USING btree (user_id, entry_date);


--
-- Name: idx_medication_entries_medication_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_medication_entries_medication_id ON public.medication_entries USING btree (medication_id);


--
-- Name: idx_medication_entries_user_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_medication_entries_user_client_id ON public.medication_entries USING btree (user_id, client_id) WHERE (client_id IS NOT NULL);


--
-- Name: idx_medication_entries_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_medication_entries_user_id ON public.medication_entries USING btree (user_id);


--
-- Name: idx_medication_entries_user_source_source_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_medication_entries_user_source_source_id ON public.medication_entries USING btree (user_id, source, source_id) WHERE ((source IS NOT NULL) AND (source_id IS NOT NULL));


--
-- Name: idx_medication_pens_medication_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_medication_pens_medication_id ON public.medication_pens USING btree (medication_id);


--
-- Name: idx_medication_pens_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_medication_pens_user_id ON public.medication_pens USING btree (user_id);


--
-- Name: idx_medication_schedules_medication_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_medication_schedules_medication_id ON public.medication_schedules USING btree (medication_id);


--
-- Name: idx_medication_schedules_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_medication_schedules_user_id ON public.medication_schedules USING btree (user_id);


--
-- Name: idx_medication_titration_steps_medication_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_medication_titration_steps_medication_id ON public.medication_titration_steps USING btree (medication_id);


--
-- Name: idx_medication_titration_steps_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_medication_titration_steps_user_id ON public.medication_titration_steps USING btree (user_id);


--
-- Name: idx_medications_is_glp1; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_medications_is_glp1 ON public.medications USING btree (user_id, is_glp1) WHERE is_glp1;


--
-- Name: idx_medications_is_supplement; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_medications_is_supplement ON public.medications USING btree (user_id, is_supplement) WHERE is_supplement;


--
-- Name: idx_medications_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_medications_user_id ON public.medications USING btree (user_id);


--
-- Name: idx_medications_user_source_source_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_medications_user_source_source_id ON public.medications USING btree (user_id, source, source_id) WHERE ((source IS NOT NULL) AND (source_id IS NOT NULL));


--
-- Name: idx_mindfulness_sessions_user_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_mindfulness_sessions_user_date ON public.mindfulness_sessions USING btree (user_id, entry_date);


--
-- Name: idx_mindfulness_sessions_user_external; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_mindfulness_sessions_user_external ON public.mindfulness_sessions USING btree (user_id, provider, external_id) WHERE (external_id IS NOT NULL);


--
-- Name: idx_mindfulness_sessions_user_start; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_mindfulness_sessions_user_start ON public.mindfulness_sessions USING btree (user_id, start_time);


--
-- Name: idx_mood_entries_user_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_mood_entries_user_client_id ON public.mood_entries USING btree (user_id, client_id) WHERE (client_id IS NOT NULL);


--
-- Name: idx_oauth_access_token_authorization_code_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_oauth_access_token_authorization_code_id ON public.oauth_access_token USING btree (authorization_code_id);


--
-- Name: idx_oauth_access_token_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_oauth_access_token_client_id ON public.oauth_access_token USING btree (client_id);


--
-- Name: idx_oauth_access_token_refresh_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_oauth_access_token_refresh_id ON public.oauth_access_token USING btree (refresh_id);


--
-- Name: idx_oauth_access_token_session_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_oauth_access_token_session_id ON public.oauth_access_token USING btree (session_id);


--
-- Name: idx_oauth_access_token_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_oauth_access_token_user_id ON public.oauth_access_token USING btree (user_id);


--
-- Name: idx_oauth_client_resource_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_oauth_client_resource_client_id ON public.oauth_client_resource USING btree (client_id);


--
-- Name: idx_oauth_client_resource_resource_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_oauth_client_resource_resource_id ON public.oauth_client_resource USING btree (resource_id);


--
-- Name: idx_oauth_client_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_oauth_client_user_id ON public.oauth_client USING btree (user_id);


--
-- Name: idx_oauth_consent_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_oauth_consent_client_id ON public.oauth_consent USING btree (client_id);


--
-- Name: idx_oauth_consent_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_oauth_consent_user_id ON public.oauth_consent USING btree (user_id);


--
-- Name: idx_oauth_refresh_token_authorization_code_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_oauth_refresh_token_authorization_code_id ON public.oauth_refresh_token USING btree (authorization_code_id);


--
-- Name: idx_oauth_refresh_token_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_oauth_refresh_token_client_id ON public.oauth_refresh_token USING btree (client_id);


--
-- Name: idx_oauth_refresh_token_session_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_oauth_refresh_token_session_id ON public.oauth_refresh_token USING btree (session_id);


--
-- Name: idx_oauth_refresh_token_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_oauth_refresh_token_user_id ON public.oauth_refresh_token USING btree (user_id);


--
-- Name: idx_oral_care_sessions_user_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_oral_care_sessions_user_date ON public.oral_care_sessions USING btree (user_id, entry_date);


--
-- Name: idx_oral_care_sessions_user_external; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_oral_care_sessions_user_external ON public.oral_care_sessions USING btree (user_id, provider, external_id) WHERE (external_id IS NOT NULL);


--
-- Name: idx_passkey_reg_tickets_expires_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_passkey_reg_tickets_expires_at ON public.passkey_registration_tickets USING btree (expires_at);


--
-- Name: idx_pregnancies_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_pregnancies_user_id ON public.pregnancies USING btree (user_id);


--
-- Name: idx_pregnancy_checklist_pregnancy; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_pregnancy_checklist_pregnancy ON public.pregnancy_checklist_state USING btree (pregnancy_id);


--
-- Name: idx_pregnancy_checklist_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_pregnancy_checklist_user_id ON public.pregnancy_checklist_state USING btree (user_id);


--
-- Name: idx_pregnancy_contractions_pregnancy; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_pregnancy_contractions_pregnancy ON public.pregnancy_contractions USING btree (pregnancy_id);


--
-- Name: idx_pregnancy_contractions_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_pregnancy_contractions_user_id ON public.pregnancy_contractions USING btree (user_id);


--
-- Name: idx_pregnancy_kick_sessions_pregnancy; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_pregnancy_kick_sessions_pregnancy ON public.pregnancy_kick_sessions USING btree (pregnancy_id);


--
-- Name: idx_pregnancy_kick_sessions_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_pregnancy_kick_sessions_user_id ON public.pregnancy_kick_sessions USING btree (user_id);


--
-- Name: idx_pregnancy_photos_pregnancy; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_pregnancy_photos_pregnancy ON public.pregnancy_photos USING btree (pregnancy_id);


--
-- Name: idx_pregnancy_photos_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_pregnancy_photos_user_id ON public.pregnancy_photos USING btree (user_id);


--
-- Name: idx_races_user_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_races_user_date ON public.races USING btree (user_id, race_date DESC);


--
-- Name: idx_rate_limit_last_request; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_rate_limit_last_request ON public.rate_limit USING btree (last_request);


--
-- Name: idx_recipe_food_mappings_food; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_recipe_food_mappings_food ON public.recipe_food_mappings USING btree (food_id);


--
-- Name: idx_recipe_food_mappings_provider; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_recipe_food_mappings_provider ON public.recipe_food_mappings USING btree (provider_id);


--
-- Name: idx_recipe_food_mappings_variant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_recipe_food_mappings_variant ON public.recipe_food_mappings USING btree (variant_id);


--
-- Name: idx_recipe_imports_provider; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_recipe_imports_provider ON public.recipe_imports USING btree (provider_id);


--
-- Name: idx_recipe_imports_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_recipe_imports_user ON public.recipe_imports USING btree (user_id);


--
-- Name: idx_routes_source_exercise_entry; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_routes_source_exercise_entry ON public.routes USING btree (source_exercise_entry_id) WHERE (source_exercise_entry_id IS NOT NULL);


--
-- Name: idx_routes_user_updated; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_routes_user_updated ON public.routes USING btree (user_id, updated_at DESC);


--
-- Name: idx_session_token; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_session_token ON public.session USING btree (token);


--
-- Name: idx_session_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_session_user_id ON public.session USING btree (user_id);


--
-- Name: idx_shoes_user_default; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_shoes_user_default ON public.shoes USING btree (user_id) WHERE is_default;


--
-- Name: idx_shoes_user_garmin_gear; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_shoes_user_garmin_gear ON public.shoes USING btree (user_id, garmin_gear_uuid) WHERE (garmin_gear_uuid IS NOT NULL);


--
-- Name: idx_shoes_user_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_shoes_user_status ON public.shoes USING btree (user_id, status);


--
-- Name: idx_shopping_list_items_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_shopping_list_items_user_id ON public.shopping_list_items USING btree (user_id);


--
-- Name: idx_sleep_entries_entry_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sleep_entries_entry_date ON public.sleep_entries USING btree (entry_date);


--
-- Name: idx_sleep_entries_unscored; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sleep_entries_unscored ON public.sleep_entries USING btree (user_id, entry_date) WHERE ((sparky_sleep_score IS NULL) AND (time_asleep_in_seconds > 0));


--
-- Name: idx_sleep_entries_user_date_source; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sleep_entries_user_date_source ON public.sleep_entries USING btree (user_id, entry_date, source);


--
-- Name: idx_sleep_entries_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sleep_entries_user_id ON public.sleep_entries USING btree (user_id);


--
-- Name: idx_sleep_entry_stages_entry_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sleep_entry_stages_entry_id ON public.sleep_entry_stages USING btree (entry_id);


--
-- Name: idx_sleep_entry_stages_start_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sleep_entry_stages_start_time ON public.sleep_entry_stages USING btree (start_time);


--
-- Name: idx_sleep_entry_stages_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sleep_entry_stages_user_id ON public.sleep_entry_stages USING btree (user_id);


--
-- Name: idx_sleep_need_calc_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sleep_need_calc_user ON public.sleep_need_calculations USING btree (user_id, calculated_at DESC);


--
-- Name: idx_social_blocks_target; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_social_blocks_target ON public.social_blocks USING btree (target_id, kind);


--
-- Name: idx_social_comments_post; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_social_comments_post ON public.social_comments USING btree (post_id, created_at, id);


--
-- Name: idx_social_follows_followee; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_social_follows_followee ON public.social_follows USING btree (followee_id, status);


--
-- Name: idx_social_notifications_actor; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_social_notifications_actor ON public.social_notifications USING btree (actor_id, user_id, type);


--
-- Name: idx_social_notifications_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_social_notifications_user ON public.social_notifications USING btree (user_id, created_at DESC, id DESC);


--
-- Name: idx_social_post_attachments_post; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_social_post_attachments_post ON public.social_post_attachments USING btree (post_id, "position");


--
-- Name: idx_social_post_photos_post; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_social_post_photos_post ON public.social_post_photos USING btree (post_id, "position");


--
-- Name: idx_social_posts_author; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_social_posts_author ON public.social_posts USING btree (user_id, created_at DESC, id DESC);


--
-- Name: idx_social_posts_recent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_social_posts_recent ON public.social_posts USING btree (created_at DESC, id DESC);


--
-- Name: idx_social_posts_repost; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_social_posts_repost ON public.social_posts USING btree (repost_of) WHERE (repost_of IS NOT NULL);


--
-- Name: idx_social_reports_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_social_reports_status ON public.social_reports USING btree (status, created_at DESC);


--
-- Name: idx_sparky_chat_history_chat; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sparky_chat_history_chat ON public.sparky_chat_history USING btree (chat_id, created_at) WHERE (chat_id IS NOT NULL);


--
-- Name: idx_sparky_chat_history_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sparky_chat_history_created_at ON public.sparky_chat_history USING btree (user_id, created_at);


--
-- Name: idx_sparky_chat_history_session; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sparky_chat_history_session ON public.sparky_chat_history USING btree (user_id, session_id);


--
-- Name: idx_sparky_chat_history_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sparky_chat_history_user_id ON public.sparky_chat_history USING btree (user_id);


--
-- Name: idx_sparky_chats_list; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sparky_chats_list ON public.sparky_chats USING btree (user_id, account_user_id);


--
-- Name: idx_symptom_entries_entry_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_symptom_entries_entry_date ON public.symptom_entries USING btree (user_id, entry_date);


--
-- Name: idx_symptom_entries_medication_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_symptom_entries_medication_id ON public.symptom_entries USING btree (medication_id);


--
-- Name: idx_symptom_entries_ongoing; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_symptom_entries_ongoing ON public.symptom_entries USING btree (user_id) WHERE ((started_at IS NOT NULL) AND (ended_at IS NULL));


--
-- Name: idx_symptom_entries_user_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_symptom_entries_user_client_id ON public.symptom_entries USING btree (user_id, client_id) WHERE (client_id IS NOT NULL);


--
-- Name: idx_symptom_entries_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_symptom_entries_user_id ON public.symptom_entries USING btree (user_id);


--
-- Name: idx_symptom_entries_user_symptom_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_symptom_entries_user_symptom_date ON public.symptom_entries USING btree (user_id, symptom_id, entry_date);


--
-- Name: idx_symptom_entry_photos_entry; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_symptom_entry_photos_entry ON public.symptom_entry_photos USING btree (symptom_entry_id);


--
-- Name: idx_symptom_entry_photos_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_symptom_entry_photos_user ON public.symptom_entry_photos USING btree (user_id);


--
-- Name: idx_symptom_entry_treatments_entry; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_symptom_entry_treatments_entry ON public.symptom_entry_treatments USING btree (symptom_entry_id);


--
-- Name: idx_symptom_entry_treatments_medication_entry; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_symptom_entry_treatments_medication_entry ON public.symptom_entry_treatments USING btree (medication_entry_id);


--
-- Name: idx_symptom_entry_treatments_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_symptom_entry_treatments_user ON public.symptom_entry_treatments USING btree (user_id);


--
-- Name: idx_training_breaks_user_start; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_training_breaks_user_start ON public.training_breaks USING btree (user_id, start_date);


--
-- Name: idx_user_coaches_enabled; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_coaches_enabled ON public.user_coaches USING btree (user_id) WHERE enabled;


--
-- Name: idx_user_custom_moods_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_custom_moods_user_id ON public.user_custom_moods USING btree (user_id);


--
-- Name: idx_user_custom_symptoms_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_custom_symptoms_user_id ON public.user_custom_symptoms USING btree (user_id);


--
-- Name: idx_user_cycle_display_preferences_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_cycle_display_preferences_user_id ON public.user_cycle_display_preferences USING btree (user_id);


--
-- Name: idx_user_fasting_preferences_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_fasting_preferences_user_id ON public.user_fasting_preferences USING btree (user_id);


--
-- Name: idx_user_goals_unique_user_date; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_user_goals_unique_user_date ON public.user_goals USING btree (user_id, COALESCE(goal_date, '1900-01-01'::date));


--
-- Name: idx_user_goals_user_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_goals_user_date ON public.user_goals USING btree (user_id, goal_date);


--
-- Name: idx_user_goals_user_date_asc; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_goals_user_date_asc ON public.user_goals USING btree (user_id, goal_date);


--
-- Name: idx_user_ignored_updates_variant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_ignored_updates_variant_id ON public.user_ignored_updates USING btree (variant_id);


--
-- Name: idx_user_medication_display_preferences_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_medication_display_preferences_user_id ON public.user_medication_display_preferences USING btree (user_id);


--
-- Name: idx_user_mood_display_preferences_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_mood_display_preferences_user_id ON public.user_mood_display_preferences USING btree (user_id);


--
-- Name: idx_user_nutrient_goal_preferences_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_nutrient_goal_preferences_user_id ON public.user_nutrient_goal_preferences USING btree (user_id);


--
-- Name: idx_user_symptom_options_user_kind; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_symptom_options_user_kind ON public.user_symptom_options USING btree (user_id, kind);


--
-- Name: idx_user_water_containers_user_quick_add; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_water_containers_user_quick_add ON public.user_water_containers USING btree (user_id, is_quick_add, sort_order);


--
-- Name: idx_user_webhooks_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_webhooks_user_id ON public.user_webhooks USING btree (user_id);


--
-- Name: idx_uwc_linked_meal_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_uwc_linked_meal_id ON public.user_water_containers USING btree (linked_meal_id) WHERE (linked_meal_id IS NOT NULL);


--
-- Name: idx_verification_identifier; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_verification_identifier ON public.verification USING btree (identifier);


--
-- Name: idx_vitals_user_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_vitals_user_date ON public.vitals_entries USING btree (user_id, entry_date DESC, "timestamp" DESC);


--
-- Name: idx_water_intake_entries_food_entry_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_water_intake_entries_food_entry_id ON public.water_intake_entries USING btree (food_entry_id) WHERE (food_entry_id IS NOT NULL);


--
-- Name: idx_water_intake_entries_user_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_water_intake_entries_user_client_id ON public.water_intake_entries USING btree (user_id, client_id) WHERE (client_id IS NOT NULL);


--
-- Name: idx_water_intake_entries_user_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_water_intake_entries_user_date ON public.water_intake_entries USING btree (user_id, entry_date);


--
-- Name: idx_water_intake_entries_user_source_source_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_water_intake_entries_user_source_source_id ON public.water_intake_entries USING btree (user_id, source, source_id) WHERE ((source IS NOT NULL) AND (source_id IS NOT NULL));


--
-- Name: idx_wie_food_entry_meal_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_wie_food_entry_meal_id ON public.water_intake_entries USING btree (food_entry_meal_id) WHERE (food_entry_meal_id IS NOT NULL);


--
-- Name: idx_workout_link_memories_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_workout_link_memories_user ON public.workout_link_memories USING btree (user_id);


--
-- Name: idx_workout_plan_assignments_template_session; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_workout_plan_assignments_template_session ON public.workout_plan_template_assignments USING btree (template_id, session_index);


--
-- Name: idx_workout_preset_exercise_sets_preset_exercise_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_workout_preset_exercise_sets_preset_exercise_id ON public.workout_preset_exercise_sets USING btree (workout_preset_exercise_id);


--
-- Name: idx_workout_preset_exercises_machine_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_workout_preset_exercises_machine_id ON public.workout_preset_exercises USING btree (machine_id) WHERE (machine_id IS NOT NULL);


--
-- Name: idx_xp_score_queue_queued_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_xp_score_queue_queued_at ON public.xp_score_queue USING btree (queued_at);


--
-- Name: idx_xp_score_queue_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_xp_score_queue_user ON public.xp_score_queue USING btree (user_id);


--
-- Name: mood_entries_derived_source_day; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX mood_entries_derived_source_day ON public.mood_entries USING btree (user_id, entry_date, source) WHERE (source <> 'manual'::text);


--
-- Name: mood_entries_user_day_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX mood_entries_user_day_time ON public.mood_entries USING btree (user_id, entry_date, entry_timestamp);


--
-- Name: openfoodfacts_sync_queue_due_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX openfoodfacts_sync_queue_due_idx ON public.openfoodfacts_sync_queue USING btree (next_attempt_at, lease_expires_at) WHERE (status = ANY (ARRAY['pending'::text, 'processing'::text]));


--
-- Name: openfoodfacts_sync_queue_user_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX openfoodfacts_sync_queue_user_status_idx ON public.openfoodfacts_sync_queue USING btree (user_id, status, updated_at DESC);


--
-- Name: sleep_entry_stages_entry_natural_key_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX sleep_entry_stages_entry_natural_key_idx ON public.sleep_entry_stages USING btree (entry_id, start_time, end_time);


--
-- Name: unique_active_pregnancy; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX unique_active_pregnancy ON public.pregnancies USING btree (user_id) WHERE ((status)::text = 'active'::text);


--
-- Name: unique_backup_settings_row; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX unique_backup_settings_row ON public.backup_settings USING btree (((id IS NOT NULL)));


--
-- Name: uq_coach_nudges_entry; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_coach_nudges_entry ON public.coach_nudges USING btree (user_id, exercise_entry_id) WHERE (exercise_entry_id IS NOT NULL);


--
-- Name: uq_exercise_entry_edits_entry; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_exercise_entry_edits_entry ON public.exercise_entry_edits USING btree (exercise_entry_id, kind) WHERE (exercise_entry_id IS NOT NULL);


--
-- Name: uq_external_data_providers_global_ausnut; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_external_data_providers_global_ausnut ON public.external_data_providers USING btree (provider_type) WHERE ((is_public = true) AND (provider_type = 'ausnut'::text));


--
-- Name: uq_external_data_providers_global_bls; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_external_data_providers_global_bls ON public.external_data_providers USING btree (provider_type) WHERE ((is_public = true) AND (provider_type = 'bls'::text));


--
-- Name: uq_external_data_providers_global_ciqual; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_external_data_providers_global_ciqual ON public.external_data_providers USING btree (provider_type) WHERE ((is_public = true) AND (provider_type = 'ciqual'::text));


--
-- Name: uq_external_data_providers_global_cofid; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_external_data_providers_global_cofid ON public.external_data_providers USING btree (provider_type) WHERE ((is_public = true) AND (provider_type = 'cofid'::text));


--
-- Name: uq_external_data_providers_global_fineli; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_external_data_providers_global_fineli ON public.external_data_providers USING btree (provider_type) WHERE ((is_public = true) AND (provider_type = 'fineli'::text));


--
-- Name: uq_external_data_providers_global_frida; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_external_data_providers_global_frida ON public.external_data_providers USING btree (provider_type) WHERE ((is_public = true) AND (provider_type = 'frida'::text));


--
-- Name: uq_external_data_providers_global_matvaretabellen; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_external_data_providers_global_matvaretabellen ON public.external_data_providers USING btree (provider_type) WHERE ((is_public = true) AND (provider_type = 'matvaretabellen'::text));


--
-- Name: uq_external_data_providers_global_opennutrition; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_external_data_providers_global_opennutrition ON public.external_data_providers USING btree (provider_type) WHERE ((is_public = true) AND (provider_type = 'opennutrition'::text));


--
-- Name: uq_external_data_providers_user_dexcom; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_external_data_providers_user_dexcom ON public.external_data_providers USING btree (user_id) WHERE (provider_type = 'dexcom'::text);


--
-- Name: uq_fitness_tests_exercise_entry; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_fitness_tests_exercise_entry ON public.fitness_tests USING btree (exercise_entry_id) WHERE (exercise_entry_id IS NOT NULL);


--
-- Name: uq_social_comments_client; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_social_comments_client ON public.social_comments USING btree (user_id, client_id) WHERE (client_id IS NOT NULL);


--
-- Name: uq_social_likes_comment; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_social_likes_comment ON public.social_likes USING btree (comment_id, user_id) WHERE (comment_id IS NOT NULL);


--
-- Name: uq_social_likes_post; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_social_likes_post ON public.social_likes USING btree (post_id, user_id) WHERE (comment_id IS NULL);


--
-- Name: uq_social_posts_client; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_social_posts_client ON public.social_posts USING btree (user_id, client_id) WHERE (client_id IS NOT NULL);


--
-- Name: uq_social_profiles_handle; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_social_profiles_handle ON public.social_profiles USING btree (handle);


--
-- Name: uq_sparky_chats_original; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_sparky_chats_original ON public.sparky_chats USING btree (user_id, account_user_id) WHERE is_original;


--
-- Name: uq_user_coaches_builtin; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_user_coaches_builtin ON public.user_coaches USING btree (user_id, builtin_key) WHERE (builtin_key IS NOT NULL);


--
-- Name: uq_xp_leaderboard_handle; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_xp_leaderboard_handle ON public.xp_leaderboard_members USING btree (handle);


--
-- Name: workout_feedback_exercise_entry_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX workout_feedback_exercise_entry_unique ON public.workout_feedback USING btree (exercise_entry_id) WHERE (exercise_entry_id IS NOT NULL);


--
-- Name: workout_feedback_preset_entry_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX workout_feedback_preset_entry_unique ON public.workout_feedback USING btree (exercise_preset_entry_id) WHERE (exercise_preset_entry_id IS NOT NULL);


--
-- Name: workout_feedback_user_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX workout_feedback_user_created_idx ON public.workout_feedback USING btree (user_id, created_at DESC);


--
-- Name: idx_food_catalog_items_source_release; Type: INDEX; Schema: system; Owner: -
--

CREATE INDEX idx_food_catalog_items_source_release ON system.food_catalog_items USING btree (source_key, release_version);


--
-- Name: idx_food_catalog_items_source_search; Type: INDEX; Schema: system; Owner: -
--

CREATE INDEX idx_food_catalog_items_source_search ON system.food_catalog_items USING btree (source_key, search_text);


--
-- Name: idx_rate_limit_windows_expires_at; Type: INDEX; Schema: system; Owner: -
--

CREATE INDEX idx_rate_limit_windows_expires_at ON system.rate_limit_windows USING btree (expires_at);


--
-- Name: xp_leaderboard_members claim_handle_leaderboard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER claim_handle_leaderboard BEFORE INSERT OR UPDATE OF handle ON public.xp_leaderboard_members FOR EACH ROW EXECUTE FUNCTION public.claim_person_handle();


--
-- Name: social_profiles claim_handle_social; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER claim_handle_social BEFORE INSERT OR UPDATE OF handle ON public.social_profiles FOR EACH ROW EXECUTE FUNCTION public.claim_person_handle();


--
-- Name: user_preferences cleanup_openfoodfacts_queue_on_opt_out; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER cleanup_openfoodfacts_queue_on_opt_out AFTER UPDATE OF auto_contribute_openfoodfacts ON public.user_preferences FOR EACH ROW WHEN (((old.auto_contribute_openfoodfacts IS TRUE) AND (new.auto_contribute_openfoodfacts IS FALSE))) EXECUTE FUNCTION public.cleanup_openfoodfacts_queue_on_opt_out();


--
-- Name: user_preferences cleanup_openfoodfacts_queue_on_preference_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER cleanup_openfoodfacts_queue_on_preference_delete AFTER DELETE ON public.user_preferences FOR EACH ROW EXECUTE FUNCTION public.cleanup_openfoodfacts_queue_on_preference_delete();


--
-- Name: sleep_entries delete_morning_for_removed_sleep_entry; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER delete_morning_for_removed_sleep_entry AFTER DELETE ON public.sleep_entries FOR EACH ROW WHEN ((current_setting('sparky.explicit_sleep_deletion'::text, true) = 'on'::text)) EXECUTE FUNCTION public.delete_morning_for_removed_sleep_entry();


--
-- Name: user ensure_first_user_is_admin; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER ensure_first_user_is_admin BEFORE INSERT ON public."user" FOR EACH ROW EXECUTE FUNCTION public.set_first_user_as_admin();


--
-- Name: social_profiles follow_social_handle; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER follow_social_handle AFTER INSERT OR UPDATE OF handle ON public.social_profiles FOR EACH ROW EXECUTE FUNCTION public.follow_social_handle();


--
-- Name: user_preferences keep_child_calorie_floor; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER keep_child_calorie_floor BEFORE INSERT OR UPDATE ON public.user_preferences FOR EACH ROW EXECUTE FUNCTION public.keep_child_calorie_floor();


--
-- Name: profiles keep_child_date_of_birth; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER keep_child_date_of_birth BEFORE UPDATE OF date_of_birth ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.keep_child_date_of_birth();


--
-- Name: user keep_child_non_admin; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER keep_child_non_admin BEFORE UPDATE OF role ON public."user" FOR EACH ROW EXECUTE FUNCTION public.keep_child_non_admin();


--
-- Name: global_settings mark_xp_rescore_on_disable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER mark_xp_rescore_on_disable AFTER UPDATE ON public.global_settings FOR EACH ROW WHEN ((old.enable_achievements IS DISTINCT FROM new.enable_achievements)) EXECUTE FUNCTION public.mark_xp_rescore_on_disable();


--
-- Name: profiles on_profile_created; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER on_profile_created AFTER INSERT ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.create_user_preferences();


--
-- Name: user on_public_user_created; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER on_public_user_created AFTER INSERT ON public."user" FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();


--
-- Name: TRIGGER on_public_user_created ON "user"; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TRIGGER on_public_user_created ON public."user" IS 'Initializes onboarding status and default external providers for new users created via Better Auth.';


--
-- Name: exercise_entries queue_challenge_scores; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_challenge_scores AFTER INSERT OR DELETE OR UPDATE ON public.exercise_entries FOR EACH ROW EXECUTE FUNCTION public.queue_challenge_scores();


--
-- Name: exercise_entry_hr_zones queue_challenge_scores; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_challenge_scores AFTER INSERT OR DELETE OR UPDATE ON public.exercise_entry_hr_zones FOR EACH ROW EXECUTE FUNCTION public.queue_challenge_scores();


--
-- Name: exercise_preset_entries queue_challenge_scores; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_challenge_scores AFTER UPDATE ON public.exercise_preset_entries FOR EACH ROW WHEN (((old.finished_at IS DISTINCT FROM new.finished_at) OR (old.source IS DISTINCT FROM new.source) OR ((old.updated_at <= old.created_at) AND (new.updated_at > new.created_at)))) EXECUTE FUNCTION public.queue_challenge_scores();


--
-- Name: check_in_measurements queue_challenge_scores_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_challenge_scores_delete AFTER DELETE ON public.check_in_measurements FOR EACH ROW WHEN ((old.steps IS NOT NULL)) EXECUTE FUNCTION public.queue_challenge_scores();


--
-- Name: daily_health_metrics queue_challenge_scores_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_challenge_scores_delete AFTER DELETE ON public.daily_health_metrics FOR EACH ROW WHEN ((old.total_steps IS NOT NULL)) EXECUTE FUNCTION public.queue_challenge_scores();


--
-- Name: exercise_entry_sets queue_challenge_scores_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_challenge_scores_delete AFTER DELETE ON public.exercise_entry_sets REFERENCING OLD TABLE AS old_sets FOR EACH STATEMENT EXECUTE FUNCTION public.queue_challenge_scores_for_sets();


--
-- Name: check_in_measurements queue_challenge_scores_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_challenge_scores_insert AFTER INSERT ON public.check_in_measurements FOR EACH ROW WHEN ((new.steps IS NOT NULL)) EXECUTE FUNCTION public.queue_challenge_scores();


--
-- Name: daily_health_metrics queue_challenge_scores_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_challenge_scores_insert AFTER INSERT ON public.daily_health_metrics FOR EACH ROW WHEN ((new.total_steps IS NOT NULL)) EXECUTE FUNCTION public.queue_challenge_scores();


--
-- Name: exercise_entry_sets queue_challenge_scores_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_challenge_scores_insert AFTER INSERT ON public.exercise_entry_sets REFERENCING NEW TABLE AS new_sets FOR EACH STATEMENT EXECUTE FUNCTION public.queue_challenge_scores_for_sets();


--
-- Name: check_in_measurements queue_challenge_scores_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_challenge_scores_update AFTER UPDATE ON public.check_in_measurements FOR EACH ROW WHEN (((old.steps IS DISTINCT FROM new.steps) OR (((old.steps IS NOT NULL) OR (new.steps IS NOT NULL)) AND ((old.entry_date IS DISTINCT FROM new.entry_date) OR (old.user_id IS DISTINCT FROM new.user_id))))) EXECUTE FUNCTION public.queue_challenge_scores();


--
-- Name: daily_health_metrics queue_challenge_scores_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_challenge_scores_update AFTER UPDATE ON public.daily_health_metrics FOR EACH ROW WHEN (((old.total_steps IS DISTINCT FROM new.total_steps) OR (((old.total_steps IS NOT NULL) OR (new.total_steps IS NOT NULL)) AND ((old.entry_date IS DISTINCT FROM new.entry_date) OR (old.user_id IS DISTINCT FROM new.user_id))))) EXECUTE FUNCTION public.queue_challenge_scores();


--
-- Name: exercise_entry_sets queue_challenge_scores_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_challenge_scores_update AFTER UPDATE ON public.exercise_entry_sets REFERENCING OLD TABLE AS old_sets NEW TABLE AS new_sets FOR EACH STATEMENT EXECUTE FUNCTION public.queue_challenge_scores_for_sets();


--
-- Name: check_in_measurements queue_xp_days_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_delete AFTER DELETE ON public.check_in_measurements REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.steps', '@.steps IS NOT NULL');


--
-- Name: custom_measurements queue_xp_days_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_delete AFTER DELETE ON public.custom_measurements REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.value, @.category_id', '@.value = ''true'' AND EXISTS (SELECT 1 FROM public.custom_categories c WHERE c.id = @.category_id AND c.is_routine)');


--
-- Name: daily_health_metrics queue_xp_days_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_delete AFTER DELETE ON public.daily_health_metrics REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.total_steps', '@.total_steps IS NOT NULL');


--
-- Name: exercise_entries queue_xp_days_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_delete AFTER DELETE ON public.exercise_entries REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.duration_minutes, @.distance, @.exercise_id, @.source, @.category, @.exercise_name, @.exercise_preset_entry_id, @.workout_plan_assignment_id, @.entry_time, @.calorie_link_id, (@.updated_at > @.created_at)', '@.exercise_name IS DISTINCT FROM ''Active Calories''');


--
-- Name: exercise_entry_sets queue_xp_days_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_delete AFTER DELETE ON public.exercise_entry_sets REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days_for_sets();


--
-- Name: exercise_preset_entries queue_xp_days_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_delete AFTER DELETE ON public.exercise_preset_entries REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.finished_at, @.source, (@.updated_at > @.created_at)', 'TRUE');


--
-- Name: food_entries queue_xp_days_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_delete AFTER DELETE ON public.food_entries REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.quantity, @.serving_size, @.protein, @.water_ml', 'TRUE');


--
-- Name: medication_entries queue_xp_days_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_delete AFTER DELETE ON public.medication_entries REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.status, @.dose_amount_snapshot, @.nutrients_snapshot', '@.nutrients_snapshot IS NOT NULL');


--
-- Name: mindfulness_sessions queue_xp_days_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_delete AFTER DELETE ON public.mindfulness_sessions REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.duration_seconds', 'TRUE');


--
-- Name: mood_entries queue_xp_days_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_delete AFTER DELETE ON public.mood_entries REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.mood_value', 'TRUE');


--
-- Name: sleep_entries queue_xp_days_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_delete AFTER DELETE ON public.sleep_entries REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.duration_in_seconds, @.time_asleep_in_seconds, @.bedtime, @.wake_time,
        @.deep_sleep_seconds, @.light_sleep_seconds, @.rem_sleep_seconds, @.awake_sleep_seconds,
        @.sleep_score, @.avg_overnight_hrv, @.resting_heart_rate, @.average_spo2_value, @.average_respiration_value, @.avg_sleep_stress, @.body_battery_change', 'TRUE');


--
-- Name: water_intake_entries queue_xp_days_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_delete AFTER DELETE ON public.water_intake_entries REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.water_ml', 'TRUE');


--
-- Name: check_in_measurements queue_xp_days_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_insert AFTER INSERT ON public.check_in_measurements REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.steps', '@.steps IS NOT NULL');


--
-- Name: custom_measurements queue_xp_days_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_insert AFTER INSERT ON public.custom_measurements REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.value, @.category_id', '@.value = ''true'' AND EXISTS (SELECT 1 FROM public.custom_categories c WHERE c.id = @.category_id AND c.is_routine)');


--
-- Name: daily_health_metrics queue_xp_days_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_insert AFTER INSERT ON public.daily_health_metrics REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.total_steps', '@.total_steps IS NOT NULL');


--
-- Name: exercise_entries queue_xp_days_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_insert AFTER INSERT ON public.exercise_entries REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.duration_minutes, @.distance, @.exercise_id, @.source, @.category, @.exercise_name, @.exercise_preset_entry_id, @.workout_plan_assignment_id, @.entry_time, @.calorie_link_id, (@.updated_at > @.created_at)', '@.exercise_name IS DISTINCT FROM ''Active Calories''');


--
-- Name: exercise_entry_sets queue_xp_days_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_insert AFTER INSERT ON public.exercise_entry_sets REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days_for_sets();


--
-- Name: exercise_preset_entries queue_xp_days_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_insert AFTER INSERT ON public.exercise_preset_entries REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.finished_at, @.source, (@.updated_at > @.created_at)', 'TRUE');


--
-- Name: food_entries queue_xp_days_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_insert AFTER INSERT ON public.food_entries REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.quantity, @.serving_size, @.protein, @.water_ml', 'TRUE');


--
-- Name: medication_entries queue_xp_days_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_insert AFTER INSERT ON public.medication_entries REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.status, @.dose_amount_snapshot, @.nutrients_snapshot', '@.nutrients_snapshot IS NOT NULL');


--
-- Name: mindfulness_sessions queue_xp_days_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_insert AFTER INSERT ON public.mindfulness_sessions REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.duration_seconds', 'TRUE');


--
-- Name: mood_entries queue_xp_days_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_insert AFTER INSERT ON public.mood_entries REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.mood_value', 'TRUE');


--
-- Name: sleep_entries queue_xp_days_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_insert AFTER INSERT ON public.sleep_entries REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.duration_in_seconds, @.time_asleep_in_seconds, @.bedtime, @.wake_time,
        @.deep_sleep_seconds, @.light_sleep_seconds, @.rem_sleep_seconds, @.awake_sleep_seconds,
        @.sleep_score, @.avg_overnight_hrv, @.resting_heart_rate, @.average_spo2_value, @.average_respiration_value, @.avg_sleep_stress, @.body_battery_change', 'TRUE');


--
-- Name: water_intake_entries queue_xp_days_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_insert AFTER INSERT ON public.water_intake_entries REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.water_ml', 'TRUE');


--
-- Name: races queue_xp_days_race; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_race AFTER INSERT OR DELETE OR UPDATE ON public.races FOR EACH ROW EXECUTE FUNCTION public.queue_xp_days_for_race();


--
-- Name: custom_categories queue_xp_days_routine; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_routine AFTER UPDATE ON public.custom_categories FOR EACH ROW WHEN ((old.is_routine IS DISTINCT FROM new.is_routine)) EXECUTE FUNCTION public.queue_xp_days_for_routine();


--
-- Name: custom_categories queue_xp_days_routine_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_routine_delete BEFORE DELETE ON public.custom_categories FOR EACH ROW WHEN (old.is_routine) EXECUTE FUNCTION public.queue_xp_days_for_routine();


--
-- Name: check_in_measurements queue_xp_days_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_update AFTER UPDATE ON public.check_in_measurements REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.steps', '@.steps IS NOT NULL');


--
-- Name: custom_measurements queue_xp_days_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_update AFTER UPDATE ON public.custom_measurements REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.value, @.category_id', '@.value = ''true'' AND EXISTS (SELECT 1 FROM public.custom_categories c WHERE c.id = @.category_id AND c.is_routine)');


--
-- Name: daily_health_metrics queue_xp_days_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_update AFTER UPDATE ON public.daily_health_metrics REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.total_steps', '@.total_steps IS NOT NULL');


--
-- Name: exercise_entries queue_xp_days_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_update AFTER UPDATE ON public.exercise_entries REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.duration_minutes, @.distance, @.exercise_id, @.source, @.category, @.exercise_name, @.exercise_preset_entry_id, @.workout_plan_assignment_id, @.entry_time, @.calorie_link_id, (@.updated_at > @.created_at)', '@.exercise_name IS DISTINCT FROM ''Active Calories''');


--
-- Name: exercise_entry_sets queue_xp_days_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_update AFTER UPDATE ON public.exercise_entry_sets REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days_for_sets();


--
-- Name: exercise_preset_entries queue_xp_days_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_update AFTER UPDATE ON public.exercise_preset_entries REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.finished_at, @.source, (@.updated_at > @.created_at)', 'TRUE');


--
-- Name: food_entries queue_xp_days_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_update AFTER UPDATE ON public.food_entries REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.quantity, @.serving_size, @.protein, @.water_ml', 'TRUE');


--
-- Name: medication_entries queue_xp_days_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_update AFTER UPDATE ON public.medication_entries REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.status, @.dose_amount_snapshot, @.nutrients_snapshot', '@.nutrients_snapshot IS NOT NULL');


--
-- Name: mindfulness_sessions queue_xp_days_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_update AFTER UPDATE ON public.mindfulness_sessions REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.duration_seconds', 'TRUE');


--
-- Name: mood_entries queue_xp_days_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_update AFTER UPDATE ON public.mood_entries REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.mood_value', 'TRUE');


--
-- Name: sleep_entries queue_xp_days_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_update AFTER UPDATE ON public.sleep_entries REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.duration_in_seconds, @.time_asleep_in_seconds, @.bedtime, @.wake_time,
        @.deep_sleep_seconds, @.light_sleep_seconds, @.rem_sleep_seconds, @.awake_sleep_seconds,
        @.sleep_score, @.avg_overnight_hrv, @.resting_heart_rate, @.average_spo2_value, @.average_respiration_value, @.avg_sleep_stress, @.body_battery_change', 'TRUE');


--
-- Name: water_intake_entries queue_xp_days_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_xp_days_update AFTER UPDATE ON public.water_intake_entries REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.queue_xp_days('@.water_ml', 'TRUE');


--
-- Name: user_preferences record_calorie_rule_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER record_calorie_rule_change AFTER UPDATE ON public.user_preferences FOR EACH ROW EXECUTE FUNCTION public.record_calorie_rule_change();


--
-- Name: user_preferences record_calorie_rule_change_on_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER record_calorie_rule_change_on_insert AFTER INSERT ON public.user_preferences FOR EACH ROW EXECUTE FUNCTION public.record_calorie_rule_change();


--
-- Name: user seed_global_providers_on_first_admin; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER seed_global_providers_on_first_admin AFTER INSERT OR UPDATE OF role ON public."user" FOR EACH ROW EXECUTE FUNCTION public.seed_global_providers_for_first_admin();


--
-- Name: medications set_medication_strength_changed_at_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_medication_strength_changed_at_trigger BEFORE UPDATE ON public.medications FOR EACH ROW EXECUTE FUNCTION public.set_medication_strength_changed_at();


--
-- Name: cycle_daily_entries set_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamp BEFORE UPDATE ON public.cycle_daily_entries FOR EACH ROW EXECUTE FUNCTION public.trigger_set_timestamp();


--
-- Name: cycle_settings set_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamp BEFORE UPDATE ON public.cycle_settings FOR EACH ROW EXECUTE FUNCTION public.trigger_set_timestamp();


--
-- Name: cycle_test_entries set_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamp BEFORE UPDATE ON public.cycle_test_entries FOR EACH ROW EXECUTE FUNCTION public.trigger_set_timestamp();


--
-- Name: cycles set_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamp BEFORE UPDATE ON public.cycles FOR EACH ROW EXECUTE FUNCTION public.trigger_set_timestamp();


--
-- Name: health_appointments set_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamp BEFORE UPDATE ON public.health_appointments FOR EACH ROW EXECUTE FUNCTION public.trigger_set_timestamp();


--
-- Name: injection_entries set_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamp BEFORE UPDATE ON public.injection_entries FOR EACH ROW EXECUTE FUNCTION public.trigger_set_timestamp();


--
-- Name: medication_entries set_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamp BEFORE UPDATE ON public.medication_entries FOR EACH ROW EXECUTE FUNCTION public.trigger_set_timestamp();


--
-- Name: medication_pens set_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamp BEFORE UPDATE ON public.medication_pens FOR EACH ROW EXECUTE FUNCTION public.trigger_set_timestamp();


--
-- Name: medication_schedules set_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamp BEFORE UPDATE ON public.medication_schedules FOR EACH ROW EXECUTE FUNCTION public.trigger_set_timestamp();


--
-- Name: medication_titration_steps set_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamp BEFORE UPDATE ON public.medication_titration_steps FOR EACH ROW EXECUTE FUNCTION public.trigger_set_timestamp();


--
-- Name: medications set_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamp BEFORE UPDATE ON public.medications FOR EACH ROW EXECUTE FUNCTION public.trigger_set_timestamp();


--
-- Name: mood_entries set_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamp BEFORE UPDATE ON public.mood_entries FOR EACH ROW EXECUTE FUNCTION public.trigger_set_timestamp();


--
-- Name: pregnancies set_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamp BEFORE UPDATE ON public.pregnancies FOR EACH ROW EXECUTE FUNCTION public.trigger_set_timestamp();


--
-- Name: pregnancy_checklist_state set_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamp BEFORE UPDATE ON public.pregnancy_checklist_state FOR EACH ROW EXECUTE FUNCTION public.trigger_set_timestamp();


--
-- Name: pregnancy_contractions set_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamp BEFORE UPDATE ON public.pregnancy_contractions FOR EACH ROW EXECUTE FUNCTION public.trigger_set_timestamp();


--
-- Name: pregnancy_kick_sessions set_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamp BEFORE UPDATE ON public.pregnancy_kick_sessions FOR EACH ROW EXECUTE FUNCTION public.trigger_set_timestamp();


--
-- Name: pregnancy_photos set_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamp BEFORE UPDATE ON public.pregnancy_photos FOR EACH ROW EXECUTE FUNCTION public.trigger_set_timestamp();


--
-- Name: symptom_entries set_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamp BEFORE UPDATE ON public.symptom_entries FOR EACH ROW EXECUTE FUNCTION public.trigger_set_timestamp();


--
-- Name: symptom_entry_photos set_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamp BEFORE UPDATE ON public.symptom_entry_photos FOR EACH ROW EXECUTE FUNCTION public.trigger_set_timestamp();


--
-- Name: symptom_entry_treatments set_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamp BEFORE UPDATE ON public.symptom_entry_treatments FOR EACH ROW EXECUTE FUNCTION public.trigger_set_timestamp();


--
-- Name: symptom_free_days set_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamp BEFORE UPDATE ON public.symptom_free_days FOR EACH ROW EXECUTE FUNCTION public.trigger_set_timestamp();


--
-- Name: user_custom_moods set_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamp BEFORE UPDATE ON public.user_custom_moods FOR EACH ROW EXECUTE FUNCTION public.trigger_set_timestamp();


--
-- Name: user_custom_nutrients set_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamp BEFORE UPDATE ON public.user_custom_nutrients FOR EACH ROW EXECUTE FUNCTION public.trigger_set_timestamp();


--
-- Name: user_custom_symptoms set_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamp BEFORE UPDATE ON public.user_custom_symptoms FOR EACH ROW EXECUTE FUNCTION public.trigger_set_timestamp();


--
-- Name: user_cycle_display_preferences set_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamp BEFORE UPDATE ON public.user_cycle_display_preferences FOR EACH ROW EXECUTE FUNCTION public.trigger_set_timestamp();


--
-- Name: user_medication_display_preferences set_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamp BEFORE UPDATE ON public.user_medication_display_preferences FOR EACH ROW EXECUTE FUNCTION public.trigger_set_timestamp();


--
-- Name: user_mood_display_preferences set_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamp BEFORE UPDATE ON public.user_mood_display_preferences FOR EACH ROW EXECUTE FUNCTION public.trigger_set_timestamp();


--
-- Name: user_symptom_options set_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamp BEFORE UPDATE ON public.user_symptom_options FOR EACH ROW EXECUTE FUNCTION public.trigger_set_timestamp();


--
-- Name: user_nutrient_display_preferences set_user_nutrient_display_preferences_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_user_nutrient_display_preferences_updated_at BEFORE UPDATE ON public.user_nutrient_display_preferences FOR EACH ROW EXECUTE FUNCTION public.set_updated_at_timestamp();


--
-- Name: social_comments social_guard_moderation; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER social_guard_moderation BEFORE INSERT OR UPDATE ON public.social_comments FOR EACH ROW EXECUTE FUNCTION public.social_guard_moderation();


--
-- Name: social_posts social_guard_moderation; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER social_guard_moderation BEFORE INSERT OR UPDATE ON public.social_posts FOR EACH ROW EXECUTE FUNCTION public.social_guard_moderation();


--
-- Name: two_factor trg_sync_mfa_totp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_sync_mfa_totp AFTER INSERT OR DELETE ON public.two_factor FOR EACH ROW EXECUTE FUNCTION public.fn_sync_mfa_totp_flag();


--
-- Name: user trg_sync_user_mfa_global; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_sync_user_mfa_global BEFORE UPDATE OF two_factor_enabled ON public."user" FOR EACH ROW EXECUTE FUNCTION public.fn_sync_user_mfa_global();


--
-- Name: custom_food_source_config update_custom_food_source_config_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_custom_food_source_config_updated_at BEFORE UPDATE ON public.custom_food_source_config FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: daily_completeness_status update_daily_completeness_status_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_daily_completeness_status_updated_at BEFORE UPDATE ON public.daily_completeness_status FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: daily_health_metrics update_daily_health_metrics_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_daily_health_metrics_updated_at BEFORE UPDATE ON public.daily_health_metrics FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: exercise_entry_gps_points update_exercise_entry_gps_points_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_exercise_entry_gps_points_updated_at BEFORE UPDATE ON public.exercise_entry_gps_points FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: exercise_entry_hr_zones update_exercise_entry_hr_zones_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_exercise_entry_hr_zones_updated_at BEFORE UPDATE ON public.exercise_entry_hr_zones FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: exercise_entry_laps update_exercise_entry_laps_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_exercise_entry_laps_updated_at BEFORE UPDATE ON public.exercise_entry_laps FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: exercise_entry_sets update_exercise_entry_sets_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_exercise_entry_sets_timestamp BEFORE UPDATE ON public.exercise_entry_sets FOR EACH ROW EXECUTE FUNCTION public.update_timestamp();


--
-- Name: external_data_providers update_external_data_providers_updated_at_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_external_data_providers_updated_at_trigger BEFORE UPDATE ON public.external_data_providers FOR EACH ROW EXECUTE FUNCTION public.update_external_data_providers_updated_at();


--
-- Name: fasting_logs update_fasting_logs_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_fasting_logs_updated_at BEFORE UPDATE ON public.fasting_logs FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: food_variants update_food_variants_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_food_variants_timestamp BEFORE UPDATE ON public.food_variants FOR EACH ROW EXECUTE FUNCTION public.update_timestamp();


--
-- Name: global_settings update_global_settings_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_global_settings_updated_at BEFORE UPDATE ON public.global_settings FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: health_metric_samples update_health_metric_samples_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_health_metric_samples_updated_at BEFORE UPDATE ON public.health_metric_samples FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: journal_entries update_journal_entries_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_journal_entries_updated_at BEFORE UPDATE ON public.journal_entries FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: journal_entry_photos update_journal_entry_photos_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_journal_entry_photos_updated_at BEFORE UPDATE ON public.journal_entry_photos FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: journal_user_settings update_journal_user_settings_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_journal_user_settings_updated_at BEFORE UPDATE ON public.journal_user_settings FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: meal_foods update_meal_foods_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_meal_foods_timestamp BEFORE UPDATE ON public.meal_foods FOR EACH ROW EXECUTE FUNCTION public.update_timestamp();


--
-- Name: oidc_providers update_oidc_providers_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_oidc_providers_updated_at BEFORE UPDATE ON public.oidc_providers FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: user_fasting_preferences update_user_fasting_preferences_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_user_fasting_preferences_updated_at BEFORE UPDATE ON public.user_fasting_preferences FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: user_oidc_links update_user_oidc_links_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_user_oidc_links_updated_at BEFORE UPDATE ON public.user_oidc_links FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: vitals_entries update_vitals_entries_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_vitals_entries_updated_at BEFORE UPDATE ON public.vitals_entries FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: workout_plan_assignment_sets update_workout_plan_assignment_sets_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_workout_plan_assignment_sets_timestamp BEFORE UPDATE ON public.workout_plan_assignment_sets FOR EACH ROW EXECUTE FUNCTION public.update_timestamp();


--
-- Name: workout_plan_template_assignments update_workout_plan_template_assignments_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_workout_plan_template_assignments_timestamp BEFORE UPDATE ON public.workout_plan_template_assignments FOR EACH ROW EXECUTE FUNCTION public.update_timestamp();


--
-- Name: workout_plan_templates update_workout_plan_templates_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_workout_plan_templates_timestamp BEFORE UPDATE ON public.workout_plan_templates FOR EACH ROW EXECUTE FUNCTION public.update_timestamp();


--
-- Name: workout_preset_exercise_sets update_workout_preset_exercise_sets_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_workout_preset_exercise_sets_timestamp BEFORE UPDATE ON public.workout_preset_exercise_sets FOR EACH ROW EXECUTE FUNCTION public.update_timestamp();


--
-- Name: workout_preset_exercises update_workout_preset_exercises_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_workout_preset_exercises_timestamp BEFORE UPDATE ON public.workout_preset_exercises FOR EACH ROW EXECUTE FUNCTION public.update_timestamp();


--
-- Name: workout_presets update_workout_presets_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_workout_presets_timestamp BEFORE UPDATE ON public.workout_presets FOR EACH ROW EXECUTE FUNCTION public.update_timestamp();


--
-- Name: account_invites account_invites_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account_invites
    ADD CONSTRAINT account_invites_created_by_fkey FOREIGN KEY (created_by) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: account_recovery_codes account_recovery_codes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account_recovery_codes
    ADD CONSTRAINT account_recovery_codes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: account_recovery_contacts account_recovery_contacts_contact_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account_recovery_contacts
    ADD CONSTRAINT account_recovery_contacts_contact_user_id_fkey FOREIGN KEY (contact_user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: account_recovery_contacts account_recovery_contacts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account_recovery_contacts
    ADD CONSTRAINT account_recovery_contacts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: account_recovery_requests account_recovery_requests_contact_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account_recovery_requests
    ADD CONSTRAINT account_recovery_requests_contact_user_id_fkey FOREIGN KEY (contact_user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: account_recovery_requests account_recovery_requests_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account_recovery_requests
    ADD CONSTRAINT account_recovery_requests_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: account_security_events account_security_events_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account_security_events
    ADD CONSTRAINT account_security_events_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: account_security_events account_security_events_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account_security_events
    ADD CONSTRAINT account_security_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: account account_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account
    ADD CONSTRAINT account_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: action_tags action_tags_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.action_tags
    ADD CONSTRAINT action_tags_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id);


--
-- Name: action_tags action_tags_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.action_tags
    ADD CONSTRAINT action_tags_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public."user"(id);


--
-- Name: action_tags action_tags_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.action_tags
    ADD CONSTRAINT action_tags_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: admin_activity_logs admin_activity_logs_admin_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_activity_logs
    ADD CONSTRAINT admin_activity_logs_admin_user_id_fkey FOREIGN KEY (admin_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: admin_activity_logs admin_activity_logs_target_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_activity_logs
    ADD CONSTRAINT admin_activity_logs_target_user_id_fkey FOREIGN KEY (target_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: ai_service_settings ai_service_settings_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_service_settings
    ADD CONSTRAINT ai_service_settings_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: api_key api_key_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.api_key
    ADD CONSTRAINT api_key_user_id_fkey FOREIGN KEY (reference_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: bike_components bike_components_bike_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bike_components
    ADD CONSTRAINT bike_components_bike_id_fkey FOREIGN KEY (bike_id) REFERENCES public.bikes(id) ON DELETE CASCADE;


--
-- Name: bike_components bike_components_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bike_components
    ADD CONSTRAINT bike_components_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: bike_components bike_components_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bike_components
    ADD CONSTRAINT bike_components_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: bike_components bike_components_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bike_components
    ADD CONSTRAINT bike_components_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: bikes bikes_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bikes
    ADD CONSTRAINT bikes_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: bikes bikes_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bikes
    ADD CONSTRAINT bikes_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: bikes bikes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bikes
    ADD CONSTRAINT bikes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: bowel_movements bowel_movements_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bowel_movements
    ADD CONSTRAINT bowel_movements_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: bowel_movements bowel_movements_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bowel_movements
    ADD CONSTRAINT bowel_movements_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: bowel_movements bowel_movements_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bowel_movements
    ADD CONSTRAINT bowel_movements_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: bowel_no_movement_days bowel_no_movement_days_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bowel_no_movement_days
    ADD CONSTRAINT bowel_no_movement_days_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: bowel_no_movement_days bowel_no_movement_days_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bowel_no_movement_days
    ADD CONSTRAINT bowel_no_movement_days_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: bowel_no_movement_days bowel_no_movement_days_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bowel_no_movement_days
    ADD CONSTRAINT bowel_no_movement_days_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: breathing_patterns breathing_patterns_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.breathing_patterns
    ADD CONSTRAINT breathing_patterns_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: challenge_activity_cards challenge_activity_cards_challenge_id_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.challenge_activity_cards
    ADD CONSTRAINT challenge_activity_cards_challenge_id_user_id_fkey FOREIGN KEY (challenge_id, user_id) REFERENCES public.challenge_members(challenge_id, user_id) ON DELETE CASCADE;


--
-- Name: challenge_activity_cards challenge_activity_cards_exercise_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.challenge_activity_cards
    ADD CONSTRAINT challenge_activity_cards_exercise_entry_id_fkey FOREIGN KEY (exercise_entry_id) REFERENCES public.exercise_entries(id) ON DELETE CASCADE;


--
-- Name: challenge_daily_scores challenge_daily_scores_challenge_id_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.challenge_daily_scores
    ADD CONSTRAINT challenge_daily_scores_challenge_id_user_id_fkey FOREIGN KEY (challenge_id, user_id) REFERENCES public.challenge_members(challenge_id, user_id) ON DELETE CASCADE;


--
-- Name: challenge_members challenge_members_challenge_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.challenge_members
    ADD CONSTRAINT challenge_members_challenge_id_fkey FOREIGN KEY (challenge_id) REFERENCES public.challenges(id) ON DELETE CASCADE;


--
-- Name: challenge_members challenge_members_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.challenge_members
    ADD CONSTRAINT challenge_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: challenge_results challenge_results_challenge_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.challenge_results
    ADD CONSTRAINT challenge_results_challenge_id_fkey FOREIGN KEY (challenge_id) REFERENCES public.challenges(id) ON DELETE CASCADE;


--
-- Name: challenge_results challenge_results_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.challenge_results
    ADD CONSTRAINT challenge_results_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: challenge_rule_changes challenge_rule_changes_challenge_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.challenge_rule_changes
    ADD CONSTRAINT challenge_rule_changes_challenge_id_fkey FOREIGN KEY (challenge_id) REFERENCES public.challenges(id) ON DELETE CASCADE;


--
-- Name: challenge_rule_changes challenge_rule_changes_changed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.challenge_rule_changes
    ADD CONSTRAINT challenge_rule_changes_changed_by_user_id_fkey FOREIGN KEY (changed_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: challenge_score_queue challenge_score_queue_challenge_id_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.challenge_score_queue
    ADD CONSTRAINT challenge_score_queue_challenge_id_user_id_fkey FOREIGN KEY (challenge_id, user_id) REFERENCES public.challenge_members(challenge_id, user_id) ON DELETE CASCADE;


--
-- Name: challenges challenges_owner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.challenges
    ADD CONSTRAINT challenges_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: check_in_measurement_sources check_in_measurement_sources_check_in_measurement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.check_in_measurement_sources
    ADD CONSTRAINT check_in_measurement_sources_check_in_measurement_id_fkey FOREIGN KEY (check_in_measurement_id) REFERENCES public.check_in_measurements(id) ON DELETE CASCADE;


--
-- Name: check_in_measurement_sources check_in_measurement_sources_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.check_in_measurement_sources
    ADD CONSTRAINT check_in_measurement_sources_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: check_in_measurements check_in_measurements_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.check_in_measurements
    ADD CONSTRAINT check_in_measurements_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: check_in_measurements check_in_measurements_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.check_in_measurements
    ADD CONSTRAINT check_in_measurements_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: check_in_measurements check_in_measurements_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.check_in_measurements
    ADD CONSTRAINT check_in_measurements_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: check_in_photos check_in_photos_check_in_measurement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.check_in_photos
    ADD CONSTRAINT check_in_photos_check_in_measurement_id_fkey FOREIGN KEY (check_in_measurement_id) REFERENCES public.check_in_measurements(id) ON DELETE SET NULL;


--
-- Name: check_in_photos check_in_photos_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.check_in_photos
    ADD CONSTRAINT check_in_photos_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: child_account_parents child_account_parents_child_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.child_account_parents
    ADD CONSTRAINT child_account_parents_child_user_id_fkey FOREIGN KEY (child_user_id) REFERENCES public.child_accounts(child_user_id) ON DELETE CASCADE;


--
-- Name: child_account_parents child_account_parents_parent_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.child_account_parents
    ADD CONSTRAINT child_account_parents_parent_user_id_fkey FOREIGN KEY (parent_user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: child_accounts child_accounts_child_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.child_accounts
    ADD CONSTRAINT child_accounts_child_user_id_fkey FOREIGN KEY (child_user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: child_accounts child_accounts_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.child_accounts
    ADD CONSTRAINT child_accounts_created_by_fkey FOREIGN KEY (created_by) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: coach_profile coach_profile_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.coach_profile
    ADD CONSTRAINT coach_profile_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: custom_categories custom_categories_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.custom_categories
    ADD CONSTRAINT custom_categories_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: custom_categories custom_categories_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.custom_categories
    ADD CONSTRAINT custom_categories_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: custom_categories custom_categories_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.custom_categories
    ADD CONSTRAINT custom_categories_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: custom_food_source_config custom_food_source_config_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.custom_food_source_config
    ADD CONSTRAINT custom_food_source_config_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: custom_measurements custom_measurements_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.custom_measurements
    ADD CONSTRAINT custom_measurements_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: custom_measurements custom_measurements_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.custom_measurements
    ADD CONSTRAINT custom_measurements_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: custom_measurements custom_measurements_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.custom_measurements
    ADD CONSTRAINT custom_measurements_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: custom_reports custom_reports_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.custom_reports
    ADD CONSTRAINT custom_reports_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: custom_run_programs custom_run_programs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.custom_run_programs
    ADD CONSTRAINT custom_run_programs_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: cycle_daily_entries cycle_daily_entries_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cycle_daily_entries
    ADD CONSTRAINT cycle_daily_entries_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: cycle_settings cycle_settings_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cycle_settings
    ADD CONSTRAINT cycle_settings_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: cycle_test_entries cycle_test_entries_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cycle_test_entries
    ADD CONSTRAINT cycle_test_entries_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: cycles cycles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cycles
    ADD CONSTRAINT cycles_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: daily_completeness_status daily_completeness_status_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.daily_completeness_status
    ADD CONSTRAINT daily_completeness_status_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: daily_health_metrics daily_health_metrics_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.daily_health_metrics
    ADD CONSTRAINT daily_health_metrics_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: daily_sleep_need daily_sleep_need_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.daily_sleep_need
    ADD CONSTRAINT daily_sleep_need_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: daily_walking_loads daily_walking_loads_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.daily_walking_loads
    ADD CONSTRAINT daily_walking_loads_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: day_classification_cache day_classification_cache_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.day_classification_cache
    ADD CONSTRAINT day_classification_cache_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: exercise_entries exercise_entries_bike_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entries
    ADD CONSTRAINT exercise_entries_bike_id_fkey FOREIGN KEY (bike_id) REFERENCES public.bikes(id) ON DELETE SET NULL;


--
-- Name: exercise_entries exercise_entries_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entries
    ADD CONSTRAINT exercise_entries_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: exercise_entries exercise_entries_exercise_preset_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entries
    ADD CONSTRAINT exercise_entries_exercise_preset_entry_id_fkey FOREIGN KEY (exercise_preset_entry_id) REFERENCES public.exercise_preset_entries(id) ON DELETE CASCADE;


--
-- Name: exercise_entries exercise_entries_shoe_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entries
    ADD CONSTRAINT exercise_entries_shoe_id_fkey FOREIGN KEY (shoe_id) REFERENCES public.shoes(id) ON DELETE SET NULL;


--
-- Name: exercise_entries exercise_entries_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entries
    ADD CONSTRAINT exercise_entries_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: exercise_entries exercise_entries_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entries
    ADD CONSTRAINT exercise_entries_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: exercise_entries exercise_entries_workout_plan_assignment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entries
    ADD CONSTRAINT exercise_entries_workout_plan_assignment_id_fkey FOREIGN KEY (workout_plan_assignment_id) REFERENCES public.workout_plan_template_assignments(id) ON DELETE SET NULL;


--
-- Name: exercise_entry_activity_details exercise_entry_activity_details_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entry_activity_details
    ADD CONSTRAINT exercise_entry_activity_details_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: exercise_entry_activity_details exercise_entry_activity_details_exercise_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entry_activity_details
    ADD CONSTRAINT exercise_entry_activity_details_exercise_entry_id_fkey FOREIGN KEY (exercise_entry_id) REFERENCES public.exercise_entries(id) ON DELETE CASCADE;


--
-- Name: exercise_entry_activity_details exercise_entry_activity_details_exercise_preset_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entry_activity_details
    ADD CONSTRAINT exercise_entry_activity_details_exercise_preset_entry_id_fkey FOREIGN KEY (exercise_preset_entry_id) REFERENCES public.exercise_preset_entries(id) ON DELETE CASCADE;


--
-- Name: exercise_entry_activity_details exercise_entry_activity_details_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entry_activity_details
    ADD CONSTRAINT exercise_entry_activity_details_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: exercise_entry_distance_series exercise_entry_distance_series_exercise_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entry_distance_series
    ADD CONSTRAINT exercise_entry_distance_series_exercise_entry_id_fkey FOREIGN KEY (exercise_entry_id) REFERENCES public.exercise_entries(id) ON DELETE CASCADE;


--
-- Name: exercise_entry_distance_series exercise_entry_distance_series_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entry_distance_series
    ADD CONSTRAINT exercise_entry_distance_series_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: exercise_entry_edits exercise_entry_edits_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entry_edits
    ADD CONSTRAINT exercise_entry_edits_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: exercise_entry_edits exercise_entry_edits_exercise_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entry_edits
    ADD CONSTRAINT exercise_entry_edits_exercise_entry_id_fkey FOREIGN KEY (exercise_entry_id) REFERENCES public.exercise_entries(id) ON DELETE SET NULL;


--
-- Name: exercise_entry_edits exercise_entry_edits_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entry_edits
    ADD CONSTRAINT exercise_entry_edits_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: exercise_entry_gps_points exercise_entry_gps_points_exercise_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entry_gps_points
    ADD CONSTRAINT exercise_entry_gps_points_exercise_entry_id_fkey FOREIGN KEY (exercise_entry_id) REFERENCES public.exercise_entries(id) ON DELETE CASCADE;


--
-- Name: exercise_entry_gps_points exercise_entry_gps_points_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entry_gps_points
    ADD CONSTRAINT exercise_entry_gps_points_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: exercise_entry_hr_zones exercise_entry_hr_zones_exercise_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entry_hr_zones
    ADD CONSTRAINT exercise_entry_hr_zones_exercise_entry_id_fkey FOREIGN KEY (exercise_entry_id) REFERENCES public.exercise_entries(id) ON DELETE CASCADE;


--
-- Name: exercise_entry_hr_zones exercise_entry_hr_zones_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entry_hr_zones
    ADD CONSTRAINT exercise_entry_hr_zones_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: exercise_entry_laps exercise_entry_laps_exercise_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entry_laps
    ADD CONSTRAINT exercise_entry_laps_exercise_entry_id_fkey FOREIGN KEY (exercise_entry_id) REFERENCES public.exercise_entries(id) ON DELETE CASCADE;


--
-- Name: exercise_entry_laps exercise_entry_laps_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entry_laps
    ADD CONSTRAINT exercise_entry_laps_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: exercise_entry_map_lines exercise_entry_map_lines_exercise_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entry_map_lines
    ADD CONSTRAINT exercise_entry_map_lines_exercise_entry_id_fkey FOREIGN KEY (exercise_entry_id) REFERENCES public.exercise_entry_gps_points(exercise_entry_id) ON DELETE CASCADE;


--
-- Name: exercise_entry_map_lines exercise_entry_map_lines_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entry_map_lines
    ADD CONSTRAINT exercise_entry_map_lines_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: exercise_entry_sets exercise_entry_sets_exercise_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entry_sets
    ADD CONSTRAINT exercise_entry_sets_exercise_entry_id_fkey FOREIGN KEY (exercise_entry_id) REFERENCES public.exercise_entries(id) ON DELETE CASCADE;


--
-- Name: exercise_equipment_links exercise_equipment_links_bar_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_equipment_links
    ADD CONSTRAINT exercise_equipment_links_bar_fkey FOREIGN KEY (user_id, bar_id) REFERENCES public.plate_bars(user_id, id) ON DELETE CASCADE;


--
-- Name: exercise_equipment_links exercise_equipment_links_exercise_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_equipment_links
    ADD CONSTRAINT exercise_equipment_links_exercise_id_fkey FOREIGN KEY (exercise_id) REFERENCES public.exercises(id) ON DELETE CASCADE;


--
-- Name: exercise_equipment_links exercise_equipment_links_machine_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_equipment_links
    ADD CONSTRAINT exercise_equipment_links_machine_fkey FOREIGN KEY (user_id, gym_machine_id) REFERENCES public.gym_machines(user_id, id) ON DELETE CASCADE;


--
-- Name: exercise_equipment_links exercise_equipment_links_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_equipment_links
    ADD CONSTRAINT exercise_equipment_links_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: exercise_movement_guides exercise_movement_guides_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_movement_guides
    ADD CONSTRAINT exercise_movement_guides_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id);


--
-- Name: exercise_movement_guides exercise_movement_guides_exercise_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_movement_guides
    ADD CONSTRAINT exercise_movement_guides_exercise_id_fkey FOREIGN KEY (exercise_id) REFERENCES public.exercises(id) ON DELETE CASCADE;


--
-- Name: exercise_movement_guides exercise_movement_guides_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_movement_guides
    ADD CONSTRAINT exercise_movement_guides_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public."user"(id);


--
-- Name: exercise_movement_guides exercise_movement_guides_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_movement_guides
    ADD CONSTRAINT exercise_movement_guides_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: exercise_preset_entries exercise_preset_entries_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_preset_entries
    ADD CONSTRAINT exercise_preset_entries_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: exercise_preset_entries exercise_preset_entries_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_preset_entries
    ADD CONSTRAINT exercise_preset_entries_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: exercise_preset_entries exercise_preset_entries_workout_preset_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_preset_entries
    ADD CONSTRAINT exercise_preset_entries_workout_preset_id_fkey FOREIGN KEY (workout_preset_id) REFERENCES public.workout_presets(id) ON DELETE SET NULL;


--
-- Name: exercises exercises_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercises
    ADD CONSTRAINT exercises_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: external_data_providers external_data_providers_provider_type_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_data_providers
    ADD CONSTRAINT external_data_providers_provider_type_fkey FOREIGN KEY (provider_type) REFERENCES public.external_provider_types(id);


--
-- Name: external_data_providers external_data_providers_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_data_providers
    ADD CONSTRAINT external_data_providers_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: family_access family_access_family_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.family_access
    ADD CONSTRAINT family_access_family_user_id_fkey FOREIGN KEY (family_user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: family_access family_access_owner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.family_access
    ADD CONSTRAINT family_access_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: fasting_logs fasting_logs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fasting_logs
    ADD CONSTRAINT fasting_logs_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: fitness_tests fitness_tests_exercise_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fitness_tests
    ADD CONSTRAINT fitness_tests_exercise_entry_id_fkey FOREIGN KEY (exercise_entry_id) REFERENCES public.exercise_entries(id) ON DELETE SET NULL;


--
-- Name: fitness_tests fitness_tests_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fitness_tests
    ADD CONSTRAINT fitness_tests_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: coach_nudges fk_coach_nudges_coach; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.coach_nudges
    ADD CONSTRAINT fk_coach_nudges_coach FOREIGN KEY (user_id, coach_id) REFERENCES public.user_coaches(user_id, id) ON DELETE CASCADE;


--
-- Name: user_preferences fk_default_barcode_provider; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_preferences
    ADD CONSTRAINT fk_default_barcode_provider FOREIGN KEY (default_barcode_provider_id) REFERENCES public.external_data_providers(id) ON DELETE SET NULL;


--
-- Name: exercise_entries fk_exercise_entries_exercise_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exercise_entries
    ADD CONSTRAINT fk_exercise_entries_exercise_id FOREIGN KEY (exercise_id) REFERENCES public.exercises(id) ON DELETE SET NULL;


--
-- Name: meal_plan_template_assignments fk_food; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_plan_template_assignments
    ADD CONSTRAINT fk_food FOREIGN KEY (food_id) REFERENCES public.foods(id) ON DELETE CASCADE;


--
-- Name: food_entries fk_food_entries_food_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_entries
    ADD CONSTRAINT fk_food_entries_food_id FOREIGN KEY (food_id) REFERENCES public.foods(id) ON DELETE SET NULL;


--
-- Name: food_entries fk_food_entries_meal_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_entries
    ADD CONSTRAINT fk_food_entries_meal_id FOREIGN KEY (meal_id) REFERENCES public.meals(id) ON DELETE CASCADE;


--
-- Name: meal_plan_template_assignments fk_food_variant; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_plan_template_assignments
    ADD CONSTRAINT fk_food_variant FOREIGN KEY (variant_id) REFERENCES public.food_variants(id) ON DELETE CASCADE;


--
-- Name: food_variants fk_food_variants_food_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_variants
    ADD CONSTRAINT fk_food_variants_food_id FOREIGN KEY (food_id) REFERENCES public.foods(id) ON DELETE CASCADE;


--
-- Name: food_assistant_operations food_assistant_operations_task_id_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_assistant_operations
    ADD CONSTRAINT food_assistant_operations_task_id_user_id_fkey FOREIGN KEY (task_id, user_id) REFERENCES public.food_assistant_tasks(id, user_id) ON DELETE CASCADE;


--
-- Name: food_assistant_operations food_assistant_operations_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_assistant_operations
    ADD CONSTRAINT food_assistant_operations_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: food_assistant_preferences food_assistant_preferences_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_assistant_preferences
    ADD CONSTRAINT food_assistant_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: food_assistant_tasks food_assistant_tasks_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_assistant_tasks
    ADD CONSTRAINT food_assistant_tasks_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: food_entries food_entries_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_entries
    ADD CONSTRAINT food_entries_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: food_entries food_entries_food_entry_meal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_entries
    ADD CONSTRAINT food_entries_food_entry_meal_id_fkey FOREIGN KEY (food_entry_meal_id) REFERENCES public.food_entry_meals(id) ON DELETE CASCADE;


--
-- Name: food_entries food_entries_meal_plan_template_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_entries
    ADD CONSTRAINT food_entries_meal_plan_template_id_fkey FOREIGN KEY (meal_plan_template_id) REFERENCES public.meal_plan_templates(id) ON DELETE SET NULL;


--
-- Name: food_entries food_entries_meal_type_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_entries
    ADD CONSTRAINT food_entries_meal_type_id_fkey FOREIGN KEY (meal_type_id) REFERENCES public.meal_types(id) ON DELETE RESTRICT;


--
-- Name: food_entries food_entries_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_entries
    ADD CONSTRAINT food_entries_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: food_entries food_entries_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_entries
    ADD CONSTRAINT food_entries_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: food_entry_meals food_entry_meals_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_entry_meals
    ADD CONSTRAINT food_entry_meals_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: food_entry_meals food_entry_meals_meal_template_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_entry_meals
    ADD CONSTRAINT food_entry_meals_meal_template_id_fkey FOREIGN KEY (meal_template_id) REFERENCES public.meals(id) ON DELETE SET NULL;


--
-- Name: food_entry_meals food_entry_meals_meal_type_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_entry_meals
    ADD CONSTRAINT food_entry_meals_meal_type_id_fkey FOREIGN KEY (meal_type_id) REFERENCES public.meal_types(id) ON DELETE RESTRICT;


--
-- Name: food_entry_meals food_entry_meals_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_entry_meals
    ADD CONSTRAINT food_entry_meals_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: food_entry_meals food_entry_meals_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_entry_meals
    ADD CONSTRAINT food_entry_meals_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: food_favorites food_favorites_food_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_favorites
    ADD CONSTRAINT food_favorites_food_id_fkey FOREIGN KEY (food_id) REFERENCES public.foods(id) ON DELETE CASCADE;


--
-- Name: food_favorites food_favorites_meal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_favorites
    ADD CONSTRAINT food_favorites_meal_id_fkey FOREIGN KEY (meal_id) REFERENCES public.meals(id) ON DELETE CASCADE;


--
-- Name: food_favorites food_favorites_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_favorites
    ADD CONSTRAINT food_favorites_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: food_source_sync_job_items food_source_sync_job_items_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_source_sync_job_items
    ADD CONSTRAINT food_source_sync_job_items_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.food_source_sync_jobs(id) ON DELETE CASCADE;


--
-- Name: food_source_sync_job_items food_source_sync_job_items_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_source_sync_job_items
    ADD CONSTRAINT food_source_sync_job_items_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: food_source_sync_jobs food_source_sync_jobs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.food_source_sync_jobs
    ADD CONSTRAINT food_source_sync_jobs_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: foods foods_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.foods
    ADD CONSTRAINT foods_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: garmin_exercise_links garmin_exercise_links_exercise_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.garmin_exercise_links
    ADD CONSTRAINT garmin_exercise_links_exercise_id_fkey FOREIGN KEY (exercise_id) REFERENCES public.exercises(id) ON DELETE CASCADE;


--
-- Name: garmin_exercise_links garmin_exercise_links_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.garmin_exercise_links
    ADD CONSTRAINT garmin_exercise_links_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: garmin_water_pushes garmin_water_pushes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.garmin_water_pushes
    ADD CONSTRAINT garmin_water_pushes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: garmin_weight_pushes garmin_weight_pushes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.garmin_weight_pushes
    ADD CONSTRAINT garmin_weight_pushes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: global_settings global_settings_default_vision_ai_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.global_settings
    ADD CONSTRAINT global_settings_default_vision_ai_service_id_fkey FOREIGN KEY (default_vision_ai_service_id) REFERENCES public.ai_service_settings(id) ON DELETE SET NULL;


--
-- Name: goal_presets goal_presets_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.goal_presets
    ADD CONSTRAINT goal_presets_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: gym_machines gym_machines_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gym_machines
    ADD CONSTRAINT gym_machines_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: gym_machines gym_machines_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gym_machines
    ADD CONSTRAINT gym_machines_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: gym_machines gym_machines_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gym_machines
    ADD CONSTRAINT gym_machines_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: health_appointments health_appointments_pregnancy_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.health_appointments
    ADD CONSTRAINT health_appointments_pregnancy_id_fkey FOREIGN KEY (pregnancy_id) REFERENCES public.pregnancies(id) ON DELETE SET NULL;


--
-- Name: health_appointments health_appointments_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.health_appointments
    ADD CONSTRAINT health_appointments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: health_metric_samples health_metric_samples_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.health_metric_samples
    ADD CONSTRAINT health_metric_samples_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: immunizations immunizations_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.immunizations
    ADD CONSTRAINT immunizations_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: immunizations immunizations_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.immunizations
    ADD CONSTRAINT immunizations_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: immunizations immunizations_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.immunizations
    ADD CONSTRAINT immunizations_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: injection_entries injection_entries_medication_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.injection_entries
    ADD CONSTRAINT injection_entries_medication_id_fkey FOREIGN KEY (medication_id) REFERENCES public.medications(id) ON DELETE SET NULL;


--
-- Name: injection_entries injection_entries_pen_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.injection_entries
    ADD CONSTRAINT injection_entries_pen_id_fkey FOREIGN KEY (pen_id) REFERENCES public.medication_pens(id) ON DELETE SET NULL;


--
-- Name: injection_entries injection_entries_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.injection_entries
    ADD CONSTRAINT injection_entries_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: injuries injuries_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.injuries
    ADD CONSTRAINT injuries_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: injury_checkins injury_checkins_exercise_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.injury_checkins
    ADD CONSTRAINT injury_checkins_exercise_entry_id_fkey FOREIGN KEY (exercise_entry_id) REFERENCES public.exercise_entries(id) ON DELETE SET NULL;


--
-- Name: injury_checkins injury_checkins_injury_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.injury_checkins
    ADD CONSTRAINT injury_checkins_injury_fkey FOREIGN KEY (injury_id, user_id) REFERENCES public.injuries(id, user_id) ON DELETE CASCADE;


--
-- Name: injury_checkins injury_checkins_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.injury_checkins
    ADD CONSTRAINT injury_checkins_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: intervals_nutrition_pushes intervals_nutrition_pushes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.intervals_nutrition_pushes
    ADD CONSTRAINT intervals_nutrition_pushes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: journal_entries journal_entries_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.journal_entries
    ADD CONSTRAINT journal_entries_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: journal_entry_photos journal_entry_photos_journal_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.journal_entry_photos
    ADD CONSTRAINT journal_entry_photos_journal_entry_id_fkey FOREIGN KEY (journal_entry_id) REFERENCES public.journal_entries(id) ON DELETE CASCADE;


--
-- Name: journal_entry_photos journal_entry_photos_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.journal_entry_photos
    ADD CONSTRAINT journal_entry_photos_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: journal_user_settings journal_user_settings_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.journal_user_settings
    ADD CONSTRAINT journal_user_settings_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: lab_marker_aliases lab_marker_aliases_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lab_marker_aliases
    ADD CONSTRAINT lab_marker_aliases_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: lab_marker_aliases lab_marker_aliases_custom_marker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lab_marker_aliases
    ADD CONSTRAINT lab_marker_aliases_custom_marker_id_fkey FOREIGN KEY (custom_marker_id) REFERENCES public.lab_markers(id) ON DELETE CASCADE;


--
-- Name: lab_marker_aliases lab_marker_aliases_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lab_marker_aliases
    ADD CONSTRAINT lab_marker_aliases_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: lab_marker_aliases lab_marker_aliases_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lab_marker_aliases
    ADD CONSTRAINT lab_marker_aliases_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: lab_marker_names lab_marker_names_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lab_marker_names
    ADD CONSTRAINT lab_marker_names_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: lab_marker_names lab_marker_names_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lab_marker_names
    ADD CONSTRAINT lab_marker_names_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: lab_marker_names lab_marker_names_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lab_marker_names
    ADD CONSTRAINT lab_marker_names_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: lab_markers lab_markers_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lab_markers
    ADD CONSTRAINT lab_markers_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: lab_markers lab_markers_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lab_markers
    ADD CONSTRAINT lab_markers_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: lab_markers lab_markers_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lab_markers
    ADD CONSTRAINT lab_markers_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: lab_report_scan_jobs lab_report_scan_jobs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lab_report_scan_jobs
    ADD CONSTRAINT lab_report_scan_jobs_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: lab_reports lab_reports_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lab_reports
    ADD CONSTRAINT lab_reports_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: lab_reports lab_reports_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lab_reports
    ADD CONSTRAINT lab_reports_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: lab_reports lab_reports_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lab_reports
    ADD CONSTRAINT lab_reports_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: lab_results lab_results_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lab_results
    ADD CONSTRAINT lab_results_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: lab_results lab_results_custom_marker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lab_results
    ADD CONSTRAINT lab_results_custom_marker_id_fkey FOREIGN KEY (custom_marker_id) REFERENCES public.lab_markers(id) ON DELETE CASCADE;


--
-- Name: lab_results lab_results_report_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lab_results
    ADD CONSTRAINT lab_results_report_id_fkey FOREIGN KEY (report_id) REFERENCES public.lab_reports(id) ON DELETE CASCADE;


--
-- Name: lab_results lab_results_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lab_results
    ADD CONSTRAINT lab_results_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: lab_results lab_results_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lab_results
    ADD CONSTRAINT lab_results_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: meal_copy_operations meal_copy_operations_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_copy_operations
    ADD CONSTRAINT meal_copy_operations_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: meal_foods meal_foods_child_meal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_foods
    ADD CONSTRAINT meal_foods_child_meal_id_fkey FOREIGN KEY (child_meal_id) REFERENCES public.meals(id) ON DELETE SET NULL;


--
-- Name: meal_foods meal_foods_food_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_foods
    ADD CONSTRAINT meal_foods_food_id_fkey FOREIGN KEY (food_id) REFERENCES public.foods(id) ON DELETE CASCADE;


--
-- Name: meal_foods meal_foods_meal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_foods
    ADD CONSTRAINT meal_foods_meal_id_fkey FOREIGN KEY (meal_id) REFERENCES public.meals(id) ON DELETE CASCADE;


--
-- Name: meal_foods meal_foods_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_foods
    ADD CONSTRAINT meal_foods_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.food_variants(id) ON DELETE SET NULL;


--
-- Name: meal_plan_template_assignments meal_plan_template_assignments_meal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_plan_template_assignments
    ADD CONSTRAINT meal_plan_template_assignments_meal_id_fkey FOREIGN KEY (meal_id) REFERENCES public.meals(id) ON DELETE CASCADE;


--
-- Name: meal_plan_template_assignments meal_plan_template_assignments_template_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_plan_template_assignments
    ADD CONSTRAINT meal_plan_template_assignments_template_id_fkey FOREIGN KEY (template_id) REFERENCES public.meal_plan_templates(id) ON DELETE CASCADE;


--
-- Name: meal_plan_templates meal_plan_templates_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_plan_templates
    ADD CONSTRAINT meal_plan_templates_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: meal_plans meal_plans_food_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_plans
    ADD CONSTRAINT meal_plans_food_id_fkey FOREIGN KEY (food_id) REFERENCES public.foods(id) ON DELETE CASCADE;


--
-- Name: meal_plans meal_plans_logged_food_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_plans
    ADD CONSTRAINT meal_plans_logged_food_entry_id_fkey FOREIGN KEY (logged_food_entry_id) REFERENCES public.food_entries(id) ON DELETE SET NULL;


--
-- Name: meal_plans meal_plans_logged_food_entry_meal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_plans
    ADD CONSTRAINT meal_plans_logged_food_entry_meal_id_fkey FOREIGN KEY (logged_food_entry_meal_id) REFERENCES public.food_entry_meals(id) ON DELETE SET NULL;


--
-- Name: meal_plans meal_plans_meal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_plans
    ADD CONSTRAINT meal_plans_meal_id_fkey FOREIGN KEY (meal_id) REFERENCES public.meals(id) ON DELETE CASCADE;


--
-- Name: meal_plans meal_plans_meal_type_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_plans
    ADD CONSTRAINT meal_plans_meal_type_id_fkey FOREIGN KEY (meal_type_id) REFERENCES public.meal_types(id) ON DELETE RESTRICT;


--
-- Name: meal_plans meal_plans_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_plans
    ADD CONSTRAINT meal_plans_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: meal_plans meal_plans_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_plans
    ADD CONSTRAINT meal_plans_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.food_variants(id) ON DELETE CASCADE;


--
-- Name: meal_share_links meal_share_links_meal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_share_links
    ADD CONSTRAINT meal_share_links_meal_id_fkey FOREIGN KEY (meal_id) REFERENCES public.meals(id) ON DELETE CASCADE;


--
-- Name: meal_share_links meal_share_links_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_share_links
    ADD CONSTRAINT meal_share_links_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: meal_share_redemptions meal_share_redemptions_meal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_share_redemptions
    ADD CONSTRAINT meal_share_redemptions_meal_id_fkey FOREIGN KEY (meal_id) REFERENCES public.meals(id) ON DELETE CASCADE;


--
-- Name: meal_share_redemptions meal_share_redemptions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_share_redemptions
    ADD CONSTRAINT meal_share_redemptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: meal_types meal_types_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_types
    ADD CONSTRAINT meal_types_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: meals meals_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meals
    ADD CONSTRAINT meals_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: measurement_sources_seen measurement_sources_seen_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.measurement_sources_seen
    ADD CONSTRAINT measurement_sources_seen_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: medication_entries medication_entries_medication_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.medication_entries
    ADD CONSTRAINT medication_entries_medication_id_fkey FOREIGN KEY (medication_id) REFERENCES public.medications(id) ON DELETE SET NULL;


--
-- Name: medication_entries medication_entries_schedule_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.medication_entries
    ADD CONSTRAINT medication_entries_schedule_id_fkey FOREIGN KEY (schedule_id) REFERENCES public.medication_schedules(id) ON DELETE SET NULL;


--
-- Name: medication_entries medication_entries_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.medication_entries
    ADD CONSTRAINT medication_entries_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: medication_pens medication_pens_medication_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.medication_pens
    ADD CONSTRAINT medication_pens_medication_id_fkey FOREIGN KEY (medication_id) REFERENCES public.medications(id) ON DELETE CASCADE;


--
-- Name: medication_pens medication_pens_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.medication_pens
    ADD CONSTRAINT medication_pens_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: medication_schedules medication_schedules_medication_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.medication_schedules
    ADD CONSTRAINT medication_schedules_medication_id_fkey FOREIGN KEY (medication_id) REFERENCES public.medications(id) ON DELETE CASCADE;


--
-- Name: medication_schedules medication_schedules_schedule_type_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.medication_schedules
    ADD CONSTRAINT medication_schedules_schedule_type_id_fkey FOREIGN KEY (schedule_type_id) REFERENCES public.medication_schedule_types(id);


--
-- Name: medication_schedules medication_schedules_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.medication_schedules
    ADD CONSTRAINT medication_schedules_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: medication_titration_steps medication_titration_steps_medication_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.medication_titration_steps
    ADD CONSTRAINT medication_titration_steps_medication_id_fkey FOREIGN KEY (medication_id) REFERENCES public.medications(id) ON DELETE CASCADE;


--
-- Name: medication_titration_steps medication_titration_steps_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.medication_titration_steps
    ADD CONSTRAINT medication_titration_steps_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: medications medications_route_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.medications
    ADD CONSTRAINT medications_route_id_fkey FOREIGN KEY (route_id) REFERENCES public.medication_route_types(id);


--
-- Name: medications medications_type_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.medications
    ADD CONSTRAINT medications_type_id_fkey FOREIGN KEY (type_id) REFERENCES public.medication_types(id);


--
-- Name: medications medications_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.medications
    ADD CONSTRAINT medications_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: mindfulness_sessions mindfulness_sessions_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mindfulness_sessions
    ADD CONSTRAINT mindfulness_sessions_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id);


--
-- Name: mindfulness_sessions mindfulness_sessions_mood_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mindfulness_sessions
    ADD CONSTRAINT mindfulness_sessions_mood_entry_id_fkey FOREIGN KEY (mood_entry_id) REFERENCES public.mood_entries(id) ON DELETE SET NULL;


--
-- Name: mindfulness_sessions mindfulness_sessions_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mindfulness_sessions
    ADD CONSTRAINT mindfulness_sessions_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public."user"(id);


--
-- Name: mindfulness_sessions mindfulness_sessions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mindfulness_sessions
    ADD CONSTRAINT mindfulness_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: mood_entries mood_entries_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mood_entries
    ADD CONSTRAINT mood_entries_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: mood_entries mood_entries_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mood_entries
    ADD CONSTRAINT mood_entries_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: mood_entries mood_entries_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mood_entries
    ADD CONSTRAINT mood_entries_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: meal_plan_template_assignments mpta_meal_type_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meal_plan_template_assignments
    ADD CONSTRAINT mpta_meal_type_id_fkey FOREIGN KEY (meal_type_id) REFERENCES public.meal_types(id) ON DELETE RESTRICT;


--
-- Name: oauth_access_token oauth_access_token_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_access_token
    ADD CONSTRAINT oauth_access_token_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.oauth_client(client_id) ON DELETE CASCADE;


--
-- Name: oauth_access_token oauth_access_token_refresh_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_access_token
    ADD CONSTRAINT oauth_access_token_refresh_id_fkey FOREIGN KEY (refresh_id) REFERENCES public.oauth_refresh_token(id) ON DELETE CASCADE;


--
-- Name: oauth_access_token oauth_access_token_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_access_token
    ADD CONSTRAINT oauth_access_token_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.session(id) ON DELETE SET NULL;


--
-- Name: oauth_access_token oauth_access_token_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_access_token
    ADD CONSTRAINT oauth_access_token_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: oauth_authorization_revocation oauth_authorization_revocation_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_authorization_revocation
    ADD CONSTRAINT oauth_authorization_revocation_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.oauth_client(client_id) ON DELETE CASCADE;


--
-- Name: oauth_authorization_revocation oauth_authorization_revocation_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_authorization_revocation
    ADD CONSTRAINT oauth_authorization_revocation_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: oauth_client_resource oauth_client_resource_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_client_resource
    ADD CONSTRAINT oauth_client_resource_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.oauth_client(client_id) ON DELETE CASCADE;


--
-- Name: oauth_client_resource oauth_client_resource_resource_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_client_resource
    ADD CONSTRAINT oauth_client_resource_resource_id_fkey FOREIGN KEY (resource_id) REFERENCES public.oauth_resource(identifier) ON DELETE CASCADE;


--
-- Name: oauth_client oauth_client_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_client
    ADD CONSTRAINT oauth_client_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: oauth_consent oauth_consent_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_consent
    ADD CONSTRAINT oauth_consent_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.oauth_client(client_id) ON DELETE CASCADE;


--
-- Name: oauth_consent oauth_consent_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_consent
    ADD CONSTRAINT oauth_consent_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: oauth_refresh_token oauth_refresh_token_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_refresh_token
    ADD CONSTRAINT oauth_refresh_token_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.oauth_client(client_id) ON DELETE CASCADE;


--
-- Name: oauth_refresh_token oauth_refresh_token_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_refresh_token
    ADD CONSTRAINT oauth_refresh_token_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.session(id) ON DELETE SET NULL;


--
-- Name: oauth_refresh_token oauth_refresh_token_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_refresh_token
    ADD CONSTRAINT oauth_refresh_token_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: onboarding_data onboarding_data_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.onboarding_data
    ADD CONSTRAINT onboarding_data_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: onboarding_status onboarding_status_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.onboarding_status
    ADD CONSTRAINT onboarding_status_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: openfoodfacts_sync_queue openfoodfacts_sync_queue_food_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.openfoodfacts_sync_queue
    ADD CONSTRAINT openfoodfacts_sync_queue_food_id_fkey FOREIGN KEY (food_id) REFERENCES public.foods(id) ON DELETE CASCADE;


--
-- Name: openfoodfacts_sync_queue openfoodfacts_sync_queue_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.openfoodfacts_sync_queue
    ADD CONSTRAINT openfoodfacts_sync_queue_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: oral_care_sessions oral_care_sessions_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oral_care_sessions
    ADD CONSTRAINT oral_care_sessions_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: oral_care_sessions oral_care_sessions_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oral_care_sessions
    ADD CONSTRAINT oral_care_sessions_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: oral_care_sessions oral_care_sessions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oral_care_sessions
    ADD CONSTRAINT oral_care_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: passkey_registration_tickets passkey_registration_tickets_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.passkey_registration_tickets
    ADD CONSTRAINT passkey_registration_tickets_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: passkey passkey_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.passkey
    ADD CONSTRAINT passkey_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: plate_bars plate_bars_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.plate_bars
    ADD CONSTRAINT plate_bars_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: plate_bars plate_bars_inventory_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.plate_bars
    ADD CONSTRAINT plate_bars_inventory_fkey FOREIGN KEY (user_id) REFERENCES public.plate_inventories(user_id) ON DELETE CASCADE;


--
-- Name: plate_bars plate_bars_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.plate_bars
    ADD CONSTRAINT plate_bars_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: plate_inventories plate_inventories_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.plate_inventories
    ADD CONSTRAINT plate_inventories_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id);


--
-- Name: plate_inventories plate_inventories_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.plate_inventories
    ADD CONSTRAINT plate_inventories_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public."user"(id);


--
-- Name: plate_inventories plate_inventories_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.plate_inventories
    ADD CONSTRAINT plate_inventories_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: pregnancies pregnancies_prenatal_medication_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pregnancies
    ADD CONSTRAINT pregnancies_prenatal_medication_id_fkey FOREIGN KEY (prenatal_medication_id) REFERENCES public.medications(id) ON DELETE SET NULL;


--
-- Name: pregnancies pregnancies_supplement_medication_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pregnancies
    ADD CONSTRAINT pregnancies_supplement_medication_id_fkey FOREIGN KEY (supplement_medication_id) REFERENCES public.medications(id) ON DELETE SET NULL;


--
-- Name: pregnancies pregnancies_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pregnancies
    ADD CONSTRAINT pregnancies_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: pregnancy_checklist_state pregnancy_checklist_state_pregnancy_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pregnancy_checklist_state
    ADD CONSTRAINT pregnancy_checklist_state_pregnancy_id_fkey FOREIGN KEY (pregnancy_id) REFERENCES public.pregnancies(id) ON DELETE CASCADE;


--
-- Name: pregnancy_checklist_state pregnancy_checklist_state_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pregnancy_checklist_state
    ADD CONSTRAINT pregnancy_checklist_state_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: pregnancy_contractions pregnancy_contractions_pregnancy_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pregnancy_contractions
    ADD CONSTRAINT pregnancy_contractions_pregnancy_id_fkey FOREIGN KEY (pregnancy_id) REFERENCES public.pregnancies(id) ON DELETE CASCADE;


--
-- Name: pregnancy_contractions pregnancy_contractions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pregnancy_contractions
    ADD CONSTRAINT pregnancy_contractions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: pregnancy_kick_sessions pregnancy_kick_sessions_pregnancy_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pregnancy_kick_sessions
    ADD CONSTRAINT pregnancy_kick_sessions_pregnancy_id_fkey FOREIGN KEY (pregnancy_id) REFERENCES public.pregnancies(id) ON DELETE CASCADE;


--
-- Name: pregnancy_kick_sessions pregnancy_kick_sessions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pregnancy_kick_sessions
    ADD CONSTRAINT pregnancy_kick_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: pregnancy_photos pregnancy_photos_pregnancy_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pregnancy_photos
    ADD CONSTRAINT pregnancy_photos_pregnancy_id_fkey FOREIGN KEY (pregnancy_id) REFERENCES public.pregnancies(id) ON DELETE CASCADE;


--
-- Name: pregnancy_photos pregnancy_photos_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pregnancy_photos
    ADD CONSTRAINT pregnancy_photos_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: profiles profiles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_user_id_fkey FOREIGN KEY (id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: races races_exercise_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.races
    ADD CONSTRAINT races_exercise_entry_id_fkey FOREIGN KEY (exercise_entry_id) REFERENCES public.exercise_entries(id) ON DELETE SET NULL;


--
-- Name: races races_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.races
    ADD CONSTRAINT races_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: recipe_food_mappings recipe_food_mappings_food_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipe_food_mappings
    ADD CONSTRAINT recipe_food_mappings_food_id_fkey FOREIGN KEY (food_id) REFERENCES public.foods(id) ON DELETE CASCADE;


--
-- Name: recipe_food_mappings recipe_food_mappings_provider_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipe_food_mappings
    ADD CONSTRAINT recipe_food_mappings_provider_id_fkey FOREIGN KEY (provider_id) REFERENCES public.external_data_providers(id) ON DELETE CASCADE;


--
-- Name: recipe_food_mappings recipe_food_mappings_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipe_food_mappings
    ADD CONSTRAINT recipe_food_mappings_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: recipe_food_mappings recipe_food_mappings_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipe_food_mappings
    ADD CONSTRAINT recipe_food_mappings_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.food_variants(id) ON DELETE CASCADE;


--
-- Name: recipe_imports recipe_imports_meal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipe_imports
    ADD CONSTRAINT recipe_imports_meal_id_fkey FOREIGN KEY (meal_id) REFERENCES public.meals(id) ON DELETE CASCADE;


--
-- Name: recipe_imports recipe_imports_provider_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipe_imports
    ADD CONSTRAINT recipe_imports_provider_id_fkey FOREIGN KEY (provider_id) REFERENCES public.external_data_providers(id) ON DELETE CASCADE;


--
-- Name: recipe_imports recipe_imports_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipe_imports
    ADD CONSTRAINT recipe_imports_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: recovery_v4_morning_snapshots recovery_v4_morning_snapshots_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recovery_v4_morning_snapshots
    ADD CONSTRAINT recovery_v4_morning_snapshots_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: routes routes_source_exercise_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.routes
    ADD CONSTRAINT routes_source_exercise_entry_id_fkey FOREIGN KEY (source_exercise_entry_id) REFERENCES public.exercise_entries(id) ON DELETE SET NULL;


--
-- Name: routes routes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.routes
    ADD CONSTRAINT routes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: run_goals run_goals_race_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.run_goals
    ADD CONSTRAINT run_goals_race_id_fkey FOREIGN KEY (race_id) REFERENCES public.races(id) ON DELETE SET NULL;


--
-- Name: run_goals run_goals_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.run_goals
    ADD CONSTRAINT run_goals_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: run_programs run_programs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.run_programs
    ADD CONSTRAINT run_programs_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: session session_impersonated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session
    ADD CONSTRAINT session_impersonated_by_fkey FOREIGN KEY (impersonated_by) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: session session_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session
    ADD CONSTRAINT session_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: shoes shoes_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shoes
    ADD CONSTRAINT shoes_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id);


--
-- Name: shoes shoes_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shoes
    ADD CONSTRAINT shoes_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public."user"(id);


--
-- Name: shoes shoes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shoes
    ADD CONSTRAINT shoes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: shopping_list_items shopping_list_items_food_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shopping_list_items
    ADD CONSTRAINT shopping_list_items_food_id_fkey FOREIGN KEY (food_id) REFERENCES public.foods(id) ON DELETE SET NULL;


--
-- Name: shopping_list_items shopping_list_items_meal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shopping_list_items
    ADD CONSTRAINT shopping_list_items_meal_id_fkey FOREIGN KEY (meal_id) REFERENCES public.meals(id) ON DELETE SET NULL;


--
-- Name: shopping_list_items shopping_list_items_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shopping_list_items
    ADD CONSTRAINT shopping_list_items_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: sleep_entries sleep_entries_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sleep_entries
    ADD CONSTRAINT sleep_entries_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: sleep_entries sleep_entries_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sleep_entries
    ADD CONSTRAINT sleep_entries_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: sleep_entries sleep_entries_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sleep_entries
    ADD CONSTRAINT sleep_entries_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: sleep_entry_stages sleep_entry_stages_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sleep_entry_stages
    ADD CONSTRAINT sleep_entry_stages_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: sleep_entry_stages sleep_entry_stages_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sleep_entry_stages
    ADD CONSTRAINT sleep_entry_stages_entry_id_fkey FOREIGN KEY (entry_id) REFERENCES public.sleep_entries(id) ON DELETE CASCADE;


--
-- Name: sleep_entry_stages sleep_entry_stages_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sleep_entry_stages
    ADD CONSTRAINT sleep_entry_stages_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: sleep_entry_stages sleep_entry_stages_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sleep_entry_stages
    ADD CONSTRAINT sleep_entry_stages_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: sleep_need_calculations sleep_need_calculations_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sleep_need_calculations
    ADD CONSTRAINT sleep_need_calculations_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: social_blocks social_blocks_target_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_blocks
    ADD CONSTRAINT social_blocks_target_id_fkey FOREIGN KEY (target_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: social_blocks social_blocks_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_blocks
    ADD CONSTRAINT social_blocks_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: social_comments social_comments_parent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_comments
    ADD CONSTRAINT social_comments_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.social_comments(id) ON DELETE CASCADE;


--
-- Name: social_comments social_comments_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_comments
    ADD CONSTRAINT social_comments_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.social_posts(id) ON DELETE CASCADE;


--
-- Name: social_comments social_comments_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_comments
    ADD CONSTRAINT social_comments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: social_follows social_follows_followee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_follows
    ADD CONSTRAINT social_follows_followee_id_fkey FOREIGN KEY (followee_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: social_follows social_follows_follower_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_follows
    ADD CONSTRAINT social_follows_follower_id_fkey FOREIGN KEY (follower_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: social_likes social_likes_comment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_likes
    ADD CONSTRAINT social_likes_comment_id_fkey FOREIGN KEY (comment_id) REFERENCES public.social_comments(id) ON DELETE CASCADE;


--
-- Name: social_likes social_likes_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_likes
    ADD CONSTRAINT social_likes_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.social_posts(id) ON DELETE CASCADE;


--
-- Name: social_likes social_likes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_likes
    ADD CONSTRAINT social_likes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: social_notifications social_notifications_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_notifications
    ADD CONSTRAINT social_notifications_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: social_notifications social_notifications_comment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_notifications
    ADD CONSTRAINT social_notifications_comment_id_fkey FOREIGN KEY (comment_id) REFERENCES public.social_comments(id) ON DELETE CASCADE;


--
-- Name: social_notifications social_notifications_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_notifications
    ADD CONSTRAINT social_notifications_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.social_posts(id) ON DELETE CASCADE;


--
-- Name: social_notifications social_notifications_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_notifications
    ADD CONSTRAINT social_notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: social_post_attachments social_post_attachments_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_post_attachments
    ADD CONSTRAINT social_post_attachments_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.social_posts(id) ON DELETE CASCADE;


--
-- Name: social_post_photos social_post_photos_attachment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_post_photos
    ADD CONSTRAINT social_post_photos_attachment_id_fkey FOREIGN KEY (attachment_id) REFERENCES public.social_post_attachments(id) ON DELETE CASCADE;


--
-- Name: social_post_photos social_post_photos_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_post_photos
    ADD CONSTRAINT social_post_photos_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.social_posts(id) ON DELETE CASCADE;


--
-- Name: social_posts social_posts_repost_of_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_posts
    ADD CONSTRAINT social_posts_repost_of_fkey FOREIGN KEY (repost_of) REFERENCES public.social_posts(id) ON DELETE SET NULL;


--
-- Name: social_posts social_posts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_posts
    ADD CONSTRAINT social_posts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: social_profiles social_profiles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_profiles
    ADD CONSTRAINT social_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: social_reports social_reports_comment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_reports
    ADD CONSTRAINT social_reports_comment_id_fkey FOREIGN KEY (comment_id) REFERENCES public.social_comments(id) ON DELETE SET NULL;


--
-- Name: social_reports social_reports_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_reports
    ADD CONSTRAINT social_reports_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.social_posts(id) ON DELETE SET NULL;


--
-- Name: social_reports social_reports_reporter_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_reports
    ADD CONSTRAINT social_reports_reporter_id_fkey FOREIGN KEY (reporter_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: social_reports social_reports_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_reports
    ADD CONSTRAINT social_reports_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: social_reports social_reports_target_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_reports
    ADD CONSTRAINT social_reports_target_user_id_fkey FOREIGN KEY (target_user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: social_saves social_saves_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_saves
    ADD CONSTRAINT social_saves_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.social_posts(id) ON DELETE CASCADE;


--
-- Name: social_saves social_saves_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_saves
    ADD CONSTRAINT social_saves_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: sparky_chat_history sparky_chat_history_chat_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sparky_chat_history
    ADD CONSTRAINT sparky_chat_history_chat_fkey FOREIGN KEY (chat_id, user_id) REFERENCES public.sparky_chats(id, user_id) ON DELETE CASCADE;


--
-- Name: sparky_chat_history sparky_chat_history_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sparky_chat_history
    ADD CONSTRAINT sparky_chat_history_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: sparky_chats sparky_chats_account_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sparky_chats
    ADD CONSTRAINT sparky_chats_account_user_id_fkey FOREIGN KEY (account_user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: sparky_chats sparky_chats_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sparky_chats
    ADD CONSTRAINT sparky_chats_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: sso_provider sso_provider_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sso_provider
    ADD CONSTRAINT sso_provider_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: symptom_entries symptom_entries_medication_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.symptom_entries
    ADD CONSTRAINT symptom_entries_medication_id_fkey FOREIGN KEY (medication_id) REFERENCES public.medications(id) ON DELETE SET NULL;


--
-- Name: symptom_entries symptom_entries_symptom_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.symptom_entries
    ADD CONSTRAINT symptom_entries_symptom_id_fkey FOREIGN KEY (symptom_id) REFERENCES public.user_custom_symptoms(id) ON DELETE SET NULL;


--
-- Name: symptom_entries symptom_entries_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.symptom_entries
    ADD CONSTRAINT symptom_entries_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: symptom_entry_photos symptom_entry_photos_symptom_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.symptom_entry_photos
    ADD CONSTRAINT symptom_entry_photos_symptom_entry_id_fkey FOREIGN KEY (symptom_entry_id) REFERENCES public.symptom_entries(id) ON DELETE CASCADE;


--
-- Name: symptom_entry_photos symptom_entry_photos_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.symptom_entry_photos
    ADD CONSTRAINT symptom_entry_photos_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: symptom_entry_treatments symptom_entry_treatments_medication_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.symptom_entry_treatments
    ADD CONSTRAINT symptom_entry_treatments_medication_entry_id_fkey FOREIGN KEY (medication_entry_id) REFERENCES public.medication_entries(id) ON DELETE SET NULL;


--
-- Name: symptom_entry_treatments symptom_entry_treatments_medication_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.symptom_entry_treatments
    ADD CONSTRAINT symptom_entry_treatments_medication_id_fkey FOREIGN KEY (medication_id) REFERENCES public.medications(id) ON DELETE SET NULL;


--
-- Name: symptom_entry_treatments symptom_entry_treatments_symptom_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.symptom_entry_treatments
    ADD CONSTRAINT symptom_entry_treatments_symptom_entry_id_fkey FOREIGN KEY (symptom_entry_id) REFERENCES public.symptom_entries(id) ON DELETE CASCADE;


--
-- Name: symptom_entry_treatments symptom_entry_treatments_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.symptom_entry_treatments
    ADD CONSTRAINT symptom_entry_treatments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: symptom_free_days symptom_free_days_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.symptom_free_days
    ADD CONSTRAINT symptom_free_days_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: training_blocks training_blocks_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.training_blocks
    ADD CONSTRAINT training_blocks_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: training_breaks training_breaks_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.training_breaks
    ADD CONSTRAINT training_breaks_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: two_factor two_factor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.two_factor
    ADD CONSTRAINT two_factor_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: user_allergen_preferences user_allergen_preferences_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_allergen_preferences
    ADD CONSTRAINT user_allergen_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: user_badges user_badges_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_badges
    ADD CONSTRAINT user_badges_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: user_calorie_rule_history user_calorie_rule_history_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_calorie_rule_history
    ADD CONSTRAINT user_calorie_rule_history_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: user_coaches user_coaches_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_coaches
    ADD CONSTRAINT user_coaches_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: user_custom_moods user_custom_moods_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_custom_moods
    ADD CONSTRAINT user_custom_moods_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: user_custom_nutrients user_custom_nutrients_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_custom_nutrients
    ADD CONSTRAINT user_custom_nutrients_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: user_custom_symptoms user_custom_symptoms_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_custom_symptoms
    ADD CONSTRAINT user_custom_symptoms_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: user_cycle_display_preferences user_cycle_display_preferences_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_cycle_display_preferences
    ADD CONSTRAINT user_cycle_display_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: user_dashboard_layouts user_dashboard_layouts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_dashboard_layouts
    ADD CONSTRAINT user_dashboard_layouts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: user_fasting_preferences user_fasting_preferences_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_fasting_preferences
    ADD CONSTRAINT user_fasting_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: user_goals user_goals_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_goals
    ADD CONSTRAINT user_goals_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: user_ignored_updates user_ignored_updates_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_ignored_updates
    ADD CONSTRAINT user_ignored_updates_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: user_meal_visibilities user_meal_visibilities_meal_type_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_meal_visibilities
    ADD CONSTRAINT user_meal_visibilities_meal_type_id_fkey FOREIGN KEY (meal_type_id) REFERENCES public.meal_types(id) ON DELETE CASCADE;


--
-- Name: user_meal_visibilities user_meal_visibilities_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_meal_visibilities
    ADD CONSTRAINT user_meal_visibilities_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: user_medication_display_preferences user_medication_display_preferences_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_medication_display_preferences
    ADD CONSTRAINT user_medication_display_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: user_mood_display_preferences user_mood_display_preferences_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_mood_display_preferences
    ADD CONSTRAINT user_mood_display_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: user_nutrient_display_preferences user_nutrient_display_preferences_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_nutrient_display_preferences
    ADD CONSTRAINT user_nutrient_display_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: user_nutrient_goal_preferences user_nutrient_goal_preferences_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_nutrient_goal_preferences
    ADD CONSTRAINT user_nutrient_goal_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: user_oidc_links user_oidc_links_oidc_provider_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_oidc_links
    ADD CONSTRAINT user_oidc_links_oidc_provider_id_fkey FOREIGN KEY (oidc_provider_id) REFERENCES public.oidc_providers(id) ON DELETE CASCADE;


--
-- Name: user_oidc_links user_oidc_links_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_oidc_links
    ADD CONSTRAINT user_oidc_links_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: user_preferences user_preferences_active_ai_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_preferences
    ADD CONSTRAINT user_preferences_active_ai_service_id_fkey FOREIGN KEY (active_ai_service_id) REFERENCES public.ai_service_settings(id) ON DELETE SET NULL;


--
-- Name: user_preferences user_preferences_active_vision_ai_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_preferences
    ADD CONSTRAINT user_preferences_active_vision_ai_service_id_fkey FOREIGN KEY (active_vision_ai_service_id) REFERENCES public.ai_service_settings(id) ON DELETE SET NULL;


--
-- Name: user_preferences user_preferences_active_voice_ai_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_preferences
    ADD CONSTRAINT user_preferences_active_voice_ai_service_id_fkey FOREIGN KEY (active_voice_ai_service_id) REFERENCES public.ai_service_settings(id) ON DELETE SET NULL;


--
-- Name: user_preferences user_preferences_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_preferences
    ADD CONSTRAINT user_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: user_symptom_options user_symptom_options_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_symptom_options
    ADD CONSTRAINT user_symptom_options_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: user_water_containers user_water_containers_linked_food_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_water_containers
    ADD CONSTRAINT user_water_containers_linked_food_id_fkey FOREIGN KEY (linked_food_id) REFERENCES public.foods(id) ON DELETE SET NULL;


--
-- Name: user_water_containers user_water_containers_linked_meal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_water_containers
    ADD CONSTRAINT user_water_containers_linked_meal_id_fkey FOREIGN KEY (linked_meal_id) REFERENCES public.meals(id) ON DELETE SET NULL;


--
-- Name: user_water_containers user_water_containers_linked_meal_type_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_water_containers
    ADD CONSTRAINT user_water_containers_linked_meal_type_id_fkey FOREIGN KEY (linked_meal_type_id) REFERENCES public.meal_types(id) ON DELETE SET NULL;


--
-- Name: user_water_containers user_water_containers_linked_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_water_containers
    ADD CONSTRAINT user_water_containers_linked_variant_id_fkey FOREIGN KEY (linked_variant_id) REFERENCES public.food_variants(id) ON DELETE SET NULL;


--
-- Name: user_water_containers user_water_containers_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_water_containers
    ADD CONSTRAINT user_water_containers_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: user_webhooks user_webhooks_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_webhooks
    ADD CONSTRAINT user_webhooks_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: vitals_entries vitals_entries_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vitals_entries
    ADD CONSTRAINT vitals_entries_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: water_intake water_intake_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.water_intake
    ADD CONSTRAINT water_intake_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: water_intake_entries water_intake_entries_container_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.water_intake_entries
    ADD CONSTRAINT water_intake_entries_container_id_fkey FOREIGN KEY (container_id) REFERENCES public.user_water_containers(id) ON DELETE SET NULL;


--
-- Name: water_intake_entries water_intake_entries_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.water_intake_entries
    ADD CONSTRAINT water_intake_entries_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: water_intake_entries water_intake_entries_food_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.water_intake_entries
    ADD CONSTRAINT water_intake_entries_food_entry_id_fkey FOREIGN KEY (food_entry_id) REFERENCES public.food_entries(id) ON DELETE CASCADE;


--
-- Name: water_intake_entries water_intake_entries_food_entry_meal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.water_intake_entries
    ADD CONSTRAINT water_intake_entries_food_entry_meal_id_fkey FOREIGN KEY (food_entry_meal_id) REFERENCES public.food_entry_meals(id) ON DELETE CASCADE;


--
-- Name: water_intake_entries water_intake_entries_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.water_intake_entries
    ADD CONSTRAINT water_intake_entries_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: water_intake water_intake_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.water_intake
    ADD CONSTRAINT water_intake_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: water_intake water_intake_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.water_intake
    ADD CONSTRAINT water_intake_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: weekly_goal_plans weekly_goal_plans_friday_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.weekly_goal_plans
    ADD CONSTRAINT weekly_goal_plans_friday_fkey FOREIGN KEY (friday_preset_id) REFERENCES public.goal_presets(id) ON DELETE SET NULL;


--
-- Name: weekly_goal_plans weekly_goal_plans_monday_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.weekly_goal_plans
    ADD CONSTRAINT weekly_goal_plans_monday_fkey FOREIGN KEY (monday_preset_id) REFERENCES public.goal_presets(id) ON DELETE SET NULL;


--
-- Name: weekly_goal_plans weekly_goal_plans_saturday_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.weekly_goal_plans
    ADD CONSTRAINT weekly_goal_plans_saturday_fkey FOREIGN KEY (saturday_preset_id) REFERENCES public.goal_presets(id) ON DELETE SET NULL;


--
-- Name: weekly_goal_plans weekly_goal_plans_sunday_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.weekly_goal_plans
    ADD CONSTRAINT weekly_goal_plans_sunday_fkey FOREIGN KEY (sunday_preset_id) REFERENCES public.goal_presets(id) ON DELETE SET NULL;


--
-- Name: weekly_goal_plans weekly_goal_plans_thursday_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.weekly_goal_plans
    ADD CONSTRAINT weekly_goal_plans_thursday_fkey FOREIGN KEY (thursday_preset_id) REFERENCES public.goal_presets(id) ON DELETE SET NULL;


--
-- Name: weekly_goal_plans weekly_goal_plans_tuesday_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.weekly_goal_plans
    ADD CONSTRAINT weekly_goal_plans_tuesday_fkey FOREIGN KEY (tuesday_preset_id) REFERENCES public.goal_presets(id) ON DELETE SET NULL;


--
-- Name: weekly_goal_plans weekly_goal_plans_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.weekly_goal_plans
    ADD CONSTRAINT weekly_goal_plans_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: weekly_goal_plans weekly_goal_plans_wednesday_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.weekly_goal_plans
    ADD CONSTRAINT weekly_goal_plans_wednesday_fkey FOREIGN KEY (wednesday_preset_id) REFERENCES public.goal_presets(id) ON DELETE SET NULL;


--
-- Name: workout_feedback workout_feedback_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_feedback
    ADD CONSTRAINT workout_feedback_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: workout_feedback workout_feedback_exercise_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_feedback
    ADD CONSTRAINT workout_feedback_exercise_entry_id_fkey FOREIGN KEY (exercise_entry_id) REFERENCES public.exercise_entries(id) ON DELETE CASCADE;


--
-- Name: workout_feedback workout_feedback_exercise_preset_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_feedback
    ADD CONSTRAINT workout_feedback_exercise_preset_entry_id_fkey FOREIGN KEY (exercise_preset_entry_id) REFERENCES public.exercise_preset_entries(id) ON DELETE CASCADE;


--
-- Name: workout_feedback workout_feedback_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_feedback
    ADD CONSTRAINT workout_feedback_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: workout_feedback workout_feedback_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_feedback
    ADD CONSTRAINT workout_feedback_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: workout_link_memories workout_link_memories_surviving_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_link_memories
    ADD CONSTRAINT workout_link_memories_surviving_entry_id_fkey FOREIGN KEY (surviving_entry_id) REFERENCES public.exercise_entries(id) ON DELETE CASCADE;


--
-- Name: workout_link_memories workout_link_memories_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_link_memories
    ADD CONSTRAINT workout_link_memories_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: workout_plan_assignment_sets workout_plan_assignment_sets_assignment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_plan_assignment_sets
    ADD CONSTRAINT workout_plan_assignment_sets_assignment_id_fkey FOREIGN KEY (assignment_id) REFERENCES public.workout_plan_template_assignments(id) ON DELETE CASCADE;


--
-- Name: workout_plan_template_assignments workout_plan_template_assignments_exercise_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_plan_template_assignments
    ADD CONSTRAINT workout_plan_template_assignments_exercise_id_fkey FOREIGN KEY (exercise_id) REFERENCES public.exercises(id) ON DELETE CASCADE;


--
-- Name: workout_plan_template_assignments workout_plan_template_assignments_template_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_plan_template_assignments
    ADD CONSTRAINT workout_plan_template_assignments_template_id_fkey FOREIGN KEY (template_id) REFERENCES public.workout_plan_templates(id) ON DELETE CASCADE;


--
-- Name: workout_plan_template_assignments workout_plan_template_assignments_workout_preset_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_plan_template_assignments
    ADD CONSTRAINT workout_plan_template_assignments_workout_preset_id_fkey FOREIGN KEY (workout_preset_id) REFERENCES public.workout_presets(id) ON DELETE CASCADE;


--
-- Name: workout_plan_templates workout_plan_templates_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_plan_templates
    ADD CONSTRAINT workout_plan_templates_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: workout_preset_exercise_sets workout_preset_exercise_sets_workout_preset_exercise_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_preset_exercise_sets
    ADD CONSTRAINT workout_preset_exercise_sets_workout_preset_exercise_id_fkey FOREIGN KEY (workout_preset_exercise_id) REFERENCES public.workout_preset_exercises(id) ON DELETE CASCADE;


--
-- Name: workout_preset_exercises workout_preset_exercises_exercise_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_preset_exercises
    ADD CONSTRAINT workout_preset_exercises_exercise_id_fkey FOREIGN KEY (exercise_id) REFERENCES public.exercises(id) ON DELETE CASCADE;


--
-- Name: workout_preset_exercises workout_preset_exercises_machine_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_preset_exercises
    ADD CONSTRAINT workout_preset_exercises_machine_id_fkey FOREIGN KEY (machine_id) REFERENCES public.gym_machines(id) ON DELETE SET NULL;


--
-- Name: workout_preset_exercises workout_preset_exercises_workout_preset_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_preset_exercises
    ADD CONSTRAINT workout_preset_exercises_workout_preset_id_fkey FOREIGN KEY (workout_preset_id) REFERENCES public.workout_presets(id) ON DELETE CASCADE;


--
-- Name: workout_presets workout_presets_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workout_presets
    ADD CONSTRAINT workout_presets_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: xp_bests xp_bests_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.xp_bests
    ADD CONSTRAINT xp_bests_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: xp_daily xp_daily_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.xp_daily
    ADD CONSTRAINT xp_daily_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: xp_leaderboard_members xp_leaderboard_members_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.xp_leaderboard_members
    ADD CONSTRAINT xp_leaderboard_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: xp_profile xp_profile_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.xp_profile
    ADD CONSTRAINT xp_profile_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: xp_weekly xp_weekly_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.xp_weekly
    ADD CONSTRAINT xp_weekly_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: bulk_imports bulk_imports_user_id_fkey; Type: FK CONSTRAINT; Schema: system; Owner: -
--

ALTER TABLE ONLY system.bulk_imports
    ADD CONSTRAINT bulk_imports_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: food_catalog_items food_catalog_items_source_key_fkey; Type: FK CONSTRAINT; Schema: system; Owner: -
--

ALTER TABLE ONLY system.food_catalog_items
    ADD CONSTRAINT food_catalog_items_source_key_fkey FOREIGN KEY (source_key) REFERENCES system.food_catalog_sources(source_key) ON DELETE CASCADE;


--
-- Name: account_invites; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.account_invites ENABLE ROW LEVEL SECURITY;

--
-- Name: account_recovery_codes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.account_recovery_codes ENABLE ROW LEVEL SECURITY;

--
-- Name: account_recovery_contacts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.account_recovery_contacts ENABLE ROW LEVEL SECURITY;

--
-- Name: account_recovery_requests; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.account_recovery_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: account_security_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.account_security_events ENABLE ROW LEVEL SECURITY;

--
-- Name: action_tags; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.action_tags ENABLE ROW LEVEL SECURITY;

--
-- Name: admin_activity_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.admin_activity_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: admin_activity_logs admin_only_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY admin_only_insert ON public.admin_activity_logs FOR INSERT WITH CHECK (((admin_user_id = public.current_user_id()) AND public.is_admin()));


--
-- Name: custom_food_source_config admin_only_modify; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY admin_only_modify ON public.custom_food_source_config USING (public.is_admin()) WITH CHECK (public.is_admin());


--
-- Name: account_invites admin_only_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY admin_only_select ON public.account_invites FOR SELECT USING (public.is_admin());


--
-- Name: admin_activity_logs admin_only_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY admin_only_select ON public.admin_activity_logs FOR SELECT USING (((admin_user_id = public.current_user_id()) OR public.is_admin()));


--
-- Name: custom_food_source_config admin_only_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY admin_only_select ON public.custom_food_source_config FOR SELECT USING (public.is_admin());


--
-- Name: ai_service_settings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ai_service_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: ai_service_settings ai_service_settings_delete_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ai_service_settings_delete_policy ON public.ai_service_settings FOR DELETE USING ((((is_public = false) AND (user_id = public.authenticated_user_id())) OR ((is_public = true) AND public.is_admin())));


--
-- Name: ai_service_settings ai_service_settings_insert_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ai_service_settings_insert_policy ON public.ai_service_settings FOR INSERT WITH CHECK ((((is_public = false) AND (user_id = public.authenticated_user_id())) OR ((is_public = true) AND public.is_admin())));


--
-- Name: ai_service_settings ai_service_settings_select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ai_service_settings_select_policy ON public.ai_service_settings FOR SELECT USING ((((is_public = true) AND (public.authenticated_user_id() IS NOT NULL)) OR ((is_public = false) AND (user_id = public.authenticated_user_id()))));


--
-- Name: ai_service_settings ai_service_settings_update_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ai_service_settings_update_policy ON public.ai_service_settings FOR UPDATE USING ((((is_public = false) AND (user_id = public.authenticated_user_id())) OR ((is_public = true) AND public.is_admin()))) WITH CHECK ((((is_public = false) AND (user_id = public.authenticated_user_id())) OR ((is_public = true) AND public.is_admin())));


--
-- Name: api_key; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.api_key ENABLE ROW LEVEL SECURITY;

--
-- Name: award_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.award_events ENABLE ROW LEVEL SECURITY;

--
-- Name: bike_components; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.bike_components ENABLE ROW LEVEL SECURITY;

--
-- Name: bikes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.bikes ENABLE ROW LEVEL SECURITY;

--
-- Name: bowel_movements; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.bowel_movements ENABLE ROW LEVEL SECURITY;

--
-- Name: bowel_no_movement_days; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.bowel_no_movement_days ENABLE ROW LEVEL SECURITY;

--
-- Name: breathing_patterns; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.breathing_patterns ENABLE ROW LEVEL SECURITY;

--
-- Name: challenge_activity_cards; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.challenge_activity_cards ENABLE ROW LEVEL SECURITY;

--
-- Name: challenge_daily_scores; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.challenge_daily_scores ENABLE ROW LEVEL SECURITY;

--
-- Name: challenge_members; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.challenge_members ENABLE ROW LEVEL SECURITY;

--
-- Name: challenge_results; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.challenge_results ENABLE ROW LEVEL SECURITY;

--
-- Name: challenge_rule_changes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.challenge_rule_changes ENABLE ROW LEVEL SECURITY;

--
-- Name: challenge_score_queue; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.challenge_score_queue ENABLE ROW LEVEL SECURITY;

--
-- Name: challenges; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.challenges ENABLE ROW LEVEL SECURITY;

--
-- Name: check_in_measurement_sources; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.check_in_measurement_sources ENABLE ROW LEVEL SECURITY;

--
-- Name: check_in_measurements; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.check_in_measurements ENABLE ROW LEVEL SECURITY;

--
-- Name: check_in_photos; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.check_in_photos ENABLE ROW LEVEL SECURITY;

--
-- Name: child_account_parents; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.child_account_parents ENABLE ROW LEVEL SECURITY;

--
-- Name: child_accounts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.child_accounts ENABLE ROW LEVEL SECURITY;

--
-- Name: coach_nudges; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.coach_nudges ENABLE ROW LEVEL SECURITY;

--
-- Name: coach_profile; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.coach_profile ENABLE ROW LEVEL SECURITY;

--
-- Name: custom_categories; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.custom_categories ENABLE ROW LEVEL SECURITY;

--
-- Name: custom_food_source_config; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.custom_food_source_config ENABLE ROW LEVEL SECURITY;

--
-- Name: custom_measurements; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.custom_measurements ENABLE ROW LEVEL SECURITY;

--
-- Name: custom_reports; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.custom_reports ENABLE ROW LEVEL SECURITY;

--
-- Name: custom_run_programs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.custom_run_programs ENABLE ROW LEVEL SECURITY;

--
-- Name: cycle_daily_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cycle_daily_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: cycle_settings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cycle_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: cycle_test_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cycle_test_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: cycles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cycles ENABLE ROW LEVEL SECURITY;

--
-- Name: daily_completeness_status; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.daily_completeness_status ENABLE ROW LEVEL SECURITY;

--
-- Name: daily_health_metrics; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.daily_health_metrics ENABLE ROW LEVEL SECURITY;

--
-- Name: daily_sleep_need; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.daily_sleep_need ENABLE ROW LEVEL SECURITY;

--
-- Name: daily_walking_loads; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.daily_walking_loads ENABLE ROW LEVEL SECURITY;

--
-- Name: day_classification_cache; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.day_classification_cache ENABLE ROW LEVEL SECURITY;

--
-- Name: external_data_providers delete_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY delete_policy ON public.external_data_providers FOR DELETE USING ((((is_public = false) AND (user_id = public.authenticated_user_id())) OR ((is_public = true) AND public.is_admin())));


--
-- Name: family_access delete_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY delete_policy ON public.family_access FOR DELETE USING (((public.authenticated_user_id() = owner_user_id) AND (NOT is_parent_link)));


--
-- Name: food_entries delete_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY delete_policy ON public.food_entries FOR DELETE USING (public.has_diary_access(user_id));


--
-- Name: social_comments delete_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY delete_policy ON public.social_comments FOR DELETE USING (((user_id = public.authenticated_user_id()) OR public.social_owns_post(post_id)));


--
-- Name: social_follows delete_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY delete_policy ON public.social_follows FOR DELETE USING (((public.authenticated_user_id() = follower_id) OR (public.authenticated_user_id() = followee_id)));


--
-- Name: social_likes delete_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY delete_policy ON public.social_likes FOR DELETE USING ((user_id = public.authenticated_user_id()));


--
-- Name: social_notifications delete_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY delete_policy ON public.social_notifications FOR DELETE USING (((public.authenticated_user_id() = user_id) OR (public.authenticated_user_id() = actor_id)));


--
-- Name: social_posts delete_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY delete_policy ON public.social_posts FOR DELETE USING ((user_id = public.authenticated_user_id()));


--
-- Name: social_profiles delete_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY delete_policy ON public.social_profiles FOR DELETE USING ((user_id = public.authenticated_user_id()));


--
-- Name: challenge_score_queue deny_all_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY deny_all_policy ON public.challenge_score_queue USING (false) WITH CHECK (false);


--
-- Name: jwks deny_all_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY deny_all_policy ON public.jwks USING (false) WITH CHECK (false);


--
-- Name: oauth_access_token deny_all_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY deny_all_policy ON public.oauth_access_token USING (false) WITH CHECK (false);


--
-- Name: oauth_authorization_revocation deny_all_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY deny_all_policy ON public.oauth_authorization_revocation USING (false) WITH CHECK (false);


--
-- Name: oauth_client deny_all_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY deny_all_policy ON public.oauth_client USING (false) WITH CHECK (false);


--
-- Name: oauth_client_assertion deny_all_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY deny_all_policy ON public.oauth_client_assertion USING (false) WITH CHECK (false);


--
-- Name: oauth_client_resource deny_all_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY deny_all_policy ON public.oauth_client_resource USING (false) WITH CHECK (false);


--
-- Name: oauth_consent deny_all_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY deny_all_policy ON public.oauth_consent USING (false) WITH CHECK (false);


--
-- Name: oauth_refresh_token deny_all_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY deny_all_policy ON public.oauth_refresh_token USING (false) WITH CHECK (false);


--
-- Name: oauth_resource deny_all_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY deny_all_policy ON public.oauth_resource USING (false) WITH CHECK (false);


--
-- Name: openfoodfacts_product_read_rate_limit deny_all_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY deny_all_policy ON public.openfoodfacts_product_read_rate_limit USING (false) WITH CHECK (false);


--
-- Name: passkey_registration_tickets deny_all_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY deny_all_policy ON public.passkey_registration_tickets USING (false) WITH CHECK (false);


--
-- Name: rate_limit deny_all_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY deny_all_policy ON public.rate_limit USING (false) WITH CHECK (false);


--
-- Name: xp_score_queue deny_all_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY deny_all_policy ON public.xp_score_queue USING (false) WITH CHECK (false);


--
-- Name: exercise_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.exercise_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: exercise_entry_activity_details; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.exercise_entry_activity_details ENABLE ROW LEVEL SECURITY;

--
-- Name: exercise_entry_distance_series; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.exercise_entry_distance_series ENABLE ROW LEVEL SECURITY;

--
-- Name: exercise_entry_edits; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.exercise_entry_edits ENABLE ROW LEVEL SECURITY;

--
-- Name: exercise_entry_gps_points; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.exercise_entry_gps_points ENABLE ROW LEVEL SECURITY;

--
-- Name: exercise_entry_hr_zones; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.exercise_entry_hr_zones ENABLE ROW LEVEL SECURITY;

--
-- Name: exercise_entry_laps; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.exercise_entry_laps ENABLE ROW LEVEL SECURITY;

--
-- Name: exercise_entry_map_lines; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.exercise_entry_map_lines ENABLE ROW LEVEL SECURITY;

--
-- Name: exercise_entry_sets; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.exercise_entry_sets ENABLE ROW LEVEL SECURITY;

--
-- Name: exercise_equipment_links; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.exercise_equipment_links ENABLE ROW LEVEL SECURITY;

--
-- Name: exercise_movement_guides; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.exercise_movement_guides ENABLE ROW LEVEL SECURITY;

--
-- Name: exercise_preset_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.exercise_preset_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: exercises; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.exercises ENABLE ROW LEVEL SECURITY;

--
-- Name: external_data_providers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.external_data_providers ENABLE ROW LEVEL SECURITY;

--
-- Name: family_access; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.family_access ENABLE ROW LEVEL SECURITY;

--
-- Name: fasting_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.fasting_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: fitness_tests; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.fitness_tests ENABLE ROW LEVEL SECURITY;

--
-- Name: food_assistant_operations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.food_assistant_operations ENABLE ROW LEVEL SECURITY;

--
-- Name: food_assistant_preferences; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.food_assistant_preferences ENABLE ROW LEVEL SECURITY;

--
-- Name: food_assistant_tasks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.food_assistant_tasks ENABLE ROW LEVEL SECURITY;

--
-- Name: food_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.food_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: food_entry_meals; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.food_entry_meals ENABLE ROW LEVEL SECURITY;

--
-- Name: food_favorites; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.food_favorites ENABLE ROW LEVEL SECURITY;

--
-- Name: food_source_sync_job_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.food_source_sync_job_items ENABLE ROW LEVEL SECURITY;

--
-- Name: food_source_sync_jobs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.food_source_sync_jobs ENABLE ROW LEVEL SECURITY;

--
-- Name: food_variants; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.food_variants ENABLE ROW LEVEL SECURITY;

--
-- Name: foods; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.foods ENABLE ROW LEVEL SECURITY;

--
-- Name: garmin_exercise_links; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.garmin_exercise_links ENABLE ROW LEVEL SECURITY;

--
-- Name: garmin_water_pushes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.garmin_water_pushes ENABLE ROW LEVEL SECURITY;

--
-- Name: garmin_weight_pushes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.garmin_weight_pushes ENABLE ROW LEVEL SECURITY;

--
-- Name: goal_presets; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.goal_presets ENABLE ROW LEVEL SECURITY;

--
-- Name: gym_machines; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.gym_machines ENABLE ROW LEVEL SECURITY;

--
-- Name: health_appointments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.health_appointments ENABLE ROW LEVEL SECURITY;

--
-- Name: health_metric_samples; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.health_metric_samples ENABLE ROW LEVEL SECURITY;

--
-- Name: immunizations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.immunizations ENABLE ROW LEVEL SECURITY;

--
-- Name: injection_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.injection_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: injuries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.injuries ENABLE ROW LEVEL SECURITY;

--
-- Name: injury_checkins; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.injury_checkins ENABLE ROW LEVEL SECURITY;

--
-- Name: external_data_providers insert_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY insert_policy ON public.external_data_providers FOR INSERT WITH CHECK ((((is_public = false) AND (user_id = public.authenticated_user_id())) OR ((is_public = true) AND public.is_admin())));


--
-- Name: family_access insert_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY insert_policy ON public.family_access FOR INSERT WITH CHECK (((public.authenticated_user_id() = owner_user_id) AND (NOT is_parent_link) AND (NOT public.is_restricted_child(owner_user_id))));


--
-- Name: food_entries insert_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY insert_policy ON public.food_entries FOR INSERT WITH CHECK ((public.has_diary_access(user_id) AND (((food_id IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM public.foods f
  WHERE (f.id = food_entries.food_id)))) OR ((meal_id IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM public.meals m
  WHERE (m.id = food_entries.meal_id)))) OR ((food_id IS NULL) AND (meal_id IS NULL) AND (variant_id IS NULL)))));


--
-- Name: measurement_sources_seen insert_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY insert_policy ON public.measurement_sources_seen FOR INSERT WITH CHECK ((public.has_diary_access(user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text)));


--
-- Name: social_comments insert_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY insert_policy ON public.social_comments FOR INSERT WITH CHECK (((user_id = public.authenticated_user_id()) AND public.social_is_member(user_id) AND public.can_view_social_post(post_id)));


--
-- Name: social_follows insert_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY insert_policy ON public.social_follows FOR INSERT WITH CHECK (((follower_id = public.authenticated_user_id()) AND public.social_is_member(follower_id) AND public.social_is_member(followee_id) AND (NOT public.social_is_blocked(followee_id)) AND (NOT public.social_is_child(follower_id)) AND (NOT public.social_is_child(followee_id)) AND ((status = 'pending'::text) OR public.social_allows_open_follow(followee_id))));


--
-- Name: social_likes insert_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY insert_policy ON public.social_likes FOR INSERT WITH CHECK (((user_id = public.authenticated_user_id()) AND public.social_is_member(user_id) AND public.can_view_social_post(post_id)));


--
-- Name: social_notifications insert_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY insert_policy ON public.social_notifications FOR INSERT WITH CHECK (((actor_id = public.authenticated_user_id()) AND (user_id <> actor_id) AND (NOT public.social_is_blocked(user_id))));


--
-- Name: social_posts insert_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY insert_policy ON public.social_posts FOR INSERT WITH CHECK (((user_id = public.authenticated_user_id()) AND public.social_is_member(user_id) AND ((audience = ANY (ARRAY['family'::text, 'private'::text])) OR (NOT public.social_is_child(user_id))) AND ((repost_of IS NULL) OR public.can_repost_social_post(repost_of))));


--
-- Name: social_profiles insert_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY insert_policy ON public.social_profiles FOR INSERT WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: social_reports insert_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY insert_policy ON public.social_reports FOR INSERT WITH CHECK (((reporter_id = public.authenticated_user_id()) AND (status = 'open'::text)));


--
-- Name: intervals_nutrition_pushes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.intervals_nutrition_pushes ENABLE ROW LEVEL SECURITY;

--
-- Name: journal_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.journal_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: journal_entry_photos; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.journal_entry_photos ENABLE ROW LEVEL SECURITY;

--
-- Name: journal_user_settings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.journal_user_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: jwks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.jwks ENABLE ROW LEVEL SECURITY;

--
-- Name: lab_marker_aliases; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.lab_marker_aliases ENABLE ROW LEVEL SECURITY;

--
-- Name: lab_marker_names; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.lab_marker_names ENABLE ROW LEVEL SECURITY;

--
-- Name: lab_markers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.lab_markers ENABLE ROW LEVEL SECURITY;

--
-- Name: lab_report_scan_jobs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.lab_report_scan_jobs ENABLE ROW LEVEL SECURITY;

--
-- Name: lab_reports; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.lab_reports ENABLE ROW LEVEL SECURITY;

--
-- Name: lab_results; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.lab_results ENABLE ROW LEVEL SECURITY;

--
-- Name: meal_copy_operations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.meal_copy_operations ENABLE ROW LEVEL SECURITY;

--
-- Name: meal_foods; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.meal_foods ENABLE ROW LEVEL SECURITY;

--
-- Name: meal_plan_template_assignments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.meal_plan_template_assignments ENABLE ROW LEVEL SECURITY;

--
-- Name: meal_plan_templates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.meal_plan_templates ENABLE ROW LEVEL SECURITY;

--
-- Name: meal_plans; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.meal_plans ENABLE ROW LEVEL SECURITY;

--
-- Name: meal_share_links; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.meal_share_links ENABLE ROW LEVEL SECURITY;

--
-- Name: meal_share_redemptions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.meal_share_redemptions ENABLE ROW LEVEL SECURITY;

--
-- Name: meal_types; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.meal_types ENABLE ROW LEVEL SECURITY;

--
-- Name: meals; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.meals ENABLE ROW LEVEL SECURITY;

--
-- Name: measurement_sources_seen; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.measurement_sources_seen ENABLE ROW LEVEL SECURITY;

--
-- Name: medication_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.medication_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: medication_pens; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.medication_pens ENABLE ROW LEVEL SECURITY;

--
-- Name: medication_schedules; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.medication_schedules ENABLE ROW LEVEL SECURITY;

--
-- Name: medication_titration_steps; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.medication_titration_steps ENABLE ROW LEVEL SECURITY;

--
-- Name: medications; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.medications ENABLE ROW LEVEL SECURITY;

--
-- Name: mindfulness_sessions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.mindfulness_sessions ENABLE ROW LEVEL SECURITY;

--
-- Name: bike_components modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.bike_components USING (public.has_diary_access(user_id)) WITH CHECK (public.has_diary_access(user_id));


--
-- Name: bikes modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.bikes USING (public.has_diary_access(user_id)) WITH CHECK (public.has_diary_access(user_id));


--
-- Name: bowel_movements modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.bowel_movements USING (public.has_symptom_access(user_id)) WITH CHECK (public.has_symptom_access(user_id));


--
-- Name: bowel_no_movement_days modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.bowel_no_movement_days USING (public.has_symptom_access(user_id)) WITH CHECK (public.has_symptom_access(user_id));


--
-- Name: breathing_patterns modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.breathing_patterns USING (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text))) WITH CHECK (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text)));


--
-- Name: check_in_measurement_sources modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.check_in_measurement_sources USING (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text))) WITH CHECK (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text)));


--
-- Name: check_in_measurements modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.check_in_measurements USING (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text))) WITH CHECK (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text)));


--
-- Name: check_in_photos modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.check_in_photos USING (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text))) WITH CHECK (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text)));


--
-- Name: custom_categories modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.custom_categories USING ((((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text)) AND (((name)::text <> ALL ((ARRAY['menstruation_flow'::character varying, 'menstruation_period'::character varying, 'ovulation_test'::character varying, 'cervical_mucus'::character varying, 'intermenstrual_bleeding'::character varying])::text[])) OR (public.authenticated_user_id() = user_id)))) WITH CHECK ((((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text)) AND (((name)::text <> ALL ((ARRAY['menstruation_flow'::character varying, 'menstruation_period'::character varying, 'ovulation_test'::character varying, 'cervical_mucus'::character varying, 'intermenstrual_bleeding'::character varying])::text[])) OR (public.authenticated_user_id() = user_id))));


--
-- Name: custom_measurements modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.custom_measurements USING ((((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text)) AND ((public.authenticated_user_id() = user_id) OR (NOT public.is_owner_only_custom_category(category_id))))) WITH CHECK ((((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text)) AND ((public.authenticated_user_id() = user_id) OR (NOT public.is_owner_only_custom_category(category_id)))));


--
-- Name: daily_completeness_status modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.daily_completeness_status USING (public.has_diary_access(user_id)) WITH CHECK (public.has_diary_access(user_id));


--
-- Name: daily_health_metrics modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.daily_health_metrics USING (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text))) WITH CHECK (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text)));


--
-- Name: daily_sleep_need modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.daily_sleep_need USING (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text))) WITH CHECK (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text)));


--
-- Name: day_classification_cache modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.day_classification_cache USING (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text))) WITH CHECK (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text)));


--
-- Name: exercise_entries modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.exercise_entries USING (public.has_diary_access(user_id)) WITH CHECK (public.has_diary_access(user_id));


--
-- Name: exercise_entry_activity_details modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.exercise_entry_activity_details USING ((((exercise_entry_id IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM public.exercise_entries ee
  WHERE ((ee.id = exercise_entry_activity_details.exercise_entry_id) AND public.has_diary_access(ee.user_id))))) OR ((exercise_preset_entry_id IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM public.exercise_preset_entries epe
  WHERE ((epe.id = exercise_entry_activity_details.exercise_preset_entry_id) AND public.has_diary_access(epe.user_id))))))) WITH CHECK ((((exercise_entry_id IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM public.exercise_entries ee
  WHERE ((ee.id = exercise_entry_activity_details.exercise_entry_id) AND public.has_diary_access(ee.user_id))))) OR ((exercise_preset_entry_id IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM public.exercise_preset_entries epe
  WHERE ((epe.id = exercise_entry_activity_details.exercise_preset_entry_id) AND public.has_diary_access(epe.user_id)))))));


--
-- Name: exercise_entry_distance_series modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.exercise_entry_distance_series USING (public.has_diary_access(user_id)) WITH CHECK (public.has_diary_access(user_id));


--
-- Name: exercise_entry_edits modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.exercise_entry_edits USING (public.has_diary_access(user_id)) WITH CHECK (public.has_diary_access(user_id));


--
-- Name: exercise_entry_gps_points modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.exercise_entry_gps_points USING (public.has_diary_access(user_id)) WITH CHECK (public.has_diary_access(user_id));


--
-- Name: exercise_entry_hr_zones modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.exercise_entry_hr_zones USING (public.has_diary_access(user_id)) WITH CHECK (public.has_diary_access(user_id));


--
-- Name: exercise_entry_laps modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.exercise_entry_laps USING (public.has_diary_access(user_id)) WITH CHECK (public.has_diary_access(user_id));


--
-- Name: exercise_entry_sets modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.exercise_entry_sets USING ((EXISTS ( SELECT 1
   FROM public.exercise_entries ee
  WHERE ((ee.id = exercise_entry_sets.exercise_entry_id) AND public.has_diary_access(ee.user_id))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.exercise_entries ee
  WHERE ((ee.id = exercise_entry_sets.exercise_entry_id) AND public.has_diary_access(ee.user_id)))));


--
-- Name: exercise_preset_entries modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.exercise_preset_entries USING (public.has_diary_access(user_id)) WITH CHECK (public.has_diary_access(user_id));


--
-- Name: exercises modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.exercises USING ((public.authenticated_user_id() = user_id)) WITH CHECK ((public.authenticated_user_id() = user_id));


--
-- Name: fasting_logs modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.fasting_logs USING (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text))) WITH CHECK (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text)));


--
-- Name: food_entry_meals modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.food_entry_meals USING (public.has_diary_access(user_id)) WITH CHECK (public.has_diary_access(user_id));


--
-- Name: food_favorites modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.food_favorites USING (public.has_diary_access(user_id)) WITH CHECK (public.has_diary_access(user_id));


--
-- Name: food_variants modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.food_variants USING ((EXISTS ( SELECT 1
   FROM public.foods f
  WHERE ((f.id = food_variants.food_id) AND (public.authenticated_user_id() = f.user_id))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.foods f
  WHERE ((f.id = food_variants.food_id) AND (public.authenticated_user_id() = f.user_id)))));


--
-- Name: foods modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.foods USING ((public.authenticated_user_id() = user_id)) WITH CHECK ((public.authenticated_user_id() = user_id));


--
-- Name: goal_presets modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.goal_presets USING (public.has_diary_access(user_id)) WITH CHECK (public.has_diary_access(user_id));


--
-- Name: gym_machines modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.gym_machines USING (public.has_diary_access(user_id)) WITH CHECK (public.has_diary_access(user_id));


--
-- Name: health_metric_samples modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.health_metric_samples USING (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text))) WITH CHECK (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text)));


--
-- Name: immunizations modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.immunizations USING (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text))) WITH CHECK (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text)));


--
-- Name: injection_entries modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.injection_entries USING (public.has_medication_access(user_id)) WITH CHECK (public.has_medication_access(user_id));


--
-- Name: lab_marker_aliases modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.lab_marker_aliases USING (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text))) WITH CHECK (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text)));


--
-- Name: lab_marker_names modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.lab_marker_names USING (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text))) WITH CHECK (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text)));


--
-- Name: lab_markers modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.lab_markers USING (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text))) WITH CHECK (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text)));


--
-- Name: lab_reports modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.lab_reports USING (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text))) WITH CHECK (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text)));


--
-- Name: lab_results modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.lab_results USING (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text))) WITH CHECK (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text)));


--
-- Name: meal_copy_operations modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.meal_copy_operations USING (public.has_diary_access(user_id)) WITH CHECK (public.has_diary_access(user_id));


--
-- Name: meal_foods modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.meal_foods USING ((EXISTS ( SELECT 1
   FROM public.meals m
  WHERE ((m.id = meal_foods.meal_id) AND (public.authenticated_user_id() = m.user_id))))) WITH CHECK (((EXISTS ( SELECT 1
   FROM public.meals m
  WHERE ((m.id = meal_foods.meal_id) AND (public.authenticated_user_id() = m.user_id)))) AND (((food_id IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM public.foods f
  WHERE (f.id = meal_foods.food_id)))) OR ((child_meal_id IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM public.meals cm
  WHERE ((cm.id = meal_foods.child_meal_id) AND public.has_library_access_with_public(cm.user_id, cm.is_public, ARRAY['can_view_food_library'::text, 'can_manage_diary'::text]))))))));


--
-- Name: meal_plan_templates modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.meal_plan_templates USING ((public.authenticated_user_id() = user_id)) WITH CHECK ((public.authenticated_user_id() = user_id));


--
-- Name: meal_plans modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.meal_plans USING (public.has_diary_access(user_id)) WITH CHECK (public.has_diary_access(user_id));


--
-- Name: meal_types modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.meal_types USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: meals modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.meals USING ((public.authenticated_user_id() = user_id)) WITH CHECK ((public.authenticated_user_id() = user_id));


--
-- Name: medication_entries modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.medication_entries USING (public.has_medication_access(user_id)) WITH CHECK (public.has_medication_access(user_id));


--
-- Name: medication_pens modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.medication_pens USING (public.has_medication_access(user_id)) WITH CHECK (public.has_medication_access(user_id));


--
-- Name: medication_schedules modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.medication_schedules USING (public.has_medication_access(user_id)) WITH CHECK (public.has_medication_access(user_id));


--
-- Name: medication_titration_steps modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.medication_titration_steps USING (public.has_medication_access(user_id)) WITH CHECK (public.has_medication_access(user_id));


--
-- Name: medications modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.medications USING (public.has_medication_access(user_id)) WITH CHECK (public.has_medication_access(user_id));


--
-- Name: mindfulness_sessions modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.mindfulness_sessions USING (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text))) WITH CHECK (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text)));


--
-- Name: mood_entries modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.mood_entries USING (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text))) WITH CHECK (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text)));


--
-- Name: onboarding_data modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.onboarding_data USING ((public.authenticated_user_id() = user_id)) WITH CHECK ((public.authenticated_user_id() = user_id));


--
-- Name: onboarding_status modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.onboarding_status USING ((public.authenticated_user_id() = user_id)) WITH CHECK ((public.authenticated_user_id() = user_id));


--
-- Name: oral_care_sessions modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.oral_care_sessions USING (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text))) WITH CHECK (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text)));


--
-- Name: profiles modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.profiles USING ((public.authenticated_user_id() = id)) WITH CHECK ((public.authenticated_user_id() = id));


--
-- Name: shoes modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.shoes USING (public.has_diary_access(user_id)) WITH CHECK (public.has_diary_access(user_id));


--
-- Name: sleep_entries modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.sleep_entries USING (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text))) WITH CHECK (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text)));


--
-- Name: sleep_entry_stages modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.sleep_entry_stages USING (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text))) WITH CHECK (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text)));


--
-- Name: sleep_need_calculations modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.sleep_need_calculations USING (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text))) WITH CHECK (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text)));


--
-- Name: social_post_attachments modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.social_post_attachments USING (public.social_owns_post(post_id)) WITH CHECK (public.social_owns_post(post_id));


--
-- Name: social_post_photos modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.social_post_photos USING (public.social_owns_post(post_id)) WITH CHECK (public.social_owns_post(post_id));


--
-- Name: symptom_entries modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.symptom_entries USING ((public.has_symptom_access(user_id) AND (((source)::text <> 'cycle'::text) OR (public.authenticated_user_id() = user_id)))) WITH CHECK ((public.has_symptom_access(user_id) AND (((source)::text <> 'cycle'::text) OR (public.authenticated_user_id() = user_id))));


--
-- Name: symptom_entry_photos modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.symptom_entry_photos USING (public.has_symptom_access(user_id)) WITH CHECK (public.has_symptom_access(user_id));


--
-- Name: symptom_entry_treatments modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.symptom_entry_treatments USING (public.has_symptom_access(user_id)) WITH CHECK (public.has_symptom_access(user_id));


--
-- Name: symptom_free_days modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.symptom_free_days USING (public.has_symptom_access(user_id)) WITH CHECK (public.has_symptom_access(user_id));


--
-- Name: user_allergen_preferences modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.user_allergen_preferences USING (public.has_diary_access(user_id)) WITH CHECK (public.has_diary_access(user_id));


--
-- Name: user_calorie_rule_history modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.user_calorie_rule_history USING ((public.authenticated_user_id() = user_id)) WITH CHECK ((public.authenticated_user_id() = user_id));


--
-- Name: user_custom_moods modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.user_custom_moods USING (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text))) WITH CHECK (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text)));


--
-- Name: user_custom_nutrients modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.user_custom_nutrients USING (public.has_diary_access(user_id)) WITH CHECK (public.has_diary_access(user_id));


--
-- Name: user_custom_symptoms modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.user_custom_symptoms USING (public.has_symptom_access(user_id)) WITH CHECK (public.has_symptom_access(user_id));


--
-- Name: user_dashboard_layouts modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.user_dashboard_layouts USING ((public.authenticated_user_id() = user_id)) WITH CHECK ((public.authenticated_user_id() = user_id));


--
-- Name: user_goals modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.user_goals USING (public.has_diary_access(user_id)) WITH CHECK (public.has_diary_access(user_id));


--
-- Name: user_meal_visibilities modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.user_meal_visibilities USING (public.has_diary_access(user_id)) WITH CHECK (public.has_diary_access(user_id));


--
-- Name: user_medication_display_preferences modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.user_medication_display_preferences USING ((public.authenticated_user_id() = user_id)) WITH CHECK ((public.authenticated_user_id() = user_id));


--
-- Name: user_nutrient_display_preferences modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.user_nutrient_display_preferences USING ((public.authenticated_user_id() = user_id)) WITH CHECK ((public.authenticated_user_id() = user_id));


--
-- Name: user_nutrient_goal_preferences modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.user_nutrient_goal_preferences USING (public.has_diary_access(user_id)) WITH CHECK (public.has_diary_access(user_id));


--
-- Name: user_preferences modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.user_preferences USING ((public.authenticated_user_id() = user_id)) WITH CHECK ((public.authenticated_user_id() = user_id));


--
-- Name: user_symptom_options modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.user_symptom_options USING (public.has_symptom_access(user_id)) WITH CHECK (public.has_symptom_access(user_id));


--
-- Name: user_water_containers modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.user_water_containers USING (public.has_diary_access(user_id)) WITH CHECK (public.has_diary_access(user_id));


--
-- Name: vitals_entries modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.vitals_entries USING (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text))) WITH CHECK (((public.authenticated_user_id() = user_id) OR public.has_family_access(user_id, 'can_manage_checkin'::text)));


--
-- Name: water_intake modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.water_intake USING (public.has_diary_access(user_id)) WITH CHECK (public.has_diary_access(user_id));


--
-- Name: water_intake_entries modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.water_intake_entries USING (public.has_diary_access(user_id)) WITH CHECK (public.has_diary_access(user_id));


--
-- Name: weekly_goal_plans modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.weekly_goal_plans USING (public.has_diary_access(user_id)) WITH CHECK (public.has_diary_access(user_id));


--
-- Name: workout_feedback modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.workout_feedback USING (public.has_diary_access(user_id)) WITH CHECK ((public.has_diary_access(user_id) AND (((exercise_preset_entry_id IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM public.exercise_preset_entries epe
  WHERE ((epe.id = workout_feedback.exercise_preset_entry_id) AND (epe.user_id = workout_feedback.user_id))))) OR ((exercise_entry_id IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM public.exercise_entries ee
  WHERE ((ee.id = workout_feedback.exercise_entry_id) AND (ee.user_id = workout_feedback.user_id))))))));


--
-- Name: workout_link_memories modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.workout_link_memories USING (public.has_diary_access(user_id)) WITH CHECK (public.has_diary_access(user_id));


--
-- Name: workout_plan_templates modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.workout_plan_templates USING ((public.authenticated_user_id() = user_id)) WITH CHECK ((public.authenticated_user_id() = user_id));


--
-- Name: workout_preset_exercise_sets modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.workout_preset_exercise_sets USING ((EXISTS ( SELECT 1
   FROM (public.workout_preset_exercises wpe
     JOIN public.workout_presets wp ON ((wp.id = wpe.workout_preset_id)))
  WHERE ((wpe.id = workout_preset_exercise_sets.workout_preset_exercise_id) AND (public.authenticated_user_id() = wp.user_id))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM (public.workout_preset_exercises wpe
     JOIN public.workout_presets wp ON ((wp.id = wpe.workout_preset_id)))
  WHERE ((wpe.id = workout_preset_exercise_sets.workout_preset_exercise_id) AND (public.authenticated_user_id() = wp.user_id)))));


--
-- Name: workout_preset_exercises modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.workout_preset_exercises USING ((EXISTS ( SELECT 1
   FROM public.workout_presets wp
  WHERE ((wp.id = workout_preset_exercises.workout_preset_id) AND (public.authenticated_user_id() = wp.user_id))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.workout_presets wp
  WHERE ((wp.id = workout_preset_exercises.workout_preset_id) AND (public.authenticated_user_id() = wp.user_id) AND ((workout_preset_exercises.machine_id IS NULL) OR (EXISTS ( SELECT 1
           FROM public.gym_machines gm
          WHERE ((gm.id = workout_preset_exercises.machine_id) AND (gm.user_id = wp.user_id)))))))));


--
-- Name: workout_presets modify_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY modify_policy ON public.workout_presets USING ((public.authenticated_user_id() = user_id)) WITH CHECK ((public.authenticated_user_id() = user_id));


--
-- Name: mood_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.mood_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: oauth_access_token; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.oauth_access_token ENABLE ROW LEVEL SECURITY;

--
-- Name: oauth_authorization_revocation; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.oauth_authorization_revocation ENABLE ROW LEVEL SECURITY;

--
-- Name: oauth_client; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.oauth_client ENABLE ROW LEVEL SECURITY;

--
-- Name: oauth_client_assertion; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.oauth_client_assertion ENABLE ROW LEVEL SECURITY;

--
-- Name: oauth_client_resource; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.oauth_client_resource ENABLE ROW LEVEL SECURITY;

--
-- Name: oauth_consent; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.oauth_consent ENABLE ROW LEVEL SECURITY;

--
-- Name: oauth_refresh_token; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.oauth_refresh_token ENABLE ROW LEVEL SECURITY;

--
-- Name: oauth_resource; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.oauth_resource ENABLE ROW LEVEL SECURITY;

--
-- Name: onboarding_data; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.onboarding_data ENABLE ROW LEVEL SECURITY;

--
-- Name: onboarding_status; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.onboarding_status ENABLE ROW LEVEL SECURITY;

--
-- Name: openfoodfacts_product_read_rate_limit; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.openfoodfacts_product_read_rate_limit ENABLE ROW LEVEL SECURITY;

--
-- Name: openfoodfacts_sync_queue; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.openfoodfacts_sync_queue ENABLE ROW LEVEL SECURITY;

--
-- Name: oral_care_sessions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.oral_care_sessions ENABLE ROW LEVEL SECURITY;

--
-- Name: recovery_v4_morning_snapshots owner_delete_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_delete_policy ON public.recovery_v4_morning_snapshots FOR DELETE USING (((user_id = public.authenticated_user_id()) AND (user_id = public.current_user_id())));


--
-- Name: recovery_v4_morning_snapshots owner_insert_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_insert_policy ON public.recovery_v4_morning_snapshots FOR INSERT WITH CHECK (((user_id = public.authenticated_user_id()) AND (user_id = public.current_user_id())));


--
-- Name: action_tags owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.action_tags USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: api_key owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.api_key USING ((reference_id = public.authenticated_user_id())) WITH CHECK ((reference_id = public.authenticated_user_id()));


--
-- Name: coach_nudges owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.coach_nudges USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: coach_profile owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.coach_profile USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: custom_reports owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.custom_reports USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: custom_run_programs owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.custom_run_programs USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: cycle_daily_entries owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.cycle_daily_entries USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: cycle_settings owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.cycle_settings USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: cycle_test_entries owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.cycle_test_entries USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: cycles owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.cycles USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: daily_walking_loads owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.daily_walking_loads USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: exercise_entry_map_lines owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.exercise_entry_map_lines USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: exercise_equipment_links owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.exercise_equipment_links USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: exercise_movement_guides owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.exercise_movement_guides USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: fitness_tests owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.fitness_tests USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: food_assistant_operations owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.food_assistant_operations USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: food_assistant_preferences owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.food_assistant_preferences USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: food_assistant_tasks owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.food_assistant_tasks USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: food_source_sync_job_items owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.food_source_sync_job_items USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: food_source_sync_jobs owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.food_source_sync_jobs USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: garmin_exercise_links owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.garmin_exercise_links USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: garmin_water_pushes owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.garmin_water_pushes USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: garmin_weight_pushes owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.garmin_weight_pushes USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: health_appointments owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.health_appointments USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: injuries owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.injuries USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: injury_checkins owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.injury_checkins USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: intervals_nutrition_pushes owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.intervals_nutrition_pushes USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: journal_entries owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.journal_entries USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: journal_entry_photos owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.journal_entry_photos USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: journal_user_settings owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.journal_user_settings USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: lab_report_scan_jobs owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.lab_report_scan_jobs USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: meal_plan_template_assignments owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.meal_plan_template_assignments USING (((EXISTS ( SELECT 1
   FROM public.meal_plan_templates mpt
  WHERE ((mpt.id = meal_plan_template_assignments.template_id) AND public.has_diary_access(mpt.user_id)))) AND ((((item_type)::text = 'food'::text) AND (EXISTS ( SELECT 1
   FROM public.foods f
  WHERE (f.id = meal_plan_template_assignments.food_id)))) OR (((item_type)::text = 'meal'::text) AND (EXISTS ( SELECT 1
   FROM public.meals m
  WHERE (m.id = meal_plan_template_assignments.meal_id))))))) WITH CHECK (((EXISTS ( SELECT 1
   FROM public.meal_plan_templates mpt
  WHERE ((mpt.id = meal_plan_template_assignments.template_id) AND public.has_diary_access(mpt.user_id)))) AND ((((item_type)::text = 'food'::text) AND (EXISTS ( SELECT 1
   FROM public.foods f
  WHERE (f.id = meal_plan_template_assignments.food_id)))) OR (((item_type)::text = 'meal'::text) AND (EXISTS ( SELECT 1
   FROM public.meals m
  WHERE (m.id = meal_plan_template_assignments.meal_id)))))));


--
-- Name: meal_share_links owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.meal_share_links USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: meal_share_redemptions owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.meal_share_redemptions USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: openfoodfacts_sync_queue owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.openfoodfacts_sync_queue USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: plate_bars owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.plate_bars USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: plate_inventories owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.plate_inventories USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: pregnancies owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.pregnancies USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: pregnancy_checklist_state owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.pregnancy_checklist_state USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: pregnancy_contractions owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.pregnancy_contractions USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: pregnancy_kick_sessions owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.pregnancy_kick_sessions USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: pregnancy_photos owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.pregnancy_photos USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: races owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.races USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: recipe_food_mappings owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.recipe_food_mappings USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: recipe_imports owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.recipe_imports USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: routes owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.routes USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: run_goals owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.run_goals USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: run_programs owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.run_programs USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: shopping_list_items owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.shopping_list_items USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: social_blocks owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.social_blocks USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: social_saves owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.social_saves USING ((user_id = public.authenticated_user_id())) WITH CHECK (((user_id = public.authenticated_user_id()) AND public.can_view_social_post(post_id)));


--
-- Name: sparky_chat_history owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.sparky_chat_history USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: sparky_chats owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.sparky_chats USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: training_blocks owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.training_blocks USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: training_breaks owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.training_breaks USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: user_coaches owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.user_coaches USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: user_cycle_display_preferences owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.user_cycle_display_preferences USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: user_fasting_preferences owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.user_fasting_preferences USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: user_ignored_updates owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.user_ignored_updates USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: user_medication_display_preferences owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.user_medication_display_preferences USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: user_mood_display_preferences owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.user_mood_display_preferences USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: user_oidc_links owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.user_oidc_links USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: user_webhooks owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.user_webhooks USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: workout_plan_assignment_sets owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.workout_plan_assignment_sets USING ((EXISTS ( SELECT 1
   FROM public.workout_plan_template_assignments wpta
  WHERE (wpta.id = workout_plan_assignment_sets.assignment_id)))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.workout_plan_template_assignments wpta
  WHERE (wpta.id = workout_plan_assignment_sets.assignment_id))));


--
-- Name: workout_plan_template_assignments owner_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_policy ON public.workout_plan_template_assignments USING ((EXISTS ( SELECT 1
   FROM public.workout_plan_templates wpt
  WHERE ((wpt.id = workout_plan_template_assignments.template_id) AND public.has_diary_access(wpt.user_id))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.workout_plan_templates wpt
  WHERE ((wpt.id = workout_plan_template_assignments.template_id) AND public.has_diary_access(wpt.user_id)))));


--
-- Name: recovery_v4_morning_snapshots owner_select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY owner_select_policy ON public.recovery_v4_morning_snapshots FOR SELECT USING (((user_id = public.authenticated_user_id()) AND (user_id = public.current_user_id())));


--
-- Name: passkey_registration_tickets; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.passkey_registration_tickets ENABLE ROW LEVEL SECURITY;

--
-- Name: plate_bars; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.plate_bars ENABLE ROW LEVEL SECURITY;

--
-- Name: plate_inventories; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.plate_inventories ENABLE ROW LEVEL SECURITY;

--
-- Name: pregnancies; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.pregnancies ENABLE ROW LEVEL SECURITY;

--
-- Name: pregnancy_checklist_state; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.pregnancy_checklist_state ENABLE ROW LEVEL SECURITY;

--
-- Name: pregnancy_contractions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.pregnancy_contractions ENABLE ROW LEVEL SECURITY;

--
-- Name: pregnancy_kick_sessions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.pregnancy_kick_sessions ENABLE ROW LEVEL SECURITY;

--
-- Name: pregnancy_photos; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.pregnancy_photos ENABLE ROW LEVEL SECURITY;

--
-- Name: profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: races; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.races ENABLE ROW LEVEL SECURITY;

--
-- Name: rate_limit; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.rate_limit ENABLE ROW LEVEL SECURITY;

--
-- Name: recipe_food_mappings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.recipe_food_mappings ENABLE ROW LEVEL SECURITY;

--
-- Name: recipe_imports; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.recipe_imports ENABLE ROW LEVEL SECURITY;

--
-- Name: recovery_v4_morning_snapshots; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.recovery_v4_morning_snapshots ENABLE ROW LEVEL SECURITY;

--
-- Name: routes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.routes ENABLE ROW LEVEL SECURITY;

--
-- Name: run_goals; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.run_goals ENABLE ROW LEVEL SECURITY;

--
-- Name: run_programs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.run_programs ENABLE ROW LEVEL SECURITY;

--
-- Name: exercise_entries select_exercise_preset_entry_linked_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_exercise_preset_entry_linked_policy ON public.exercise_entries FOR SELECT USING (((exercise_preset_entry_id IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM public.exercise_preset_entries epe
  WHERE ((epe.id = exercise_entries.exercise_preset_entry_id) AND public.has_diary_read_access(epe.user_id))))));


--
-- Name: account_recovery_codes select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.account_recovery_codes FOR SELECT USING ((public.authenticated_user_id() = user_id));


--
-- Name: account_recovery_contacts select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.account_recovery_contacts FOR SELECT USING (((public.authenticated_user_id() = user_id) OR (public.authenticated_user_id() = contact_user_id)));


--
-- Name: account_recovery_requests select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.account_recovery_requests FOR SELECT USING (((public.authenticated_user_id() = user_id) OR (public.authenticated_user_id() = contact_user_id)));


--
-- Name: account_security_events select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.account_security_events FOR SELECT USING ((public.authenticated_user_id() = user_id));


--
-- Name: award_events select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.award_events FOR SELECT USING ((public.authenticated_user_id() IS NOT NULL));


--
-- Name: bike_components select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.bike_components FOR SELECT USING (public.has_diary_read_access(user_id));


--
-- Name: bikes select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.bikes FOR SELECT USING (public.has_diary_read_access(user_id));


--
-- Name: bowel_movements select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.bowel_movements FOR SELECT USING (public.has_symptom_read_access(user_id));


--
-- Name: bowel_no_movement_days select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.bowel_no_movement_days FOR SELECT USING (public.has_symptom_read_access(user_id));


--
-- Name: breathing_patterns select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.breathing_patterns FOR SELECT USING (public.has_checkin_read_access(user_id));


--
-- Name: challenge_activity_cards select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.challenge_activity_cards FOR SELECT USING (public.is_challenge_member(challenge_id));


--
-- Name: challenge_daily_scores select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.challenge_daily_scores FOR SELECT USING (public.is_challenge_member(challenge_id));


--
-- Name: challenge_members select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.challenge_members FOR SELECT USING (public.is_challenge_member(challenge_id));


--
-- Name: challenge_results select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.challenge_results FOR SELECT USING (public.is_challenge_member(challenge_id));


--
-- Name: challenge_rule_changes select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.challenge_rule_changes FOR SELECT USING (public.is_challenge_member(challenge_id));


--
-- Name: challenges select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.challenges FOR SELECT USING (public.is_challenge_member(id));


--
-- Name: check_in_measurement_sources select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.check_in_measurement_sources FOR SELECT USING (public.has_checkin_read_access(user_id));


--
-- Name: check_in_measurements select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.check_in_measurements FOR SELECT USING (public.has_checkin_read_access(user_id));


--
-- Name: check_in_photos select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.check_in_photos FOR SELECT USING (public.has_checkin_read_access(user_id));


--
-- Name: child_account_parents select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.child_account_parents FOR SELECT USING (((public.authenticated_user_id() = child_user_id) OR (public.authenticated_user_id() = parent_user_id)));


--
-- Name: child_accounts select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.child_accounts FOR SELECT USING ((public.authenticated_user_id() = child_user_id));


--
-- Name: custom_categories select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.custom_categories FOR SELECT USING ((public.has_checkin_read_access(user_id) AND (((name)::text <> ALL ((ARRAY['menstruation_flow'::character varying, 'menstruation_period'::character varying, 'ovulation_test'::character varying, 'cervical_mucus'::character varying, 'intermenstrual_bleeding'::character varying])::text[])) OR (public.authenticated_user_id() = user_id))));


--
-- Name: custom_measurements select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.custom_measurements FOR SELECT USING ((public.has_checkin_read_access(user_id) AND ((public.authenticated_user_id() = user_id) OR (NOT public.is_owner_only_custom_category(category_id)))));


--
-- Name: daily_completeness_status select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.daily_completeness_status FOR SELECT USING (public.has_diary_read_access(user_id));


--
-- Name: daily_health_metrics select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.daily_health_metrics FOR SELECT USING (public.has_checkin_read_access(user_id));


--
-- Name: daily_sleep_need select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.daily_sleep_need FOR SELECT USING (public.has_checkin_read_access(user_id));


--
-- Name: day_classification_cache select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.day_classification_cache FOR SELECT USING (public.has_checkin_read_access(user_id));


--
-- Name: exercise_entries select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.exercise_entries FOR SELECT USING (public.has_diary_read_access(user_id));


--
-- Name: exercise_entry_activity_details select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.exercise_entry_activity_details FOR SELECT USING ((((exercise_entry_id IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM public.exercise_entries ee
  WHERE ((ee.id = exercise_entry_activity_details.exercise_entry_id) AND public.has_diary_read_access(ee.user_id))))) OR ((exercise_preset_entry_id IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM public.exercise_preset_entries epe
  WHERE ((epe.id = exercise_entry_activity_details.exercise_preset_entry_id) AND public.has_diary_read_access(epe.user_id)))))));


--
-- Name: exercise_entry_distance_series select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.exercise_entry_distance_series FOR SELECT USING (public.has_diary_read_access(user_id));


--
-- Name: exercise_entry_edits select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.exercise_entry_edits FOR SELECT USING (public.has_diary_read_access(user_id));


--
-- Name: exercise_entry_gps_points select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.exercise_entry_gps_points FOR SELECT USING (public.has_diary_read_access(user_id));


--
-- Name: exercise_entry_hr_zones select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.exercise_entry_hr_zones FOR SELECT USING (public.has_diary_read_access(user_id));


--
-- Name: exercise_entry_laps select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.exercise_entry_laps FOR SELECT USING (public.has_diary_read_access(user_id));


--
-- Name: exercise_entry_sets select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.exercise_entry_sets FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.exercise_entries ee
  WHERE ((ee.id = exercise_entry_sets.exercise_entry_id) AND public.has_diary_read_access(ee.user_id)))));


--
-- Name: exercise_preset_entries select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.exercise_preset_entries FOR SELECT USING (public.has_diary_read_access(user_id));


--
-- Name: exercises select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.exercises FOR SELECT USING (public.has_library_access_with_public(user_id, shared_with_public, ARRAY['can_view_exercise_library'::text, 'can_manage_diary'::text]));


--
-- Name: external_data_providers select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.external_data_providers FOR SELECT USING ((((is_public = true) AND (is_active = true) AND (public.authenticated_user_id() IS NOT NULL)) OR ((is_public = false) AND (public.authenticated_user_id() = user_id)) OR ((is_public = false) AND (is_active = true) AND public.has_family_access(user_id, 'share_external_providers'::text) AND (EXISTS ( SELECT 1
   FROM public.external_provider_types ept
  WHERE (((ept.id)::text = external_data_providers.provider_type) AND (ept.is_strictly_private = false)))))));


--
-- Name: family_access select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.family_access FOR SELECT USING (((public.authenticated_user_id() = owner_user_id) OR (public.authenticated_user_id() = family_user_id)));


--
-- Name: fasting_logs select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.fasting_logs FOR SELECT USING (public.has_checkin_read_access(user_id));


--
-- Name: food_entries select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.food_entries FOR SELECT USING (public.has_diary_read_access(user_id));


--
-- Name: food_entry_meals select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.food_entry_meals FOR SELECT USING (public.has_diary_read_access(user_id));


--
-- Name: food_favorites select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.food_favorites FOR SELECT USING (public.has_diary_read_access(user_id));


--
-- Name: food_variants select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.food_variants FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.foods f
  WHERE ((f.id = food_variants.food_id) AND public.has_library_access_with_public(f.user_id, f.shared_with_public, ARRAY['can_view_food_library'::text, 'can_manage_diary'::text])))));


--
-- Name: foods select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.foods FOR SELECT USING (public.has_library_access_with_public(user_id, shared_with_public, ARRAY['can_view_food_library'::text, 'can_manage_diary'::text]));


--
-- Name: goal_presets select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.goal_presets FOR SELECT USING (public.has_diary_read_access(user_id));


--
-- Name: gym_machines select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.gym_machines FOR SELECT USING (public.has_diary_read_access(user_id));


--
-- Name: health_metric_samples select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.health_metric_samples FOR SELECT USING (public.has_checkin_read_access(user_id));


--
-- Name: immunizations select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.immunizations FOR SELECT USING (public.has_checkin_read_access(user_id));


--
-- Name: injection_entries select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.injection_entries FOR SELECT USING (public.has_medication_read_access(user_id));


--
-- Name: lab_marker_aliases select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.lab_marker_aliases FOR SELECT USING (public.has_checkin_read_access(user_id));


--
-- Name: lab_marker_names select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.lab_marker_names FOR SELECT USING (public.has_checkin_read_access(user_id));


--
-- Name: lab_markers select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.lab_markers FOR SELECT USING (public.has_checkin_read_access(user_id));


--
-- Name: lab_reports select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.lab_reports FOR SELECT USING (public.has_checkin_read_access(user_id));


--
-- Name: lab_results select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.lab_results FOR SELECT USING (public.has_checkin_read_access(user_id));


--
-- Name: meal_copy_operations select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.meal_copy_operations FOR SELECT USING (public.has_diary_read_access(user_id));


--
-- Name: meal_foods select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.meal_foods FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.meals m
  WHERE ((m.id = meal_foods.meal_id) AND public.has_library_access_with_public(m.user_id, m.is_public, ARRAY['can_view_food_library'::text, 'can_manage_diary'::text])))));


--
-- Name: meal_plan_templates select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.meal_plan_templates FOR SELECT USING (public.has_library_access_with_public(user_id, false, ARRAY['can_view_food_library'::text]));


--
-- Name: meal_plans select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.meal_plans FOR SELECT USING (public.has_diary_read_access(user_id));


--
-- Name: meal_types select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.meal_types FOR SELECT USING (((user_id IS NULL) OR public.has_diary_read_access(user_id)));


--
-- Name: meals select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.meals FOR SELECT USING (public.has_library_access_with_public(user_id, is_public, ARRAY['can_view_food_library'::text, 'can_manage_diary'::text]));


--
-- Name: measurement_sources_seen select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.measurement_sources_seen FOR SELECT USING ((public.authenticated_user_id() = user_id));


--
-- Name: medication_entries select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.medication_entries FOR SELECT USING (public.has_medication_read_access(user_id));


--
-- Name: medication_pens select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.medication_pens FOR SELECT USING (public.has_medication_read_access(user_id));


--
-- Name: medication_schedules select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.medication_schedules FOR SELECT USING (public.has_medication_read_access(user_id));


--
-- Name: medication_titration_steps select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.medication_titration_steps FOR SELECT USING (public.has_medication_read_access(user_id));


--
-- Name: medications select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.medications FOR SELECT USING (public.has_medication_read_access(user_id));


--
-- Name: mindfulness_sessions select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.mindfulness_sessions FOR SELECT USING (public.has_checkin_read_access(user_id));


--
-- Name: mood_entries select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.mood_entries FOR SELECT USING (public.has_checkin_read_access(user_id));


--
-- Name: onboarding_data select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.onboarding_data FOR SELECT USING (public.has_profile_read_access(user_id));


--
-- Name: onboarding_status select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.onboarding_status FOR SELECT USING (public.has_profile_read_access(user_id));


--
-- Name: oral_care_sessions select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.oral_care_sessions FOR SELECT USING (public.has_checkin_read_access(user_id));


--
-- Name: profiles select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.profiles FOR SELECT USING (public.has_profile_read_access(id));


--
-- Name: shoes select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.shoes FOR SELECT USING (public.has_diary_read_access(user_id));


--
-- Name: sleep_entries select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.sleep_entries FOR SELECT USING (public.has_checkin_read_access(user_id));


--
-- Name: sleep_entry_stages select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.sleep_entry_stages FOR SELECT USING (public.has_checkin_read_access(user_id));


--
-- Name: sleep_need_calculations select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.sleep_need_calculations FOR SELECT USING (public.has_checkin_read_access(user_id));


--
-- Name: social_comments select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.social_comments FOR SELECT USING ((public.can_view_social_post(post_id) AND ((user_id = public.authenticated_user_id()) OR ((hidden_at IS NULL) AND (NOT public.social_is_blocked(user_id))))));


--
-- Name: social_follows select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.social_follows FOR SELECT USING (((public.authenticated_user_id() = follower_id) OR (public.authenticated_user_id() = followee_id)));


--
-- Name: social_likes select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.social_likes FOR SELECT USING ((public.can_view_social_post(post_id) AND (NOT public.social_is_blocked(user_id))));


--
-- Name: social_notifications select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.social_notifications FOR SELECT USING (((public.authenticated_user_id() = user_id) OR (public.authenticated_user_id() = actor_id)));


--
-- Name: social_post_attachments select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.social_post_attachments FOR SELECT USING (public.can_view_social_post(post_id));


--
-- Name: social_post_photos select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.social_post_photos FOR SELECT USING (public.can_view_social_post(post_id));


--
-- Name: social_posts select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.social_posts FOR SELECT USING (public.social_post_row_visible(user_id, audience, hidden_at));


--
-- Name: social_profiles select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.social_profiles FOR SELECT USING (((user_id = public.authenticated_user_id()) OR (EXISTS ( SELECT 1
   FROM public.social_blocks b
  WHERE ((b.user_id = public.authenticated_user_id()) AND (b.target_id = social_profiles.user_id) AND ((b.kind = 'block'::text) OR (NOT public.social_is_blocked(b.target_id)))))) OR (public.social_is_member(public.authenticated_user_id()) AND (NOT public.social_is_blocked(user_id)) AND ((NOT public.social_is_child(user_id)) OR public.social_has_family_grant(user_id)))));


--
-- Name: social_reports select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.social_reports FOR SELECT USING ((reporter_id = public.authenticated_user_id()));


--
-- Name: symptom_entries select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.symptom_entries FOR SELECT USING ((public.has_symptom_read_access(user_id) AND (((source)::text <> 'cycle'::text) OR (public.authenticated_user_id() = user_id))));


--
-- Name: symptom_entry_photos select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.symptom_entry_photos FOR SELECT USING (public.has_symptom_read_access(user_id));


--
-- Name: symptom_entry_treatments select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.symptom_entry_treatments FOR SELECT USING (public.has_symptom_read_access(user_id));


--
-- Name: symptom_free_days select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.symptom_free_days FOR SELECT USING (public.has_symptom_read_access(user_id));


--
-- Name: user_allergen_preferences select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.user_allergen_preferences FOR SELECT USING (public.has_diary_read_access(user_id));


--
-- Name: user_badges select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.user_badges FOR SELECT USING ((user_id = public.authenticated_user_id()));


--
-- Name: user_calorie_rule_history select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.user_calorie_rule_history FOR SELECT USING (public.has_profile_read_access(user_id));


--
-- Name: user_custom_moods select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.user_custom_moods FOR SELECT USING (public.has_checkin_read_access(user_id));


--
-- Name: user_custom_nutrients select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.user_custom_nutrients FOR SELECT USING (public.has_diary_read_access(user_id));


--
-- Name: user_custom_symptoms select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.user_custom_symptoms FOR SELECT USING (public.has_symptom_read_access(user_id));


--
-- Name: user_dashboard_layouts select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.user_dashboard_layouts FOR SELECT USING (public.has_profile_read_access(user_id));


--
-- Name: user_goals select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.user_goals FOR SELECT USING (public.has_diary_read_access(user_id));


--
-- Name: user_meal_visibilities select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.user_meal_visibilities FOR SELECT USING (public.has_diary_read_access(user_id));


--
-- Name: user_medication_display_preferences select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.user_medication_display_preferences FOR SELECT USING (public.has_medication_read_access(user_id));


--
-- Name: user_nutrient_display_preferences select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.user_nutrient_display_preferences FOR SELECT USING (public.has_profile_read_access(user_id));


--
-- Name: user_nutrient_goal_preferences select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.user_nutrient_goal_preferences FOR SELECT USING (public.has_diary_read_access(user_id));


--
-- Name: user_preferences select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.user_preferences FOR SELECT USING (public.has_profile_read_access(user_id));


--
-- Name: user_symptom_options select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.user_symptom_options FOR SELECT USING (public.has_symptom_read_access(user_id));


--
-- Name: user_water_containers select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.user_water_containers FOR SELECT USING (public.has_diary_read_access(user_id));


--
-- Name: vitals_entries select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.vitals_entries FOR SELECT USING (public.has_checkin_read_access(user_id));


--
-- Name: water_intake select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.water_intake FOR SELECT USING (public.has_diary_read_access(user_id));


--
-- Name: water_intake_entries select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.water_intake_entries FOR SELECT USING (public.has_diary_read_access(user_id));


--
-- Name: weekly_goal_plans select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.weekly_goal_plans FOR SELECT USING (public.has_diary_read_access(user_id));


--
-- Name: workout_feedback select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.workout_feedback FOR SELECT USING (public.has_diary_read_access(user_id));


--
-- Name: workout_link_memories select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.workout_link_memories FOR SELECT USING (public.has_diary_read_access(user_id));


--
-- Name: workout_plan_templates select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.workout_plan_templates FOR SELECT USING (public.has_library_access_with_public(user_id, false, ARRAY['can_view_exercise_library'::text]));


--
-- Name: workout_preset_exercise_sets select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.workout_preset_exercise_sets FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.workout_preset_exercises wpe
  WHERE (wpe.id = workout_preset_exercise_sets.workout_preset_exercise_id))));


--
-- Name: workout_preset_exercises select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.workout_preset_exercises FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.workout_presets wp
  WHERE (wp.id = workout_preset_exercises.workout_preset_id))));


--
-- Name: workout_presets select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.workout_presets FOR SELECT USING (public.has_library_access_with_public(user_id, is_public, ARRAY['can_view_exercise_library'::text, 'can_manage_diary'::text]));


--
-- Name: xp_bests select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.xp_bests FOR SELECT USING ((user_id = public.authenticated_user_id()));


--
-- Name: xp_daily select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.xp_daily FOR SELECT USING ((user_id = public.authenticated_user_id()));


--
-- Name: xp_leaderboard_members select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.xp_leaderboard_members FOR SELECT USING ((user_id = public.authenticated_user_id()));


--
-- Name: xp_profile select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.xp_profile FOR SELECT USING ((user_id = public.authenticated_user_id()));


--
-- Name: xp_weekly select_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY select_policy ON public.xp_weekly FOR SELECT USING ((user_id = public.authenticated_user_id()));


--
-- Name: shoes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.shoes ENABLE ROW LEVEL SECURITY;

--
-- Name: shopping_list_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.shopping_list_items ENABLE ROW LEVEL SECURITY;

--
-- Name: sleep_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sleep_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: sleep_entry_stages; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sleep_entry_stages ENABLE ROW LEVEL SECURITY;

--
-- Name: sleep_need_calculations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sleep_need_calculations ENABLE ROW LEVEL SECURITY;

--
-- Name: social_blocks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.social_blocks ENABLE ROW LEVEL SECURITY;

--
-- Name: social_comments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.social_comments ENABLE ROW LEVEL SECURITY;

--
-- Name: social_follows; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.social_follows ENABLE ROW LEVEL SECURITY;

--
-- Name: social_likes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.social_likes ENABLE ROW LEVEL SECURITY;

--
-- Name: social_notifications; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.social_notifications ENABLE ROW LEVEL SECURITY;

--
-- Name: social_post_attachments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.social_post_attachments ENABLE ROW LEVEL SECURITY;

--
-- Name: social_post_photos; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.social_post_photos ENABLE ROW LEVEL SECURITY;

--
-- Name: social_posts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.social_posts ENABLE ROW LEVEL SECURITY;

--
-- Name: social_profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.social_profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: social_reports; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.social_reports ENABLE ROW LEVEL SECURITY;

--
-- Name: social_saves; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.social_saves ENABLE ROW LEVEL SECURITY;

--
-- Name: sparky_chat_history; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sparky_chat_history ENABLE ROW LEVEL SECURITY;

--
-- Name: sparky_chats; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sparky_chats ENABLE ROW LEVEL SECURITY;

--
-- Name: symptom_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.symptom_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: symptom_entry_photos; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.symptom_entry_photos ENABLE ROW LEVEL SECURITY;

--
-- Name: symptom_entry_treatments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.symptom_entry_treatments ENABLE ROW LEVEL SECURITY;

--
-- Name: symptom_free_days; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.symptom_free_days ENABLE ROW LEVEL SECURITY;

--
-- Name: training_blocks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.training_blocks ENABLE ROW LEVEL SECURITY;

--
-- Name: training_breaks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.training_breaks ENABLE ROW LEVEL SECURITY;

--
-- Name: external_data_providers update_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY update_policy ON public.external_data_providers FOR UPDATE USING ((((is_public = false) AND (user_id = public.authenticated_user_id())) OR ((is_public = true) AND public.is_admin()))) WITH CHECK ((((is_public = false) AND (user_id = public.authenticated_user_id())) OR ((is_public = true) AND public.is_admin())));


--
-- Name: family_access update_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY update_policy ON public.family_access FOR UPDATE USING (((public.authenticated_user_id() = owner_user_id) AND (NOT is_parent_link))) WITH CHECK (((public.authenticated_user_id() = owner_user_id) AND (NOT is_parent_link) AND ((NOT is_active) OR (NOT public.is_restricted_child(owner_user_id)))));


--
-- Name: food_entries update_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY update_policy ON public.food_entries FOR UPDATE USING (public.has_diary_access(user_id)) WITH CHECK (public.has_diary_access(user_id));


--
-- Name: social_comments update_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY update_policy ON public.social_comments FOR UPDATE USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: social_follows update_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY update_policy ON public.social_follows FOR UPDATE USING ((followee_id = public.authenticated_user_id())) WITH CHECK ((followee_id = public.authenticated_user_id()));


--
-- Name: social_notifications update_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY update_policy ON public.social_notifications FOR UPDATE USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: social_posts update_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY update_policy ON public.social_posts FOR UPDATE USING ((user_id = public.authenticated_user_id())) WITH CHECK (((user_id = public.authenticated_user_id()) AND ((audience = ANY (ARRAY['family'::text, 'private'::text])) OR (NOT public.social_is_child(user_id)))));


--
-- Name: social_profiles update_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY update_policy ON public.social_profiles FOR UPDATE USING ((user_id = public.authenticated_user_id())) WITH CHECK ((user_id = public.authenticated_user_id()));


--
-- Name: user_allergen_preferences; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_allergen_preferences ENABLE ROW LEVEL SECURITY;

--
-- Name: user_badges; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_badges ENABLE ROW LEVEL SECURITY;

--
-- Name: user_calorie_rule_history; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_calorie_rule_history ENABLE ROW LEVEL SECURITY;

--
-- Name: user_coaches; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_coaches ENABLE ROW LEVEL SECURITY;

--
-- Name: user_custom_moods; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_custom_moods ENABLE ROW LEVEL SECURITY;

--
-- Name: user_custom_nutrients; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_custom_nutrients ENABLE ROW LEVEL SECURITY;

--
-- Name: user_custom_symptoms; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_custom_symptoms ENABLE ROW LEVEL SECURITY;

--
-- Name: user_cycle_display_preferences; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_cycle_display_preferences ENABLE ROW LEVEL SECURITY;

--
-- Name: user_dashboard_layouts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_dashboard_layouts ENABLE ROW LEVEL SECURITY;

--
-- Name: user_fasting_preferences; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_fasting_preferences ENABLE ROW LEVEL SECURITY;

--
-- Name: user_goals; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_goals ENABLE ROW LEVEL SECURITY;

--
-- Name: user_ignored_updates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_ignored_updates ENABLE ROW LEVEL SECURITY;

--
-- Name: user_meal_visibilities; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_meal_visibilities ENABLE ROW LEVEL SECURITY;

--
-- Name: user_medication_display_preferences; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_medication_display_preferences ENABLE ROW LEVEL SECURITY;

--
-- Name: user_mood_display_preferences; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_mood_display_preferences ENABLE ROW LEVEL SECURITY;

--
-- Name: user_nutrient_display_preferences; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_nutrient_display_preferences ENABLE ROW LEVEL SECURITY;

--
-- Name: user_nutrient_goal_preferences; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_nutrient_goal_preferences ENABLE ROW LEVEL SECURITY;

--
-- Name: user_oidc_links; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_oidc_links ENABLE ROW LEVEL SECURITY;

--
-- Name: user_preferences; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_preferences ENABLE ROW LEVEL SECURITY;

--
-- Name: user_symptom_options; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_symptom_options ENABLE ROW LEVEL SECURITY;

--
-- Name: user_water_containers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_water_containers ENABLE ROW LEVEL SECURITY;

--
-- Name: user_webhooks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_webhooks ENABLE ROW LEVEL SECURITY;

--
-- Name: vitals_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.vitals_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: water_intake; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.water_intake ENABLE ROW LEVEL SECURITY;

--
-- Name: water_intake_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.water_intake_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: weekly_goal_plans; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.weekly_goal_plans ENABLE ROW LEVEL SECURITY;

--
-- Name: workout_feedback; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workout_feedback ENABLE ROW LEVEL SECURITY;

--
-- Name: workout_link_memories; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workout_link_memories ENABLE ROW LEVEL SECURITY;

--
-- Name: workout_plan_assignment_sets; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workout_plan_assignment_sets ENABLE ROW LEVEL SECURITY;

--
-- Name: workout_plan_template_assignments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workout_plan_template_assignments ENABLE ROW LEVEL SECURITY;

--
-- Name: workout_plan_templates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workout_plan_templates ENABLE ROW LEVEL SECURITY;

--
-- Name: workout_preset_exercise_sets; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workout_preset_exercise_sets ENABLE ROW LEVEL SECURITY;

--
-- Name: workout_preset_exercises; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workout_preset_exercises ENABLE ROW LEVEL SECURITY;

--
-- Name: workout_presets; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workout_presets ENABLE ROW LEVEL SECURITY;

--
-- Name: xp_bests; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.xp_bests ENABLE ROW LEVEL SECURITY;

--
-- Name: xp_daily; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.xp_daily ENABLE ROW LEVEL SECURITY;

--
-- Name: xp_leaderboard_members; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.xp_leaderboard_members ENABLE ROW LEVEL SECURITY;

--
-- Name: xp_profile; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.xp_profile ENABLE ROW LEVEL SECURITY;

--
-- Name: xp_score_queue; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.xp_score_queue ENABLE ROW LEVEL SECURITY;

--
-- Name: xp_weekly; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.xp_weekly ENABLE ROW LEVEL SECURITY;

--
-- Name: SCHEMA auth; Type: ACL; Schema: -; Owner: -
--

GRANT USAGE ON SCHEMA auth TO sparky_app;


--
-- Name: SCHEMA public; Type: ACL; Schema: -; Owner: -
--

GRANT USAGE ON SCHEMA public TO sparky_app;


--
-- Name: SCHEMA system; Type: ACL; Schema: -; Owner: -
--

GRANT USAGE ON SCHEMA system TO sparky_app;


--
-- Name: FUNCTION authenticated_user_id(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.authenticated_user_id() TO sparky_app;


--
-- Name: FUNCTION calculate_mid_sleep(sleep_start_ts bigint, sleep_end_ts bigint); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.calculate_mid_sleep(sleep_start_ts bigint, sleep_end_ts bigint) TO sparky_app;


--
-- Name: FUNCTION can_access_user_data(target_user_id uuid, permission_type text, auth_user_id uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.can_access_user_data(target_user_id uuid, permission_type text, auth_user_id uuid) TO sparky_app;


--
-- Name: FUNCTION can_repost_social_post(p_post_id uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.can_repost_social_post(p_post_id uuid) TO sparky_app;


--
-- Name: FUNCTION can_view_social_post(p_post_id uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.can_view_social_post(p_post_id uuid) TO sparky_app;


--
-- Name: FUNCTION check_family_access(p_family_user_id uuid, p_owner_user_id uuid, p_permission text); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.check_family_access(p_family_user_id uuid, p_owner_user_id uuid, p_permission text) TO sparky_app;


--
-- Name: FUNCTION claim_person_handle(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.claim_person_handle() TO sparky_app;


--
-- Name: FUNCTION cleanup_openfoodfacts_queue_on_opt_out(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.cleanup_openfoodfacts_queue_on_opt_out() TO sparky_app;


--
-- Name: FUNCTION cleanup_openfoodfacts_queue_on_preference_delete(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.cleanup_openfoodfacts_queue_on_preference_delete() TO sparky_app;


--
-- Name: FUNCTION clear_old_chat_history(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.clear_old_chat_history() TO sparky_app;


--
-- Name: FUNCTION create_checkin_policy(table_name text); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.create_checkin_policy(table_name text) TO sparky_app;


--
-- Name: FUNCTION create_default_external_data_providers(p_user_id uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.create_default_external_data_providers(p_user_id uuid) TO sparky_app;


--
-- Name: FUNCTION create_diary_policy(table_name text); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.create_diary_policy(table_name text) TO sparky_app;


--
-- Name: FUNCTION create_global_default_providers(p_admin_user_id uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.create_global_default_providers(p_admin_user_id uuid) TO sparky_app;


--
-- Name: FUNCTION create_library_policy(table_name text, shared_column text, permissions text[]); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.create_library_policy(table_name text, shared_column text, permissions text[]) TO sparky_app;


--
-- Name: FUNCTION create_medication_policy(table_name text); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.create_medication_policy(table_name text) TO sparky_app;


--
-- Name: FUNCTION create_owner_centric_all_policy(table_name text); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.create_owner_centric_all_policy(table_name text) TO sparky_app;


--
-- Name: FUNCTION create_owner_centric_id_policy(table_name text); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.create_owner_centric_id_policy(table_name text) TO sparky_app;


--
-- Name: FUNCTION create_owner_policy(table_name text, id_column text); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.create_owner_policy(table_name text, id_column text) TO sparky_app;


--
-- Name: FUNCTION create_shared_owner_policy(table_name text, id_column text); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.create_shared_owner_policy(table_name text, id_column text) TO sparky_app;


--
-- Name: FUNCTION create_symptom_policy(table_name text); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.create_symptom_policy(table_name text) TO sparky_app;


--
-- Name: FUNCTION create_user_centric_policy(table_name text); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.create_user_centric_policy(table_name text) TO sparky_app;


--
-- Name: FUNCTION create_user_preferences(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.create_user_preferences() TO sparky_app;


--
-- Name: FUNCTION current_user_id(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.current_user_id() TO sparky_app;


--
-- Name: FUNCTION delete_morning_for_removed_sleep_entry(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.delete_morning_for_removed_sleep_entry() FROM PUBLIC;
GRANT ALL ON FUNCTION public.delete_morning_for_removed_sleep_entry() TO sparky_app;


--
-- Name: FUNCTION eligible_openfoodfacts_foods(target_food_ids uuid[], target_user_id uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.eligible_openfoodfacts_foods(target_food_ids uuid[], target_user_id uuid) TO sparky_app;


--
-- Name: FUNCTION exercises_used_by_other_accounts(p_exercise_ids uuid[]); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.exercises_used_by_other_accounts(p_exercise_ids uuid[]) TO sparky_app;


--
-- Name: FUNCTION find_user_by_email(p_email text); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.find_user_by_email(p_email text) TO sparky_app;


--
-- Name: FUNCTION fn_sync_mfa_totp_flag(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.fn_sync_mfa_totp_flag() TO sparky_app;


--
-- Name: FUNCTION fn_sync_user_mfa_global(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.fn_sync_user_mfa_global() TO sparky_app;


--
-- Name: FUNCTION follow_social_handle(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.follow_social_handle() TO sparky_app;


--
-- Name: FUNCTION foods_used_by_other_accounts(p_food_ids uuid[]); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.foods_used_by_other_accounts(p_food_ids uuid[]) TO sparky_app;


--
-- Name: FUNCTION get_accessible_users(p_user_id uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.get_accessible_users(p_user_id uuid) TO sparky_app;


--
-- Name: FUNCTION get_goals_for_date(p_user_id uuid, p_date date); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.get_goals_for_date(p_user_id uuid, p_date date) TO sparky_app;


--
-- Name: FUNCTION handle_new_user(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.handle_new_user() TO sparky_app;


--
-- Name: FUNCTION has_any_meaningful_permission(perms jsonb); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.has_any_meaningful_permission(perms jsonb) TO sparky_app;


--
-- Name: FUNCTION has_checkin_read_access(owner_uuid uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.has_checkin_read_access(owner_uuid uuid) TO sparky_app;


--
-- Name: FUNCTION has_diary_access(owner_uuid uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.has_diary_access(owner_uuid uuid) TO sparky_app;


--
-- Name: FUNCTION has_diary_read_access(owner_uuid uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.has_diary_read_access(owner_uuid uuid) TO sparky_app;


--
-- Name: FUNCTION has_family_access(owner_uuid uuid, perm text); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.has_family_access(owner_uuid uuid, perm text) TO sparky_app;


--
-- Name: FUNCTION has_family_access_or(owner_uuid uuid, perms text[]); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.has_family_access_or(owner_uuid uuid, perms text[]) TO sparky_app;


--
-- Name: FUNCTION has_library_access_with_public(owner_uuid uuid, is_shared boolean, perms text[]); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.has_library_access_with_public(owner_uuid uuid, is_shared boolean, perms text[]) TO sparky_app;


--
-- Name: FUNCTION has_medication_access(owner_uuid uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.has_medication_access(owner_uuid uuid) TO sparky_app;


--
-- Name: FUNCTION has_medication_read_access(owner_uuid uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.has_medication_read_access(owner_uuid uuid) TO sparky_app;


--
-- Name: FUNCTION has_profile_read_access(owner_uuid uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.has_profile_read_access(owner_uuid uuid) TO sparky_app;


--
-- Name: FUNCTION has_symptom_access(owner_uuid uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.has_symptom_access(owner_uuid uuid) TO sparky_app;


--
-- Name: FUNCTION has_symptom_read_access(owner_uuid uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.has_symptom_read_access(owner_uuid uuid) TO sparky_app;


--
-- Name: FUNCTION is_admin(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.is_admin() TO sparky_app;


--
-- Name: FUNCTION is_challenge_member(p_challenge_id uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.is_challenge_member(p_challenge_id uuid) TO sparky_app;


--
-- Name: FUNCTION is_owner_only_custom_category(category_uuid uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.is_owner_only_custom_category(category_uuid uuid) TO sparky_app;


--
-- Name: FUNCTION is_restricted_child(p_user_id uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.is_restricted_child(p_user_id uuid) TO sparky_app;


--
-- Name: FUNCTION keep_child_calorie_floor(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.keep_child_calorie_floor() TO sparky_app;


--
-- Name: FUNCTION keep_child_date_of_birth(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.keep_child_date_of_birth() TO sparky_app;


--
-- Name: FUNCTION keep_child_non_admin(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.keep_child_non_admin() TO sparky_app;


--
-- Name: FUNCTION manage_goal_timeline(p_user_id uuid, p_start_date date, p_calories numeric, p_protein numeric, p_carbs numeric, p_fat numeric, p_water_goal integer, p_saturated_fat numeric, p_polyunsaturated_fat numeric, p_monounsaturated_fat numeric, p_trans_fat numeric, p_cholesterol numeric, p_sodium numeric, p_potassium numeric, p_dietary_fiber numeric, p_sugars numeric, p_vitamin_a numeric, p_vitamin_c numeric, p_calcium numeric, p_iron numeric); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.manage_goal_timeline(p_user_id uuid, p_start_date date, p_calories numeric, p_protein numeric, p_carbs numeric, p_fat numeric, p_water_goal integer, p_saturated_fat numeric, p_polyunsaturated_fat numeric, p_monounsaturated_fat numeric, p_trans_fat numeric, p_cholesterol numeric, p_sodium numeric, p_potassium numeric, p_dietary_fiber numeric, p_sugars numeric, p_vitamin_a numeric, p_vitamin_c numeric, p_calcium numeric, p_iron numeric) TO sparky_app;


--
-- Name: FUNCTION mark_xp_rescore_on_disable(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.mark_xp_rescore_on_disable() TO sparky_app;


--
-- Name: FUNCTION meal_share_link_by_hash(p_code_hash text); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.meal_share_link_by_hash(p_code_hash text) TO sparky_app;


--
-- Name: FUNCTION normalize_openfoodfacts_gtin(raw_code text); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.normalize_openfoodfacts_gtin(raw_code text) TO sparky_app;


--
-- Name: FUNCTION queue_challenge_member_day(p_user_id uuid, p_day date); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.queue_challenge_member_day(p_user_id uuid, p_day date) TO sparky_app;


--
-- Name: FUNCTION queue_challenge_scores(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.queue_challenge_scores() TO sparky_app;


--
-- Name: FUNCTION queue_challenge_scores_for_sets(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.queue_challenge_scores_for_sets() TO sparky_app;


--
-- Name: FUNCTION queue_openfoodfacts_food_updates(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.queue_openfoodfacts_food_updates() TO sparky_app;


--
-- Name: FUNCTION queue_openfoodfacts_variant_deletes(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.queue_openfoodfacts_variant_deletes() TO sparky_app;


--
-- Name: FUNCTION queue_openfoodfacts_variant_inserts(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.queue_openfoodfacts_variant_inserts() TO sparky_app;


--
-- Name: FUNCTION queue_openfoodfacts_variant_updates(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.queue_openfoodfacts_variant_updates() TO sparky_app;


--
-- Name: FUNCTION queue_xp_days(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.queue_xp_days() TO sparky_app;


--
-- Name: FUNCTION queue_xp_days_for_race(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.queue_xp_days_for_race() TO sparky_app;


--
-- Name: FUNCTION queue_xp_days_for_routine(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.queue_xp_days_for_routine() TO sparky_app;


--
-- Name: FUNCTION queue_xp_days_for_sets(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.queue_xp_days_for_sets() TO sparky_app;


--
-- Name: FUNCTION record_calorie_rule_change(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.record_calorie_rule_change() TO sparky_app;


--
-- Name: FUNCTION refresh_openfoodfacts_sync_queue(changed_food_ids uuid[]); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.refresh_openfoodfacts_sync_queue(changed_food_ids uuid[]) TO sparky_app;


--
-- Name: FUNCTION seed_global_providers_for_first_admin(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.seed_global_providers_for_first_admin() TO sparky_app;


--
-- Name: FUNCTION set_app_context(p_user_id uuid, p_authenticated_user_id uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.set_app_context(p_user_id uuid, p_authenticated_user_id uuid) TO sparky_app;


--
-- Name: FUNCTION set_first_user_as_admin(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.set_first_user_as_admin() TO sparky_app;


--
-- Name: FUNCTION set_medication_strength_changed_at(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.set_medication_strength_changed_at() TO sparky_app;


--
-- Name: FUNCTION set_openfoodfacts_backfill_on_global_enable(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.set_openfoodfacts_backfill_on_global_enable() TO sparky_app;


--
-- Name: FUNCTION set_openfoodfacts_backfill_on_preference_insert(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.set_openfoodfacts_backfill_on_preference_insert() TO sparky_app;


--
-- Name: FUNCTION set_openfoodfacts_backfill_on_preference_update(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.set_openfoodfacts_backfill_on_preference_update() TO sparky_app;


--
-- Name: FUNCTION set_updated_at_timestamp(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.set_updated_at_timestamp() TO sparky_app;


--
-- Name: FUNCTION set_user_id(user_id uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.set_user_id(user_id uuid) TO sparky_app;


--
-- Name: FUNCTION sf_try_numeric(txt text); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.sf_try_numeric(txt text) TO sparky_app;


--
-- Name: FUNCTION sf_volume_unit_to_ml(unit text); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.sf_volume_unit_to_ml(unit text) TO sparky_app;


--
-- Name: FUNCTION social_allows_open_follow(p_user_id uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.social_allows_open_follow(p_user_id uuid) TO sparky_app;


--
-- Name: FUNCTION social_avatar_url(p_user_id uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.social_avatar_url(p_user_id uuid) TO sparky_app;


--
-- Name: FUNCTION social_comment_total(p_post_id uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.social_comment_total(p_post_id uuid) TO sparky_app;


--
-- Name: FUNCTION social_follow_counts(p_user_id uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.social_follow_counts(p_user_id uuid) TO sparky_app;


--
-- Name: FUNCTION social_guard_moderation(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.social_guard_moderation() TO sparky_app;


--
-- Name: FUNCTION social_has_family_grant(p_owner uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.social_has_family_grant(p_owner uuid) TO sparky_app;


--
-- Name: FUNCTION social_is_blocked(p_other uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.social_is_blocked(p_other uuid) TO sparky_app;


--
-- Name: FUNCTION social_is_child(p_user_id uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.social_is_child(p_user_id uuid) TO sparky_app;


--
-- Name: FUNCTION social_is_member(p_user_id uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.social_is_member(p_user_id uuid) TO sparky_app;


--
-- Name: FUNCTION social_owns_post(p_post_id uuid); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.social_owns_post(p_post_id uuid) TO sparky_app;


--
-- Name: FUNCTION social_post_row_visible(p_author uuid, p_audience text, p_hidden_at timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.social_post_row_visible(p_author uuid, p_audience text, p_hidden_at timestamp with time zone) TO sparky_app;


--
-- Name: FUNCTION trigger_set_timestamp(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.trigger_set_timestamp() TO sparky_app;


--
-- Name: FUNCTION unaccent(text); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.unaccent(text) TO sparky_app;


--
-- Name: FUNCTION unaccent(regdictionary, text); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.unaccent(regdictionary, text) TO sparky_app;


--
-- Name: FUNCTION unaccent_init(internal); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.unaccent_init(internal) TO sparky_app;


--
-- Name: FUNCTION unaccent_lexize(internal, internal, internal, internal); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.unaccent_lexize(internal, internal, internal, internal) TO sparky_app;


--
-- Name: FUNCTION update_external_data_providers_updated_at(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.update_external_data_providers_updated_at() TO sparky_app;


--
-- Name: FUNCTION update_timestamp(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.update_timestamp() TO sparky_app;


--
-- Name: FUNCTION update_updated_at_column(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.update_updated_at_column() TO sparky_app;


--
-- Name: FUNCTION xp_leaderboard(p_from date, p_to date); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.xp_leaderboard(p_from date, p_to date) TO sparky_app;


--
-- Name: FUNCTION xp_set_leaderboard_hidden(p_hidden boolean); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.xp_set_leaderboard_hidden(p_hidden boolean) TO sparky_app;


--
-- Name: TABLE users; Type: ACL; Schema: auth; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE auth.users TO sparky_app;


--
-- Name: TABLE account; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.account TO sparky_app;


--
-- Name: TABLE account_invites; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.account_invites TO sparky_app;


--
-- Name: TABLE account_recovery_codes; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.account_recovery_codes TO sparky_app;


--
-- Name: TABLE account_recovery_contacts; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.account_recovery_contacts TO sparky_app;


--
-- Name: TABLE account_recovery_requests; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.account_recovery_requests TO sparky_app;


--
-- Name: TABLE account_security_events; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.account_security_events TO sparky_app;


--
-- Name: TABLE action_tags; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.action_tags TO sparky_app;


--
-- Name: TABLE admin_activity_logs; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.admin_activity_logs TO sparky_app;


--
-- Name: TABLE ai_service_settings; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.ai_service_settings TO sparky_app;


--
-- Name: TABLE api_key; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.api_key TO sparky_app;


--
-- Name: TABLE award_events; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.award_events TO sparky_app;


--
-- Name: TABLE backup_settings; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.backup_settings TO sparky_app;


--
-- Name: SEQUENCE backup_settings_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.backup_settings_id_seq TO sparky_app;


--
-- Name: TABLE bike_components; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.bike_components TO sparky_app;


--
-- Name: TABLE bikes; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.bikes TO sparky_app;


--
-- Name: TABLE bowel_movements; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.bowel_movements TO sparky_app;


--
-- Name: TABLE bowel_no_movement_days; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.bowel_no_movement_days TO sparky_app;


--
-- Name: TABLE breathing_patterns; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.breathing_patterns TO sparky_app;


--
-- Name: TABLE challenge_activity_cards; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.challenge_activity_cards TO sparky_app;


--
-- Name: TABLE challenge_daily_scores; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.challenge_daily_scores TO sparky_app;


--
-- Name: TABLE challenge_members; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.challenge_members TO sparky_app;


--
-- Name: TABLE challenge_results; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.challenge_results TO sparky_app;


--
-- Name: TABLE challenge_rule_changes; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.challenge_rule_changes TO sparky_app;


--
-- Name: SEQUENCE challenge_rule_changes_seq_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.challenge_rule_changes_seq_seq TO sparky_app;


--
-- Name: TABLE challenge_score_queue; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.challenge_score_queue TO sparky_app;


--
-- Name: TABLE challenges; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.challenges TO sparky_app;


--
-- Name: TABLE check_in_measurement_sources; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.check_in_measurement_sources TO sparky_app;


--
-- Name: TABLE check_in_measurements; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.check_in_measurements TO sparky_app;


--
-- Name: TABLE check_in_photos; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.check_in_photos TO sparky_app;


--
-- Name: TABLE child_account_parents; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.child_account_parents TO sparky_app;


--
-- Name: TABLE child_accounts; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.child_accounts TO sparky_app;


--
-- Name: TABLE coach_nudges; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.coach_nudges TO sparky_app;


--
-- Name: TABLE coach_profile; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.coach_profile TO sparky_app;


--
-- Name: TABLE custom_categories; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.custom_categories TO sparky_app;


--
-- Name: TABLE custom_food_source_config; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.custom_food_source_config TO sparky_app;


--
-- Name: TABLE custom_measurements; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.custom_measurements TO sparky_app;


--
-- Name: TABLE custom_reports; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.custom_reports TO sparky_app;


--
-- Name: TABLE custom_run_programs; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.custom_run_programs TO sparky_app;


--
-- Name: TABLE cycle_daily_entries; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.cycle_daily_entries TO sparky_app;


--
-- Name: TABLE cycle_settings; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.cycle_settings TO sparky_app;


--
-- Name: TABLE cycle_test_entries; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.cycle_test_entries TO sparky_app;


--
-- Name: TABLE cycles; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.cycles TO sparky_app;


--
-- Name: TABLE daily_completeness_status; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.daily_completeness_status TO sparky_app;


--
-- Name: TABLE daily_health_metrics; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.daily_health_metrics TO sparky_app;


--
-- Name: TABLE daily_sleep_need; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.daily_sleep_need TO sparky_app;


--
-- Name: TABLE daily_walking_loads; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.daily_walking_loads TO sparky_app;


--
-- Name: TABLE day_classification_cache; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.day_classification_cache TO sparky_app;


--
-- Name: TABLE exercise_entries; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.exercise_entries TO sparky_app;


--
-- Name: TABLE exercise_entry_activity_details; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.exercise_entry_activity_details TO sparky_app;


--
-- Name: TABLE exercise_entry_distance_series; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.exercise_entry_distance_series TO sparky_app;


--
-- Name: TABLE exercise_entry_edits; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.exercise_entry_edits TO sparky_app;


--
-- Name: TABLE exercise_entry_gps_points; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.exercise_entry_gps_points TO sparky_app;


--
-- Name: TABLE exercise_entry_hr_zones; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.exercise_entry_hr_zones TO sparky_app;


--
-- Name: TABLE exercise_entry_laps; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.exercise_entry_laps TO sparky_app;


--
-- Name: TABLE exercise_entry_map_lines; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.exercise_entry_map_lines TO sparky_app;


--
-- Name: TABLE exercise_entry_sets; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.exercise_entry_sets TO sparky_app;


--
-- Name: SEQUENCE exercise_entry_sets_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.exercise_entry_sets_id_seq TO sparky_app;


--
-- Name: TABLE exercise_equipment_links; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.exercise_equipment_links TO sparky_app;


--
-- Name: TABLE exercise_movement_guides; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.exercise_movement_guides TO sparky_app;


--
-- Name: TABLE exercise_preset_entries; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.exercise_preset_entries TO sparky_app;


--
-- Name: TABLE exercises; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.exercises TO sparky_app;


--
-- Name: TABLE external_data_providers; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.external_data_providers TO sparky_app;


--
-- Name: TABLE external_provider_types; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.external_provider_types TO sparky_app;


--
-- Name: TABLE family_access; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.family_access TO sparky_app;


--
-- Name: TABLE fasting_logs; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.fasting_logs TO sparky_app;


--
-- Name: TABLE fitness_tests; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.fitness_tests TO sparky_app;


--
-- Name: TABLE food_assistant_operations; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.food_assistant_operations TO sparky_app;


--
-- Name: TABLE food_assistant_preferences; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.food_assistant_preferences TO sparky_app;


--
-- Name: TABLE food_assistant_tasks; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.food_assistant_tasks TO sparky_app;


--
-- Name: TABLE food_entries; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.food_entries TO sparky_app;


--
-- Name: TABLE food_entry_meals; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.food_entry_meals TO sparky_app;


--
-- Name: TABLE food_favorites; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.food_favorites TO sparky_app;


--
-- Name: TABLE food_source_sync_job_items; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.food_source_sync_job_items TO sparky_app;


--
-- Name: TABLE food_source_sync_jobs; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.food_source_sync_jobs TO sparky_app;


--
-- Name: TABLE food_variants; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.food_variants TO sparky_app;


--
-- Name: TABLE foods; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.foods TO sparky_app;


--
-- Name: TABLE garmin_exercise_links; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.garmin_exercise_links TO sparky_app;


--
-- Name: TABLE garmin_water_pushes; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.garmin_water_pushes TO sparky_app;


--
-- Name: TABLE garmin_weight_pushes; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.garmin_weight_pushes TO sparky_app;


--
-- Name: TABLE global_settings; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.global_settings TO sparky_app;


--
-- Name: TABLE goal_presets; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.goal_presets TO sparky_app;


--
-- Name: TABLE gym_machines; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.gym_machines TO sparky_app;


--
-- Name: TABLE health_appointments; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.health_appointments TO sparky_app;


--
-- Name: TABLE health_metric_samples; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.health_metric_samples TO sparky_app;


--
-- Name: TABLE immunizations; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.immunizations TO sparky_app;


--
-- Name: TABLE injection_entries; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.injection_entries TO sparky_app;


--
-- Name: TABLE injuries; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.injuries TO sparky_app;


--
-- Name: TABLE injury_checkins; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.injury_checkins TO sparky_app;


--
-- Name: TABLE intervals_nutrition_pushes; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.intervals_nutrition_pushes TO sparky_app;


--
-- Name: TABLE journal_entries; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.journal_entries TO sparky_app;


--
-- Name: TABLE journal_entry_photos; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.journal_entry_photos TO sparky_app;


--
-- Name: TABLE journal_user_settings; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.journal_user_settings TO sparky_app;


--
-- Name: TABLE jwks; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.jwks TO sparky_app;


--
-- Name: TABLE lab_marker_aliases; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.lab_marker_aliases TO sparky_app;


--
-- Name: TABLE lab_marker_names; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.lab_marker_names TO sparky_app;


--
-- Name: TABLE lab_markers; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.lab_markers TO sparky_app;


--
-- Name: TABLE lab_report_scan_jobs; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.lab_report_scan_jobs TO sparky_app;


--
-- Name: TABLE lab_reports; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.lab_reports TO sparky_app;


--
-- Name: TABLE lab_results; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.lab_results TO sparky_app;


--
-- Name: TABLE meal_copy_operations; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.meal_copy_operations TO sparky_app;


--
-- Name: TABLE meal_foods; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.meal_foods TO sparky_app;


--
-- Name: TABLE meal_plan_template_assignments; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.meal_plan_template_assignments TO sparky_app;


--
-- Name: TABLE meal_plan_templates; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.meal_plan_templates TO sparky_app;


--
-- Name: TABLE meal_plans; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.meal_plans TO sparky_app;


--
-- Name: TABLE meal_share_links; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.meal_share_links TO sparky_app;


--
-- Name: TABLE meal_share_redemptions; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.meal_share_redemptions TO sparky_app;


--
-- Name: TABLE meal_types; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.meal_types TO sparky_app;


--
-- Name: TABLE meals; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.meals TO sparky_app;


--
-- Name: TABLE measurement_sources_seen; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.measurement_sources_seen TO sparky_app;


--
-- Name: TABLE medication_entries; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.medication_entries TO sparky_app;


--
-- Name: TABLE medication_pens; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.medication_pens TO sparky_app;


--
-- Name: TABLE medication_route_types; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.medication_route_types TO sparky_app;


--
-- Name: TABLE medication_schedule_types; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.medication_schedule_types TO sparky_app;


--
-- Name: TABLE medication_schedules; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.medication_schedules TO sparky_app;


--
-- Name: TABLE medication_titration_steps; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.medication_titration_steps TO sparky_app;


--
-- Name: TABLE medication_types; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.medication_types TO sparky_app;


--
-- Name: TABLE medications; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.medications TO sparky_app;


--
-- Name: TABLE mindfulness_sessions; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.mindfulness_sessions TO sparky_app;


--
-- Name: TABLE mood_entries; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.mood_entries TO sparky_app;


--
-- Name: TABLE oauth_access_token; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.oauth_access_token TO sparky_app;


--
-- Name: TABLE oauth_authorization_revocation; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.oauth_authorization_revocation TO sparky_app;


--
-- Name: TABLE oauth_client; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.oauth_client TO sparky_app;


--
-- Name: TABLE oauth_client_assertion; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.oauth_client_assertion TO sparky_app;


--
-- Name: TABLE oauth_client_resource; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.oauth_client_resource TO sparky_app;


--
-- Name: TABLE oauth_consent; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.oauth_consent TO sparky_app;


--
-- Name: TABLE oauth_refresh_token; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.oauth_refresh_token TO sparky_app;


--
-- Name: TABLE oauth_resource; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.oauth_resource TO sparky_app;


--
-- Name: TABLE oidc_providers; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.oidc_providers TO sparky_app;


--
-- Name: SEQUENCE oidc_providers_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.oidc_providers_id_seq TO sparky_app;


--
-- Name: TABLE onboarding_data; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.onboarding_data TO sparky_app;


--
-- Name: TABLE onboarding_status; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.onboarding_status TO sparky_app;


--
-- Name: TABLE openfoodfacts_product_read_rate_limit; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.openfoodfacts_product_read_rate_limit TO sparky_app;


--
-- Name: SEQUENCE openfoodfacts_sync_revision_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.openfoodfacts_sync_revision_seq TO sparky_app;


--
-- Name: TABLE openfoodfacts_sync_queue; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.openfoodfacts_sync_queue TO sparky_app;


--
-- Name: TABLE oral_care_sessions; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.oral_care_sessions TO sparky_app;


--
-- Name: TABLE passkey; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.passkey TO sparky_app;


--
-- Name: TABLE passkey_registration_tickets; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.passkey_registration_tickets TO sparky_app;


--
-- Name: TABLE plate_bars; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.plate_bars TO sparky_app;


--
-- Name: TABLE plate_inventories; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.plate_inventories TO sparky_app;


--
-- Name: TABLE pregnancies; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.pregnancies TO sparky_app;


--
-- Name: TABLE pregnancy_checklist_state; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.pregnancy_checklist_state TO sparky_app;


--
-- Name: TABLE pregnancy_contractions; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.pregnancy_contractions TO sparky_app;


--
-- Name: TABLE pregnancy_kick_sessions; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.pregnancy_kick_sessions TO sparky_app;


--
-- Name: TABLE pregnancy_photos; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.pregnancy_photos TO sparky_app;


--
-- Name: TABLE profiles; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.profiles TO sparky_app;


--
-- Name: TABLE races; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.races TO sparky_app;


--
-- Name: TABLE rate_limit; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.rate_limit TO sparky_app;


--
-- Name: TABLE recipe_food_mappings; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.recipe_food_mappings TO sparky_app;


--
-- Name: TABLE recipe_imports; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.recipe_imports TO sparky_app;


--
-- Name: TABLE recovery_v4_morning_snapshots; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.recovery_v4_morning_snapshots TO sparky_app;


--
-- Name: TABLE routes; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.routes TO sparky_app;


--
-- Name: TABLE run_goals; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.run_goals TO sparky_app;


--
-- Name: TABLE run_programs; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.run_programs TO sparky_app;


--
-- Name: TABLE session; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.session TO sparky_app;


--
-- Name: TABLE shoes; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.shoes TO sparky_app;


--
-- Name: TABLE shopping_list_items; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.shopping_list_items TO sparky_app;


--
-- Name: TABLE sleep_entries; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.sleep_entries TO sparky_app;


--
-- Name: TABLE sleep_entry_stages; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.sleep_entry_stages TO sparky_app;


--
-- Name: TABLE sleep_need_calculations; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.sleep_need_calculations TO sparky_app;


--
-- Name: TABLE social_blocks; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.social_blocks TO sparky_app;


--
-- Name: TABLE social_comments; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.social_comments TO sparky_app;


--
-- Name: TABLE social_follows; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.social_follows TO sparky_app;


--
-- Name: TABLE social_likes; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.social_likes TO sparky_app;


--
-- Name: TABLE social_notifications; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.social_notifications TO sparky_app;


--
-- Name: TABLE social_post_attachments; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.social_post_attachments TO sparky_app;


--
-- Name: TABLE social_post_photos; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.social_post_photos TO sparky_app;


--
-- Name: TABLE social_posts; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.social_posts TO sparky_app;


--
-- Name: TABLE social_profiles; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.social_profiles TO sparky_app;


--
-- Name: TABLE social_reports; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.social_reports TO sparky_app;


--
-- Name: TABLE social_saves; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.social_saves TO sparky_app;


--
-- Name: TABLE sparky_chat_history; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.sparky_chat_history TO sparky_app;


--
-- Name: TABLE sparky_chats; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.sparky_chats TO sparky_app;


--
-- Name: TABLE sso_provider; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.sso_provider TO sparky_app;


--
-- Name: TABLE symptom_entries; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.symptom_entries TO sparky_app;


--
-- Name: TABLE symptom_entry_photos; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.symptom_entry_photos TO sparky_app;


--
-- Name: TABLE symptom_entry_treatments; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.symptom_entry_treatments TO sparky_app;


--
-- Name: TABLE symptom_free_days; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.symptom_free_days TO sparky_app;


--
-- Name: TABLE training_blocks; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.training_blocks TO sparky_app;


--
-- Name: TABLE training_breaks; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.training_breaks TO sparky_app;


--
-- Name: TABLE two_factor; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.two_factor TO sparky_app;


--
-- Name: TABLE "user"; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public."user" TO sparky_app;


--
-- Name: TABLE user_allergen_preferences; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.user_allergen_preferences TO sparky_app;


--
-- Name: TABLE user_badges; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.user_badges TO sparky_app;


--
-- Name: TABLE user_calorie_rule_history; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.user_calorie_rule_history TO sparky_app;


--
-- Name: TABLE user_coaches; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.user_coaches TO sparky_app;


--
-- Name: TABLE user_custom_moods; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.user_custom_moods TO sparky_app;


--
-- Name: TABLE user_custom_nutrients; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.user_custom_nutrients TO sparky_app;


--
-- Name: TABLE user_custom_symptoms; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.user_custom_symptoms TO sparky_app;


--
-- Name: TABLE user_cycle_display_preferences; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.user_cycle_display_preferences TO sparky_app;


--
-- Name: TABLE user_dashboard_layouts; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.user_dashboard_layouts TO sparky_app;


--
-- Name: TABLE user_fasting_preferences; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.user_fasting_preferences TO sparky_app;


--
-- Name: TABLE user_goals; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.user_goals TO sparky_app;


--
-- Name: TABLE user_ignored_updates; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.user_ignored_updates TO sparky_app;


--
-- Name: TABLE user_meal_visibilities; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.user_meal_visibilities TO sparky_app;


--
-- Name: TABLE user_medication_display_preferences; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.user_medication_display_preferences TO sparky_app;


--
-- Name: TABLE user_mood_display_preferences; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.user_mood_display_preferences TO sparky_app;


--
-- Name: TABLE user_nutrient_display_preferences; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.user_nutrient_display_preferences TO sparky_app;


--
-- Name: SEQUENCE user_nutrient_display_preferences_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.user_nutrient_display_preferences_id_seq TO sparky_app;


--
-- Name: TABLE user_nutrient_goal_preferences; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.user_nutrient_goal_preferences TO sparky_app;


--
-- Name: TABLE user_oidc_links; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.user_oidc_links TO sparky_app;


--
-- Name: SEQUENCE user_oidc_links_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.user_oidc_links_id_seq TO sparky_app;


--
-- Name: TABLE user_preferences; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.user_preferences TO sparky_app;


--
-- Name: TABLE user_symptom_options; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.user_symptom_options TO sparky_app;


--
-- Name: TABLE user_water_containers; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.user_water_containers TO sparky_app;


--
-- Name: SEQUENCE user_water_containers_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.user_water_containers_id_seq TO sparky_app;


--
-- Name: TABLE user_webhooks; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.user_webhooks TO sparky_app;


--
-- Name: TABLE v_mctq_analysis; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.v_mctq_analysis TO sparky_app;


--
-- Name: TABLE v_mctq_stats; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.v_mctq_stats TO sparky_app;


--
-- Name: TABLE verification; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.verification TO sparky_app;


--
-- Name: TABLE vitals_entries; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.vitals_entries TO sparky_app;


--
-- Name: TABLE water_intake; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.water_intake TO sparky_app;


--
-- Name: TABLE water_intake_entries; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.water_intake_entries TO sparky_app;


--
-- Name: TABLE weekly_goal_plans; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.weekly_goal_plans TO sparky_app;


--
-- Name: TABLE workout_feedback; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.workout_feedback TO sparky_app;


--
-- Name: TABLE workout_link_memories; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.workout_link_memories TO sparky_app;


--
-- Name: TABLE workout_plan_assignment_sets; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.workout_plan_assignment_sets TO sparky_app;


--
-- Name: SEQUENCE workout_plan_assignment_sets_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.workout_plan_assignment_sets_id_seq TO sparky_app;


--
-- Name: TABLE workout_plan_template_assignments; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.workout_plan_template_assignments TO sparky_app;


--
-- Name: SEQUENCE workout_plan_template_assignments_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.workout_plan_template_assignments_id_seq TO sparky_app;


--
-- Name: TABLE workout_plan_templates; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.workout_plan_templates TO sparky_app;


--
-- Name: SEQUENCE workout_plan_templates_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.workout_plan_templates_id_seq TO sparky_app;


--
-- Name: TABLE workout_preset_exercise_sets; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.workout_preset_exercise_sets TO sparky_app;


--
-- Name: SEQUENCE workout_preset_exercise_sets_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.workout_preset_exercise_sets_id_seq TO sparky_app;


--
-- Name: TABLE workout_preset_exercises; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.workout_preset_exercises TO sparky_app;


--
-- Name: SEQUENCE workout_preset_exercises_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.workout_preset_exercises_id_seq TO sparky_app;


--
-- Name: TABLE workout_presets; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.workout_presets TO sparky_app;


--
-- Name: SEQUENCE workout_presets_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.workout_presets_id_seq TO sparky_app;


--
-- Name: TABLE xp_bests; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.xp_bests TO sparky_app;


--
-- Name: TABLE xp_daily; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.xp_daily TO sparky_app;


--
-- Name: TABLE xp_leaderboard_members; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.xp_leaderboard_members TO sparky_app;


--
-- Name: TABLE xp_profile; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.xp_profile TO sparky_app;


--
-- Name: TABLE xp_score_queue; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.xp_score_queue TO sparky_app;


--
-- Name: SEQUENCE xp_score_queue_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.xp_score_queue_id_seq TO sparky_app;


--
-- Name: TABLE xp_weekly; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.xp_weekly TO sparky_app;


--
-- Name: TABLE food_catalog_items; Type: ACL; Schema: system; Owner: -
--

GRANT SELECT ON TABLE system.food_catalog_items TO sparky_app;


--
-- Name: TABLE food_catalog_sources; Type: ACL; Schema: system; Owner: -
--

GRANT SELECT ON TABLE system.food_catalog_sources TO sparky_app;


--
-- Name: TABLE schema_migrations; Type: ACL; Schema: system; Owner: -
--

GRANT SELECT ON TABLE system.schema_migrations TO sparky_app;


--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: auth; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA auth GRANT ALL ON FUNCTIONS TO sparky_app;


--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: auth; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA auth GRANT SELECT,INSERT,DELETE,UPDATE ON TABLES TO sparky_app;


--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT,USAGE ON SEQUENCES TO sparky_app;


--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO sparky_app;


--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT,INSERT,DELETE,UPDATE ON TABLES TO sparky_app;


--
-- PostgreSQL database dump complete
--

\unrestrict SparkyFitnessSchemaBackup

