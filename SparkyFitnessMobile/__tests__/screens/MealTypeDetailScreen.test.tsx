import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render } from '@testing-library/react-native';
import { Platform } from 'react-native';
import MealTypeDetailScreen from '../../src/screens/MealTypeDetailScreen';
import {
  useDailySummary,
  useServerConnection,
  useMealTypes,
} from '../../src/hooks';
import { usePreferences } from '../../src/hooks/usePreferences';
import { useCopyFoodEntries } from '../../src/hooks/useCopyFoodEntries';
import { useScreenHeader } from '../../src/hooks/useScreenHeader';
import { notifyAccountChanged } from '../../src/offline/events';
import type { FoodRowSelection } from '../../src/components/SwipeableFoodRow';
import type { CopyMealSheetRef } from '../../src/components/CopyMealSheet';
import type { FoodEntry } from '../../src/types/foodEntries';
import type { MealType } from '../../src/types/mealTypes';
import type { DailyGoals } from '../../src/types/goals';
import type { RootStackScreenProps } from '../../src/types/navigation';

type ScreenProps = RootStackScreenProps<'MealTypeDetail'>;

const mockPresentMealMove = jest.fn();
const mockDismissMealCopy = jest.fn();
const mockDismissMealMove = jest.fn();

const mockNavigation = {
  navigate: jest.fn(),
  goBack: jest.fn(),
  setOptions: jest.fn(),
  addListener: jest.fn(() => jest.fn()),
} as unknown as ScreenProps['navigation'];

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNavigation,
}));

jest.mock('../../src/hooks', () => ({
  useNutrientDisplayPreferences: jest.fn(() => ({ preferences: [] })),
  useDailySummary: jest.fn(),
  useServerConnection: jest.fn(),
  useMealTypes: jest.fn(),
}));

jest.mock('../../src/hooks/useMealCopy', () => ({
  useMealCopy: () => ({ copy: jest.fn(), isPending: false }),
}));

jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: jest.fn(),
}));

jest.mock('../../src/hooks/useCopyFoodEntries', () => ({
  useCopyFoodEntries: jest.fn(),
}));

jest.mock('../../src/hooks/useScreenHeader', () => {
  const ReactModule = require('react');
  const { Pressable } = require('react-native');
  return {
    useScreenHeader: jest.fn(
      (config: {
        right?:
          | {
              accessibilityLabel?: string;
              onPress?: () => void;
              items?: { label: string; onPress: () => void }[];
            }
          | {
              accessibilityLabel?: string;
              onPress?: () => void;
              items?: { label: string; onPress: () => void }[];
            }[];
      }) => {
        const items = Array.isArray(config.right)
          ? config.right
          : config.right
            ? [config.right]
            : [];
        return ReactModule.createElement(
          ReactModule.Fragment,
          null,
          items
            .flatMap(
              (item) =>
                item.items?.map((action) => ({
                  accessibilityLabel: action.label,
                  onPress: action.onPress,
                })) ?? [item]
            )
            .map((item, i) =>
              ReactModule.createElement(Pressable, {
                key: i,
                accessibilityLabel: item.accessibilityLabel,
                onPress: item.onPress,
              })
            )
        );
      }
    ),
  };
});

jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: () => 0,
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('../../src/components/ServingAdjustSheet', () => {
  const ReactModule = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ReactModule.forwardRef(() => <View testID="serving-sheet" />),
  };
});

jest.mock('../../src/components/CopyMealSheet', () => {
  const ReactModule = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ReactModule.forwardRef(
      (
        { entries }: { entries?: unknown },
        ref: React.Ref<CopyMealSheetRef>
      ) => {
        ReactModule.useImperativeHandle(ref, () => ({
          present: entries ? mockPresentMealMove : jest.fn(),
          dismiss: entries ? mockDismissMealMove : mockDismissMealCopy,
        }));
        return <View testID={entries ? 'move-sheet' : 'copy-sheet'} />;
      }
    ),
  };
});

jest.mock('../../src/components/FoodNutritionSummary', () => {
  const { Text, View } = require('react-native');
  return {
    __esModule: true,
    default: ({
      name,
      calorieGoal,
    }: {
      name?: string;
      calorieGoal?: number;
    }) => (
      <View testID="nutrition-summary">
        <Text>{name}</Text>
        {calorieGoal != null ? <Text>{`/ ${calorieGoal}`}</Text> : null}
      </View>
    ),
  };
});

const mockSwipeableFoodRow = jest.fn();

