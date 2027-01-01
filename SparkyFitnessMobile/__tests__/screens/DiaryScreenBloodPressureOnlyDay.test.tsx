import { render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import DiaryScreen from '../../src/screens/DiaryScreen';
import { useDailySummary } from '../../src/hooks';
import { useBloodPressureRange } from '../../src/hooks/useBloodPressure';
import { EMPTY_SUPPLEMENT_TOTALS } from '@workspace/shared';
import {
  createTestQueryClient,
  createQueryWrapper,
} from '../hooks/queryTestUtils';

jest.mock('../../src/hooks/useOfflineDiaryDay', () => ({
  useOfflineDiaryDay: jest.fn(() => ({ saved: null, waiting: [] })),
}));

jest.mock('../../src/hooks', () => ({
  useServerConnection: () => ({ isConnected: true }),
  useDailySummary: jest.fn(),
  useCustomNutrients: () => ({ customNutrients: [] }),
  useNutrientDisplayPreferences: () => ({ preferences: [] }),
  useMealTypes: () => ({ mealTypes: [], isLoading: false, isError: false }),
  useFamilyUsers: () => ({ data: [] }),
}));

jest.mock('../../src/hooks/useMeasurements', () => ({
  useMeasurements: () => ({ measurements: null, customMeasurements: [] }),
}));

jest.mock('../../src/hooks/useBloodPressure', () => ({
  useBloodPressureRange: jest.fn(),
}));

let mockBloodPressureFeatureOn = true;
jest.mock('../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: () => ({
    hiddenCustomCategories: new Set(),
    isEnabled: (key: string) =>
      key === 'bloodPressure' ? mockBloodPressureFeatureOn : true,
  }),
}));

// This suite is about blood-pressure-driven emptiness, so sleep is settled and empty.
jest.mock('../../src/hooks/useSleepDay', () => ({
  useSleepDay: () => ({
    wakeUp: null,
    naps: [],
    bedTime: null,
    isLoading: false,
    isError: false,
    isForbidden: false,
    refetch: jest.fn(),
  }),
}));

jest.mock('../../src/hooks/useCheckInPhotos', () => ({
  useCheckInPhotoDates: () => ({ dates: [], isLoading: false }),
  useCheckInPhotosByDate: () => ({ photos: [], isLoading: false }),
}));
jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({ preferences: null }),
}));

jest.mock('../../src/hooks/useExerciseImageSource', () => ({
  useExerciseImageSource: () => ({ getImageSource: () => undefined }),
}));

jest.mock('../../src/hooks/useHeaderActionColors', () => ({
  useHeaderActionColors: () => ({}),
}));

jest.mock('../../src/services/nativeTabBarPreference', () => ({
  useNativeIOSTabsActive: () => false,
}));

jest.mock('../../src/stores/activeWorkoutStore', () => ({
  useActiveWorkoutStore: () => null,
}));

jest.mock('../../src/stores/diaryDateStore', () => ({
  useDiaryDateStore: (selector: (state: unknown) => unknown) =>
    selector({ selectedDate: '2026-08-12', setSelectedDate: jest.fn() }),
}));

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useFocusEffect: () => undefined,
  useNavigation: () => mockNavigation,
}));

jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: () => 0,
}));

jest.mock('../../src/components/Icon', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ name }: { name: string }) => <View testID={`icon-${name}`} />,
  };
});

const mockNavigation = {
  setOptions: jest.fn(),
  goBack: jest.fn(),
  navigate: jest.fn(),
  dispatch: jest.fn(),
  addListener: jest.fn(() => jest.fn()),
  setParams: jest.fn(),
  getParent: jest.fn(() => undefined),
  isFocused: jest.fn(() => true),
} as never;

const mockUseDailySummary = useDailySummary as jest.MockedFunction<
  typeof useDailySummary
>;
const mockUseBloodPressureRange = useBloodPressureRange as jest.MockedFunction<
  typeof useBloodPressureRange
>;

function emptySummary() {
  const supplementTotals = EMPTY_SUPPLEMENT_TOTALS;
  return {
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
    summary: {
      date: '2026-08-12',
      calorieGoal: 0,
      caloriesConsumed: 0,
      caloriesBurned: 0,
      activeCalories: 0,
      otherExerciseCalories: 0,
      stepCalories: 0,
      exerciseMinutes: 0,
      exerciseMinutesGoal: 0,
      exerciseCaloriesGoal: 0,
      netCalories: 0,
      remainingCalories: 0,
      protein: { consumed: 0, goal: 0 },
      carbs: { consumed: 0, goal: 0 },
      fat: { consumed: 0, goal: 0 },
      fiber: { consumed: 0, goal: 0 },
      waterConsumed: 0,
      waterGoal: 2500,
      foodEntries: [],
      supplementTotals,
      exerciseEntries: [],
      calorieBalance: { eaten: 0, burned: 0, remaining: 0, goal: 0 },
      goals: {},
      customNutrientTotals: {},
      customNutrientGoals: {},
    },
  } as unknown as ReturnType<typeof useDailySummary>;
}

function bloodPressureRange(
  readings: { systolic: number; diastolic: number }[],
  { isLoading = false }: { isLoading?: boolean } = {}
) {
  return {
    readings,
    isLoading,
    isError: false,
    refetch: jest.fn(),
  } as unknown as ReturnType<typeof useBloodPressureRange>;
}

const renderDiary = () => {
  const Wrapper = createQueryWrapper(createTestQueryClient());
  return render(
    <Wrapper>
      <SafeAreaProvider
        initialMetrics={{
          frame: { x: 0, y: 0, width: 390, height: 844 },
          insets: { top: 0, left: 0, right: 0, bottom: 0 },
        }}
      >
        <DiaryScreen navigation={mockNavigation} route={{} as never} />
      </SafeAreaProvider>
    </Wrapper>
  );
};

/**
 * The empty-state predicate pre-dates blood pressure in the Diary. A day with a logged
 * reading and nothing else has something the person recorded, so presenting it as empty
 * contradicts the Measurements tile shown directly above the illustration.
 */
describe('DiaryScreen on a blood-pressure-only day', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockBloodPressureFeatureOn = true;
  });

  it('still shows the empty day when the bloodPressure feature is off, even with a reading', () => {
    mockBloodPressureFeatureOn = false;
    mockUseDailySummary.mockReturnValue(emptySummary());
    mockUseBloodPressureRange.mockReturnValue(
      bloodPressureRange([{ systolic: 128, diastolic: 82 }])
    );
    renderDiary();

    expect(screen.getByText('Add Food')).toBeTruthy();
  });

  it('does not call the day empty while the blood pressure query is still loading', () => {
    mockUseDailySummary.mockReturnValue(emptySummary());
    mockUseBloodPressureRange.mockReturnValue(
      bloodPressureRange([], { isLoading: true })
    );
    renderDiary();

    expect(screen.queryByText('Add Food')).toBeNull();
  });

  it('does not call the day empty when a blood pressure reading was logged', () => {
    mockUseDailySummary.mockReturnValue(emptySummary());
    mockUseBloodPressureRange.mockReturnValue(
      bloodPressureRange([{ systolic: 128, diastolic: 82 }])
    );
    renderDiary();

    expect(screen.queryByText('Add Food')).toBeNull();
  });

  it('still shows the empty day when nothing at all was logged', () => {
    mockUseDailySummary.mockReturnValue(emptySummary());
    mockUseBloodPressureRange.mockReturnValue(bloodPressureRange([]));
    renderDiary();

    expect(screen.getByText('Add Food')).toBeTruthy();
  });
});
