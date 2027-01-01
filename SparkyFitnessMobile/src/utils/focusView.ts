import {
  type ExerciseDistanceUnit,
  hasMachineStack,
  machineStackWeightsKg,
  stepAlongMachineStackKg,
  undoSessionAdjustment,
  type AppliedSessionChange,
  type ExerciseModality,
  type ExerciseRecentSessionSet,
  type MachineWeightStack,
  type PresetSessionResponse,
} from '@workspace/shared';
import type { TFunction } from 'i18next';
import type { WorkoutPreset } from '../types/workoutPresets';
import type { CompletedSetMap } from '../stores/activeWorkoutStore';
import { formatLocalizedNumber } from '../localization';
import { storedWeightInUnit, weightToKg } from './unitConversions';
import {
  effectiveSetDurationSec,
  formatDurationSeconds,
  isCardioModality,
  isDurationModality,
  isUntouchedFabricatedSet,
  isWarmupSetType,
  isWeightDistanceModality,
  isWeightDurationModality,
  setDistanceFromKm,
  setDistanceUnitLabel,
  type AssumedSetValues,
} from './workoutSession';

/**
 * A weight as the focus view shows it, in the display unit. Matches the
 * precision `storedWeightInUnit` restores: two decimals for kg (1.25 kg plate
 * steps stay exact), one for lbs, so converted values carry no noise.
 */
export function formatFocusWeight(value: number, unit: 'kg' | 'lbs'): string {
  return formatLocalizedNumber(value, {
    maximumFractionDigits: unit === 'kg' ? 2 : 1,
  });
}

export function formatWeightInput(value: number, unit: 'kg' | 'lbs'): string {
  return formatSetInput(value, unit === 'kg' ? 2 : 1);
}

// Keep editable values round-trippable through the set parsers. Display-only
// grouping, localised minus signs and bidi marks can change a number on blur.
export function formatSetInput(value: number, precision = 1): string {
  const magnitude = formatLocalizedNumber(Math.abs(value), {
    useGrouping: false,
    numberingSystem: 'latn',
    maximumFractionDigits: precision,
  });
  return value < 0 ? '-' + magnitude : magnitude;
}

/** How long after a manual page change the focus view stops following. */
export const FOCUS_FOLLOW_GRACE_MS = 30_000;

const SWIPE_DISTANCE = 64;
const SWIPE_VELOCITY = 600;
const SWIPE_MIN_DISTANCE = 20;
const LAST_TIME_MAX_SETS = 5;

/**
 * The weight +/- of a focus stepper on a machine with a weight stack (#3990):
 * one position along the stack from a display-unit weight, in the display
 * unit; null past either end. Undefined without a usable stack, so the
 * stepper keeps its fixed step.
 */
export function machineStackStepper(
  stack: MachineWeightStack | null | undefined,
  unit: 'kg' | 'lbs'
): ((base: number, direction: 1 | -1) => number | null) | undefined {
  if (!hasMachineStack(stack)) return undefined;
  const positionsKg = machineStackWeightsKg(stack);
  return (base, direction) => {
    // A position shown rounded in the display unit (12 kg as 26.5 lb, which
    // reads back as 12.02 kg) is that position, so the next press moves on
    // from it instead of landing on it again.
    const shown = positionsKg.find(
      (positionKg) => storedWeightInUnit(positionKg, unit) === base
    );
    const fromKg = shown ?? weightToKg(base, unit);
    // Positions that show as the same value in this unit (8.1 and 8.13 kg are
    // both 17.9 lb) count as one step, so a press always changes the value.
    let next = stepAlongMachineStackKg(stack, fromKg, direction);
    while (next != null && storedWeightInUnit(next, unit) === base) {
      next = stepAlongMachineStackKg(stack, next, direction);
    }
    return next == null ? null : storedWeightInUnit(next, unit);
  };
}

/** How far the reps wheel reaches. */
export const REPS_WHEEL_RANGE = { max: 100 };

/** Seconds a hold's -/+ tap (or a turn of its wheel) moves its length. */
export const HOLD_STEP_SEC = 5;
/** How far the hold wheel reaches; the shortest hold is one step. */
export const HOLD_WHEEL_RANGE = { min: HOLD_STEP_SEC, max: 600 };