jest.mock('../../src/components/SwipeableFoodRow', () => {
  const { Pressable } = require('react-native');
  return {
    __esModule: true,
    default: (props: {
      entry?: FoodEntry;
      selection?: FoodRowSelection;
      reserveThumbnailSpace?: boolean;
    }) => {
      mockSwipeableFoodRow(props);
      return (
        <Pressable testID="food-row" onLongPress={props.selection?.onToggle} />
      );
    },
  };
});

jest.mock('../../src/components/Icon', () => {
  const { View } = require('react-native');
  return { __esModule: true, default: () => <View testID="icon" /> };
});

const mockUseDailySummary = useDailySummary as jest.MockedFunction<
  typeof useDailySummary
>;
const mockUseServerConnection = useServerConnection as jest.MockedFunction<
  typeof useServerConnection
>;
const mockUseMealTypes = useMealTypes as jest.MockedFunction<
  typeof useMealTypes
>;
const mockUsePreferences = usePreferences as jest.MockedFunction<
  typeof usePreferences
>;
const mockUseCopyFoodEntries = useCopyFoodEntries as jest.MockedFunction<
  typeof useCopyFoodEntries
>;

const mealTypes: MealType[] = [
  {
    id: 'sys-b',
    name: 'breakfast',
    sort_order: 0,
    user_id: null,
    created_at: '',
    is_visible: true,
    show_in_quick_log: true,
  },
  {
    id: 'custom-pw',
    name: 'Pre-Workout',
    sort_order: 0,
    user_id: 'user1',
    created_at: '',
    is_visible: true,
    show_in_quick_log: true,
  },
  // A CUSTOM category deliberately named like a system type.
  {
    id: 'custom-d',
    name: 'dinner',
    sort_order: 2,
    user_id: 'user1',
    created_at: '',
    is_visible: true,
    show_in_quick_log: true,
  },
];

const entry = (
  id: string,
  meal_type_id: string,
  meal_type: string
): FoodEntry => ({ id, meal_type_id, meal_type }) as FoodEntry;

const setSummary = (
  foodEntries: FoodEntry[],
  extras?: { goals?: DailyGoals | null; calorieGoal?: number }
) => {
  mockUseDailySummary.mockReturnValue({
    summary: {
      foodEntries,
      exerciseEntries: [],
      goals: extras?.goals ?? null,
      calorieGoal: extras?.calorieGoal ?? 0,
    },
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  } as never);
};

const renderScreen = (params: ScreenProps['route']['params']) => {
  mockUseMealTypes.mockReturnValue({
    mealTypes,
    allMealTypes: [
      ...mealTypes,
      { ...mealTypes[1], id: 'hidden', name: 'Brunch', is_visible: false },
    ],
    defaultMealTypeId: 'sys-b',
  } as never);
  mockUseServerConnection.mockReturnValue({
    isConnected: true,
    isLoading: false,
  } as never);
  mockUsePreferences.mockReturnValue({
    preferences: {},
    isLoading: false,
  } as never);
  mockUseCopyFoodEntries.mockReturnValue({
    copyMeal: jest.fn(),
    isPending: false,
  } as never);
  const client = new QueryClient();
  return render(
    <MealTypeDetailScreen
      navigation={mockNavigation}
      route={{ key: 'MealTypeDetail-key', name: 'MealTypeDetail', params }}
    />,
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    }
  );
};

