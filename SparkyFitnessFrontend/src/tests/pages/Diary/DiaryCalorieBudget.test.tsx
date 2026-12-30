import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import type { NutrientGoalPreferenceEntry } from '@workspace/shared';
import type { DiaryWidget } from '@/pages/Diary/DiaryWidgetGrid';
import Diary from '@/pages/Diary/Diary';

const mockGoals = { calories: 1800, protein: 100, carbs: 200, fat: 60 };
let mockRemaining = 1256;
let mockCaloriePreference: NutrientGoalPreferenceEntry | undefined;
let mockIsActingOnBehalf = false;
let mockWidgetKeys: string[] = [];

jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({
    activeUserId: 'test-user',
    isActingOnBehalf: mockIsActingOnBehalf,
    hasWritePermission: () => true,
  }),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    timezone: 'UTC',
    loggingLevel: 'SILENT',
    energyUnit: 'kcal',
    convertEnergy: (value: number) => value,
  }),
}));
jest.mock('@/hooks/Settings/useNutrientGoalPreferences', () => ({
  useNutrientGoalPreferences: () => ({
    data: mockCaloriePreference ? { calories: mockCaloriePreference } : {},
  }),
}));
jest.mock('@/hooks/useDailyCompleteness', () => ({
  useDailyCompleteness: () => ({ data: [], isLoading: false }),
  useSetDailyCompletenessMutation: () => ({
    mutate: jest.fn(),
    mutateAsync: jest.fn(),
    isPending: false,
  }),
  useClearDailyCompletenessMutation: () => ({
    mutate: jest.fn(),
    mutateAsync: jest.fn(),
    isPending: false,
  }),
}));
jest.mock('@/hooks/Settings/useWebFeatures', () => ({
  useWebFeatures: () => ({
    isShown: () => true,
    isEnabled: () => true,
    isExplicitlyOn: () => false,
    hiddenCustomCategories: new Set<string>(),
  }),
}));
jest.mock('@/hooks/Reports/useCustomReports', () => ({
  useCustomReportList: () => ({ data: [] }),
}));
jest.mock('@/hooks/CheckIn/useRoutines', () => ({
  useRoutinesForDay: () => ({ data: { routines: [] } }),
  useSetRoutineDone: () => ({ mutate: jest.fn() }),
}));
jest.mock('@/hooks/Injuries/useInjuries', () => ({
  useInjuries: () => ({ data: [] }),
}));
jest.mock('@/hooks/Diary/useDailyProgress', () => ({
  useDailySummary: () => ({
    data: {
      calorieBalance: { goal: 1800, eaten: 1225, remaining: mockRemaining },
    },
  }),
}));
jest.mock('@/hooks/Diary/useFoodEntries', () => ({
  useDiaryGoals: () => ({ data: mockGoals }),
  useFoodEntries: () => ({ data: [] }),
  useFoodEntryMeals: () => ({ data: [] }),
  useCreateFoodEntryMutation: () => ({ mutateAsync: jest.fn() }),
  useDeleteFoodEntryMutation: () => ({ mutateAsync: jest.fn() }),
  useCopyFoodEntriesMutation: () => ({ mutateAsync: jest.fn() }),
  useCopySingleFoodEntryMutation: () => ({ mutate: jest.fn() }),
  useDeleteFoodEntryMealMutation: () => ({ mutateAsync: jest.fn() }),
}));
jest.mock('@/hooks/Foods/useCustomNutrients', () => ({
  useCustomNutrients: () => ({ data: [] }),
}));
jest.mock('@/hooks/Diary/useMealTypes', () => ({
  useMealTypes: () => ({ data: [] }),
}));
jest.mock('@/hooks/Challenges/useChallenges', () => ({
  useChallengesAvailable: () => ({ available: false, isLoading: false }),
  useChallenges: () => ({ data: undefined }),
}));
jest.mock('@/hooks/Achievements/useAchievements', () => ({
  useAchievementsAvailable: () => false,
  useAchievementsOverview: () => ({ data: undefined }),
}));
jest.mock('@/hooks/useGenericHealth', () => ({
  useDailyHealthMetrics: () => ({ data: [] }),
}));
jest.mock('@/hooks/Diary/useBodyBatteryStress', () => ({
  useBodyBatteryStress: () => null,
}));
jest.mock('@/hooks/Reports/useReports', () => ({
  useDailyScores: () => ({ data: undefined }),
}));
jest.mock('@/hooks/Reports/useRecoveryV4', () => ({
  useRecoveryV4: () => ({ data: undefined }),
}));
jest.mock('@/pages/Diary/DiaryWidgetGrid', () => ({
  __esModule: true,
  default: ({ widgets }: { widgets: DiaryWidget[] }) => {
    mockWidgetKeys = widgets.map((widget) => widget.key);
    return (
      <>{widgets.find((widget) => widget.key === 'nutrition')?.render()}</>
    );
  },
}));
jest.mock('@/pages/Diary/NutritionSummaryCard', () => ({
  __esModule: true,
  default: ({ calorieBudget }: { calorieBudget: number }) => (
    <output aria-label="Calorie budget">{calorieBudget}</output>
  ),
}));
jest.mock('@/pages/Diary/DailyProgress', () => () => null);
jest.mock('@/pages/Diary/WaterIntake', () => () => null);
jest.mock('@/pages/Diary/CaffeineCard', () => () => null);
jest.mock('@/pages/Diary/BloodAlcoholCard', () => () => null);
jest.mock('@/pages/Diary/MealCard', () => () => null);
jest.mock('@/pages/Diary/ExerciseCard', () => () => null);
jest.mock('@/pages/Diary/EditFoodEntryDialog', () => () => null);
jest.mock('@/pages/Diary/EditMealFoodEntryDialog', () => () => null);
jest.mock('@/pages/Diary/CopyFoodEntryDialog', () => () => null);
jest.mock('@/pages/Diary/CopyFamilyEntryDialog', () => () => null);
jest.mock('@/pages/Diary/ConvertToMealDialog', () => () => null);
jest.mock('@/pages/Diary/LogMealDialog', () => () => null);
jest.mock('@/components/FoodUnitSelector', () => () => null);
jest.mock('@/components/DayNavigator', () => () => null);
jest.mock('@/components/Health/DailyHealthMetricsCard', () => ({
  DailyHealthMetricsCard: () => null,
}));

