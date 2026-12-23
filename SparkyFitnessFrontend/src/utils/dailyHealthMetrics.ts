import { DailyHealthMetrics } from '@workspace/shared';

/**
 * Fields the Daily Wearable Health Summary card actually renders as a headline
 * value. A row carrying none of these is an empty shell for that provider.
 */
const NON_LOAD_FIELDS = [
  'body_battery_highest',
  'avg_stress_level',
  'resting_heart_rate',
  'vo2_max',
  'training_readiness_score',
  'race_prediction_5k_seconds',
  'race_prediction_10k_seconds',
  'race_prediction_half_marathon_seconds',
  'race_prediction_marathon_seconds',
  'endurance_score',
  'hill_score',
  'lactate_threshold_bpm',
] as const satisfies readonly (keyof DailyHealthMetrics)[];

/**
 * Whether a daily_health_metrics row carries real Training Load values.
 * Polar reports `cardio_load_status: "LOAD_STATUS_NOT_AVAILABLE"` with
 * `strain: 0`, `tolerance: -1`, and `cardio_load_ratio: -1`; negative chronic
 * load or ACWR ratio are sentinels for unavailable data, not real readings.
 */
export const hasValidTrainingLoad = (row: DailyHealthMetrics): boolean => {
  if (row.weekly_training_load != null) return true;
  if (row.chronic_training_load != null && row.chronic_training_load >= 0) {
    return true;
  }
  if (row.acwr_ratio != null && row.acwr_ratio >= 0) return true;
  if (row.acute_training_load != null) {
    const hasNegativeSentinel =
      (row.acwr_ratio != null && row.acwr_ratio < 0) ||
      (row.chronic_training_load != null && row.chronic_training_load < 0);
    return !(row.acute_training_load === 0 && hasNegativeSentinel);
  }
  return false;
};

/**
 * Pick the daily_health_metrics row the wearable card should render.
 *
 * The table holds one row per provider per day, and the API orders only by
 * entry_date, so for a multi-provider user the first row is arbitrary -- often
 * an empty shell from a provider that synced something else that day (e.g. a
 * HealthKit row holding only total_calories). Taking index 0 hid the card
 * outright in that case.
 *
 * Returns the first row with something worth showing, or undefined when no
 * provider reported any of these metrics for the day. The card is
 * single-provider by design -- it badges metrics.source_provider -- so this
 * selects one row rather than merging several, which would mislabel the badge.
 */
export const selectDisplayableHealthMetrics = (
  metrics: DailyHealthMetrics[] | undefined
): DailyHealthMetrics | undefined =>
  metrics?.find(
    (row) =>
      NON_LOAD_FIELDS.some((f) => row[f] != null) || hasValidTrainingLoad(row)
  );
