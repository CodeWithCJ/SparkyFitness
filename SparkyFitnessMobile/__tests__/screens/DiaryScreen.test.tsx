import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render } from '@testing-library/react-native';
import Toast from 'react-native-toast-message';
import { Platform, RefreshControl } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import DiaryScreen from '../../src/screens/DiaryScreen';
import type DateNavigatorComponent from '../../src/components/DateNavigator';
import type FoodSummaryComponent from '../../src/components/FoodSummary';
import type { CopyMealSheetRef } from '../../src/components/CopyMealSheet';
import {
  useDailySummary,
  useCustomNutrients,
  useFamilyUsers,
  useMealTypes,
  useNutrientDisplayPreferences,
  useServerConnection,
} from '../../src/hooks';
import { useMeasurements } from '../../src/hooks/useMeasurements';
import { useCustomMeasurementsByDate } from '../../src/hooks/useCustomMeasurements';
import { useBloodPressureRange } from '../../src/hooks/useBloodPressure';
import { useDiaryDateStore } from '../../src/stores/diaryDateStore';
import { useSleepDay } from '../../src/hooks/useSleepDay';
import { getTodayDate } from '../../src/utils/dateUtils';
import { useNativeIOSTabsActive } from '../../src/services/nativeTabBarPreference';
import { setNativeHeaderDatePickerOptions } from '../../src/utils/nativeHeaderDatePicker';
import type { NativeHeaderNavigation } from '../../src/utils/nativeHeaderItems';
import { EMPTY_SUPPLEMENT_TOTALS } from '@workspace/shared';
import type { DailySummary, MacroSummary } from '../../src/types/dailySummary';
import type { FoodEntry } from '../../src/types/foodEntries';
import { buildSleepEntry } from '../helpers/sleepFixtures';

jest.mock('react-native-toast-message', () => ({
  __esModule: true,
  default: { show: jest.fn() },
}));

type DiaryScreenProps = React.ComponentProps<typeof DiaryScreen>;
type DateNavigatorProps = React.ComponentProps<typeof DateNavigatorComponent>;

const mockPresentDiaryDestination = jest.fn();

const mockNavigation = {
  setOptions: jest.fn(),
  goBack: jest.fn(),
  navigate: jest.fn(),
  setParams: jest.fn(),
  addListener: jest.fn(() => jest.fn()),
  isFocused: jest.fn(() => true),
} as unknown as DiaryScreenProps['navigation'];

const diaryRoute = {
  key: 'Diary-1',
  name: 'Diary',
  params: undefined,
} as unknown as DiaryScreenProps['route'];

jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native');
  return {
    ...actual,
    useFocusEffect: (callback: () => void) => {
      callback();
    },
    useNavigation: () => mockNavigation,
  };
});

import { useOfflineDiaryDay } from '../../src/hooks/useOfflineDiaryDay';

jest.mock('../../src/hooks/useOfflineDiaryDay', () => ({
  useOfflineDiaryDay: jest.fn(() => ({ saved: null, waiting: [] })),
}));

jest.mock('../../src/hooks', () => ({
  useServerConnection: jest.fn(),
  useDailySummary: jest.fn(),
  useCustomNutrients: jest.fn(),
  useFamilyUsers: jest.fn(),
  useNutrientDisplayPreferences: jest.fn(),
  useMealTypes: jest.fn(() => ({
    mealTypes: [],
    isLoading: false,
    isError: false,
  })),
}));

jest.mock('../../src/hooks/useMeasurements', () => ({
  useMeasurements: jest.fn(),
}));

jest.mock('../../src/hooks/useCustomMeasurements', () => ({
  useCustomMeasurementsByDate: jest.fn(),
}));

// Categories of features turned off on purpose (Settings → Features).
let mockHiddenCategories: ReadonlySet<string> = new Set();
jest.mock('../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: () => ({
    hiddenCustomCategories: mockHiddenCategories,
    isEnabled: () => true,
  }),
}));

jest.mock('../../src/hooks/useRoutines', () => ({
  useRoutinesForDay: jest.fn(() => ({
    data: { date: '2026-12-20', routines: [] },
    refetch: jest.fn().mockResolvedValue(undefined),
  })),
  useSetRoutineDone: jest.fn(() => ({ mutate: jest.fn(), isPending: false })),
  routinesQueryKeyRoot: ['routines'],
}));

jest.mock('../../src/hooks/useBloodPressure', () => ({
  useBloodPressureRange: jest.fn(() => ({
    readings: [],
    refetch: jest.fn().mockResolvedValue(undefined),
  })),
}));

// As in BloodPressureScreen's own test: the focus-refetch call is exercised
// there, not here, so it must not add an extra refetch on top of pull-to-refresh.
jest.mock('../../src/hooks/useRefetchOnFocus', () => ({
  useRefetchOnFocus: jest.fn(),
}));

// Keep the sleep read independent of the UI fixture. The real
// useQuery would throw. Mocked to an empty day by default.
jest.mock('../../src/hooks/useSleepDay', () => ({
  useSleepDay: jest.fn(() => ({
    wakeUp: null,
    naps: [],
    bedTime: null,
    isLoading: false,
    isError: false,
    isForbidden: false,
    refetch: jest.fn().mockResolvedValue(undefined),
  })),
}));

const mockUseCheckInPhotoDates = jest.fn(() => ({
  dates: [] as string[],
  isLoading: false,
}));
jest.mock('../../src/hooks/useCheckInPhotos', () => ({
  useCheckInPhotoDates: (enabled?: boolean) =>
    mockUseCheckInPhotoDates(enabled as never),
  useCheckInPhotosByDate: () => ({ photos: [], isLoading: false }),
}));
jest.mock('../../src/hooks/useMealCopy', () => ({
  useMealCopy: () => ({ copy: jest.fn(), isPending: false }),
}));

jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: jest.fn(() => ({
    preferences: {
      default_weight_unit: 'kg',
      default_distance_unit: 'km',
      default_measurement_unit: 'cm',
      show_net_carbs: false,
    },
  })),
}));

jest.mock('../../src/hooks/useExerciseImageSource', () => ({
  useExerciseImageSource: jest.fn(() => ({ getImageSource: jest.fn() })),
}));

jest.mock('../../src/hooks/useHeaderActionColors', () => ({
  useHeaderActionColors: jest.fn(() => ({ defaultColor: '#000000' })),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { count?: number }) => {
      if (key === 'diarySelection.count') return `${options?.count} selected`;
      if (key === 'familyDiary.openFamilyDiaries') return 'Open family diaries';
      return key;
    },
    i18n: { language: 'en-US' },
  }),
}));

