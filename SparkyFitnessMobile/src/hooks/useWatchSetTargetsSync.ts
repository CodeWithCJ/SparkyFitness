import { useEffect } from 'react';
import type { PresetSessionResponse } from '@workspace/shared';
import { useActiveWorkoutStore } from '../stores/activeWorkoutStore';
import WatchConnectivity, {
  type WatchSetTargetPayload,
} from '../../modules/watch-connectivity';
import { isSplitClockOn, splitOriginMs } from '../utils/splitClock';
import {
  effectiveSetDurationSec,
  historyForExercise,
  isDurationModality,
  isWeightDistanceModality,
  isWeightDurationModality,
  resolveLiveAssumedSetValues,
  resolveSnapshotModality,
} from '../utils/workoutSession';
import { timedTargetForSet } from './useFocusHold';
import { useWatchConnectivity } from './useWatchConnectivity';
import {
  finiteNumberOrNull,
  finiteNumberOrUndefined,
} from '../utils/watchPayload';

type ActiveWorkoutState = ReturnType<typeof useActiveWorkoutStore.getState>;

/** The store fields a set's target resolves from. */
type TargetSources = Pick<
  ActiveWorkoutState,
  | 'previousSessionSets'
  | 'earlierSessionSets'
  | 'plannedSetValues'
  | 'exerciseConfigs'
  | 'coachingSignals'
  | 'returnEase'
  | 'declinedAdaptive'
  | 'weightUnit'
  | 'workoutFormat'
>;

/**
 * Weight/reps the watch should show for every set: what was entered on the
 * phone, else the value the phone's own row shows in gray — the preset's
 * planned value with the progression bump, ramp and adaptive adjustment
 * applied. Keyed by set id.
 */
export function resolveWatchSetTargets(
  session: PresetSessionResponse,
  sources: TargetSources
): Map<
  string,
  {
    weightKg: number | null;
    reps: number | null;
    repsTyped: boolean;
    durationSec: number | null;
    previousDurationSec: number | null;
    /** A carry's distance in km; null on every other exercise. */
    distanceKm: number | null;
  }
> {
  const targets = new Map<
    string,
    {
      weightKg: number | null;
      reps: number | null;
      repsTyped: boolean;
      durationSec: number | null;
      previousDurationSec: number | null;
      distanceKm: number | null;
    }
  >();
  for (const exercise of session.exercises) {
    const modality = resolveSnapshotModality(exercise.exercise_snapshot);
    // A loaded hold keeps its weight but is timed like any hold; a carry has
    // weight and distance and no reps.
    const durationLike =
      isDurationModality(modality) || isWeightDurationModality(modality);
    const carry = isWeightDistanceModality(modality);
    const assumed = resolveLiveAssumedSetValues(
      exercise,
      historyForExercise(sources.previousSessionSets, exercise.exercise_id),
      sources
    );
    exercise.sets.forEach((set, index) => {
      const assumedSet = assumed[index];
      const ownDuration = durationLike
        ? effectiveSetDurationSec(
            {
              duration: set.duration ?? null,
              reps: set.reps ?? null,
            },
            modality
          )
        : null;
      // Only a length typed on the phone or planned makes the watch count
      // down, the same target the phone's focus view counts down
      // (`timedTargetForSet`: holds only, planned length until edited). The
      // gray value from last time is a hint, not a target: the phone runs a
      // stopwatch from zero for it, so the watch must too.
      const target = finiteNumberOrNull(
        ownDuration ??
          timedTargetForSet(exercise, String(set.id), sources.plannedSetValues)
            ?.targetSec ??
          null
      );
      const durationSec = target != null && target > 0 ? target : null;
      // Last time's length, shown in gray on the idle stopwatch like the
      // phone's gray value. Only when no length was typed for this set.
      const assumedDuration = finiteNumberOrNull(assumedSet?.duration);
      const previousDurationSec =
        durationSec == null &&
        durationLike &&
        assumedDuration != null &&
        assumedDuration > 0
          ? assumedDuration
          : null;
      targets.set(String(set.id), {
        repsTyped: !durationLike && !carry && set.reps != null,
        weightKg:
          finiteNumberOrNull(set.weight) ??
          finiteNumberOrNull(assumedSet?.weight),
        // A duration set's legacy seconds live in `reps`. Sending those as
        // reps would put "45 REPS" next to a 0:45 countdown.
        reps:
          durationLike || carry
            ? null
            : (finiteNumberOrNull(set.reps) ??
              finiteNumberOrNull(assumedSet?.reps)),
        durationSec,
        previousDurationSec,
        distanceKm: carry
          ? (finiteNumberOrNull(set.distance) ??
            finiteNumberOrNull(assumedSet?.distance))
          : null,
      });
    });
  }
  return targets;
}

