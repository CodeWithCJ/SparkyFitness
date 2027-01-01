import { useCopyTime } from '../hooks/useCopyTime';
import ShareRow from '../components/share/ShareRow';
import DiaryMealSections, {
  YesterdayChoiceModal,
} from '../components/DiaryMealSections';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { CompositeScreenProps } from '@react-navigation/native';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
  hasSupplementNutrition,
  normalizeEnergyUnit,
  isRawSeriesCategory,
  type ExerciseSessionResponse,
  type SessionAdjustmentChange,
} from '@workspace/shared';
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  RefreshControl,
  ScrollView,
  Text,
  View,
  type ScrollViewInstance,
} from 'react-native';
import {
  Directions,
  Gesture,
  GestureDetector,
} from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCSSVariable } from 'uniwind';
import {
  useHideTabBarOnScroll,
  useShowTabBarOnChange,
} from '../hooks/useHideTabBarOnScroll';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import { addSheetRef } from '../components/AddSheet';
import CalendarSheet, {
  type CalendarSheetRef,
} from '../components/CalendarSheet';
import CheckInPhotosSummary from '../components/CheckInPhotosSummary';
import DateNavigator from '../components/DateNavigator';
import HideableHeader, {
  DEFAULT_HIDEABLE_HEADER_HEIGHT,
} from '../components/HideableHeader';
import { useHideNativeHeaderOnScroll } from '../hooks/useHideNativeHeaderOnScroll';
import CopyMealSheet, {
  type CopyMealSheetRef,
} from '../components/CopyMealSheet';
import TimeSheet, { type TimeSheetRef } from '../components/TimeSheet';
import DiaryEntrySelectionBar, {
  createDiaryEntrySelectionHeader,
} from '../components/DiaryEntrySelectionBar';
import DiaryCalorieMacroSummary from '../components/DiaryCalorieMacroSummary';
import WeeklyCalorieBudgetCard from '../components/WeeklyCalorieBudgetCard';
import EmptyDayIllustration from '../components/EmptyDayIllustration';
import ExerciseSummary from '../components/ExerciseSummary';
import FoodSummary from '../components/FoodSummary';
import MeasurementsSummary from '../components/MeasurementsSummary';
import RoutinesCard from '../components/RoutinesCard';
import { useRoutinesForDay } from '../hooks/useRoutines';
import { useBloodPressureRange } from '../hooks/useBloodPressure';
import { useRefetchOnFocus } from '../hooks/useRefetchOnFocus';
import ServingAdjustSheet, {
  type ServingAdjustSheetRef,
} from '../components/ServingAdjustSheet';
import { BedTimeCard, NapsCard, WakeUpCard } from '../components/SleepCards';
import StatusView from '../components/StatusView';
import { ServerStatusView } from '../components/ServerGate';
import OfflineBanner from '../components/OfflineBanner';
import Toast from 'react-native-toast-message';
import { useOfflineDiaryDay } from '../hooks/useOfflineDiaryDay';
import { useDiaryEntrySelection } from '../hooks/useDiaryEntrySelection';
import { mergeWaitingFood, mergeWaitingWorkouts } from '../offline/diaryDay';
import Button from '../components/ui/Button';
import {
  useCustomNutrients,
  useDailySummary,
  useFamilyUsers,
  useMealTypes,
  useNutrientDisplayPreferences,
  useServerConnection,
} from '../hooks';
import TimeOffCard from '../components/timeOff/TimeOffCard';
import { useIsDayOff, useTrainingBreaks } from '../hooks/useTrainingBreaks';
import { useRunProgram } from '../services/runProgramService';
import RunProgramBanner from '../components/recording/RunProgramBanner';
import RunWindowCard from '../components/recording/RunWindowCard';
import RunEffortPrompt from '../components/recording/RunEffortPrompt';
import ProgramRetestPrompt from '../components/recording/ProgramRetestPrompt';
import { useActiveWorkoutPlans } from '../hooks/useActiveWorkoutPlan';
import { useStartPlanAssignment } from '../hooks/useStartPlanAssignment';
import type {
  WorkoutPlanAssignment,
  WorkoutPlanTemplate,
} from '../types/workoutPlans';
import { useMobileFeatures } from '../hooks/useMobileFeatures';
import {
  useCheckInPhotoDates,
  useCheckInPhotosByDate,
} from '../hooks/useCheckInPhotos';
import { useCustomMeasurementsByDate } from '../hooks/useCustomMeasurements';
import { useExerciseImageSource } from '../hooks/useExerciseImageSource';
import { useDateColumnCollapsed } from '../hooks/useDateColumnCollapsed';
import { crossfadeHeaderColumn } from '../../modules/side-bar-metrics';
import { useHeaderActionColors } from '../hooks/useHeaderActionColors';
import { useMeasurements } from '../hooks/useMeasurements';
import { usePreferences } from '../hooks/usePreferences';
import { useSleepDay } from '../hooks/useSleepDay';
import { useNativeIOSTabsActive } from '../services/nativeTabBarPreference';
import { useVerticalBar } from '../hooks/useVerticalBar';
import { useActiveWorkoutStore } from '../stores/activeWorkoutStore';
import { useDiaryDateStore, type DiarySection } from '../stores/diaryDateStore';
import type { FoodEntry } from '../types/foodEntries';
import type { RootStackParamList, TabParamList } from '../types/navigation';
import { isManualSource } from '../utils/customMeasurementsForm';
import {
  formatDateLabel,
  getDateRelationToToday,
  toLocalDateString,
} from '../utils/dateUtils';
import { cardioSessionFromDiaryEntry } from '../utils/cardioSession';
import {
  getHistoricalMealTypeLabel,
  getMealTypeDisplayLabel,
} from '../utils/mealNutrition';
import { normalizeWeightUnit } from '../utils/workoutSession';
import { setNativeHeaderDatePickerOptions } from '../utils/nativeHeaderDatePicker';
import {
  createNativeHeaderIconButtonItem,
  setNativeHeaderItems,
  type NativeHeaderNavigation,
} from '../utils/nativeHeaderItems';

