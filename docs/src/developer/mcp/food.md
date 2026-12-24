---
title: Food Management Tool
description: Comprehensive tool for tracking and managing dietary intake.
---

# Food Management Tool (`sparky_manage_food`)

The `sparky_manage_food` tool is the primary interface for all nutrition tracking and management within SparkyFitness. It allows users and AI agents to log food and meals, create custom food items, and edit their food diary. Reading saved foods and the diary has its own tools, see [Reading foods and the diary](#reading-foods-and-the-diary).

**Tool Name:** `sparky_manage_food`

**Description:** Primary tool for nutrition tracking. Use this to log food and meals, create custom food items, and edit your daily diary. Supports multi-turn conversations where you provide details one by one.

Send the action and its arguments as top-level fields. Unknown field names are rejected before the action runs. For example, use `meal_type` to select breakfast. A call with `mealType` fails without copying any entries.

## Actions

The `sparky_manage_food` tool supports the following actions:

### `list_frequent_foods`

- **Description:** The saved foods the user logged most, with counts and the last date (Quick Add foods are not listed).
- **Parameters:**
  - `days` (number, optional): How many days back to count, ending today (1-365, default 90).
  - `limit`, `offset` (number, optional): Paging.

### `find_duplicate_foods`

- **Description:** Read-only. Groups the user's own foods that share a name and brand once case, spaces and punctuation are ignored, with the default serving's nutrition and how often each was logged (all time). Lists up to 200 foods, in whole groups, and says so when there are more.
- **Parameters:**
  - `food_name` (string, optional): Only list groups where a food's name, or brand and name, contain this text (case, spaces and punctuation ignored).

### `merge_foods`

- **Description:** Folds duplicate foods into one, in one transaction. The removed foods' serving variants move to the kept food (not as its default). Diary entries, meal template items, meal plans, meal plan templates, favorites, recipe import mappings, water containers and food action tags that point at a removed food point at the kept one. The removed foods are then deleted. If the kept food has no barcode it takes one from a removed food; if it has no default serving, a removed food's default serving becomes its default.
- **Parameters:**
  - `keep_food_id` (string): UUID of the food to keep.
  - `remove_food_ids` (string[]): UUIDs of the duplicates, 1 to 20. A comma-separated or JSON array string is accepted.
- **Limits:** Only the user's own foods that are not shared publicly; the kept food cannot be a Quick Add food. Not available in a family member's account, and refused with `FORBIDDEN` when another account (a family member) uses a removed food in their own account (logged, planned, saved or on an action tag); nothing is merged then. Runs under the user's row-level security. Logged diary entries keep their stored name and nutrition. Notes, photos and provider links of the removed foods are not carried over, and their servings move as they are, so identical servings can end up side by side. If another request is changing the same foods, it fails with `BUSY` and changes nothing. There is no undo; the in-app chat asks for approval before running it.

### `list_meal_types`

- **Description:** Lists the built-in and custom meal types available to the user, including each type's `id`, `name`, and `sort_order`.

### `log_food`

- **Description:** Logs a food item to your daily diary. Handles both existing and new food items.
- **Parameters:**
  - `food_name` (string): The name of the food item.
  - `food_id` (string, optional): UUID of the food item (if known).
  - `variant_id` (string, optional): UUID of the food variant (if known).
  - `quantity` (number): The amount consumed.
  - `unit` (string): The unit of measurement (e.g., 'g', 'piece', 'serving').
  - `meal_type_id` (string, optional): UUID of a built-in or custom meal type.
  - `meal_type` (string, optional): Backwards-compatible built-in fallback (e.g., 'breakfast', 'lunch', 'dinner', 'snacks').
  - `entry_date` (string, YYYY-MM-DD): The date of the record.
- **Meal Type Precedence:** Provide at least one of `meal_type_id` or `meal_type`. When both are supplied, `meal_type_id` takes precedence.
- **Special Handling for Unknown Foods:** If `food_name` is not found, the AI will be instructed to infer nutritional details and create the food via `create_food` before re-attempting to log.

### `log_external_food`

- **Description:** The preferred way to log a match that `lookup_food_nutrition` returned from an external provider (USDA, OpenFoodFacts, Yazio, ...). The server re-fetches the provider result, saves the food with the provider's full nutrition, and logs it in one call. Prefer this over re-typing provider values into `create_food`; use `create_food` only when no provider has the food.
- **Parameters:**
  - `food_name` (string): The food name exactly as it appeared in the `lookup_food_nutrition` result.
  - `external_id` (string, optional): The result's External ID, pinning the exact provider item. Never pass this as `food_id`.
  - `provider_type` (string, optional): The provider the match came from.
  - `quantity` (number, optional): Servings consumed; defaults to 1.
  - `unit` (string, optional): Unit of measurement; defaults to `serving`.
  - `meal_type_id` (string, optional): UUID of a built-in or custom meal type.
  - `meal_type` (string, optional): Backwards-compatible built-in fallback.
  - `entry_date` (string, optional): `YYYY-MM-DD`; defaults to today.
  - `entry_time` (string, optional): Time for the entry.
  - `is_quick_food` (boolean, optional, default `false`): **Quick Add**, with the same meaning as on `create_food` below. Because this action is the one most provider matches take, Quick Add is usually applied here rather than on `create_food` — set the flag on whichever action you were already going to use rather than switching to `create_food`, which would trade verified provider nutrition for an estimate. If the food is already in the user's food list, the existing food is left visible and the confirmation says Quick Add was not applied; an existing food is never retroactively hidden.
- **Meal Type Requirement:** Provide at least one of `meal_type_id` or `meal_type`.
- **No provider match:** The tool returns a validation error containing a ready-to-copy `create_food` example. That example preserves both the meal selector and `is_quick_food` when they were supplied.

### `create_food`

- **Description:** Creates a new custom food item in the database with its nutritional information.
- **Parameters:** (all nutrition fields are flat, not nested under a `macros` object)
  - `food_name` (string): The name of the new food item.
  - `brand` (string, optional): The brand name of the food.
  - `calories` (number), `protein` (number), `carbs` (number), `fat` (number): required core macros.
  - `saturated_fat`, `polyunsaturated_fat`, `monounsaturated_fat`, `trans_fat`, `cholesterol`, `sodium`, `potassium`, `fiber`, `sugar`, `vitamin_a`, `vitamin_c`, `calcium`, `iron` (number, optional): micronutrients.
  - `gi` (string, optional, enum: "None", "Very Low", "Low", "Medium", "High", "Very High")
  - `quantity` (number, optional): The default serving size value.
  - `unit` (string, optional): The default serving size unit.
  - `meal_type_id` (string, optional): UUID of a built-in or custom meal type for automatic logging.
  - `meal_type` (string, optional): Backwards-compatible built-in fallback for automatic logging.
  - `entry_date` (string, optional): `YYYY-MM-DD` date for the automatic log; defaults to today.
  - `entry_time` (string, optional): Time for the automatic log.
  - `is_quick_food` (boolean, optional, default `false`): **Quick Add** — mirrors the web and mobile "Quick Add (don't save to my food list for future use)" checkbox. The food is logged to the diary but excluded from food search, favorites, recents, and the food list (`foods.is_quick_food = true`). Set it only when the user explicitly asks; because a quick food is hidden from every discovery query, the call must also supply `meal_type_id` (or `meal_type`), otherwise it is rejected with a validation error. The same flag exists on `log_external_food`, which is where most provider-backed foods are logged.
- **Returns:** a confirmation ending in `food_id`, `variant_id` (when the food has one) and `entry_id` (when the food was also logged). If the user already has a food with the same barcode, that food is reused and its IDs are returned.

### `search_meal`

- **Description:** Search for existing meal templates.
- **Parameters:**
  - `meal_name` (string): The name of the meal template to search for.

### `log_meal`

- **Description:** Logs a predefined meal template to your daily diary.
- **Parameters:**
  - `meal_id` (string, optional): UUID of the meal template (if known).
  - `meal_name` (string, optional): Name of the meal template (alternative to ID).
  - `meal_type_id` (string, optional): UUID of a built-in or custom meal type.
  - `meal_type` (string, optional): Backwards-compatible built-in fallback (e.g., 'breakfast', 'lunch', 'dinner', 'snacks').
  - `entry_date` (string, YYYY-MM-DD): The date of the record.
  - `quantity` (number, optional): Multiplier for the meal template.
  - `unit` (string, optional): Unit for the meal template multiplier.
- **Meal Type Requirement:** Provide at least one of `meal_type_id` or `meal_type`. When both are supplied, `meal_type_id` takes precedence.

### `create_meal`

- **Description:** Creates a reusable meal template directly from saved foods (or linked sub-meals) with full-batch ingredient quantities and configurable servings, without logging anything to the diary.
- **Parameters:**
  - `meal_name` (string): The name for the new meal template.
  - `ingredients` (array or JSON string, 1–100 items): Full-batch ingredient entries. Each item accepts:
    - `food_id` (string, optional): Internal food UUID from `sparky_search_foods` (never a provider External ID).
    - `food_name` (string, optional): Exact case-insensitive name of a saved food (alternative to `food_id`; on a miss, close matches are returned without creating the meal).
    - `variant_id` (string, optional): Serving variant UUID for the food.
    - `child_meal_id` (string, optional): UUID of an existing meal template to nest as a sub-meal (mutually exclusive with `food_id`, `food_name`, and `variant_id`).
    - `quantity` (number): Positive amount for the whole recipe batch.
    - `unit` (string, optional): Unit for `quantity` (defaults to `"serving"`). Convertible units (such as `kg` to `g`) are converted to the resolved variant's reference unit; incompatible units are rejected without guessing density.
  - `total_servings` (number, optional, default `1`): How many servings the recipe yields (`> 0`). Logging 1 serving scales all ingredients by `1 / total_servings`.
  - `serving_unit` (enum, optional, default `"serving"`): Unit for one meal serving — one of `serving`, `g`, `ml`, `oz`, `cup`, `tbsp`, `tsp`, or `piece`.
  - `serving_size` (number, optional, default `1`): Size of one serving in `serving_unit` (`> 0`; normalized to `1` when `serving_unit` is `"serving"`).
  - `description` (string, optional): Short label for the meal template.
  - `notes` (string, optional): Markdown reference note (e.g., recipe or preparation steps).
- **Validation & Returns:** All ingredients are validated before saving so a partial meal is never created. Returns a confirmation with ingredient count, serving yield, per-serving macro summary, and `meal_id`. Read-only API keys cannot run this action.

### `delete_entry`

- **Description:** Deletes a specific food or meal entry from the diary.
- **Parameters:**
  - `entry_id` (string): UUID of the entry to delete.
  - `entry_type` (enum: "food_entry", "food_entry_meal"): The type of entry.

### `update_entry`

- **Description:** Updates the quantity, unit, or meal type of an existing food or meal entry.
- **Parameters:**
  - `entry_id` (string): UUID of the entry to update.
  - `entry_type` (enum: "food_entry", "food_entry_meal"): The type of entry.
  - `quantity` (number, optional): The new amount.
  - `unit` (string, optional): The new unit of measurement.
  - `meal_type_id` (string, optional): UUID of the new built-in or custom meal type.
  - `meal_type` (string, optional): Backwards-compatible built-in fallback (e.g., 'breakfast', 'lunch', 'dinner', 'snacks').
- **Requirement:** Provide at least one mutable field (`quantity`, `unit`, `meal_type_id`, or `meal_type`). When both meal type selectors are supplied, `meal_type_id` takes precedence.

### `copy_from_yesterday`

Copy one meal slot or an entire day in one transaction. If any write fails, the diary stays unchanged. The result counts meal slots, so a breakfast with four foods counts as one. Use `meal_type` or `meal_type_id` to select a slot. The tool rejects saved meal, food and diary entry selectors such as `meal_name`, `food_id` and `entry_id`.

| Parameter | Meaning |
| --- | --- |
| `source_date` | Calendar date in `YYYY-MM-DD`. Defaults to yesterday in the diary’s time zone, even when a target date is provided. |
| `target_date` | Calendar date in `YYYY-MM-DD`. Defaults to today and must differ from the source. |
| `meal_type_id` | UUID of a built-in or custom meal type. Takes precedence over `meal_type`. |
| `meal_type` | Built-in name such as `breakfast`. Omit both selectors to copy the whole day. |
| `client_id` | Optional UUID for a single copy operation in this diary. Without one, every call creates a new copy. |

For safe retries, generate a UUID before the first call and send explicit dates. If the response is lost, retry in the **same diary** with the same UUID, dates and meal selection. A completed copy returns its original counts without adding servings. Reusing the UUID for a different selection in that diary fails. An empty result is also saved. Use a new UUID to copy entries added later or to request another serving.

### `save_as_meal_template`

- **Action Requirement:** This action cannot be inferred unambiguously. Always provide `action: "save_as_meal_template".`
- **Description:** Saves a set of food entries from a specific date and meal type as a new reusable meal template.
- **Parameters:**
  - `entry_date` (string, YYYY-MM-DD): The date from which to save entries.
  - `meal_type_id` (string, optional): UUID of a built-in or custom meal type.
  - `meal_type` (string, optional): Backwards-compatible built-in fallback (e.g., 'breakfast', 'lunch', 'dinner', 'snacks').
  - `meal_name` (string): The name for the new meal template.
  - `total_servings` (number, optional, default `1`): How many servings the saved diary entries yield as a recipe (`> 0`).
  - `serving_unit` (enum, optional, default `"serving"`): Unit for one meal serving — one of `serving`, `g`, `ml`, `oz`, `cup`, `tbsp`, `tsp`, or `piece`.
  - `serving_size` (number, optional, default `1`): Size of one serving in `serving_unit` (`> 0`; normalized to `1` when `serving_unit` is `"serving"`).
  - `description` (string, optional): A description for the meal template.
  - `notes` (string, optional): Markdown reference note (e.g., recipe or preparation steps).
- **Meal Type Requirement:** Provide at least one of `meal_type_id` or `meal_type`. When both are supplied, `meal_type_id` takes precedence.

## Reading foods and the diary

These tools only read and return JSON.

### `sparky_search_foods`

- **Description:** Searches the saved foods, or browses all of them when `query` is left out. Each food has `times_used` and `last_used` for the last 90 days (0 and null when not logged), counting only the active profile's own entries. `used_count` says how many matches were logged in that window. Unknown nutrients are left out, and so are those of 0 except calories, protein, carbs and fat; `sparky_get_food_details` returns every value.
- **Parameters:**
  - `query` (string, optional): Name or part of it.
  - `search_type` (enum, optional): `broad` (default) matches part of the name or brand, `exact` only the whole name. An exact search with no hit (without `used_only`) lists close matches in `note`.
  - `sort` (enum, optional): `auto` (default) lists close name matches (exact, prefix, whole word) the user logged in the window first, most logged first, then the other matches. `relevance` orders by name match only, `most_used` and `recent` by how often and how lately the user logged the food, `name` A to Z.
  - `used_only` (boolean, optional): `true` returns only foods logged in the window.
  - `limit` (default 20, at most 50), `offset`.

### `sparky_get_food_diary`

- **Description:** Logged foods and meals for a day or a range (default today, by date and entry time), with `total_calories` for the whole range (supplements are not included; `nutrition_warning` counts entries left out because their calories are unknown or their amount cannot be worked out).
- **Parameters:**
  - `date`, or `start_date` and `end_date` (YYYY-MM-DD, optional).
  - `latest` (boolean, optional): Newest entries first in one `entries` list, across all dates unless dates are given. `total_calories` is not included.
  - `limit` (default 20, at most 50), `offset`.

### `sparky_get_nutrition_summary`

- **Description:** Nutrition totals per day for a range.
- **Parameters:** `date`, or `start_date` and `end_date`.
