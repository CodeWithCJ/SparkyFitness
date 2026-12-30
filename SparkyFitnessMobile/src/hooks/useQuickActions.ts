import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState, Platform } from 'react-native';
import { ExtensionStorage } from '@bacons/apple-targets';
import { useQuery } from '@tanstack/react-query';
import {
  isFeatureEnabled,
  isShownByFeature,
  type FeatureKey,
} from '@workspace/shared';
import Constants from 'expo-constants';
import * as QuickActions from 'expo-quick-actions';
import Toast from 'react-native-toast-message';
import {
  APP_ICON_SHORTCUT_IDS,
  APP_ICON_SHORTCUTS,
  resolveAppIconShortcutLabel,
  type AppIconShortcutId,
  type AppIconShortcutLabelContext,
} from '../constants/appIconShortcuts';
import {
  buildAndroidLauncherShortcutPayload,
  isAppIconShortcutId,
  resolveAppIconShortcuts,
} from '../utils/appIconShortcuts';
import i18n from '../localization/i18n';
import { navigationRef } from '../components/ActiveWorkoutBar';
import {
  changeWaterIntake,
  fetchWaterContainers,
} from '../services/api/measurementsApi';
import { getSettings as getCycleSettings } from '../services/api/cycleApi';
import { useFeatureChoicesQuery } from './useFeatureChoices';
import { startGuidedCheckIn } from './useGuidedCheckIn';
import { DEFAULT_WATER_CONTAINER_ID } from './useWaterIntakeMutation';
import {
  cycleSettingsQueryKey,
  dailySummaryQueryKey,
  waterIntakeLogQueryKey,
} from './queryKeys';
import { invalidateIntakeKinetics } from './invalidateIntakeKinetics';
import { queryClient } from './queryClient';
import { getTodayDate } from '../utils/dateUtils';
import { addLog } from '../services/LogService';
import {
  getAndroidPinnedShortcutIds,
  refreshBackgroundWaterShortcut,
  setAndroidLauncherShortcuts,
  updateAndroidPinnedShortcuts,
} from '../services/backgroundWater';
import { accountGeneration } from '../offline/accountGeneration';
import { subscribeAccountChanged } from '../offline/events';
import { useActiveWorkoutStore } from '../stores/activeWorkoutStore';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import type { SharedCycleSettings } from '../types/womensHealth';

export interface QuickActionItemsOptions extends AppIconShortcutLabelContext {
  /** User-selected shortcut ids; null/undefined uses the shipped defaults. */
  shortcuts?: readonly AppIconShortcutId[] | null;
  /** Feature gate predicate; defaults to every feature enabled. */
  isFeatureOn?: (feature: FeatureKey) => boolean;
}

/**
 * The shortcuts registered through `expo-quick-actions` for this platform.
 * Icons are SF Symbols on iOS and adaptive drawables on Android
 * (`targets/android-background-water/res`, copied in by
 * `plugins/withBackgroundWater.ts`). Shortcuts whose optional feature is turned
 * off in Settings → Features are left out.
 */
export function quickActionItems({
  shortcuts,
  isFeatureOn = () => true,
  cycleDiscreet,
  cycleMode,
}: QuickActionItemsOptions = {}): QuickActions.Action[] {
  const ios = Platform.OS === 'ios';
  const selected = resolveAppIconShortcuts(shortcuts);
  const labelContext: AppIconShortcutLabelContext = {
    cycleDiscreet,
    cycleMode,
  };
  return selected
    .filter((id) => {
      const def = APP_ICON_SHORTCUTS[id];
      if (!isShownByFeature(def.feature, isFeatureOn)) return false;
      // On Android's fallback path (builds without `setLauncherShortcuts`),
      // "Log water" is restored natively so it logs without opening the app.
      if (!ios && def.runsInBackgroundOnAndroid) return false;
      return true;
    })
    .map((id) => {
      const def = APP_ICON_SHORTCUTS[id];
      return {
        id: def.id,
        title: resolveAppIconShortcutLabel(id, i18n.t, labelContext),
        icon: ios ? def.iosIcon : def.androidIcon,
      };
    });
}

// Legacy Android fallback: registering via expo-quick-actions replaces every
// dynamic shortcut, the native "Log water" one included, so it is put back
// afterwards when selected.
function restoreLogWaterShortcut(): Promise<void> {
  return refreshBackgroundWaterShortcut(
    i18n.t('quickActions.logWater', { defaultValue: 'Log water' }),
    i18n.t('quickActions.logWaterInBackground', {
      defaultValue: 'Log water without opening the app',
    })
  );
}

