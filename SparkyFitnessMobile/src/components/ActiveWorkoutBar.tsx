import React, {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { exerciseWeightUnit } from '../utils/exerciseUnits';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { View, Text, Pressable, Alert } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  createNavigationContainerRef,
  type NavigationState,
} from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useCSSVariable } from 'uniwind';

import Icon from './Icon';
import { TAB_BAR_HEIGHT } from './CustomTabBar';
import {
  activeWorkoutRunKey,
  useActiveWorkoutStore,
  type ActiveWorkoutRunKey,
} from '../stores/activeWorkoutStore';
import { flushActiveWorkoutBeforeClear } from '../hooks/useActiveWorkoutAutosave';
import { usePreferences } from '../hooks/usePreferences';
import { useRestCountdown } from '../hooks/useRestCountdown';
import { useRecordingBarContent } from '../hooks/useRecordingBarContent';
import { useWatchRunBarContent } from '../hooks/useWatchRunBarContent';
import { useHasWatchRunLive } from '../stores/watchRunLiveStore';
import {
  useGpsRecording,
  useHasGpsRecording,
} from '../services/gpsRecordingService';
import {
  describeActiveSetAssumed,
  formatRestCountdown,
  formatSetLoad,
  normalizeWeightUnit,
} from '../utils/workoutSession';
import { useNativeIOSTabsActive } from '../services/nativeTabBarPreference';
import { useVerticalBar } from '../hooks/useVerticalBar';
import type { RootStackParamList } from '../types/navigation';
import LiquidGlassSurface, {
  LIQUID_GLASS_VERTICAL_GAP,
  createLiquidGlassPillStyle,
} from './LiquidGlassSurface';
import { withAlpha } from '../utils/colors';
import { deleteWorkout } from '../services/api/exerciseApi';
import { invalidateExerciseCache } from '../hooks/invalidateExerciseCache';
import { normalizeDate } from '../utils/dateUtils';
import { addLog } from '../services/LogService';

/**
 * Shared navigation ref — must be passed to the app's `<NavigationContainer ref={...} />`.
 * The floating `ActiveWorkoutBar` renders as a sibling of the root navigator (not inside
 * a screen), so it can't use the `useNavigation` / `useNavigationState` hooks. Instead
 * we subscribe to the container's state through this ref.
 */
export const navigationRef = createNavigationContainerRef<RootStackParamList>();

type InitiatingWorkoutRun = {
  sessionId: string;
  runKey: ActiveWorkoutRunKey;
};

function isSameActiveWorkoutRun(initiating: InitiatingWorkoutRun): boolean {
  const current = useActiveWorkoutStore.getState();
  return (
    current.sessionId === initiating.sessionId &&
    activeWorkoutRunKey(current) === initiating.runKey
  );
}

/**
 * Flush-then-clear helper for the ActiveWorkoutBar dismiss action. Bound to
 * the initiating workout run so a replacement workout started while the flush
 * or discard-confirmation alert is open can never be prompted or cleared.
 */
export async function flushAndClearActiveWorkout(
  queryClient: QueryClient,
  t: (key: string, opts: { defaultValue: string }) => string,
  initiatingRun?: InitiatingWorkoutRun
): Promise<void> {
  const startState = useActiveWorkoutStore.getState();
  const targetRun: InitiatingWorkoutRun | null =
    initiatingRun ??
    (startState.sessionId != null
      ? {
          sessionId: startState.sessionId,
          runKey: activeWorkoutRunKey(startState),
        }
      : null);
  if (targetRun == null || !isSameActiveWorkoutRun(targetRun)) {
    return;
  }
  const ok = await flushActiveWorkoutBeforeClear(queryClient);
  if (!isSameActiveWorkoutRun(targetRun)) {
    return;
  }
  if (!ok) {
    Alert.alert(
      t('activeWorkout.bar.saveFailed', {
        defaultValue: 'Could not save your workout',
      }),
      t('activeWorkout.bar.unsavedChanges', {
        defaultValue: 'Some changes have not reached the server.',
      }),
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('activeWorkout.bar.discardAnyway', {
            defaultValue: 'Discard anyway',
          }),
          style: 'destructive',
          onPress: () => {
            if (!isSameActiveWorkoutRun(targetRun)) return;
            useActiveWorkoutStore.getState().clearWorkout({ discarded: true });
          },
        },
      ]
    );
    return;
  }
  useActiveWorkoutStore.getState().clearWorkout();
}

const BAR_CONTENT_HEIGHT = 60;
const PROGRESS_BAR_BOTTOM_OFFSET = 1;
const SLIDE_ANIMATION_DURATION_MS = 220;

