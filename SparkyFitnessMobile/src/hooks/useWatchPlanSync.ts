import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useActiveWorkoutStore } from '../stores/activeWorkoutStore';
import WatchConnectivity, {
  type WatchWorkoutStartPayload,
} from '../../modules/watch-connectivity';
import { isTempSetId } from '../utils/workoutSession';
import { saveActiveWorkoutSession } from './useActiveWorkoutAutosave';
import { queryClient } from './queryClient';
import {
  exerciseEquipmentLinksQueryKey,
  gymMachinesQueryKey,
  plateInventoryQueryKey,
} from './queryKeys';
import { fetchPlateInventory } from '../services/api/plateInventoryApi';
import { fetchGymMachines } from '../services/api/gymMachinesApi';
import { fetchExerciseEquipmentLinks } from '../services/api/exerciseEquipmentLinkApi';
import { buildWatchWorkoutStartPayload } from './useStartLiveWorkout';
import { sendWatchExerciseImages } from '../services/watchExerciseImages';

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
export function useWatchPlanSync(enabled: boolean): void {
  const { t } = useTranslation();
  useEffect(() => {
    if (!enabled || !WatchConnectivity?.isSupported()) return;
    const watch = WatchConnectivity;
    // The structure the watch has for this arm, so only a change is sent.
    // `key` is null when the arm went out while a set still had a temporary
    // id: the watch's plan then has that id, so the first plan with server
    // ids must be sent even though nothing else changed.
    let known: { armedAt: number; key: string | null } | null = null;
    let lastRevision = 0;
    // The temporary ids a save was last asked for, so a store update that
    // changes nothing about them does not ask again.
    let flushedFor = '';

    const sync = (state: ActiveWorkoutState): void => {
      const { session, watchArmedAt } = state;
      if (session == null || session.type !== 'preset' || watchArmedAt == null)
        return;
      if (
        session.exercises.some((exercise) =>
          exercise.sets.some((set) => isTempSetId(set.id))
        )
      ) {
        if (known?.armedAt !== watchArmedAt) {
          known = { armedAt: watchArmedAt, key: null };
        }
        const tempIds = session.exercises
          .flatMap((exercise) => exercise.sets.map((set) => set.id))
          .filter(isTempSetId)
          .join(',');
        if (tempIds !== flushedFor) {
          flushedFor = tempIds;
          // The store updates with server ids when it lands, which runs this
          // again and sends the plan. A failure is logged by the save itself
          // and retried by the autosave.
          void saveActiveWorkoutSession(queryClient).catch(() => undefined);
        }
        return;
      }
      const plan = buildWatchWorkoutStartPayload(session, t, watchArmedAt);
      const key = watchPlanStructureKey(plan);
      if (known?.armedAt !== watchArmedAt) {
        // A new arm: the start just sent already carries this structure.
        known = { armedAt: watchArmedAt, key };
        return;
      }
      if (known.key === key) return;
      known = { armedAt: watchArmedAt, key };
      // Wall-clock based so a JS restart cannot send a revision the watch
      // already has; bumped past the last one for sends in the same ms.
      lastRevision = Math.max(lastRevision + 1, Date.now());
      void watch.updateWorkoutPlan({ ...plan, revision: lastRevision });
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
            root === exerciseEquipmentLinksQueryKey[0])
        ) {
          sync(useActiveWorkoutStore.getState());
        }
      });
    const unsubscribeStore = useActiveWorkoutStore.subscribe((state, prev) => {
      if (
        state.session === prev.session &&
        state.steps === prev.steps &&
        state.watchArmedAt === prev.watchArmedAt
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
  }, [enabled, t]);
}
