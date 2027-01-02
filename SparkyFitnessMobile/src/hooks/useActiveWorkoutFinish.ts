import { sendWorkoutEvent } from '../services/api/workoutEventsApi';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Keyboard, Platform } from 'react-native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQueryClient } from '@tanstack/react-query';
import Toast from 'react-native-toast-message';
import type { PresetSessionResponse } from '@workspace/shared';
import type { WorkoutDurationSheetRef } from '../components/WorkoutDurationSheet';
import {
  activeWorkoutRunKey,
  type ActiveWorkoutRunKey,
  type ActiveWorkoutState,
  type CompletedSetMap,
  useActiveWorkoutStore,
} from '../stores/activeWorkoutStore';
import { ApiError } from '../services/api/errors';
import { getWorkout, updateWorkout } from '../services/api/exerciseApi';
import { checkServerConnection } from '../services/api/healthDataApi';
import {
  getAllServerConfigs,
  getActiveServerConfig,
  getActiveServerConfigId,
  type ServerConfig,
} from '../services/storage';
import { queueActiveWorkoutForUpload } from '../offline/workoutHandOver';
import { invalidateExerciseCache } from './invalidateExerciseCache';
import { normalizeDate } from '../utils/dateUtils';
import { formatDuration, summarizeWorkoutSpan } from '../utils/workoutSession';
import { isSplitClockOn } from '../utils/splitClock';
import { buildWorkoutCelebration } from '../utils/workoutCelebration';
import type { RootStackParamList } from '../types/navigation';

interface UseActiveWorkoutFinishArgs {
  navigation: Pick<NativeStackNavigationProp<RootStackParamList>, 'replace'>;
  session: PresetSessionResponse | null;
  completedSetIds: CompletedSetMap;
  flush: () => Promise<boolean>;
  wasLastFailureConflict?: () => boolean;
  resolveConflictWithLocalCopy?: (target?: {
    sessionId: string;
    runKey: ActiveWorkoutRunKey;
  }) => Promise<boolean>;
  durationSheetRef: React.RefObject<WorkoutDurationSheetRef | null>;
  safeGoBack: () => void;
}

const finishingWorkoutRuns = new Set<string>();
const emittedWorkoutCompletionRuns = new Set<string>();
const COMPLETION_RUN_MEMORY = 50;

function workoutFinishRunKey(
  state: Pick<ActiveWorkoutState, 'sessionId' | 'runId' | 'startedAt'>
): string {
  return `${state.sessionId ?? ''}|${String(activeWorkoutRunKey(state) ?? '')}`;
}

function rememberWorkoutCompletionRun(key: string): void {
  emittedWorkoutCompletionRuns.add(key);
  if (emittedWorkoutCompletionRuns.size <= COMPLETION_RUN_MEMORY) return;
  const oldest = emittedWorkoutCompletionRuns.values().next().value;
  if (oldest !== undefined) emittedWorkoutCompletionRuns.delete(oldest);
}

export function __resetActiveWorkoutFinishForTests(): void {
  finishingWorkoutRuns.clear();
  emittedWorkoutCompletionRuns.clear();
}

/** Resolves the server config a finished workout belongs to, without falling
 * back to another active server when its own config is missing or unreadable. */
async function resolveWorkoutServerConfig(
  sourceServerConfigId: string | null
): Promise<{ resolved: boolean; config?: ServerConfig }> {
  if (sourceServerConfigId == null) return { resolved: true };
  try {
    const active = await getActiveServerConfig();
    if (active?.id === sourceServerConfigId) {
      return { resolved: true, config: active };
    }
  } catch {
    // Fall through and try the saved config list.
  }
  try {
    const configs = await getAllServerConfigs();
    const match = configs.find((config) => config.id === sourceServerConfigId);
    return match != null
      ? { resolved: true, config: match }
      : { resolved: false };
  } catch {
    return { resolved: false };
  }
}