/** How far the weight wheel reaches; an assisted bodyweight set goes below 0. */
export function weightWheelRange(
  unit: 'kg' | 'lbs',
  signed: boolean
): { min: number; max: number } {
  return unit === 'kg'
    ? { min: signed ? -200 : 0, max: 500 }
    : { min: signed ? -450 : 0, max: 1100 };
}

const roundToCents = (value: number) => Math.round(value * 100) / 100;
/** Bounds a walk along `stepFrom`, far past any real weight stack. */
const MAX_WALKED_VALUES = 500;
/** How many steps past the range a value typed beyond it is filled to. */
const MAX_GRID_EXTENSION = 200;

/**
 * What a set-entry wheel offers, ascending: every multiple of `step` between
 * the bounds, or each position `stepFrom` reaches (a machine's weight stack).
 * `base`, the value the wheel opens on, is always one of them, since a typed
 * weight can sit off the grid.
 */
export function setWheelValues({
  base,
  step,
  stepFrom,
  min,
  max,
}: {
  base: number;
  step: number;
  stepFrom?: (base: number, direction: 1 | -1) => number | null;
  min: number;
  max: number;
}): number[] {
  const values = new Set([base]);
  if (stepFrom != null) {
    for (const direction of [1, -1] as const) {
      let next = stepFrom(base, direction);
      while (
        next != null &&
        !values.has(next) &&
        values.size < MAX_WALKED_VALUES
      ) {
        values.add(next);
        next = stepFrom(next, direction);
      }
    }
  } else {
    const size = step > 0 ? step : 1;
    // The slack keeps a bound that is itself a step (0.3 / 0.1 is 2.99…).
    const up = Math.floor(Math.max(max, base) / size + 1e-9);
    const down = Math.ceil(Math.min(min, base) / size - 1e-9);
    // A mistyped value far outside the range stays selectable on its own,
    // without a step for every position between it and the range.
    const rangeLast = Math.floor(max / size + 1e-9);
    const rangeFirst = Math.ceil(min / size - 1e-9);
    const last = Math.min(up, rangeLast + MAX_GRID_EXTENSION);
    const first = Math.max(down, rangeFirst - MAX_GRID_EXTENSION);
    for (let i = first; i <= last; i++) {
      // `+ 0` turns the -0 of a grid that starts below zero into 0.
      values.add(roundToCents(i * size) + 0);
    }
  }
  return [...values].sort((a, b) => a - b);
}

/** Whether the active exercise should pull the view, given the last manual move. */
export function shouldFollowActive(
  lastManualAt: number | null,
  now: number
): boolean {
  return lastManualAt == null || now - lastManualAt >= FOCUS_FOLLOW_GRACE_MS;
}

/**
 * The page step a horizontal pan means: +1 (next exercise) for a swipe left,
 * -1 for a swipe right, 0 when it was too short and slow. A fast flick counts
 * over a shorter distance.
 */
export function swipePageDelta(
  translationX: number,
  velocityX: number
): -1 | 0 | 1 {
  const far = Math.abs(translationX) >= SWIPE_DISTANCE;
  const fast =
    Math.abs(velocityX) >= SWIPE_VELOCITY &&
    Math.abs(translationX) >= SWIPE_MIN_DISTANCE;
  if (!far && !fast) return 0;
  return translationX < 0 ? 1 : -1;
}

/** "Plan: {sets} × {reps}" inputs; null unless every working set plans the same reps. */
export function summarizePlan(
  sets: readonly { id: number | string; set_type?: string | null }[],
  plannedSetValues: Record<string, AssumedSetValues>
): { sets: number; reps: number } | null {
  const working = sets.filter((s) => !isWarmupSetType(s.set_type));
  const reps = new Set(
    working.map((s) => plannedSetValues[String(s.id)]?.reps)
  );
  const [only] = reps;
  return only != null && reps.size === 1
    ? { sets: working.length, reps: only }
    : null;
}

/**
 * Last session's working sets, most relevant first, shaped by the exercise
 * modality: "40×7" or "7" for reps, "0:45" or "20×0:45" for holds, "0:30 · 5 km"
 * for cardio, "40×50 m" for carries. Sets with nothing to show are dropped.
 */