type DiaryScreenProps = CompositeScreenProps<
  BottomTabScreenProps<TabParamList, 'Diary'>,
  NativeStackScreenProps<RootStackParamList>
>;

const DiaryScreen: React.FC<DiaryScreenProps> = ({ navigation }) => {
  const { t, i18n: translationI18n } = useTranslation();
  const dateLocale = translationI18n.language.startsWith('pl')
    ? 'pl-PL'
    : 'en-US';
  const insets = useSafeAreaInsets();
  const verticalBar = useVerticalBar();
  // A live activity lengthens the status cluster in a side-bar pose and can
  // push the date buttons onto the Add button; then only the calendar stays.
  const dateColumnCollapsed = useDateColumnCollapsed(verticalBar);
  const lastDateCollapsedRef = useRef<boolean | null>(null);
  const {
    isConnected,
    isLoading: isConnectionLoading,
    status: connectionStatus,
    refetch: recheckConnection,
  } = useServerConnection();
  // Set up but not answering: the diary then shows the day's workouts from
  // this phone (#1983) instead of the blocking message.
  const isOffline = !isConnectionLoading && connectionStatus === 'unreachable';
  const { data: familyUsers = [] } = useFamilyUsers({ enabled: isConnected });
  const hasFamilyDiaries = isConnected && familyUsers.length > 0;
  const selectedDate = useDiaryDateStore((s) => s.selectedDate);
  const offlineDay = useOfflineDiaryDay(selectedDate);
  const waitingSessionIds = useMemo(
    () => new Set(offlineDay.waiting.map((session) => session.id)),
    [offlineDay.waiting]
  );
  const setSelectedDate = useDiaryDateStore((s) => s.setSelectedDate);
  const goToPreviousDay = useDiaryDateStore((s) => s.goToPreviousDay);
  const goToNextDay = useDiaryDateStore((s) => s.goToNextDay);
  const goToToday = useDiaryDateStore((s) => s.goToToday);
  const syncTodayRollover = useDiaryDateStore((s) => s.syncTodayRollover);
  const scrollViewRef = useRef<ScrollViewInstance>(null);
  const sectionRequest = useDiaryDateStore((state) => state.sectionRequest);
  const calendarRef = useRef<CalendarSheetRef>(null);
  const servingSheetRef = useRef<ServingAdjustSheetRef>(null);

  useFocusEffect(
    useCallback(() => {
      syncTodayRollover();
    }, [syncTodayRollover])
  );

  // Re-tapping the active Diary tab acts as a quick return to today's
  // entries and the top of the screen.
  useEffect(() => {
    return navigation.addListener('tabPress', () => {
      if (navigation.isFocused()) {
        goToToday();
        scrollViewRef.current?.scrollTo({ y: 0, animated: true });
      }
    });
  }, [navigation, goToToday]);

  useEffect(() => {
    navigation.setParams({ selectedDate });
  }, [navigation, selectedDate]);

  // Keep the toast editor available when changing days replaces the meal list.
  const [editingCopy, setEditingCopy] = useState(false);
  const yesterdayChoice = useCopyTime('yesterday');

  // The photo-day markers are fetched on first calendar open rather than at
  // mount: a user who never opens the picker should not pay a request for it.
  const [calendarOpened, setCalendarOpened] = useState(false);
  const { dates: photoDates } = useCheckInPhotoDates(calendarOpened);
  // Owned here rather than inside CheckInPhotosSummary: the empty-day predicate
  // below needs the same answer, and one subscription keeps refetch-on-focus
  // from firing twice for one query.
  const { photos: dayPhotos, isLoading: isPhotosLoading } =
    useCheckInPhotosByDate(selectedDate);
  const openCalendar = useCallback(() => {
    setCalendarOpened(true);
    calendarRef.current?.present();
  }, []);
  const openFamilyDiaries = useCallback(
    () => navigation.navigate('FamilyMembers'),
    [navigation]
  );
  const familyDiariesAccessibilityLabel = t('familyDiary.openFamilyDiaries', {
    defaultValue: 'Open family diaries',
  });
  const accentColor = useCSSVariable('--color-accent-primary') as string;
  const datePastColor =
    (useCSSVariable('--color-date-past') as string) || '#f97316';
  const dateFutureColor =
    (useCSSVariable('--color-date-future') as string) || '#0ea5e9';
  const usesNativeTabs = useNativeIOSTabsActive();
  const { defaultColor: nativeHeaderActionColor } = useHeaderActionColors();

  const { summary, isLoading, isError, refetch } = useDailySummary({
    date: selectedDate,
    // With the server away the day's totals come from the phone's copy plus
    // what is waiting to upload.
    enabled: isConnected || isOffline,
  });
  const destinationSheetRef = useRef<CopyMealSheetRef>(null);
  const timeSheetRef = useRef<TimeSheetRef>(null);
  const diarySelection = useDiaryEntrySelection({
    date: selectedDate,
    entries: summary?.foodEntries ?? [],
    enabled: isConnected,
    destinationSheetRef,
    timeSheetRef,
  });
  const { cancelSelection, isPending, isSelecting, selectedCount } =
    diarySelection;
  const selectionActions = useRef(diarySelection);
  useLayoutEffect(() => {
    selectionActions.current = diarySelection;
  }, [diarySelection]);
  useEffect(
    () =>
      navigation.addListener('blur', () => {
        cancelSelection();
        useDiaryDateStore.getState().clearSectionRequest();
      }),
    [navigation, cancelSelection]
  );

  const syncNativeHeader = useCallback(() => {
    if (!usesNativeTabs) return;
    const headerNavigation = navigation as unknown as NativeHeaderNavigation;
    if (isSelecting) {
      const selection = createDiaryEntrySelectionHeader(t, {
        selectedCount,
        isPending,
        cancelSelection: () => selectionActions.current.cancelSelection(),
        confirmDelete: () => selectionActions.current.confirmDelete(),
        openMove: () => selectionActions.current.openMove(),
        openCopy: () => selectionActions.current.openCopy(),
        openSetTime: () => selectionActions.current.openSetTime(),
      });
      setNativeHeaderItems(headerNavigation, {
        title: selection.title,
        headerLargeTitleEnabled: false,
        leftItems: [
          createNativeHeaderIconButtonItem({
            ...selection.left,
            sfSymbol: 'xmark',
            tintColor: nativeHeaderActionColor,
          }),
        ],
        rightItems: selection.right.map((action) =>
          createNativeHeaderIconButtonItem({
            ...action,
            tintColor: nativeHeaderActionColor,
          })
        ),
      });
      return;
    }

    const headerPresentation = {
      title: t('navigation.diary', { defaultValue: 'Diary' }),
      headerLargeTitleEnabled: true,
    };
    // Beside a vertical bar, wait for the first measurement before adding date
    // buttons. Restore the title and clear any selection actions immediately.
    if (dateColumnCollapsed === null) {
      setNativeHeaderItems(headerNavigation, headerPresentation);
      return;
    }
    // The system swaps native bar items with no animation: when the group
    // changes under an already-visible pill, dissolve it instead of popping.
    // Only on the screen being looked at: the screen under a pushed one still
    // follows the live activity (so its buttons are right on return), and the
    // column on show then belongs to the screen on top.
    if (
      lastDateCollapsedRef.current !== null &&
      lastDateCollapsedRef.current !== dateColumnCollapsed &&
      navigation.isFocused()
    ) {
      crossfadeHeaderColumn();
    }
    lastDateCollapsedRef.current = dateColumnCollapsed;

    const relation = getDateRelationToToday(selectedDate);
    const dateTintColor =
      relation === 'past'
        ? datePastColor
        : relation === 'future'
          ? dateFutureColor
          : nativeHeaderActionColor;

    setNativeHeaderDatePickerOptions(headerNavigation, {
      selectedDate,
      onPreviousDate: goToPreviousDay,
      onDatePress: openCalendar,
      onNextDate: goToNextDay,
      tintColor: nativeHeaderActionColor,
      dateTintColor,
      compactCalendarButton: verticalBar,
      collapseToCalendar: dateColumnCollapsed ?? false,
      accessibilityLabel: t('diary.chooseDate', {
        defaultValue: 'Choose diary date',
      }),
      previousDayLabel: t('common.previousDay', {
        defaultValue: ': previous day',
      }),
      nextDayLabel: t('common.nextDay', { defaultValue: ': next day' }),
      dateLabel: `${formatDateLabel(selectedDate, t, dateLocale)} ▾`,
      t,
      locale: dateLocale,
      headerPresentation,
      leadingAction: hasFamilyDiaries
        ? {
            sfSymbol: 'person.2.fill',
            onPress: openFamilyDiaries,
            accessibilityLabel: familyDiariesAccessibilityLabel,
            identifier: 'family-diaries',
          }
        : undefined,
    });
  }, [
    dateFutureColor,
    dateLocale,
    datePastColor,
    familyDiariesAccessibilityLabel,
    goToNextDay,
    goToPreviousDay,
    hasFamilyDiaries,
    isPending,
    isSelecting,
    nativeHeaderActionColor,
    navigation,
    openCalendar,
    openFamilyDiaries,
    selectedCount,
    selectedDate,
    t,
    usesNativeTabs,
    verticalBar,
    dateColumnCollapsed,
  ]);

  useLayoutEffect(() => {
    syncNativeHeader();
  }, [syncNativeHeader]);

  useFocusEffect(
    useCallback(() => {
      syncNativeHeader();
    }, [syncNativeHeader])
  );

  const swipeGesture = useMemo(
    () =>
      Gesture.Race(
        Gesture.Fling()
          .direction(Directions.RIGHT)
          .onEnd(goToPreviousDay)
          .runOnJS(true),
        Gesture.Fling()
          .direction(Directions.LEFT)
          .onEnd(goToNextDay)
          .runOnJS(true)
      ),
    [goToPreviousDay, goToNextDay]
  );

  const handleCalendarSelect = useCallback(
    (date: string) => setSelectedDate(date),
    [setSelectedDate]
  );
  const { mealTypes, allMealTypes } = useMealTypes();
  const openMealTypeDetail = useCallback(
    (mealTypeId: string | null, mealTypeName: string, entries: FoodEntry[]) => {
      // Resolve the label from the canonical definition (ownership-aware); for
      // a deleted/hidden type fall back to the literal historical name.
      const definition = mealTypes.find((mt) => mt.id === mealTypeId) ?? null;
      const mealLabel = definition
        ? getMealTypeDisplayLabel(definition, t)
        : getHistoricalMealTypeLabel(mealTypeName, t);
      navigation.navigate('MealTypeDetail', {
        date: selectedDate,
        mealTypeId: mealTypeId ?? undefined,
        mealType: mealTypeName,
        mealLabel,
      });
    },
    [navigation, selectedDate, mealTypes, t]
  );

  const { preferences } = usePreferences();
  const weightUnit = normalizeWeightUnit(preferences?.default_weight_unit);
  const distanceUnit =
    (preferences?.default_distance_unit as 'km' | 'miles') ?? 'km';
  const weightMode = preferences?.default_weight_unit ?? 'kg';
  const bodyUnit: 'cm' | 'inches' =
    preferences?.default_measurement_unit === 'inches' ? 'inches' : 'cm';
  const heightMode = preferences?.default_measurement_unit ?? 'cm';
  const { getImageSource } = useExerciseImageSource();

  const { measurements, refetch: refetchMeasurements } = useMeasurements({
    date: selectedDate,
    enabled: isConnected,
  });
  const { hiddenCustomCategories, isEnabled: isFeatureOn } =
    useMobileFeatures();
  const { data: customMeasurements, refetch: refetchCustomMeasurements } =
    useCustomMeasurementsByDate(selectedDate, { enabled: isConnected });
  const {
    readings: bloodPressureReadingsRaw,
    isLoading: isBloodPressureLoading,
    refetch: refetchBloodPressure,
  } = useBloodPressureRange(selectedDate, selectedDate, {
    enabled: isConnected && isFeatureOn('bloodPressure'),
  });
  useRefetchOnFocus(
    refetchBloodPressure,
    isConnected && isFeatureOn('bloodPressure')
  );
  // The feature switch hides UI only, but a day's readings can still sit in
  // the query cache from before it was turned off; gate the value itself so
  // a stale cache entry cannot show the tile while the feature is off.
  const bloodPressureReadingsForDay = useMemo(
    () => (isFeatureOn('bloodPressure') ? bloodPressureReadingsRaw : []),
    [isFeatureOn, bloodPressureReadingsRaw]
  );
  const { data: routinesData, refetch: refetchRoutines } = useRoutinesForDay(
    selectedDate,
    isConnected && isFeatureOn('routines')
  );
  // A turned-off feature keeps its cached list; hidden routines must not keep
  // an otherwise empty day from showing as empty.
  const hasRoutinesForDay =
    isFeatureOn('routines') && (routinesData?.routines ?? []).length > 0;
  const { customNutrients, refetch: refetchCustomNutrients } =
    useCustomNutrients({ enabled: isConnected });
  const { preferences: nutrientPrefs, refetch: refetchNutrientPrefs } =
    useNutrientDisplayPreferences({ enabled: isConnected });

  const {
    wakeUp,
    naps,
    bedTime,
    isLoading: isSleepLoading,
    refetch: refetchSleep,
  } = useSleepDay(selectedDate, { enabled: isConnected });

  const diaryNutrientRow = nutrientPrefs.find(
    (p) => p.view_group === 'diary' && p.platform === 'mobile'
  );
  const customNutrientKeys = (diaryNutrientRow?.visible_nutrients ?? []).slice(
    0,
    4
  );
  // Manual-only custom entries for the Diary tiles: health-synced entries are
  // filtered here (before presentation) so MeasurementsSummary never receives
  // them; the component itself re-filters defensively too. Entries of a
  // feature turned off on purpose (the reproductive categories while cycle is
  // off in Settings → Features) are left out as well, and so is a manual row
  // of a raw data series category (#3848), which MeasurementsSummary never
  // shows, so a day holding only such a row still reads as empty.
  const manualCustomMeasurements = useMemo(
    () =>
      (customMeasurements ?? []).filter(
        (e) =>
          isManualSource(e.source) &&
          !hiddenCustomCategories.has(e.custom_categories?.name ?? '') &&
          !isRawSeriesCategory(e.custom_categories)
      ),
    [customMeasurements, hiddenCustomCategories]
  );

  const hasAnyMeasurement = useMemo(() => {
    if (bloodPressureReadingsForDay.length > 0) return true;
    // Only MANUAL custom entries make the Measurements section meaningful — a
    // user with pages of health-synced custom entries should not see the
    // section flash on their behalf.
    if (manualCustomMeasurements.length > 0) return true;
    if (!measurements) return false;
    return (
      measurements.weight != null ||
      measurements.body_fat_percentage != null ||
      measurements.muscle_mass_kg != null ||
      measurements.bone_mass_kg != null ||
      measurements.body_water_percentage != null ||
      measurements.bmr != null ||
      measurements.height != null ||
      measurements.neck != null ||
      measurements.waist != null ||
      measurements.hips != null ||
      measurements.steps != null
    );
  }, [measurements, manualCustomMeasurements, bloodPressureReadingsForDay]);

  const { plans: activePlans } = useActiveWorkoutPlans(selectedDate);
  const { data: timeOff, refetch: refetchTimeOff } = useTrainingBreaks();
  // The loaded day goes stale overnight; showing a later day means it is old.
  useEffect(() => {
    if (timeOff && selectedDate > timeOff.today) void refetchTimeOff();
  }, [timeOff, selectedDate, refetchTimeOff]);
  const { enabled: followsProgram } = useRunProgram();
  // Nothing planned is due on a day off.
  const dayOff = useIsDayOff(selectedDate);
  // Its line has buttons, so a day with nothing logged still shows it.
  const timeOffAsks =
    timeOff !== undefined &&
    selectedDate === timeOff.today &&
    (timeOff.status.phase !== 'none' ||
      followsProgram ||
      activePlans.length > 0);

  const startPlanAssignment = useStartPlanAssignment(navigation);
  const handleStartPlanAssignment = useCallback(
    (
      plan: WorkoutPlanTemplate,
      assignment: WorkoutPlanAssignment,
      acceptedChanges: SessionAdjustmentChange[]
    ) => startPlanAssignment(plan, assignment, undefined, acceptedChanges),
    [startPlanAssignment]
  );

  const [refreshing, setRefreshing] = useState(false);
  const [headerHeight, setHeaderHeight] = useState(
    DEFAULT_HIDEABLE_HEADER_HEIGHT
  );
  const showHideableHeader =
    !usesNativeTabs &&
    !isSelecting &&
    !isConnectionLoading &&
    (isConnected || isOffline);
  const topHeaderOffset = showHideableHeader ? headerHeight : 0;
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding();
  const onTabBarScroll = useHideTabBarOnScroll(topHeaderOffset);
  const onRefresh = useCallback(async () => {
    if (!isConnected) return;
    setRefreshing(true);
    // Error-isolated refresh: one failing query must not prevent the others
    // from completing nor produce an unhandled rejection. The spinner is torn
    // down in `finally` regardless of individual query outcomes.
    try {
      await Promise.allSettled([
        refetch(),
        refetchMeasurements(),
        refetchCustomMeasurements(),
        refetchBloodPressure(),
        refetchRoutines(),
        refetchCustomNutrients(),
        refetchNutrientPrefs(),
        refetchSleep(),
      ]);
    } finally {
      setRefreshing(false);
    }
  }, [
    isConnected,
    refetch,
    refetchMeasurements,
    refetchCustomMeasurements,
    refetchBloodPressure,
    refetchRoutines,
    refetchCustomNutrients,
    refetchNutrientPrefs,
    refetchSleep,
  ]);

  const isRefreshing = refreshing;

  const isDayEmpty = useMemo(() => {
    return (
      !isSleepLoading &&
      wakeUp === null &&
      summary?.foodEntries.length === 0 &&
      !hasSupplementNutrition(summary?.supplementTotals) && //A logged supplement is something the user recorded for this day, so the day is not empty even with no food, exercise or measurement.
      summary?.exerciseEntries.length === 0 &&
      // A workout waiting to upload is on the day too (#1983), whether or
      // not the server has it yet.
      offlineDay.waiting.length === 0 &&
      !isBloodPressureLoading &&
      !hasAnyMeasurement &&
      // A progress photo is something the user recorded for this day, so it
      // defeats the empty state exactly as a logged supplement does. Gated on
      // the load like sleep above: ungated, a day with photos flashes the empty
      // illustration until they arrive.
      !isPhotosLoading &&
      dayPhotos.length === 0 &&
      naps.length === 0 &&
      bedTime === null &&
      !hasRoutinesForDay &&
      !timeOffAsks &&
      !activePlans.some((plan) => plan.next_assignment)
    );
  }, [
    isSleepLoading,
    wakeUp,
    summary,
    offlineDay.waiting,
    isBloodPressureLoading,
    hasAnyMeasurement,
    isPhotosLoading,
    dayPhotos,
    naps,
    bedTime,
    hasRoutinesForDay,
    timeOffAsks,
    activePlans,
  ]);

  const openWorkout = (
    session: ExerciseSessionResponse,
    recording?: ExerciseSessionResponse
  ) => {
    if (session.type === 'preset') {
      // The live workout's surface is the active screen; detail is
      // for reviewing past or planned sessions.
      if (useActiveWorkoutStore.getState().sessionId === session.id) {
        navigation.navigate('ActiveWorkout');
        return;
      }
      navigation.navigate('WorkoutDetail', { session });
    } else {
      // A run saved on the phone is not on the server yet, so its details
      // (route, laps, records) are not there to open.
      if (waitingSessionIds.has(session.id)) {
        Toast.show({
          type: 'info',
          text1: t('offline.runWaitingTitle', {
            defaultValue: 'Waiting to upload',
          }),
          text2: t('offline.runWaitingHint', {
            defaultValue: 'Its details are there once it has uploaded.',
          }),
        });
        return;
      }
      // A linked workout shows the map and charts of the copy that recorded
      // them; Edit still opens the copy the row stands for.
      if (
        recording?.type === 'individual' &&
        // Not for a logged strength exercise, which opens with its sets.
        cardioSessionFromDiaryEntry(session, distanceUnit, {
          allowInApp: true,
        }) &&
        ((recording.distance ?? 0) > 0 || recording.avg_heart_rate != null)
      ) {
        const recorded = cardioSessionFromDiaryEntry(recording, distanceUnit, {
          allowInApp: true,
        });
        if (recorded) {
          navigation.navigate('CardioSession', {
            session: recorded,
            distanceUnit,
            diaryEntry: session,
          });
          return;
        }
      }
      const synced = cardioSessionFromDiaryEntry(session, distanceUnit);
      if (synced) {
        navigation.navigate('CardioSession', {
          session: synced,
          distanceUnit,
        });
        return;
      }
      // A run, walk or ride logged in the app (a GPS recording
      // or a watch run is saved as an in-app entry) opens the
      // stats screen too, with an Edit button that hands over to
      // the activity editor. Anything without a distance or heart
      // rate has nothing for that screen to show.
      const inApp =
        (session.distance ?? 0) > 0 || session.avg_heart_rate != null
          ? cardioSessionFromDiaryEntry(session, distanceUnit, {
              allowInApp: true,
            })
          : null;
      if (!inApp) {
        navigation.navigate('ActivityDetail', { session });
        return;
      }
      navigation.navigate('CardioSession', {
        session: inApp,
        distanceUnit,
        diaryEntry: session,
      });
    }
  };

  const renderFoodSection = (entries: FoodEntry[], offline = false) => {
    const foodProps = {
      foodEntries: entries,
      mealTypes,
      allMealTypes,
      goals: summary?.goals,
      calorieGoal: summary?.calorieGoal,
      onAddFood: () =>
        navigation.navigate('FoodSearch', { date: selectedDate }),
      onAdjustServing: (entry: FoodEntry) =>
        servingSheetRef.current?.present(entry),
      onPressMealType:
        offline || diarySelection.isSelecting ? undefined : openMealTypeDetail,
      getRowSelection: offline ? undefined : diarySelection.rowSelection,
    };
    if (!mealTypes.length) return <FoodSummary {...foodProps} />;
    // Keep the pressed row mounted through the long-press release. Replacing
    // its parent here can swallow the first tap in selection mode on Android.
    return (
      <DiaryMealSections
        key={selectedDate}
        selecting={diarySelection.isSelecting}
        onEditPreference={() => setEditingCopy(true)}
        {...foodProps}
        date={selectedDate}
        offline={offline}
        onSearch={(mealTypeId) =>
          navigation.navigate('FoodSearch', { date: selectedDate, mealTypeId })
        }
      />
    );
  };

  const hasOfflineMeals =
    summary != null ||
    offlineDay.savedFood != null ||
    (offlineDay.waitingFood?.length ?? 0) > 0;
  const hasOfflineExercise =
    hasOfflineMeals ||
    offlineDay.saved != null ||
    offlineDay.waiting.length > 0;
  const sectionLayoutReady = isOffline
    ? !offlineDay.isLoading && !isLoading
    : !isLoading && !isConnectionLoading && !isSleepLoading;
  const sectionLayoutKey = `${selectedDate}-${isOffline ? 'offline' : 'online'}-${sectionLayoutReady}`;
  const sectionPositions = useRef<
    Partial<Record<DiarySection, { key: string; y: number }>>
  >({});
  const scrollToSection = useCallback(() => {
    if (
      !navigation.isFocused() ||
      !sectionLayoutReady ||
      sectionRequest?.date !== selectedDate ||
      useDiaryDateStore.getState().sectionRequest !== sectionRequest
    )
      return;
    if (
      isOffline &&
      (sectionRequest.section === 'sleep' ||
        (sectionRequest.section === 'meals' && !hasOfflineMeals) ||
        (sectionRequest.section === 'exercise' && !hasOfflineExercise))
    ) {
      useDiaryDateStore.getState().clearSectionRequest();
      return;
    }
    const position = sectionPositions.current[sectionRequest.section];
    if (position?.key !== sectionLayoutKey || !scrollViewRef.current) return;
    scrollViewRef.current.scrollTo({ y: position.y, animated: true });
    useDiaryDateStore.getState().clearSectionRequest();
  }, [
    navigation,
    sectionLayoutReady,
    sectionRequest,
    selectedDate,
    isOffline,
    hasOfflineMeals,
    hasOfflineExercise,
    sectionLayoutKey,
  ]);
  useFocusEffect(scrollToSection);
  // Mount fresh anchors once the data above them has finished loading.
  const sectionAnchor = (section: DiarySection) => (
    <View
      key={`${section}-${sectionLayoutKey}`}
      collapsable={false}
      onLayout={({ nativeEvent }) => {
        sectionPositions.current[section] = {
          key: sectionLayoutKey,
          y: nativeEvent.layout.y,
        };
        scrollToSection();
      }}
    />
  );

  const renderOfflineDay = () => {
    const sessions = mergeWaitingWorkouts(
      offlineDay.saved ?? [],
      offlineDay.waiting,
      offlineDay.deleted
    );
    const waitingFood = offlineDay.waitingFood ?? [];
    // The day's summary from the phone already has the waiting entries in it.
    const offlineFood = summary
      ? summary.foodEntries
      : mergeWaitingFood(
          offlineDay.savedFood ?? [],
          waitingFood,
          offlineDay.deletedFood ?? [],
          offlineDay.updatedFood ?? {},
          offlineDay.deletedFoodMeals ?? []
        );
    return (
      <ScrollView
        ref={scrollViewRef}
        className="flex-1 bg-background"
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop:
            (usesNativeTabs && verticalBar ? 12 : 8) + topHeaderOffset,
          paddingBottom: 80 + activeWorkoutBarPadding,
        }}
        contentInsetAdjustmentBehavior={usesNativeTabs ? 'automatic' : 'never'}
        automaticallyAdjustsScrollIndicatorInsets={usesNativeTabs}
        onScroll={onTabBarScroll}
        scrollEventThrottle={16}
        refreshControl={
          <RefreshControl
            refreshing={false}
            onRefresh={() => void recheckConnection()}
            progressViewOffset={topHeaderOffset}
            tintColor={accentColor}
          />
        }
      >
        <OfflineBanner />
        <Text
          testID="diary-offline-note"
          className="text-sm text-text-secondary my-3"
        >
          {t('offline.diaryNote', {
            defaultValue:
              'Food, workouts and runs from the last week are available offline. Medications, mood, measurements and symptoms can be logged from the + button and the Dashboard. Sleep and the other entries need a connection.',
          })}
        </Text>
        {summary ? (
          <DiaryCalorieMacroSummary
            summary={summary}
            showNetCarbs={
              preferences?.show_net_carbs === true ||
              preferences?.carb_display_basis === 'excluding_fiber'
            }
            customNutrientKeys={customNutrientKeys}
            customNutrients={customNutrients}
          />
        ) : null}
        {hasOfflineMeals && sectionAnchor('meals')}
        {hasOfflineMeals ? renderFoodSection(offlineFood, true) : null}
        {hasOfflineExercise && sectionAnchor('exercise')}
        {!hasOfflineExercise ? (
          <StatusView
            inline
            icon="cloud-offline"
            iconTone="muted"
            title={t('offline.diaryNothingSaved', {
              defaultValue: 'Nothing saved for this day',
            })}
          />
        ) : (
          <ExerciseSummary
            exerciseEntries={sessions}
            waitingSessionIds={waitingSessionIds}
            entryDate={selectedDate}
            getImageSource={getImageSource}
            weightUnit={weightUnit}
            distanceUnit={distanceUnit}
            onAddExercise={() =>
              addSheetRef.current?.present({ initialMenu: 'exercise' })
            }
            dayOff={dayOff}
            onPressPlanAssignment={handleStartPlanAssignment}
            onPressWorkout={openWorkout}
          />
        )}
        <ShareRow
          request={{ kind: 'day', date: selectedDate }}
          label={t('share.shareDay', { defaultValue: 'Share this day' })}
        />
      </ScrollView>
    );
  };

  useHideNativeHeaderOnScroll({
    active: usesNativeTabs && !verticalBar,
    enabled: !isSelecting,
    view: `${selectedDate}|${connectionStatus}`,
  });
  useShowTabBarOnChange(`${selectedDate}|${connectionStatus}|${isSelecting}`);

  const renderContent = () => {
    if (isOffline) return renderOfflineDay();
    if (!isConnectionLoading && !isConnected) {
      return <ServerStatusView />;
    }

    // Sleep is deliberately not part of this gate: the cards render nothing until their
    // entries arrive, so a slow `/api/sleep` fills them in late instead of holding the
    // food and exercise that already loaded behind "Loading diary...".
    if (isLoading || isConnectionLoading) {
      return (
        <View
          className="flex-1"
          style={topHeaderOffset ? { paddingTop: topHeaderOffset } : undefined}
        >
          <StatusView
            loading
            title={t('diary.loading', { defaultValue: 'Loading diary...' })}
          />
        </View>
      );
    }

    if (isError) {
      return (
        <View
          className="flex-1"
          style={topHeaderOffset ? { paddingTop: topHeaderOffset } : undefined}
        >
          <StatusView
            icon="alert-circle"
            iconTone="danger"
            iconSize={64}
            title={t('diary.loadFailed', {
              defaultValue: 'Failed to load diary',
            })}
            subtitle={t('diary.checkConnection', {
              defaultValue: 'Please check your connection and try again.',
            })}
            action={{
              label: t('diary.retry', { defaultValue: 'Retry' }),
              onPress: () => refetch(),
              variant: 'primary',
            }}
          />
        </View>
      );
    }

    if (!summary) {
      return null;
    }

    return (
      <ScrollView
        ref={scrollViewRef}
        className="flex-1 bg-background"
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingHorizontal: 16,
          // Beside a vertical bar the gap under the large title is 12 pt, the
          // same as Dashboard, Library and Settings.
          paddingTop:
            (usesNativeTabs && verticalBar ? 12 : 8) + topHeaderOffset,
          paddingBottom: 80 + activeWorkoutBarPadding,
        }}
        showsVerticalScrollIndicator={false}
        onScroll={onTabBarScroll}
        scrollEventThrottle={16}
        contentInsetAdjustmentBehavior={usesNativeTabs ? 'automatic' : 'never'}
        automaticallyAdjustsScrollIndicatorInsets={usesNativeTabs}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={onRefresh}
            progressViewOffset={topHeaderOffset}
            tintColor={accentColor}
          />
        }
      >
        {(summary.foodEntries.length > 0 ||
          hasSupplementNutrition(summary.supplementTotals) ||
          summary.exerciseEntries.length > 0 ||
          summary.calorieGoal > 0) && (
          <DiaryCalorieMacroSummary
            summary={summary}
            showNetCarbs={
              preferences?.show_net_carbs === true ||
              preferences?.carb_display_basis === 'excluding_fiber'
            }
            customNutrientKeys={customNutrientKeys}
            customNutrients={customNutrients}
          />
        )}
        {summary.weeklyCalorieBudget && (
          <WeeklyCalorieBudgetCard
            budget={summary.weeklyCalorieBudget}
            eatenToday={summary.calorieBalance.eaten}
          />
        )}
        {sectionAnchor('sleep')}
        {!isDayEmpty && (
          <WakeUpCard
            entry={wakeUp}
            day={selectedDate}
            navigation={navigation}
          />
        )}
        {sectionAnchor('meals')}
        {/* Keep the meal section mounted when the first copy fills an empty
            day. Its success toast can still open the preference dialog. */}
        {isDayEmpty && mealTypes.length === 0 ? (
          <>
            <EmptyDayIllustration />
            <Button
              variant="primary"
              className="px-6 mt-4 self-center"
              onPress={() =>
                navigation.navigate('FoodSearch', { date: selectedDate })
              }
            >
              {t('diary.addFood', { defaultValue: 'Add Food' })}
            </Button>
          </>
        ) : (
          renderFoodSection(summary.foodEntries)
        )}
        {/* A morning with nothing logged yet is when the best time to run
            matters most, and the exercise section is left out then. */}
        {isDayEmpty && selectedDate === toLocalDateString(new Date()) ? (
          <RunWindowCard className="mt-2" />
        ) : null}
        {sectionAnchor('exercise')}
        {!isDayEmpty && (
          <>
            <ExerciseSummary
              exerciseEntries={mergeWaitingWorkouts(
                summary.exerciseEntries,
                offlineDay.waiting,
                offlineDay.deleted
              )}
              waitingSessionIds={waitingSessionIds}
              entryDate={selectedDate}
              getImageSource={getImageSource}
              weightUnit={weightUnit}
              distanceUnit={distanceUnit}
              onAddExercise={() =>
                addSheetRef.current?.present({ initialMenu: 'exercise' })
              }
              programBanner={
                <>
                  {selectedDate === timeOff?.today ? (
                    <TimeOffCard
                      variant="diary"
                      offerStart={followsProgram || activePlans.length > 0}
                    />
                  ) : null}
                  <RunEffortPrompt
                    date={selectedDate}
                    today={toLocalDateString(new Date())}
                  />
                  <ProgramRetestPrompt
                    date={selectedDate}
                    today={toLocalDateString(new Date())}
                    onRetest={() => navigation.navigate('FitnessTest')}
                  />
                  <RunProgramBanner
                    date={selectedDate}
                    exerciseEntries={summary.exerciseEntries}
                    onStart={() =>
                      navigation.navigate('RecordActivity', {
                        programWorkout: true,
                      })
                    }
                  />
                  {selectedDate === toLocalDateString(new Date()) ? (
                    <RunWindowCard className="mb-2" />
                  ) : null}
                </>
              }
              dayOff={dayOff}
              onPressPlanAssignment={handleStartPlanAssignment}
              onPressWorkout={openWorkout}
            />
            <NapsCard naps={naps} day={selectedDate} navigation={navigation} />
            <BedTimeCard
              entry={bedTime}
              day={selectedDate}
              navigation={navigation}
            />
            <RoutinesCard
              variant="section"
              selectedDate={selectedDate}
              onEdit={() => navigation.navigate('CustomCategories')}
            />
            <MeasurementsSummary
              measurements={measurements}
              customMeasurements={manualCustomMeasurements}
              bloodPressureReadings={bloodPressureReadingsForDay}
              weightMode={weightMode}
              energyUnit={normalizeEnergyUnit(preferences?.energy_unit)}
              bodyUnit={bodyUnit}
              heightMode={heightMode}
              onPress={() =>
                navigation.navigate('MeasurementsAdd', { date: selectedDate })
              }
              onPressBloodPressure={() => navigation.navigate('BloodPressure')}
            />

            {/* Below the measurements: both are the same check-in, keyed on
                (user_id, entry_date) server-side. */}
            <CheckInPhotosSummary
              date={selectedDate}
              photos={dayPhotos}
              onPress={() =>
                navigation.navigate('ProgressPhotos', { date: selectedDate })
              }
            />
          </>
        )}
        <ShareRow
          request={{ kind: 'day', date: selectedDate }}
          label={t('share.shareDay', { defaultValue: 'Share this day' })}
        />
      </ScrollView>
    );
  };

  const renderedContent = renderContent();
  const preferenceEditor = editingCopy && yesterdayChoice.visible && (
    <YesterdayChoiceModal
      choice={yesterdayChoice}
      onClose={() => setEditingCopy(false)}
    />
  );
  const destinationSheet = (
    <CopyMealSheet
      ref={destinationSheetRef}
      entries={diarySelection.destination}
      isPending={isPending}
    />
  );

  if (usesNativeTabs) {
    return (
      <>
        <GestureDetector gesture={swipeGesture}>
          <View collapsable={false} className="flex-1">
            {renderedContent ?? <View className="flex-1 bg-background" />}
          </View>
        </GestureDetector>
        {destinationSheet}
        {preferenceEditor}
        <TimeSheet
          ref={timeSheetRef}
          value=""
          commitOn="done"
          onSelectTime={(time) => diarySelection.applyTime(time || null)}
        />
        <CalendarSheet
          ref={calendarRef}
          selectedDate={selectedDate}
          onSelectDate={handleCalendarSelect}
          markedDates={photoDates}
        />
        <ServingAdjustSheet
          ref={servingSheetRef}
          onViewEntry={(entry) =>
            navigation.navigate('FoodEntryView', { entry })
          }
        />
      </>
    );
  }

  const content = (
    <>
      {isSelecting ? (
        <DiaryEntrySelectionBar {...diarySelection} />
      ) : !showHideableHeader && !isConnectionLoading ? (
        <View className="px-4 pb-5" style={{ paddingTop: insets.top + 16 }}>
          <Text className="text-2xl font-bold text-text-primary">
            {t('diary.title', { defaultValue: 'Diary' })}
          </Text>
        </View>
      ) : null}
      <HideableHeader
        header={
          showHideableHeader ? (
            <DateNavigator
              skipTopInset
              title={t('diary.title', { defaultValue: 'Diary' })}
              selectedDate={selectedDate}
              onPreviousDay={goToPreviousDay}
              onNextDay={goToNextDay}
              onToday={goToToday}
              onDatePress={openCalendar}
              action={
                hasFamilyDiaries
                  ? {
                      icon: 'people',
                      accessibilityLabel: familyDiariesAccessibilityLabel,
                      onPress: openFamilyDiaries,
                    }
                  : undefined
              }
            />
          ) : null
        }
        onHeightChange={setHeaderHeight}
      >
        {renderedContent}
      </HideableHeader>
      {destinationSheet}
      {preferenceEditor}
      <TimeSheet
        ref={timeSheetRef}
        value=""
        commitOn="done"
        onSelectTime={(time) => diarySelection.applyTime(time || null)}
      />
      <CalendarSheet
        ref={calendarRef}
        selectedDate={selectedDate}
        onSelectDate={handleCalendarSelect}
        markedDates={photoDates}
      />
      <ServingAdjustSheet
        ref={servingSheetRef}
        onViewEntry={(entry) => navigation.navigate('FoodEntryView', { entry })}
      />
    </>
  );

  return (
    <>
      <GestureDetector gesture={swipeGesture}>
        <View className="flex-1 bg-background">{content}</View>
      </GestureDetector>
    </>
  );
};

export default DiaryScreen;
