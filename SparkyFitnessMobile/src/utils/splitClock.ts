import {
  isHybridRaceShape,
  splitPartKind,
  summarizeSessionSplits,
  type PresetSessionResponse,
  type SessionSplitSummary,
  type SplitClockKind,
  type SplitPartInput,
  type WorkoutFormat,
} from '@workspace/shared';
import type { ActiveWorkoutState } from '../stores/activeWorkoutStore';

/** The parts of the live workout the split clock reads. */
export type SplitClockState = Pick<
  ActiveWorkoutState,
  | 'session'
  | 'steps'
  | 'completedSetIds'
  | 'setStartedAt'
  | 'startedAt'
  | 'intervalPhases'
  | 'workoutFormat'
  | 'splitClockEnabled'
>;

export function isSplitClockOn(state: {
  workoutFormat: WorkoutFormat;
  splitClockEnabled: boolean;
}): boolean {
  return state.workoutFormat === 'for_time' && state.splitClockEnabled;
}

/**
 * When the race clock started: after the countdown. A pause and resume moves
 * the work phase forward, which must not move the origin of parts already
 * timed, so the earliest part start keeps it from running late.
 */
export function splitOriginMs(
  state: Pick<SplitClockState, 'intervalPhases' | 'startedAt'> &
    Partial<Pick<SplitClockState, 'setStartedAt'>>
): number | null {
  const phaseStart =
    state.intervalPhases.find((p) => p.kind === 'work')?.startsAt ??
    state.startedAt;
  let earliestPart: number | null = null;
  for (const ms of Object.values(state.setStartedAt ?? {})) {
    if (ms != null && (earliestPart == null || ms < earliestPart)) {
      earliestPart = ms;
    }
  }
  if (phaseStart == null) return earliestPart;
  return earliestPart == null ? phaseStart : Math.min(phaseStart, earliestPart);
}

/** One part per set, in the order the workout runs them. */
export function buildSplitParts(
  state: Pick<
    SplitClockState,
    'session' | 'steps' | 'completedSetIds' | 'setStartedAt'
  >
): SplitPartInput[] {
  const exercises = new Map(
    (state.session?.exercises ?? []).map((e) => [e.id, e])
  );
  return state.steps.map((step) => {
    const snapshot = exercises.get(step.exerciseId)?.exercise_snapshot;
    return {
      name: step.exerciseName,
      kind: splitPartKind(snapshot?.name, snapshot?.category),
      startedAtMs: state.setStartedAt[step.setId] ?? null,
      endedAtMs: state.completedSetIds[step.setId] ?? null,
    };
  });
}

/** Null unless the split clock is on. */
export function splitSummaryOf(
  state: SplitClockState
): SessionSplitSummary | null {
  const origin = splitOriginMs(state);
  if (!isSplitClockOn(state) || origin == null) return null;
  return summarizeSessionSplits(buildSplitParts(state), origin);
}

/**
 * How long each exercise took by the split clock, and when it first began.
 * Empty unless the clock is on. Without this, a station is given all the time
 * since the previous station ended, the runs in between included.
 */
export function splitExerciseTiming(
  state: SplitClockState
): Map<string, { minutes: number; startedAtMs: number }> {
  const timing = new Map<string, { minutes: number; startedAtMs: number }>();
  if (!isSplitClockOn(state)) return timing;
  buildSplitParts(state).forEach((part, i) => {
    const { startedAtMs, endedAtMs } = part;
    if (startedAtMs == null || endedAtMs == null) return;
    const exerciseId = state.steps[i]!.exerciseId;
    const soFar = timing.get(exerciseId);
    timing.set(exerciseId, {
      minutes:
        (soFar?.minutes ?? 0) + Math.max(0, endedAtMs - startedAtMs) / 60_000,
      startedAtMs: soFar?.startedAtMs ?? startedAtMs,
    });
  });
  return timing;
}

/** The `kind` saved with the score, once at least one part was timed. */
export function splitClockKindOf(
  state: SplitClockState
): SplitClockKind | undefined {
  const summary = splitSummaryOf(state);
  if (!summary || summary.splits.length === 0) return undefined;
  return isHybridRaceShape(buildSplitParts(state).map((p) => p.kind))
    ? 'hybrid_race'
    : 'split_clock';
}

/**
 * A timed cardio or hold set lasts as long as its split, so a run leg saves
 * its real time next to its distance.
 */
export function withSplitDurations(
  session: PresetSessionResponse,
  completedSetIds: Record<string, number>,
  setStartedAt: Record<string, number | null>,
  setIds: readonly string[]
): PresetSessionResponse {
  const wanted = new Set(setIds);
  return {
    ...session,
    exercises: session.exercises.map((exercise) => {
      const modality = exercise.exercise_snapshot?.modality;
      const timed =
        modality === 'duration_distance' ||
        modality === 'duration' ||
        modality === 'weight_duration' ||
        exercise.exercise_snapshot?.category?.toLowerCase() === 'cardio';
      if (!timed || !exercise.sets.some((s) => wanted.has(String(s.id)))) {
        return exercise;
      }
      return {
        ...exercise,
        sets: exercise.sets.map((set) => {
          const id = String(set.id);
          if (!wanted.has(id)) return set;
          const start = setStartedAt[id];
          const end = completedSetIds[id];
          return start != null && end != null
            ? { ...set, duration: Math.round((end - start) / 1000) }
            : set;
        }),
      };
    }),
  };
}
