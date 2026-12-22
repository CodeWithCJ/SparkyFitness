---
title: Exercise Management Tool
description: Tool for tracking fitness activities and managing workouts.
---

# Exercise Management Tool (`sparky_manage_exercise`)

The `sparky_manage_exercise` tool is designed for comprehensive fitness tracking. It allows users and AI agents to create exercises, log workouts (with multi-set support) and manage routines. Reading has its own tools, see [Reading exercises and the diary](#reading-exercises-and-the-diary). If an exercise is not found, `log_exercise` creates it, and `log_workout` can create it with `create_if_missing`.

**Tool Name:** `sparky_manage_exercise`

**Description:** Primary tool for fitness tracking. Use this to create exercises, log workouts (multi-set support) and manage routines. `log_exercise` creates a missing exercise automatically; `log_workout` does so only with `create_if_missing` and not for a family member. Supports providing details across multiple turns.

## Actions

The `sparky_manage_exercise` tool supports the following actions:

### `create_exercise`

- **Description:** Creates a new exercise definition with any of its attributes. When an exercise with the same name already exists it is not created again — the existing one is returned.
- **Parameters:**
  - `name` (string): Full name for a new exercise.
  - `category` (string, optional): Category (e.g., "Strength", "Cardio").
  - `calories_per_hour` (number, optional): Estimated calories burned per hour.
  - `description` (string, optional): Description of the exercise.
  - `modality` (string, optional): Which set editor the exercise uses.
  - `force` (string, optional): `pull`, `push` or `static` (case-insensitive, stored lowercase).
  - `level` (string, optional): `beginner`, `intermediate` or `expert` (case-insensitive, stored lowercase).
  - `mechanic` (string, optional): `isolation` or `compound` (case-insensitive, stored lowercase).
  - `health_activity_type` (string, optional): The activity type used when the exercise is written to Apple Health or Health Connect, one of the shared list (e.g. `walking`, `running_treadmill`, `strength_training`). Left out, it is Automatic (guessed from the name and category).
  - `primary_muscles`, `secondary_muscles` (string[], optional): Muscles worked. Names are resolved as the web and mobile exercise editors do: a standard name or a synonym of one ("Latissimus dorsi" is `lats`) is stored in its standard form, anything else as written. Only standard names count in `training_review` and `suggest_alternatives`. A comma-separated or JSON array string is accepted.
  - `equipment` (string[], optional): Equipment, resolved the same way ("Pull-up bar" is `body only`); a name of the user's own bar or machine is kept as written.
  - `instructions` (array of strings, or newline-separated text, optional): Step-by-step instructions.
  - `images` (array of strings, optional): Image URLs or local paths.
  - `shared_with_public` (boolean, optional): Share the exercise publicly (default `false`).
- **Returns:** a confirmation with the new exercise's ID. If an exercise with that name (case ignored) that exercise searches find already exists, its ID is returned and nothing is created or changed; a hidden exercise is not found, so one of the same name can be created. Without primary muscles, the reply names up to three exercises with similar names that have muscles.

### `update_exercise`

- **Description:** Changes the user's own exercise. Fields left out stay as they are; a list replaces the stored one, and `[]` clears it. When muscles change, the user's logged entries of the exercise that have no primary muscles take the exercise's muscles (the training review reads muscles from the entries): its primary muscles, and its secondary muscles where the entry has none. An entry with primary muscles is left as logged, even without secondary muscles, and an entry's own muscles are never replaced.
- **Parameters:**
  - `exercise_id` (string, optional) or `exercise_name` (string, optional): The exercise; by name, the user's own one of that name is used, hidden ones included.
  - `name`, `category`, `calories_per_hour`, `description`, `modality`, `health_activity_type`, `force`, `level`, `mechanic`, `primary_muscles`, `secondary_muscles`, `equipment`, `instructions`, `images`, `shared_with_public` (optional): As for `create_exercise`. Left out, a field keeps its saved value; `[]` clears `instructions` or `images`, and `health_activity_type: null` sets a saved choice back to Automatic.
- **Limits:** Library, public and family-shared exercises of other accounts can't be edited (`FORBIDDEN`); `duplicate_exercise` makes an own copy. A name that matches several of the user's exercises, or a new name another of them already has, is refused with the IDs. Entries logged before a rename keep their old name. "Active Calories" can't be renamed, and no other exercise can take that name. A modality other than a bodyweight one is refused while one of the user's presets or plans has a negative (assisted) weight for the exercise. Not available in a family member's account.

### `merge_exercises`

- **Description:** Folds duplicate exercises into one, in one transaction. Diary entries (with their sets and other details), workout preset items and workout plan items that point at a removed exercise point at the kept one, and the removed exercises are deleted. The moved entries take the kept exercise's name, so progress shows one series and personal records (grouped by the logged name) count them with the kept exercise's entries of that name; entries logged under an earlier name of the kept exercise keep it. Entries without primary muscles take the kept exercise's muscles by the same rule as `update_exercise` (as do its own entries without primary muscles). Sets, calories, modality and volume counting stay as logged: an entry without a modality of its own keeps its old exercise's, and the reply says how many were logged with another modality than the kept exercise's.
- **Parameters:**
  - `keep_exercise_id` (string): UUID of the exercise to keep: the user's own or a library (public) exercise.
  - `remove_exercise_ids` (string[]): UUIDs of the duplicates, 1 to 20. A comma-separated or JSON array string is accepted.
- **Limits:** Only the user's own exercises that are not shared publicly can be removed; the kept exercise can't be one hidden from the exercise list, and "Active Calories" (the exercise health imports log the daily calories against, or any exercise with such entries) can't be merged. Not available in a family member's account, and refused with `FORBIDDEN` when another account (a family member) logged a removed exercise in their own diary or put it in their own preset or plan; nothing is merged then. Runs under the user's row-level security. It waits up to five seconds for another request changing the same exercises; if that request still holds them, or the two deadlock, it fails with `BUSY` and changes nothing, as it does when a kept library exercise is renamed or its modality or muscles change while it runs. A preset or plan set with a negative (assisted) weight on a removed exercise is refused unless the kept exercise is a bodyweight one. There is no undo; an in-app chat that can show approval cards asks first, while a client that can't show one runs it without asking.

### `search_free_exercise_db`

- **Description:** Searches the Free Exercise DB library (read-only) and returns each hit's `name`, `category`, muscles, equipment, `level`/`force`/`mechanic` and its Free Exercise DB ID. Use it to look an exercise up before importing it.
- **Parameters:**
  - `searchTerm` (string): Name or part of an exercise name.
  - `muscleGroup` (string, optional): Muscle group to filter by.
  - `equipment` (string, optional): Equipment to filter by.
  - `limit` / `offset` (number, optional): Pagination.

### `import_free_exercise_db`

- **Description:** Imports one Free Exercise DB sheet as the user's own exercise, filling every field (muscles, equipment, `force`/`level`/`mechanic`, instructions, images). Idempotent: importing the same ID again returns the existing copy.
- **Parameters:**
  - `free_exercise_db_id` (string): The Free Exercise DB ID, exactly as returned by `search_free_exercise_db`.

### `log_exercise`

- **Description:** Logs an exercise performed by the user, including sets and reps if applicable.
- **Parameters:**
  - `exercise_id` (string, optional): UUID of the exercise.
  - `exercise_name` (string, optional): Name of the exercise to log (alternative to ID).
  - `entry_date` (string, YYYY-MM-DD): The date the exercise was performed.
  - `duration_minutes` (number, optional): Duration of the exercise in minutes.
  - `calories_burned` (number, optional): Calories burned during the exercise.
  - `notes` (string, optional): Any additional notes for the exercise.
  - `sets` (array of objects, optional): Details for multiple sets (e.g., for strength training).
    - Each set object includes: `reps` (number), `weight` (number, kg; negative is assistance on a bodyweight exercise, and a new exercise `log_exercise` would create for it is refused, since it is never a bodyweight one), `duration` (number, seconds), `distance` (number, km), `rest_time` (number, seconds), `set_type` (enum: "Working Set", "Warmup", "Drop Set", "Failure"), `rpe` (0–10), `rir` (reps in reserve, 0 = failure) and `notes`. A `null` or empty field counts as not set, and so does `sets: null`.
- **Returns:** a confirmation with the new `entry_id`.

### `log_workout`

- **Description:** Logs a whole session in one call: one workout with an entry per exercise, in the order given. Every exercise is resolved before anything is written. An item with only an `exercise_name` needs a matching name, ignoring case, punctuation and English plural -s ("Squats" finds "Squat"; an exact name wins). A name sent next to an `exercise_id` only has to fit it (a shorter label like "Bench Press" for "Bench Press (Barbell)", or "Squats" for "Squat", is fine). If any exercise can't be resolved, nothing is logged and the reply names each problem item, with close matches for a name when there are any. Returns the session ID and each exercise's `entry_id` in input order. If the session was saved but can't be read back, the reply says so without the IDs; check `sparky_get_exercise_diary` for that date before logging it again.
- **Parameters:**
  - `exercises` (array of objects, or a JSON string): 1–30 exercises. Each has `exercise_id` or `exercise_name`, and optionally `notes`, `duration_minutes`, `calories_burned`, `distance` (km), `avg_heart_rate`, `superset_group` and `sets` (up to 100 per exercise; same set fields as `log_exercise`; `weight` may be negative for assistance on a bodyweight exercise). On items and sets, `null` counts as not set for any key, and an empty string counts as not set for a known field. A blank session `name`, `notes` or `location` counts as not set too. Any other unknown field is rejected, not dropped.
  - `entry_date` (string, YYYY-MM-DD, optional): Defaults to today.
  - `entry_time` (string, HH:MM, optional): Time for every entry of the session.
  - `name` (string, optional): Session name; defaults to "Workout".
  - `notes` (string, optional): Note for the whole session.
  - `location` (string, optional): Gym or location name.
  - `create_if_missing` (boolean, optional): Creates an `exercise_name` with no match as a custom exercise instead of failing. It only creates exercises in the caller's own library: when logging for a family member, a missing name fails the whole call, so resolve it to an existing exercise first.

### `get_workout_presets`

- **Description:** Retrieves a list of available workout presets/routines.
- **Parameters:** None.

### `get_workout_preset`

- **Description:** Returns one preset in full: every exercise's ID, its sets, its superset group, and its progression and per-set ramp settings. Call this before `update_workout_preset` so the replacement list includes every exercise that should remain.
- **Parameters:**
  - `preset_id` (number, optional): Numeric ID of the workout preset.
  - `preset_name` (string, optional): Name of a preset you own or that is family-shared. Public presets outside those scopes must use `preset_id`.

### `log_workout_preset`

- **Description:** Logs a predefined workout preset to the user's exercise diary.
- **Parameters:**
  - `preset_id` (number, optional): Numeric ID of the workout preset.
  - `preset_name` (string, optional): Name of a preset you own or that is family-shared. Public presets outside those scopes must use `preset_id`.
  - `entry_date` (string, YYYY-MM-DD): The date the preset was performed.

### `update_workout_preset`

- **Description:** Updates a preset. Only the provided fields change. `exercises`, when provided, replaces the entire exercise list. Requires `confirmed=true`; without it the tool returns a prompt and does not change anything.
- **Parameters:**
  - `preset_id` (number): Numeric ID of the workout preset to update.
  - `confirmed` (boolean): Must be `true` to apply the update.
  - `name` (string, optional): New name.
  - `description` (string, optional): New description.
  - `is_public` (boolean, optional): Whether the preset is shared publicly.
  - `exercises` (array or JSON string, optional): Replacement list of `{exercise_id, sets?, superset_group?, progression_mode?, rep_goal?, increment_type?, increment_value?, equipment_brand?, ramp_increment?, failures_allowed?, deload_percent?, amrap_bonus_reps?, amrap_bonus_multiplier?, rep_range_min?, rep_step?}`. A progression or ramp field left out keeps the exercise's current value (matched by `exercise_id`); `null` clears it.

  Progression and ramp fields (also accepted by `create_workout_preset`):

  - `progression_mode`: `rep_goal`, `fixed`, `step_load`, `double_progression`, or `manual` (off).
  - `rep_goal`: total reps (`rep_goal`, `step_load`), reps per set (`fixed`), or the top of the rep range (`double_progression`).
  - `rep_range_min`: `double_progression` only; bottom of the rep range (1 to 100, below `rep_goal`). `null` means 8, and a `null` `rep_goal` means 12.
  - `rep_step`: `double_progression` only; reps each working set goes up by per workout (1 to 10). `null` means 1.
  - `increment_type`: `weight` or `reps`.
  - `increment_value`: amount added once the goal is met; kilograms for `weight`, a rep count for `reps`.
  - `equipment_brand`: optional equipment or machine brand.
  - `ramp_increment`: kilograms added to each successive working set within one workout (negative ramps down). See [Progression & Per-Set Ramp](/features/exercises/progression-and-per-set-ramp).
  - `failures_allowed`: weight progression only; consecutive sessions (0 to 5) that may miss the goal, holding the weight, before the next one is deloaded. `null` turns it off.
  - `deload_percent`: percent (1 to 50) taken off each working set's weight on a deload, rounded down to a loadable weight; `null` means 10 (5 for `double_progression`).
  - `amrap_bonus_reps`: weight progression only; reps on the last working AMRAP (or failure) set that earn a larger increment. `null` turns it off.
  - `amrap_bonus_multiplier`: multiple of `increment_value` (above 1, up to 5) the AMRAP bonus adds; `null` means 2.

### `delete_workout_preset`

- **Description:** Permanently deletes a workout preset. Requires `confirmed=true`; without it the tool returns a prompt and does not delete.
- **Parameters:**
  - `preset_id` (number): Numeric ID of the workout preset to delete.
  - `confirmed` (boolean): Must be `true` to delete.

### `delete_exercise_entry`

- **Description:** Deletes a specific exercise entry from the user's diary.
- **Parameters:**
  - `entry_id` (string): UUID of the exercise entry to delete.

### `suggest_alternatives`

- **Description:** Ranked substitutes for an exercise that train the same primary muscles, with the reason for each (same muscles, same equipment, same movement, done recently, in library). Draws on the user's library and, when their Free Exercise DB provider is active, the Free Exercise DB catalog (catalog results are not in the library yet; the user adds them from exercise search). See [Adaptive Coaching](/features/exercises/adaptive-coaching).
- **Parameters:**
  - `exercise_id` (string, optional): UUID of the exercise.
  - `exercise_name` (string, optional): Exact name, alternative to the ID.
  - `alternative_mode` (string, optional): `similar` (default, prefers the same equipment) or `different_equipment` (only exercises using none of its equipment).
  - `equipment` (string, optional): Comma-separated equipment the user has; results need nothing else.
  - `avoid_muscles` (string, optional): Comma-separated muscles to avoid, e.g. for an injury.
  - `limit` (number, optional): Maximum results (1–50, default 10).

### `rate_workout`

- **Description:** Records how a logged workout felt. The workout is identified by any exercise entry ID from `sparky_get_exercise_diary`. Only the fields given change; omitted fields keep what is already recorded (`difficulty: null` clears it, `pain: false` clears pain and its note). Adaptive suggestions use it next time: pain on a named exercise (`scope: exercise`) makes that exercise lighter, while pain on the whole workout without naming an exercise holds weight instead. Pain never adds load. Only workouts logged as sessions (`log_workout`, presets or live workouts) can be rated.
- **Parameters:**
  - `entry_id` (string): UUID of an exercise entry in the workout.
  - `scope` (string, optional): `session` (default) rates the whole workout; `exercise` rates only this exercise.
  - `difficulty` (string, optional): `too_easy`, `just_right` or `too_hard`.
  - `pain` (boolean, optional): Pain or discomfort was felt; omit to keep what is recorded.
  - `pain_note` (string, optional): What hurt (max 500 characters; implies `pain=true`, cannot be combined with `pain=false`).

### `get_workout_coaching`

- **Description:** How the next session's suggestions will adapt to recent feedback, for one exercise or every exercise in a preset, with the reason for each (lighter after pain, hold after "too hard", a step up after "too easy" twice, variation hints). Reports when the user has turned adaptive suggestions off.
- **Parameters:**
  - `exercise_id` / `exercise_name` (string, optional): One exercise.
  - `preset_id` (number) / `preset_name` (string), optional: Every exercise in a workout preset.

## Reading exercises and the diary

These tools only read and return JSON.

### `sparky_search_exercises`

- **Description:** Searches the exercises the user can log, or browses all of them A to Z when `query` is left out.
- **Parameters:**
  - `query` (string, optional): Name or part of it.
  - `muscle_group` (string, optional): Primary or secondary muscle, e.g. `chest`. Case does not matter for standard names.
  - `equipment` (string or string[], optional): e.g. `dumbbell`; a list matches any of them.
  - `limit` (default 20, at most 50), `offset`.

### `sparky_get_exercise_details`

- **Description:** One exercise in full, with instructions and images.
- **Parameters:** `exercise_id` or `exercise_name` (exact name).

### `sparky_get_exercise_diary`

- **Description:** Logged exercises with their sets, for a day or a range (default today, oldest first). Exercises logged as one workout share a `session_id`; `session`, on the first of them, has its name, notes, location and score.
- **Parameters:**
  - `date`, or `start_date` and `end_date` (YYYY-MM-DD, optional).
  - `latest` (boolean, optional): Newest entries first, across all dates unless dates are given.
  - `include_daily_energy` (boolean, optional): Also list a device's daily "Active Calories" summary.
  - `limit` (default 20, at most 50), `offset`.

### `sparky_get_exercise_progress`

- **Description:** History of one exercise: sets, volume, best set and estimated one-rep max per day.
- **Parameters:** `exercise_id` or `exercise_name`, and optionally `start_date`, `end_date`, `limit`, `offset`.
