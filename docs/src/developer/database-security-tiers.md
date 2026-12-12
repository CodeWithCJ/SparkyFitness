# Database Security & RLS Tiers

*Last updated: 2026-11-16*

SparkyFitness uses PostgreSQL Row-Level Security (RLS) to enforce strict data isolation between accounts, caregivers, family members, and third-party integrations (API keys). This document covers the security design, context switching mechanism, and the three-tier database table classifications.

---

## Identity & Context Functions

PostgreSQL session variables are initialized at the start of every pool client transaction (via the `public.set_app_context(userId, authenticatedUserId)` helper). RLS policies evaluate access using these functions:

1. **`current_user_id()`**: Returns the ID of the **active profile context** being viewed (which changes during family delegation context switching; read from `app.user_id`).
2. **`authenticated_user_id()`**: Returns the ID of the **true authenticated logged-in actor** (which never changes during context switching; read from `app.authenticated_user_id`).
3. **`can_access_user_data(targetUserId, permissionType, authenticatedUserId)`**: Checks whether the authenticated user holds the given logical permission over the target user's data (`diary`, `checkin`, `medications`, `symptoms`, `reports`, and read-only `*_read` variants). Domain helpers such as `has_diary_read_access`, `has_checkin_read_access`, `has_medication_access`, and `has_symptom_access` wrap it. Cycle and pregnancy are owner-only and are **not** delegatable.

---

## Derived Measurement Caches

Derived measurement responses must respect the authenticated actor before using a cache. `AdaptiveTdeeService` reuses only self-calculations; delegated single-day and range calculations bypass cache reads and writes and read under RLS on every call, including after grant revocation. `/api/adaptive-tdee` also uses the check-in read guard.

## The Three Security Tiers

All tables in the SparkyFitness database are classified into one of three security tiers to isolate data access according to the least-privilege principle:

### Tier 1: Strictly Private (Owner-Only Read & Write)
These tables contain highly sensitive credentials, API keys, SSO tokens, 2FA recovery data, or private log histories. **Only the owner (`authenticated_user_id()`) can view or modify these records.** Family delegates and context-switched API keys have absolutely zero access.

