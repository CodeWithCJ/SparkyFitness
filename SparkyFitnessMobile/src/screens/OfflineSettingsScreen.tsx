import {
  SettingsTarget,
  SettingsTargetScrollView,
  NotSearchable,
} from '../components/SettingsTarget';
import React, { useCallback, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  discardRefusedLog,
  resolveDoseConflict,
} from '../offline/wellnessConflicts';
import { MOVEMENT_GUIDE_SAVE } from '../offline/movementGuideOffline';
import {
  CHECK_IN_UPSERT,
  CUSTOM_MEASUREMENT_SET,
  INJECTION_LOG,
  MEDICATION_DOSE_SET,
  MEDICATION_PRN_LOG,
  MEDICATION_SETUP,
  PEN_SETUP,
  SCHEDULE_SETUP,
  STOCK_REFILL,
  STOCK_SET,
  TITRATION_SETUP,
  JOURNAL_LOG,
  MOOD_LOG,
  SYMPTOM_FREE_SET,
  SYMPTOM_LOG,
  WELLNESS_KINDS,
  type DosePayload,
} from '../offline/wellnessQueue';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Alert, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';

import SettingsRow, { SettingsRowGroup } from '../components/SettingsRow';
import Button from '../components/ui/Button';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import { useOfflineStatus } from '../hooks/useOfflineStatus';
import { useRefetchOnFocus } from '../hooks/useRefetchOnFocus';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { formatLocalizedNumber, getAppLocale } from '../localization';
import { clearCache } from '../offline/cacheStore';
import { getOfflineDb } from '../offline/db';
import { serverConnectionQueryKey } from '../hooks/queryKeys';
import { checkServerConnection } from '../services/api/healthDataApi';
import { notifyOutboxChanged } from '../offline/events';
import {
  resolveWorkoutConflict,
  type ConflictChoice,
} from '../offline/conflicts';
import {
  clearOfflineImages,
  refreshOfflineImages,
  setExercisesKeptOffline,
} from '../offline/offlineImages';
import { discardOwnerlessUpload } from '../offline/discardOwnerless';
import { refreshOfflinePack } from '../offline/offlinePack';
import Switch from '../components/ui/Switch';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import { RUN_SAVE } from '../offline/runHandOver';
import { drainOutbox } from '../offline/syncEngine';
import { usePreferences } from '../hooks/usePreferences';
import { settleWatchTelemetryPurges } from '../utils/watchTelemetryPersistence';
import {
  processWatchRunQueue,
  readWaitingWatchRuns,
} from '../services/watchRunQueue';
import type { OutboxRow, OutboxStatus } from '../offline/types';
import {
  WORKOUT_SESSION_UPDATE,
  type WorkoutSessionUpdatePayload,
} from '../offline/workoutHandOver';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import { getActiveServerConfigId } from '../services/storage';
import { formatDate, toLocalDateString } from '../utils/dateUtils';
import type { RootStackScreenProps } from '../types/navigation';

type OfflineSettingsScreenProps = RootStackScreenProps<'OfflineSettings'>;

const BYTES_PER_MB = 1024 * 1024;

