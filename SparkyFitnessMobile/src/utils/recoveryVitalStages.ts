export type VitalStage = 1 | 2 | 3 | 4 | 5;

type Vital = 'hrv' | 'rhr' | 'resp' | 'spo2' | 'wrist';
type ReferenceRange = { low: number; high: number };

/** A display-only comparison with the person's usual range. */
export function recoveryVitalStage(
  key: Vital,
  value: number | null | undefined,
  range?: ReferenceRange
): VitalStage | undefined {
  if (
    value == null ||
    !Number.isFinite(value) ||
    value <= 0 ||
    (key === 'spo2' && value > 100) ||
    !range
  ) {
    return undefined;
  }
  const { low, high } = range;
  const width = high - low;
  if (!Number.isFinite(width) || width <= 0) return undefined;

  const favorsHigher = key === 'hrv' || key === 'spo2';
  const favorsLower = key === 'rhr';
  if (value >= low && value <= high) {
    if (
      (favorsHigher && value >= high - width / 4) ||
      (favorsLower && value <= low + width / 4)
    ) {
      return 4;
    }
    return 3;
  }

  const belowRange = value < low;
  const distance = belowRange ? low - value : value - high;
  if ((belowRange && favorsLower) || (!belowRange && favorsHigher)) {
    // A large HRV or resting-heart-rate deviation can be unusual even in
    // the generally favorable direction. SpO₂ is already capped at 100.
    return key === 'spo2' || distance <= width / 2 ? 5 : 2;
  }
  return distance >= width / 2 ? 1 : 2;
}

/** Compare sleep duration to its target without awarding extra for more sleep. */
export function recoverySleepStage(
  minutes: number | null | undefined,
  needHours: number | null | undefined
): VitalStage | undefined {
  if (minutes == null || !Number.isFinite(minutes) || minutes <= 0) {
    return undefined;
  }
  const goalMinutes = Math.round((needHours ?? 0) * 60);
  if (!Number.isFinite(goalMinutes) || goalMinutes <= 0) return undefined;

  if (minutes >= goalMinutes) return 4;
  if (minutes >= goalMinutes * 0.9) return 3;
  if (minutes >= goalMinutes * 0.8) return 2;
  return 1;
}