const renderDiary = () =>
  render(
    <MemoryRouter>
      <Diary />
    </MemoryRouter>
  );

beforeEach(() => {
  mockRemaining = 1256;
  mockCaloriePreference = undefined;
  mockIsActingOnBehalf = false;
  mockWidgetKeys = [];
});

it('uses the same target ceiling plus credited activity as the energy ring', () => {
  mockCaloriePreference = {
    goalType: 'target',
    targetMin: 1600,
    targetMax: 2000,
  };
  renderDiary();
  expect(screen.getByLabelText('Calorie budget')).toHaveTextContent('2681');
});

it('does not add activity credit when the server applies a fixed budget', () => {
  mockRemaining = 575;
  mockCaloriePreference = {
    goalType: 'target',
    targetMin: 1600,
    targetMax: 2000,
  };
  renderDiary();
  expect(screen.getByLabelText('Calorie budget')).toHaveTextContent('2000');
});

it('keeps the server budget without a complete target band', () => {
  mockCaloriePreference = { goalType: 'target', targetMax: 2000 };
  renderDiary();
  expect(screen.getByLabelText('Calorie budget')).toHaveTextContent('2481');
});

it('refreshes the summary budget when the calorie preference changes', () => {
  const { rerender } = renderDiary();
  expect(screen.getByLabelText('Calorie budget')).toHaveTextContent('2481');
  mockCaloriePreference = {
    goalType: 'target',
    targetMin: 1600,
    targetMax: 2000,
  };
  rerender(
    <MemoryRouter>
      <Diary />
    </MemoryRouter>
  );
  expect(screen.getByLabelText('Calorie budget')).toHaveTextContent('2681');
});

// The server refuses the estimate to a delegate, so the card is owner only.
it('registers the blood alcohol widget for the owner only', () => {
  renderDiary();
  expect(mockWidgetKeys).toContain('bloodAlcohol');
});

it('does not register the blood alcohol widget when acting on behalf', () => {
  mockIsActingOnBehalf = true;
  renderDiary();
  expect(mockWidgetKeys).not.toContain('bloodAlcohol');
  expect(mockWidgetKeys).toContain('caffeine');
});

it('registers the weight widget for the owner only', () => {
  renderDiary();
  expect(mockWidgetKeys).toContain('weight');
});

it('does not register the weight widget when acting on behalf', () => {
  mockIsActingOnBehalf = true;
  renderDiary();
  expect(mockWidgetKeys).not.toContain('weight');
});
