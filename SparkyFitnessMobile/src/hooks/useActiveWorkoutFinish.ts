import { useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Keyboard } from 'react-native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQueryClient } from '@tanstack/react-query';
import Toast from 'react-native-toast-message';
import type { PresetSessionResponse } from '@workspace/shared';
import type { WorkoutDurationSheetRef } from '../components/WorkoutDurationSheet';
import type { CompletedSetMap } from '../stores/activeWorkoutStore';
import { useActiveWorkoutStore } from '../stores/activeWorkoutStore';
import { ApiError } from '../services/api/errors';
import { getWorkout, updateWorkout } from '../services/api/exerciseApi';
import { checkServerConnection } from '../services/api/healthDataApi';
import { queueActiveWorkoutForUpload } from '../offline/workoutHandOver';
import { invalidateExerciseCache } from './invalidateExerciseCache';
import { normalizeDate } from '../utils/dateUtils';
import { formatDuration, summarizeWorkoutSpan } from '../utils/workoutSession';
import { buildWorkoutCelebration } from '../utils/workoutCelebration';
import type { RootStackParamList } from '../types/navigation';

interface UseActiveWorkoutFinishArgs {
  navigation: Pick<NativeStackNavigationProp<RootStackParamList>, 'replace'>;
  session: PresetSessionResponse | null;
  completedSetIds: CompletedSetMap;
  flush: () => Promise<boolean>;
  durationSheetRef: React.RefObject<WorkoutDurationSheetRef | null>;
  safeGoBack: () => void;
}