/** Logs one drink of the primary (or only) container, without opening a screen. */
async function logWaterDrink(): Promise<void> {
  const date = getTodayDate();
  try {
    const containers = await fetchWaterContainers();
    // The water control on the dashboard picks the same way, so the drink
    // matches what the app would log.
    const standardContainers = containers.filter((c) => !c.is_quick_add);
    const container =
      standardContainers.find((c) => c.is_primary) ?? standardContainers[0];
    await changeWaterIntake({
      entryDate: date,
      changeDrinks: 1,
      containerId: container?.id ?? DEFAULT_WATER_CONTAINER_ID,
    });
    void queryClient.invalidateQueries({
      queryKey: dailySummaryQueryKey(date),
    });
    void queryClient.invalidateQueries({
      queryKey: waterIntakeLogQueryKey(date),
    });
    void invalidateIntakeKinetics(queryClient, date);
    Toast.show({
      type: 'success',
      text1: i18n.t('quickActions.waterLogged', {
        defaultValue: 'Water logged',
      }),
    });
  } catch (error) {
    void addLog(`Quick action water log failed: ${String(error)}`, 'WARNING');
    Toast.show({
      type: 'error',
      text1: i18n.t('quickActions.waterFailed', {
        defaultValue: 'Could not log water',
      }),
    });
  }
}

const pendingNavigation: (() => void)[] = [];

// The launch action is read once per JS runtime, which on Android outlives the
// activity, so an app that mounts again must not run it a second time.
let handledLaunchAction: QuickActions.Action | undefined;

/** Runs shortcuts queued before the navigator finished starting. */
export function drainQuickActionNavigation(): void {
  if (!navigationRef.isReady()) return;
  const pending = pendingNavigation.splice(0);
  for (const run of pending) run();
}

export function whenNavigationReady(run: () => void): void {
  if (navigationRef.isReady()) {
    run();
    return;
  }
  // A cold start can get here before linking finishes. Dropping the callback
  // loses the shortcut the app was opened with, and the launch action is not
  // tried again.
  pendingNavigation.push(run);
}

async function openWellnessShortcut(): Promise<void> {
  let settings = queryClient.getQueryData<SharedCycleSettings | null>(
    cycleSettingsQueryKey
  );
  if (settings === undefined) {
    try {
      settings = await queryClient.ensureQueryData({
        queryKey: cycleSettingsQueryKey,
        queryFn: getCycleSettings,
        staleTime: 1000 * 60 * 5,
        retry: false,
      });
    } catch (error) {
      void addLog(
        `Quick action wellness settings load failed: ${String(error)}`,
        'WARNING'
      );
      Toast.show({
        type: 'error',
        text1: i18n.t('quickActions.wellnessFailed', {
          defaultValue: 'Could not load wellness settings',
        }),
      });
      return;
    }
  }
  whenNavigationReady(() => {
    navigationRef.navigate(
      settings?.onboarded_at ? 'CycleLogModal' : 'CycleOnboarding'
    );
  });
}