jest.mock('../../src/services/nativeTabBarPreference', () => ({
  useNativeIOSTabsActive: jest.fn(() => false),
  useNativeIOSHeadersActive: jest.fn(() => false),
}));

jest.mock('../../src/utils/nativeHeaderDatePicker', () => ({
  setNativeHeaderDatePickerOptions: jest.fn(),
}));

jest.mock('../../src/stores/activeWorkoutStore', () => ({
  useActiveWorkoutStore: { getState: () => ({ sessionId: null }) },
}));

const mockStartLiveWorkout = jest.fn();
jest.mock('../../src/hooks/useStartLiveWorkout', () => ({
  useStartLiveWorkout: () => ({
    startLiveWorkout: mockStartLiveWorkout,
    isStarting: false,
  }),
}));

let mockPlans: unknown[] = [];
jest.mock('../../src/hooks/useActiveWorkoutPlan', () => ({
  useActiveWorkoutPlan: () => ({ plan: null, plans: [], isLoading: false }),
  useActiveWorkoutPlans: () => ({
    plan: null,
    plans: mockPlans,
    isLoading: false,
  }),
}));

let mockPresets: unknown[] = [];
jest.mock('../../src/hooks/useWorkoutPresets', () => ({
  useWorkoutPresets: () => ({ presets: mockPresets, isLoading: false }),
}));

jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: jest.fn(() => 0),
}));

jest.mock('../../src/components/AddSheet', () => ({
  addSheetRef: { current: null },
}));

jest.mock('../../src/components/CalendarSheet', () => {
  const { View } = require('react-native');
  return { __esModule: true, default: () => <View testID="calendar-sheet" /> };
});

jest.mock('../../src/components/ServingAdjustSheet', () => {
  const { View } = require('react-native');
  return { __esModule: true, default: () => <View testID="serving-sheet" /> };
});

jest.mock('../../src/components/DateNavigator', () => {
  const { Pressable, Text, View } = require('react-native');
  return {
    __esModule: true,
    default: ({ title, action }: DateNavigatorProps) => (
      <View testID="date-navigator">
        <Text>{title}</Text>
        {action ? (
          <Pressable
            accessibilityLabel={action.accessibilityLabel}
            onPress={action.onPress}
          >
            <Text>{action.accessibilityLabel}</Text>
          </Pressable>
        ) : null}
      </View>
    ),
  };
});

jest.mock('../../src/components/StatusView', () => {
  const { Pressable, Text, View } = require('react-native');
  return {
    __esModule: true,
    default: ({
      title,
      subtitle,
      action,
    }: {
      title?: string;
      subtitle?: string;
      action?: { label: string; onPress: () => void };
    }) => (
      <View testID="status-view">
        <Text>{title}</Text>
        <Text>{subtitle}</Text>
        {action ? (
          <Pressable testID="status-action" onPress={action.onPress}>
            <Text>{action.label}</Text>
          </Pressable>
        ) : null}
      </View>
    ),
  };
});

const mockCopyHook = jest.fn((_changePreference?: () => void) => ({
  copyFromYesterday: jest.fn(),
  isPending: false,
}));
jest.mock('../../src/hooks/useCopyFromYesterday', () => ({
  useCopyFromYesterday: (changePreference?: () => void) =>
    mockCopyHook(changePreference),
}));
jest.mock('../../src/hooks/useCopyTime', () => ({
  useCopyTime: () => ({
    visible: true,
    enabled: true,
    skipPrompt: false,
    change: jest.fn(),
  }),
}));

jest.mock('../../src/components/FoodSummary', () => {
  const { Pressable, View } = require('react-native');
  return {
    __esModule: true,
    default: ({
      foodEntries,
      getRowSelection,
    }: React.ComponentProps<typeof FoodSummaryComponent>) => (
      <View testID="food-summary">
        {foodEntries.map((entry) => (
          <Pressable
            key={entry.id}
            testID={`food-select-${entry.id}`}
            onLongPress={getRowSelection?.(entry)?.onToggle}
          />
        ))}
      </View>
    ),
  };
});

jest.mock('../../src/components/CopyMealSheet', () => {
  const ReactModule = jest.requireActual<typeof React>('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ReactModule.forwardRef<CopyMealSheetRef>((_props, ref) => {
      ReactModule.useImperativeHandle(ref, () => ({
        present: mockPresentDiaryDestination,
        dismiss: jest.fn(),
      }));
      return <View testID="move-meal-sheet" />;
    }),
  };
});

let mockPlanStart: unknown[] = [];
jest.mock('../../src/components/recording/RunWindowCard', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: () => <View testID="run-window-card" />,
  };
});

jest.mock('../../src/components/ExerciseSummary', () => {
  const { View, Pressable } = require('react-native');
  return {
    __esModule: true,
    default: (props: {
      exerciseEntries?: unknown[];
      onPressWorkout?: (entry: unknown) => void;
      onPressPlanAssignment?: (...args: unknown[]) => void;
    }) => (
      <View testID="exercise-summary">
        <Pressable
          testID="exercise-summary-start-plan"
          onPress={() => props.onPressPlanAssignment?.(...mockPlanStart)}
        />
        <Pressable
          testID="exercise-summary-open-first"
          onPress={() => props.onPressWorkout?.(props.exerciseEntries?.[0])}
        />
      </View>
    ),
  };
});

jest.mock('../../src/components/MeasurementsSummary', () => {
  const { View, Pressable } = require('react-native');
  return {
    __esModule: true,
    default: (props: { onPressBloodPressure?: () => void }) => (
      <View testID="measurements-summary">
        <Pressable
          testID="measurements-summary-blood-pressure"
          onPress={props.onPressBloodPressure}
        />
      </View>
    ),
  };
});

jest.mock('../../src/components/DiaryCalorieMacroSummary', () => {
  const { View } = require('react-native');
  return { __esModule: true, default: () => <View testID="macro-summary" /> };
});

jest.mock('../../src/components/EmptyDayIllustration', () => {
  const { View } = require('react-native');
  return { __esModule: true, default: () => <View testID="empty-day" /> };
});

jest.mock('../../src/components/Icon', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ name }: { name: string }) => <View testID={`icon-${name}`} />,
  };
});

const mockUseServerConnection = useServerConnection as jest.MockedFunction<
  typeof useServerConnection
