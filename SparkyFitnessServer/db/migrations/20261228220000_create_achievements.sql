-- Migration: Achievements (XP, levels, badges, weekly quests, leaderboard)
-- Date: 2026-12-28
-- Re-runnable: every statement is guarded.
--
-- The server scores each person from what they already log or sync and writes
-- the result here; the app role can only read its own rows (see
-- rls_policies.sql). Nothing before a person's start day earns anything.

CREATE TABLE IF NOT EXISTS public.xp_profile (
    user_id UUID NOT NULL PRIMARY KEY REFERENCES public."user"(id) ON DELETE CASCADE,
    -- When Achievements began for them: this migration for an existing account,
    -- sign-up for a new one.
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    -- started_at as their own calendar day, fixed the first time they are scored.
    start_day DATE,
    total_xp INTEGER NOT NULL DEFAULT 0,
    last_seen_level SMALLINT NOT NULL DEFAULT 1,
    -- The running count behind each tiered badge.
    badge_progress JSONB NOT NULL DEFAULT '{}'::jsonb,
    -- Set to have every day from here scored again.
    rescore_from DATE,
    rescore_reason VARCHAR(40),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Everyone here before the feature starts today. A second run must not give a
-- later sign-up a new start, so only the first run fills the table.
INSERT INTO public.xp_profile (user_id)
SELECT u.id FROM public."user" u
 WHERE NOT EXISTS (SELECT 1 FROM public.xp_profile)
ON CONFLICT (user_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.xp_daily (
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    day DATE NOT NULL,
    xp SMALLINT NOT NULL DEFAULT 0,
    -- XP of the weekly quests completed on this day, outside the daily limit.
    quest_xp SMALLINT NOT NULL DEFAULT 0,
    -- The parts of the score and the targets it was measured against.
    detail JSONB NOT NULL DEFAULT '{}'::jsonb,
    -- What quests, streaks and badges count (shared AchievementDayFacts).
    facts JSONB NOT NULL DEFAULT '{}'::jsonb,
    rules_version SMALLINT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, day)
);

CREATE TABLE IF NOT EXISTS public.xp_weekly (
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    -- A Monday.
    week_start DATE NOT NULL,
    -- Targets, fixed when the week was first scored, with their progress.
    quests JSONB NOT NULL DEFAULT '[]'::jsonb,
    active_days SMALLINT NOT NULL DEFAULT 0,
    -- The streak as it stands after this week.
    streak_weeks SMALLINT NOT NULL DEFAULT 0,
    streak_passes SMALLINT NOT NULL DEFAULT 0,
    streak_towards_pass SMALLINT NOT NULL DEFAULT 0,
    used_pass BOOLEAN NOT NULL DEFAULT FALSE,
    rules_version SMALLINT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, week_start)
);

-- The best of each day per lift and per sport. "Best before a day" is then a
-- plain aggregate, so editing an old workout never leaves a stale record.
-- Days before the start day are kept too: they are the mark to beat.
CREATE TABLE IF NOT EXISTS public.xp_bests (
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    kind VARCHAR(10) NOT NULL,
    item_key TEXT NOT NULL,
    day DATE NOT NULL,
    -- kg (estimated one-rep max), metres, or minutes per km.
    value DOUBLE PRECISION NOT NULL,
    attempts SMALLINT NOT NULL,
    name TEXT,
    PRIMARY KEY (user_id, day, kind, item_key),
    CONSTRAINT chk_xp_bests_kind CHECK (kind IN ('lift', 'distance', 'pace'))
);

CREATE TABLE IF NOT EXISTS public.user_badges (
    user_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
    badge VARCHAR(80) NOT NULL,
    tier SMALLINT NOT NULL DEFAULT 1,
    source VARCHAR(20) NOT NULL DEFAULT 'live',
    -- The year shown on an Early Supporter or event badge.
    year SMALLINT,
    earned_on DATE NOT NULL,
    -- For 48 hours after this the badge goes away if its data does.
    awarded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    seen_at TIMESTAMPTZ,
    PRIMARY KEY (user_id, badge, tier),
    CONSTRAINT chk_user_badges_source CHECK (source IN ('live', 'event', 'early_supporter'))
);

-- Limited-time awards from the project's awards/ folder. This copy is the one
-- scoring uses, on every server instance: it stops changing once the event has
-- started anywhere in the world, except for `active`. Rows are never deleted,
-- because a badge someone keeps takes its title and picture from here.
CREATE TABLE IF NOT EXISTS public.award_events (
    id VARCHAR(60) NOT NULL PRIMARY KEY,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    title VARCHAR(60) NOT NULL,
    description VARCHAR(280) NOT NULL,
    starts DATE NOT NULL,
    ends DATE NOT NULL,
    goal VARCHAR(20) NOT NULL,
    target INTEGER NOT NULL,
    icon VARCHAR(20) NOT NULL,
    color VARCHAR(20) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_award_events_dates CHECK (ends >= starts),
    CONSTRAINT chk_award_events_target CHECK (target > 0)
);

