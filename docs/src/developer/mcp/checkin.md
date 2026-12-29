---
title: Health Check-in Management Tool
description: Tool for logging and tracking various health metrics including biometrics, mood, sleep, and fasting.
---

# Health Check-in Management Tool (`sparky_manage_checkin`)

The `sparky_manage_checkin` tool is a primary interface for logging and tracking various health metrics. It allows users and AI agents to record biometrics (weight, steps, measurements), custom health metrics, mood, sleep, and fasting windows.

**Tool Name:** `sparky_manage_checkin`

**Description:** Primary tool for health tracking. Use this to log your WEIGHT, daily step count, height, body measurements (waist, neck, hips), mood, sleep duration/quality, and fasting windows. Supports providing health details across multiple turns.

## Actions

The `sparky_manage_checkin` tool supports the following actions:

### `log_biometrics`
- **Description:** Logs or updates various biometric measurements for a given date.
- **Parameters:**
    - `entry_date` (string, YYYY-MM-DD): The date of the record.
    - `weight` (number, optional): Weight value.
    - `weight_unit` (enum: "kg", "lbs", "lb", "g", optional): Unit for weight (defaults to kg).
    - `steps` (number, optional): Daily step count.
    - `height` (number, optional): Height value.
    - `height_unit` (enum: "cm", "in", "inch", "ft", optional): Unit for height.
    - `neck` (number, optional): Neck measurement.
    - `waist` (number, optional): Waist measurement.
    - `hips` (number, optional): Hips measurement.
    - `measurements_unit` (enum: "cm", "in", "inch", optional): Unit for body measurements.
    - `body_fat` (number, optional): Body fat percentage.

### `log_custom_metric`
- **Description:** Logs a value for a user-defined custom health category.
- **Parameters:**
    - `category_name` (string): Name of the custom category (e.g., "Blood Pressure").
    - `value` (string or number): The value to record.
    - `unit` (string, optional): Unit for the recorded value.
    - `notes` (string, optional): Optional notes for the entry.
    - `entry_date` (string, YYYY-MM-DD): The date of the record.

### `list_categories`
- **Description:** Lists all user-defined custom health categories.
- **Parameters:** None.

### `create_category`
- **Description:** Creates a new custom health category for logging.
- **Parameters:**
    - `category_name` (string): Name of the custom category.
    - `unit` (string, optional): Unit for the new category.

### `log_mood`
- **Description:** Logs a new mood check-in. Every call adds a check-in, so a day can hold several. Every parameter is optional, but at least one of mood, energy, focus, notes or tags is required. The check-in is timestamped with the current time, or with local noon when `entry_date` is another day.
- **Parameters:**
    - `mood_value` (integer 1-10, optional): Mood score. There is no default; omit it for a check-in with no mood.
    - `energy_value` (integer 1-5, optional): Energy rating (1 = drained, 5 = energized).
    - `focus_value` (integer 1-5, optional): Focus rating (1 = scattered, 5 = locked in).
    - `notes` (string, optional): Optional notes about the mood.
    - `mood_tags` (string[], optional): Mood tags or emotions, for example `["anxious", "tired"]`.
    - `entry_date` (string, YYYY-MM-DD, optional): The date of the record. Defaults to today.

### `log_fasting`
- **Description:** Logs a fasting window. An `end_time` without `fasting_status` is saved as `COMPLETED`; explicit `ACTIVE` with an `end_time` and `COMPLETED` without one are rejected. A `COMPLETED` fast with an `end_time` is saved with its duration, like a past fast added in the app, and is refused when it overlaps another fast. Without `end_time` or `fasting_status`, it starts an `ACTIVE` fast.
- **Parameters:**
    - `start_time` (string, ISO 8601): Start timestamp of the fasting window.
    - `end_time` (string, ISO 8601, optional): End timestamp of the fasting window.
    - `fasting_status` (enum: "ACTIVE", "COMPLETED", "CANCELLED", optional): Current status of the fast.
    - `fasting_type` (string, optional): Type of fasting (e.g., "Intermittent").

### `list_fasting`
- **Description:** Lists saved fasts, newest first, with their IDs, times in the user's timezone and duration.
- **Parameters:**
    - `limit` (number, optional): Fasts per page, 1-50. Defaults to 20.
    - `offset` (number, optional): Fasts to skip from the newest.

### `update_fasting`
- **Description:** Changes a saved fast and recalculates its duration. An `end_time` completes a fast that is still active. Times that overlap another fast are refused, except on a cancelled fast. A finished fast cannot be made active again.
- **Parameters** (at least one besides `fast_id`):
    - `fast_id` (string, UUID): ID from `list_fasting`.
    - `start_time` (string, ISO 8601, optional): New start.
    - `end_time` (string, ISO 8601, optional): New end.
    - `fasting_status` (enum: "COMPLETED", "CANCELLED", optional): New status.
    - `fasting_type` (string, optional): New type.

