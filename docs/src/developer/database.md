# Database Schema & Migrations

This document covers the database structure, schema design, and migration process for SparkyFitness.

**Note:**

- For **authoritative table definitions**, see `db_schema_backup.sql` (SQL source) or `shared/src/schemas/database/` (TypeScript Zod schemas).
- For **security tier classifications and permission mappings**, see [Database Security Tiers](./database-security-tiers).

---

## Database Overview

SparkyFitness uses PostgreSQL 15+ with Row Level Security (RLS) to ensure data isolation between users. The database follows a normalized design with clear relationships between entities.

---

## Schema Design Principles

### Naming Conventions

- **Tables**: Snake case, plural (e.g., `food_entries`, `user_preferences`)
- **Columns**: Snake case (e.g., `created_at`, `user_id`, `total_calories`)
- **Foreign Keys**: `{table_name}_id` format (e.g., `user_id`, `food_item_id`)
- **Indexes**: Descriptive names (e.g., `idx_food_entries_user_date`, `idx_measurements_user_type`)

### Standard Fields

All tables include these audit fields:

- `id` - UUID primary key using `gen_random_uuid()`
- `created_at` - Timestamp with timezone, defaults to `NOW()`
- `updated_at` - Timestamp with timezone, updated via triggers

---

## Row Level Security (RLS)

Every user-specific table has RLS policies to enforce data isolation. PostgreSQL context functions (initialized via `public.set_app_context(userId, authenticatedUserId)` on every connection) control access:

```sql
-- Example: diary logs are readable by delegates with diary read access and
-- writable by delegates with can_manage_diary. rls_policies.sql usually applies
-- this via the create_diary_policy('food_entries') generator, which emits:
ALTER TABLE food_entries ENABLE ROW LEVEL SECURITY;
CREATE POLICY select_policy ON public.food_entries FOR SELECT TO PUBLIC
  USING (has_diary_read_access(user_id));
CREATE POLICY modify_policy ON public.food_entries FOR ALL TO PUBLIC
  USING (has_diary_access(user_id))
  WITH CHECK (has_diary_access(user_id));
```

**Key functions:**

- `current_user_id()` — active profile context (may differ during family delegation; from `app.user_id`)
- `authenticated_user_id()` — the true logged-in actor (never changes; from `app.authenticated_user_id`)
- `can_access_user_data(target_user_id, permission_type, authenticated_user_id())` — resolves a logical permission (`diary`, `checkin`, `medications`, `reports`, plus `*_read` variants) against the `family_access` grant. Domain shortcuts wrap it: `has_diary_read_access`, `has_diary_access`, `has_checkin_read_access`, `has_medication_access`, `has_family_access`.

Cycle and pregnancy tables are owner-only (no delegation). See `SparkyFitnessServer/db/rls_policies.sql` for the complete policy set and the `create_*_policy` generators.

---

## Table Index

Quick reference of all tables by domain and purpose. For detailed security tier, permission type, and access rules, see [Database Security Tiers](./database-security-tiers).

### Authentication & Identity (Tier 1: Owner-Only)

| Table                       | Purpose                                       |
| --------------------------- | --------------------------------------------- |
| `user`                      | Account identity, password hash, email        |
| `session`                   | Active authentication sessions                |
| `api_key`                   | User-generated API keys for external access   |
| `passkey`                   | Passwordless login credentials                |
| `two_factor`                | 2FA recovery codes and secrets                |
| `verification`              | Email verification tokens                     |
| `account_invites`           | Admin invites (token hash, expiry)            |
| `account_recovery_codes`    | Hashed one-time recovery codes                |
| `account_recovery_contacts` | Trusted contact per user                      |
| `account_recovery_requests` | Contact-started resets and their wait         |
| `account_security_events`   | Account history                               |
| `child_accounts`            | Child accounts and the day parent access ends |
| `child_account_parents`     | Parents of a child account                    |
| `account`                   | Auth credentials and email accounts           |

### MCP OAuth (System-Only)

| Table                            | Purpose                                                          |
| -------------------------------- | ---------------------------------------------------------------- |
| `jwks`                           | OAuth signing key pairs                                          |
| `oauth_client`                   | Registered OAuth clients and redirect/authentication metadata    |
| `oauth_resource`                 | Protected resources, scopes, token lifetimes, and signing policy |
| `oauth_client_resource`          | Client-to-resource associations                                  |
| `oauth_refresh_token`            | Refresh tokens, rotation state, scopes, and session/user links   |
| `oauth_access_token`             | Access tokens, scopes, resource grants, and revocation state     |
| `oauth_consent`                  | User consent grants                                              |
| `oauth_authorization_revocation` | Per-user/client OAuth JWT revocation watermarks                  |
| `oauth_client_assertion`         | Client assertion replay-protection records                       |

These tables are managed by Better Auth and are not exposed through family sharing or profile delegation. Better Auth's Kysely adapter serializes its `string[]` fields as JSON text, so OAuth list columns are PostgreSQL `text` values containing JSON arrays rather than native `text[]` columns.