export function useActiveWorkoutFinish({
  navigation,
  session,
  completedSetIds,
  flush,
  wasLastFailureConflict,
  resolveConflictWithLocalCopy,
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

  const handleFinish = useCallback(async () => {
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
     *
     * `keepOnPhone` (#4070) queues it even with the server reachable, when
     * the person picks "Keep on this phone" after a save the server refused:
     * the queue resends it, recognises the phone's own earlier save, and
     * otherwise asks which copy to keep in Settings > Offline.
     */
    async function finishOffline(
      keepOnPhone = false,
      expectedRunKey?: string
    ): Promise<boolean> {
      const finishedWorkout = useActiveWorkoutStore.getState();
      const finishedRunKey =
        expectedRunKey ?? workoutFinishRunKey(finishedWorkout);
      const liveRunIsFinished = (): boolean =>
        workoutFinishRunKey(useActiveWorkoutStore.getState()) ===
        finishedRunKey;
      if (!liveRunIsFinished()) return true;
      // A workout the server has never accepted (started offline, or refused
      // by a server too old for it) is always kept by queueing it: retrying
      // here could not succeed, and Discard would lose the whole workout.
      const neverReachedServer = finishedWorkout.pendingCreate != null;
      if (!keepOnPhone && !neverReachedServer) {
        try {
          if (await checkServerConnection()) return !liveRunIsFinished();
        } catch {
          return !liveRunIsFinished();
        }
      }
      if (!liveRunIsFinished()) return true;
      if (
        finishedWorkout.sourceServerConfigId != null &&
        (await getActiveServerConfigId().catch(() => null)) !==
          finishedWorkout.sourceServerConfigId
      ) {
        return !liveRunIsFinished();
      }
      if (!liveRunIsFinished()) return true;
      const finishedAtMs = Date.now();
      const queued = await queueActiveWorkoutForUpload({
        finishedAt: new Date(finishedAtMs).toISOString(),
      });
      if (queued == null) return !liveRunIsFinished();
      if (!liveRunIsFinished()) return true;
      const celebration = buildWorkoutCelebration(
        finishedWorkout,
        finishedAtMs
      );
      useActiveWorkoutStore.getState().clearWorkout();
      Toast.show({
        type: 'info',
        text1: t('offline.finishedTitle', {
          defaultValue: 'Saved on this phone',
        }),
        text2: keepOnPhone
          ? t('offline.keptOnPhoneMessage', {
              defaultValue:
                'It uploads from Settings > Offline, which asks which copy to keep if the server has a different one.',
            })
          : t('offline.finishedMessage', {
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

    async function keepOnPhone(runKey?: string): Promise<void> {
      if (await finishOffline(true, runKey)) return;
      Toast.show({
        type: 'error',
        text1: t('workout.saveError', {
          defaultValue: 'Could not save your workout',
        }),
      });
    }

    async function attempt(save = flush): Promise<void> {
      const runKey = workoutFinishRunKey(useActiveWorkoutStore.getState());
      if (finishingWorkoutRuns.has(runKey)) return;
      finishingWorkoutRuns.add(runKey);
      try {
        await finishAttempt(save, runKey);
      } finally {
        finishingWorkoutRuns.delete(runKey);
      }
    }

    async function finishAttempt(
      save: () => Promise<boolean>,
      runKey: string
    ): Promise<void> {
      const ok = await save();
      // Another run may have replaced this workout while the flush was
      // pending; never queue, stamp, emit or clear that replacement.
      if (workoutFinishRunKey(useActiveWorkoutStore.getState()) !== runKey) {
        Toast.show({
          type: 'error',
          text1: t('workout.finishReplacedTitle', {
            defaultValue: 'Earlier workout not finished',
          }),
          text2: t('workout.finishReplacedMessage', {
            defaultValue:
              'Another workout started before this one could be finished.',
          }),
        });
        return;
      }
      if (!ok) {
        if (await finishOffline(false, runKey)) return;
        if (workoutFinishRunKey(useActiveWorkoutStore.getState()) !== runKey) {
          return;
        }
        if (wasLastFailureConflict?.()) {
          const conflictState = useActiveWorkoutStore.getState();
          const conflictSessionId = conflictState.sessionId;
          const conflictRunKey = activeWorkoutRunKey(conflictState);
          Alert.alert(
            t('workout.saveConflictTitle', {
              defaultValue: 'Workout changed elsewhere',
            }),
            t('workout.saveConflictMessage', {
              defaultValue:
                "The server has a different copy of this workout. Save this phone's sets anyway, or keep it on this phone to compare later?",
            }),
            [
              ...(resolveConflictWithLocalCopy &&
              conflictSessionId != null &&
              conflictRunKey != null
                ? [
                    {
                      text: t('workout.savePhonesSets', {
                        defaultValue: "Save this phone's sets",
                      }),
                      onPress: () =>
                        void attempt(() =>
                          resolveConflictWithLocalCopy({
                            sessionId: conflictSessionId,
                            runKey: conflictRunKey,
                          })
                        ),
                    },
                  ]
                : []),
              {
                text: t('workout.keepOnPhone', {
                  defaultValue: 'Keep on this phone',
                }),
                onPress: () => void keepOnPhone(runKey),
              },
              {
                text: t('common.discardChanges', {
                  defaultValue: 'Discard changes',
                }),
                style: 'destructive',
                onPress: confirmDiscardChanges,
              },
              ...(Platform.OS === 'ios'
                ? [
                    {
                      text: t('common.cancel', { defaultValue: 'Cancel' }),
                      style: 'cancel' as const,
                    },
                  ]
                : []),
            ],
            { cancelable: true }
          );
          return;
        }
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
              onPress: () => void attempt(),
            },
            {
              text: t('workout.keepOnPhone', {
                defaultValue: 'Keep on this phone',
              }),
              onPress: () => void keepOnPhone(runKey),
            },
            {
              text: t('common.discardChanges', {
                defaultValue: 'Discard changes',
              }),
              style: 'destructive',
              onPress: confirmDiscardChanges,
            },
            // Android shows at most three buttons; there a tap outside the
            // alert or Back cancels it.
            ...(Platform.OS === 'ios'
              ? [
                  {
                    text: t('common.cancel', { defaultValue: 'Cancel' }),
                    style: 'cancel' as const,
                  },
                ]
              : []),
          ],
          { cancelable: true }
        );
        return;
      }
      // #1995 phase 1: the flush delivered every set; stamp the lifecycle
      // end so the session derives partial/completed from its sets instead
      // of staying in progress forever. The stamp presents the revision the
      // flush adopted from the server (or the one the session was seeded
      // with, when the flush found nothing to save), so it can never mark a
      // newer session that another device resumed or edited in between: the
      // server refuses with 409, the revision is refreshed once, and a stamp
      // that still fails falls back to the retry alert below.
      const finishedWorkout = useActiveWorkoutStore.getState();
      const { sessionId } = finishedWorkout;
      const finishedRunKey = workoutFinishRunKey(finishedWorkout);
      const liveRunIsFinished = (): boolean =>
        workoutFinishRunKey(useActiveWorkoutStore.getState()) ===
        finishedRunKey;
      const finishedAtMs = Date.now();
      const finishedAt = new Date(finishedAtMs).toISOString();
      if (sessionId != null) {
        const { resolved: serverConfigResolved, config: finishedServerConfig } =
          await resolveWorkoutServerConfig(
            finishedWorkout.sourceServerConfigId
          );
        const stampFinished = async (): Promise<boolean> => {
          if (!serverConfigResolved) return false;
          let revision = finishedWorkout.session?.revision;
          // A session restored from storage can lack the revision, and a
          // clean flush never fetches it: fetch the server's current one
          // first so this stamp is guarded too. Refuse rather than stamp
          // unguarded.
          if (revision == null) {
            try {
              revision = (
                finishedServerConfig
                  ? await getWorkout(sessionId, finishedServerConfig)
                  : await getWorkout(sessionId)
              ).revision;
            } catch {
              return false;
            }
            if (revision == null) return false;
          }
          for (let stampAttempt = 0; stampAttempt < 2; stampAttempt += 1) {
            try {
              if (finishedServerConfig) {
                await updateWorkout(
                  sessionId,
                  {
                    finished_at: finishedAt,
                    revision,
                  },
                  finishedServerConfig
                );
              } else {
                await updateWorkout(sessionId, {
                  finished_at: finishedAt,
                  revision,
                });
              }
              return true;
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
                  revision = (
                    finishedServerConfig
                      ? await getWorkout(sessionId, finishedServerConfig)
                      : await getWorkout(sessionId)
                  ).revision;
                  // A session without a revision cannot be guarded:
                  // refuse instead of stamping unguarded.
                  if (revision == null) return false;
                } catch {
                  return false;
                }
                continue;
              }
              return false;
            }
          }
          return false;
        };
        // Capture the entry date before the async stamp: the store must
        // not be re-read afterwards, when the session may have been
        // swapped mid-stamp.
        const entryDate = finishedWorkout.session?.entry_date;
        const stamped = await stampFinished();
        if (!stamped) {
          // A replaced run must not be queued, cleared or asked about; this
          // finish belongs to the run that started before the stamp.
          if (!liveRunIsFinished()) return;
          // The sets reached the server but the connection went before the
          // finish did: queue the finish instead of asking for a retry.
          if (await finishOffline(false, finishedRunKey)) return;
          if (!liveRunIsFinished()) return;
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
                onPress: () => void attempt(),
              },
              {
                text: t('common.cancel', { defaultValue: 'Cancel' }),
                style: 'cancel',
              },
            ]
          );
          return;
        }
        // The stamp bumps the revision after the flush above already
        // invalidated the diary, so refresh it again: otherwise the
        // next read could resurrect the pre-finish state.
        if (entryDate != null) {
          invalidateExerciseCache(queryClient, normalizeDate(entryDate));
        }
      }
      if (
        sessionId != null &&
        !emittedWorkoutCompletionRuns.has(finishedRunKey)
      ) {
        rememberWorkoutCompletionRun(finishedRunKey);
        sendWorkoutEvent(finishedWorkout, 'workout.completed', finishedAtMs);
      }
      if (!liveRunIsFinished()) return;
      const activeWorkout = useActiveWorkoutStore.getState();
      const celebration = buildWorkoutCelebration(
        finishedWorkout,
        finishedAtMs
      );
      activeWorkout.clearWorkout();
      if (celebration != null) {
        navigation.replace('WorkoutComplete', {
          ...celebration,
          focusStyle: true,
        });
      } else {
        safeGoBack();
      }
    }
    await attempt();
  }, [
    flush,
    navigation,
    queryClient,
    resolveConflictWithLocalCopy,
    safeGoBack,
    t,
    wasLastFailureConflict,
  ]);

  const maybeAdjustDurationThenFinish = useCallback(() => {
    const state = useActiveWorkoutStore.getState();
    const span = summarizeWorkoutSpan(state.completedSetIds, state.startedAt);
    // A split-clock race is timed by its own clock, which a duration
    // correction would not move.
    if (isSplitClockOn(state) || span == null || !span.hasLongGap) {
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
          onPress: () => {
            useActiveWorkoutStore
              .getState()
              .setWorkoutDurationMinutes(span.activeMinutes);
            void handleFinish();
          },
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
  }, [durationSheetRef, handleFinish, t]);

  const handleDurationSave = useCallback(
    (minutes: number) => {
      useActiveWorkoutStore.getState().setWorkoutDurationMinutes(minutes);
      void handleFinish();
    },
    [handleFinish]
  );

  const handleConfirmEnd = useCallback(() => {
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
