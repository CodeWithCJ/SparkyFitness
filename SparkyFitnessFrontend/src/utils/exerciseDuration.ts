import { setsDurationMinutes, type TimedSetLike } from '@workspace/shared';

const DERIVED_DURATION_TOLERANCE_MIN = 0.05;
const DURATION_CHANGE_EPSILON_MIN = 1e-9;

export interface DurationSetLike extends TimedSetLike {
  completed_at?: string | null;
}

export interface EntryDurationProvenance {
  exercise_preset_entry_id?: string | null;
  source?: string | null;
  avg_heart_rate?: number | null;
}

function timedSetsDurationMinutes(
  sets: readonly TimedSetLike[] | null | undefined
): number {
  const rows = Array.isArray(sets) ? sets : [];
  const totalSeconds = rows.reduce((sum, set) => {
    const duration = Number(set.duration);
    return sum + (Number.isFinite(duration) && duration > 0 ? duration : 0);
  }, 0);
  return totalSeconds / 60;
}

function hasLiveOrTelemetryProvenance(
  provenance: EntryDurationProvenance | undefined,
  initialSets: readonly DurationSetLike[] | null | undefined
): boolean {
  if (provenance?.exercise_preset_entry_id) {
    return true;
  }
  if (
    provenance?.avg_heart_rate != null &&
    Number(provenance.avg_heart_rate) > 0
  ) {
    return true;
  }
  const normalizedSource = provenance?.source?.trim().toLowerCase();
  if (normalizedSource && normalizedSource !== 'manual') {
    return true;
  }
  return (
    Array.isArray(initialSets) &&
    initialSets.some(
      (set) =>
        typeof set.completed_at === 'string' && set.completed_at.trim() !== ''
    )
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
 * must not overwrite an independently recorded workout duration (live/preset
 * sessions, telemetry-backed entries, or non-matching manual durations) when
 * the user edits weights, reps, rest timers, or set counts. Only timed-set
 * duration changes or genuinely set-derived entries re-derive duration.
 */
export function shouldRederiveDurationFromSets(params: {
  initialDurationMinutes: number | null | undefined;
  initialSets: readonly DurationSetLike[] | null | undefined;
  nextSets: readonly TimedSetLike[];
  setsChanged: boolean;
  durationEdited: boolean;
  provenance?: EntryDurationProvenance;
}): boolean {
  const {
    initialDurationMinutes,
    initialSets,
    nextSets,
    setsChanged,
    durationEdited,
    provenance,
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

  const timedDurationChanged =
    Math.abs(
      timedSetsDurationMinutes(nextSets) - timedSetsDurationMinutes(initialSets)
    ) > DURATION_CHANGE_EPSILON_MIN;
  if (timedDurationChanged) {
    return true;
  }

  if (hasLiveOrTelemetryProvenance(provenance, initialSets)) {
    return false;
  }

  return (
    Math.abs(initialDuration - initialSetsDuration) <
    DERIVED_DURATION_TOLERANCE_MIN
  );
}