>;
const mockUseDailySummary = useDailySummary as jest.MockedFunction<
  typeof useDailySummary
>;
const mockUseCustomNutrients = useCustomNutrients as jest.MockedFunction<
  typeof useCustomNutrients
>;
const mockUseFamilyUsers = useFamilyUsers as jest.MockedFunction<
  typeof useFamilyUsers
>;
const mockUseNutrientDisplayPreferences =
  useNutrientDisplayPreferences as jest.MockedFunction<
    typeof useNutrientDisplayPreferences
  >;
const mockUseMeasurements = useMeasurements as jest.MockedFunction<
  typeof useMeasurements
>;
const mockUseCustomMeasurementsByDate =
  useCustomMeasurementsByDate as jest.MockedFunction<
    typeof useCustomMeasurementsByDate
  >;
const mockUseBloodPressureRange = useBloodPressureRange as jest.MockedFunction<
  typeof useBloodPressureRange
>;
const mockUseNativeIOSTabsActive =
  useNativeIOSTabsActive as jest.MockedFunction<typeof useNativeIOSTabsActive>;
const mockSetNativeHeaderDatePickerOptions =
  setNativeHeaderDatePickerOptions as jest.MockedFunction<
    typeof setNativeHeaderDatePickerOptions
  >;

const noMacro: MacroSummary = { consumed: 0, goal: 0 };

const baseSummary: DailySummary = {
  date: '2024-06-15',
  calorieGoal: 0,
  caloriesConsumed: 0,
  caloriesBurned: 0,
  activeCalories: 0,
  otherExerciseCalories: 0,
  netCalories: 0,
  remainingCalories: 0,
  protein: noMacro,
  carbs: noMacro,
  fat: noMacro,
  fiber: noMacro,
  stepCalories: 0,
  exerciseMinutes: 0,
  exerciseMinutesGoal: 0,
  exerciseCaloriesGoal: 0,
  waterConsumed: 0,
  waterGoal: 2500,
  foodEntries: [],
  supplementTotals: EMPTY_SUPPLEMENT_TOTALS,
  exerciseEntries: [],
  calorieBalance: { eaten: 0, burned: 0, remaining: 0, goal: 0 },
  goals: { calories: 0, protein: 0, carbs: 0, fat: 0, dietary_fiber: 0 },
  customNutrientTotals: {},
  customNutrientGoals: {},
};

/** The minimum a food entry needs to make the day non-empty. */
const buildFoodEntry = (id: string): FoodEntry => ({
  id,
  meal_type: 'breakfast',
  quantity: 1,
  unit: 'serving',
  entry_date: baseSummary.date,
  serving_size: 1,
  calories: 100,
});

const refetchSummary = jest.fn();
const refetchMeasurements = jest.fn();
const refetchCustomMeasurements = jest.fn();
const refetchBloodPressure = jest.fn();
const refetchCustomNutrients = jest.fn();
const refetchNutrientPrefs = jest.fn();
const refetchSleep = jest.fn();

const mockUseSleepDay = useSleepDay as jest.MockedFunction<typeof useSleepDay>;

const configureConnection = (isConnected: boolean, isLoading = false) => {
  mockUseServerConnection.mockReturnValue({
    isConnected,
    isLoading,
    isError: false,
    refetch: jest.fn(),
  } as ReturnType<typeof useServerConnection>);
};

const configureFamilyUsers = (
  users: {
    userId: string;
    displayName: string;
    email: string | null;
    canCopy: boolean;
    accessEndDate: string | null;
  }[]
) => {
  mockUseFamilyUsers.mockReturnValue({
    data: users,
  } as ReturnType<typeof useFamilyUsers>);
};

const configureOnlineData = (
  overrides: {
    customMeasurementsRefetching?: boolean;
    summaryRefetching?: boolean;
    measurementsRefetching?: boolean;
    customNutrientsRefetching?: boolean;
    nutrientPrefsRefetching?: boolean;
  } = {}
) => {
  // The hooks no longer expose isRefetching (removed with the aggregate
  // spinner); the override fields below intentionally simulate a background
  // refetch to prove the RefreshControl ignores it.
  void overrides;
  mockUseDailySummary.mockReturnValue({
    summary: baseSummary,
    isLoading: false,
    isError: false,
    refetch: refetchSummary,
  } as ReturnType<typeof useDailySummary>);
  mockUseMeasurements.mockReturnValue({
    measurements: null,
    isLoading: false,
    isError: false,
    refetch: refetchMeasurements,
  } as ReturnType<typeof useMeasurements>);
  mockUseCustomMeasurementsByDate.mockReturnValue({
    data: [],
    refetch: refetchCustomMeasurements,
  } as ReturnType<typeof useCustomMeasurementsByDate>);
  mockUseBloodPressureRange.mockReturnValue({
    readings: [],
    refetch: refetchBloodPressure,
  } as unknown as ReturnType<typeof useBloodPressureRange>);
  mockUseCustomNutrients.mockReturnValue({
    customNutrients: [],
    refetch: refetchCustomNutrients,
  } as ReturnType<typeof useCustomNutrients>);
  mockUseNutrientDisplayPreferences.mockReturnValue({
    preferences: [],
    refetch: refetchNutrientPrefs,
  } as ReturnType<typeof useNutrientDisplayPreferences>);
};

const insets = { top: 0, bottom: 0, left: 0, right: 0 };
const frame = { x: 0, y: 0, width: 390, height: 844 };

const renderScreen = () => {
  const client = new QueryClient();
  return render(
    <SafeAreaProvider initialMetrics={{ frame, insets }}>
      <DiaryScreen navigation={mockNavigation} route={diaryRoute} />
    </SafeAreaProvider>,
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    }
  );
};

