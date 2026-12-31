import React from 'react';
import { RefreshControl, ScrollView } from 'react-native';
import { NavigationContext } from '@react-navigation/native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import appI18n, { RESOURCE_MAP } from '../../src/localization/i18n';
import { catalogText } from '../helpers/catalogText';
import {
  useDailySummary,
  useHealthTrends,
  useNutrientDisplayPreferences,
  usePreferences,
  useServerConnection,
  useWaterIntakeMutation,
} from '../../src/hooks';
import { useWaitingWaterSummary } from '../../src/hooks/useWaitingWaterSummary';
import * as apiClient from '../../src/services/api/apiClient';
import { type DashboardInstanceKey } from '../../src/constants/dashboardCards';
import { newDashboardCard } from '../../src/utils/dashboardLayout';
import { useDiaryDateStore } from '../../src/stores/diaryDateStore';
import DashboardScreen from '../../src/screens/DashboardScreen';
import {
  cycleSettingsQueryKey,
  cyclesQueryKey,
  dailySummaryQueryKey,
  pregnancyCurrentQueryKey,
  pregnancyOverviewQueryKey,
  serverConnectionQueryKey,
  sleepDayQueryKey,
  waterContainersQueryKey,
} from '../../src/hooks/queryKeys';
import {
  useAppPreferencesStore,
  __resetAppPreferencesStoreForTests,
} from '../../src/stores/appPreferencesStore';
import type { DailySummary } from '../../src/types/dailySummary';
import type { UserPreferences } from '../../src/types/preferences';
import { getTodayDate } from '../../src/utils/dateUtils';

// Inlined rather than imported from `@workspace/shared`'s `EMPTY_SUPPLEMENT_TOTALS`:
// babel-plugin-jest-hoist moves the `jest.mock('../../src/hooks', ...)` call below in this
// file above that import's compiled `require(...)`, which otherwise leaves it undefined.
const emptySupplementTotals = {
  calories: 0,
  protein: 0,
  carbs: 0,
  fat: 0,
  saturated_fat: 0,
  polyunsaturated_fat: 0,
  monounsaturated_fat: 0,
  trans_fat: 0,
  cholesterol: 0,
  sodium: 0,
  potassium: 0,
  dietary_fiber: 0,
  sugars: 0,
  vitamin_a: 0,
  vitamin_c: 0,
  calcium: 0,
  iron: 0,
  caffeine_mg: 0,
  alcohol_g: 0,
  custom_nutrients: {},
};

type DashboardScreenProps = React.ComponentProps<typeof DashboardScreen>;

const mockNavigation = {
  navigate: jest.fn(),
  goBack: jest.fn(),
  setOptions: jest.fn(),
  setParams: jest.fn(),
  getState: jest.fn(() => ({
    type: 'tab',
    index: 0,
    routes: [{ name: 'Dashboard' }],
  })),
  addListener: jest.fn(() => jest.fn()),
  isFocused: jest.fn(() => true),
} as unknown as DashboardScreenProps['navigation'];

const dashboardRoute = {
  key: 'Dashboard-1',
  name: 'Dashboard',
  params: undefined,
} as unknown as DashboardScreenProps['route'];

const summary: DailySummary = {
  date: '2026-10-03',
  calorieGoal: 2000,
  caloriesConsumed: 0,
  caloriesBurned: 0,
  activeCalories: 0,
  otherExerciseCalories: 0,
  netCalories: 0,
  remainingCalories: 2000,
  protein: { consumed: 0, goal: 0 },
  carbs: { consumed: 0, goal: 0 },
  fat: { consumed: 0, goal: 0 },
  fiber: { consumed: 0, goal: 0 },
  stepCalories: 0,
  exerciseMinutes: 0,
  exerciseMinutesGoal: 0,
  exerciseCaloriesGoal: 0,
  waterConsumed: 0,
  waterGoal: 0,
  waterFromFood: 0,
  foodEntries: [],
  supplementTotals: emptySupplementTotals,
  exerciseEntries: [],
  calorieBalance: {
    eaten: 0,
    burned: 0,
    remaining: 2000,
    goal: 2000,
    net: 0,
    progress: 0,
    bmr: 0,
    exerciseSource: 'none',
    tdeeProjection: null,
  },
  goals: {
    calories: 2000,
    protein: 0,
    carbs: 0,
    fat: 0,
    dietary_fiber: 0,
  },
  customNutrientTotals: {},
  customNutrientGoals: {},
};

const preferences: UserPreferences = {
  default_weight_unit: 'kg',
  water_display_unit: 'ml',
  show_net_carbs: false,
};

const emptySeries = { data: [], isLoading: false, isError: false };