### Food & Nutrition (Tier 2/3: Owner-Write, Delegate-Read/Write)

| Table                            | Purpose                                                                                                |
| -------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `foods`                          | Custom food items created by user                                                                      |
| `food_variants`                  | Serving size options for foods                                                                         |
| `food_entries`                   | Logged meals/calories for the day                                                                      |
| `food_entry_meals`               | Meal details associated with logged entries                                                            |
| `meal_copy_operations`           | Completed meal copy request IDs for safe retries                                                       |
| `meals`                          | Custom meal templates                                                                                  |
| `meal_foods`                     | Ingredients assigned to meals                                                                          |
| `meal_types`                     | Custom meal type definitions (breakfast, lunch, etc.)                                                  |
| `meal_plans`                     | Dated meal planner lines (a meal, food or note on a day and meal type; logged on request)              |
| `meal_plan_templates`            | Reusable meal plan templates (supports multiple active plans per user)                                 |
| `meal_plan_template_assignments` | Scheduled meal templates to calendar                                                                   |
| `meal_plan_assignment_sets`      | Sets within assigned meal plans                                                                        |
| `meal_share_links`               | Share links for a copy of a meal: code hash, encrypted code, expiry and a frozen snapshot (owner-only) |
| `meal_share_redemptions`         | The copy a person got from a meal share link, so opening the link again returns it (owner-only)        |

### Recipe Ingredient Imports (Tier 1: Owner-Only)

| Table                  | Purpose                                                                                                                                                                                                                                                                                                                |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `recipe_imports`       | Mealie source provenance, reviewed mappings, meal fingerprint and explicit nutrition sync status for an ordinary reusable meal. The private source JSON optionally stores a versioned content/nutrition baseline; it is excluded from the strict public source DTO. Legacy rows retain full-source fingerprint checks. |
| `recipe_food_mappings` | Confirmed food mappings reused against current quantities only for unique, unchanged source preparation contexts. Ambiguous repeated contexts require individual review.                                                                                                                                               |

### Exercise & Workouts (Tier 1/2/3: Owner-Only, Owner-Write, or Delegate-Read/Write)

| Table                               | Purpose                                                                                                                                            |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `exercises`                         | Custom exercises created by user                                                                                                                   |
| `exercise_entries`                  | Logged exercises for the day                                                                                                                       |
| `workout_link_memories`             | Workout links to make again after a re-sync                                                                                                        |
| `exercise_preset_entries`           | Logged workout presets for the day                                                                                                                 |
| `exercise_entry_sets`               | Reps, weights, and sets completed                                                                                                                  |
| `exercise_entry_activity_details`   | Heart rate, distance, activity data                                                                                                                |
| `shoes`                             | Running-shoe inventory with retirement mileage; linked from `exercise_entries.shoe_id`                                                             |
| `shopping_list_items`               | A person's shopping list, one line per thing to buy, merged by food or name and unit (owner-only)                                                  |
| `injuries`                          | Injuries a person follows (owner-only)                                                                                                             |
| `injury_checkins`                   | 0 to 10 pain ratings of an injury (owner-only)                                                                                                     |
| `live_shares`                       | Live location links with their newest position (owner-only, erased when sharing ends)                                                              |
| `bikes`                             | Bike inventory with distance and moving time from linked rides; linked from `exercise_entries.bike_id`                                             |
| `bike_components`                   | Per-bike components with install date, expected life and wear; replaced parts stay as retired history                                              |
| `plate_inventories`                 | Bars and plates a person owns, for the plate calculator (one row per user)                                                                         |
| `plate_bars`                        | One row per bar of a plate inventory, keyed by user and bar id, so exercises can link to a bar                                                     |
| `exercise_equipment_links`          | The bar or plate-loaded machine a person uses for an exercise (one per user and exercise)                                                          |
| `exercise_movement_guides`          | A person's own movement guide per exercise for camera rep counting (joint, side, view, ranges; never video)                                        |
| `gym_machines`                      | Gym machines with number and settings; linked from `workout_preset_exercises.machine_id`                                                           |
| `action_tags`                       | NFC tags: a random tag code plus the saved action a tap runs (owner-only)                                                                          |
| `exercise_entry_laps`               | Lap split intervals for workouts                                                                                                                   |
| `exercise_entry_hr_zones`           | Heart-rate time-in-zone splits per workout                                                                                                         |
| `exercise_entry_distance_series`    | Distance-against-time rows for an indoor entry with no route, behind its pace chart. One row per workout (`points` is JSONB)                       |
| `exercise_entry_edits`              | Trims of recorded activities, with the original recording for undo                                                                                 |
| `exercise_entry_gps_points`         | GPS trackpoints & second-by-second telemetry. One row per workout (the `points` column holds the whole track as JSONB), not one row per trackpoint |
| `workout_presets`                   | Custom workout/preset templates                                                                                                                    |
| `workout_preset_exercises`          | Exercises assigned to presets                                                                                                                      |
| `workout_preset_exercise_sets`      | Reps/sets configured in presets                                                                                                                    |
| `workout_plan_templates`            | Templates for weekly and sequential workout schedules                                                                                              |
| `workout_plan_template_assignments` | Scheduled workout templates (weekday or ordered sequence)                                                                                          |
| `workout_plan_assignment_sets`      | Sets within assigned workout plans                                                                                                                 |
| `workout_feedback`                  | Session / per-exercise workout feedback (difficulty, pain flag and note) behind adaptive suggestions                                               |

