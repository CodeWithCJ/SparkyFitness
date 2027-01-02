import { writebackAccount } from '../services/shared/writebackAccount';
import { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert } from 'react-native';
import { CommonActions } from '@react-navigation/native';
import { queryClient } from './queryClient';
import { cycleSettingsQueryKey, serverConnectionQueryKey } from './queryKeys';
import { useSyncHealthData } from './useSyncHealthData';
import { promptForActiveWorkoutConflict } from './useStartLiveWorkout';
import { startGuidedCheckIn } from './useGuidedCheckIn';
import { loadTimeRange } from '../services/storage';
import type { TimeRange } from '../services/storage';
import { initHealthConnect } from '../services/healthConnectService';
import { loadSyncMetricStates } from '../services/shared/importMetricStates';

import { isSyncClaimed } from '../services/autoSyncCoordinator';
import { loadActiveDraft, clearDraft } from '../services/workoutDraftService';
import { navigationRef as rootNavigationRef } from '../components/ActiveWorkoutBar';
import { NON_ADD_TABS, type NonAddTabName } from '../components/TabsLayout';
import { useDiaryDateStore } from '../stores/diaryDateStore';
import type { RootStackParamList } from '../types/navigation';
import type { SharedCycleSettings } from '../types/womensHealth';

function getServerConnectionMessage(
  t: (key: string, options: { defaultValue: string }) => string,
  key: string,
  fallback: string
): string {
  switch (key) {
    case 'addSheetActions.configureForExercise':
      return t('addSheetActions.configureForExercise', {
        defaultValue:
          'Configure your server connection in Settings to add an exercise.',
      });
    case 'addSheetActions.configureForWorkout':
      return t('addSheetActions.configureForWorkout', {
        defaultValue:
          'Configure your server connection in Settings to start a workout.',
      });
    case 'addSheetActions.configureForCopy':
      return t('addSheetActions.configureForCopy', {
        defaultValue:
          'Configure your server connection in Settings to copy from yesterday.',
      });
    default:
      return fallback;
  }
}

type TabStateSnapshot = {
  index?: number;
  routes: {
    name: string;
    params?: unknown;
    state?: TabStateSnapshot;
  }[];
};

function findRouteState(
  state: TabStateSnapshot | undefined,
  routeName: string
): TabStateSnapshot | undefined {
  if (!state) return undefined;

  const activeRoute = state.routes[state.index ?? 0];
  if (activeRoute?.name === routeName && activeRoute.state) {
    return activeRoute.state;
  }

  for (const route of state.routes) {
    if (route.name === routeName && route.state) {
      return route.state;
    }
    const nested = findRouteState(route.state, routeName);
    if (nested) return nested;
  }

  return undefined;
}

function findRouteParams<T extends object>(
  state: TabStateSnapshot | undefined,
  routeName: string
): T | undefined {
  if (!state) return undefined;

  const activeRoute = state.routes[state.index ?? 0];
  if (activeRoute?.name === routeName) {
    return activeRoute.params as T | undefined;
  }

  for (const route of state.routes) {
    if (route.name === routeName) {
      return route.params as T | undefined;
    }
    const nested = findRouteParams<T>(route.state, routeName);
    if (nested) return nested;
  }

  return undefined;
}

interface AddSheetActionsArgs {
  syncMutation: ReturnType<typeof useSyncHealthData>;
  /** Presents the copy-from-yesterday sheet for the active diary date. */
  presentCopyFromYesterday?: (date: string) => void;
}

/**
 * Owns the AddSheet's actions and their navigation plumbing: resolving the
 * diary date the sheet was opened over, routing each sheet row to its screen,
 * draft/active-workout conflict prompts, manual health sync, and returning the
 * user to their last content tab after a dismissal without an action.
 */