const mockFamilyUsers: {
  userId: string;
  displayName: string;
  email: string | null;
  canCopy: boolean;
  accessEndDate: string | null;
}[] = [];

// Shown from late December: it needs a navigator this test does not provide.
jest.mock('../../src/components/YearInReviewCard', () => () => null);

jest.mock('../../src/components/FamilyDashboardView', () => {
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: ({ familyUser }: { familyUser: { displayName: string } }) => (
      <Text>{`Family dashboard: ${familyUser.displayName}`}</Text>
    ),
  };
});

jest.mock('../../src/hooks', () => ({
  useFamilyUsers: jest.fn(() => ({ data: mockFamilyUsers })),
  useServerConnection: jest.fn(() => ({ isConnected: true, isLoading: false })),
  useDailySummary: jest.fn(() => ({
    summary,
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  })),
  useProfile: jest.fn(() => ({ profile: {} })),
  usePreferences: jest.fn(() => ({
    preferences,
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  })),
  useWaterIntakeMutation: jest.fn(() => ({
    increment: jest.fn(),
    decrement: jest.fn(),
    unit: 'ml',
    servingVolume: 0,
    isContainersLoaded: true,
    containers: [],
    quickAddPresets: [],
    logPreset: jest.fn(),
    activeContainer: undefined,
    selectContainer: jest.fn(),
  })),
  useHealthTrends: jest.fn(() => ({
    refetch: jest.fn(),
    steps: emptySeries,
    weight: emptySeries,
    sleep: { ...emptySeries, nightsWithData: 0 },
    hydration: emptySeries,
    calories: emptySeries,
  })),
  useCustomNutrients: jest.fn(() => ({
    customNutrients: [],
    refetch: jest.fn(),
  })),
  useNutrientDisplayPreferences: jest.fn(() => ({
    summaryNutrients: [],
    refetch: jest.fn(),
  })),
  useCaffeineKinetics: jest.fn(() => ({
    kinetics: undefined,
    nowMs: Date.now(),
    isLoading: false,
    refetch: jest.fn(),
  })),
  useBloodAlcohol: jest.fn(() => ({
    estimate: undefined,
    nowMs: Date.now(),
    isLoading: false,
    refetch: jest.fn(),
  })),
  useWidgetSync: jest.fn(),
  fastingRootQueryKey: ['fasting'],
  medicationsRootQueryKey: ['medications'],
}));

jest.mock('../../src/components/CalorieRingCard', () => {
  const { Text, View } = require('react-native');
  return {
    __esModule: true,
    default: ({ note }: { note?: string | null }) => (
      <View testID="calorie-ring-card">{note && <Text>{note}</Text>}</View>
    ),
  };
});
// Shown only from Dec 26 to Jan 15; it has its own tests.
jest.mock('../../src/components/YearInReviewCard', () => () => null);
jest.mock('../../src/components/HydrationGauge', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: (props: { onIncrement?: unknown }) => (
      <View
        testID="hydration-gauge"
        accessibilityLabel={props.onIncrement ? 'can-log' : 'cannot-log'}
      />
    ),
  };
});
jest.mock('../../src/components/FastingCard', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: () => <View testID="fasting-card" />,
  };
});
jest.mock('../../src/components/SymptomsCard', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: () => <View testID="symptoms-card" />,
  };
});
// Offered from Dec 26 to Jan 15 only, so without this the suite depends on the date.
jest.mock('../../src/components/YearInReviewCard', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('../../src/hooks/useBodyBatteryStress', () => ({
  useBodyBatteryStress: () => ({ day: null, timeZone: 'UTC' }),
}));
jest.mock('../../src/hooks/useWaitingWaterSummary', () => ({
  useWaitingWaterSummary: jest.fn(() => undefined),
}));
jest.mock('../../src/hooks/useCheckInPhotos', () => ({
  useCheckInPhotoDates: jest.fn(() => ({ dates: [], isLoading: false })),
}));

// The app's feature choices, so the real useMobileFeatures runs on them.
let mockMobileChoices: Record<string, boolean> = {};
jest.mock('../../src/hooks/useFeatureChoices', () => ({
  ...jest.requireActual('../../src/hooks/useFeatureChoices'),
  useFeatureChoicesQuery: () => ({
    data: { feature_choices: { web: {}, mobile: mockMobileChoices } },
  }),
}));

const mockFetchMindfulnessDay = jest.fn();
jest.mock('../../src/services/api/mindfulnessApi', () => ({
  ...jest.requireActual('../../src/services/api/mindfulnessApi'),
  fetchMindfulnessDaySummary: (...args: unknown[]) =>
    mockFetchMindfulnessDay(...args),
}));

jest.mock('../../src/hooks/useHeaderActionColors', () => ({
  useHeaderActionColors: jest.fn(() => ({ defaultColor: '#000000' })),
}));

jest.mock('../../src/services/nativeTabBarPreference', () => ({
  useNativeIOSTabsActive: jest.fn(() => false),
}));

// Shows only around New Year, so it would make this test depend on the date.
jest.mock('../../src/components/YearInReviewCard', () => () => null);

jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: jest.fn(() => 0),
}));

jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native');
  return {
    ...actual,
    useIsFocused: () => true,
    useNavigation: () => mockNavigation,
    useFocusEffect: (callback: () => void | (() => void)) => {
      callback();
    },
  };
});

const insets = { top: 0, bottom: 0, left: 0, right: 0 };
const frame = { x: 0, y: 0, width: 390, height: 844 };

const createQueryClient = () =>
  new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

const renderDashboard = (
  queryClient: QueryClient = createQueryClient(),
  i18n = appI18n
) => {
  return render(
    <QueryClientProvider client={queryClient}>
      <SafeAreaProvider initialMetrics={{ frame, insets }}>
        <I18nextProvider i18n={i18n}>
          <NavigationContext.Provider value={mockNavigation}>
            <DashboardScreen
              navigation={mockNavigation}
              route={dashboardRoute}
            />
          </NavigationContext.Provider>
        </I18nextProvider>
      </SafeAreaProvider>
    </QueryClientProvider>
  );
};

function seedLayout(
  update: Parameters<
    ReturnType<typeof useAppPreferencesStore.getState>['updateDashboardLayout']
  >[0]
) {
  useAppPreferencesStore.setState(({ dashboardLayout }) => ({
    dashboardLayout: update(dashboardLayout),
  }));
}

function setCards(...keys: DashboardInstanceKey[]) {
  seedLayout((layout) => ({
    ...layout,
    isCustomized: true,
    pages: [
      {
        ...layout.pages[0],
        cards: keys.map((key, row) => newDashboardCard(key, row)),
      },
    ],
  }));
}

describe('DashboardScreen calorie ring', () => {
  it.each([true, false])(
    'shows the weekly budget only when it is returned for the selected day (%s)',
    (hasBudget) => {
      __resetAppPreferencesStoreForTests();
      setCards('calorieRing');
      (useDailySummary as jest.Mock).withImplementation(
        () => ({
          summary: {
            ...summary,
            calorieBalance: { ...summary.calorieBalance, eaten: 500 },
            weeklyCalorieBudget: hasBudget
              ? {
                  weekStart: '2026-09-28',
                  weekEnd: '2026-10-04',
                  daysLeft: 2,
                  baseTarget: 2000,
                  target: 2120,
                  shift: 120,
                  uncappedShift: 120,
                  limitedBy: 'none',
                  maxShift: 400,
                  maxShiftPercent: 20,
                  floor: 1500,
                  carryover: 240,
                  allowanceSoFar: 10000,
                  eatenSoFar: 9760,
                  countedDays: 5,
                  unloggedDays: 0,
                  weekBudget: 14000,
                  followsCycling: false,
                }
              : undefined,
          } satisfies DailySummary,
          isLoading: false,
          isError: false,
          refetch: jest.fn(),
        }),
        () => {
          renderDashboard();

          expect(screen.getByTestId('calorie-ring-card')).toBeOnTheScreen();
          if (hasBudget) {
            expect(screen.getByTestId('weekly-budget-used')).toHaveTextContent(
              /10,?260/
            );
          } else {
            expect(
              screen.queryByTestId('weekly-calorie-budget-card')
            ).toBeNull();
          }
        }
      );
    }
  );

  it.each(['connected', 'unreachable'])(
    'shows breastfeeding and workout refueling when the server is %s',
    (status) => {
      __resetAppPreferencesStoreForTests();
      setCards('calorieRing');
      (useServerConnection as jest.Mock).withImplementation(
        () => ({
          isConnected: status === 'connected',
          isLoading: false,
          status,
          refetch: jest.fn(),
        }),
        () => {
          (useDailySummary as jest.Mock).withImplementation(
            () => ({
              summary: {
                ...summary,
                breastfeeding: {
                  status: 'added',
                  calculatedKcal: 400,
                  addedKcal: 400,
                  source: 'calculated',
                  stage: 'months0to6',
                },
                workoutRefuel: {
                  percentage: 50,
                  workoutKcal: 400,
                  addedKcal: 200,
                },
              } satisfies DailySummary,
              isLoading: false,
              isError: false,
              refetch: jest.fn(),
            }),
            () => {
              renderDashboard();

              expect(
                screen.getByText(
                  '+400 kcal breastfeeding · +200 kcal from your workouts'
                )
              ).toBeOnTheScreen();
            }
          );
        }
      );
    }
  );
});