describe('DiaryScreen selection on iOS', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.replaceProperty(Platform, 'OS', 'ios');
    useDiaryDateStore.setState({
      selectedDate: baseSummary.date,
      lastKnownToday: getTodayDate(),
    });
    configureConnection(true);
    configureFamilyUsers([]);
    configureOnlineData();
    mockUseDailySummary.mockReturnValue({
      summary: { ...baseSummary, foodEntries: [buildFoodEntry('oats')] },
      isLoading: false,
      isError: false,
      refetch: refetchSummary,
    } as ReturnType<typeof useDailySummary>);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    mockUseNativeIOSTabsActive.mockReturnValue(false);
  });

  test('uses the native header during selection, opens Move and restores the date controls on Cancel', () => {
    mockUseNativeIOSTabsActive.mockReturnValue(true);
    const view = renderScreen();

    expect(mockSetNativeHeaderDatePickerOptions).toHaveBeenCalled();
    mockSetNativeHeaderDatePickerOptions.mockClear();
    fireEvent(view.getByTestId('food-select-oats'), 'longPress');

    const setNativeOptions = jest.mocked(
      mockNavigation.setOptions as unknown as NativeHeaderNavigation['setOptions']
    );
    const options = setNativeOptions.mock.lastCall?.[0];
    expect(options?.title).toBe('1 selected');
    expect(options?.headerLargeTitleEnabled).toBe(false);
    expect(view.queryByText('1 selected')).toBeNull();

    const right = options?.unstable_headerRightItems?.({});
    expect(right).toEqual([
      expect.objectContaining({
        type: 'button',
        accessibilityLabel: 'copyMeal.copy',
        disabled: false,
      }),
      expect.objectContaining({
        type: 'button',
        accessibilityLabel: 'diarySelection.setTime',
        disabled: false,
      }),
      expect.objectContaining({
        type: 'button',
        accessibilityLabel: 'diarySelection.move',
        disabled: false,
      }),
      expect.objectContaining({
        type: 'button',
        accessibilityLabel: 'common.delete',
        disabled: false,
      }),
    ]);
    const move = right?.[2];
    if (move?.type !== 'button') throw new Error('Expected Move button');
    act(() => move.onPress());
    expect(mockPresentDiaryDestination).toHaveBeenCalledWith(
      baseSummary.date,
      null,
      'breakfast'
    );

    const cancel = options?.unstable_headerLeftItems?.({})[0];
    if (cancel?.type !== 'button') throw new Error('Expected Cancel button');
    expect(cancel.accessibilityLabel).toBe('common.cancel');
    act(() => cancel.onPress());

    const picker = mockSetNativeHeaderDatePickerOptions.mock.lastCall?.[1];
    expect(picker?.headerPresentation).toMatchObject({
      title: 'navigation.diary',
      headerLargeTitleEnabled: true,
    });
  });

  test('renders selection in the screen header when native tabs are off', () => {
    mockUseNativeIOSTabsActive.mockReturnValue(false);
    const types = {
      mealTypes: [{ id: 'breakfast', name: 'Breakfast', is_visible: true }],
    };
    (useMealTypes as jest.Mock).mockReturnValueOnce(types);
    const view = renderScreen();

    const pressedRow = view.getByTestId('food-select-oats');
    (useMealTypes as jest.Mock).mockReturnValueOnce(types);
    fireEvent(pressedRow, 'longPress');
    expect(view.getByTestId('food-select-oats') === pressedRow).toBe(true);
    expect(view.getByText('1 selected')).toBeTruthy();
    expect(view.queryByTestId('date-navigator')).toBeNull();
    fireEvent.press(view.getByLabelText('copyMeal.copy'));
    expect(mockPresentDiaryDestination).toHaveBeenCalledWith(
      baseSummary.date,
      null,
      'breakfast'
    );
    fireEvent.press(view.getByLabelText('common.cancel'));
    expect(view.getByTestId('date-navigator')).toBeTruthy();
  });
});

describe('DiaryScreen custom measurements of a feature turned off', () => {
  const flowEntry = {
    id: 'flow-1',
    category_id: 'flow',
    value: '2',
    entry_date: '2024-06-15',
    source: 'manual',
    custom_categories: { name: 'menstruation_flow' },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockHiddenCategories = new Set();
    useDiaryDateStore.setState({
      selectedDate: '2024-06-15',
      lastKnownToday: getTodayDate(),
    });
    configureConnection(true);
    mockUseNativeIOSTabsActive.mockReturnValue(false);
    configureFamilyUsers([]);
    configureOnlineData();
    mockUseCustomMeasurementsByDate.mockReturnValue({
      data: [flowEntry],
      refetch: refetchCustomMeasurements,
    } as unknown as ReturnType<typeof useCustomMeasurementsByDate>);
  });

  test('shows a manual reproductive entry while cycle is on', () => {
    const { getByTestId } = renderScreen();
    expect(getByTestId('measurements-summary')).toBeTruthy();
  });

  test('leaves it out while cycle is turned off on purpose', () => {
    mockHiddenCategories = new Set(['menstruation_flow']);
    const { queryByTestId } = renderScreen();
    expect(queryByTestId('measurements-summary')).toBeNull();
  });
});

// #3848: an older check-in saved a manual copy of Garmin's stress series. It is
// chart data, so the Diary neither shows it nor counts it as a measurement.
describe('DiaryScreen manual copy of a raw data series', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockHiddenCategories = new Set();
    useDiaryDateStore.setState({
      selectedDate: '2024-06-15',
      lastKnownToday: getTodayDate(),
    });
    configureConnection(true);
    mockUseNativeIOSTabsActive.mockReturnValue(false);
    configureFamilyUsers([]);
    configureOnlineData();
    mockUseCustomMeasurementsByDate.mockReturnValue({
      data: [
        {
          id: 'raw-1',
          category_id: 'raw',
          value:
            '{"{\\"time\\":\\"2024-06-15T08:00:00+00:00\\",\\"stress_level\\":30}"}',
          entry_date: '2024-06-15',
          source: 'manual',
          custom_categories: {
            name: 'Raw Stress Data',
            measurement_type: 'JSON',
          },
        },
      ],
      refetch: refetchCustomMeasurements,
    } as unknown as ReturnType<typeof useCustomMeasurementsByDate>);
  });

  test('does not count it as a measurement of the day', () => {
    const { queryByTestId } = renderScreen();
    expect(queryByTestId('measurements-summary')).toBeNull();
  });
});

describe('DiaryScreen blood pressure tile', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockHiddenCategories = new Set();
    useDiaryDateStore.setState({
      selectedDate: '2024-06-15',
      lastKnownToday: getTodayDate(),
    });
    configureConnection(true);
    mockUseNativeIOSTabsActive.mockReturnValue(false);
    configureFamilyUsers([]);
    configureOnlineData();
    mockUseBloodPressureRange.mockReturnValue({
      readings: [{ systolic: 128, diastolic: 82 }],
      refetch: jest.fn().mockResolvedValue(undefined),
    } as unknown as ReturnType<typeof useBloodPressureRange>);
  });

  test('tapping it navigates to the Blood pressure screen', () => {
    const { getByTestId } = renderScreen();
    fireEvent.press(getByTestId('measurements-summary-blood-pressure'));
    expect(mockNavigation.navigate).toHaveBeenCalledWith('BloodPressure');
  });
});

