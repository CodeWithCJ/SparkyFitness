import { setsDurationMinutes, type TimedSetLike } from '@workspace/shared';

const DERIVED_DURATION_TOLERANCE_MIN = 0.05;
const DURATION_CHANGE_EPSILON_MIN = 1e-9;

function hasTimedSet(
  sets: readonly TimedSetLike[] | null | undefined
): boolean {
  return (
    Array.isArray(sets) && sets.some((set) => (Number(set.duration) || 0) > 0)
  );
}

/**
 * Effective duration in minutes for a logged exercise entry:
 * uses the entry's recorded `duration_minutes` when positive (e.g. from live
 * workout playback, watch telemetry, or explicit edit), falling back to the
 * sum of per-set durations and rest timers only when `duration_minutes` is
 * absent or zero.
 */
export function entryDurationMinutes(entry: {
  duration_minutes?: number | null;
  sets?: readonly TimedSetLike[] | null;
}): number {
  const recorded = Number(entry.duration_minutes);
  if (Number.isFinite(recorded) && recorded > 0) {
    return recorded;
  }
  return setsDurationMinutes(entry.sets);
}

/**
 * Whether editing sets in `EditExerciseEntryDialog` should replace the stored
 * `duration_minutes` with `setsDurationMinutes(nextSets)`.
 *
 * Removing every set always resets duration to 0. Otherwise, rep-based sets
 * whose only timers are `rest_time` must not overwrite an independently
 * recorded workout duration (such as elapsed session time from live playback
 * or watch telemetry) when the user edits weights, reps, or set counts.
 */
export function shouldRederiveDurationFromSets(params: {
  initialDurationMinutes: number | null | undefined;
  initialSets: readonly TimedSetLike[] | null | undefined;
  nextSets: readonly TimedSetLike[];
  setsChanged: boolean;
  durationEdited: boolean;
}): boolean {
  const {
    initialDurationMinutes,
    initialSets,
    nextSets,
    setsChanged,
    durationEdited,
  } = params;

  if (!setsChanged || durationEdited) {
    return false;
  }

  if (nextSets.length === 0) {
    return true;
  }

  const derivedSetsDuration = setsDurationMinutes(nextSets);
  if (derivedSetsDuration <= 0) {
    return false;
  }

  const initialDuration = Number(initialDurationMinutes);
  const hasRecordedDuration =
    Number.isFinite(initialDuration) && initialDuration > 0;
  if (!hasRecordedDuration) {
    return true;
  }

  const initialSetsDuration = setsDurationMinutes(initialSets);
  const derivedChanged =
    Math.abs(derivedSetsDuration - initialSetsDuration) >
    DURATION_CHANGE_EPSILON_MIN;
  if (!derivedChanged) {
    return false;
  }

  if (hasTimedSet(initialSets) || hasTimedSet(nextSets)) {
    return true;
  }

  return (
    Math.abs(initialDuration - initialSetsDuration) <
    DERIVED_DURATION_TOLERANCE_MIN
  );
}