export function runQuickAction(id: string): void {
  if (!isAppIconShortcutId(id)) return;
  switch (id) {
    case 'scan-food':
      whenNavigationReady(() => navigationRef.navigate('FoodScan'));
      return;
    case 'search-food':
      whenNavigationReady(() => navigationRef.navigate('FoodSearch'));
      return;
    case 'log-water':
      void logWaterDrink();
      return;
    case 'fasting':
      whenNavigationReady(() => navigationRef.navigate('FastingDetail'));
      return;
    case 'food-photo':
      whenNavigationReady(() =>
        navigationRef.navigate('FoodScan', { initialMode: 'photo' })
      );
      return;
    case 'describe-meal':
      whenNavigationReady(() =>
        navigationRef.navigate('FoodPhotoFlow', {
          screen: 'Describe',
          params: { date: getTodayDate() },
        })
      );
      return;
    case 'daily-checkin':
      whenNavigationReady(() => {
        const date = getTodayDate();
        startGuidedCheckIn(date, i18n.t, (step, guidedCheckIn) =>
          navigationRef.navigate(step, { date, guidedCheckIn })
        );
      });
      return;
    case 'log-mood':
      whenNavigationReady(() => navigationRef.navigate('MoodLog'));
      return;
    case 'journal':
      whenNavigationReady(() => navigationRef.navigate('Journal'));
      return;
    case 'brush-timer':
      whenNavigationReady(() =>
        navigationRef.navigate('OralCareLog', { startTimer: true })
      );
      return;
    case 'oral-care':
      whenNavigationReady(() => navigationRef.navigate('OralCareLog'));
      return;
    case 'ask-sparky':
      whenNavigationReady(() => navigationRef.navigate('Chat'));
      return;
    case 'start-workout':
      whenNavigationReady(() => {
        if (useActiveWorkoutStore.getState().sessionId !== null) {
          navigationRef.navigate('ActiveWorkout');
        } else {
          navigationRef.navigate('PresetSearch');
        }
      });
      return;
    case 'log-workout':
      whenNavigationReady(() => navigationRef.navigate('WorkoutAdd'));
      return;
    case 'record-activity':
      whenNavigationReady(() => navigationRef.navigate('RecordActivity'));
      return;
    case 'log-activity':
      whenNavigationReady(() => navigationRef.navigate('ActivityAdd'));
      return;
    case 'measurements':
      whenNavigationReady(() => navigationRef.navigate('MeasurementsAdd'));
      return;
    case 'medications':
      whenNavigationReady(() => navigationRef.navigate('MedicationsList'));
      return;
    case 'blood-pressure':
      whenNavigationReady(() => navigationRef.navigate('BloodPressureAdd', {}));
      return;
    case 'symptoms':
      whenNavigationReady(() => navigationRef.navigate('SymptomLog'));
      return;
    case 'progress-photos':
      whenNavigationReady(() => navigationRef.navigate('ProgressPhotos'));
      return;
    case 'wellness':
      void openWellnessShortcut();
      return;
    case 'mindfulness':
      whenNavigationReady(() => navigationRef.navigate('MindfulnessDetail'));
      return;
  }
}

function subscribeAndroidForeground(onStoreChange: () => void): () => void {
  if (Platform.OS !== 'android') return () => undefined;
  const subscription = AppState.addEventListener('change', (state) => {
    if (state === 'active') onStoreChange();
  });
  return () => subscription.remove();
}

function getHasPinnedWellnessSnapshot(): boolean {
  if (Platform.OS !== 'android') return false;
  return getAndroidPinnedShortcutIds().includes('wellness');
}

function getFalseSnapshot(): boolean {
  return false;
}

/**
 * App icon long-press menu (iOS Home Screen, Android launcher). Registers the
 * user's chosen shortcuts once signed in and runs the one the app was launched
 * with, or tapped while running (including Android pinned home-screen icons).
 */