export function formatLastTimeSets(
  previousSets: readonly ExerciseRecentSessionSet[] | undefined,
  weightUnit: 'kg' | 'lbs',
  modality: ExerciseModality,
  distanceUnit: ExerciseDistanceUnit = 'km'
): string[] {
  const weightText = (kg: number | null | undefined) =>
    kg == null
      ? null
      : formatFocusWeight(storedWeightInUnit(kg, weightUnit), weightUnit);
  return (previousSets ?? [])
    .filter((s) => !isWarmupSetType(s.setType))
    .slice(0, LAST_TIME_MAX_SETS)
    .map((s) => {
      const weight = weightText(s.weight);
      if (isDurationModality(modality)) {
        const seconds = effectiveSetDurationSec(
          { duration: s.duration ?? null, reps: s.reps },
          modality
        );
        const distance =
          isCardioModality(modality) && s.distance != null
            ? `${formatLocalizedNumber(setDistanceFromKm(s.distance, distanceUnit), { maximumFractionDigits: 2 })} ${setDistanceUnitLabel(distanceUnit)}`
            : null;
        return [
          seconds != null ? formatDurationSeconds(seconds) : null,
          distance,
        ]
          .filter((part) => part != null)
          .join(' · ');
      }
      if (isWeightDistanceModality(modality)) {
        const distance =
          s.distance != null
            ? `${formatLocalizedNumber(
                setDistanceFromKm(s.distance, distanceUnit, modality),
                { maximumFractionDigits: 1 }
              )} ${setDistanceUnitLabel(distanceUnit, modality)}`
            : null;
        return [weight, distance].filter((part) => part != null).join('×');
      }
      if (isWeightDurationModality(modality)) {
        return [
          weight,
          s.duration != null ? formatDurationSeconds(s.duration) : null,
        ]
          .filter((part) => part != null)
          .join('×');
      }
      if (weight != null && s.reps != null) return `${weight}×${s.reps}`;
      if (s.reps != null) return String(s.reps);
      if (s.duration != null) return formatDurationSeconds(s.duration);
      return weight ?? '';
    })
    .filter((text) => text !== '');
}

/** How many past sessions the focus view lists under the sets. */
export const RECENT_SESSIONS_LISTED = 3;

/** What the recent-sessions line plots: one number per past session. */
export type RecentSessionMetric = 'weight' | 'reps' | 'duration' | 'distance';

/**
 * The best working set of each past session, oldest first, for the small
 * progress line: the heaviest weight (kg), the most reps, the longest time
 * (seconds) or the farthest distance (km). The metric follows the exercise's
 * modality. Where one is missing or stayed the same, the next one that changed
 * is plotted, so more reps or a longer hold at the same weight still shows.
 * Sessions without a value are left out, never plotted as zero. Null under two
 * points.
 */
export function recentSessionTrend(
  sessions: readonly {
    entryDate: string;
    sets: readonly ExerciseRecentSessionSet[];
  }[],
  modality: ExerciseModality
): {
  metric: RecentSessionMetric;
  points: { date: string; value: number }[];
} | null {
  const valueOf = (
    set: ExerciseRecentSessionSet,
    metric: RecentSessionMetric
  ): number | null =>
    metric === 'duration'
      ? effectiveSetDurationSec(
          { duration: set.duration ?? null, reps: set.reps },
          modality
        )
      : (set[metric] ?? null);
  // Zero is no measurement, except that assisted bodyweight sets are stored
  // below zero and a smaller assist is progress.
  const isMeasured = (value: number | null, metric: RecentSessionMetric) => {
    if (value == null || !Number.isFinite(value)) return false;
    return metric === 'weight' ? value !== 0 : value > 0;
  };
  const pointsFor = (metric: RecentSessionMetric) =>
    sessions
      .flatMap((session) => {
        const values = session.sets
          .filter((set) => !isWarmupSetType(set.setType))
          .map((set) => valueOf(set, metric))
          .filter((value): value is number => isMeasured(value, metric));
        return values.length > 0
          ? [{ date: session.entryDate, value: Math.max(...values) }]
          : [];
      })
      .reverse();
  const metrics: RecentSessionMetric[] = isCardioModality(modality)
    ? ['distance', 'duration']
    : isDurationModality(modality)
      ? ['duration']
      : isWeightDurationModality(modality)
        ? ['weight', 'duration']
        : isWeightDistanceModality(modality)
          ? ['weight', 'distance']
          : ['weight', 'reps'];
  const trends = metrics
    .map((metric) => ({ metric, points: pointsFor(metric) }))
    .filter(({ points }) => points.length >= 2);
  return (
    trends.find(({ points }) =>
      points.some((point) => point.value !== points[0].value)
    ) ??
    trends[0] ??
    null
  );
}