describe('DashboardScreen cards', () => {
  beforeEach(() => {
    mockFamilyUsers.length = 0;
    __resetAppPreferencesStoreForTests();
    // askSparky is the cheapest sibling card to render directly below Health
    // Trends (a bare Pressable, no data of its own) so the regression --
    // Health Trends missing its own bottom margin, unlike every other card --
    // is observable without mocking every other card's data dependencies.
    setCards('healthTrends', 'askSparky');
  });

  it('inspects every sample chart size without changing the saved Dashboard', async () => {
    const savedLayout = useAppPreferencesStore.getState().dashboardLayout;
    renderDashboard();

    fireEvent.press(
      screen.getByRole('button', { name: 'Inspect cards (dev)' })
    );
    fireEvent.press(await screen.findByRole('tab', { name: 'Sample chart' }));
    const lineChart = await screen.findByRole('switch', { name: 'Line chart' });
    for (const columns of [2, 3, 4]) {
      for (const rows of [1, 2, 3]) {
        expect(
          screen.getByRole('header', { name: `${columns} × ${rows}` })
        ).toBeOnTheScreen();
      }
    }

    fireEvent(lineChart, 'valueChange', true);
    expect(
      screen.getByRole('button', { name: 'Reset preview settings' })
    ).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('tab', { name: 'Calorie Summary' }));
    fireEvent.press(screen.getByRole('tab', { name: 'Sample chart' }));
    expect(
      screen.getByRole('button', { name: 'Reset preview settings' })
    ).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Back to Dashboard' }));

    expect(screen.queryByRole('tab', { name: 'Sample chart' })).toBeNull();
    expect(useAppPreferencesStore.getState().dashboardLayout).toBe(savedLayout);
  });

  it('does not expose the card inspector in production', () => {
    const development = global.__DEV__;
    try {
      global.__DEV__ = false;
      renderDashboard();
      expect(
        screen.queryByRole('button', { name: 'Inspect cards (dev)' })
      ).toBeNull();
    } finally {
      global.__DEV__ = development;
    }
  });

  it('offers editing when the only card has no Body Battery or stress readings', () => {
    setCards('bodyBatteryStress');
    renderDashboard();

    expect(screen.getByRole('button', { name: 'Edit page' })).toBeOnTheScreen();
  });

  it('opens the share screen from the logging streak card', () => {
    setCards('shareLoggingStreak');
    renderDashboard();

    fireEvent.press(
      screen.getByRole('button', { name: 'Share logging streak' })
    );
    expect(mockNavigation.navigate).toHaveBeenCalledWith('ShareCard', {
      request: { kind: 'streak' },
    });
  });

  it('hides the logging streak action when the page has no share card', () => {
    setCards();
    renderDashboard();

    expect(
      screen.queryByRole('button', { name: 'Share logging streak' })
    ).toBeNull();
  });

  it.each([
    ['de', 'Short test label'],
    ['fr', catalogText('fr', 'nutrients.netCarbs')],
  ])(
    'uses the short label or the local full name in %s',
    async (lng, label) => {
      const i18n = createInstance();
      await i18n.init({
        lng,
        fallbackLng: 'en',
        resources: {
          en: RESOURCE_MAP.en,
          de: {
            translation: {
              nutrients: {
                netCarbs: catalogText('de', 'nutrients.netCarbs'),
                netCarbs_short: 'Short test label',
              },
            },
          },
          // A locale that has not translated the short variant yet.
          fr: {
            translation: {
              nutrients: { netCarbs: catalogText('fr', 'nutrients.netCarbs') },
            },
          },
        },
      });
      setCards('macros');
      const loaded = {
        isLoading: false,
        isError: false,
        error: null,
        refetch: jest.fn(),
      };
      const previousPreferences = jest
        .mocked(usePreferences)
        .getMockImplementation()!;
      const previousNutrients = jest
        .mocked(useNutrientDisplayPreferences)
        .getMockImplementation()!;
      const previousSummary = jest
        .mocked(useDailySummary)
        .getMockImplementation()!;
      try {
        jest.mocked(usePreferences).mockReturnValue({
          ...loaded,
          preferences: { ...preferences, show_net_carbs: true },
        });
        jest.mocked(useNutrientDisplayPreferences).mockReturnValue({
          ...loaded,
          preferences: [],
          summaryNutrients: ['protein', 'carbs'],
        });
        jest.mocked(useDailySummary).mockReturnValue({
          ...loaded,
          dataUpdatedAt: 0,
          summary: {
            ...summary,
            supplementTotals: { ...emptySupplementTotals, carbs: 140 },
            carbs: { consumed: 140, goal: 240 },
            fiber: { consumed: 11, goal: 25 },
          },
        });

        renderDashboard(createQueryClient(), i18n);

        expect(screen.getByText(label)).toBeTruthy();
        expect(screen.getByText('129g / 215g')).toBeTruthy();
      } finally {
        jest.mocked(usePreferences).mockImplementation(previousPreferences);
        jest
          .mocked(useNutrientDisplayPreferences)
          .mockImplementation(previousNutrients);
        jest.mocked(useDailySummary).mockImplementation(previousSummary);
      }
    }
  );

  it.each(['summary', 'preferences'])(
    'retries the active Dashboard dependencies when %s fails',
    (failed) => {
      setCards('calorieRing', 'macros');
      const query = (name: string) => ({
        isLoading: false,
        isError: failed === name,
        error: failed === name ? new Error('Request failed') : null,
        refetch: jest.fn(),
      });
      const daily = query('summary');
      const prefs = query('preferences');
      const previousPreferences = jest
        .mocked(usePreferences)
        .getMockImplementation()!;
      const previousSummary = jest
        .mocked(useDailySummary)
        .getMockImplementation()!;
      try {
        jest.mocked(useDailySummary).mockReturnValue({
          ...daily,
          summary: daily.isError ? undefined : summary,
          dataUpdatedAt: 0,
        });
        jest.mocked(usePreferences).mockReturnValue({
          ...prefs,
          preferences: prefs.isError ? undefined : preferences,
        });
        renderDashboard();
        fireEvent.press(screen.getByText('Retry'));

        expect(daily.refetch).toHaveBeenCalledTimes(1);
        expect(prefs.refetch).toHaveBeenCalledTimes(1);
      } finally {
        jest.mocked(usePreferences).mockImplementation(previousPreferences);
        jest.mocked(useDailySummary).mockImplementation(previousSummary);
      }
    }
  );

  it('keeps the version warning and retry action scrollable when the summary fails', async () => {
    const connection = useServerConnection as jest.Mock;
    const previousConnection = connection.getMockImplementation();
    const daily = useDailySummary as jest.Mock;
    const previousSummary = daily.getMockImplementation();
    setCards('calorieRing', 'healthTrends');
    const fetch = jest
      .spyOn(apiClient, 'apiFetch')
      .mockResolvedValue({ version: '2.0.0' });
    connection.mockReturnValue({
      isConnected: true,
      isLoading: false,
      connectedServer: {
        id: 'error',
        url: 'https://a.example.com',
        apiKey: '',
      },
    });
    daily.mockReturnValue({ isError: true, refetch: jest.fn() });
    try {
      const view = renderDashboard();
      const warning = await screen.findByText('App update recommended');
      const scroll = view
        .UNSAFE_getAllByType(ScrollView)
        .find(
          (node) =>
            within(node).queryByText('App update recommended') === warning
        );
      expect(
        scroll?.props.contentContainerStyle.paddingBottom
      ).toBeGreaterThanOrEqual(80);
      expect(within(scroll!).getByText('Retry')).toBeTruthy();
      view.unmount();
    } finally {
      fetch.mockRestore();
      connection.mockImplementation(previousConnection);
      daily.mockImplementation(previousSummary);
    }
  });

  it('keeps one version probe in flight across uncached day changes', () => {
    const connection = useServerConnection as jest.Mock;
    const previousConnection = connection.getMockImplementation();
    const daily = useDailySummary as jest.Mock;
    const previousSummary = daily.getMockImplementation();
    setCards('calorieRing', 'healthTrends');
    const originalDate = useDiaryDateStore.getState().selectedDate;
    const fetch = jest
      .spyOn(apiClient, 'apiFetch')
      .mockResolvedValue({ version: '2.0.0' });
    connection.mockReturnValue({
      isConnected: true,
      isLoading: false,
      connectedServer: { id: 'a', url: 'https://a.example.com', apiKey: '' },
    });
    try {
      const view = renderDashboard();
      expect(screen.getByText('Health Trends')).toBeTruthy();
      daily.mockReturnValue({ isLoading: true });
      act(() => useDiaryDateStore.getState().goToPreviousDay());
      expect(screen.queryByText('Health Trends')).toBeNull();
      daily.mockImplementation(previousSummary);
      act(() => useDiaryDateStore.getState().goToNextDay());
      expect(screen.getByText('Health Trends')).toBeTruthy();
      const probes = fetch.mock.calls.filter(
        ([options]) => options.endpoint === '/api/version/current'
      );
      expect(probes).toHaveLength(1);
      expect(probes[0][0].signal?.aborted).toBe(false);
      view.unmount();
    } finally {
      fetch.mockRestore();
      connection.mockImplementation(previousConnection);
      daily.mockImplementation(previousSummary);
      act(() => useDiaryDateStore.getState().setSelectedDate(originalDate));
    }
  });

  it('switches page data without changing the date and leaves inactive queries disabled', () => {
    seedLayout((layout) => ({
      ...layout,
      isCustomized: true,
      pages: [
        { ...layout.pages[0], cards: [newDashboardCard('askSparky')] },
        {
          ...layout.pages[0],
          id: 'training',
          name: 'Training',
          cards: [newDashboardCard('healthTrends')],
        },
      ],
    }));
    const date = useDiaryDateStore.getState().selectedDate;
    renderDashboard();
    expect(screen.queryByText('Health Trends')).toBeNull();
    expect(jest.mocked(useHealthTrends)).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: false })
    );
    fireEvent.press(screen.getByRole('tab', { name: 'Training' }));
    expect(screen.getByText('Health Trends')).toBeTruthy();
    expect(jest.mocked(useHealthTrends)).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: true })
    );
    expect(useDiaryDateStore.getState().selectedDate).toBe(date);
    act(() => useDiaryDateStore.getState().goToPreviousDay());
    expect(
      screen.getByRole('tab', { name: 'Training' }).props.accessibilityState
        .selected
    ).toBe(true);
    fireEvent(screen.getByRole('tab', { name: 'Training' }), 'longPress');
    expect(mockNavigation.navigate).toHaveBeenCalledWith(
      'DashboardPageEditor',
      { pageId: 'training' }
    );
    act(() => useDiaryDateStore.getState().setSelectedDate(date));
  });

  it('restores a selected page on launch when Last used page is selected', () => {
    seedLayout((layout) => ({
      ...layout,
      openingMode: 'lastUsed',
      lastUsedPageId: 'sleep',
      pages: [
        { ...layout.pages[0], cards: [newDashboardCard('askSparky')] },
        {
          ...layout.pages[0],
          id: 'sleep',
          name: 'Sleep',
          cards: [newDashboardCard('healthTrends')],
        },
      ],
    }));
    renderDashboard();
    expect(
      screen.getByRole('tab', { name: 'Sleep' }).props.accessibilityState
        .selected
    ).toBe(true);
  });

  it('offers editing from an empty Dashboard page', () => {
    setCards();
    renderDashboard();
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    fireEvent.press(screen.getByRole('button', { name: 'Edit page' }));
    expect(mockNavigation.navigate).toHaveBeenCalledWith(
      'DashboardPageEditor',
      { pageId: 'home' }
    );
  });

  it('wraps the Health Trends card in a view carrying the shared card bottom margin', () => {
    renderDashboard();

    const heading = screen.getByText('Health Trends');
    // Walk up to the nearest ancestor `View` -- the card's own wrapper -- since
    // intermediate host nodes between the `Text` and that `View` carry the
    // `Text`'s own className rather than the wrapper's.
    let node = heading.parent;
    while (node && node.type !== 'View') {
      node = node.parent;
    }

    expect(node?.props.className).toContain('mb-3');
  });

  it('links to the Reports page from the Health Trends heading', () => {
    renderDashboard();

    fireEvent.press(screen.getByTestId('dashboard-reports-link'));

    expect(mockNavigation.navigate).toHaveBeenCalledWith('Reports');
  });

  it('hides the family toggle when no one shares a dashboard', () => {
    renderDashboard();

    expect(screen.queryByLabelText('Show family dashboard')).toBeNull();
  });

  it('toggles the dashboard between you and your only family member', () => {
    mockFamilyUsers.push({
      userId: 'family-1',
      displayName: 'Sam',
      email: null,
      canCopy: false,
      accessEndDate: null,
    });
    renderDashboard();

    fireEvent.press(screen.getByLabelText('Show family dashboard'));
    expect(screen.getByText('Family dashboard: Sam')).toBeTruthy();

    fireEvent.press(screen.getByLabelText('Show my dashboard'));
    expect(screen.queryByText('Family dashboard: Sam')).toBeNull();
    expect(screen.getByText('Health Trends')).toBeTruthy();
  });
});