export function useQuickActions(enabled: boolean): void {
  // Titles are read when registered, so a language change re-registers them.
  const language = useTranslation().i18n.language;
  const savedShortcuts = useAppPreferencesStore((s) => s.appIconShortcuts);
  const selectedShortcuts = useMemo(
    () => resolveAppIconShortcuts(savedShortcuts),
    [savedShortcuts]
  );

  // An account change clears the query cache; subscribing here forces a fresh
  // read of the new account's feature switches.
  const generation = useSyncExternalStore(
    subscribeAccountChanged,
    accountGeneration
  );

  // Track whether Android has a pinned Wellness shortcut on the home screen so
  // cycle settings still load for accurate mode/discreet labels even when
  // Wellness is not in the 4-slot long-press menu.
  const hasPinnedWellness = useSyncExternalStore(
    subscribeAndroidForeground,
    enabled ? getHasPinnedWellnessSnapshot : getFalseSnapshot
  );

  const needsCycleSettings =
    selectedShortcuts.includes('wellness') || hasPinnedWellness;

  const { data: choicesResponse } = useFeatureChoicesQuery();
  const { data: cycleSettings, isLoading: cycleLoading } = useQuery({
    queryKey: cycleSettingsQueryKey,
    queryFn: getCycleSettings,
    enabled: enabled && needsCycleSettings,
    staleTime: 1000 * 60 * 5,
  });

  const choices = choicesResponse?.feature_choices;
  const cycleEnabled = cycleSettings?.enabled;
  // Fail closed for discreet mode while cycle settings load, are absent, or
  // fail to load.
  const cycleDiscreet =
    cycleLoading ||
    cycleSettings == null ||
    (cycleSettings.discreet_mode ?? false);
  const cycleMode = cycleSettings?.mode ?? 'standard';

  const activeShortcuts = useMemo(() => {
    const sources = { choices, cycleEnabled };
    return selectedShortcuts.filter((id) =>
      isShownByFeature(APP_ICON_SHORTCUTS[id].feature, (feature) =>
        isFeatureEnabled(feature, 'mobile', sources)
      )
    );
  }, [selectedShortcuts, choices, cycleEnabled]);

  useEffect(() => {
    if (!enabled || (Platform.OS !== 'ios' && Platform.OS !== 'android')) {
      return;
    }

    const labelContext: AppIconShortcutLabelContext = {
      cycleDiscreet,
      cycleMode,
    };
    const activeSet = new Set<AppIconShortcutId>(activeShortcuts);

    let cancelled = false;

    if (Platform.OS === 'android') {
      const payloads = activeShortcuts.map((id) =>
        buildAndroidLauncherShortcutPayload(id, i18n.t, labelContext)
      );
      const pinnedPayloads = APP_ICON_SHORTCUT_IDS.map((id) =>
        buildAndroidLauncherShortcutPayload(id, i18n.t, labelContext)
      );
      void setAndroidLauncherShortcuts(payloads).then((result) => {
        if (cancelled || result !== 'unsupported') return;
        const fallbackItems = quickActionItems({
          shortcuts: activeShortcuts,
          cycleDiscreet,
          cycleMode,
        });
        const registered = QuickActions.setItems(fallbackItems).catch(
          () => undefined
        );
        if (activeSet.has('log-water')) {
          void registered.then(() => {
            if (!cancelled) return restoreLogWaterShortcut();
          });
        }
      });
      // Update any pinned home-screen shortcuts (including actions outside the
      // 4-slot menu, such as Wellness when discreet mode or language changes).
      void updateAndroidPinnedShortcuts(pinnedPayloads);
    } else {
      const iosItems = quickActionItems({
        shortcuts: activeShortcuts,
        cycleDiscreet,
        cycleMode,
      });
      void QuickActions.setItems(iosItems).catch(() => undefined);
    }

    // On Android, MainActivity is exported so any installed app can send a
    // shortcut intent with any id. Never run the mutating `log-water` action
    // through MainActivity on Android: its non-exported LogWaterActivity
    // handles it natively. Every other shortcut only opens a screen, and may
    // come from a home-screen pinned shortcut even if it is not currently in
    // the 4 long-press launcher slots (or its feature was later toggled off).
    const run = (action: QuickActions.Action): void => {
      if (!isAppIconShortcutId(action.id)) return;
      if (
        Platform.OS === 'android' &&
        APP_ICON_SHORTCUTS[action.id].runsInBackgroundOnAndroid
      ) {
        return;
      }
      if (action.id === 'log-water' && !activeSet.has('log-water')) {
        return;
      }
      runQuickAction(action.id);
    };

    const initial = QuickActions.initial;
    if (initial && initial !== handledLaunchAction) {
      handledLaunchAction = initial;
      run(initial);
    }
    const subscription = QuickActions.addListener(run);
    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, [
    enabled,
    language,
    generation,
    activeShortcuts,
    cycleDiscreet,
    cycleMode,
  ]);
}

const CONTROL_ROUTE_KEY = 'pendingControlRoute';

const iosAppGroup = (
  Constants.expoConfig?.extra as { iosAppGroup?: string } | undefined
)?.iosAppGroup;

/**
 * The Scan food, Log food and Calories left controls (Control Center, Lock Screen) open the
 * app and leave the screen they want in the shared app group. Picks it up when
 * the app launches or comes to the front and goes there, the same way the
 * Home Screen shortcuts do.
 */
export function useControlRouteHandoff(enabled: boolean): void {
  useEffect(() => {
    if (!enabled || Platform.OS !== 'ios' || !iosAppGroup) return;
    const storage = new ExtensionStorage(iosAppGroup);
    const pickUp = (): void => {
      const route = storage.get(CONTROL_ROUTE_KEY);
      if (route == null || route === '') return;
      storage.remove(CONTROL_ROUTE_KEY);
      if (route === 'scan') runQuickAction('scan-food');
      else if (route === 'search') runQuickAction('search-food');
      else if (route === 'diary') {
        whenNavigationReady(() =>
          navigationRef.navigate('Tabs', { screen: 'Diary' })
        );
      }
    };
    pickUp();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') pickUp();
    });
    return () => subscription.remove();
  }, [enabled]);
}