/** "0.4 MB": megabytes to one decimal, in the app's number format. */
function formatMegabytes(bytes: number): string {
  return formatLocalizedNumber(bytes / BYTES_PER_MB, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
}

function statusLabel(status: OutboxStatus, t: TFunction): string {
  switch (status) {
    case 'sending':
      return t('offline.status.sending', { defaultValue: 'Uploading…' });
    case 'conflict':
      return t('offline.status.conflict', {
        defaultValue: 'Changed somewhere else. Tap to choose.',
      });
    case 'needs_sign_in':
      return t('offline.status.needsSignIn', {
        defaultValue: 'Sign in again to upload',
      });
    case 'failed':
      return t('offline.status.failed', {
        defaultValue: 'The server did not accept it',
      });
    default:
      return t('offline.status.pending', {
        defaultValue: 'Waiting to upload',
      });
  }
}

/** What a waiting item is, in words. Unknown kinds get a neutral name. */
function kindLabel(row: OutboxRow, t: TFunction): string {
  if (row.kind.startsWith('workout_')) {
    return t('offline.kind.workout', { defaultValue: 'Workout' });
  }
  if (row.kind === RUN_SAVE) {
    return t('offline.kind.run', { defaultValue: 'Run' });
  }
  if (row.kind.startsWith('run.')) {
    return t('offline.kind.runFollowUp', { defaultValue: 'Run details' });
  }
  if (row.kind.startsWith('food')) {
    return t('offline.kind.food', { defaultValue: 'Food entry' });
  }
  if (row.kind === MOVEMENT_GUIDE_SAVE) {
    return t('offline.kind.movementGuide', { defaultValue: 'Movement guide' });
  }
  if (row.kind.startsWith('water')) {
    return t('offline.kind.water', { defaultValue: 'Drink' });
  }
  switch (row.kind) {
    case MEDICATION_SETUP:
      return t('offline.kind.medicationSetup', { defaultValue: 'Medication' });
    case SCHEDULE_SETUP:
      return t('offline.kind.schedule', {
        defaultValue: 'Medication schedule',
      });
    case PEN_SETUP:
      return t('offline.kind.pen', { defaultValue: 'Pen or vial' });
    case TITRATION_SETUP:
      return t('offline.kind.titration', { defaultValue: 'Dose step' });
    case STOCK_SET:
    case STOCK_REFILL:
      return t('offline.kind.stock', { defaultValue: 'Medication stock' });
    case CHECK_IN_UPSERT:
    case CUSTOM_MEASUREMENT_SET:
      return t('offline.kind.measurement', { defaultValue: 'Measurements' });
    case JOURNAL_LOG:
      return t('offline.kind.journal', { defaultValue: 'Journal entry' });
    case MOOD_LOG:
      return t('offline.kind.mood', { defaultValue: 'Mood check-in' });
    case MEDICATION_DOSE_SET:
    case MEDICATION_PRN_LOG:
      return t('offline.kind.medication', { defaultValue: 'Medication dose' });
    case INJECTION_LOG:
      return t('offline.kind.injection', { defaultValue: 'Injection' });
    case SYMPTOM_LOG:
    case SYMPTOM_FREE_SET:
      return t('offline.kind.symptom', { defaultValue: 'Symptom log' });
  }
  return t('offline.kind.other', { defaultValue: 'Saved change' });
}

const OfflineSettingsScreen: React.FC<OfflineSettingsScreenProps> = () => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const usesNativeHeader = useNativeIOSHeadersActive();
  const { status, refetch } = useOfflineStatus();
  const { preferences } = usePreferences();
  const distanceUnit: 'km' | 'miles' =
    preferences?.default_distance_unit === 'miles' ? 'miles' : 'km';
  const [uploading, setUploading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  useRefetchOnFocus(refetch);

  const uploadNow = useCallback(async () => {
    setUploading(true);
    try {
      // Check reachability through the shared serverConnection query before
      // draining so polling, the offline banner, and reconnect drains stay in
      // sync, and tapping Upload now against a reverse proxy returning 404
      // cannot park creates as failed or let 404-tolerant deletes drop rows.
      const wasConnected =
        queryClient.getQueryData(serverConnectionQueryKey) === true;
      const connected = await queryClient
        .fetchQuery({
          queryKey: serverConnectionQueryKey,
          queryFn: checkServerConnection,
          staleTime: 0,
        })
        .catch(() => false);
      if (!connected) {
        Toast.show({
          type: 'info',
          text1: t('offline.uploadStillWaiting', {
            defaultValue: 'Some items are still waiting',
          }),
          text2: t('offline.uploadStillWaitingDetail', {
            defaultValue:
              'They stay on this phone and upload when your server can be reached.',
          }),
        });
        return;
      }
      let summary = await drainOutbox('manual');
      // If the connection check above transitioned from unreachable to
      // connected, queryClient's subscriber starts drainOutbox('reconnect')
      // before this await resumes, so the call above joins that run (which
      // skips failed and needs_sign_in rows). Run a manual pass once it clears
      // if rows are still waiting.
      if (!wasConnected && summary.remaining > 0) {
        summary = await drainOutbox('manual');
      }
      // Runs the watch recorded alone wait in their own queue.
      // Not before the account cleanup has settled and the preferences are in,
      // as in the watch bridge: a run must not go out under another account
      // or in the wrong distance unit.
      if (preferences != null && (await settleWatchTelemetryPurges())) {
        await processWatchRunQueue(distanceUnit).catch(() => []);
      }
      const watchRunsLeft = (await readWaitingWatchRuns().catch(() => []))
        .length;
      if (summary.remaining + watchRunsLeft === 0) {
        Toast.show({
          type: 'success',
          text1: t('offline.uploadDone', {
            defaultValue: 'Everything is uploaded',
          }),
        });
      } else {
        Toast.show({
          type: 'info',
          text1: t('offline.uploadStillWaiting', {
            defaultValue: 'Some items are still waiting',
          }),
          text2: t('offline.uploadStillWaitingDetail', {
            defaultValue:
              'They stay on this phone and upload when your server can be reached.',
          }),
        });
      }
    } finally {
      setUploading(false);
    }
  }, [distanceUnit, preferences, queryClient, t]);

  const refreshNow = useCallback(async () => {
    setRefreshing(true);
    try {
      const refreshed = await refreshOfflinePack({ force: true });
      Toast.show(
        refreshed
          ? {
              type: 'success',
              text1: t('offline.refreshDone', {
                defaultValue: 'Saved data is up to date',
              }),
            }
          : {
              type: 'error',
              text1: t('offline.refreshFailed', {
                defaultValue: 'Could not refresh',
              }),
              text2: t('offline.refreshFailedDetail', {
                defaultValue:
                  'Your server could not be reached. What is already saved is kept.',
              }),
            }
      );
    } finally {
      setRefreshing(false);
    }
  }, [t]);

  // An upload with no account recorded is never sent (it could land in
  // whichever account is signed in), so the person can only throw it away.
  const askDiscardOwnerless = useCallback(
    (row: OutboxRow) => {
      Alert.alert(
        t('offline.ownerless.title', {
          defaultValue: 'No account recorded',
        }),
        t('offline.ownerless.message', {
          defaultValue:
            'This upload was saved before the phone knew which account it belonged to, so it will not be sent. You can discard it.',
        }),
        [
          {
            text: t('common.cancel', { defaultValue: 'Cancel' }),
            style: 'cancel',
          },
          {
            text: t('offline.ownerless.discard', {
              defaultValue: 'Discard this upload',
            }),
            style: 'destructive',
            onPress: () => void discardOwnerlessUpload(row.id),
          },
        ]
      );
    },
    [t]
  );

  const askConflictChoice = useCallback(
    (row: OutboxRow) => {
      const resolve = (choice: ConflictChoice) => {
        void resolveWorkoutConflict(row.id, choice, {
          phoneSuffix: t('offline.conflict.phoneSuffix', {
            defaultValue: '(phone)',
          }),
        });
      };
      const cancel = {
        text: t('common.cancel', { defaultValue: 'Cancel' }),
        style: 'cancel' as const,
      };
      // "Keep both" and "Save as new" copy the phone's whole workout. An edit
      // that changed only the name, notes or date holds none of the exercises,
      // so there is nothing to copy; the other choices still apply.
      const holdsWholeWorkout =
        row.kind !== WORKOUT_SESSION_UPDATE ||
        (row.payload as WorkoutSessionUpdatePayload).body?.exercises != null;
      if (row.lastError === 'deleted') {
        Alert.alert(
          t('offline.conflict.deletedTitle', {
            defaultValue: 'Deleted somewhere else',
          }),
          t('offline.conflict.deletedMessage', {
            defaultValue:
              'This workout was deleted on another device while this phone was offline.',
          }),
          [
            ...(holdsWholeWorkout
              ? [
                  {
                    text: t('offline.conflict.saveAsNew', {
                      defaultValue: 'Save as a new workout',
                    }),
                    onPress: () => resolve('saveSeparately'),
                  },
                ]
              : []),
            {
              text: t('offline.conflict.discard', {
                defaultValue: 'Discard this phone’s copy',
              }),
              style: 'destructive',
              onPress: () => resolve('keepServer'),
            },
            cancel,
          ]
        );
        return;
      }
      Alert.alert(
        t('offline.conflict.changedTitle', {
          defaultValue: 'Changed somewhere else',
        }),
        t('offline.conflict.changedMessage', {
          defaultValue:
            'This workout was changed on another device while this phone was offline. Which one do you want to keep?',
        }),
        [
          {
            text: t('offline.conflict.keepPhone', {
              defaultValue: 'Keep this phone’s workout',
            }),
            onPress: () => resolve('keepPhone'),
          },
          {
            text: t('offline.conflict.keepServer', {
              defaultValue: 'Keep the other version',
            }),
            onPress: () => resolve('keepServer'),
          },
          ...(holdsWholeWorkout
            ? [
                {
                  text: t('offline.conflict.saveSeparately', {
                    defaultValue: 'Keep both',
                  }),
                  onPress: () => resolve('saveSeparately'),
                },
              ]
            : []),
          cancel,
        ],
        // Android shows at most three buttons and drops the rest, so the
        // cancel button may not appear; back and a tap outside still close it.
        { cancelable: true }
      );
    },
    [t]
  );

  const askDoseChoice = useCallback(
    (row: OutboxRow) => {
      const dose = row.payload as DosePayload;
      const phone =
        dose.status === 'taken'
          ? t('offline.dose.taken', { defaultValue: 'taken' })
          : dose.status === 'skipped'
            ? t('offline.dose.skipped', { defaultValue: 'skipped' })
            : t('offline.dose.notLogged', { defaultValue: 'not logged' });
      Alert.alert(
        t('offline.conflict.changedTitle', {
          defaultValue: 'Changed somewhere else',
        }),
        t('offline.dose.message', {
          defaultValue:
            'On this phone {{name}} is {{status}}. It was logged differently on another device. Which one do you want to keep?',
          name:
            dose.name ??
            t('offline.kind.medication', { defaultValue: 'Medication dose' }),
          status: phone,
        }),
        [
          {
            text: t('offline.dose.keepPhone', {
              defaultValue: 'Keep this phone’s',
            }),
            onPress: () =>
              void resolveDoseConflict(row.id, 'phone').then(() =>
                drainOutbox('manual')
              ),
          },
          {
            text: t('offline.dose.keepServer', {
              defaultValue: 'Keep the other',
            }),
            onPress: () => void resolveDoseConflict(row.id, 'server'),
          },
          {
            text: t('common.cancel', { defaultValue: 'Cancel' }),
            style: 'cancel',
          },
        ],
        { cancelable: true }
      );
    },
    [t]
  );

  const askDiscardRefused = useCallback(
    (row: OutboxRow) => {
      Alert.alert(
        t('offline.status.failed', {
          defaultValue: 'The server did not accept it',
        }),
        kindLabel(row, t),
        [
          {
            text: t('common.cancel', { defaultValue: 'Cancel' }),
            style: 'cancel',
          },
          {
            text: t('offline.ownerless.discard', {
              defaultValue: 'Discard this upload',
            }),
            style: 'destructive',
            onPress: () => void discardRefusedLog(row.id),
          },
        ]
      );
    },
    [t]
  );

  const picturesOnMobileData = useAppPreferencesStore(
    (state) => state.offlinePicturesOnMobileData
  );
  const setPicturesOnMobileData = useAppPreferencesStore(
    (state) => state.setOfflinePicturesOnMobileData
  );

  const stopKeeping = useCallback(async (exerciseId: string) => {
    const serverConfigId = await getActiveServerConfigId();
    if (!serverConfigId) return;
    await setExercisesKeptOffline(serverConfigId, [exerciseId], false);
    notifyOutboxChanged();
    void refreshOfflineImages();
  }, []);

  const confirmClear = useCallback(() => {
    Alert.alert(
      t('offline.clearTitle', { defaultValue: 'Clear offline data?' }),
      t('offline.clearMessage', {
        defaultValue:
          'Saved workouts, exercises, foods, meals and other data kept for offline use are removed from this phone and downloaded again next time. Anything still waiting to upload is kept.',
      }),
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('offline.clearConfirm', { defaultValue: 'Clear' }),
          style: 'destructive',
          onPress: () => {
            void (async () => {
              const serverConfigId = await getActiveServerConfigId();
              if (!serverConfigId) return;
              await clearCache(await getOfflineDb(), serverConfigId);
              await clearOfflineImages(serverConfigId);
              notifyOutboxChanged();
            })();
          },
        },
      ]
    );
  }, [t]);

  const header = useScreenHeader({
    title: t('screens.offlineSettings', { defaultValue: 'Offline' }),
    left: { kind: 'back' },
  });

  const waitingCount = status.waiting.length + status.watchRuns.length;

  return (
    <View className="flex-1 bg-background">
      {header}
      <SettingsTargetScrollView
        contentContainerStyle={{
          padding: 16,
          paddingBottom: insets.bottom + 80 + activeWorkoutBarPadding,
        }}
        contentInsetAdjustmentBehavior={
          usesNativeHeader ? 'automatic' : 'never'
        }
      >
        <Text className="text-sm text-text-secondary mb-4">
          {t('offline.intro', {
            defaultValue:
              'Workouts, recorded runs and rides, food, meals, new foods, drinks, medications, mood, journal entries, measurements and symptoms can be logged without a connection. They are kept on this phone and uploaded when your server can be reached.',
          })}
        </Text>

        <Text className="text-base font-semibold text-text-primary mb-2">
          {t('offline.waitingHeading', { defaultValue: 'Waiting to upload' })}
        </Text>
        <NotSearchable reason="status and storage, not a setting">
          <SettingsRowGroup>
            {waitingCount === 0 ? (
              <SettingsRow
                testID="offline-nothing-waiting"
                title={t('offline.nothingWaiting', {
                  defaultValue: 'Nothing is waiting',
                })}
                subtitle={t('offline.nothingWaitingSubtitle', {
                  defaultValue: 'Everything on this phone has been uploaded.',
                })}
              />
            ) : (
              status.waiting.map((row) => (
                <SettingsRow
                  key={row.id}
                  testID={`offline-waiting-${row.id}`}
                  title={
                    row.entryDate
                      ? t('offline.waitingItem', {
                          defaultValue: '{{kind}}, {{date}}',
                          kind: kindLabel(row, t),
                          date: formatDate(row.entryDate, getAppLocale()),
                        })
                      : kindLabel(row, t)
                  }
                  subtitle={
                    row.userId == null
                      ? t('offline.ownerless.subtitle', {
                          defaultValue: 'No account recorded. Tap to discard.',
                        })
                      : statusLabel(row.status, t)
                  }
                  subtitleNumberOfLines={0}
                  onPress={
                    row.status === 'conflict'
                      ? () =>
                          row.kind === MEDICATION_DOSE_SET
                            ? askDoseChoice(row)
                            : askConflictChoice(row)
                      : row.userId == null
                        ? () => askDiscardOwnerless(row)
                        : row.status === 'failed' &&
                            WELLNESS_KINDS.includes(row.kind)
                          ? () => askDiscardRefused(row)
                          : undefined
                  }
                />
              ))
            )}
            {status.watchRuns.map((run) => (
              <SettingsRow
                key={run.payload.clientId}
                testID={`offline-waiting-watch-${run.payload.clientId}`}
                title={t('offline.waitingItem', {
                  defaultValue: '{{kind}}, {{date}}',
                  kind: t('offline.kind.watchRun', {
                    defaultValue: 'Run on watch',
                  }),
                  date: formatDate(
                    toLocalDateString(new Date(run.payload.startedAt)),
                    getAppLocale()
                  ),
                })}
                subtitle={t('offline.status.pending', {
                  defaultValue: 'Waiting to upload',
                })}
              />
            ))}
          </SettingsRowGroup>
        </NotSearchable>
        {waitingCount > 0 && (
          <Button
            testID="offline-upload-now"
            variant="primary"
            className="mb-6"
            loading={uploading}
            onPress={() => void uploadNow()}
          >
            {t('offline.uploadNow', { defaultValue: 'Upload now' })}
          </Button>
        )}

        <Text className="text-base font-semibold text-text-primary mb-2 mt-2">
          {t('offline.storageHeading', { defaultValue: 'On this phone' })}
        </Text>
        <SettingsRowGroup>
          <NotSearchable reason="status and storage, not a setting">
            <SettingsRow
              testID="offline-storage"
              title={t('offline.storageTitle', {
                defaultValue: 'Saved for offline use',
              })}
              subtitle={t('offline.storageValue', {
                defaultValue: '{{size}} MB',
                size: formatMegabytes(status.cachedBytes),
              })}
            />
          </NotSearchable>
          <SettingsTarget id="offlineRefresh">
            <SettingsRow
              testID="offline-refresh"
              title={
                refreshing
                  ? t('offline.refreshing', { defaultValue: 'Refreshing…' })
                  : t('offline.refreshRow', { defaultValue: 'Refresh now' })
              }
              subtitle={
                status.lastRefreshedAt == null
                  ? t('offline.neverRefreshed', {
                      defaultValue:
                        'Not downloaded yet. Connect to your server once to prepare offline use.',
                    })
                  : t('offline.lastRefreshed', {
                      defaultValue: 'Last refreshed {{when}}',
                      when: new Date(status.lastRefreshedAt).toLocaleString(
                        getAppLocale(),
                        { dateStyle: 'medium', timeStyle: 'short' }
                      ),
                    })
              }
              subtitleNumberOfLines={0}
              disabled={refreshing}
              onPress={() => void refreshNow()}
            />
          </SettingsTarget>
          <NotSearchable reason="status and storage, not a setting">
            <SettingsRow
              testID="offline-pictures"
              title={t('offline.picturesTitle', {
                defaultValue: 'Exercise pictures',
              })}
              subtitle={t('offline.storageValue', {
                defaultValue: '{{size}} MB',
                size: formatMegabytes(status.pictureBytes),
              })}
            />
          </NotSearchable>
          <SettingsTarget id="offlinePictures">
            <SettingsRow
              title={t('offline.picturesOnMobileData', {
                defaultValue: 'Download pictures on mobile data',
              })}
              subtitle={t('offline.picturesOnMobileDataSubtitle', {
                defaultValue:
                  'Off: pictures download on Wi-Fi only. Up to 300 MB.',
              })}
              subtitleNumberOfLines={0}
              rightAccessory={
                <Switch
                  testID="offline-pictures-mobile-data"
                  accessibilityLabel={t('offline.picturesOnMobileData', {
                    defaultValue: 'Download pictures on mobile data',
                  })}
                  value={picturesOnMobileData}
                  onValueChange={setPicturesOnMobileData}
                />
              }
            />
          </SettingsTarget>
          <SettingsTarget id="offlineClear">
            <SettingsRow
              testID="offline-clear"
              title={t('offline.clearRow', {
                defaultValue: 'Clear offline data',
              })}
              subtitle={t('offline.clearRowSubtitle', {
                defaultValue: 'Uploads still waiting are kept',
              })}
              onPress={confirmClear}
            />
          </SettingsTarget>
        </SettingsRowGroup>

        <Text className="text-base font-semibold text-text-primary mb-2 mt-6">
          {t('offline.foodHeading', {
            defaultValue: 'Food and water kept offline',
          })}
        </Text>
        <Text className="text-sm text-text-secondary mb-2">
          {t('offline.foodIntro', {
            defaultValue:
              'Your recent and most used foods, your own foods (up to 2,000), saved meals, your meal types and water containers are kept, along with the Diary and totals of the last week. They refresh whenever you are connected.',
          })}
        </Text>
        <SettingsRowGroup>
          <NotSearchable reason="status and storage, not a setting">
            <SettingsRow
              testID="offline-foods-kept"
              title={t('offline.foodsKeptTitle', { defaultValue: 'Foods' })}
              subtitle={t('offline.foodsKeptValue', {
                count: status.foodsKept,
                defaultValue: '{{count}} foods',
                defaultValue_one: '{{count}} food',
                defaultValue_other: '{{count}} foods',
              })}
            />
          </NotSearchable>
          <NotSearchable reason="status and storage, not a setting">
            <SettingsRow
              testID="offline-meals-kept"
              title={t('offline.mealsKeptTitle', {
                defaultValue: 'Saved meals',
              })}
              subtitle={t('offline.mealsKeptValue', {
                count: status.mealsKept,
                defaultValue: '{{count}} meals',
                defaultValue_one: '{{count}} meal',
                defaultValue_other: '{{count}} meals',
              })}
            />
          </NotSearchable>
          <NotSearchable reason="status and storage, not a setting">
            <SettingsRow
              testID="offline-diary-days-kept"
              title={t('offline.diaryDaysKeptTitle', {
                defaultValue: 'Diary days',
              })}
              subtitle={t('offline.diaryDaysKeptValue', {
                count: status.foodDaysKept,
                defaultValue: '{{count}} days of food',
                defaultValue_one: '{{count}} day of food',
                defaultValue_other: '{{count}} days of food',
              })}
            />
          </NotSearchable>
        </SettingsRowGroup>

        <Text className="text-base font-semibold text-text-primary mb-2 mt-6">
          {t('offline.medicationsHeading', {
            defaultValue: 'Medications kept offline',
          })}
        </Text>
        <Text className="text-sm text-text-secondary mb-2">
          {t('offline.medicationsIntro', {
            defaultValue:
              "Your medications with their schedules, their doses of the last 90 days, and a GLP-1's injections, pens and dose plan are kept, so you can use them with no connection. They refresh whenever you are connected.",
          })}
        </Text>
        <SettingsRowGroup>
          <NotSearchable reason="status and storage, not a setting">
            <SettingsRow
              testID="offline-medications-kept"
              title={t('offline.medicationsKeptTitle', {
                defaultValue: 'Medications',
              })}
              subtitle={t('offline.medicationsKeptValue', {
                count: status.medicationsKept,
                defaultValue: '{{count}} medications',
                defaultValue_one: '{{count}} medication',
                defaultValue_other: '{{count}} medications',
              })}
            />
          </NotSearchable>
          <NotSearchable reason="status and storage, not a setting">
            <SettingsRow
              testID="offline-dose-days-kept"
              title={t('offline.doseDaysKeptTitle', {
                defaultValue: 'Dose days',
              })}
              subtitle={t('offline.doseDaysKeptValue', {
                count: status.doseDaysKept,
                defaultValue: '{{count}} days of doses',
                defaultValue_one: '{{count}} day of doses',
                defaultValue_other: '{{count}} days of doses',
              })}
            />
          </NotSearchable>
        </SettingsRowGroup>

        <Text className="text-base font-semibold text-text-primary mb-2 mt-6">
          {t('offline.keptHeading', {
            defaultValue: 'Exercises kept offline',
          })}
        </Text>
        <Text className="text-sm text-text-secondary mb-2">
          {t('offline.keptIntro', {
            defaultValue:
              'Pictures of this week’s plan and your saved workouts are kept automatically. To keep more, long-press exercises in the exercise library.',
          })}
        </Text>
        {status.keptExercises.length > 0 && (
          <NotSearchable reason="status and storage, not a setting">
            <SettingsRowGroup>
              {status.keptExercises.map((exercise) => (
                <SettingsRow
                  key={exercise.id}
                  testID={`offline-kept-${exercise.id}`}
                  title={exercise.name}
                  subtitle={t('offline.keptRemove', {
                    defaultValue: 'Tap to stop keeping offline',
                  })}
                  onPress={() => void stopKeeping(exercise.id)}
                />
              ))}
            </SettingsRowGroup>
          </NotSearchable>
        )}
      </SettingsTargetScrollView>
    </View>
  );
};

export default OfflineSettingsScreen;