-- An award can be attached to a Social post.
ALTER TABLE public.social_post_attachments
    DROP CONSTRAINT IF EXISTS social_post_attachments_kind_check;
ALTER TABLE public.social_post_attachments
    ADD CONSTRAINT social_post_attachments_kind_check
    CHECK (kind IN ('food', 'meal', 'workout', 'day', 'award'));

-- An earlier shape of this unreleased table held a free-text name.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'xp_leaderboard_members'
                AND column_name = 'display_name') THEN
    DROP FUNCTION IF EXISTS public.xp_leaderboard(date, date);
    DROP TABLE public.xp_leaderboard_members;
  END IF;
END $$;

-- The row is the consent to be ranked. The handle is the person's Social
-- handle, or the one they will join Social with.
CREATE TABLE IF NOT EXISTS public.xp_leaderboard_members (
    user_id UUID NOT NULL PRIMARY KEY REFERENCES public."user"(id) ON DELETE CASCADE,
    handle TEXT NOT NULL,
    -- Achievements is turned off on every app, so nobody stays ranked on a
    -- screen they cannot see.
    hidden BOOLEAN NOT NULL DEFAULT FALSE,
    joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_xp_leaderboard_handle CHECK (handle ~ '^[a-z0-9_]{3,30}$')
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_xp_leaderboard_handle
    ON public.xp_leaderboard_members (handle);

-- One owner per handle across Social and the leaderboard. Each table has its
-- own unique index; this covers the other table, under a lock on the handle so
-- two people cannot take it at once.
CREATE OR REPLACE FUNCTION public.claim_person_handle()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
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
$function$;

DROP TRIGGER IF EXISTS claim_handle_social ON public.social_profiles;
CREATE TRIGGER claim_handle_social
    BEFORE INSERT OR UPDATE OF handle ON public.social_profiles
    FOR EACH ROW EXECUTE FUNCTION public.claim_person_handle();
DROP TRIGGER IF EXISTS claim_handle_leaderboard ON public.xp_leaderboard_members;
CREATE TRIGGER claim_handle_leaderboard
    BEFORE INSERT OR UPDATE OF handle ON public.xp_leaderboard_members
    FOR EACH ROW EXECUTE FUNCTION public.claim_person_handle();

-- The board follows a Social handle, and keeps the last one if they leave Social.
CREATE OR REPLACE FUNCTION public.follow_social_handle()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
  UPDATE public.xp_leaderboard_members
     SET handle = NEW.handle
   WHERE user_id = NEW.user_id AND handle <> NEW.handle;
  RETURN NULL;
END;
$function$;

DROP TRIGGER IF EXISTS follow_social_handle ON public.social_profiles;
CREATE TRIGGER follow_social_handle
    AFTER INSERT OR UPDATE OF handle ON public.social_profiles
    FOR EACH ROW EXECUTE FUNCTION public.follow_social_handle();

-- Days to score again. Append-only: no unique key, so two diary writes never
-- wait on each other here, and no foreign key, so a row added while an account
-- is being deleted cannot fail the deletion. The worker removes repeats and
-- skips people who are gone.
CREATE TABLE IF NOT EXISTS public.xp_score_queue (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id UUID NOT NULL,
    day DATE NOT NULL,
    queued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    -- A worker holds the row until then; it is deleted once scored.
    claimed_until TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_xp_score_queue_queued_at
    ON public.xp_score_queue(queued_at);
CREATE INDEX IF NOT EXISTS idx_xp_score_queue_user
    ON public.xp_score_queue(user_id);

-- Reading one person's days had no index to use.
CREATE INDEX IF NOT EXISTS idx_exercise_entries_user_id_entry_date
    ON public.exercise_entries(user_id, entry_date);

-- Admin switch, on by default. While it is off nothing is queued or scored.
ALTER TABLE public.global_settings
    ADD COLUMN IF NOT EXISTS enable_achievements BOOLEAN NOT NULL DEFAULT TRUE;

-- Turning it off marks where scoring has to resume; the days are scored once
-- it is on again. Turning it back on renews the mark, so a run that read it
-- while it was off cannot clear it.
CREATE OR REPLACE FUNCTION public.mark_xp_rescore_on_disable() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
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
DROP TRIGGER IF EXISTS mark_xp_rescore_on_disable ON public.global_settings;
CREATE TRIGGER mark_xp_rescore_on_disable
    AFTER UPDATE ON public.global_settings
    FOR EACH ROW
    WHEN (OLD.enable_achievements IS DISTINCT FROM NEW.enable_achievements)
    EXECUTE FUNCTION public.mark_xp_rescore_on_disable();

-- Queues the days a statement changed, for tables with id, user_id and
-- entry_date. Arguments, both fixed text from this file, with @ standing for
-- the row: the values scoring reads, and which rows matter at all. An update
-- that changes none of those values (a food merge, a shoe)
-- queues nothing.
CREATE OR REPLACE FUNCTION public.queue_xp_days() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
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

DO $do$
DECLARE
  src RECORD;
BEGIN
  FOR src IN
    SELECT * FROM (VALUES
      ('exercise_entries',
       '@.duration_minutes, @.distance, @.exercise_id, @.source, @.category, @.exercise_name, @.exercise_preset_entry_id, @.workout_plan_assignment_id, @.entry_time, @.calorie_link_id, (@.updated_at > @.created_at)',
       '@.exercise_name IS DISTINCT FROM ''Active Calories'''),
      ('exercise_preset_entries',
       '@.finished_at, @.source, (@.updated_at > @.created_at)', 'TRUE'),
      ('check_in_measurements', '@.steps', '@.steps IS NOT NULL'),
      ('daily_health_metrics', '@.total_steps', '@.total_steps IS NOT NULL'),
      ('food_entries',
       '@.quantity, @.serving_size, @.protein, @.water_ml', 'TRUE'),
      ('water_intake_entries', '@.water_ml', 'TRUE'),
      ('medication_entries',
       '@.status, @.dose_amount_snapshot, @.nutrients_snapshot',
       '@.nutrients_snapshot IS NOT NULL'),
      ('sleep_entries',
       -- The last two lines pick which record is the night (mainSleepOrderSql).
       '@.duration_in_seconds, @.time_asleep_in_seconds, @.bedtime, @.wake_time,
        @.deep_sleep_seconds, @.light_sleep_seconds, @.rem_sleep_seconds, @.awake_sleep_seconds,
        @.sleep_score, @.avg_overnight_hrv, @.resting_heart_rate, @.average_spo2_value, @.average_respiration_value, @.avg_sleep_stress, @.body_battery_change', 'TRUE'),
      ('mood_entries', '@.mood_value', 'TRUE'),
      ('mindfulness_sessions', '@.duration_seconds', 'TRUE'),
      ('custom_measurements', '@.value, @.category_id',
       '@.value = ''true'' AND EXISTS (SELECT 1 FROM public.custom_categories c WHERE c.id = @.category_id AND c.is_routine)')
    ) AS t(tbl, cols, keep)
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS queue_xp_days_insert ON public.%I', src.tbl);
    EXECUTE format('CREATE TRIGGER queue_xp_days_insert AFTER INSERT ON public.%I
      REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT
      EXECUTE FUNCTION public.queue_xp_days(%L, %L)', src.tbl, src.cols, src.keep);
    EXECUTE format('DROP TRIGGER IF EXISTS queue_xp_days_update ON public.%I', src.tbl);
    EXECUTE format('CREATE TRIGGER queue_xp_days_update AFTER UPDATE ON public.%I
      REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT
      EXECUTE FUNCTION public.queue_xp_days(%L, %L)', src.tbl, src.cols, src.keep);
    EXECUTE format('DROP TRIGGER IF EXISTS queue_xp_days_delete ON public.%I', src.tbl);
    EXECUTE format('CREATE TRIGGER queue_xp_days_delete AFTER DELETE ON public.%I
      REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT
      EXECUTE FUNCTION public.queue_xp_days(%L, %L)', src.tbl, src.cols, src.keep);
  END LOOP;
END;
$do$;

-- Turning a routine off (or on), or deleting it, changes what its past ticks
-- are worth.
CREATE OR REPLACE FUNCTION public.queue_xp_days_for_routine() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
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

DROP TRIGGER IF EXISTS queue_xp_days_routine ON public.custom_categories;
CREATE TRIGGER queue_xp_days_routine AFTER UPDATE ON public.custom_categories
    FOR EACH ROW
    WHEN (OLD.is_routine IS DISTINCT FROM NEW.is_routine)
    EXECUTE FUNCTION public.queue_xp_days_for_routine();
-- Before the delete, while the ticks are still there to read.
DROP TRIGGER IF EXISTS queue_xp_days_routine_delete ON public.custom_categories;
CREATE TRIGGER queue_xp_days_routine_delete BEFORE DELETE ON public.custom_categories
    FOR EACH ROW
    WHEN (OLD.is_routine)
    EXECUTE FUNCTION public.queue_xp_days_for_routine();

-- Sets carry no owner or day, so both come from the entry. A set removed with
-- its entry finds none: the entry's own trigger queued the day.
CREATE OR REPLACE FUNCTION public.queue_xp_days_for_sets() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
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

DROP TRIGGER IF EXISTS queue_xp_days_insert ON public.exercise_entry_sets;
CREATE TRIGGER queue_xp_days_insert AFTER INSERT ON public.exercise_entry_sets
    REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT
    EXECUTE FUNCTION public.queue_xp_days_for_sets();
DROP TRIGGER IF EXISTS queue_xp_days_update ON public.exercise_entry_sets;
CREATE TRIGGER queue_xp_days_update AFTER UPDATE ON public.exercise_entry_sets
    REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT
    EXECUTE FUNCTION public.queue_xp_days_for_sets();
DROP TRIGGER IF EXISTS queue_xp_days_delete ON public.exercise_entry_sets;
CREATE TRIGGER queue_xp_days_delete AFTER DELETE ON public.exercise_entry_sets
    REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT
    EXECUTE FUNCTION public.queue_xp_days_for_sets();
