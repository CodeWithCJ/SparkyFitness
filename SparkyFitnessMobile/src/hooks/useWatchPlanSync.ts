import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  activeWorkoutRunKey,
  type ActiveWorkoutRunKey,
  useActiveWorkoutStore,
} from '../stores/activeWorkoutStore';
import WatchConnectivity, {
  type WatchWorkoutStartPayload,
} from '../../modules/watch-connectivity';
import { isTempSetId } from '../utils/workoutSession';
import { saveActiveWorkoutSession } from './useActiveWorkoutAutosave';
import { queryClient } from './queryClient';
import {
  exerciseEquipmentLinksQueryKey,
  featureChoicesQueryKey,
  gymMachinesQueryKey,
  plateInventoryQueryKey,
} from './queryKeys';
import { fetchPlateInventory } from '../services/api/plateInventoryApi';
import { fetchGymMachines } from '../services/api/gymMachinesApi';
import { fetchExerciseEquipmentLinks } from '../services/api/exerciseEquipmentLinkApi';
import {
  buildWatchWorkoutStartPayload,
  getAcceptedWatchStartPayload,
} from './useStartLiveWorkout';
import { sendWatchExerciseImages } from '../services/watchExerciseImages';
import { useWatchConnectivity } from './useWatchConnectivity';

type ActiveWorkoutState = ReturnType<typeof useActiveWorkoutStore.getState>;

/**
 * The plan's shape: exercises, their sets and supersets, and the set order.
 * Weight/reps targets are left out; `useWatchSetTargetsSync` keeps those in
 * step on its own.
 */
function watchPlanStructureKey(plan: WatchWorkoutStartPayload): string {
  return JSON.stringify([
    plan.exercises.map((exercise) => [
      exercise.exerciseEntryId,
      exercise.exerciseId ?? null,
      exercise.name,
      exercise.supersetRun,
      exercise.bodyweight ?? false,
      exercise.equipment ?? null,
      exercise.plates ?? null,
      exercise.imageKey ?? null,
      exercise.imageCount ?? null,
      exercise.muscle ?? null,
      exercise.perSide ?? false,
      exercise.countReps ?? false,
      exercise.sets.map((set) => [
        set.setId,
        set.setType,
        set.restSeconds,
        set.restAfterSeconds,
        set.side ?? null,
        set.sideSwitchSetId ?? null,
      ]),
    ]),
    plan.setOrder,
    // Turning the split clock on or off changes the watch's display and rest.
    plan.splitClock ?? false,
  ]);
}

/**
 * Keeps a paired watch's workout plan in step when exercises, supersets or
 * sets are added, removed or regrouped on the phone mid-workout. The watch is
 * armed once at live start; without this it keeps the original plan, and
 * anything added later can only be logged on the phone.
 *
 * Waits while any set still has a temporary id, since a set the watch logged
 * under the temporary id would no longer match anything on the phone. It does
 * not wait for the debounced autosave to swap them: it asks for the save at
 * once (saves run one at a time, so this cannot overlap another), so what was
 * added on the phone reaches the wrist after one round trip to the server
 * instead of that plus the debounce.
 */