### Measurements & Health (Tier 1/3: Owner-Only or Delegate-Write)

| Table                           | Purpose                                                                                                                                                                                                                                                              |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `check_in_measurements`         | Weight, body composition, BMR, circumference measurements, and resting heart rate                                                                                                                                                                                    |
| `check_in_measurement_sources`  | The source of each check-in value                                                                                                                                                                                                                                    |
| `measurement_sources_seen`      | Synced sources that have sent body measurements or daily Active Calories                                                                                                                                                                                             |
| `check_in_photos`               | Progress photos                                                                                                                                                                                                                                                      |
| `custom_measurements`           | User-defined custom measurement types                                                                                                                                                                                                                                |
| `custom_categories`             | User-defined measurement categories. A yes/no category can be a routine (`is_routine` plus schedule, group, notes and reminder columns)                                                                                                                              |
| `water_intake`                  | Total water logged for the day                                                                                                                                                                                                                                       |
| `water_intake_entries`          | Individual logged water cups                                                                                                                                                                                                                                         |
| `water_containers`              | Configured container sizes                                                                                                                                                                                                                                           |
| `daily_completeness_status`     | Explicit per-day confirmations for Food, Drinks, Medication and Supplements (`complete`, `complete_none`, `partial`); unconfirmed days are derived from logged entries                                                                                               |
| `journal_entries`               | Owner-only journal notes with a title, entry time, Markdown text, entry type (standard keys `reflection`, `fitness`, `nutrition`, `wellness`, `general` or a custom name), tags and draft flag, never shared with family delegates and separate from symptom entries |
| `journal_entry_photos`          | Owner-only private pictures placed inside journal notes (file path and saved display size)                                                                                                                                                                           |
| `journal_user_settings`         | Owner-only journal settings: custom reflection prompts (`journal_prompts`, null uses the built-in defaults) for the Journal editor; never shared or delegated                                                                                                        |
| `sleep_entries`                 | Sleep logs (bedtime, wake time). `sleep_score` is only what a device reported; `sparky_sleep_score` is Sparky's own score for every night                                                                                                                            |
| `sleep_entry_stages`            | Sleep stage breakdowns (REM, Deep, Light)                                                                                                                                                                                                                            |
| `sleep_need_calculations`       | AI sleep need calculations                                                                                                                                                                                                                                           |
| `daily_sleep_need`              | Sleep goals calculated for the day                                                                                                                                                                                                                                   |
| `daily_walking_loads`           | Walking load worked out per day from step samples, saved so reports load faster. Derived data, checked against the steps and workouts on every read; safe to empty                                                                                                   |
| `health_metric_samples`         | Intraday wearable telemetry — heart rate, HRV, respiration, SpO2, stress, body battery, skin temperature, blood glucose, steps per interval. One JSONB-bucketed row per user/metric/day/provider (not one row per sample)                                            |
| `recovery_v4_morning_snapshots` | Private, immutable morning result per local wake date. The owner can delete it with synced data.                                                                                                                                                                     |
| `vitals_entries`                | Blood pressure, blood glucose, temperature, and pulse logs                                                                                                                                                                                                           |
| `daily_health_metrics`          | Daily automated wearable summary, scores, and source-timed total calories                                                                                                                                                                                            |

### Fasting, Mood, Medications, & Symptoms (Tier 1/3: Owner-Only or Delegate-Write)