export function useAddSheetActions({
  syncMutation,
  presentCopyFromYesterday,
}: AddSheetActionsArgs) {
  const { t } = useTranslation();
  const lastActiveTabRef = useRef<NonAddTabName>('Dashboard');
  const addSheetDismissNavigationTimeoutRef = useRef<ReturnType<
    typeof setTimeout
  > | null>(null);

  const rememberActiveTab = useCallback((routeName: string) => {
    if ((NON_ADD_TABS as readonly string[]).includes(routeName)) {
      lastActiveTabRef.current = routeName as NonAddTabName;
    }
  }, []);
  const getLastActiveTab = useCallback(() => lastActiveTabRef.current, []);

  useEffect(() => {
    return () => {
      if (addSheetDismissNavigationTimeoutRef.current != null) {
        clearTimeout(addSheetDismissNavigationTimeoutRef.current);
      }
    };
  }, []);

  const getActiveDiaryDate = useCallback(() => {
    const rootOrTabState = rootNavigationRef.isReady()
      ? (rootNavigationRef.getRootState() as TabStateSnapshot | undefined)
      : undefined;

    const tabState = rootOrTabState?.routes?.some(
      (route) => route.name === 'Tabs'
    )
      ? findRouteState(rootOrTabState, 'Tabs')
      : rootOrTabState;
    const diaryState = findRouteState(tabState, 'Diary');
    const diaryParams =
      findRouteParams<{ selectedDate?: string }>(diaryState, 'DiaryRoot') ??
      findRouteParams<{ selectedDate?: string }>(tabState, 'Diary');

    return diaryParams?.selectedDate;
  }, []);

  const navigateFromSheet = useCallback(
    <T extends keyof RootStackParamList>(
      screen: T,
      params?: RootStackParamList[T]
    ) => {
      if (rootNavigationRef.isReady()) {
        rootNavigationRef.dispatch(
          CommonActions.navigate({ name: screen, params })
        );
      }
    },
    []
  );

  const handleAddFood = useCallback(() => {
    const date = getActiveDiaryDate();
    navigateFromSheet('FoodSearch', { date });
  }, [getActiveDiaryDate, navigateFromSheet]);

  const handleBarcodeScan = useCallback(() => {
    const date = getActiveDiaryDate();
    navigateFromSheet('FoodScan', { date });
  }, [getActiveDiaryDate, navigateFromSheet]);

  const handleDescribeMeal = useCallback(() => {
    const date =
      getActiveDiaryDate() ?? useDiaryDateStore.getState().selectedDate;
    navigateFromSheet('FoodPhotoFlow', {
      screen: 'Describe',
      params: { date },
    });
  }, [getActiveDiaryDate, navigateFromSheet]);

  const checkServerConnected = useCallback(
    (message: string, defaultMessage: string): boolean => {
      const isConnected = queryClient.getQueryData(serverConnectionQueryKey);
      if (!isConnected) {
        Alert.alert(
          t('addSheetActions.noServerTitle', {
            defaultValue: 'No Server Connected',
          }),
          getServerConnectionMessage(t, message, defaultMessage),
          [
            {
              text: t('common.cancel', { defaultValue: 'Cancel' }),
              style: 'cancel',
            },
            {
              text: t('common.goToSettings', {
                defaultValue: 'Go to Settings',
              }),
              onPress: () => navigateFromSheet('Tabs', { screen: 'Settings' }),
            },
          ]
        );
        return false;
      }
      return true;
    },
    [navigateFromSheet, t]
  );

  const handleStartExerciseForm = useCallback(
    async (screen: 'WorkoutAdd' | 'ActivityAdd') => {
      if (
        !checkServerConnected(
          'addSheetActions.configureForExercise',
          'Configure your server connection in Settings to add an exercise.'
        )
      ) {
        return;
      }

      const date = getActiveDiaryDate();
      const draft = await loadActiveDraft();
      if (draft) {
        Alert.alert(
          t('addSheetActions.draft.title', {
            defaultValue: 'Draft in Progress',
          }),
          t('addSheetActions.draft.message', {
            defaultValue:
              'You have an unsaved {{type}} draft. What would you like to do?',
            type:
              draft.type === 'workout'
                ? t('addSheetActions.draft.workout', {
                    defaultValue: 'workout',
                  })
                : t('addSheetActions.draft.activity', {
                    defaultValue: 'activity',
                  }),
          }),
          [
            {
              text: t('common.cancel', { defaultValue: 'Cancel' }),
              style: 'cancel',
            },
            {
              text: t('addSheetActions.draft.resume', {
                defaultValue: 'Resume Draft',
              }),
              onPress: () => {
                if (draft.type === 'workout') {
                  navigateFromSheet('WorkoutAdd');
                } else {
                  navigateFromSheet('ActivityAdd');
                }
              },
            },
            {
              text: t('addSheetActions.draft.discard', {
                defaultValue: 'Discard & Continue',
              }),
              style: 'destructive',
              onPress: async () => {
                await clearDraft();
                navigateFromSheet(screen, { date, skipDraftLoad: true });
              },
            },
          ]
        );
        return;
      }

      navigateFromSheet(screen, { date, skipDraftLoad: true });
    },
    [checkServerConnected, navigateFromSheet, getActiveDiaryDate, t]
  );

  // Live start: no draft guard (form drafts belong to the Log Workout path) and
  // no diary date (a live workout is logged to today). Tapping while a workout
  // is already running prompts to go back to it or clear it and start over.
  const handleStartWorkout = useCallback(() => {
    if (
      !checkServerConnected(
        'addSheetActions.configureForWorkout',
        'Configure your server connection in Settings to start a workout.'
      )
    ) {
      return;
    }
    const prompted = promptForActiveWorkoutConflict(
      queryClient,
      {
        onGoToWorkout: () => navigateFromSheet('ActiveWorkout'),
        onClearAndStart: () => navigateFromSheet('PresetSearch'),
      },
      t
    );
    if (prompted) return;
    navigateFromSheet('PresetSearch');
  }, [checkServerConnected, navigateFromSheet, t]);

  const handleLogWorkout = useCallback(
    () => handleStartExerciseForm('WorkoutAdd'),
    [handleStartExerciseForm]
  );
  const handleAddActivity = useCallback(
    () => handleStartExerciseForm('ActivityAdd'),
    [handleStartExerciseForm]
  );

  const handleAddMeasurements = useCallback(() => {
    const date = getActiveDiaryDate();
    navigateFromSheet('MeasurementsAdd', { date });
  }, [getActiveDiaryDate, navigateFromSheet]);

  const handleAddProgressPhotos = useCallback(() => {
    const date = getActiveDiaryDate();
    navigateFromSheet('ProgressPhotos', { date });
  }, [getActiveDiaryDate, navigateFromSheet]);

  const handleAddSymptoms = useCallback(() => {
    const date = getActiveDiaryDate();
    navigateFromSheet('SymptomLog', { date });
  }, [getActiveDiaryDate, navigateFromSheet]);

  const handleAddMood = useCallback(() => {
    const date = getActiveDiaryDate();
    navigateFromSheet('MoodLog', { date });
  }, [getActiveDiaryDate, navigateFromSheet]);

  // Every step needs the same day, so it is fixed here rather than left to
  // each screen's own fallback (diary store, device today, zone today).
  const handleStartCheckIn = useCallback(() => {
    const date =
      getActiveDiaryDate() ?? useDiaryDateStore.getState().selectedDate;
    startGuidedCheckIn(date, t, (step, guidedCheckIn) =>
      navigateFromSheet(step, { date, guidedCheckIn })
    );
  }, [getActiveDiaryDate, navigateFromSheet, t]);

  const handleAddMindfulness = useCallback(() => {
    const date = getActiveDiaryDate();
    navigateFromSheet('MindfulnessLog', { date });
  }, [getActiveDiaryDate, navigateFromSheet]);

  const handleAddOralCare = useCallback(() => {
    const date = getActiveDiaryDate();
    navigateFromSheet('OralCareLog', { date });
  }, [getActiveDiaryDate, navigateFromSheet]);

  const handleAddBowel = useCallback(() => {
    const date =
      getActiveDiaryDate() ?? useDiaryDateStore.getState().selectedDate;
    navigateFromSheet('BowelLog', { date });
  }, [getActiveDiaryDate, navigateFromSheet]);

  const handleAddBloodPressure = useCallback(() => {
    navigateFromSheet('BloodPressureAdd', {});
  }, [navigateFromSheet]);

  const handleAddLabResult = useCallback(() => {
    navigateFromSheet('LabResultAdd', {});
  }, [navigateFromSheet]);

  const handleImportLabResult = useCallback(() => {
    navigateFromSheet('LabReportImport');
  }, [navigateFromSheet]);

  // Target-oriented copy: bring yesterday's meals into the day the sheet is
  // open over. The date is fixed here (like the other date rows) so the sheet
  // copies into the day the user is looking at, not a fallback.
  const handleCopyFromYesterday = useCallback(() => {
    if (!checkServerConnected('addSheetActions.configureForCopy', '')) {
      return;
    }
    const date =
      getActiveDiaryDate() ?? useDiaryDateStore.getState().selectedDate;
    presentCopyFromYesterday?.(date);
  }, [checkServerConnected, getActiveDiaryDate, presentCopyFromYesterday]);

  const handleRecordActivity = useCallback(() => {
    navigateFromSheet('RecordActivity');
  }, [navigateFromSheet]);

  const handleAskSparky = useCallback(() => {
    navigateFromSheet('Chat');
  }, [navigateFromSheet]);

  const handleOpenSocial = useCallback(() => {
    navigateFromSheet('Social');
  }, [navigateFromSheet]);

  const handleAddJournal = useCallback(() => {
    navigateFromSheet('Journal');
  }, [navigateFromSheet]);

  // Cycle can be on before its setup is done (Settings → Features turns it on
  // without it), so the row sends that person to the setup, as the Dashboard
  // card and the hub do, instead of logging without a mode or lengths.
  const handleOpenCycle = useCallback(() => {
    const settings = queryClient.getQueryData<SharedCycleSettings | null>(
      cycleSettingsQueryKey
    );
    navigateFromSheet(
      settings?.onboarded_at ? 'CycleLogModal' : 'CycleOnboarding'
    );
  }, [navigateFromSheet]);

  const handleSyncHealthData = useCallback(async () => {
    if (syncMutation.isPending || isSyncClaimed()) return;

    const initialized = await initHealthConnect();
    if (!initialized) {
      Alert.alert(
        t('addSheetActions.healthUnavailable.title', {
          defaultValue: 'Health Data Unavailable',
        }),
        t('addSheetActions.healthUnavailable.message', {
          defaultValue:
            'Could not initialize health data access. Check your permissions in Settings.',
        })
      );
      return;
    }

    const loadedTimeRange = await loadTimeRange();
    const timeRange: TimeRange = loadedTimeRange ?? '3d';

    const owner = await writebackAccount();
    const report = (message: string) =>
      Alert.alert(
        t('syncHealth.error', { defaultValue: 'Sync Error' }),
        message
      );
    if (!owner) {
      report(
        t('syncHealth.verifyAccount', {
          defaultValue:
            'Couldn’t verify the active account. Check your connection and try again.',
        })
      );
      return;
    }
    let healthMetricStates: Record<string, boolean> | null;
    try {
      healthMetricStates = await loadSyncMetricStates(owner);
    } catch {
      report(
        t('syncHealth.readSettings', {
          defaultValue: 'Couldn’t load your sync settings. Please try again.',
        })
      );
      return;
    }
    if (!owner.current()) {
      report(
        t('syncHealth.cancelled', {
          defaultValue:
            'Sync stopped because the account or sync settings changed. Start sync again.',
        })
      );
      return;
    }
    if (!healthMetricStates) {
      Alert.alert(
        t('syncHealth.inactive', { defaultValue: 'Health sync is off' }),
        t('syncHealth.enable', {
          defaultValue:
            'Enable imports or exports in Sync settings to sync health data.',
        })
      );
      return;
    }
    syncMutation.mutate({ timeRange, healthMetricStates });
  }, [syncMutation, t]);

  const handleAddSheetDismissWithoutAction = useCallback(() => {
    if (!rootNavigationRef.isReady()) return;

    const navigateBackToPreviousTab = () => {
      if (!rootNavigationRef.isReady()) return;

      rootNavigationRef.dispatch(
        CommonActions.navigate('Tabs', {
          screen: lastActiveTabRef.current,
        })
      );
    };

    if (addSheetDismissNavigationTimeoutRef.current != null) {
      clearTimeout(addSheetDismissNavigationTimeoutRef.current);
      addSheetDismissNavigationTimeoutRef.current = null;
    }

    // Native tabs can briefly re-select the Add route while the bottom sheet
    // dismissal animation settles. These idempotent retries keep the user on
    // the last content tab without depending on one exact UIKit transition tick.
    navigateBackToPreviousTab();

    requestAnimationFrame(navigateBackToPreviousTab);
    addSheetDismissNavigationTimeoutRef.current = setTimeout(() => {
      addSheetDismissNavigationTimeoutRef.current = null;
      navigateBackToPreviousTab();
    }, 150);
  }, []);

  return {
    rememberActiveTab,
    getLastActiveTab,
    handleAddFood,
    handleBarcodeScan,
    handleDescribeMeal,
    handleStartWorkout,
    handleLogWorkout,
    handleAddActivity,
    handleAddMeasurements,
    handleAddProgressPhotos,
    handleAddSymptoms,
    handleAddMood,
    handleStartCheckIn,
    handleAddMindfulness,
    handleAddOralCare,
    handleAddBowel,
    handleAddBloodPressure,
    handleAddLabResult,
    handleImportLabResult,
    handleCopyFromYesterday,
    handleRecordActivity,
    handleAskSparky,
    handleAddJournal,
    handleOpenSocial,
    handleOpenCycle,
    handleSyncHealthData,
    handleAddSheetDismissWithoutAction,
  };
}