export function useWatchPlanSync(
  enabled: boolean,
  outboundEnabled: boolean = true
): void {
  const { t } = useTranslation();
  const { isSupported, isPaired } = useWatchConnectivity(enabled);
  const trackingActive = enabled && isSupported;
  const outboundActive = trackingActive && outboundEnabled && isPaired;
  // Preserve the last-sent plan structure across temporary pairing/session
  // transitions (e.g. Android discovery or iOS watch switch) so structural
  // edits made while inactive still sync when outbound delivery activates.
  const knownRef = useRef<{
    runKey: ActiveWorkoutRunKey;
    armedAt: number;
    key: string | null;
  } | null>(null);
  const lastRevisionRef = useRef(0);
  const flushedForRef = useRef('');

  // Observe the initial baseline for a restored/armed workout even before
  // pairing discovery completes so structural edits made while inactive are
  // published on first activation instead of treated as already delivered.
  useEffect(() => {
    if (!trackingActive || outboundActive || !WatchConnectivity) return;

    const recordBaseline = (state: ActiveWorkoutState): void => {
      const { session, watchArmedAt } = state;
      if (session == null || session.type !== 'preset' || watchArmedAt == null)
        return;
      const runKey = activeWorkoutRunKey(state);
      if (
        knownRef.current?.runKey === runKey &&
        knownRef.current.armedAt === watchArmedAt
      )
        return;
      const acceptedPlan = getAcceptedWatchStartPayload(runKey, watchArmedAt);
      if (acceptedPlan != null) {
        knownRef.current = {
          runKey,
          armedAt: watchArmedAt,
          key: watchPlanStructureKey(acceptedPlan),
        };
        return;
      }
      const hasTempSet = session.exercises.some((exercise) =>
        exercise.sets.some((set) => isTempSetId(set.id))
      );
      if (hasTempSet) {
        knownRef.current = { runKey, armedAt: watchArmedAt, key: null };
        return;
      }
      const plan = buildWatchWorkoutStartPayload(session, t, watchArmedAt);
      knownRef.current = {
        runKey,
        armedAt: watchArmedAt,
        key: watchPlanStructureKey(plan),
      };
    };

    recordBaseline(useActiveWorkoutStore.getState());
    return useActiveWorkoutStore.subscribe((state, prev) => {
      if (
        state.session === prev.session &&
        state.watchArmedAt === prev.watchArmedAt
      )
        return;
      recordBaseline(state);
    });
  }, [trackingActive, outboundActive, t]);

  useEffect(() => {
    if (!outboundActive || !WatchConnectivity) return;
    const watch = WatchConnectivity;

    const sync = (state: ActiveWorkoutState): void => {
      const { session, watchArmedAt } = state;
      if (session == null || session.type !== 'preset' || watchArmedAt == null)
        return;
      const runKey = activeWorkoutRunKey(state);
      const isSameRunArm =
        knownRef.current?.runKey === runKey &&
        knownRef.current.armedAt === watchArmedAt;
      if (
        session.exercises.some((exercise) =>
          exercise.sets.some((set) => isTempSetId(set.id))
        )
      ) {
        if (!isSameRunArm) {
          knownRef.current = { runKey, armedAt: watchArmedAt, key: null };
        }
        const tempIds = session.exercises
          .flatMap((exercise) => exercise.sets.map((set) => set.id))
          .filter(isTempSetId)
          .join(',');
        if (tempIds !== flushedForRef.current) {
          flushedForRef.current = tempIds;
          // The store updates with server ids when it lands, which runs this
          // again and sends the plan. A failure is logged by the save itself
          // and retried by the autosave.
          void saveActiveWorkoutSession(queryClient).catch(() => undefined);
        }
        return;
      }
      const plan = buildWatchWorkoutStartPayload(session, t, watchArmedAt);
      const key = watchPlanStructureKey(plan);
      if (!isSameRunArm) {
        // Seed the baseline from the payload native actually accepted when
        // available so structural edits made while `startWorkout` was pending
        // still trigger a follow-up plan update.
        const acceptedPlan = getAcceptedWatchStartPayload(runKey, watchArmedAt);
        const baselineKey =
          acceptedPlan != null ? watchPlanStructureKey(acceptedPlan) : key;
        knownRef.current = { runKey, armedAt: watchArmedAt, key: baselineKey };
        if (baselineKey === key) return;
      }
      if (knownRef.current?.key === key) return;
      knownRef.current = { runKey, armedAt: watchArmedAt, key };
      // Wall-clock based so a JS restart cannot send a revision the watch
      // already has; bumped past the last one for sends in the same ms.
      lastRevisionRef.current = Math.max(
        lastRevisionRef.current + 1,
        Date.now()
      );
      void watch.updateWorkoutPlan({
        ...plan,
        revision: lastRevisionRef.current,
      });
    };

    // The exercises' demo pictures follow the plan as queued payloads, once per arm
    // and exercise (`sendWatchExerciseImages` remembers what it sent).
    const sendImages = (state: ActiveWorkoutState): void => {
      const { session, watchArmedAt } = state;
      if (session == null || session.type !== 'preset' || watchArmedAt == null)
        return;
      void sendWatchExerciseImages(session.exercises, watchArmedAt);
    };

    sync(useActiveWorkoutStore.getState());
    sendImages(useActiveWorkoutStore.getState());
    // The plate inventory feeds the Plates tile, and the gym machines and the
    // exercise equipment links decide which bar an exercise uses or whether it
    // is on a plate-loaded machine (no plates on the watch); send the plan
    // again once any of them has loaded, whichever path armed it.
    void queryClient
      .prefetchQuery({
        queryKey: plateInventoryQueryKey,
        queryFn: fetchPlateInventory,
      })
      .catch(() => undefined);
    void queryClient
      .prefetchQuery({
        queryKey: [...gymMachinesQueryKey],
        queryFn: fetchGymMachines,
      })
      .catch(() => undefined);
    void queryClient
      .prefetchQuery({
        queryKey: [...exerciseEquipmentLinksQueryKey],
        queryFn: fetchExerciseEquipmentLinks,
      })
      .catch(() => undefined);
    const unsubscribeInventory = queryClient
      .getQueryCache()
      .subscribe((event) => {
        const root = event.query.queryKey[0];
        if (
          event.type === 'updated' &&
          (root === plateInventoryQueryKey[0] ||
            root === gymMachinesQueryKey[0] ||
            root === exerciseEquipmentLinksQueryKey[0] ||
            root === featureChoicesQueryKey[0])
        ) {
          sync(useActiveWorkoutStore.getState());
        }
      });
    const unsubscribeStore = useActiveWorkoutStore.subscribe((state, prev) => {
      if (
        state.session === prev.session &&
        state.steps === prev.steps &&
        state.watchArmedAt === prev.watchArmedAt &&
        state.splitClockEnabled === prev.splitClockEnabled
      ) {
        return;
      }
      sync(state);
      sendImages(state);
    });
    return () => {
      unsubscribeInventory();
      unsubscribeStore();
    };
  }, [outboundActive, t]);
}