describe('DashboardScreen while fasting is turned off in Features', () => {
  // The app's own choices, as the server would answer them (read through the
  // mocked useFeatureChoicesQuery).
  const setFastingChoice = (on: boolean) => {
    mockMobileChoices = { fasting: on };
  };
  afterEach(() => {
    mockMobileChoices = {};
  });

  beforeEach(() => {
    __resetAppPreferencesStoreForTests();
    setCards('fasting', 'askSparky');
  });

  it('shows the Fasting card while fasting is on', () => {
    setFastingChoice(true);
    renderDashboard();
    expect(screen.getByTestId('fasting-card')).toBeTruthy();
  });

  it('reads the running fast again when shown, with the Fasting card hidden too', () => {
    setCards('askSparky');
    setFastingChoice(true);
    const queryClient = createQueryClient();
    const refetch = jest.spyOn(queryClient, 'refetchQueries');
    renderDashboard(queryClient);

    expect(screen.queryByTestId('fasting-card')).toBeNull();
    expect(refetch).toHaveBeenCalledWith(
      { queryKey: ['fasting', 'current'], type: 'active' },
      { cancelRefetch: false }
    );
  });

  it('leaves the Fasting card out, and keeps its place and switch', () => {
    setFastingChoice(false);
    renderDashboard();

    expect(screen.queryByTestId('fasting-card')).toBeNull();
    const state = useAppPreferencesStore.getState();
    expect(state.dashboardLayout.pages[0].cards[0]).toMatchObject({
      cardKey: 'fasting',
      row: 0,
    });
  });
});