/**
 * Bottom padding applied to the embedded variant so the floating Add button
 * (which rises ~20pt above the tab bar's top edge) overlaps an empty strip
 * instead of the bar's content. Cheaper than reserving a full-width center
 * gap — content flows edge to edge and only the bottom ~20pt is "dead zone".
 */
const EMBEDDED_FAB_CLEARANCE = 6;

type StackTransitionSnapshot = {
  phase: 'idle' | 'start' | 'end';
  closing: boolean;
  /** Key of the route the transition belongs to; null when unknown. */
  routeKey: string | null;
  tick: number;
};

let stackTransitionSnapshot: StackTransitionSnapshot = {
  phase: 'idle',
  closing: false,
  routeKey: null,
  tick: 0,
};

const stackTransitionListeners = new Set<
  (snapshot: StackTransitionSnapshot) => void
>();
const swipeProgressListeners = new Set<(progress: number) => void>();
let measuredTabBarHeight: number | null = null;
const tabBarHeightListeners = new Set<() => void>();

export function notifyActiveWorkoutBarStackTransition(
  phase: 'start' | 'end',
  closing: boolean,
  routeKey?: string
) {
  stackTransitionSnapshot = {
    phase,
    closing,
    routeKey: routeKey ?? null,
    tick: stackTransitionSnapshot.tick + 1,
  };
  stackTransitionListeners.forEach((listener) =>
    listener(stackTransitionSnapshot)
  );
}

export function notifyActiveWorkoutBarSwipeProgress(progress: number) {
  swipeProgressListeners.forEach((listener) => listener(progress));
}

export function setActiveWorkoutBarTabBarHeight(height: number) {
  if (!Number.isFinite(height) || height <= 0) return;
  if (measuredTabBarHeight === height) return;
  measuredTabBarHeight = height;
  tabBarHeightListeners.forEach((listener) => listener());
}

function subscribeToTabBarHeight(listener: () => void) {
  tabBarHeightListeners.add(listener);
  return () => {
    tabBarHeightListeners.delete(listener);
  };
}

function getTabBarHeightSnapshot() {
  return measuredTabBarHeight;
}

export const ACTIVE_WORKOUT_BAR_HEIGHT =
  BAR_CONTENT_HEIGHT + EMBEDDED_FAB_CLEARANCE + LIQUID_GLASS_VERTICAL_GAP;

/**
 * Extra bottom padding screens should reserve when the active workout bar is
 * visible.
 * - Tab screens ('tabs'): embedded variant sits above the tab bar and includes
 *   the FAB clearance, so scroll content must clear the full embedded height.
 * - Stack screens ('stack'): floating variant is an overlay pinned to the
 *   bottom safe area with no FAB underneath, so only the raw content height
 *   needs to be cleared.
 */
export function useActiveWorkoutBarPadding(
  context: 'tabs' | 'stack' = 'tabs'
): number {
  const workoutActive = useActiveWorkoutStore((s) => s.sessionId !== null);
  const recordingActive = useHasGpsRecording();
  const watchRunActive = useHasWatchRunLive();
  if (!workoutActive && !recordingActive && !watchRunActive) return 0;
  return context === 'tabs'
    ? ACTIVE_WORKOUT_BAR_HEIGHT
    : BAR_CONTENT_HEIGHT + LIQUID_GLASS_VERTICAL_GAP;
}

/**
 * Routes where the HUD should be hidden — either modal entry flows (food /
 * exercise search), full-screen editors and planning flows with a sticky
 * FooterSaveBar/FooterActionBar bottom action (WorkoutAdd, ActivityAdd,
 * MealPlans, MealPlanForm, MealAdd, CycleLogModal, WaterContainerEdit,
 * WaterContainers), the chat screen whose composer is pinned to the bottom —
 * all of which would collide with the bar — or the active-workout screen
 * itself, which is the surface the HUD opens.
 */
const HIDDEN_ROUTES = new Set<string>([
  'FoodSearch',
  'FoodEntryAdd',
  'FoodEntryMultiAdd',
  'FoodForm',
  'FoodScan',
  'FoodPhotoIntro',
  'FoodPhotoFlow',
  'EditBarcode',
  'ExerciseSearch',
  'WorkoutReorder',
  'WorkoutAdd',
  'ActivityAdd',
  'RecordActivity',
  'WatchRunLive',
  'MealPlans',
  'MealPlanForm',
  'MealAdd',
  'CycleLogModal',
  'WaterContainerEdit',
  'WaterContainers',
  'MeasurementsAdd',
  'MindfulnessLog',
  'OralCareLog',
  'LabResultAdd',
  'ImmunizationForm',
  'ImmunizationImport',
  'LabReportImport',
  'BodyCompositionScan',
  'LabImportRowEdit',
  'Chat',
  'ActiveWorkout',
  // Rep counting: the camera and review screens have their own bottom buttons.
  'RepCamera',
  'MovementReview',
]);