/**
 * Keeps a paired watch's set targets, completions and rest in step with the
 * phone, including a rest changed after it started (+15s, pause, Skip).
 * The plan the watch is armed with is built at live start, before each
 * exercise's history has loaded, so it only carries the preset's planned
 * values — without this a progression bump shown on the phone never reaches
 * the wrist, and a set logged on the phone stays open on the watch. Each
 * change sends the full target list and completed set ids; the watch keeps
 * the newest revision and still prefers anything the wearer typed there.
 */
export function useWatchSetTargetsSync(enabled: boolean): void {
  const { isSupported, isPaired } = useWatchConnectivity(enabled);
  const active = enabled && isSupported && isPaired;
  useEffect(() => {
    if (!active || !WatchConnectivity) return;
    const watch = WatchConnectivity;
    let lastSent: { sessionId: string; key: string } | null = null;
    let lastRevision = 0;

    const sync = (state: ActiveWorkoutState): void => {
      const { session, watchArmedAt } = state;
      if (session == null || session.type !== 'preset') return;
      // Nothing until this session has been armed on the watch: an update
      // queued ahead of its `workoutStart` has no plan to land on.
      if (watchArmedAt == null || !Number.isFinite(watchArmedAt)) return;
      const targets: WatchSetTargetPayload[] = [];
      for (const [setId, value] of resolveWatchSetTargets(session, state)) {
        const targetWeightKg = finiteNumberOrUndefined(value.weightKg);
        const targetReps = finiteNumberOrUndefined(value.reps);
        const targetDurationSec = finiteNumberOrUndefined(value.durationSec);
        const previousDurationSec = finiteNumberOrUndefined(
          value.previousDurationSec
        );
        const targetDistanceKm = finiteNumberOrUndefined(value.distanceKm);
        targets.push({
          setId,
          ...(targetWeightKg !== undefined ? { targetWeightKg } : {}),
          ...(targetReps !== undefined ? { targetReps } : {}),
          repsTyped: value.repsTyped,
          ...(targetDurationSec !== undefined ? { targetDurationSec } : {}),
          ...(previousDurationSec !== undefined ? { previousDurationSec } : {}),
          ...(targetDistanceKm !== undefined ? { targetDistanceKm } : {}),
        });
      }
      const completedSetIds = Object.keys(state.completedSetIds).sort();
      // The newest timer running for a set not yet logged, so the watch can
      // show the same clock. The watch shows one set at a time and holds one
      // timer, so older ones are not sent: a second would replace the first
      // there.
      const setTimers: Record<string, number> = {};
      let newest: [string, number] | null = null;
      for (const setId of Object.keys(state.setTimerStartedAt).sort()) {
        const startedAt = state.setTimerStartedAt[setId];
        if (state.completedSetIds[setId] != null) continue;
        if (!Number.isFinite(startedAt)) continue;
        if (newest == null || startedAt > newest[1])
          newest = [setId, startedAt];
      }
      if (newest != null) setTimers[newest[0]] = newest[1];
      // Only PRs among the logged sets: a PR flag outlives an un-log.
      const prSetIds = Object.keys(state.prSetIds)
        .filter((id) => state.completedSetIds[id] != null)
        .sort();
      const restStartedStep =
        state.rest.state === 'resting' && state.restStartedBySetId != null
          ? state.steps.find((s) => s.setId === state.restStartedBySetId)
          : undefined;
      const restEndsAt = finiteNumberOrUndefined(state.rest.endsAt);
      const restDurationSeconds = finiteNumberOrUndefined(
        state.rest.durationSec
      );
      const rest =
        state.rest.state === 'resting' && restEndsAt !== undefined
          ? {
              restState: 'resting' as const,
              restEndsAt,
              ...(restDurationSeconds !== undefined
                ? { restDurationSeconds }
                : {}),
              ...(state.restStartedBySetId != null
                ? { restSetId: state.restStartedBySetId }
                : {}),
              ...(restStartedStep?.exerciseId != null
                ? { restExerciseEntryId: restStartedStep.exerciseId }
                : {}),
            }
          : {
              restState:
                state.rest.state === 'paused'
                  ? ('paused' as const)
                  : ('ready' as const),
            };
      // The part still to do began now or earlier: the watch counts it from
      // here, not from when this update reaches it.
      const nextPart = isSplitClockOn(state)
        ? state.steps.find((s) => state.completedSetIds[s.setId] == null)
        : undefined;
      // Without a start of its own it began when the part before it ended;
      // only the first part begins at the race start.
      const previousPart =
        nextPart != null
          ? state.steps[state.steps.indexOf(nextPart) - 1]
          : undefined;
      const partStartedAt = finiteNumberOrUndefined(
        nextPart != null
          ? (state.setStartedAt[nextPart.setId] ??
              (previousPart != null
                ? state.completedSetIds[previousPart.setId]
                : splitOriginMs(state)))
          : undefined
      );
      const key = JSON.stringify([
        watchArmedAt,
        targets,
        completedSetIds,
        setTimers,
        prSetIds,
        partStartedAt,
        rest,
      ]);
      if (lastSent?.sessionId === session.id && lastSent.key === key) return;
      lastSent = { sessionId: session.id, key };
      // Wall-clock based so a JS restart cannot send a revision the watch
      // already has; bumped past the last one for sends in the same ms.
      lastRevision = Math.max(lastRevision + 1, Date.now());
      void watch.updateSetTargets({
        sessionId: session.id,
        armedAt: watchArmedAt,
        revision: lastRevision,
        targets,
        completedSetIds,
        setTimers,
        prSetIds,
        ...(partStartedAt !== undefined ? { partStartedAt } : {}),
        ...rest,
      });
    };

    sync(useActiveWorkoutStore.getState());
    return useActiveWorkoutStore.subscribe((state, prev) => {
      if (
        state.session === prev.session &&
        state.completedSetIds === prev.completedSetIds &&
        state.setTimerStartedAt === prev.setTimerStartedAt &&
        state.setStartedAt === prev.setStartedAt &&
        state.prSetIds === prev.prSetIds &&
        state.watchArmedAt === prev.watchArmedAt &&
        state.rest === prev.rest &&
        state.restStartedBySetId === prev.restStartedBySetId &&
        state.previousSessionSets === prev.previousSessionSets &&
        state.plannedSetValues === prev.plannedSetValues &&
        state.exerciseConfigs === prev.exerciseConfigs &&
        state.coachingSignals === prev.coachingSignals &&
        state.returnEase === prev.returnEase &&
        state.declinedAdaptive === prev.declinedAdaptive &&
        state.weightUnit === prev.weightUnit &&
        state.exerciseUnits === prev.exerciseUnits &&
        state.workoutFormat === prev.workoutFormat
      ) {
        return;
      }
      sync(state);
    });
  }, [active]);
}