/**
 * Short, translated lines on how today's workout differs in structure from the
 * preset it started from (the same differences the "Update preset?" check
 * counts): exercises added or removed, and a changed number of sets.
 */
export function describePresetChanges(
  session: PresetSessionResponse,
  preset: WorkoutPreset,
  t: TFunction,
  completedSetIds: CompletedSetMap,
  sessionChanges: readonly AppliedSessionChange[] = []
): string[] {
  const lines: string[] = [];
  const unmatched = [...preset.exercises];
  // Mirror buildPresetUpdateExercises: an exercise whose library row is gone
  // never reaches a preset, so it is neither added nor counted.
  // Exercises we skipped or replaced are put back first; those carry no
  // logged exercise, because the preset's own is what stays.
  const kept = undoSessionAdjustment(
    session.exercises
      .filter((e) => e.exercise_id != null)
      .map((logged) => ({
        exercise_id: logged.exercise_id,
        superset_group: logged.superset_group ?? null,
        sets: logged.sets.map(({ set_type }) => ({ set_type })),
        logged: logged as typeof logged | null,
      })),
    preset.exercises.map((saved) => ({
      exercise_id: saved.exercise_id,
      superset_group: saved.superset_group ?? null,
      sets: (saved.sets ?? []).map(({ set_type }) => ({ set_type })),
      logged: null,
    })),
    sessionChanges
  );
  const matchedIndexes: number[] = [];
  for (const item of kept) {
    const exercise = item.logged;
    const name =
      exercise?.exercise_snapshot?.name ??
      t('workout.exercise', { defaultValue: 'Exercise' });
    const index = unmatched.findIndex(
      (p) => p != null && p.exercise_id === item.exercise_id
    );
    if (index < 0) {
      lines.push(
        t('workoutComplete.changes.added', {
          defaultValue: '{{name}} added.',
          name,
        })
      );
      continue;
    }
    matchedIndexes.push(preset.exercises.indexOf(unmatched[index]));
    const [match] = unmatched.splice(index, 1, null as never);
    if (exercise == null) continue;
    const before = match.sets?.length ?? 0;
    // A preset exercise saved without sets shows one untouched placeholder
    // set in the session; that is not a change. The same rule as
    // buildPresetUpdateExercises, so a used set always gets its line.
    const placeholderOnly = isUntouchedFabricatedSet(
      before,
      exercise.sets,
      completedSetIds
    );
    if (before !== item.sets.length && !placeholderOnly) {
      lines.push(
        t('workoutComplete.changes.sets', {
          defaultValue: '{{name}} {{count}} sets, was {{before}}.',
          defaultValue_one: '{{name}} {{count}} set, was {{before}}.',
          defaultValue_other: '{{name}} {{count}} sets, was {{before}}.',
          name,
          count: item.sets.length,
          before,
        })
      );
    } else if (
      !placeholderOnly &&
      item.sets.some(
        (set, i) =>
          (set.set_type ?? null) !== (match.sets?.[i]?.set_type ?? null)
      )
    ) {
      lines.push(
        t('workoutComplete.changes.setTypes', {
          defaultValue: '{{name}} set types changed.',
          name,
        })
      );
    }
    if (item.superset_group !== (match.superset_group ?? null)) {
      lines.push(
        t('workoutComplete.changes.superset', {
          defaultValue: '{{name}} superset changed.',
          name,
        })
      );
    }
  }
  for (const removed of unmatched) {
    if (removed == null) continue;
    lines.push(
      t('workoutComplete.changes.removed', {
        defaultValue: '{{name}} removed.',
        name: removed.exercise_name,
      })
    );
  }
  if (
    lines.length === 0 &&
    matchedIndexes.some((value, i) => i > 0 && value < matchedIndexes[i - 1])
  ) {
    lines.push(
      t('workoutComplete.changes.order', {
        defaultValue: 'Exercise order changed.',
      })
    );
  }
  return lines;
}