export function shouldSuppressActiveWorkoutBar(
  routeName: string | null
): boolean {
  return routeName != null && HIDDEN_ROUTES.has(routeName);
}

function computeNavInfo(state: NavigationState | undefined): {
  suppressed: boolean;
  isOnTabs: boolean;
  tabsUnderTop: boolean;
  topRouteKey: string | null;
} {
  if (!state) {
    return {
      suppressed: false,
      isOnTabs: false,
      tabsUnderTop: false,
      topRouteKey: null,
    };
  }
  const index = state.index ?? 0;
  const name = state.routes[index]?.name ?? null;
  const previousName = index > 0 ? state.routes[index - 1]?.name : null;
  return {
    suppressed: shouldSuppressActiveWorkoutBar(name),
    isOnTabs: name === 'Tabs',
    tabsUnderTop: previousName === 'Tabs',
    topRouteKey: state.routes[index]?.key ?? null,
  };
}

/**
 * The HUD may render on a suppressed route only while that route is being
 * dismissed to reveal Tabs, so the bar can slide into its above-tab-bar
 * position during the swipe/close. The transition must belong to the current
 * top route: a pop can also *land* on a suppressed route with Tabs underneath
 * (e.g. ExerciseSearch back to ActiveWorkout), and its closing snapshot —
 * which lingers at 'end' until the next transition — must not keep the bar
 * visible there. A null routeKey (no emitting screen known) is trusted.
 */
export function isClosingToTabsTransition(
  navInfo: { tabsUnderTop: boolean; topRouteKey: string | null },
  transition: Pick<StackTransitionSnapshot, 'phase' | 'closing' | 'routeKey'>
): boolean {
  if (transition.phase !== 'start' && transition.phase !== 'end') return false;
  if (!transition.closing || !navInfo.tabsUnderTop) return false;
  return (
    transition.routeKey == null || transition.routeKey === navInfo.topRouteKey
  );
}