| Table                        | Purpose                                                                                                                                                                                                                                                                                                                    |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fasting_logs`               | Fasting timeline logs (start/end fast, plus optional outcome, reasons, difficulty and note)                                                                                                                                                                                                                                |
| `user_fasting_preferences`   | Intermittent fasting targets, auto-calculation config, and alert timing                                                                                                                                                                                                                                                    |
| `mood_entries`               | Logged mood check-ins, several per day: optional mood, energy and focus ratings, tags and journal notes, with a timestamp and a `source` (`manual`, `garmin` or `import`)                                                                                                                                                  |
| `mindfulness_sessions`       | Logged mindfulness, meditation, and breathwork sessions                                                                                                                                                                                                                                                                    |
| `breathing_patterns`         | Saved patterns of the breathing guide: a name and the seconds to inhale, hold, exhale and hold                                                                                                                                                                                                                             |
| `oral_care_sessions`         | Brushing, flossing, mouthwash, tongue cleaning and custom ("other") oral care sessions, logged in Sparky (`manual`, `timer`) or synced from Apple Health; a synced sample upserts on `(user_id, provider, external_id)`. The daily brushing goal is `user_preferences.oral_care_daily_target` / `oral_care_target_seconds` |
| `lab_markers`                | A user's own lab markers with optional default reference range (built-in markers are defined in `@workspace/shared`)                                                                                                                                                                                                       |
| `lab_results`                | Lab results with their own unit and reference range, for built-in or custom markers, and an optional `fasting` flag (NULL when not recorded)                                                                                                                                                                               |
| `lab_marker_aliases`         | Names or built-in marker keys merged into another marker; import and result creation follow them so merged duplicates do not come back                                                                                                                                                                                     |
| `lab_marker_names`           | A user's own name for a built-in lab marker, shown in place of the catalog name and matched on import                                                                                                                                                                                                                      |
| `lab_reports`                | One group of results linked by `report_id`. `origin` distinguishes imports from manual groups. `client_request_id` makes retries safe. Optional local collection time and a revision belong to the report. Each new linked result has a row position.                                                                      |
| `immunizations`              | One vaccine a person has had (name, date, dose, lot, administered by, optional next-due date)                                                                                                                                                                                                                              |
| `user_custom_moods`          | User-defined mood tags (icon/color)                                                                                                                                                                                                                                                                                        |
| `medications`                | Custom medication inventory lists                                                                                                                                                                                                                                                                                          |
| `medication_schedules`       | Reminders and schedules for medications                                                                                                                                                                                                                                                                                    |
| `medication_entries`         | Logs of medications taken                                                                                                                                                                                                                                                                                                  |
| `medication_pens`            | Trackers for medication delivery pens                                                                                                                                                                                                                                                                                      |
| `medication_titration_steps` | Automated titration dosage plans                                                                                                                                                                                                                                                                                           |
| `injection_entries`          | Injection logs (site, time, etc.)                                                                                                                                                                                                                                                                                          |
| `user_custom_symptoms`       | Symptom definitions (template, sections, custom fields)                                                                                                                                                                                                                                                                    |
| `symptom_entries`            | Symptom quick logs and episodes (also holds cycle-hub symptoms, `source = 'cycle'`)                                                                                                                                                                                                                                        |
| `user_symptom_options`       | Pick-list library: locations, qualities, associated symptoms, triggers, relief methods                                                                                                                                                                                                                                     |
| `symptom_entry_treatments`   | Medications and relief methods used for a symptom entry, with effectiveness                                                                                                                                                                                                                                                |
| `symptom_entry_photos`       | Photos attached to a symptom entry                                                                                                                                                                                                                                                                                         |
| `symptom_free_days`          | Explicit "no symptoms today" markers                                                                                                                                                                                                                                                                                       |
| `bowel_movements`            | Bowel movements: Bristol type, time, amount, colour, urgency, pain and flags                                                                                                                                                                                                                                               |
| `bowel_no_movement_days`     | Days marked "no movement", a real zero unlike a day with nothing logged                                                                                                                                                                                                                                                    |

### Social (Tier 2: Audience-Checked)

Access rules are in [Database Security Tiers](/developer/database-security-tiers); leaving Social removes the profile and what it posted but keeps blocks, mutes and reports, and deleting the account removes all of them.

| Table                     | Purpose                                                        |
| ------------------------- | -------------------------------------------------------------- |
| `social_profiles`         | Who joined Social: handle, display name, bio, default audience |
| `social_follows`          | Follows and pending follow requests                            |
| `social_blocks`           | Blocked and muted people                                       |
| `social_posts`            | Posts and re-shares                                            |
| `social_post_attachments` | Shared meal, food or workout snapshots                         |
| `social_post_photos`      | Photos of a post                                               |
| `social_comments`         | Comments and one level of replies                              |
| `social_likes`            | Likes on posts and comments                                    |
| `social_saves`            | Saved posts                                                    |
| `social_notifications`    | The notification list                                          |
| `social_reports`          | Reported posts, comments and people                            |

### Challenges (Tier 2: Member-Read, Server-Write)

Written only by the server (owner pool) after `services/challengeService.ts` has checked membership or the host role; members read them through `is_challenge_member(challenge_id)`. Family delegation never applies.

| Table                      | Purpose                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `challenges`               | A challenge: host, name, `rules` JSONB (the shared versioned `challengeRulesSchema`), start and end dates, the time zone that decides when a period is over, member limit, late joining, the sha256 of the current invite code and its expiry, and `frozen_period_starts` (the periods already frozen, kept here so an account deletion never reopens one) |
| `challenge_members`        | Who is in a challenge (`host` or `member`), the display name other members see, the personal goal type and `share_routes` (off by default). Leaving deletes the row and, by cascade, the member's scores, cards and queued days                                                                                                                            |
| `challenge_daily_scores`   | One member's computed value for one day (points parts, minutes, steps, workouts, and a `detail` breakdown); read by standings                                                                                                                                                                                                                              |
| `challenge_activity_cards` | The per-workout summary members see (type, name, minutes, distance in metres, pace, heart rate, points); deleted with the workout                                                                                                                                                                                                                          |
| `challenge_results`        | A finished period frozen once its 48 h late-sync window has passed, one row per member; never rewritten; removed with the member's account                                                                                                                                                                                                                 |
| `challenge_rule_changes`   | Every rules change with the day it takes effect (the challenge start, or the next period once running), visible to all members                                                                                                                                                                                                                             |
| `challenge_score_queue`    | Member-days waiting to be scored again, filled by the `queue_challenge_scores` triggers (workouts, sets checked off, sessions finished, steps), rules changes and the nightly catch-up; drained by the score job. Deny-all to the app role                                                                                                                 |

### Achievements (Owner-Read, Server-Write)

XP, levels, badges, weekly quests and the opt-in leaderboard. Written only by the server (owner pool) from `services/achievementService.ts`; a person reads only their own rows and family delegation never applies. Values and formulas live in `shared/src/achievements/`.

| Table                    | Purpose                                                                                                                                                                                                                  |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `xp_profile`             | When Achievements began for the person, their start day, total XP, last level seen, badge counts, and `rescore_from` (set it to have every day from there scored again)                                                  |
| `xp_daily`               | One scored day: XP, quest XP completed that day, `detail` (each part and the targets it was measured against), `facts` for quests and badges, and the rules version                                                      |
| `xp_weekly`              | One Monday-to-Sunday week: quest targets fixed when the week was first scored, their progress, and the streak and rest-week passes after it                                                                              |
| `xp_bests`               | The best of each day per lift and per sport, including days before the start day, so "best before a day" is a plain aggregate                                                                                            |
| `user_badges`            | Badges earned, with tier, day and when they were seen. A live badge under 48 hours old goes away with its data; Early Supporter and closed events stay                                                                   |
| `xp_score_queue`         | Changed days waiting to be scored, appended by the `queue_xp_days` triggers. No unique key and no foreign key, so diary writes never wait on each other and account deletion cannot fail on it. Deny-all to the app role |
| `xp_leaderboard_members` | People who joined the leaderboard and their handle; the row is the consent                                                                                                                                               |
| `award_events`           | Limited-time events read from `awards/index.json`; the same for everyone, written only by the server                                                                                                                     |

### Cycle & Pregnancy (Tier 1: Owner-Only)

| Table                        | Purpose                                                                                                                                                                                                                                           |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cycles`                     | Menstrual cycle history records                                                                                                                                                                                                                   |
| `cycle_settings`             | Cycle hub settings (mode, parameters)                                                                                                                                                                                                             |
| `cycle_daily_entries`        | Per-day cycle logs (flow, BBT, mood, etc.)                                                                                                                                                                                                        |
| `cycle_test_entries`         | Ovulation and pregnancy test logs                                                                                                                                                                                                                 |
| `pregnancies`                | Pregnancy records (due date, status)                                                                                                                                                                                                              |
| `run_programs`               | A person's run program, their place in it, its Diary schedule, goal date, adjustments to it and which diary entries its workouts were done as                                                                                                     |
| `run_goals`                  | A person's weekly running distance target and which race they are counting down to                                                                                                                                                                |
| `races`                      | A person's race log: coming and past races, goal and official times, place and the linked run                                                                                                                                                     |
| `training_breaks`            | A person's time off from training: dates, reason and how they came back                                                                                                                                                                           |
| `garmin_water_pushes`        | How much water this app has added to Garmin Connect's hydration total for each day, one row per user per day, so only the change is sent and the Garmin sync can take it back off Garmin's total                                                  |
| `garmin_exercise_links`      | The exercise last sent to Garmin Connect under each Garmin exercise code, one row per user per code, so a synced workout is logged under the exercise that was sent instead of a new one                                                          |
| `training_blocks`            | A person's season: the ordered blocks of training that lead up to a race, each with its run and lifting days, waiting to be started into `run_programs`                                                                                           |
| `garmin_weight_pushes`       | The weight and body fat last sent to Garmin Connect for each day, one row per user per day, so a weigh-in is sent once and a changed value is sent again                                                                                          |
| `intervals_nutrition_pushes` | The daily nutrition totals (kcal, protein, carbohydrates, fat) last accepted by Intervals.icu for each day, one row per user per day, so pushing and removal only touch values SparkyFitness wrote                                                |
| `custom_run_programs`        | A person's own run or walk plans: a name, the activity and an ordered list of workouts, each a list of timed steps. Starting one copies it into `run_programs`                                                                                    |
| `exercise_entry_map_lines`   | Each recorded track thinned to at most 200 points for the activity map. Derived from `exercise_entry_gps_points`, refilled when `track_revision` changes, and deleted with the track                                                              |
| `fitness_tests`              | A person's running fitness tests (5K time trial, 30-minute run, Cooper test): measurements, whether it was run outdoors or on a treadmill (and the incline), result, the training paces derived from them and the recorded activity it was run as |
| `routes`                     | A person's saved routes: name, activity, source (drawn, GPX, activity), distance, elevation gain, a simplified track of points and optional turn cues                                                                                             |
| `pregnancy_kick_sessions`    | Fetal kick-counter sessions                                                                                                                                                                                                                       |
| `pregnancy_contractions`     | Contraction timer logs                                                                                                                                                                                                                            |
| `pregnancy_photos`           | Bump photo journal                                                                                                                                                                                                                                |
| `pregnancy_checklist_state`  | Weekly pregnancy checklist completion                                                                                                                                                                                                             |
| `health_appointments`        | Prenatal and other health appointments                                                                                                                                                                                                            |

