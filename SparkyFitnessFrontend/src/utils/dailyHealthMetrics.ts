import type { DailyHealthMetrics } from '@workspace/shared';

// Metrics that make a provider displayable without its other fields.
const NON_LOAD_FIELDS = [
  'resting_heart_rate',
  'vo2_max',
  'race_prediction_5k_seconds',
  'race_prediction_10k_seconds',
  'race_prediction_half_marathon_seconds',
  'race_prediction_marathon_seconds',
  'endurance_score',
  'hill_score',
  'lactate_threshold_bpm',
] as const satisfies readonly (keyof DailyHealthMetrics)[];

// Devices can report negative sentinel values instead of a score.
export const wearableLevel = (value?: number | null) =>
  value != null && value >= 0 && value <= 100 ? value : null;

const nonNegative = (value?: number | null) =>
  value != null && Number.isFinite(value) && value >= 0 ? value : null;

export function supplementalWearableReadings(row?: DailyHealthMetrics) {
  return {
    maxStress: wearableLevel(row?.max_stress_level),
    heartRateRecovery: nonNegative(row?.heart_rate_recovery_1min),
    fitnessAge: nonNegative(row?.fitness_age),
    recoveryTime: nonNegative(row?.recovery_time_hours),
  };
}

export function bodyBattery(row: DailyHealthMetrics) {
  const high = wearableLevel(row.body_battery_highest);
  const low = wearableLevel(row.body_battery_lowest);
  const charged = nonNegative(row.body_battery_charged);
  const drained = row.body_battery_drained;
  if (
    high != null ||
    low != null ||
    charged != null ||
    Number.isFinite(drained)
  ) {
    return {
      high,
      low,
      charged,
      drained: Number.isFinite(drained) ? drained : null,
    };
  }
}

/** Polar can send zero strain with a negative ratio or tolerance when
 * load is unavailable. Use the same readings for selection and display. */
export function trainingLoad(row: DailyHealthMetrics) {
  const ratio = nonNegative(row.acwr_ratio);
  const chronic = nonNegative(row.chronic_training_load);
  const missingStrain =
    row.acute_training_load === 0 &&
    ratio == null &&
    chronic == null &&
    (row.acwr_ratio != null || row.chronic_training_load != null);
  const readings = {
    acute: missingStrain ? null : nonNegative(row.acute_training_load),
    weekly: nonNegative(row.weekly_training_load),
    chronic,
    ratio,
  };
  for (const kind of ['acute', 'weekly', 'chronic', 'ratio'] as const) {
    const value = readings[kind];
    if (value != null) {
      return {
        kind,
        value,
        weekly: kind === 'weekly' ? null : readings.weekly,
        ratio: kind === 'ratio' ? null : ratio,
        chronic: kind === 'chronic' ? null : chronic,
      };
    }
  }
}

/**
 * Pick the daily_health_metrics row the wearable card should render.
 *
 * The table holds one row per provider per day, and the API orders only by
 * entry_date, so for a multi-provider user the first row is arbitrary -- often
 * an empty shell from a provider that synced something else that day (e.g. a
 * HealthKit row holding only total_calories). Taking index 0 hid the card
 * outright in that case.
 *
 * Prefer a row that was already displayable before partial Body Battery was
 * supported. Use partial Body Battery or supplemental readings when there is
 * no such row. Keep the card single-provider so the badge identifies the
 * source of every value.
 */
export const selectDisplayableHealthMetrics = (
  metrics: DailyHealthMetrics[] | undefined
): DailyHealthMetrics | undefined =>
  metrics?.find(
    (row) =>
      wearableLevel(row.body_battery_highest) != null ||
      wearableLevel(row.avg_stress_level) != null ||
      wearableLevel(row.training_readiness_score) != null ||
      NON_LOAD_FIELDS.some((field) => row[field] != null) ||
      trainingLoad(row) != null
  ) ??
  metrics?.find(bodyBattery) ??
  metrics?.find((row) =>
    Object.values(supplementalWearableReadings(row)).some(
      (value) => value != null
    )
  );