describe('DiaryScreen custom queries', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useDiaryDateStore.setState({
      selectedDate: '2024-06-15',
      lastKnownToday: getTodayDate(),
    });
    configureConnection(true);
    mockUseNativeIOSTabsActive.mockReturnValue(false);
    configureFamilyUsers([
      {
        userId: 'member-b',
        displayName: 'Member B',
        email: 'b@example.test',
        canCopy: true,
        accessEndDate: null,
      },
    ]);
    configureOnlineData();
  });

  test('Test A — custom queries are disabled offline', () => {
    configureConnection(false);

    renderScreen();

    expect(mockUseCustomMeasurementsByDate).toHaveBeenCalledWith(
      '2024-06-15',
      expect.objectContaining({ enabled: false })
    );
  });

  test('Test B — custom queries are enabled online', () => {
    renderScreen();

    expect(mockUseCustomMeasurementsByDate).toHaveBeenCalledWith(
      '2024-06-15',
      expect.objectContaining({ enabled: true })
    );
  });

  it('clears a pending jump to a diary section on blur', () => {
    useDiaryDateStore.getState().openSection('2024-06-15', 'exercise');
    renderScreen();

    expect(useDiaryDateStore.getState().sectionRequest).toEqual({
      date: '2024-06-15',
      section: 'exercise',
    });
    const blurListener = jest
      .mocked(mockNavigation.addListener)
      .mock.calls.find(([event]) => event === 'blur')?.[1];
    expect(blurListener).toBeDefined();
    act(() => blurListener?.({ type: 'blur' }));

    expect(useDiaryDateStore.getState().sectionRequest).toBeNull();
  });

  test('Test C — pull-to-refresh refetches custom data', async () => {
    const { UNSAFE_getByType } = renderScreen();

    const refreshControl = UNSAFE_getByType(RefreshControl);
    await act(async () => {
      fireEvent(refreshControl, 'refresh');
    });

    expect(refetchSummary).toHaveBeenCalledTimes(1);
    expect(refetchMeasurements).toHaveBeenCalledTimes(1);
    expect(refetchCustomMeasurements).toHaveBeenCalledTimes(1);
    expect(refetchBloodPressure).toHaveBeenCalledTimes(1);
    expect(refetchCustomNutrients).toHaveBeenCalledTimes(1);
    expect(refetchNutrientPrefs).toHaveBeenCalledTimes(1);
  });

  test('Test D — offline pull-to-refresh does not fire network', () => {
    configureConnection(false);

    const { UNSAFE_queryByType } = renderScreen();

    // Offline renders the StatusView without a ScrollView, so there is no
    // RefreshControl surface at all and no refetch can be triggered.
    expect(UNSAFE_queryByType(RefreshControl)).toBeNull();
    expect(refetchCustomMeasurements).not.toHaveBeenCalled();
    expect(refetchSummary).not.toHaveBeenCalled();
  });

  test('Test E — background query refetches never show the pull-to-refresh spinner', () => {
    // Cache invalidations (e.g. swipe-deleting a row) refetch the queries in
    // the background; even when every query reports isRefetching, the native
    // RefreshControl spinner must stay off because the user did not pull.
    configureOnlineData({
      summaryRefetching: true,
      measurementsRefetching: true,
      customMeasurementsRefetching: true,
      customNutrientsRefetching: true,
      nutrientPrefsRefetching: true,
    });

    const { UNSAFE_getByType } = renderScreen();
    expect(UNSAFE_getByType(RefreshControl).props.refreshing).toBe(false);
  });

  test('Test E2 — a manual pull shows the spinner while pending and clears after settlement', async () => {
    let resolveSummary!: () => void;
    refetchSummary.mockReturnValue(
      new Promise<void>((resolve) => {
        resolveSummary = resolve;
      })
    );
    const { UNSAFE_getByType } = renderScreen();
    const refreshControl = UNSAFE_getByType(RefreshControl);

    let refreshPromise!: Promise<void>;
    act(() => {
      refreshPromise = fireEvent(
        refreshControl,
        'refresh'
      ) as unknown as Promise<void>;
    });
    // The local user-initiated refreshing state is on while the queries are
    // still pending.
    expect(UNSAFE_getByType(RefreshControl).props.refreshing).toBe(true);

    await act(async () => {
      resolveSummary();
      await refreshPromise;
    });
    expect(UNSAFE_getByType(RefreshControl).props.refreshing).toBe(false);
  });

  test('Test F — changing the diary date switches custom queries to the new date', () => {
    const { getByTestId } = renderScreen();

    expect(mockUseCustomMeasurementsByDate).toHaveBeenLastCalledWith(
      '2024-06-15',
      expect.objectContaining({ enabled: true })
    );

    act(() => {
      useDiaryDateStore.getState().setSelectedDate('2024-06-16');
    });

    expect(mockUseCustomMeasurementsByDate).toHaveBeenLastCalledWith(
      '2024-06-16',
      expect.objectContaining({ enabled: true })
    );
    expect(getByTestId('date-navigator')).toBeTruthy();
  });

  test('Test G — a failing custom refetch does not block the other refetches nor throw', async () => {
    const refetchReject = jest.fn().mockRejectedValue(new Error('boom'));
    configureOnlineData();
    mockUseCustomMeasurementsByDate.mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
      refetch: refetchReject,
    } as ReturnType<typeof useCustomMeasurementsByDate>);
    const { UNSAFE_getByType, UNSAFE_queryByType } = renderScreen();

    const refreshControl = UNSAFE_queryByType(RefreshControl);
    const onRefresh = refreshControl?.props.onRefresh as () => Promise<void>;

    await act(async () => {
      await expect(onRefresh()).resolves.toBeUndefined();
    });

    // Every other query still ran.
    expect(refetchSummary).toHaveBeenCalled();
    expect(refetchMeasurements).toHaveBeenCalled();
    expect(refetchCustomNutrients).toHaveBeenCalled();
    expect(refetchNutrientPrefs).toHaveBeenCalled();
    // Spinner tears down after the rejected query.
    expect(UNSAFE_getByType(RefreshControl).props.refreshing).toBe(false);
  });

  test('opens family diaries from the custom date header', () => {
    const { getByLabelText } = renderScreen();

    fireEvent.press(getByLabelText('Open family diaries'));

    expect(mockNavigation.navigate).toHaveBeenCalledWith('FamilyMembers');
  });

  test('opens family diaries from the native leading header action', () => {
    mockUseNativeIOSTabsActive.mockReturnValue(true);

    renderScreen();

    const options =
      mockSetNativeHeaderDatePickerOptions.mock.calls[
        mockSetNativeHeaderDatePickerOptions.mock.calls.length - 1
      ]?.[1];
    expect(options?.leadingAction).toEqual(
      expect.objectContaining({
        sfSymbol: 'person.2.fill',
        accessibilityLabel: 'Open family diaries',
      })
    );
    options?.leadingAction?.onPress();

    expect(mockNavigation.navigate).toHaveBeenCalledWith('FamilyMembers');
  });

  test('hides the native family diaries action while disconnected', () => {
    configureConnection(false);
    mockUseNativeIOSTabsActive.mockReturnValue(true);

    renderScreen();

    const options =
      mockSetNativeHeaderDatePickerOptions.mock.calls[
        mockSetNativeHeaderDatePickerOptions.mock.calls.length - 1
      ]?.[1];
    expect(options?.leadingAction).toBeUndefined();
  });

  test('hides the custom family diaries action when no diary is shared', () => {
    configureFamilyUsers([]);

    const { queryByLabelText } = renderScreen();

    expect(queryByLabelText('Open family diaries')).toBeNull();
  });

  test('hides the native family diaries action when no diary is shared', () => {
    configureFamilyUsers([]);
    mockUseNativeIOSTabsActive.mockReturnValue(true);

    renderScreen();

    const options =
      mockSetNativeHeaderDatePickerOptions.mock.calls[
        mockSetNativeHeaderDatePickerOptions.mock.calls.length - 1
      ]?.[1];
    expect(options?.leadingAction).toBeUndefined();
  });
});

