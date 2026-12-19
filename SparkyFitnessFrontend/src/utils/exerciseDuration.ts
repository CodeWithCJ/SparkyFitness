import {
  isUserOriginatedSource,
  setsDurationMinutes,
  type TimedSetLike,
} from '@workspace/shared';

const DERIVED_DURATION_TOLERANCE_MIN = 0.05;
const DURATION_CHANGE_EPSILON_MIN = 1e-9;
const DURATION_CHANGE_EPSILON_SEC = 1e-9;

function positiveTimedDurations(
  sets: readonly TimedSetLike[] | null | undefined
): number[] {
  if (!Array.isArray(sets)) {
    return [];
  }
  const durations: number[] = [];
  for (const set of sets) {
    const duration = Number(set.duration);
    if (Number.isFinite(duration) && duration > 0) {
      durations.push(duration);
    }
  }
  return durations.sort((a, b) => a - b);
}

function hasTimedDurationChanged(
  initialSets: readonly TimedSetLike[] | null | undefined,
  nextSets: readonly TimedSetLike[] | null | undefined
): boolean {
  const initialDurations = positiveTimedDurations(initialSets);
  const nextDurations = positiveTimedDurations(nextSets);
  if (initialDurations.length !== nextDurations.length) {
    return true;
  }
  return initialDurations.some(
    (duration, index) =>
      Math.abs(duration - (nextDurations[index] ?? 0)) >
      DURATION_CHANGE_EPSILON_SEC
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
 * Removing every set always resets duration to 0. Otherwise, rest-only edits
 * must not overwrite an independently recorded workout duration (external
 * synced entries, or live-session/manual durations that diverge from the
 * initial set sum) when the user edits weights, reps, rest timers, or set
 * counts. Timed-set duration changes and user-originated entries whose stored
 * duration matches the initial set sum re-derive duration normally.
 */
export function shouldRederiveDurationFromSets(params: {
  initialDurationMinutes: number | null | undefined;
  initialSets: readonly TimedSetLike[] | null | undefined;
  nextSets: readonly TimedSetLike[];
  setsChanged: boolean;
  durationEdited: boolean;
  source?: string | null;
}): boolean {
  const {
    initialDurationMinutes,
    initialSets,
    nextSets,
    setsChanged,
    durationEdited,
    source,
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

  if (hasTimedDurationChanged(initialSets, nextSets)) {
    return true;
  }

  const initialSetsDuration = setsDurationMinutes(initialSets);
  const derivedChanged =
    Math.abs(derivedSetsDuration - initialSetsDuration) >
    DURATION_CHANGE_EPSILON_MIN;
  if (!derivedChanged) {
    return false;
  }

  if (source?.trim() && !isUserOriginatedSource(source)) {
    return false;
  }

  return (
    Math.abs(initialDuration - initialSetsDuration) <
    DERIVED_DURATION_TOLERANCE_MIN
  );
}
