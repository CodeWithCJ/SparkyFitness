import type {
  CreatePresetSessionRequest,
  PresetSessionResponse,
  UpdatePresetSessionRequest,
} from '@workspace/shared';
import type { ActiveWorkoutState } from '../stores/activeWorkoutStore';
import {
  splitClockKindOf,
  splitExerciseTiming,
  splitSummaryOf,
} from './splitClock';
import {
  buildSessionExercisesPayload,
  storesSetStart,
  toEntryTimeString,
} from './workoutSession';

/** The parts of the live workout a save is built from. */
export type ActiveWorkoutSnapshot = Pick<
  ActiveWorkoutState,
  | 'session'
  | 'completedSetIds'
  | 'prSetIds'
  | 'startedAt'
  | 'resumedDurationMinutes'
  | 'workoutFormat'
  | 'intervalRoundsCompleted'
  | 'intervalRepsCompleted'
  | 'timeCapSeconds'
  | 'intervalStatus'
  | 'intervalScalingNotes'
  | 'pendingCreate'
  | 'setStartedAt'
  | 'setStartSupported'
  | 'steps'
  | 'intervalPhases'
  | 'splitClockEnabled'
  | 'splitTargetSeconds'
> & { session: PresetSessionResponse };

/**
 * The body that saves the live workout as it stands: every exercise and set,
 * with what was logged. One builder for the autosave and for a workout handed
 * to the upload queue, so the two can never describe a workout differently.
 */
export function buildActiveWorkoutUpdateBody(
  state: ActiveWorkoutSnapshot,
  now: number = Date.now()
): UpdatePresetSessionRequest {
  const trimmedName = state.session.name.trim();
  // A finished split clock stops at the last tap, not at the save.
  const splits = splitSummaryOf(state);
  const splitKind = splitClockKindOf(state);
  const splitTiming = splitExerciseTiming(state);
  const exercises = buildSessionExercisesPayload(
    state.session,
    state.completedSetIds,
    state.prSetIds,
    state.startedAt,
    state.resumedDurationMinutes,
    storesSetStart(state) ? state.setStartedAt : undefined
  ).map((exercise, index) => {
    const timed = splitTiming.get(state.session.exercises[index]!.id);
    return timed
      ? {
          ...exercise,
          duration_minutes: timed.minutes,
          entry_time: toEntryTimeString(timed.startedAtMs),
        }
      : exercise;
  });
  const activityDetails =
    state.workoutFormat !== 'standard'
      ? [
          {
            detail_type: 'wod_score' as const,
            detail_data: {
              // Shared-schema key (read by web and the AI), plus the legacy
              // `format` key older mobile builds read.
              workout_format: state.workoutFormat,
              format: state.workoutFormat,
              rounds_completed: state.intervalRoundsCompleted,
              reps_completed: state.intervalRepsCompleted,
              time_cap_seconds: state.timeCapSeconds ?? undefined,
              elapsed_seconds: splits?.finished
                ? splits.totalSeconds
                : state.startedAt
                  ? Math.floor((now - state.startedAt) / 1000)
                  : undefined,
              ...(splitKind ? { kind: splitKind } : {}),
              ...(splitKind && state.splitTargetSeconds
                ? { target_seconds: state.splitTargetSeconds }
                : {}),
              status: state.intervalStatus,
              scaling_notes: state.intervalScalingNotes || undefined,
            },
          },
        ]
      : undefined;

  return {
    // Persist the (possibly renamed) session name; skip an empty string so
    // the server's min(1) name validation isn't tripped.
    ...(trimmedName.length > 0 ? { name: trimmedName } : {}),
    location: state.session.location ?? null,
    exercises,
    activity_details: activityDetails,
  };
}

/**
 * The body that creates, on the server, a workout that so far exists only on
 * this phone. It carries the phone-minted session id, so sending it twice
 * cannot make two workouts. Null when the session is not waiting for a create.
 */
export function buildActiveWorkoutCreateBody(
  state: ActiveWorkoutSnapshot,
  now: number = Date.now()
): CreatePresetSessionRequest | null {
  const pending = state.pendingCreate;
  if (pending == null) return null;
  const body = buildActiveWorkoutUpdateBody(state, now);
  return {
    id: state.session.id,
    name: body.name ?? state.session.name,
    entry_date: pending.entryDate,
    source: 'sparky',
    location: body.location,
    exercises: body.exercises?.map((exercise) => {
      const planned = pending.plannedSetCounts?.[exercise.id ?? ''];
      return planned?.exerciseId === exercise.exercise_id
        ? { ...exercise, planned_set_count: planned.count }
        : exercise;
    }),
    activity_details: body.activity_details,
    ...(pending.workoutPresetId != null
      ? { workout_preset_id: pending.workoutPresetId }
      : {}),
    ...(pending.workoutPlanAssignmentId != null
      ? { workoutPlanAssignmentId: pending.workoutPlanAssignmentId }
      : {}),
  };
}