| Table Name | Description | Write (insert/update/delete) | Read (select) |
| :--- | :--- | :--- | :--- |
| `user` | Account identity, password hash, role, email status | Owner-Only (`authenticated_user_id()`) | Owner-Only |
| `two_factor` | Two-factor authentication (2FA) recovery codes and secrets | Owner-Only | Owner-Only |
| `verification` | Email verification tokens | Owner-Only | Owner-Only |
| `api_key` | User-generated API keys for external access | Owner-Only | Owner-Only |
| `user_oidc_links` | OpenID Connect SSO credentials links | Owner-Only | Owner-Only |
| `passkey` | Passkey credentials for passwordless login | Owner-Only | Owner-Only |
| `session` | Active user authentication sessions | Owner-Only | Owner-Only |
| `passkey_registration_tickets` | Short-lived (~60s), single-use tickets bridging the mobile→browser passkey registration handoff (transient session material) | System-Only (RLS on, no policies; `getSystemClient` only) | System-Only |
| `account` | Auth credentials and email accounts | Owner-Only | Owner-Only |
| `sparky_chat_history` | AI Assistant chat messages and history | Owner-Only | Owner-Only |
| `recipe_imports` | Mealie base-recipe provenance, reviewed ingredient mappings, source/local fingerprints and confirmed nutrition sync time; ordinary shared meal snapshots are separate | Owner-Only | Owner-Only |
| `recipe_food_mappings` | Previously reviewed source-food matches offered as unconfirmed suggestions in later imports; owner-only paginated listing and exact provider/mapping deletion, preserving existing meals and diary snapshots | Owner-Only | Owner-Only |
| `food_assistant_preferences` | Explicit lasting food preferences | Owner-Only | Owner-Only |
| `food_assistant_tasks` | Recoverable food tasks, ingredient drafts and source evidence | Owner-Only | Owner-Only |
| `food_assistant_operations` | Idempotent operations and before/after audit records | Owner-Only | Owner-Only |
| `coach_profile` | AI coaches: the shared "About me", check-in times, daily message limit and pause | Owner-Only | Owner-Only |
| `user_coaches` | AI coaches a person switched on or created, with rule changes and settings | Owner-Only | Owner-Only |
| `coach_nudges` | Messages AI coaches sent, why, and whether they were read | Owner-Only | Owner-Only |
| `user_ignored_updates` | Records of skipped release updates | Owner-Only | Owner-Only |
| `admin_activity_logs` | Admin action audits | Admin-Only | Admin-Only |
| `ai_service_settings` | AI configurations and credentials, including optional reasoning effort (medium by default) and the per-model `supports_audio_input` opt-in | Owner-Only | Owner-Only (Public configs readable by all) |
| `cycle_settings` | Cycle & pregnancy hub settings (mode, cycle parameters, birth control, conditions) | Owner-Only | Owner-Only |
| `cycle_daily_entries` | Per-day cycle logs (flow, period products, BBT, cervical mucus, moods, libido, notes) | Owner-Only | Owner-Only |
| `cycles` | Derived/manually-corrected period & cycle history records | Owner-Only | Owner-Only |
| `user_cycle_display_preferences` | Private preference on cycle dashboard tile/card visibility | Owner-Only | Owner-Only |
| `user_mood_display_preferences` | Personal show/hide config for the mood picker | Owner-Only | Owner-Only |
| `user_fasting_preferences` | Personal intermittent fasting targets, protocol, and auto-calculation configuration | Owner-Only | Owner-Only |
| `cycle_test_entries` | Ovulation (OPK) and pregnancy test logs | Owner-Only | Owner-Only |
| `pregnancies` | Pregnancy records (due date, status, linked prenatal medication) | Owner-Only | Owner-Only |
| `pregnancy_kick_sessions` | Fetal kick-counter sessions | Owner-Only | Owner-Only |
| `pregnancy_contractions` | Contraction timer logs | Owner-Only | Owner-Only |
| `pregnancy_photos` | Bump photo journal (image bytes served only via the authenticated `GET /api/v2/pregnancy/photos/file/{id}`; excluded from the public `/uploads` static mount) | Owner-Only | Owner-Only |
| `pregnancy_checklist_state` | Weekly pregnancy checklist completion/custom items | Owner-Only | Owner-Only |
| `run_programs` | A person's run program (Beginner 5K), their place in it, its Diary schedule, goal date, AI adjustments and how hard finished workouts felt | Owner-Only | Owner-Only |
| `run_goals` | A person's running goals: a weekly running distance target and a race (name, day, distance) to count down to | Owner-Only | Owner-Only |
| `intervals_nutrition_pushes` | Daily nutrition totals last pushed to Intervals.icu (one row per user per day) | Owner-Only | Owner-Only |
| `custom_run_programs` | A person's own saved run or walk plans (name, activity, workouts) that they can start | Owner-Only | Owner-Only |
| `fitness_tests` | A person's running fitness tests (5K time trial, 30-minute run, Cooper test): the measurements, the surface (outdoor or treadmill) and incline, the result and the derived training paces, linked to the recorded activity | Owner-Only | Owner-Only |
| `routes` | A person's saved routes (a simplified track of points, optional turn cues, distance and elevation) that they drew, imported from GPX or saved from a recorded activity | Owner-Only | Owner-Only |
| `plate_inventories` | Bars and plates a person owns (one row per user; JSON bars and plates, unit, collar weight) for the plate calculator | Owner-Only | Owner-Only |
| `action_tags` | NFC tags and the saved action behind each (a random tag code, a label and a JSON action such as "log 1 drink from container 7" or "log 170 g of food 12 by time of day"). A sticker holds only the code, never the action | Owner-Only | Owner-Only |
| `health_appointments` | Prenatal & other health appointments | Owner-Only | Owner-Only |
| `openfoodfacts_product_read_rate_limit` | Singleton coordination lease and cooldown for Open Food Facts product reads, including manual previews; contains no user data or credentials | System services only | Deny all |
| `openfoodfacts_sync_queue` | Dormant automatic Open Food Facts upload state and retained history; stores food/user identifiers and retry metadata, never provider credentials. The manual first release does not enqueue or process these rows. | System worker and owning user | Owner-Only |
| `rate_limit` | Sign-in rate limit counters shared by every server instance, keyed by client address and route; holds no account data or credentials | Better Auth only | Deny all |
| `system.rate_limit_windows` | Fixed-window counters shared by every server instance for the per-address limits of the server's own routes (MFA factor lookup, demo login, passkey tickets), keyed by limiter and client address; holds no account data or credentials | Rate limiter via the owner pool only | Deny all; the app role has no grant on this table, so no RLS policy is needed |
| `system.scheduled_jobs` | One row per scheduled job: its latest tick and the `<hostname>:<pid>` of the server instance that claimed it, so each tick runs on one instance; holds no account data or credentials | Scheduler via the owner pool only | Deny all; the app role has no grant on this table, so no RLS policy is needed |
| `system.bulk_imports` | Progress counts and any error of the latest Canadian Nutrient File and Livsmedelsverket import per user, keyed by user id; holds no food data or credentials | Import services via the owner pool only | Deny all; the app role has no grant on this table, so no RLS policy is needed |
| `system.rls_policy_state` | One row recording the `rls_policies.sql` apply the server last made (the file's sha256 and a fingerprint of the policy catalogs), so startup skips an unchanged apply; holds no user data or credentials | Startup via the owner pool only | Deny all; the app role has no grant on this table, so no RLS policy is needed |

---

### Tier 2: View-Only Shared (Owner-Only Write, Delegate-Read)
These tables contain user profiles, layouts, display settings, and custom databases (like the foods/exercises database libraries). Switched delegates can view this data to render the dashboard, but only the account owner is allowed to create or edit them.

| Table Name | Description | Write (insert/update/delete) | Read (select) |
| :--- | :--- | :--- | :--- |
| `profiles` | User full name, height, display metrics, gender and the optional `menstruation_status` (`menstruating`, `not_menstruating`, `postmenopausal` or NULL; read only by the D-A-CH and EFSA nutrient options) | **Owner-Only** (`authenticated_user_id()`) | Switched Delegate (`current_user_id()`) |
| `user_preferences` | Unit, calculation-method, separate activity-calorie (`adaptive_activity_separate`, default false; active only for Dynamic + Adaptive), iPhone active-calorie source (`use_move_ring_active_calories`, default false; read only by the mobile app's Apple Health sync), temperature display unit (`default_temperature_unit`, `celsius` or `fahrenheit`; filled once from the distance unit when added, then independent), calorie safety-floor, weekly weight-change goal, chart-scale, heart rate zone settings (`max_heart_rate`, `resting_heart_rate`, `hr_zone_method`, `hr_zone_custom_floors`, `hr_zone_display_count`; read and written only through the owner-only `/api/v2/heart-rate-zones` route), estimated blood alcohol settings (`bac_distribution_formula`, one of `widmark`/`watson`/`seidl`/`forrest`, default `watson`; `bac_elimination_rate`, per mille per hour from 0.1 to 0.25, default 0.15; `bac_display_unit`, `permille` or `percent`, default `permille`; read by the owner-only `/api/v2/nutrition/blood-alcohol` route), and Chat/Vision/Voice configuration preferences (`goal_mode_weekly_change_kg` is signed kg/week, defaults to zero, and is used only for `goal_mode = 'weekly'`; `active_voice_ai_service_id` is nullable; NULL means system recognition, never the Chat provider; `voice_input_enabled` defaults to true and controls microphone visibility on web/mobile without clearing the selection). The exercise macro preference (`adjust_macros_with_exercise`, default false) adjusts percentage-based gram targets on reads only and is recorded per day in calorie-rule history. Calorie cycling (`calorie_cycling_mode`, default `off`; `calorie_cycling_offsets`, 7 weekday percentages from -40 to 40) changes each day's calorie and carb targets on reads only and is recorded in calorie-rule history too. Optional feature switches (`feature_choices`, the features the person turned on or off, one JSON object per platform (`{"web": {...}, "mobile": {...}}`), default `{}`; never holds `cycle`) are written only through the owner-only `PATCH /api/user-preferences/features` and read through `GET` there, by the owner or a switched delegate like the rest of the row; they are for hiding interface (the web and mobile apps read them for `medications`, `labResults`, `oralCare`, `fasting`, `mindfulness` and `aiCoaches`; the web ignores them while a delegate acts on behalf; the mobile app also stops medication reminders while `medications` is off there, brushing reminders while `oralCare` is off there, and fasting goal alerts while `fasting` is off there) and, on the server, for the AI coaches check-in job, which runs only for people with `aiCoaches` on in at least one app; they grant or block no access. Outside tool opt-in (`chat_mcp_server_ids`, UUID array, default empty) uses these existing RLS policies; GET/PUT `/api/chat/mcp-servers` require the owner through `requireSelfActor`, and chat fails closed on a preference lookup failure. Calculation preferences use the existing owner-write policies; they add no access grants. | **Owner-Only** (`authenticated_user_id()`) | Switched Delegate |
| `user_nutrient_display_preferences` | Rearranged nutrient column preferences | **Owner-Only** | Switched Delegate |
| `user_medication_display_preferences` | Private preference on GLP-1/Medication display | **Owner-Only** | Delegate with `can_manage_medications` or `can_view_reports` |
| `custom_reports` | Saved Custom report definitions (a name and a validated config of metric and formula series). Formulas are never run on the server. Capped at 50 per person. | **Owner-Only** (`create_owner_policy`) | Never shared; refused while acting on behalf |
| `lab_report_scan_jobs` | A lab report scan in progress or finished (status, the reviewable result, an error). Medical data: deleted once the app has read it and swept after an hour. | **Owner-Only** (`create_owner_policy`) | Never shared; refused while acting on behalf |
| `user_calorie_rule_history` | The `user_preferences` calorie settings in force from `effective_date` on (`-infinity` for the rules before the first recorded change), including `adjust_macros_with_exercise` and the calorie cycling settings, so a past day keeps its calorie and macro targets (#1795). Written only by the `record_calorie_rule_change` trigger on `user_preferences`; same policies as `user_preferences`. | **Owner-Only** (`authenticated_user_id()`) | Switched Delegate |
| `user_dashboard_layouts` | Rearranged dashboard widget positions, and the main web tabs a person hid (`page_key` `web-tabs`, whose `hidden` list holds tab ids from the shared `WEB_HIDEABLE_TAB_IDS`; the web does not apply it while acting for someone, whose tabs follow their permissions) | **Owner-Only** | Switched Delegate |
| `onboarding_data` | Initial user onboarding metrics | **Owner-Only** | Switched Delegate |
| `onboarding_status` | User onboarding status | **Owner-Only** | Switched Delegate |
| `meal_types` | Custom breakfast, lunch, dinner, snack layouts | **Owner-Only** | Switched Delegate with `can_manage_diary` or `can_view_reports` |
| `foods` | Custom food items created by the user, including a freeform markdown `notes` reference field | **Owner-Only** | Delegate with `can_view_food_library`, `can_manage_diary`, or `can_view_reports` |
| `food_variants` | Serving options / sizes for custom foods | **Owner-Only** | Delegate with `can_view_food_library`, `can_manage_diary`, or `can_view_reports` |
| `meals` | Custom meals created by the user, including a freeform markdown `notes` reference field | **Owner-Only** | Delegate with `can_view_food_library`, `can_manage_diary`, or `can_view_reports` |
| `meal_foods` | Ingredients assigned inside a custom meal — either a food (`food_id`) or a linked reusable sub-meal (`child_meal_id`, `item_type='meal'`). Writing a linked-meal row requires the caller to also have library access to the referenced sub-meal, in addition to owning the parent meal. | **Owner-Only** (and the referenced food/sub-meal must be accessible to the owner) | Delegate with `can_view_food_library`, `can_manage_diary`, or `can_view_reports` |
| `exercises` | Custom exercises created by the user | **Owner-Only** | Delegate with `can_view_exercise_library`, `can_manage_diary`, or `can_view_reports` |
| `workout_presets` | Custom workouts/presets created by the user | **Owner-Only** | Delegate with `can_view_exercise_library`, `can_manage_diary`, or `can_view_reports` |
| `workout_preset_exercises` | Exercises assigned inside a workout preset | **Owner-Only** | Delegate with `can_view_exercise_library`, `can_manage_diary`, or `can_view_reports` |
| `workout_preset_exercise_sets` | Reps/sets configured inside a preset exercise | **Owner-Only** | Delegate with `can_view_exercise_library`, `can_manage_diary`, or `can_view_reports` |
| `workout_plan_templates` | Templates for weekly and sequential workout schedules | **Owner-Only** | Delegate with `can_view_exercise_library`, `can_manage_diary`, or `can_view_reports` |
| `external_data_providers` | Configured API integration credentials, including personal or global Open Food Facts accounts | **Owner-Only** | Delegate with `share_external_providers` for search only; contribution credentials are not shared. Manual contribution endpoints require the food owner to be the authenticated actor and require separate data/photo confirmation for the exact preview. A `valhalla` (routing) row is not strictly private: the owner, an admin-public row or a `share_external_providers` delegate resolves it server-side in `services/routing/routingConfig.ts`; its key is encrypted in `app_key`, never returned to a non-owner, and route requests stay owner-only (`requireSelfActor`). |
| `family_access` | Sharing rules & delegation credentials | **Owner-Only** | Owner or Switched Delegate |
| `user_goals` | Active daily calorie/macro goals | **Owner-Only** | Delegate with `can_manage_diary` or `can_view_reports` |
| `user_nutrient_goal_preferences` | Per-user minimum/maximum/target goal direction override per nutrient | **Owner-Only** | Delegate with `can_manage_diary` or `can_view_reports` |
| `weekly_goal_plans` | Scheduled goal plan adjustments | **Owner-Only** | Delegate with `can_manage_diary` or `can_view_reports` |
| `user_water_containers` | Configured container sizes (e.g. 500ml bottle), hydration factors, and optional links to food/variant/meal category | **Owner-Only** | Delegate with `can_manage_diary` or `can_view_reports` |

#### Challenges (member-read, server-write)

Joining a challenge is the consent to share what these tables hold with its other members, and nothing more: members never read each other's diary. The server scores each member from their own data (read through `getClient(memberId)`, so RLS applies) and writes the results here with the owner pool, after `services/challengeService.ts` has checked membership or the host role in code. Membership is enforced twice on purpose: RLS alone is not enough on an install whose app connects as the table owner, which skips RLS. `is_challenge_member(challenge_id)` (SECURITY DEFINER, so it does not recurse through `challenge_members`) matches `authenticated_user_id()` only, so a family delegate or a switched context never sees a member's challenges, and the challenge routes refuse a delegated context (`requireSelfActor`). A read-only API key can read its owner's challenges; joining and leaving need a session or a full key.

| Table Name | Description | Write (insert/update/delete) | Read (select) |
| :--- | :--- | :--- | :--- |
| `challenges` | The challenge, its rules and the hash of its invite code | **Server only** (no app-role write policy) | Members (`is_challenge_member(id)`) |
| `challenge_members` | Members, their role and display name (never an email) | **Server only** | Members of the same challenge |
| `challenge_daily_scores` | Each member's computed day values | **Server only** | Members of the same challenge |
| `challenge_activity_cards` | Per-workout summaries (no route points) | **Server only** | Members of the same challenge |
| `challenge_results` | Frozen period standings | **Server only** | Members of the same challenge |
| `challenge_rule_changes` | The rules change log | **Server only** | Members of the same challenge |
| `challenge_score_queue` | Member-days waiting to be scored; written by the `queue_challenge_scores` triggers (SECURITY DEFINER) and the score job | **Server only** | Deny all |

---

### Library deletes vs. diary history

`exercise_entries` and `food_entries` are **snapshots, not pointers**. Each row carries its own copy of the display and nutrition data, so it stays readable after the library row it was logged from is gone. `exercise_id` and `food_id` are nullable and `ON DELETE SET NULL` (`20260912150000_preserve_data_on_user_and_library_deletes.sql`), so deleting a library item blanks the link and keeps the entry.

Key rules that must be maintained:

1. **Past and today's logged entries survive library delete.** Historical diary entries carry their own snapshot (`exercise_name`, category, modality, instructions, sets, images, or full food nutrition) so they remain readable. `deleteExerciseAndDependencies` (`models/exercise.ts`) and `deleteFoodAndDependencies` (`models/food.ts`) preserve completed diary logs. Only explicit `delete_with_history` (force delete) purges a user's logged entries (`deleteExerciseEntriesForUser` / `deleteFoodEntriesForUser`), scoped strictly to `user_id`.
2. **Templates cascade and future plan entries are cleaned up.** `workout_preset_exercises`, `workout_plan_template_assignments`, `meal_foods`, `meal_plans`, `meal_plan_template_assignments`, `food_favorites` and `recipe_food_mappings` cascade from the library row (water containers lose their linked food or variant). Additionally, future uncompleted diary entries scheduled via workout plans (`entry_date >= today AND workout_plan_assignment_id IS NOT NULL`) are removed on exercise library delete so stale future tasks are not left on the calendar. Empty parent preset entries are cleaned up when their child entries are deleted.
3. **Shared items fallback to hide.** When `otherUserReferences > 0`, genuine deletion is refused because cascading would strip other users' templates, favorites or recipe mappings; the item is hidden instead (`is_quick_exercise` / `is_quick_food`).

A related trap: `food_entries.images` stores paths into `uploads/foods/<foodId>/`. Removing that directory on a plain `delete` blanks the picture on every preserved entry, including other users'. It is only cleared on `delete_with_history`, where no reference can remain.

### MCP OAuth System Tables (Tier 1 – System-Only)

These Better Auth tables support OAuth for the remote MCP endpoint. They have no family-sharing or profile-switching access path. RLS denies the app role entirely; Better Auth and the explicit OAuth repositories access them only through owner-pool/system connections.

| Table Name | Description |
| :--- | :--- |
| `jwks` | OAuth signing public/private key pairs |
| `oauth_client` | Registered OAuth clients and client metadata |
| `oauth_resource` | Protected resources, allowed scopes, and token/signing policy |
| `oauth_client_resource` | Client-to-resource authorization mappings |
| `oauth_refresh_token` | Refresh tokens, rotation state, scopes, and session/user links |
| `oauth_access_token` | Access tokens, resource grants, scopes, and revocation state |
| `oauth_consent` | OAuth consent grants |
| `oauth_authorization_revocation` | OAuth JWT revocation watermarks |
| `oauth_client_assertion` | Expiring client assertion replay-protection records |

### Tier 3: Delegate-Writable (Daily Logs & Schedules)
These tables contain daily diaries, logging entries, and scheduler items. **Caregivers/delegates with active delegation permissions are granted full read and write access to log or modify data on behalf of the owner.**

#### A. Diary Logs (Writable by delegates with `can_manage_diary` / Readable by `can_view_reports` or `can_manage_diary`)

The `food_entries` insert policy permits detached nutrition snapshots when `food_id`, `meal_id`, and `variant_id` are all null. This branch still requires `has_diary_access(user_id)`; detaching library links does not grant access to another person's diary.

| Table Name | Description | Write (insert/update/delete) | Read (select) |
| :--- | :--- | :--- | :--- |
| `food_entries` | Logged meals/calories consumed for the day, plus an optional per-entry markdown `notes` field. Snapshot-backed: carries its own `food_name`, `brand_name`, serving size and full nutrition, and `food_id` is `ON DELETE SET NULL` — see *Library deletes vs. diary history* below | Delegate with `can_manage_diary` | Delegate with `can_manage_diary` or `can_view_reports` |
| `food_entry_meals` | Meal details associated with logged food entries, including snapshotted dish yield (`entry_total_servings`), plus an optional per-entry markdown `notes` field | Delegate with `can_manage_diary` | Delegate with `can_manage_diary` or `can_view_reports` |
| `food_favorites` | Starred (favorite) foods/meals for quick re-logging | Delegate with `can_manage_diary` | Delegate with `can_manage_diary` or `can_view_reports` |
| `exercise_entries` | Logged exercises/sets completed for the day. Snapshot-backed: carries its own `exercise_name`, `category`, `modality`, muscles, equipment, instructions and `images`, and `exercise_id` is nullable / `ON DELETE SET NULL` — see *Library deletes vs. diary history* below | Delegate with `can_manage_diary` | Delegate with `can_manage_diary` or `can_view_reports` |
| `shoes` | Running-shoe inventory (name, brand, model, retirement mileage, default pair); entries link to a pair through `exercise_entries.shoe_id` (`ON DELETE SET NULL`) | Delegate with `can_manage_diary` | Delegate with `can_manage_diary` or `can_view_reports` |
| `bikes` | Bike inventory (name, brand, model, starting distance, default bike); entries link to a bike through `exercise_entries.bike_id` (`ON DELETE SET NULL`) | Delegate with `can_manage_diary` | Delegate with `can_manage_diary` or `can_view_reports` |
| `bike_components` | Components fitted to a bike (chain, tires, ...) with install date and expected life; wear is derived from rides on the bike from the install day up to, but not including, the retirement day. Replaced parts are kept as retired rows. Removed with the bike (`ON DELETE CASCADE`) | Delegate with `can_manage_diary` | Delegate with `can_manage_diary` or `can_view_reports` |
| `gym_machines` | Gym machines a person trains on (name, number/label, brand, settings notes, optional photo path in `image_url`, optional `weight_stack` JSON); preset exercises link to one through `workout_preset_exercises.machine_id` (`ON DELETE SET NULL`, and the preset-exercise write policy only accepts a machine of the preset's owner) | Delegate with `can_manage_diary` | Delegate with `can_manage_diary` or `can_view_reports` |
| `exercise_preset_entries` | Logged workout presets for the day | Delegate with `can_manage_diary` | Delegate with `can_manage_diary` or `can_view_reports` |
| `exercise_entry_sets` | Reps, weights, and sets completed for the logged exercises | Delegate with `can_manage_diary` | Delegate with `can_manage_diary` or `can_view_reports` |
| `exercise_entry_activity_details` | Heart rate, distance, and activity details for workout logs | Delegate with `can_manage_diary` | Delegate with `can_manage_diary` or `can_view_reports` |
| `water_intake` | Total water logged for the day | Delegate with `can_manage_diary` | Delegate with `can_manage_diary` or `can_view_reports` |
| `water_intake_entries` | Individual logged water cups/containers for the day, plus optional linked food entry references and hydration factors | Delegate with `can_manage_diary` | Delegate with `can_manage_diary` or `can_view_reports` |
| `meal_plan_template_assignments` | Active meal templates scheduled to the calendar | Delegate with `can_manage_diary` | Delegate with `can_manage_diary` or `can_view_reports` |
| `workout_plan_template_assignments` | Active workout templates scheduled to the calendar | Delegate with `can_manage_diary` | Delegate with `can_manage_diary` or `can_view_reports` |
| `workout_plan_assignment_sets` | Active sets scheduled in workout plans | Delegate with `can_manage_diary` | Delegate with `can_manage_diary` or `can_view_reports` |
| `workout_feedback` | How a logged workout (or one exercise in it) felt: `difficulty` (`too_easy` / `just_right` / `too_hard`), a `pain` flag and optional `pain_note`; drives adaptive workout suggestions. Writes must reference the same user's session/exercise entry | Delegate with `can_manage_diary` | Delegate with `can_manage_diary` or `can_view_reports` |

#### B. Medication Logs (Writable by delegates with `can_manage_medications` / Readable by `can_view_reports` or `can_manage_medications`)

| Table Name | Description | Write (insert/update/delete) | Read (select) |
| :--- | :--- | :--- | :--- |
| `medications` | Custom medication inventory lists (e.g. insulin) | Delegate with `can_manage_medications` | Delegate with `can_manage_medications` or `can_view_reports` |
| `medication_schedules` | Reminders/schedules to take medications | Delegate with `can_manage_medications` | Delegate with `can_manage_medications` or `can_view_reports` |
| `medication_entries` | Logs of medications taken | Delegate with `can_manage_medications` | Delegate with `can_manage_medications` or `can_view_reports` |
| `medication_pens` | Trackers for medication delivery pens | Delegate with `can_manage_medications` | Delegate with `can_manage_medications` or `can_view_reports` |
| `injection_entries` | Injection logs (e.g., site of injection) | Delegate with `can_manage_medications` | Delegate with `can_manage_medications` or `can_view_reports` |
| `medication_titration_steps` | Automated titration dosage plans | Delegate with `can_manage_medications` | Delegate with `can_manage_medications` or `can_view_reports` |

#### B2. Symptom Tracking (Writable by delegates with `can_manage_symptoms` / Readable by `can_manage_symptoms` or `can_view_reports`)

Symptoms are their own domain (they used to share the medications permission). Policies use `create_symptom_policy`, backed by `has_symptom_access` / `has_symptom_read_access`.

| Table Name | Description | Write (insert/update/delete) | Read (select) |
| :--- | :--- | :--- | :--- |
| `user_custom_symptoms` | The user's symptom definitions: template, section overrides, custom fields, scale | Delegate with `can_manage_symptoms` | Delegate with `can_manage_symptoms` or `can_view_reports` |
| `user_symptom_options` | Pick-list library (locations, qualities, associated symptoms, triggers, relief methods); replaces `user_custom_symptom_locations` | Delegate with `can_manage_symptoms` | Delegate with `can_manage_symptoms` or `can_view_reports` |
| `symptom_entries` | Quick logs and episodes (start/end, locations, triggers, severity timeline). **Rows with `source = 'cycle'` come from the menstrual-cycle hub and are owner-only:** no delegate can read or write them, whatever they hold | Delegate with `can_manage_symptoms` (never `source = 'cycle'`) | Delegate with `can_manage_symptoms` or `can_view_reports` (never `source = 'cycle'`) |
| `symptom_entry_treatments` | Medications and relief methods used for an entry, with effectiveness | Delegate with `can_manage_symptoms` | Delegate with `can_manage_symptoms` or `can_view_reports` |
| `symptom_entry_photos` | Photos attached to an entry. Files live under `uploads/symptoms/`, which is denied on the public static mount and served only by the authenticated `GET /api/v2/symptoms/photos/file/{id}` route | Delegate with `can_manage_symptoms` | Delegate with `can_manage_symptoms` or `can_view_reports` |
| `symptom_free_days` | Explicit "no symptoms today" markers (a day with neither an entry nor a marker is unknown, not symptom-free) | Delegate with `can_manage_symptoms` | Delegate with `can_manage_symptoms` or `can_view_reports` |

#### C. Check-In & Wellness Logs (Writable by delegates with `can_manage_checkin` / Readable by `can_view_reports` or `can_manage_checkin`)

| Table Name | Description | Write (insert/update/delete) | Read (select) |
| :--- | :--- | :--- | :--- |
| `check_in_measurements` | Weight, body composition, BMR, circumference measurements, and resting heart rate | Delegate with `can_manage_checkin` | Delegate with `can_manage_checkin` or `can_view_reports` |
| `check_in_photos` | Progress photos (image bytes served only via the authenticated `GET /api/measurements/check-in-photos/file/{id}`; excluded from the public `/uploads` static mount) | Delegate with `can_manage_checkin` | Delegate with `can_manage_checkin` or `can_view_reports` |
| `sleep_entries` | Sleep logs (bedtime, wake time) | Delegate with `can_manage_checkin` | Delegate with `can_manage_checkin` or `can_view_reports` |
| `sleep_entry_stages` | Sleep stage breakdowns (REM, Deep, Light) | Delegate with `can_manage_checkin` | Delegate with `can_manage_checkin` or `can_view_reports` |
| `sleep_need_calculations` | AI sleep need calculations | Delegate with `can_manage_checkin` | Delegate with `can_manage_checkin` or `can_view_reports` |
| `daily_sleep_need` | Sleep goals calculated for the day | Delegate with `can_manage_checkin` | Delegate with `can_manage_checkin` or `can_view_reports` |
| `fasting_logs` | Logs of fasting timelines (start/end fast, plus optional outcome, reasons, difficulty and note) | Delegate with `can_manage_checkin` | Delegate with `can_manage_checkin` or `can_view_reports` |
| `mood_entries` | Logged mood check-ins, several per day: optional mood, energy and focus ratings, tags and journal notes, with a timestamp and a `source` (`manual`, `garmin` or `import`) | Delegate with `can_manage_checkin` | Delegate with `can_manage_checkin` or `can_view_reports` |
| `mindfulness_sessions` | Logged mindfulness, meditation, and breathwork sessions | Delegate with `can_manage_checkin` | Delegate with `can_manage_checkin` or `can_view_reports` |
| `oral_care_sessions` | Brushing, flossing and other oral care sessions (manual, timer or synced from Apple Health) | Delegate with `can_manage_checkin` | Delegate with `can_manage_checkin` or `can_view_reports` |
| `lab_markers` | A user's own lab markers (name, unit, optional default reference range). Built-in markers such as HbA1c are identified by key in `@workspace/shared` and are not stored | Delegate with `can_manage_checkin` | Delegate with `can_manage_checkin` or `can_view_reports` |
| `lab_results` | Lab results for a built-in marker (`marker_key`) or a custom marker (`custom_marker_id`), each with its own unit and reference range, a numeric or text value, and a `source` (`manual`, `report` or `fhir`). Several results per marker per day are allowed. Only the owner's own markers can be referenced | Delegate with `can_manage_checkin` | Delegate with `can_manage_checkin` or `can_view_reports` |
| `lab_reports` | One imported lab report (lab name and test date). `lab_results.report_id` links each imported result to it, and deleting the report deletes those results. The report file is never stored | Delegate with `can_manage_checkin` | Delegate with `can_manage_checkin` or `can_view_reports` |
| `immunizations` | One vaccine a person has had: name, optional vaccine code, date given, dose number, lot, who gave it, site, an optional next-due date, notes and a `source` (`manual` or `import`) | Delegate with `can_manage_checkin` | Delegate with `can_manage_checkin` or `can_view_reports` |
| `day_classification_cache` | Daily summary caching logs | Delegate with `can_manage_checkin` | Delegate with `can_manage_checkin` or `can_view_reports` |
| `custom_categories` | User-defined custom measurement categories (e.g. GLP-1 daily check-in metrics) | Delegate with `can_manage_checkin` | Delegate with `can_manage_checkin` or `can_view_reports` |
| `custom_measurements` | Logged values for custom measurement categories | Delegate with `can_manage_checkin` | Delegate with `can_manage_checkin` or `can_view_reports` |
| `user_custom_moods` | User-defined mood tags (icon/color) for the mood picker | Delegate with `can_manage_checkin` | Delegate with `can_manage_checkin` or `can_view_reports` |
| `exercise_entry_laps` | Lap split intervals for exercise entries | Delegate with `can_manage_diary` | Delegate with `can_manage_diary` or `can_view_reports` |
| `exercise_entry_distance_series` | Distance against active time for an entry with no route (a treadmill run from the watch), for its pace chart (one row per entry; `points` holds `[seconds, metres]` rows as JSONB) | Delegate with `can_manage_diary` | Delegate with `can_manage_diary` or `can_view_reports` |
| `exercise_entry_gps_points` | GPS trackpoints & telemetry for exercise entries (one row per workout; `points` holds the whole track as JSONB) | Delegate with `can_manage_diary` | Delegate with `can_manage_diary` or `can_view_reports` |
| `exercise_entry_hr_zones` | Time-in-heart-rate-zone splits for exercise entries (`zone_method` records the zone method each breakdown was stored with and is not rewritten when zone settings change) | Delegate with `can_manage_diary` | Delegate with `can_manage_diary` or `can_view_reports` |
| `health_metric_samples` | Intraday wearable telemetry — heart rate, HRV, respiration, SpO2, stress, body battery, skin temperature, blood glucose (one JSONB-bucketed row per user/metric/day/provider) | Delegate with `can_manage_checkin` | Delegate with `can_manage_checkin` or `can_view_reports` |
| `vitals_entries` | Blood pressure (manual and synced; arm, body position, note), blood glucose, body temperature, and pulse telemetry | Delegate with `can_manage_checkin` | Delegate with `can_manage_checkin` or `can_view_reports` |
| `daily_health_metrics` | Daily automated wearable summary, scores, total calories, and the total-calorie source capture time | Delegate with `can_manage_checkin` | Delegate with `can_manage_checkin` or `can_view_reports` |

---

## System & Global Reference Tables (Public Read, Admin Write)
These tables store global configuration settings, lookup values, and reference metadata. They do not contain user-specific data and do not have Row-Level Security enabled. All authenticated users can read them, but only administrators can update them.

| Table Name | Description | Write (insert/update/delete) | Read (select) |
| :--- | :--- | :--- | :--- |
| `global_settings` | Application global feature flags and system configurations, including release checks and the Remote MCP OAuth switch plus redirect URI allowlist | Admin-Only | Authenticated Users |
| `backup_settings` | Automated database backup timing and storage credentials | Admin-Only | Admin-Only |
| `sso_provider` | Active Single Sign-On providers (Google, Apple, etc.) | Admin-Only | Public (Login page) |
| `oidc_providers` | OpenID Connect integration settings and metadata | Admin-Only | Public |
| `external_provider_types` | Search provider configurations lookup (FatSecret, USDA, Canadian Nutrient File, Livsmedelsverket, Valhalla routing, Open-Meteo weather) | Admin-Only | Authenticated Users |
| `medication_types` | Medication categories lookup (GLP-1, Insulin, ADHD, etc.) | Admin-Only | Authenticated Users |
| `medication_route_types` | Medication administration route lookup (Subcutaneous, Oral) | Admin-Only | Authenticated Users |
| `medication_schedule_types`| Medication scheduling frequencies lookup (Daily, Weekly) | Admin-Only | Authenticated Users |