describe('MealTypeDetailScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setSummary([
      entry('1', 'custom-pw', 'Pre-Workout'),
      entry('2', 'sys-b', 'breakfast'),
    ]);
  });

  it('opens Move for the whole meal on iOS and switches the native header while selecting', () => {
    const os = jest.replaceProperty(Platform, 'OS', 'ios');
    try {
      const view = renderScreen({
        date: '2026-01-01',
        mealTypeId: 'sys-b',
        mealType: 'breakfast',
        mealLabel: 'Breakfast',
      });

      fireEvent.press(view.getByLabelText('Move meal'));
      expect(mockPresentMealMove).toHaveBeenCalledWith(
        '2026-01-01',
        'sys-b',
        'breakfast'
      );

      fireEvent(view.getByTestId('food-row'), 'longPress');
      const header = jest.mocked(useScreenHeader).mock.lastCall?.[0];
      expect(header).toMatchObject({
        title: '1 selected',
        nativeTitle: '1 selected',
        left: { kind: 'dismiss', accessibilityLabel: 'Cancel' },
        right: [
          { kind: 'icon', accessibilityLabel: 'Copy' },
          { kind: 'icon', accessibilityLabel: 'Time' },
          { kind: 'icon', accessibilityLabel: 'Move' },
          { kind: 'icon', accessibilityLabel: 'Delete' },
        ],
        nativeOptions: { headerBackVisible: false, gestureEnabled: false },
      });
      expect(view.getByLabelText('Move')).toBeTruthy();
      expect(view.getByLabelText('Delete')).toBeTruthy();

      const cancel = header?.left;
      if (cancel?.kind !== 'dismiss') throw new Error('Expected Cancel action');
      act(() => cancel.onPress());
      expect(jest.mocked(useScreenHeader).mock.lastCall?.[0]).toMatchObject({
        nativeTitle: 'Breakfast',
        left: { kind: 'back' },
        nativeOptions: { headerBackVisible: true, gestureEnabled: true },
      });
      expect(view.getByLabelText('Move meal')).toBeTruthy();
    } finally {
      os.restore();
    }
  });

  it('dismisses the meal copy sheet on account change without waiting for a copy result', () => {
    const view = renderScreen({
      date: '2026-01-01',
      mealTypeId: 'custom-pw',
      mealType: 'Pre-Workout',
    });
    fireEvent.press(view.getByLabelText('Copy meal to another day'));
    expect(mockDismissMealCopy).not.toHaveBeenCalled();

    act(() => notifyAccountChanged());

    expect(mockDismissMealCopy).toHaveBeenCalledTimes(1);
    expect(mockDismissMealMove).not.toHaveBeenCalled();
  });

  it('opens recipient selection for the own canonical meal and preserves the other-day action', () => {
    const view = renderScreen({
      date: '2026-01-01',
      mealTypeId: 'custom-pw',
      mealType: 'Pre-Workout',
    });
    expect(view.getByLabelText('Copy meal to another day')).toBeTruthy();
    fireEvent.press(view.getByLabelText('Copy to family'));
    expect(mockNavigation.navigate).toHaveBeenCalledWith('FamilyMembers', {
      copySource: {
        sourceDate: '2026-01-01',
        mealTypeId: 'custom-pw',
        mealTypeName: 'Pre-Workout',
      },
    });
  });

  it('does not offer family copying for an empty meal', () => {
    setSummary([]);
    const view = renderScreen({
      date: '2026-01-01',
      mealTypeId: 'custom-pw',
      mealType: 'Pre-Workout',
    });
    expect(view.queryByLabelText('Copy to family')).toBeNull();
  });

  it('filters entries by canonical meal type id and renders the literal custom label', () => {
    const view = renderScreen({
      date: '2026-01-01',
      mealTypeId: 'custom-pw',
      mealType: 'Pre-Workout',
    });

    expect(view.getByText('Pre-Workout')).toBeTruthy();
    expect(view.getAllByTestId('food-row')).toHaveLength(1);
  });

  it('renders the localized system label when filtering a system type by id', () => {
    const view = renderScreen({
      date: '2026-01-01',
      mealTypeId: 'sys-b',
      mealType: 'breakfast',
    });

    expect(view.getByText('Breakfast')).toBeTruthy();
    expect(view.getAllByTestId('food-row')).toHaveLength(1);
  });

  it('includes legacy entries that uniquely match a hidden category', () => {
    setSummary([
      entry('1', 'hidden', 'Brunch'),
      { id: '2', meal_type: ' brunch ' } as FoodEntry,
      entry('3', 'gone-id', 'Brunch'),
    ]);
    const view = renderScreen({
      date: '2026-01-01',
      mealTypeId: 'hidden',
      mealType: 'Brunch',
    });

    expect(view.getAllByTestId('food-row')).toHaveLength(2);
    const renderedIds = mockSwipeableFoodRow.mock.calls.map(
      ([props]) => (props.entry as FoodEntry).id
    );
    expect(new Set(renderedIds)).toEqual(new Set(['1', '2']));
  });

  it('falls back to the literal historical name for a deleted type', () => {
    setSummary([entry('9', 'gone-id', 'Gone Meal')]);
    const view = renderScreen({
      date: '2026-01-01',
      mealTypeId: 'gone-id',
      mealType: 'Gone Meal',
      mealLabel: 'Gone Meal',
    });

    expect(view.getByText('Gone Meal')).toBeTruthy();
    expect(view.getAllByTestId('food-row')).toHaveLength(1);
  });

  it('resolves the label from the active type when only the id is passed', () => {
    const view = renderScreen({ date: '2026-01-01', mealTypeId: 'custom-pw' });

    expect(view.getByText('Pre-Workout')).toBeTruthy();
  });

  it('renders a custom type named dinner literally and filters by its id', () => {
    setSummary([
      entry('1', 'custom-d', 'dinner'),
      entry('2', 'sys-b', 'breakfast'),
    ]);
    const view = renderScreen({
      date: '2026-01-01',
      mealTypeId: 'custom-d',
      mealType: 'dinner',
    });

    // Literal custom name — never the localized system "Kolacja"/"Dinner".
    expect(view.getByText('dinner')).toBeTruthy();
    expect(view.queryByText('Dinner')).toBeNull();
    expect(view.getAllByTestId('food-row')).toHaveLength(1);
  });

  it('Add Food header action navigates to FoodSearch preserving the canonical mealTypeId', () => {
    const view = renderScreen({
      date: '2026-01-01',
      mealTypeId: 'custom-pw',
      mealType: 'Pre-Workout',
    });
    fireEvent.press(view.getByLabelText('Add Food'));
    expect(mockNavigation.navigate).toHaveBeenCalledWith('FoodSearch', {
      date: '2026-01-01',
      mealTypeId: 'custom-pw',
      returnRoute: 'MealTypeDetail',
    });
  });

  it('Add Food never passes a stale hidden/deleted id (resolvedType missing -> no id)', () => {
    const view = renderScreen({
      date: '2026-01-01',
      mealTypeId: 'gone-id',
      mealType: 'Old Custom',
    });
    fireEvent.press(view.getByLabelText('Add Food'));
    expect(mockNavigation.navigate).toHaveBeenCalledWith('FoodSearch', {
      date: '2026-01-01',
      mealTypeId: undefined,
      returnRoute: 'MealTypeDetail',
    });
  });

  it('a custom type shows the target calories configured for it', () => {
    setSummary([entry('1', 'custom-pw', 'Pre-Workout')], {
      goals: { custom_meal_percentages: { 'pre-workout': 20 } } as DailyGoals,
      calorieGoal: 2000,
    });
    const view = renderScreen({
      date: '2026-01-01',
      mealTypeId: 'custom-pw',
      mealType: 'Pre-Workout',
    });
    expect(view.getByText('/ 400')).toBeTruthy();
  });

  it('a custom type named dinner never inherits the system Dinner target', () => {
    setSummary([entry('1', 'custom-d', 'dinner')], {
      goals: { dinner_percentage: 30 } as DailyGoals,
      calorieGoal: 2000,
    });
    const view = renderScreen({
      date: '2026-01-01',
      mealTypeId: 'custom-d',
      mealType: 'dinner',
    });
    expect(view.queryByText(/\/ \d+/)).toBeNull();
  });

  it('a system meal still reads its legacy column', () => {
    setSummary([entry('1', 'sys-b', 'breakfast')], {
      goals: { breakfast_percentage: 25 } as DailyGoals,
      calorieGoal: 2000,
    });
    const view = renderScreen({
      date: '2026-01-01',
      mealTypeId: 'sys-b',
      mealType: 'breakfast',
    });
    expect(view.getByText('/ 500')).toBeTruthy();
  });

  it('reserves thumbnail space when at least one entry in the meal has an image', () => {
    setSummary([
      {
        ...entry('b1', 'sys-b', 'breakfast'),
        food_images: ['/uploads/foods/1/a.jpg'],
      },
      entry('b2', 'sys-b', 'breakfast'),
    ]);

    renderScreen({
      date: '2026-01-01',
      mealTypeId: 'sys-b',
      mealType: 'breakfast',
      mealLabel: 'Breakfast',
    });

    const byId = new Map(
      mockSwipeableFoodRow.mock.calls.map(([props]) => [
        (props.entry as FoodEntry).id,
        props.reserveThumbnailSpace,
      ])
    );
    expect(byId.get('b1')).toBe(true);
    expect(byId.get('b2')).toBe(true);
  });

  it('does not reserve thumbnail space when no entries in the meal have an image', () => {
    setSummary([
      entry('b1', 'sys-b', 'breakfast'),
      entry('b2', 'sys-b', 'breakfast'),
      {
        ...entry('pw1', 'custom-pw', 'Pre-Workout'),
        food_images: ['/uploads/foods/2/other.jpg'],
      },
    ]);

    renderScreen({
      date: '2026-01-01',
      mealTypeId: 'sys-b',
      mealType: 'breakfast',
      mealLabel: 'Breakfast',
    });

    const byId = new Map(
      mockSwipeableFoodRow.mock.calls.map(([props]) => [
        (props.entry as FoodEntry).id,
        props.reserveThumbnailSpace,
      ])
    );
    expect(byId.get('b1')).toBe(false);
    expect(byId.get('b2')).toBe(false);
  });
});