function clampProgress(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function interpolateBottomOffset(
  stackBottomOffset: number,
  tabBarBottomOffset: number,
  progress: number
) {
  return (
    stackBottomOffset +
    (tabBarBottomOffset - stackBottomOffset) * clampProgress(progress)
  );
}

interface ActiveWorkoutBarProps {
  /**
   * Kept for compatibility with older call sites. The workout HUD is now
   * rendered once globally and moves between tab and stack positions.
   */
  variant?: 'embedded' | 'floating';
}

type LegacyWorkoutBarContentProps = {
  progress: number;
  leftButton: ReactNode;
  rightButton: ReactNode;
  onCenterPress: () => void;
  topStatusLine: string | null;
  primaryLine: string;
  secondaryLine: string;
  countdownLabel: string | null;
  openLabel: string;
};

function LegacyWorkoutBarContent({
  progress,
  leftButton,
  rightButton,
  onCenterPress,
  topStatusLine,
  primaryLine,
  secondaryLine,
  countdownLabel,
  openLabel,
}: LegacyWorkoutBarContentProps) {
  return (
    <>
      <View className="h-[3px] bg-progress-track">
        <View
          className="h-[3px] bg-accent-primary"
          style={{ width: `${progress * 100}%` }}
        />
      </View>

      <View className="flex-row items-center px-2 py-2">
        <View className="w-11 items-center">{leftButton}</View>

        <Pressable
          onPress={onCenterPress}
          className="flex-1 justify-center px-1"
          accessibilityRole="button"
          accessibilityLabel={openLabel}
        >
          {topStatusLine != null && (
            <Text
              numberOfLines={1}
              className="text-base font-semibold text-text-primary"
            >
              {topStatusLine}
            </Text>
          )}
          <Text
            numberOfLines={1}
            className={
              topStatusLine != null
                ? 'text-sm text-text-primary'
                : 'text-base font-semibold text-text-primary'
            }
          >
            {primaryLine}
          </Text>
          <Text numberOfLines={1} className="text-sm text-text-secondary">
            {secondaryLine}
          </Text>
        </Pressable>

        {countdownLabel != null && (
          <Text
            className="px-2 text-xl font-bold text-text-primary"
            style={{ fontVariant: ['tabular-nums'] }}
          >
            {countdownLabel}
          </Text>
        )}

        <View className="w-11 items-center">{rightButton}</View>
      </View>
    </>
  );
}

const ActiveWorkoutBar: React.FC<ActiveWorkoutBarProps> = ({
  variant = 'floating',
}) => {
  const sessionId = useActiveWorkoutStore((s) => s.sessionId);
  const activeSession = useActiveWorkoutStore((s) => s.session);
  const activeSetId = useActiveWorkoutStore((s) => s.activeSetId);
  const previousSessionSets = useActiveWorkoutStore(
    (s) => s.previousSessionSets
  );
  const earlierSessionSets = useActiveWorkoutStore((s) => s.earlierSessionSets);
  const plannedSetValues = useActiveWorkoutStore((s) => s.plannedSetValues);
  const exerciseConfigs = useActiveWorkoutStore((s) => s.exerciseConfigs);
  const exerciseUnits = useActiveWorkoutStore((s) => s.exerciseUnits);
  const workoutFormat = useActiveWorkoutStore((s) => s.workoutFormat);
  const {
    state: restState,
    remainingMs,
    progress: restProgress,
  } = useRestCountdown();
  const queryClient = useQueryClient();
  const { preferences } = usePreferences();
  const weightUnit = normalizeWeightUnit(preferences?.default_weight_unit);
  const { t } = useTranslation();

  const [navInfo, setNavInfo] = useState(() =>
    computeNavInfo(
      navigationRef.isReady() ? navigationRef.getRootState() : undefined
    )
  );
  const [stackTransition, setStackTransition] = useState(
    stackTransitionSnapshot
  );

  useEffect(() => {
    const update = () => {
      if (!navigationRef.isReady()) return;
      const next = computeNavInfo(navigationRef.getRootState());
      setNavInfo((prev) =>
        prev.suppressed === next.suppressed &&
        prev.isOnTabs === next.isOnTabs &&
        prev.tabsUnderTop === next.tabsUnderTop &&
        prev.topRouteKey === next.topRouteKey
          ? prev
          : next
      );
    };
    update();
    const unsubscribe = navigationRef.addListener('state', update);
    return unsubscribe;
  }, []);

  const insets = useSafeAreaInsets();
  const usesNativeTabs = useNativeIOSTabsActive();
  const nativeTabBarHeight = useSyncExternalStore(
    subscribeToTabBarHeight,
    getTabBarHeightSnapshot,
    getTabBarHeightSnapshot
  );
  // With a vertical tab bar (iPhone Duo's side poses) the measured "tab bar
  // height" is the bar's length along the screen edge, not a bottom strip, so
  // the bar must not sit above it. It floats above the bottom edge instead and
  // stays clear of the side bar horizontally.
  const verticalBar = useVerticalBar();
  const hasSideBar = usesNativeTabs && verticalBar;
  const tabBarBottomOffset = hasSideBar
    ? insets.bottom + LIQUID_GLASS_VERTICAL_GAP
    : (nativeTabBarHeight ?? TAB_BAR_HEIGHT + Math.max(insets.bottom, 4));
  // With a side bar both kinds of page use the same lift, so the bar does not
  // change height when navigating between a tab page and a pushed page.
  const stackBottomOffset = hasSideBar
    ? insets.bottom + LIQUID_GLASS_VERTICAL_GAP
    : insets.bottom;
  // Leaving native tabs re-syncs the held transition to the current snapshot.
  const [wasUsingNativeTabs, setWasUsingNativeTabs] = useState(usesNativeTabs);
  if (wasUsingNativeTabs !== usesNativeTabs) {
    setWasUsingNativeTabs(usesNativeTabs);
    if (!usesNativeTabs) setStackTransition(stackTransitionSnapshot);
  }
  const isClosingToTabs = isClosingToTabsTransition(navInfo, stackTransition);
  const shouldSitAboveTabs =
    usesNativeTabs && (isClosingToTabs || navInfo.isOnTabs);
  const bottomOffset = useSharedValue(
    shouldSitAboveTabs ? tabBarBottomOffset : stackBottomOffset
  );
  const positionTrackingRef = useRef({
    stackBottomOffset,
    tabBarBottomOffset,
    tabsUnderTop: navInfo.tabsUnderTop,
    usesNativeTabs,
  });

  useEffect(() => {
    positionTrackingRef.current = {
      stackBottomOffset,
      tabBarBottomOffset,
      tabsUnderTop: navInfo.tabsUnderTop,
      usesNativeTabs,
    };
  }, [
    navInfo.tabsUnderTop,
    stackBottomOffset,
    tabBarBottomOffset,
    usesNativeTabs,
  ]);

  useEffect(() => {
    if (!usesNativeTabs) return;

    const listener = (snapshot: StackTransitionSnapshot) => {
      setStackTransition((prev) => {
        if (
          prev.phase === snapshot.phase &&
          prev.closing === snapshot.closing &&
          prev.routeKey === snapshot.routeKey
        ) {
          return prev;
        }
        return snapshot;
      });
    };

    stackTransitionListeners.add(listener);
    return () => {
      stackTransitionListeners.delete(listener);
    };
  }, [usesNativeTabs]);

  useEffect(() => {
    if (!usesNativeTabs) return;

    const listener = (progress: number) => {
      const trackedPosition = positionTrackingRef.current;
      if (!trackedPosition.usesNativeTabs || !trackedPosition.tabsUnderTop) {
        return;
      }
      bottomOffset.value = interpolateBottomOffset(
        trackedPosition.stackBottomOffset,
        trackedPosition.tabBarBottomOffset,
        progress
      );
    };

    swipeProgressListeners.add(listener);
    return () => {
      swipeProgressListeners.delete(listener);
    };
  }, [bottomOffset, usesNativeTabs]);

  // Only kept as JS strings because `Icon` takes a `color` prop (not className),
  // and the outer floating wrapper needs a matching solid background underneath
  // the home-indicator safe-area inset. All other theme colors flow through
  // className (`bg-chrome`, `text-text-primary`, etc.) so styling stays in
  // tailwind and tracks theme changes automatically.
  const [accentPrimary, textMuted, chromeBorder, progressTrack] =
    useCSSVariable([
      '--color-accent-primary',
      '--color-text-muted',
      '--color-chrome-border',
      '--color-progress-track',
    ]) as [string, string, string, string];

  // A GPS recording takes the bar when no strength workout does, so leaving
  // the Record Activity screen keeps it one tap away above the dock.
  const recording = useGpsRecording();
  const gpsContent = useRecordingBarContent({
    session: sessionId == null ? recording.session : null,
    points: recording.points,
    distanceUnit:
      preferences?.default_distance_unit === 'miles' ? 'miles' : 'km',
    accentColor: accentPrimary,
    mutedColor: textMuted,
    onOpen: () => {
      if (!navigationRef.isReady()) return;
      navigationRef.navigate('RecordActivity');
    },
  });

  // A walk or run the watch is recording on its own comes next, so the phone
  // shows how it is going. It never replaces a strength workout or a phone
  // recording, which are the ones the phone itself controls.
  const watchRunContent = useWatchRunBarContent({
    distanceUnit:
      preferences?.default_distance_unit === 'miles' ? 'miles' : 'km',
    accentColor: accentPrimary,
    onOpen: () => {
      if (!navigationRef.isReady()) return;
      navigationRef.navigate('WatchRunLive');
    },
  });
  const recordingContent =
    gpsContent ?? (sessionId == null ? watchRunContent : null);

  const isWorkoutComplete = sessionId != null && activeSetId == null;

  // Active-set details (exercise name, set number, weight × reps) looked up
  // against the session snapshot since `steps` only holds name/restSec.
  // Split into discrete fields so the rendering can stack "status: name -
  // set N/M" on one row and the load ("135 lbs × 8") on a second row.
  // Assumed-aware: an upcoming set with empty fields shows its placeholder
  // target, matching the gray values the live row renders.
  const activeSetDescription = describeActiveSetAssumed(
    activeSession,
    activeSetId,
    {
      previousSessionSets,
      earlierSessionSets,
      plannedSetValues,
      exerciseConfigs,
      weightUnit,
      exerciseUnits,
      workoutFormat,
    }
  );
  const activeSetLabel =
    activeSetDescription == null
      ? null
      : {
          exerciseName:
            activeSetDescription.exerciseName ??
            t('workout.exercise', { defaultValue: 'Exercise' }),
          setNumber: t('workout.setOf', {
            defaultValue: 'Set {{number}} of {{count}}',
            number: activeSetDescription.setNumber,
            count: activeSetDescription.setCount,
          }),
          loadText:
            formatSetLoad(
              activeSetDescription,
              exerciseWeightUnit(
                exerciseUnits,
                activeSetDescription.entryId,
                weightUnit
              ),
              t
            ) ?? '',
        };

  useEffect(() => {
    const targetBottomOffset = shouldSitAboveTabs
      ? tabBarBottomOffset
      : stackBottomOffset;

    if (usesNativeTabs) {
      if (!isClosingToTabs) {
        // Writing a Reanimated shared value from an effect is the supported API;
        // the compiler's immutability rule flags it as a mutation regardless.
        // eslint-disable-next-line react-hooks/immutability
        bottomOffset.value = targetBottomOffset;
      }
      return;
    }

    const config = {
      duration: SLIDE_ANIMATION_DURATION_MS,
      easing: Easing.out(Easing.cubic),
    };

    bottomOffset.value = withTiming(targetBottomOffset, config);
  }, [
    bottomOffset,
    isClosingToTabs,
    shouldSitAboveTabs,
    stackBottomOffset,
    stackTransition.phase,
    stackTransition.tick,
    tabBarBottomOffset,
    usesNativeTabs,
  ]);

  const positionStyle = useAnimatedStyle(() => ({
    bottom: bottomOffset.value,
  }));

  // The bar is a persistent workout HUD — visible for the entire active
  // workout, not just while a rest timer is running.
  if (sessionId == null && recordingContent == null) return null;
  if (navInfo.suppressed && !(usesNativeTabs && isClosingToTabs)) return null;
  if (variant === 'floating' && navInfo.isOnTabs && !usesNativeTabs)
    return null;

  const handlePausePlay = () => {
    if (restState === 'resting') {
      useActiveWorkoutStore.getState().pauseRest();
    } else if (restState === 'paused') {
      useActiveWorkoutStore.getState().resumeRest();
    }
  };

  // Skip the current rest — clears to 'ready' without advancing the cursor.
  const handleSkipRest = () => {
    useActiveWorkoutStore.getState().dismissRest();
  };

  // Complete the active set and advance. Bar-only shortcut so the user can
  // rep without flipping back to WorkoutDetail.
  const handleDoneSet = () => {
    useActiveWorkoutStore.getState().completeActiveSet();
  };

  // Clear only via flush: a cold start can leave unsaved session edits with
  // the active-workout screen (and its autosave hook) unmounted, so dirty
  // state is saved before the workout is dismissed.
  const flushAndClear = (initiatingRun?: InitiatingWorkoutRun) =>
    flushAndClearActiveWorkout(queryClient, t, initiatingRun);

  const handleClear = () => {
    const state = useActiveWorkoutStore.getState();
    const createdByLiveStart = state.createdByLiveStart;
    const sessionId = state.sessionId;
    const initiatingRun: InitiatingWorkoutRun | undefined =
      sessionId != null
        ? { sessionId, runKey: activeWorkoutRunKey(state) }
        : undefined;
    const entryDate = state.session?.entry_date
      ? normalizeDate(state.session.entry_date)
      : null;
    const completedSetCount = Object.keys(state.completedSetIds).length;

    if (createdByLiveStart && sessionId != null && completedSetCount === 0) {
      Alert.alert(
        t('workout.discardWorkoutTitle', { defaultValue: 'Discard workout?' }),
        t('workout.discardWorkoutMessage', {
          defaultValue: 'This deletes the workout from your diary.',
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
              if (initiatingRun && !isSameActiveWorkoutRun(initiatingRun)) {
                return;
              }
              useActiveWorkoutStore
                .getState()
                .clearWorkout({ discarded: true });
              deleteWorkout(sessionId)
                .then(() => {
                  if (entryDate != null)
                    invalidateExerciseCache(queryClient, entryDate);
                })
                .catch((error: unknown) => {
                  addLog(
                    `Failed to delete discarded live-start workout: ${error}`,
                    'ERROR'
                  );
                  if (entryDate != null)
                    invalidateExerciseCache(queryClient, entryDate);
                  Alert.alert(
                    t('common.error', { defaultValue: 'Error' }),
                    t('activeWorkout.failedToDeleteWorkout', {
                      defaultValue:
                        'Failed to delete discarded workout session from diary.',
                    })
                  );
                });
            },
          },
        ]
      );
      return;
    }

    if (isWorkoutComplete) {
      void flushAndClear(initiatingRun);
      return;
    }
    Alert.alert(
      t('activeWorkout.bar.clearWorkoutTitle', {
        defaultValue: 'Clear workout?',
      }),
      t('activeWorkout.bar.endWithoutSaving', {
        defaultValue:
          'This will end the current workout without saving progress.',
      }),
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('activeWorkout.bar.clear', { defaultValue: 'Clear' }),
          style: 'destructive',
          onPress: () => {
            void flushAndClear(initiatingRun);
          },
        },
      ]
    );
  };

  const handleCenterTap = () => {
    if (!navigationRef.isReady()) return;
    navigationRef.navigate('ActiveWorkout');
  };

  // Resting / paused use a three-row layout: a top status label ("Resting"
  // / "Paused"), a middle "Next: exercise - set N/M", and a load line. Other
  // states collapse to two rows — "Next Up: ..." or "Workout complete" on
  // top, load (or empty) underneath.
  const isResting = restState === 'resting' || restState === 'paused';
  const workoutTopStatusLine =
    restState === 'resting'
      ? t('activeWorkout.bar.resting', { defaultValue: 'Resting' })
      : restState === 'paused'
        ? t('activeWorkout.bar.paused', { defaultValue: 'Paused' })
        : null;
  const workoutPrimaryLine = (() => {
    if (isWorkoutComplete)
      return t('activeWorkout.bar.workoutComplete', {
        defaultValue: 'Workout complete',
      });
    if (!activeSetLabel)
      return t('activeWorkout.bar.workoutActive', {
        defaultValue: 'Workout active',
      });
    const prefix = isResting
      ? t('activeWorkout.bar.next', { defaultValue: 'Next' })
      : t('activeWorkout.bar.nextUp', { defaultValue: 'Next Up' });
    return t('activeWorkout.bar.nextSet', {
      defaultValue: '{{prefix}}: {{exercise}} — {{set}}',
      prefix,
      exercise: activeSetLabel.exerciseName,
      set: activeSetLabel.setNumber,
    });
  })();
  const workoutSecondaryLine = isWorkoutComplete
    ? ''
    : (activeSetLabel?.loadText ?? '');
  // Right-aligned countdown — only rendered while a rest timer is running.
  const workoutCountdownLabel =
    restState === 'resting' ? formatRestCountdown(remainingMs) : null;

  // Left button:
  //  - resting → Pause (pauses the rest timer)
  //  - ready / paused → X (clear workout)
  //  - complete → hidden (checkmark on the right handles dismiss)
  const workoutLeftButton =
    restState === 'resting' ? (
      <Pressable
        onPress={handlePausePlay}
        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        accessibilityRole="button"
        accessibilityLabel={t('activeWorkout.bar.pause', {
          defaultValue: 'Pause',
        })}
        className="p-2"
      >
        <Icon name="pause" size={20} color={accentPrimary} weight="bold" />
      </Pressable>
    ) : isWorkoutComplete ? null : (
      <Pressable
        onPress={handleClear}
        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        accessibilityRole="button"
        accessibilityLabel={t('activeWorkout.bar.clearWorkout', {
          defaultValue: 'Clear workout',
        })}
        className="p-2"
      >
        <Icon name="close" size={20} color={textMuted} weight="bold" />
      </Pressable>
    );

  // Right button:
  //  - ready  → Play (complete the active set, advance + start rest)
  //  - resting → Check (skip rest / mark next ready)
  //  - paused → Play (resume the rest timer)
  //  - complete → checkmark to finish and dismiss the bar
  const workoutRightButton = (() => {
    if (isWorkoutComplete) {
      return (
        <Pressable
          onPress={handleClear}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          accessibilityRole="button"
          accessibilityLabel={t('activeWorkout.bar.finishWorkout', {
            defaultValue: 'Finish workout',
          })}
          className="p-2"
        >
          <Icon
            name="checkmark"
            size={20}
            color={accentPrimary}
            weight="bold"
          />
        </Pressable>
      );
    }
    if (restState === 'resting') {
      return (
        <Pressable
          onPress={handleSkipRest}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          accessibilityRole="button"
          accessibilityLabel={t('activeWorkout.bar.skipRest', {
            defaultValue: 'Skip rest',
          })}
          // Filled accent pill so the "complete set" affordance pops against
          // the muted pause icon on the left and the countdown digits.
          className="h-8 w-8 items-center justify-center rounded-full border-2 border-accent-primary"
        >
          <Icon
            name="checkmark"
            size={18}
            color={accentPrimary}
            weight="bold"
          />
        </Pressable>
      );
    }
    if (restState === 'paused') {
      return (
        <Pressable
          onPress={handlePausePlay}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          accessibilityRole="button"
          accessibilityLabel={t('activeWorkout.bar.resume', {
            defaultValue: 'Resume',
          })}
          className="p-2"
        >
          <Icon name="play" size={20} color={accentPrimary} weight="bold" />
        </Pressable>
      );
    }
    return (
      <Pressable
        onPress={handleDoneSet}
        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        accessibilityRole="button"
        accessibilityLabel={t('activeWorkout.bar.doneNext', {
          defaultValue: 'Done, start next set',
        })}
        className="p-2"
      >
        <Icon name="play" size={20} color={accentPrimary} weight="bold" />
      </Pressable>
    );
  })();

  // A recording, when there is one, replaces the workout's text and controls;
  // the surface, position and animation around them are shared.
  const topStatusLine = recordingContent?.topStatusLine ?? workoutTopStatusLine;
  const primaryLine = recordingContent?.primaryLine ?? workoutPrimaryLine;
  const secondaryLine = recordingContent?.secondaryLine ?? workoutSecondaryLine;
  const countdownLabel =
    recordingContent?.countdownLabel ?? workoutCountdownLabel;
  const leftButton = recordingContent?.leftButton ?? workoutLeftButton;
  const rightButton = recordingContent?.rightButton ?? workoutRightButton;
  const progress = recordingContent ? 0 : restProgress;
  const openLabel =
    recordingContent?.openLabel ??
    t('activeWorkout.bar.open', { defaultValue: 'Open active workout' });
  const onCenterPress = recordingContent?.onCenterPress ?? handleCenterTap;

  // Embedded mode adds bottom padding so the floating Add button (which rises
  // ~20pt above the tab bar top edge) overlaps an empty strip at the bottom
  // of the bar instead of covering content. Floating mode is on stack screens
  // where there's no FAB, so no clearance is needed.
  //
  // Use a fixed compact height. The content row fills the pill normally while
  // the progress bar is pinned to the bottom, which keeps text centering
  // independent from absolute-position stretch quirks.
  if (variant === 'embedded') {
    return (
      <View
        className="bg-chrome border-t border-chrome-border"
        style={{
          minHeight: BAR_CONTENT_HEIGHT + EMBEDDED_FAB_CLEARANCE,
          paddingBottom: EMBEDDED_FAB_CLEARANCE,
        }}
      >
        <LegacyWorkoutBarContent
          progress={progress}
          leftButton={leftButton}
          rightButton={rightButton}
          onCenterPress={onCenterPress}
          topStatusLine={topStatusLine}
          primaryLine={primaryLine}
          secondaryLine={secondaryLine}
          countdownLabel={countdownLabel}
          openLabel={openLabel}
        />
      </View>
    );
  }

  if (!usesNativeTabs) {
    return (
      <View
        pointerEvents="box-none"
        className="absolute inset-x-0 bottom-0 z-50 bg-chrome"
        style={{ paddingBottom: insets.bottom }}
      >
        <View
          className="bg-chrome border-t border-chrome-border"
          style={{ minHeight: BAR_CONTENT_HEIGHT }}
        >
          <LegacyWorkoutBarContent
            progress={progress}
            leftButton={leftButton}
            rightButton={rightButton}
            onCenterPress={onCenterPress}
            topStatusLine={topStatusLine}
            primaryLine={primaryLine}
            secondaryLine={secondaryLine}
            countdownLabel={countdownLabel}
            openLabel={openLabel}
          />
        </View>
      </View>
    );
  }

  const barBody = (
    <LiquidGlassSurface
      style={createLiquidGlassPillStyle(chromeBorder, {
        height: BAR_CONTENT_HEIGHT,
        position: 'relative',
      })}
      colorScheme="auto"
      glassEffectStyle="regular"
      isInteractive
    >
      {/* Primary row — left control, stacked top/bottom text, right control.
          Intrinsically sized so the bar grows when the bottom line wraps. */}
      <View
        className="flex-row items-center px-2"
        style={{
          flex: 1,
        }}
      >
        <View className="w-10 items-center">{leftButton}</View>

        <Pressable
          onPress={onCenterPress}
          className="px-1"
          style={{
            alignItems: 'center',
            flex: 1,
            height: '100%',
            justifyContent: 'center',
          }}
          accessibilityRole="button"
          accessibilityLabel={openLabel}
        >
          {topStatusLine != null && (
            <Text
              numberOfLines={1}
              className="text-center text-sm font-semibold text-text-primary"
              style={{ lineHeight: 16 }}
            >
              {topStatusLine}
            </Text>
          )}
          <Text
            numberOfLines={1}
            className={
              topStatusLine != null
                ? 'text-center text-xs text-text-primary'
                : 'text-center text-sm font-semibold text-text-primary'
            }
            style={{ lineHeight: topStatusLine != null ? 14 : 16 }}
          >
            {primaryLine}
          </Text>
          {secondaryLine.length > 0 && (
            <Text
              numberOfLines={1}
              className="text-center text-xs text-text-secondary"
              style={{ lineHeight: 14 }}
            >
              {secondaryLine}
            </Text>
          )}
        </Pressable>

        {countdownLabel != null && (
          <Text
            className="px-2 text-lg font-bold text-text-primary"
            style={{ fontVariant: ['tabular-nums'] }}
          >
            {countdownLabel}
          </Text>
        )}

        <View className="w-10 items-center">{rightButton}</View>
      </View>

      {/* Progress bar — inset into the glass surface. Width is the only dynamic
          value; colors still track the active theme. */}
      <View
        pointerEvents="none"
        className="absolute inset-x-4 h-[3px] overflow-hidden rounded-full"
        style={{
          bottom: PROGRESS_BAR_BOTTOM_OFFSET,
          backgroundColor: withAlpha(progressTrack, 0.78),
        }}
      >
        <View
          className="h-[3px]"
          style={{
            width: `${progress * 100}%`,
            backgroundColor: withAlpha(accentPrimary, 0.92),
          }}
        />
      </View>
    </LiquidGlassSurface>
  );

  return (
    <Animated.View
      pointerEvents="box-none"
      className="absolute z-50"
      style={[
        positionStyle,
        {
          // Always clear the side insets. Height follows the native vertical
          // bar (`hasSideBar`), but the custom tab bar path pads the app
          // content while this bar is mounted outside that padding, and a
          // notched iPhone in landscape has insets with no vertical bar.
          left: insets.left,
          right: insets.right,
        },
      ]}
    >
      {barBody}
    </Animated.View>
  );
};

export default ActiveWorkoutBar;
