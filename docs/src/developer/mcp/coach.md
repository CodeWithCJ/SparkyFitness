---
title: Coaching and Trends Tool
description: Provides health summaries and analyzes long-term trends for coaching insights.
---

# Coaching and Trends Tools

The coaching tools are designed to provide high-level insights into a user's health status and long-term trends. It aggregates data from various sources (food, exercise, check-ins) to offer summaries and identify patterns relevant for health coaching.

**Tool Names:** `sparky_get_health_summary`, `sparky_analyze_trends`, `sparky_get_30_day_trends`, `sparky_detect_patterns`, `sparky_generate_coaching_plan`, `sparky_review_calorie_target` (a group of separate tools, not a single one)

## Tools within Coach

### `sparky_get_health_summary`
- **Description:** Get a summary of the user's health status (Nutrition, Fitness, Vitals, Hydration) for a specific date range. Vitals include the latest weight, average resting heart rate and overnight HRV (from each day's main sleep, resting heart rate falling back to check-ins) and average workout heart rate; each is `null` when nothing was recorded.
- **Parameters:**
    - `start_date` (string, YYYY-MM-DD): Start date for the summary.
    - `end_date` (string, YYYY-MM-DD, optional): End date for the summary. Defaults to `start_date` if not provided.

### `sparky_analyze_trends`
- **Description:** Weight trend and average daily calories over the last `days` days.
- **Parameters:**
    - `days` (number, optional): Number of days to analyze. Defaults to 7.

### `sparky_review_calorie_target`
- **Description:** Read-only weekly check of the saved calorie target. Uses the adaptive TDEE (`services/AdaptiveTdeeService.ts`) as maintenance, the rate the target implies against the rate the weight trend shows, average intake against the target, and the calories for common weekly rates or a chosen one. Judges nothing while the estimate is still learning or fewer than 70% of the days were logged, flags targets under the clinical minimum, and tells the model not to lower a target the user did not follow. The arithmetic is `reviewCalorieTarget` in `shared/src/utils/calorieTargetReview.ts`. Changing the goal is `sparky_manage_goals` `set_goals`.
- **Parameters:**
    - `desired_kg_per_week` (number, -1 to 1, optional): Weekly change the user wants; negative to lose.

### `sparky_detect_patterns`
- **Description:** The user's [What affects me](/features/reports) findings: the same tested pairs over the last 90 days, from the same service (`services/insightsService.ts`). Each finding has a plain sentence, both averages and both day counts; `still_needed` says what is missing. Only strong findings are returned, often none, and they are associations, not causes. Owner only.
- **Parameters:**
    - `days` (number, optional): Accepted for compatibility and ignored.

### `sparky_get_30_day_trends`
- **Description:** Trends for the 30 days ending on `end_date`: food, goal adherence, exercise, mood, sleep, symptoms and weights. `adherence` compares each day with food logged (the per-day rows `sparky_get_nutrition_summary` uses; today, later days, supplement-only and calorie-free days left out) with that day's goals as `sparky_get_goal_snapshot` shows them: calories within 10% over or under, protein at or above the goal, each with its own `days_compared`. `sync` is as of now, whatever `end_date` is: it lists sources that write their own rows (activity, sleep, food, water and similar) with the local time of the latest written or edited row (`updated_at`; food entries and single water entries only have `created_at`, so editing them does not count, and in-place rewrites that don't set `updated_at` don't move it either). Weight readings go into check-ins, which keep no source, so they are not listed: an empty list or an old time does not mean the scale didn't sync. Either is `null` only if it could not be read. For weight and calories over another number of days, use `sparky_analyze_trends` (`days`); the other trends here cover 30 days only.
- **Parameters:**
    - `end_date` (string, YYYY-MM-DD, optional): End date for the 30-day period. Defaults to today.