describe('DashboardScreen with the server unreachable', () => {
  beforeEach(() => {
    __resetAppPreferencesStoreForTests();
    setCards('hydration');
    (useServerConnection as jest.Mock).mockReturnValue({
      isConnected: false,
      isLoading: false,
      status: 'unreachable',
      refetch: jest.fn(),
    });
  });

  afterEach(() => {
    (useServerConnection as jest.Mock).mockReturnValue({
      isConnected: true,
      isLoading: false,
    });
  });

  it('shows the day kept on the phone, with the offline strip and the water card', () => {
    renderDashboard();

    expect(screen.getByTestId('offline-banner')).toBeTruthy();
    // The water card is there to press, from the phone's containers.
    expect(useWaterIntakeMutation).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: true })
    );
    expect(screen.queryByTestId('dashboard-reports-link')).toBeNull();
  });
  describe('on a day with no saved summary', () => {
    const waitingOnly: DailySummary = {
      ...summary,
      calorieGoal: 0,
      remainingCalories: 0,
      waterConsumed: 250,
      waterFromFood: 250,
      foodEntries: [
        { id: 'queued-drink' } as DailySummary['foodEntries'][number],
      ],
      goals: { ...summary.goals, calories: 0 },
    };

    beforeEach(() => {
      setCards('calorieRing', 'hydration');
      (useDailySummary as jest.Mock).mockReturnValue({
        summary: undefined,
        isLoading: false,
        isError: true,
        refetch: jest.fn(),
      });
      (useWaitingWaterSummary as jest.Mock).mockReturnValue(waitingOnly);
    });

    afterEach(() => {
      (useDailySummary as jest.Mock).mockReturnValue({
        summary,
        isLoading: false,
        isError: false,
        refetch: jest.fn(),
      });
      (useWaitingWaterSummary as jest.Mock).mockReturnValue(undefined);
    });

    it('keeps the water controls and hides the calorie card even with a food-linked drink waiting', () => {
      renderDashboard();

      expect(
        screen.getByTestId('hydration-gauge').props.accessibilityLabel
      ).toBe('can-log');
      expect(screen.queryByTestId('calorie-ring-card')).toBeNull();
    });
  });

  it('still shows the calorie card for a day the phone has saved', () => {
    setCards('calorieRing', 'hydration');
    renderDashboard();

    expect(screen.getByTestId('calorie-ring-card')).toBeTruthy();
  });
});

