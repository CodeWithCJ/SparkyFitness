import {
  isBodyweightModality,
  isExerciseLoadConvention,
  type ExerciseLoadConvention,
  type ExerciseModality,
} from '../constants/exercise.ts';

/**
 * The weight a set actually moved, in kg: the one number volume, estimated
 * 1RM and PRs are measured on.
 *
 * For most exercises that is the set's weight. For a bodyweight exercise
 * (`bodyweight_reps`) the set's weight is what was added (positive) or taken
 * off by assistance (negative), so the load is the lifter's body weight plus
 * it: a +20 kg dip at 80 kg moves 100 kg, a −30 kg assisted pull-up moves
 * 50 kg. With no known body weight the added weight alone is counted, so a
 * weighted set still registers and an assisted one counts nothing rather
 * than something negative.
 *
 * Every volume/1RM calculation (server SQL included, which mirrors this rule
 * inline) goes through here or copies it exactly.
 */
export function normalizeBodyweightPercentage(
  value: number | string | null | undefined
): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 100;
  return Math.min(200, Math.round(n * 100) / 100);
}

export function effectiveLoadKg(
  weightKg: number | null | undefined,
  modality: ExerciseModality,
  bodyWeightKg: number | null | undefined,
  bodyweightPercentage: number | null | undefined = 100
): number {
  const weight = Number(weightKg) || 0;
  if (!isBodyweightModality(modality)) return weight;
  const body = Number(bodyWeightKg) || 0;
  const pct = normalizeBodyweightPercentage(bodyweightPercentage);
  const scaledBody = body > 0 ? body * (pct / 100) : 0;
  return Math.max(0, body > 0 ? scaledBody + weight : weight);
}

/**
 * How many times a set's weight × reps counts toward volume under an
 * exercise's load convention (see `EXERCISE_LOAD_CONVENTIONS`). `side` is the
 * set's side, null for both. An unknown or missing convention counts once.
 * The server SQL (`setVolumeSql`) mirrors this exactly.
 */
export function volumeMultiplier(
  convention: ExerciseLoadConvention | string | null | undefined,
  side: 'left' | 'right' | null | undefined
): number {
  if (!isExerciseLoadConvention(convention)) return 1;
  if (convention === 'per_hand') return 2;
  if (convention === 'per_side') return side ? 1 : 2;
  return 1;
}

/**
 * The volume counting an exercise of this modality can keep. A bodyweight
 * exercise has no pair of dumbbells, so a per-hand choice made before the
 * tracking type changed falls back to the whole load; every other choice
 * stays as picked. Editors call it when the tracking type changes and before
 * they save, so the saved value is the one the picker shows.
 */
export function loadConventionForModality(
  convention: ExerciseLoadConvention,
  modality: ExerciseModality
): ExerciseLoadConvention {
  return modality === 'bodyweight_reps' && convention === 'per_hand'
    ? 'total'
    : convention;
}

/**
 * Weight × reps for one set, with a bodyweight exercise's load as above and
 * the exercise's load convention applied. Estimated 1RM and PRs do not use
 * the convention, only volume does.
 */
export function setVolumeKg(
  set: {
    weight?: number | null;
    reps?: number | null;
    side?: 'left' | 'right' | null;
  },
  modality: ExerciseModality,
  bodyWeightKg: number | null | undefined,
  convention?: ExerciseLoadConvention | string | null,
  bodyweightPercentage: number | null | undefined = 100
): number {
  return (
    effectiveLoadKg(set.weight, modality, bodyWeightKg, bodyweightPercentage) *
    (Number(set.reps) || 0) *
    volumeMultiplier(convention, set.side)
  );
}

export const KG_PER_LB = 0.45359237;

/** A kilogram figure in the lifter's unit, rounded to one decimal. */
export function kgInUnit(kg: number, unit: 'kg' | 'lbs'): number {
  const value = unit === 'lbs' ? kg / KG_PER_LB : kg;
  return Math.round(value * 10) / 10;
}

/**
 * The most reps an estimated 1RM is worked out from (#3544). Epley is a
 * straight line fitted to low-rep sets, so a long set gives a max nobody could
 * lift: 135 lb for 55 reps would read as 382 lb. Longer sets have no estimate.
 */
export const ONE_REP_MAX_MAX_REPS = 12;

function epley(load: number, reps: number): number {
  return load * (1 + reps / 30);
}

/**
 * Epley estimated one-rep max from a load and a rep count. 0 when either is
 * missing or not positive, or the set has more than ONE_REP_MAX_MAX_REPS reps.
 */
export function epleyOneRepMaxKg(
  loadKg: number | null | undefined,
  reps: number | null | undefined
): number {
  const load = Number(loadKg) || 0;
  const count = Number(reps) || 0;
  if (load <= 0 || count <= 0 || count > ONE_REP_MAX_MAX_REPS) return 0;
  return epley(load, count);
}

/**
 * Epley estimate that counts the reps left in the tank. An RPE of 8 means
 * about two more reps were possible, so 100 kg for 5 reps at RPE 8 is judged
 * as 100 kg for 7. With no RPE, or one outside 6 to 10 (more than four reps
 * left is too loose a guess to count), it is plain Epley. The rep limit is on
 * the reps performed, so 12 at RPE 8 still has an estimate.
 */
export function effortAdjustedOneRepMaxKg(
  loadKg: number | null | undefined,
  reps: number | null | undefined,
  rpe: number | null | undefined
): number {
  const plain = epleyOneRepMaxKg(loadKg, reps);
  if (plain === 0) return 0;
  const effort = Number(rpe);
  const repsLeft =
    Number.isFinite(effort) && effort >= 6 && effort <= 10 ? 10 - effort : 0;
  return repsLeft === 0
    ? plain
    : epley(Number(loadKg), Number(reps) + repsLeft);
}

/**
 * The body weight that applies on a given day: the latest reading on or
 * before it, else the earliest one after it (a lifter who only weighed in
 * later is closer to that than to nothing). Null with no readings at all.
 * `readings` may be in any order; days are `YYYY-MM-DD` strings.
 */
export function bodyWeightOnDay(
  readings: readonly { date: string; weightKg: number | null | undefined }[],
  day: string
): number | null {
  let before: { date: string; weightKg: number } | null = null;
  let after: { date: string; weightKg: number } | null = null;
  for (const reading of readings) {
    const weightKg = Number(reading.weightKg);
    if (!(weightKg > 0)) continue;
    if (reading.date <= day) {
      if (before == null || reading.date > before.date) {
        before = { date: reading.date, weightKg };
      }
    } else if (after == null || reading.date < after.date) {
      after = { date: reading.date, weightKg };
    }
  }
  return before?.weightKg ?? after?.weightKg ?? null;
}