export function useActiveWorkoutFinish({
  navigation,
  session,
  completedSetIds,
  flush,
  durationSheetRef,
  safeGoBack,
}: UseActiveWorkoutFinishArgs): {
  handleFinish: () => Promise<void>;
  maybeAdjustDurationThenFinish: () => void;
  handleDurationSave: (minutes: number) => void;
  handleConfirmEnd: () => void;
} {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const finishInProgressRef = useRef(false);

  const handleFinish = useCallback(async () => {
    const { sessionId } = useActiveWorkoutStore.getState();
    if (sessionId == null) return;
    const targetSessionId = sessionId;

    function isTargetWorkoutActive(): boolean {
      return useActiveWorkoutStore.getState().sessionId === targetSessionId;
    }

    function canFinish(): boolean {
      return !finishInProgressRef.current && isTargetWorkoutActive();
    }

    function hasSavableChanges(): boolean {
      const { hasUnsavedChanges, session } = useActiveWorkoutStore.getState();
      // The autosave skips empty workouts because updates require exercises.
      return hasUnsavedChanges && (session?.exercises.length ?? 0) > 0;
    }

    function adoptStampRevision(
      previous: number,
      latest: number | undefined
    ): void {
      const { session, offlineBaseRevision } = useActiveWorkoutStore.getState();
      if (
        session == null ||
        latest == null ||
        latest <= previous ||
        (session.revision != null && session.revision !== previous)
      ) {
        return;
      }
      // The stamp changes only lifecycle metadata. Advance the known revision
      // for retries and the offline queue while keeping the newer local edits.
      useActiveWorkoutStore.setState({
        session: { ...session, revision: latest },
        offlineBaseRevision:
          offlineBaseRevision === previous ? latest : offlineBaseRevision,
      });
    }

    function confirmDiscardChanges(): void {
      Alert.alert(
        t('workout.discardChangesTitle', {
          defaultValue: 'Discard unsaved changes?',
        }),
        t('workout.discardChangesMessage', {
          defaultValue:
            "Sets and edits that haven't reached the server will be lost. Changes already saved are kept.",
        }),
        [
          {
            text: t('common.cancel', { defaultValue: 'Cancel' }),
            style: 'cancel',
          },
          {
            text: t('workout.discard', { defaultValue: 'Discard' }),
            style: 'destructive',
            onPress: () => {
              if (!canFinish()) return;
              useActiveWorkoutStore
                .getState()
                .clearWorkout({ discarded: true });
              safeGoBack();
            },
          },
        ]
      );
    }

    /**
     * Finishing with no server (#1983): the workout, with its finish time,
     * goes to the upload queue and the finish carries on as usual. Only
     * once the queue holds it is the live workout cleared, so a workout is
     * never dropped on the way. False when the server is reachable (the
     * failure is then a real one) or the queue could not take it.
     */
    async function finishOffline(): Promise<boolean> {
      // A workout the server has never accepted (started offline, or refused
      // by a server too old for it) is always kept by queueing it: retrying
      // here could not succeed, and Discard would lose the whole workout.
      const neverReachedServer =
        useActiveWorkoutStore.getState().pendingCreate != null;
      if (!neverReachedServer && (await checkServerConnection())) return false;
      if (!isTargetWorkoutActive()) return false;
      const queuedRevision = useActiveWorkoutStore.getState().sessionRevision;
      const queued = await queueActiveWorkoutForUpload({
        finishedAt: new Date().toISOString(),
      });
      if (
        queued == null ||
        !isTargetWorkoutActive() ||
        useActiveWorkoutStore.getState().sessionRevision !== queuedRevision
      ) {
        return false;
      }
      const celebration = buildWorkoutCelebration(
        useActiveWorkoutStore.getState()
      );
      useActiveWorkoutStore.getState().clearWorkout();
      Toast.show({
        type: 'info',
        text1: t('offline.finishedTitle', {
          defaultValue: 'Saved on this phone',
        }),
        text2: t('offline.finishedMessage', {
          defaultValue: 'It uploads when your server can be reached.',
        }),
      });
      if (celebration != null) {
        navigation.replace('WorkoutComplete', celebration);
      } else {
        safeGoBack();
      }
      return true;
    }

    async function handleSaveFailure(): Promise<void> {
      if ((await finishOffline()) || !isTargetWorkoutActive()) return;
      Alert.alert(
        t('workout.saveError', {
          defaultValue: 'Could not save your workout',
        }),
        t('workout.failedChangesMessage', {
          defaultValue: 'Some changes have not reached the server yet.',
        }),
        [
          {
            text: t('workout.retry', { defaultValue: 'Retry' }),
            onPress: () => void runFinish(),
          },
          {
            text: t('common.discardChanges', {
              defaultValue: 'Discard changes',
            }),
            style: 'destructive',
            onPress: confirmDiscardChanges,
          },
          {
            text: t('common.cancel', { defaultValue: 'Cancel' }),
            style: 'cancel',
          },
        ]
      );
    }

    async function attempt(): Promise<void> {
      const ok = await flush();
      if (!isTargetWorkoutActive()) return;
      if (!ok) {
        await handleSaveFailure();
        return;
      }
      // #1995 phase 1: after flushing the sets, stamp the lifecycle end so the
      // session derives partial/completed from its sets. The stamp presents
      // the revision the flush adopted from the server (or the one the
      // session was seeded with, when the flush found nothing to save). On a
      // revision conflict the server refuses with 409, the revision is
      // refreshed once, and a failed stamp offers a retry below.
      const stampFinished = async (): Promise<{
        previous: number;
        latest: number | undefined;
      } | null> => {
        let revision = useActiveWorkoutStore.getState().session?.revision;
        // A session restored from storage can lack the revision, and a
        // clean flush never fetches it: fetch the server's current one
        // first so this stamp is guarded too. Refuse rather than stamp
        // unguarded.
        if (revision == null) {
          try {
            revision = (await getWorkout(targetSessionId)).revision;
          } catch {
            return null;
          }
          if (revision == null) return null;
        }
        for (let stampAttempt = 0; stampAttempt < 2; stampAttempt += 1) {
          if (!isTargetWorkoutActive()) return null;
          try {
            const finished = await updateWorkout(targetSessionId, {
              finished_at: new Date().toISOString(),
              revision,
            });
            return { previous: revision, latest: finished.revision };
          } catch (error) {
            if (
              stampAttempt === 0 &&
              error instanceof ApiError &&
              error.statusCode === 409
            ) {
              // Another device changed the session after this phone's
              // save: adopt the server's current revision and retry once
              // instead of presenting the stale revision again.
              try {
                revision = (await getWorkout(targetSessionId)).revision;
                // A session without a revision cannot be guarded:
                // refuse instead of stamping unguarded.
                if (revision == null) return null;
              } catch {
                return null;
              }
              continue;
            }
            return null;
          }
        }
        return null;
      };
      // Keep the stamped workout's entry date even if the live session
      // changes while the stamp is in flight.
      const entryDate = useActiveWorkoutStore.getState().session?.entry_date;
      const stamped = await stampFinished();
      // The stamp bumps the revision after the flush above already
      // invalidated the diary, so refresh it again: otherwise the
      // next read could resurrect the pre-finish state.
      if (stamped && entryDate != null) {
        invalidateExerciseCache(queryClient, normalizeDate(entryDate));
      }
      if (!isTargetWorkoutActive()) return;
      if (!stamped) {
        if (hasSavableChanges()) {
          await handleSaveFailure();
          return;
        }
        // The sets reached the server but the connection went before the
        // finish did: queue the finish instead of asking for a retry.
        if ((await finishOffline()) || !isTargetWorkoutActive()) return;
        Alert.alert(
          t('workout.finishStampFailedTitle', {
            defaultValue: 'Could not mark the workout as finished',
          }),
          t('workout.finishStampFailedMessage', {
            defaultValue:
              'Your sets were saved, but marking the workout finished failed. Retry to complete it.',
          }),
          [
            {
              text: t('workout.retry', { defaultValue: 'Retry' }),
              onPress: () => void runFinish(),
            },
            {
              text: t('common.cancel', { defaultValue: 'Cancel' }),
              style: 'cancel',
            },
          ]
        );
        return;
      }
      // Playback and other inputs can log sets while the stamp is in flight.
      // A subsequent autosave keeps the finish time already set on the server.
      if (hasSavableChanges()) {
        adoptStampRevision(stamped.previous, stamped.latest);
        const saved = await flush();
        if (!isTargetWorkoutActive()) return;
        if (!saved || hasSavableChanges()) {
          adoptStampRevision(stamped.previous, stamped.latest);
          await handleSaveFailure();
          return;
        }
      }
      const celebration = buildWorkoutCelebration(
        useActiveWorkoutStore.getState()
      );
      useActiveWorkoutStore.getState().clearWorkout();
      if (celebration != null) {
        navigation.replace('WorkoutComplete', {
          ...celebration,
          focusStyle: true,
        });
      } else {
        safeGoBack();
      }
    }

    async function runFinish(): Promise<void> {
      if (!canFinish()) return;
      finishInProgressRef.current = true;
      try {
        await attempt();
      } finally {
        finishInProgressRef.current = false;
      }
    }

    await runFinish();
  }, [flush, navigation, queryClient, safeGoBack, t]);

  const handleDurationSave = useCallback(
    (minutes: number) => {
      if (finishInProgressRef.current) return;
      useActiveWorkoutStore.getState().setWorkoutDurationMinutes(minutes);
      void handleFinish();
    },
    [handleFinish]
  );

  const maybeAdjustDurationThenFinish = useCallback(() => {
    if (finishInProgressRef.current) return;
    const { completedSetIds: completed, startedAt } =
      useActiveWorkoutStore.getState();
    const span = summarizeWorkoutSpan(completed, startedAt);
    if (span == null || !span.hasLongGap) {
      void handleFinish();
      return;
    }
    const activeLabel = formatDuration(span.activeMinutes);
    Alert.alert(
      t('workout.adjustDurationTitle', {
        defaultValue: 'Adjust workout duration?',
      }),
      t('workout.endWorkoutMessage', {
        defaultValue:
          'This workout spans {{span}}, including a long break. Log {{active}} of active time instead?',
        span: formatDuration(span.totalMinutes),
        active: activeLabel,
      }),
      [
        {
          text: t('workout.logWorkout', {
            defaultValue: 'Log {{name}}',
            name: activeLabel,
          }),
          onPress: () => handleDurationSave(span.activeMinutes),
        },
        {
          text: t('workout.keep', {
            defaultValue: 'Keep {{name}}',
            name: formatDuration(span.totalMinutes),
          }),
          onPress: () => void handleFinish(),
        },
        {
          text: t('workout.custom', { defaultValue: 'Custom…' }),
          onPress: () =>
            durationSheetRef.current?.present(
              span.activeMinutes,
              Math.floor(span.totalMinutes)
            ),
        },
      ]
    );
  }, [durationSheetRef, handleDurationSave, handleFinish, t]);

  const handleConfirmEnd = useCallback(() => {
    if (finishInProgressRef.current) return;
    Keyboard.dismiss();
    const totalSets =
      session?.exercises.reduce((sum, e) => sum + e.sets.length, 0) ?? 0;
    const doneSets =
      session?.exercises.reduce(
        (sum, e) =>
          sum + e.sets.filter((s) => completedSetIds[String(s.id)]).length,
        0
      ) ?? 0;
    const remaining = totalSets - doneSets;
    const message =
      remaining > 0
        ? t('workout.setsRemaining', {
            defaultValue:
              '{{done}} of {{total}} sets logged. {{remaining}} still to go.',
            done: doneSets,
            total: totalSets,
            remaining,
          })
        : t('workout.allSetsLogged', {
            defaultValue: 'All {{total}} sets logged. Nice work!',
            total: totalSets,
          });
    Alert.alert(
      t('workout.endWorkoutTitle', { defaultValue: 'End workout?' }),
      message,
      [
        {
          text: t('workout.keepGoing', { defaultValue: 'Keep going' }),
          style: 'cancel',
        },
        {
          text: t('workout.endWorkout', { defaultValue: 'End Workout' }),
          style: 'default',
          onPress: maybeAdjustDurationThenFinish,
        },
      ]
    );
  }, [session, completedSetIds, maybeAdjustDurationThenFinish, t]);

  return {
    handleFinish,
    maybeAdjustDurationThenFinish,
    handleDurationSave,
    handleConfirmEnd,
  };
}