describe('DashboardScreen Mindfulness card (#3487)', () => {
  beforeEach(() => {
    __resetAppPreferencesStoreForTests();
    // Only the Mindfulness card among the cards with data of their own.
    setCards('mindfulness');
    mockMobileChoices = {};
    mockFetchMindfulnessDay.mockReset();
    mockFetchMindfulnessDay.mockResolvedValue({
      sessions: [],
      total_mindful_minutes: 0,
    });
  });

  const card = () => screen.queryByLabelText('Open mindfulness details');

  it('shows the card and fetches the day while mindfulness is on', async () => {
    renderDashboard();

    expect(card()).toBeTruthy();
    await waitFor(() => expect(mockFetchMindfulnessDay).toHaveBeenCalled());
  });

  it('neither shows the card nor fetches the day while mindfulness is off in the app', async () => {
    mockMobileChoices = { mindfulness: false };
    renderDashboard();
    await act(async () => {});

    expect(card()).toBeNull();
    expect(mockFetchMindfulnessDay).not.toHaveBeenCalled();
  });

  it('does not fetch the day while the card is hidden in Dashboard settings', async () => {
    setCards('askSparky');
    renderDashboard();
    await act(async () => {});

    expect(card()).toBeNull();
    expect(mockFetchMindfulnessDay).not.toHaveBeenCalled();
  });
});