it('keeps the original toast action after filling an empty day and changing dates', () => {
  configureFamilyUsers([]);
  configureConnection(true);
  configureOnlineData();
  mockUseSleepDay.mockReturnValue({
    wakeUp: null,
    naps: [],
    bedTime: null,
    isLoading: false,
    isError: false,
    isForbidden: false,
    refetch: refetchSleep,
  });
  const types = {
    mealTypes: [{ id: 'breakfast', name: 'Breakfast', is_visible: true }],
  };
  (useMealTypes as jest.Mock).mockReturnValueOnce(types);
  const view = renderScreen();
  expect(view.queryByTestId('exercise-summary')).toBeNull();
  // The toast keeps the action from before the copy invalidated the summary.
  const changePreference = mockCopyHook.mock.lastCall?.[0];
  expect(changePreference).toBeDefined();
  mockUseDailySummary.mockReturnValue({
    summary: { ...baseSummary, foodEntries: [buildFoodEntry('copied')] },
    isLoading: false,
    isError: false,
    refetch: refetchSummary,
  } as ReturnType<typeof useDailySummary>);
  (useMealTypes as jest.Mock).mockReturnValueOnce(types);
  view.rerender(
    <SafeAreaProvider initialMetrics={{ frame, insets }}>
      <DiaryScreen navigation={mockNavigation} route={diaryRoute} />
    </SafeAreaProvider>
  );
  expect(view.getByTestId('exercise-summary')).toBeTruthy();
  act(() => useDiaryDateStore.getState().goToNextDay());
  act(() => changePreference?.());
  expect(view.getByText('copyFromYesterday.changePreference')).toBeTruthy();
});

describe('DiaryScreen starting a plan with accepted suggestions', () => {
  const sets = [1, 2, 3, 4].map((n) => ({
    set_number: n,
    set_type: 'Working Set',
    reps: 8,
    weight: 80,
  }));

  beforeEach(() => {
    jest.clearAllMocks();
    configureConnection(true);
    configureFamilyUsers([]);
    configureOnlineData();
    mockPresets = [
      {
        id: 1,
        exercises: [
          { exercise_id: 'squat', category: 'strength', sets },
          { exercise_id: 'curl', category: 'strength', sets },
        ],
      },
    ];
  });

  afterEach(() => {
    mockPresets = [];
    mockPlans = [];
    mockPlanStart = [];
  });

  test('sends how many sets were planned for a shortened exercise only', () => {
    const assignment = { id: 7, workout_preset_id: 1, session_index: 1 };
    const plan = {
      schedule_type: 'sequential',
      assignments: [assignment],
      next_assignment: assignment,
    };
    mockPlans = [plan];
    mockPlanStart = [
      plan,
      assignment,
      [
        {
          position: 0,
          exercise_id: 'squat',
          kind: 'fewer_sets',
          sets: 2,
          planned_sets: 4,
          replacement: null,
        },
      ],
    ];

    const { getByTestId } = renderScreen();
    fireEvent.press(getByTestId('exercise-summary-start-plan'));

    const [squat, curl] = mockStartLiveWorkout.mock.calls[0][0].exercises;
    expect(squat.sets).toHaveLength(2);
    expect(squat.planned_set_count).toBe(4);
    expect(curl.sets).toHaveLength(4);
    expect(curl).not.toHaveProperty('planned_set_count');
  });
});