### `delete_fasting`
- **Description:** Deletes a fast. When automatic fasting is enabled, syncing can create a fast for the same period again from the food diary (for qualifying meal gaps in the last 14 days without an overlapping or nearby saved fast).
- **Parameters:**
    - `fast_id` (string, UUID): ID from `list_fasting`.

### `log_sleep`
- **Description:** Logs sleep details for a given date.
- **Parameters:**
    - `entry_date` (string, YYYY-MM-DD): The date of the sleep entry.
    - `duration_seconds` (number, optional): Total sleep duration in seconds.
    - `sleep_score` (number, optional): Sleep quality score (0-100).
    - `bedtime` (string, ISO 8601, optional): Bedtime timestamp.
    - `wake_time` (string, ISO 8601, optional): Wake up timestamp.
    - `source` (string, optional): Source of data (e.g., "manual", "Garmin", "Fitbit").

### `list_checkin_diary`
- **Description:** Retrieves all logged health check-in entries (biometrics, mood, sleep, custom metrics) for a specific date. Every mood check-in of the day is listed in time order, each as `- HH:MM <score>/10<ratings><tags> — notes` in the user's timezone (the score is omitted for a check-in with no mood). A device-derived mood (Garmin or import) is shown only when no manual check-in that day has a mood. Sleep bed and wake times are shown as `YYYY-MM-DD HH:MM` in the zone the night was recorded in (else the user's timezone; a recording zone that differs from the user's is named on the line), and fasting start and end times in the user's timezone. Custom metrics that hold a raw data series, such as Garmin's "Raw Stress Data", are listed as `(raw data series, not shown)`. Custom metrics are shown with their unit. Values from a health app, device or import (HealthKit, Health Connect, Garmin, ...) are only counted, in one line naming their sources, unless `include_custom` is true; values entered in Sparky or by hand are always listed.
- **Parameters:**
    - `entry_date` (string, YYYY-MM-DD, optional): The date to retrieve the diary for. Defaults to today.
    - `include_custom` (boolean, optional): Also list custom metric values from a health app, device or import, each with its source. Defaults to false.

### `get_biometrics_history`
- **Description:** Standard measurements (weight, body measurements, steps, body composition, BMR, resting heart rate) as one JSON row per day, newest day first. A row holds only the fields that have a value, rounded to two places, plus `updated_at`, when the day's standard measurements were last written (any field; a day with only custom values has none). Weight, muscle mass and bone mass are in `weight_unit`, body measurements in `measurement_unit` (the user's preferred units, shown once at the top); body fat and body water are percentages, BMR is kcal and resting heart rate is bpm. Custom metric values entered in Sparky or by hand are listed under `custom` on their day (name, value, and unit, source and notes when set), entered values first; when one day holds more than fits, the rest are counted in that day's `custom_not_shown`, which points to `get_custom_metrics_history` for that date (with `category_name` when the day is still too long). Other custom values are left out and counted in `custom_left_out` unless `include_custom` is true, which lists all of them; `get_custom_metrics_history` lists them one metric at a time.
- **Parameters:**
    - `start_date` (string, YYYY-MM-DD, optional): Start of the range. Defaults to 1970-01-01 (all history).
    - `end_date` (string, YYYY-MM-DD, optional): End of the range. Defaults to 9999-12-31 (all history).
    - `metrics` (array or string, optional): Only these fields: `weight`, `height`, `neck`, `waist`, `hips`, `steps`, `body_fat`, `muscle_mass`, `bone_mass`, `body_water`, `bmr`, `resting_heart_rate`. A comma-separated string, a JSON-encoded array, simple plurals (`weights`) and the stored column names (`body_fat_percentage`, ...) are accepted too. Days without any of them are left out, and so are custom metrics unless `include_custom` is true (then every custom value and its day is listed).
    - `include_custom` (boolean, optional): Also list custom metric values from a health app, device or import. Defaults to false.
    - `limit` (number, optional): Days per page, 1-366. Defaults to 60. A string of digits (`"30"`) is read as a number; `true` or `[30]` is rejected.
    - `offset` (number, optional): Days to skip from the newest. The reply's `total_count`, `has_more` and `next_offset` say where the next page starts.

### `get_custom_metrics_history`
- **Description:** Lists custom metric values by day, newest day first, one `- <name>: <value> <unit>` line per value under a `## YYYY-MM-DD` heading. Long decimals are rounded to two places and raw data series are left out, so a week of device metrics fits in one result; when the result is still too long, the oldest days are dropped.
- **Parameters:**
    - `start_date` (string, YYYY-MM-DD, optional): Start of the range.
    - `end_date` (string, YYYY-MM-DD, optional): End of the range.
    - `category_name` (string, optional): Only this metric, matched on its stored name first, then its display name (case-insensitive). When several metrics share that display name, the reply lists their stored names instead.