describe('DashboardScreen Symptoms card (#3487)', () => {
  beforeEach(() => {
    __resetAppPreferencesStoreForTests();
    // Only the Symptoms card among the cards with data of their own.
    setCards('symptoms');
    mockMobileChoices = {};
  });
  afterEach(() => {
    mockMobileChoices = {};
  });

  it('shows the Symptoms card while symptoms is on', () => {
    renderDashboard();
    expect(screen.getByTestId('symptoms-card')).toBeTruthy();
  });

  it('leaves the Symptoms card out while symptoms is off in the app, and keeps its place and switch', () => {
    mockMobileChoices = { symptoms: false };
    renderDashboard();

    expect(screen.queryByTestId('symptoms-card')).toBeNull();
    const state = useAppPreferencesStore.getState();
    expect(state.dashboardLayout.pages[0].cards[0]).toMatchObject({
      cardKey: 'symptoms',
      row: 0,
    });
  });
});

// #3864: cycle is one switch for the whole account; the website or another
// phone can turn it on or off while this one shows the Dashboard.
describe('DashboardScreen pull to refresh', () => {
  beforeEach(() => {
    __resetAppPreferencesStoreForTests();
    setCards('healthTrends', 'cycle');
  });

  it('offsets pull to refresh by the measured header with page tabs', () => {
    seedLayout((layout) => ({
      ...layout,
      pages: [
        ...layout.pages,
        { ...layout.pages[0], id: 'training', name: 'Training', cards: [] },
      ],
    }));
    const view = renderDashboard();
    const header = screen.getByTestId('hideable-header-content');

    expect(
      within(header).getByRole('tab', { name: 'Training' })
    ).toBeOnTheScreen();
    fireEvent(header, 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 140 } },
    });

    expect(view.UNSAFE_getByType(RefreshControl).props.progressViewOffset).toBe(
      140
    );
  });

  it('refreshes preferences and sleep on a Sleep Snapshot-only page', async () => {
    setCards('sleepSnapshot');
    const date = useDiaryDateStore.getState().selectedDate;
    const queryClient = createQueryClient();
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const refetch = jest.fn();

    await jest.mocked(usePreferences).withImplementation(
      () => ({
        preferences,
        isLoading: false,
        isError: false,
        error: null,
        refetch,
      }),
      async () => {
        const view = renderDashboard(queryClient);
        await act(async () => {
          await view.UNSAFE_getByType(RefreshControl).props.onRefresh();
        });

        expect(refetch).toHaveBeenCalledTimes(1);
        expect(invalidate).toHaveBeenCalledWith(
          expect.objectContaining({ queryKey: sleepDayQueryKey(date) })
        );
      }
    );
  });

  it.each([
    ['askSparky', 'past', false],
    ['calorieRing', 'today', false],
    ['calorieRing', 'past', true],
    ['bodyBatteryStress', 'today', false],
  ] as const)(
    'refreshes the summary queries once on a %s page showing %s',
    async (card, day, refreshPastDay) => {
      const today = getTodayDate();
      const past = '2024-06-15';
      const previousDate = useDiaryDateStore.getState().selectedDate;
      useDiaryDateStore
        .getState()
        .setSelectedDate(day === 'today' ? today : past);
      setCards(card);
      const queryClient = createQueryClient();
      const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
      const view = renderDashboard(queryClient);

      try {
        await act(async () => {
          await view.UNSAFE_getByType(RefreshControl).props.onRefresh();
        });

        const refreshedSummaries = invalidate.mock.calls
          .map(([filters]) => filters)
          .filter((filters) => filters?.queryKey?.[0] === 'dailySummary');
        expect(refreshedSummaries).toEqual([
          { queryKey: dailySummaryQueryKey(today), type: 'active' },
          ...(refreshPastDay
            ? [{ queryKey: dailySummaryQueryKey(past), type: 'active' }]
            : []),
        ]);
      } finally {
        view.unmount();
        useDiaryDateStore.getState().setSelectedDate(previousDate);
      }
    }
  );

  it('reloads the cycle settings and what the cycle card shows', async () => {
    const queryClient = createQueryClient();
    queryClient.setQueryData(serverConnectionQueryKey, true);
    queryClient.setQueryData(cycleSettingsQueryKey, { enabled: true });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const { UNSAFE_getByType } = renderDashboard(queryClient);

    const refresh = UNSAFE_getByType(RefreshControl);
    await act(async () => {
      await refresh.props.onRefresh();
    });

    expect(invalidate).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: waterContainersQueryKey })
    );
    expect(invalidate).toHaveBeenCalledWith(
      { queryKey: cycleSettingsQueryKey, exact: true },
      { cancelRefetch: false }
    );
    for (const queryKey of [
      cyclesQueryKey,
      pregnancyCurrentQueryKey,
      pregnancyOverviewQueryKey,
    ]) {
      expect(invalidate).toHaveBeenCalledWith({ queryKey, type: 'active' });
    }
  });
});