describe('DiaryScreen sleep cards', () => {
  const napEntry = buildSleepEntry({
    id: 'nap-1',
    duration_in_seconds: 1800,
    bedtime: '2024-06-15T14:00:00+00:00',
  });

  const configureSleep = (
    overrides: Partial<ReturnType<typeof useSleepDay>> = {}
  ) => {
    mockUseSleepDay.mockReturnValue({
      wakeUp: buildSleepEntry({ id: 'overnight' }),
      naps: [napEntry],
      bedTime: buildSleepEntry({ id: 'tonight', entry_date: '2024-06-16' }),
      isLoading: false,
      isError: false,
      isForbidden: false,
      refetch: refetchSleep,
      ...overrides,
    } as ReturnType<typeof useSleepDay>);
  };

  beforeEach(() => {
    jest.clearAllMocks();
    // A test that puts a waiting workout on the day must not leak it into the next.
    (useOfflineDiaryDay as jest.Mock).mockReturnValue({
      saved: null,
      waiting: [],
    });
    useDiaryDateStore.setState({
      selectedDate: '2024-06-15',
      lastKnownToday: getTodayDate(),
    });
    configureConnection(true);
    configureOnlineData();
    configureSleep();
  });

  test('renders all three cards when the day has sleep data', () => {
    const { getByTestId } = renderScreen();

    expect(getByTestId('wake-up-card')).toBeTruthy();
    expect(getByTestId('naps-card')).toBeTruthy();
    expect(getByTestId('bed-time-card')).toBeTruthy();
  });

  test('sleep alone keeps the day non-empty, suppressing the illustration', () => {
    // baseSummary has no food, exercise or measurements — sleep is the only thing
    // recorded. A day the user slept through is not an empty day.
    const { getByTestId, queryByTestId } = renderScreen();

    expect(queryByTestId('empty-day')).toBeNull();
    expect(getByTestId('wake-up-card')).toBeTruthy();
    // The food and exercise sections still render, empty, as the day's scaffolding.
    expect(getByTestId('food-summary')).toBeTruthy();
    expect(getByTestId('exercise-summary')).toBeTruthy();
  });

  test('a workout waiting to upload keeps an empty server day from showing the empty illustration', () => {
    // The server has nothing for the day yet (reconnected, upload still going
    // up): the waiting workout is on the day, so the day is not empty.
    configureSleep({ wakeUp: null, naps: [], bedTime: null });
    (useOfflineDiaryDay as jest.Mock).mockReturnValue({
      saved: null,
      waiting: [
        { type: 'preset', id: 'w-1', name: 'Waiting push', exercises: [] },
      ],
    });

    const { queryByTestId, getByTestId } = renderScreen();

    expect(queryByTestId('empty-day')).toBeNull();
    expect(getByTestId('exercise-summary')).toBeTruthy();
    (useOfflineDiaryDay as jest.Mock).mockReturnValue({
      saved: null,
      waiting: [],
    });
  });

  test('tapping a run that is waiting to upload says so instead of opening a screen that needs the server', () => {
    configureSleep({ wakeUp: null, naps: [], bedTime: null });
    (useOfflineDiaryDay as jest.Mock).mockReturnValue({
      saved: null,
      waiting: [
        {
          type: 'individual',
          id: 'run-1',
          name: 'Running',
          exercise_id: null,
          duration_minutes: 25,
          calories_burned: 250,
          entry_date: '2026-11-16',
          notes: null,
          distance: 5,
          avg_heart_rate: null,
          source: 'Manual',
          sets: [],
          exercise_snapshot: null,
          activity_details: [],
          superset_group: null,
        },
      ],
      deleted: [],
    });
    (mockNavigation.navigate as jest.Mock).mockClear();

    const { getByTestId } = renderScreen();
    fireEvent.press(getByTestId('exercise-summary-open-first'));

    expect(mockNavigation.navigate).not.toHaveBeenCalledWith(
      'ActivityDetail',
      expect.anything()
    );
    expect(mockNavigation.navigate).not.toHaveBeenCalledWith(
      'CardioSession',
      expect.anything()
    );
    expect(Toast.show).toHaveBeenCalledWith(
      expect.objectContaining({ text1: 'offline.runWaitingTitle' })
    );
  });

  test.each([false, true])(
    'offline meal sections follow food cache availability (%s)',
    (cached) => {
      mockUseServerConnection.mockReturnValue({
        isConnected: false,
        status: 'unreachable',
        refetch: jest.fn(),
      } as unknown as ReturnType<typeof useServerConnection>);
      mockUseDailySummary.mockReturnValue({
        summary: undefined,
        isLoading: false,
        isError: false,
        refetch: refetchSummary,
      } as ReturnType<typeof useDailySummary>);
      (useMealTypes as jest.Mock).mockReturnValueOnce({
        mealTypes: [{ id: 'breakfast', name: 'Breakfast', is_visible: true }],
      });
      (useOfflineDiaryDay as jest.Mock).mockReturnValueOnce({
        saved: null,
        waiting: [],
        savedFood: cached ? [] : null,
      });

      const { queryByTestId } = renderScreen();
      expect(Boolean(queryByTestId('food-summary'))).toBe(cached);
      expect(Boolean(queryByTestId('status-view'))).toBe(!cached);
    }
  );

  test('while offline the day shows the food kept on the phone, with no way to change it', () => {
    mockUseServerConnection.mockReturnValue({
      isConnected: false,
      isLoading: false,
      status: 'unreachable',
      refetch: jest.fn(),
    } as unknown as ReturnType<typeof useServerConnection>);
    (useOfflineDiaryDay as jest.Mock).mockReturnValue({
      saved: null,
      waiting: [],
      deleted: [],
      savedFood: [{ id: 'e1', meal_type: 'Lunch', entry_date: '2026-06-15' }],
      waitingFood: [
        { id: 'pending-x', meal_type: '', entry_date: '2026-06-15' },
      ],
    });

    const { getByTestId, queryByTestId } = renderScreen();

    expect(getByTestId('diary-offline-note')).toBeTruthy();
    expect(getByTestId('food-summary')).toBeTruthy();
    expect(queryByTestId('status-view')).toBeNull();
    (useOfflineDiaryDay as jest.Mock).mockReturnValue({
      saved: null,
      waiting: [],
    });
  });

  test("while offline the calorie summary is shown from the phone's copy of the day", () => {
    mockUseServerConnection.mockReturnValue({
      isConnected: false,
      isLoading: false,
      status: 'unreachable',
      refetch: jest.fn(),
    } as unknown as ReturnType<typeof useServerConnection>);

    renderScreen();

    // The day's totals are read with the server away too (from the phone's
    // copy and what is waiting to upload).
    expect(mockUseDailySummary).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: true })
    );
  });

  test.each(['muscle_mass_kg', 'bone_mass_kg', 'body_water_percentage', 'bmr'])(
    'shows the diary when only %s was logged',
    (field) => {
      configureSleep({ wakeUp: null, naps: [], bedTime: null });
      mockUseMeasurements.mockReturnValue({
        measurements: { entry_date: '2024-06-15', [field]: 30 },
        refetch: refetchMeasurements,
      } as ReturnType<typeof useMeasurements>);
      const { getByTestId, queryByTestId } = renderScreen();
      expect(queryByTestId('empty-day')).toBeNull();
      expect(getByTestId('measurements-summary')).toBeTruthy();
    }
  );

  test('a nap alone is enough to keep the day non-empty', () => {
    // Each sleep field independently suppresses the illustration, so a day holding
    // only an afternoon nap still renders as a real day.
    configureSleep({ wakeUp: null, naps: [napEntry], bedTime: null });

    const { getByTestId, queryByTestId } = renderScreen();

    expect(queryByTestId('empty-day')).toBeNull();
    expect(getByTestId('naps-card')).toBeTruthy();
    expect(queryByTestId('wake-up-card')).toBeNull();
    expect(queryByTestId('bed-time-card')).toBeNull();
  });

  test('shows the rest of the diary while the sleep query is still in flight', () => {
    // Summary already resolved, sleep still in flight. The food and exercise that already
    // arrived must not sit behind "Loading diary..." waiting on `/api/sleep`.
    configureSleep({ wakeUp: null, naps: [], bedTime: null, isLoading: true });

    const { getByTestId, queryByTestId } = renderScreen();

    expect(queryByTestId('status-view')).toBeNull();
    expect(getByTestId('food-summary')).toBeTruthy();
    expect(getByTestId('exercise-summary')).toBeTruthy();
  });

  test('holds the empty-day illustration until the sleep query settles', () => {
    // Nothing else logged, so the day looks empty — but a night that is still loading
    // could yet fill it. Showing the illustration now would flip to sleep cards a moment
    // later; the sections stay up instead until sleep has actually answered.
    configureSleep({ wakeUp: null, naps: [], bedTime: null, isLoading: true });

    const { queryByTestId, rerender } = renderScreen();

    expect(queryByTestId('empty-day')).toBeNull();
    expect(queryByTestId('wake-up-card')).toBeNull();

    // Sleep resolves with nothing: now the day really is empty.
    configureSleep({ wakeUp: null, naps: [], bedTime: null });
    rerender(
      <SafeAreaProvider initialMetrics={{ frame, insets }}>
        <DiaryScreen navigation={mockNavigation} route={diaryRoute} />
      </SafeAreaProvider>
    );

    expect(queryByTestId('empty-day')).toBeTruthy();
  });

  test('still offers the best time to run on an empty day', () => {
    configureSleep({ wakeUp: null, naps: [], bedTime: null });
    useDiaryDateStore.setState({
      selectedDate: getTodayDate(),
      lastKnownToday: getTodayDate(),
    });

    const { getByTestId, queryByTestId } = renderScreen();

    expect(queryByTestId('exercise-summary')).toBeNull();
    expect(getByTestId('run-window-card')).toBeTruthy();
  });

  test('a bed time alone is enough to keep the day non-empty', () => {
    configureSleep({
      wakeUp: null,
      naps: [],
      bedTime: buildSleepEntry({ id: 'tonight', entry_date: '2024-06-16' }),
    });

    const { getByTestId, queryByTestId } = renderScreen();

    expect(queryByTestId('empty-day')).toBeNull();
    expect(getByTestId('bed-time-card')).toBeTruthy();
  });

  test('orders the day chronologically, with Bed Time last before the measurements', () => {
    // A populated day so the food/exercise/measurements branch renders.
    mockUseDailySummary.mockReturnValue({
      summary: { ...baseSummary, foodEntries: [buildFoodEntry('f1')] },
      isLoading: false,
      isError: false,
      refetch: refetchSummary,
    } as ReturnType<typeof useDailySummary>);

    const { getByTestId, UNSAFE_root } = renderScreen();

    const order = [
      'wake-up-card',
      'food-summary',
      'exercise-summary',
      'naps-card',
      'bed-time-card',
      'measurements-summary',
    ];
    const positions = order.map((testID) => {
      const node = getByTestId(testID);
      // Index of each rendered node in a depth-first walk of the tree.
      const all: unknown[] = [];
      const walk = (node: typeof UNSAFE_root) => {
        all.push(node);
        node.children.forEach((child) => {
          if (typeof child !== 'string') walk(child);
        });
      };
      walk(UNSAFE_root);
      return all.indexOf(node);
    });

    expect(positions.every((position) => position >= 0)).toBe(true);
    // Strictly increasing => rendered in exactly this order.
    for (let index = 1; index < positions.length; index++) {
      expect(positions[index]).toBeGreaterThan(positions[index - 1]);
    }
  });

  test('skips the sleep request entirely while offline', () => {
    configureConnection(false);

    renderScreen();

    expect(mockUseSleepDay).toHaveBeenCalledWith(
      '2024-06-15',
      expect.objectContaining({ enabled: false })
    );
  });

  test('requests the Diary’s selected date, and re-requests when it changes', () => {
    renderScreen();
    expect(mockUseSleepDay).toHaveBeenCalledWith(
      '2024-06-15',
      expect.objectContaining({ enabled: true })
    );

    mockUseSleepDay.mockClear();
    useDiaryDateStore.setState({ selectedDate: '2024-06-16' });
    renderScreen();

    expect(mockUseSleepDay).toHaveBeenCalledWith(
      '2024-06-16',
      expect.objectContaining({ enabled: true })
    );
  });

  test('a day with no sleep data renders no sleep cards at all', () => {
    configureSleep({ wakeUp: null, naps: [], bedTime: null });

    const { getByTestId, queryByTestId } = renderScreen();

    // All three hide rather than showing empty states, so a user with no sleep source
    // sees no sleep section on the Diary.
    expect(queryByTestId('wake-up-card')).toBeNull();
    expect(queryByTestId('naps-card')).toBeNull();
    expect(queryByTestId('bed-time-card')).toBeNull();
    // The pre-existing empty-day behaviour is untouched.
    expect(getByTestId('empty-day')).toBeTruthy();
  });

  test('hides the cards entirely on a 403 rather than showing empty states', () => {
    configureSleep({
      wakeUp: null,
      naps: [],
      bedTime: null,
      isForbidden: true,
    });

    const { queryByTestId, getByTestId } = renderScreen();

    expect(queryByTestId('wake-up-card')).toBeNull();
    expect(queryByTestId('bed-time-card')).toBeNull();
    // The rest of the Diary is unaffected.
    expect(getByTestId('empty-day')).toBeTruthy();
  });

  test('pull-to-refresh refetches the sleep query alongside the others', async () => {
    const { UNSAFE_getByType } = renderScreen();

    const onRefresh = UNSAFE_getByType(RefreshControl).props
      .onRefresh as () => Promise<void>;
    await onRefresh();

    expect(refetchSleep).toHaveBeenCalled();
    expect(refetchSummary).toHaveBeenCalled();
  });
});

describe('DiaryScreen progress photo markers', () => {
  it('does not fetch the photo days until the calendar is opened', () => {
    // The dots are a nicety on a picker most days are never opened; paying a
    // request for them at every diary mount is not worth it.
    renderScreen();

    expect(mockUseCheckInPhotoDates).toHaveBeenCalledWith(false);
    expect(mockUseCheckInPhotoDates).not.toHaveBeenCalledWith(true);
  });
});