### User Preferences & Settings (Tier 2: Owner-Only Write, Delegate-Read)

| Table                                 | Purpose                                                                                                                                                                                                               |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `profiles`                            | User full name, height, display metrics                                                                                                                                                                               |
| `user_preferences`                    | Unit, formatting, chart display, heart rate zone, weight trend smoothing (`weight_trend_smoothing`, `weight_trend_ema_alpha`, display only), optional feature (`feature_choices`, per platform) preferences           |
| `user_nutrient_display_preferences`   | Nutrient column display preferences                                                                                                                                                                                   |
| `user_meal_visibilities`              | Visibility settings for meals                                                                                                                                                                                         |
| `user_goals`                          | Active daily calorie/macro goals                                                                                                                                                                                      |
| `user_custom_nutrients`               | Custom nutrient definitions                                                                                                                                                                                           |
| `user_nutrient_goal_preferences`      | Per-user minimum/maximum/target goal direction override per nutrient (predefined or custom)                                                                                                                           |
| `user_water_containers`               | Configured container sizes                                                                                                                                                                                            |
| `custom_reports`                      | A person's saved Custom reports (Reports > Custom, web): a name and a validated JSON config of up to six metric or formula series, chart options and bucket. Owner-only, up to 50 per person, names unique per person |
| `lab_report_scan_jobs`                | A lab report scan running or finished on the server while the app polls it (#3954): status, the reviewable result or the error. Owner-only; the result is deleted once read and every row expires after an hour       |
| `food_source_sync_jobs`               | Bulk "Sync from source" job for one person: chosen options, progress counts and final status. Owner-only; finished jobs are swept after 7 days                                                                        |
| `food_source_sync_job_items`          | One food inside a `food_source_sync_jobs` job: snapshot name, claim state, outcome and skip/fail reason. Owner-only; deleted with the job                                                                             |
| `user_calorie_rule_history`           | Calorie settings in force from each change on, so past days keep their target                                                                                                                                         |
| `user_dashboard_layouts`              | Rearranged dashboard widget positions, and the main web tabs a person hid (`page_key` `web-tabs`)                                                                                                                     |
| `user_medication_display_preferences` | GLP-1/Medication display preferences                                                                                                                                                                                  |
| `user_mood_display_preferences`       | Mood picker visibility settings                                                                                                                                                                                       |
| `user_cycle_display_preferences`      | Cycle dashboard tile visibility                                                                                                                                                                                       |
| `user_allergen_preferences`           | Allergen preferences                                                                                                                                                                                                  |
| `user_ignored_updates`                | Records of skipped release updates                                                                                                                                                                                    |

### AI & Chat (Tier 1: Owner-Only)

| Table                        | Purpose                                                                    |
| ---------------------------- | -------------------------------------------------------------------------- |
| `sparky_chat_history`        | AI Assistant chat messages and history                                     |
| `sparky_chats`               | AI Assistant chats: title and account worked in                            |
| `coach_profile`              | AI coaches: shared "About me", check-in times, daily message limit, pause  |
| `user_coaches`               | AI coaches a person switched on or created, with rule changes and settings |
| `coach_nudges`               | Messages AI coaches sent, why, and whether they were read                  |
| `food_assistant_preferences` | Explicit lasting food preferences, independently editable and forgettable  |
| `food_assistant_tasks`       | Versioned food tasks, recoverable recipe ingredients and source evidence   |
| `food_assistant_operations`  | Idempotent task operations and before/after checkpoints                    |
| `ai_service_settings`        | User-defined custom assistant configurations                               |

### Admin & System (Tier 1: Admin-Only or Public)

| Table                                   | Purpose                                                                                                                                                                                                                                  |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `global_settings`                       | Application feature flags and config (including `enable_challenges` and `enable_achievements`, the Challenges and Achievements switches, on by default, and `enable_live_sharing`, the live location switch, also on by default)                                                                                  |
| `custom_food_source_config`             | Singleton admin-configured HTTP/JSON food search source (URL template, method, encrypted headers, dot-path response mapping); secrets are masked in API responses                                                                        |
| `sso_provider`                          | Active Single Sign-On providers                                                                                                                                                                                                          |
| `oidc_providers`                        | OpenID Connect integration settings                                                                                                                                                                                                      |
| `external_provider_types`               | Search provider configurations (FatSecret, USDA, Canadian Nutrient File, Livsmedelsverket)                                                                                                                                               |
| `external_data_providers`               | Configured API integration credentials, including personal or global Open Food Facts accounts                                                                                                                                            |
| `openfoodfacts_product_read_rate_limit` | Singleton lease and cooldown coordinating Open Food Facts product reads across server instances                                                                                                                                          |
| `openfoodfacts_sync_queue`              | Dormant revision-aware automatic upload state and retained history; unused by manual contributions                                                                                                                                       |
| `rate_limit`                            | Sign-in rate limit counters shared across server instances                                                                                                                                                                               |
| `system.rate_limit_windows`             | Per-address limits of the server's own routes (`middleware/ipRateLimit.ts`) shared across server instances                                                                                                                               |
| `system.scheduled_jobs`                 | The latest tick of each scheduled job and the server instance that ran it (`services/scheduledJobs.ts`), so each tick runs on one instance                                                                                               |
| `system.bulk_imports`                   | Progress of the latest Canadian Nutrient File and Livsmedelsverket import per user (`services/bulkImports.ts`), so any server instance reports it                                                                                        |
| `system.food_catalog_sources`           | One row per mass-imported food database (BLS, Fineli and Matvaretabellen, #3478): active release version, languages, nutrient dictionary and standard-column mapping                                                                     |
| `system.food_catalog_items`             | The foods of each catalog release, nutrients as published per 100 g/ml (`models/foodCatalogRepository.ts`); searched like an API provider, not bulk-copied into user libraries (saving one food from a search works as for any provider) |
| `system.rls_policy_state`               | The last `rls_policies.sql` apply (`utils/applyRlsPolicies.ts`), so startup skips an unchanged one                                                                                                                                       |
| `medication_types`                      | Medication categories lookup                                                                                                                                                                                                             |
| `medication_route_types`                | Medication administration routes lookup                                                                                                                                                                                                  |
| `medication_schedule_types`             | Medication scheduling frequencies lookup                                                                                                                                                                                                 |
| `admin_activity_logs`                   | Admin action audits                                                                                                                                                                                                                      |
| `day_classification_cache`              | Daily summary caching logs                                                                                                                                                                                                               |

### Internal & Shared (Tier 2: Owner-Only or System)

| Table               | Purpose                                  |
| ------------------- | ---------------------------------------- |
| `onboarding_data`   | Initial user onboarding metrics          |
| `onboarding_status` | User onboarding status                   |
| `family_access`     | Sharing rules and delegation credentials |
| `backup_settings`   | Automated database backup settings       |

---

## Provider Credentials (`external_data_providers`)

Integration credentials are stored **encrypted, not in the plaintext columns**. This
trips up most people writing their first provider.

`external_data_providers` has both plaintext (`app_id`, `app_key`) and encrypted
(`encrypted_app_id` / `app_id_iv` / `app_id_tag`, and the matching `app_key` triplet)
columns. The plaintext columns are legacy and **stay `NULL`** — reading them returns
nothing even for a provider that is configured and syncing correctly, which surfaces
as a misleading "email is missing" or "API key is missing" error on a row that
genuinely has one.

Open Food Facts contributions in the first release use explicit owner-only preview
and confirmation endpoints at `/api/v2/foods/:foodId/openfoodfacts/preview` and
`/api/v2/foods/:foodId/openfoodfacts/contribute`. The server-wide
`allow_openfoodfacts_contributions` gate makes this available; it does not grant
publication consent. The authenticated actor must own the food, have an active
personal account or eligible global fallback, and confirm the exact data and own
photo. A short-lived signed preview binds the food, outgoing fields, sanitized
image, product language, provider configuration and public product revision.

Eligibility excludes Open Food Facts and proprietary-provider imports, requires a
non-empty name and checksum-valid non-internal GTIN, and only permits a
metric-convertible default variant. Photo upload precedes the structured data
write. If the photo succeeds but the data result cannot be confirmed, the
response reports that partial result without assuming the data was not saved.

Automatic queue functions and `openfoodfacts_sync_queue` remain dormant for future
work. The release disables automatic worker/scheduler execution, installs no food
enqueue or preference-backfill triggers, and does not let an old
`auto_contribute_openfoodfacts` preference activate uploads. Saving a product,
provider or setting therefore creates no public contribution or backfill.

Product Opener reads from barcode lookup and manual preview/confirmation share the
database-coordinated permit in `openfoodfacts_product_read_rate_limit`. It is held
through the response and enforces at least five seconds between product reads
across server instances; search endpoints are not throttled by this limiter.

Encryption is AES-GCM via `security/encryption.ts`, keyed by
`SPARKY_FITNESS_API_ENCRYPTION_KEY`. Each value needs all three of its columns
(ciphertext, IV, auth tag) to be decryptable.

### Reading a credential

Two supported paths, depending on what you need:

- **A single provider's secret, inside an integration.** Query the encrypted triplet
  directly and `decrypt()` it. See `integrations/hevy/hevyService.ts`
  (`getHevyApiKey`) for the reference shape — note it uses `getSystemClient()`,
  since a background sync has no user request context.
- **A user's providers, for the UI or a service.** Use
  `externalProviderRepository.getExternalDataProviders(userId)`. It decrypts on the
  way out and returns the plaintext on the `app_id` / `app_key` properties of the
  returned object — so those _field names_ are populated even though the _columns_
  of the same name are `NULL`. Failed decryption is logged and yields `null` rather
  than throwing, so treat a `null` credential as "unusable", not "absent".

### Writing a credential

Never `INSERT`/`UPDATE` the plaintext columns. Encrypt first and write the triplet —
`externalProviderRepository` handles this for the standard create/update paths.

### What this means for a new provider

A provider whose `required_fields` include `app_id`/`app_key` is storing a user's
real third-party credential. Where that credential is an account **password** rather
than a revocable API key, note that the encryption is necessarily reversible: the
server must recover the plaintext to log in, so a database dump plus
`SPARKY_FITNESS_API_ENCRYPTION_KEY` yields working credentials. Prefer providers
that issue scoped, revocable API keys, and set `is_strictly_private = TRUE` on any
provider type holding a personal credential so it is never exposed through family
sharing.

---

## Database Migrations

SparkyFitness uses a custom migration system that runs automatically on server startup.

### Migration Process

The migration system:

1. **Checks which migrations are applied** on startup
2. **Applies pending migrations** in order, each file in one transaction together with its record in `system.schema_migrations`
3. **Logs migration results** for debugging

### Migration Structure

Migrations are stored in `SparkyFitnessServer/db/migrations/` with the naming pattern:

```
YYYYMMDDHHMMSS_description.sql
```

Example: `20240315103000_add_exercise_tracking.sql`

### Creating a New Migration

1. **Create the migration file** in the migrations directory:

   ```bash
   cd SparkyFitnessServer/db/migrations/
   touch 20240315142000_add_meal_planning.sql
   ```

2. **Write the migration SQL** — see the migration checklist in the repo's agent-docs folder (for developers and AI tools)

3. **`db_schema_backup.sql` updates itself** — after merge, CI regenerates it from the migrations and opens a sync PR that merges itself; never edit it by hand

4. **Apply RLS policies** (startup applies `db/rls_policies.sql` again whenever the file or the policies in the database changed; it records what it applied in `system.rls_policy_state`)

### Migration Best Practices

#### Backwards Compatibility

- **Add columns** with default values to avoid breaking existing code
- **Create new tables** rather than modifying existing ones when possible
- **Test migrations** on development data first

#### Transaction Management

Each migration file runs in one transaction with its `system.schema_migrations` record, so if any statement fails, nothing in the file is applied or recorded. A file therefore contains no `BEGIN;`/`COMMIT;` of its own; a test fails if it does. To commit steps separately, such as adding a constraint `NOT VALID` and validating it afterwards, write two migration files.

#### Index Creation

```sql
-- Plain CREATE INDEX: CONCURRENTLY cannot run inside a transaction
CREATE INDEX IF NOT EXISTS idx_food_entries_user_date
ON food_entries(user_id, created_at);
```

Statements that cannot run inside a transaction block, such as `CREATE INDEX CONCURRENTLY` or `VACUUM`, are not supported in migrations; startup stops with an error naming the file.

#### Data Migration

```sql
-- Create new table
CREATE TABLE new_table (id UUID PRIMARY KEY, ...);

-- Migrate existing data
INSERT INTO new_table (...)
SELECT ... FROM old_table;

-- Drop old table (after verifying migration)
-- DROP TABLE old_table;
```

### Rollback Strategy

While not automated, rollback migrations can be created:

1. **Document rollback steps** in migration comments
2. **Create rollback scripts** for complex migrations
3. **Test rollback procedures** in development
4. **Backup database** before applying production migrations

### Troubleshooting Migrations

#### Migration Fails

1. **Check migration logs** in application startup
2. **Verify database connection** and permissions
3. **Check for syntax errors** in migration SQL
4. **Ensure migration dependencies** are met

#### Migration Tracking Issues

```sql
-- Check applied migrations
SELECT * FROM system.schema_migrations ORDER BY applied_at;

-- Manually mark migration as applied, only after confirming every change in
-- the file is already in the database; startup never runs a recorded file
INSERT INTO system.schema_migrations (name)
VALUES ('20240315142000_add_meal_planning.sql');
```

#### Database State Issues

```sql
-- Check table structure
\d table_name

-- Check RLS policies
SELECT * FROM pg_policies WHERE tablename = 'table_name';

-- Check indexes
SELECT indexname, indexdef FROM pg_indexes
WHERE tablename = 'table_name';
```

---

## Database Maintenance

### Performance Monitoring

- **Query performance**: Use `EXPLAIN ANALYZE` for slow queries
- **Index usage**: Monitor index usage with `pg_stat_user_indexes`
- **Connection monitoring**: Track connection pool usage

### Regular Maintenance

- **VACUUM**: Regular vacuuming for performance
- **ANALYZE**: Update table statistics
- **Index maintenance**: Rebuild indexes if needed
- **Log rotation**: Rotate and archive database logs
