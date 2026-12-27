import { mockRecipeBook } from './helpers/recipeBookFeatures';
import React from 'react';
import { Alert, Platform } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import {
  expectActionPresent,
  findHeaderItem,
  pressAction,
  pressActionByAccessibilityLabel,
} from './helpers/nativeHeaderTestUtils';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import MealAddScreen from '../../src/screens/MealAddScreen';
import { useCreateMeal, useMeal, useUpdateMeal } from '../../src/hooks';
import { consumePendingMealIngredientSelection } from '../../src/services/mealBuilderSelection';
import { fetchMeal } from '../../src/services/api/mealsApi';
import type { Meal, MealIngredientDraft } from '../../src/types/meals';

const mockUseFocusEffect = jest.fn();
const mockNavigation = {
  setOptions: jest.fn(),
  goBack: jest.fn(),
  push: jest.fn(),
  navigate: jest.fn(),
  replace: jest.fn(),
  isFocused: jest.fn(() => true),
} as any;

jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native');
  return {
    ...actual,
    useFocusEffect: (callback: () => void) => mockUseFocusEffect(callback),
    useNavigation: () => mockNavigation,
  };
});

jest.mock('../../src/hooks', () => ({
  useCreateMeal: jest.fn(),
  useMeal: jest.fn(),
  usePreferences: jest.fn(() => ({ preferences: null })),
  useUpdateMeal: jest.fn(),
}));

jest.mock('../../src/hooks/useFoodLoggingPreferences', () => ({
  useFoodLoggingPreferences: jest.fn(() => ({
    carbDisplayBasis: 'total',
    defaultFoodServingUnit: 'metric',
  })),
}));

jest.mock('../../src/services/api/mealsApi', () => ({
  fetchMeal: jest.fn(),
}));

jest.mock('../../src/services/mealBuilderSelection', () => ({
  consumePendingMealIngredientSelection: jest.fn(),
}));

jest.mock('../../src/components/ui/Button', () => {
  const React = require('react');
  const { Pressable, Text } = require('react-native');
  return {
    __esModule: true,
    default: ({ children, onPress, disabled, accessibilityLabel }: any) => (
      <Pressable
        onPress={disabled ? undefined : onPress}
        accessibilityLabel={accessibilityLabel}
      >
        {typeof children === 'string' ? <Text>{children}</Text> : children}
      </Pressable>
    ),
  };
});

jest.mock('../../src/components/Icon', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ name }: any) => <View testID={`icon-${name}`} />,
  };
});

jest.mock('../../src/components/BottomSheetPicker', () => {
  const React = require('react');
  const { Pressable, Text, View } = require('react-native');
  return {
    __esModule: true,
    default: ({ options, value, onSelect, renderTrigger }: any) => (
      <View>
        {renderTrigger?.({
          onPress: () => {},
          selectedOption: options.find((option: any) => option.value === value),
        })}
        {options.map((option: any) => (
          <Pressable key={option.value} onPress={() => onSelect(option.value)}>
            <Text>{option.label}</Text>
          </Pressable>
        ))}
      </View>
    ),
  };
});

// The sheet runs its own queries; here it only records how it was opened and
// hands back what a test passes to `mockSheet.onAdd`.
const mockSheet: {
  present: jest.Mock;
  onAdd?: (ingredient: MealIngredientDraft) => void;
  onMoreSources?: (query: string) => void;
  onClose?: () => void;
} = { present: jest.fn() };
jest.mock('../../src/components/recipes/AddIngredientSheet', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: React.forwardRef((props: any, ref: any) => {
      mockSheet.onAdd = props.onAdd;
      mockSheet.onMoreSources = props.onMoreSources;
      mockSheet.onClose = props.onClose;
      React.useImperativeHandle(ref, () => ({
        present: mockSheet.present,
        dismiss: jest.fn(),
      }));
      return null;
    }),
  };
});

jest.mock('../../src/components/NutritionMacroCard', () => {
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: ({ heading }: any) => <Text>{heading}</Text>,
  };
});

const mockUseCreateMeal = useCreateMeal as jest.MockedFunction<
  typeof useCreateMeal
>;
const mockUseMeal = useMeal as jest.MockedFunction<typeof useMeal>;
const mockUseUpdateMeal = useUpdateMeal as jest.MockedFunction<
  typeof useUpdateMeal
>;
const mockConsumePendingMealIngredientSelection =
  consumePendingMealIngredientSelection as jest.MockedFunction<
    typeof consumePendingMealIngredientSelection
  >;
const mockToast = Toast as unknown as { show: jest.Mock };

const insets = { top: 0, bottom: 0, left: 0, right: 0 };
const frame = { x: 0, y: 0, width: 390, height: 844 };

function buildIngredient(
  overrides: Partial<MealIngredientDraft> = {}
): MealIngredientDraft {
  return {
    food_id: 'food-1',
    variant_id: 'variant-1',
    quantity: 1,
    unit: 'cup',
    food_name: 'Chicken',
    brand: 'Brand Co',
    serving_size: 1,
    serving_unit: 'cup',
    calories: 210,
    protein: 28,
    carbs: 0,
    fat: 7,
    ...overrides,
  };
}

function buildMeal(overrides: Partial<Meal> = {}): Meal {
  return {
    id: 'meal-1',
    user_id: 'user-1',
    name: 'Lunch Bowl',
    description: 'Tasty',
    is_public: true,
    serving_size: 1,
    serving_unit: 'serving',
    total_servings: 2,
    created_at: '2026-04-01T00:00:00.000Z',
    updated_at: '2026-04-01T00:00:00.000Z',
    foods: [
      {
        id: 'meal-food-1',
        food_id: 'food-1',
        variant_id: 'variant-1',
        quantity: 1,
        unit: 'cup',
        food_name: 'Chicken',
        brand: 'Brand Co',
        serving_size: 1,
        serving_unit: 'cup',
        calories: 210,
        protein: 28,
        carbs: 0,
        fat: 7,
      },
    ],
    ...overrides,
  };
}

describe('MealAddScreen', () => {
  const navigation = mockNavigation;

  const route = {
    key: 'MealAdd-key',
    name: 'MealAdd' as const,
    params: undefined,
  };

  let focusCallback: (() => void) | undefined;
  const mockCreateMealAsync = jest.fn();
  const mockUpdateMealAsync = jest.fn();

  type MealRoute = React.ComponentProps<typeof MealAddScreen>['route'];
  const screenTree = (routeOverride: MealRoute = route) => (
    <QueryClientProvider client={new QueryClient()}>
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <MealAddScreen navigation={navigation} route={routeOverride} />
      </SafeAreaProvider>
    </QueryClientProvider>
  );

  const renderScreen = (routeOverride?: MealRoute) =>
    render(screenTree(routeOverride));

  beforeEach(() => {
    jest.clearAllMocks();
    focusCallback = undefined;
    mockUseFocusEffect.mockImplementation((callback) => {
      focusCallback = callback;
    });
    mockUseCreateMeal.mockReturnValue({
      createMeal: jest.fn(),
      createMealAsync: mockCreateMealAsync,
      isPending: false,
    });
    mockUseMeal.mockReturnValue({
      meal: undefined,
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });
    mockUseUpdateMeal.mockReturnValue({
      updateMeal: jest.fn(),
      updateMealAsync: mockUpdateMealAsync,
      isPending: false,
    });
    mockConsumePendingMealIngredientSelection.mockReturnValue(null);
    mockCreateMealAsync.mockResolvedValue(undefined);
    mockUpdateMealAsync.mockResolvedValue(undefined);
  });

  it('fills a new meal from an imported recipe and settles matched lines', () => {
    const screen = renderScreen({
      ...route,
      params: {
        importedRecipe: {
          method: 'structured',
          name: 'Lemon Salmon',
          description: 'Quick dinner',
          servings: 4,
          prepMinutes: 15,
          cookMinutes: 30,
          sourceUrl: 'https://example.com/salmon',
          imageUrl: null,
          tags: ['dinner'],
          steps: [{ text: 'Bake.', section: null, timer_seconds: null }],
          ingredients: [
            {
              text: '4 salmon fillets',
              quantity: 4,
              unit: null,
              name: 'salmon fillets',
            },
            {
              text: 'Salt to taste',
              quantity: null,
              unit: null,
              name: 'Salt to taste',
            },
          ],
        },
      },
    });

    expect(screen.getByDisplayValue('Lemon Salmon')).toBeTruthy();
    expect(screen.getByDisplayValue('Quick dinner')).toBeTruthy();
    expect(screen.getByDisplayValue('4')).toBeTruthy();
    expect(screen.getByText('Ingredients to match (2)')).toBeTruthy();

    fireEvent.press(screen.getByLabelText('Skip Salt to taste'));
    expect(screen.queryByText('Salt to taste')).toBeNull();

    fireEvent.press(screen.getByLabelText('Find food for 4 salmon fillets'));
    expect(mockSheet.present).toHaveBeenCalledWith({
      query: 'salmon fillets',
      line: expect.objectContaining({ text: '4 salmon fillets' }),
    });

    act(() => {
      mockSheet.onAdd?.(buildIngredient({ food_name: 'Salmon' }));
    });

    expect(screen.queryByText('4 salmon fillets')).toBeNull();
    expect(screen.queryByText(/Ingredients to match/)).toBeNull();
    expect(screen.getByText(/^Salmon/)).toBeTruthy();
  });

  const toastRoute: MealRoute = {
    ...route,
    params: {
      importedRecipe: {
        method: 'ai',
        name: 'Toast',
        description: null,
        servings: null,
        prepMinutes: null,
        cookMinutes: null,
        sourceUrl: null,
        imageUrl: null,
        tags: [],
        steps: [],
        ingredients: [
          {
            text: '1 slice bread',
            quantity: 1,
            unit: 'slice',
            name: 'bread',
          },
        ],
      },
    },
  };

  it('keeps an imported line when food search closes without a food', () => {
    const screen = renderScreen(toastRoute);
    fireEvent.press(screen.getByLabelText('Find food for 1 slice bread'));
    act(() => {
      mockSheet.onClose?.();
      focusCallback?.();
    });
    expect(screen.getByText('1 slice bread')).toBeTruthy();
  });

  it('settles a line matched through full food search', () => {
    const screen = renderScreen(toastRoute);
    fireEvent.press(screen.getByLabelText('Find food for 1 slice bread'));
    act(() => {
      mockSheet.onMoreSources?.('bread');
    });
    expect(navigation.push).toHaveBeenCalledWith('FoodSearch', {
      pickerMode: 'meal-builder',
      subMeals: { excludeMealId: undefined },
      initialQuery: 'bread',
    });

    mockConsumePendingMealIngredientSelection.mockReturnValueOnce({
      ingredient: buildIngredient({ food_name: 'Bread' }),
    });
    act(() => {
      focusCallback?.();
    });
    expect(screen.queryByText('1 slice bread')).toBeNull();
  });

  it.each(['resume', 'close'])(
    'keeps a returning food with its paused import on %s',
    (action) => {
      const selection = jest.requireActual<
        typeof import('../../src/services/mealBuilderSelection')
      >('../../src/services/mealBuilderSelection');
      mockConsumePendingMealIngredientSelection.mockImplementation(
        selection.consumePendingMealIngredientSelection
      );
      const screen = renderScreen(toastRoute);
      fireEvent.changeText(screen.getByDisplayValue('Toast'), 'My toast');
      fireEvent.press(screen.getByLabelText('Find food for 1 slice bread'));
      act(() => mockSheet.onMoreSources?.('bread'));

      // While the picker is on top, another phone turns the recipe book off.
      mockRecipeBook.enabled = false;
      focusCallback = undefined;
      navigation.setOptions.mockClear();
      screen.rerender(screenTree(toastRoute));
      expect(screen.getByTestId('feature-off-view')).toBeTruthy();
      expect(screen.queryByDisplayValue('My toast')).toBeNull();
      expect(findHeaderItem(navigation, 'Save')).toBeUndefined();
      expect(screen.queryByText('Save')).toBeNull();
      selection.setPendingMealIngredientSelection({
        ingredient: buildIngredient({ food_name: 'Bread' }),
      });
      act(() => focusCallback?.());
      expect(mockCreateMealAsync).not.toHaveBeenCalled();

      if (action === 'resume') {
        fireEvent.press(screen.getByText('Turn on'));
        expect(mockRecipeBook.setFeatureOn).toHaveBeenCalledWith(
          'recipeBook',
          true
        );
        mockRecipeBook.enabled = true;
        screen.rerender(screenTree(toastRoute));
        expectActionPresent(screen, navigation, 'Save');
        expect(screen.getByDisplayValue('My toast')).toBeTruthy();
        expect(screen.getByText(/^Bread/)).toBeTruthy();
        expect(screen.queryByText('1 slice bread')).toBeNull();
      } else {
        pressActionByAccessibilityLabel(screen, navigation, 'Close');
        expect(navigation.goBack).toHaveBeenCalledTimes(1);
        screen.unmount();
        const next = renderScreen();
        act(() => focusCallback?.());
        expect(next.queryByText(/^Bread/)).toBeNull();
      }
      expect(selection.consumePendingMealIngredientSelection()).toBeNull();
    }
  );

  it('opens the add-ingredient sheet from Add Food', () => {
    const screen = renderScreen();
    fireEvent.press(screen.getByLabelText('Add Food'));
    expect(mockSheet.present).toHaveBeenCalledWith();
    act(() => {
      mockSheet.onAdd?.(buildIngredient({ food_name: 'Oats' }));
    });
    expect(screen.getByText(/^Oats/)).toBeTruthy();
    expect(screen.getByText('Whole meal')).toBeTruthy();
  });

  it('offers recipe import only on an untouched new meal', () => {
    const screen = renderScreen();
    fireEvent.press(
      screen.getByText('Import a recipe from a link, text or photo')
    );
    expect(navigation.replace).toHaveBeenCalledWith('RecipeSourceImport');

    fireEvent.changeText(
      screen.getByPlaceholderText('e.g. Chicken Rice Bowl'),
      'Lunch'
    );
    expect(
      screen.queryByText('Import a recipe from a link, text or photo')
    ).toBeNull();
  });

  it('shows an error when the meal name is missing and does not submit', () => {
    const screen = renderScreen();

    pressAction(screen, navigation, 'Save');

    expect(mockToast.show).toHaveBeenCalledWith({
      type: 'error',
      text1: 'Missing meal name',
      text2: 'Please enter a name for your meal.',
    });
    expect(mockCreateMealAsync).not.toHaveBeenCalled();
  });

  it('shows an error when the total servings is invalid and does not submit', () => {
    const screen = renderScreen();

    fireEvent.changeText(
      screen.getByPlaceholderText('e.g. Chicken Rice Bowl'),
      'Lunch'
    );
    // Default unit is 'serving', which hides the Serving Size input, so the
    // single placeholder="1" field on screen is Total Servings. Typing 0 here
    // trips total_servings validation.
    fireEvent.changeText(screen.getByPlaceholderText('1'), '0');
    pressAction(screen, navigation, 'Save');

    expect(mockToast.show).toHaveBeenCalledWith({
      type: 'error',
      text1: 'Invalid total servings',
      text2: 'Total servings must be greater than zero.',
    });
    expect(mockCreateMealAsync).not.toHaveBeenCalled();
  });

  it('shows an error when there are no ingredients and does not submit', () => {
    const screen = renderScreen();

    fireEvent.changeText(
      screen.getByPlaceholderText('e.g. Chicken Rice Bowl'),
      'Lunch'
    );
    pressAction(screen, navigation, 'Save');

    expect(mockToast.show).toHaveBeenCalledWith({
      type: 'error',
      text1: 'No ingredients yet',
      text2: 'Add at least one food before saving this meal.',
    });
    expect(mockCreateMealAsync).not.toHaveBeenCalled();
  });

  it('shows an error when an ingredient is missing a variant id and does not submit', () => {
    const screen = renderScreen();

    mockConsumePendingMealIngredientSelection.mockReturnValueOnce({
      ingredient: buildIngredient({
        variant_id: undefined as unknown as string,
      }),
    } as any);
    act(() => {
      focusCallback?.();
    });

    fireEvent.changeText(
      screen.getByPlaceholderText('e.g. Chicken Rice Bowl'),
      'Lunch'
    );
    pressAction(screen, navigation, 'Save');

    expect(mockToast.show).toHaveBeenCalledWith({
      type: 'error',
      text1: 'Missing ingredient data',
      text2:
        'One of the selected foods is missing a serving variant. Please re-add it.',
    });
    expect(mockCreateMealAsync).not.toHaveBeenCalled();
  });

  it('submits the expected payload and navigates back for a valid meal', async () => {
    const screen = renderScreen();

    mockConsumePendingMealIngredientSelection.mockReturnValueOnce({
      ingredient: buildIngredient(),
    } as any);
    act(() => {
      focusCallback?.();
    });

    fireEvent.changeText(
      screen.getByPlaceholderText('e.g. Chicken Rice Bowl'),
      '  My Meal  '
    );
    fireEvent.changeText(
      screen.getByPlaceholderText('Notes about this meal'),
      '  Tasty  '
    );
    fireEvent.changeText(screen.getByPlaceholderText('1'), '2');
    pressAction(screen, navigation, 'Save');

    await waitFor(() => {
      expect(mockCreateMealAsync).toHaveBeenCalledTimes(1);
    });

    const payload = mockCreateMealAsync.mock.calls[0][0];
    expect(payload).toEqual({
      name: 'My Meal',
      description: 'Tasty',
      // No note entered, so the key is sent as an explicit null.
      notes: null,
      is_public: false,
      // serving_unit defaults to 'serving' so serving_size is forced to 1.
      // The '2' the user typed goes into total_servings (the only input
      // visible in that mode).
      serving_size: 1,
      serving_unit: 'serving',
      total_servings: 2,
      // No recipe detail entered: every recipe field is sent cleared.
      prep_minutes: null,
      cook_minutes: null,
      source_url: null,
      tags: [],
      recipe_steps: [],
      foods: [
        {
          food_id: 'food-1',
          variant_id: 'variant-1',
          quantity: 1,
          unit: 'cup',
          food_name: 'Chicken',
          serving_size: 1,
          serving_unit: 'cup',
          calories: 210,
          protein: 28,
          carbs: 0,
          fat: 7,
        },
      ],
    });
    expect(payload.foods[0]).not.toHaveProperty('brand');
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
  });

  it('rounds derived total servings for non-serving meals before submit', async () => {
    const screen = renderScreen();

    mockConsumePendingMealIngredientSelection.mockReturnValueOnce({
      ingredient: buildIngredient(),
    } as any);
    act(() => {
      focusCallback?.();
    });

    fireEvent.changeText(
      screen.getByPlaceholderText('e.g. Chicken Rice Bowl'),
      'My Meal'
    );
    fireEvent.press(screen.getByText('ml'));

    await waitFor(() => {
      expect(screen.getByText(/Total Amount \(ml\)/)).toBeTruthy();
      expect(screen.getByText(/Serving Size \(ml\)/)).toBeTruthy();
    });

    const numericInputs = screen.getAllByPlaceholderText('1');
    fireEvent.changeText(numericInputs[0], '1000');
    fireEvent.changeText(numericInputs[1], '333');
    pressAction(screen, navigation, 'Save');

    await waitFor(() => {
      expect(mockCreateMealAsync).toHaveBeenCalledTimes(1);
    });

    expect(mockCreateMealAsync.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        serving_unit: 'ml',
        serving_size: 333,
        total_servings: 3.003003,
      })
    );
  });

  it('appends pending ingredients and replaces an edited ingredient by index', () => {
    const screen = renderScreen();

    mockConsumePendingMealIngredientSelection.mockReturnValueOnce({
      ingredient: buildIngredient({ food_name: 'Chicken' }),
    } as any);
    act(() => {
      focusCallback?.();
    });
    expect(screen.getByText(/Chicken/)).toBeTruthy();

    mockConsumePendingMealIngredientSelection.mockReturnValueOnce({
      ingredient: buildIngredient({
        food_id: 'food-2',
        variant_id: 'variant-2',
        food_name: 'Rice',
      }),
    } as any);
    act(() => {
      focusCallback?.();
    });
    expect(screen.getByText(/Rice/)).toBeTruthy();

    mockConsumePendingMealIngredientSelection.mockReturnValueOnce({
      ingredient: buildIngredient({
        food_name: 'Salmon',
        food_id: 'food-3',
        variant_id: 'variant-3',
      }),
      ingredientIndex: 0,
    } as any);
    act(() => {
      focusCallback?.();
    });

    expect(screen.queryByText(/Chicken/)).toBeNull();
    expect(screen.getByText(/Salmon/)).toBeTruthy();
    expect(screen.getByText(/Rice/)).toBeTruthy();
  });

  it('preloads an existing meal in edit mode', () => {
    const meal = buildMeal();
    mockUseMeal.mockReturnValue({
      meal,
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });

    const screen = renderScreen({
      ...route,
      params: { mode: 'edit', mealId: meal.id, initialMeal: meal },
    });

    if (Platform.OS !== 'ios') {
      // On iOS the "Edit Meal" title comes from the native stack header
      // (configured in App.tsx), so it is only rendered inline on Android.
      expect(screen.getByText('Edit Meal')).toBeTruthy();
    }
    expect(screen.getByDisplayValue('Lunch Bowl')).toBeTruthy();
    expect(screen.getByDisplayValue('Tasty')).toBeTruthy();
    expect(screen.getByDisplayValue('2')).toBeTruthy();
    expect(screen.getByText(/Chicken/)).toBeTruthy();
  });

  it('pauses manual recipe changes until resumed or explicitly discarded', async () => {
    const meal = buildMeal({
      recipe_steps: [{ text: 'Chop', section: null, timer_seconds: null }],
    });
    mockUseMeal.mockReturnValue({
      meal,
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });
    const edit: MealRoute = {
      ...route,
      params: { mode: 'edit', mealId: meal.id, initialMeal: meal },
    };
    const screen = renderScreen(edit);
    fireEvent.changeText(screen.getByDisplayValue('Lunch Bowl'), 'Soup');
    fireEvent.changeText(screen.getByDisplayValue('Chop'), 'Chop finely');
    mockRecipeBook.enabled = false;
    navigation.setOptions.mockClear();
    screen.rerender(screenTree(edit));
    expect(screen.getByTestId('feature-off-view')).toBeTruthy();
    expect(findHeaderItem(navigation, 'Save')).toBeUndefined();
    expect(screen.queryByText('Save')).toBeNull();

    mockRecipeBook.enabled = true;
    screen.rerender(screenTree(edit));
    expect(screen.getByDisplayValue('Chop finely')).toBeTruthy();
    mockRecipeBook.enabled = false;
    screen.rerender(screenTree(edit));
    fireEvent.press(screen.getByText('Discard recipe changes'));
    pressAction(screen, navigation, 'Save');
    await waitFor(() => expect(mockUpdateMealAsync).toHaveBeenCalledTimes(1));
    const saved = mockUpdateMealAsync.mock.calls[0][0];
    expect(saved.name).toBe('Soup');
    expect(saved).not.toHaveProperty('recipe_steps');
  });

  it('keeps the exact unsubmitted tag text across an import pause', () => {
    const screen = renderScreen(toastRoute);
    fireEvent.changeText(screen.getByLabelText('Tags'), 'Quick, snack, ');
    mockRecipeBook.enabled = false;
    screen.rerender(screenTree(toastRoute));
    expect(screen.queryByText('Discard recipe changes')).toBeNull();
    mockRecipeBook.enabled = true;
    screen.rerender(screenTree(toastRoute));
    expect(screen.getByDisplayValue('Quick, snack, ')).toBeTruthy();
    fireEvent(screen.getByLabelText('Tags'), 'blur');
    expect(screen.getByDisplayValue('Quick, snack')).toBeTruthy();
  });

  it('omits hidden recipe fields when saving an ordinary meal edit', async () => {
    mockRecipeBook.enabled = false;
    const meal = buildMeal({
      source_url: 'legacy link',
      tags: ['Dinner'],
      recipe_steps: [{ text: 'Chop', section: null, timer_seconds: null }],
    });
    mockUseMeal.mockReturnValue({
      meal,
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });
    const screen = renderScreen({
      ...route,
      params: { mode: 'edit', mealId: meal.id, initialMeal: meal },
    });
    expect(screen.queryByDisplayValue('Chop')).toBeNull();
    expect(screen.queryByLabelText('Add step')).toBeNull();
    fireEvent.changeText(screen.getByDisplayValue('Lunch Bowl'), 'Soup');
    pressAction(screen, navigation, 'Save');
    await waitFor(() => expect(mockUpdateMealAsync).toHaveBeenCalledTimes(1));
    const saved = mockUpdateMealAsync.mock.calls[0][0];
    expect(saved.name).toBe('Soup');
    for (const key of [
      'prep_minutes',
      'cook_minutes',
      'tags',
      'source_url',
      'recipe_steps',
    ]) {
      expect(saved).not.toHaveProperty(key);
    }
  });

  it('blocks an imported draft restored while the recipe book is off', () => {
    mockRecipeBook.enabled = false;
    const screen = renderScreen(toastRoute);
    expect(screen.getByTestId('feature-off-view')).toBeTruthy();
    expect(screen.queryByDisplayValue('Toast')).toBeNull();
    expect(mockUseMeal).toHaveBeenCalledWith(undefined, { enabled: false });
    pressActionByAccessibilityLabel(screen, navigation, 'Close');
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
    expect(mockRecipeBook.setFeatureOn).not.toHaveBeenCalled();
  });

  it('omits the source import action on an untouched meal while off', () => {
    mockRecipeBook.enabled = false;
    expect(
      renderScreen().queryByText('Import a recipe from a link, text or photo')
    ).toBeNull();
  });

  it('loads recipe fields and saves them back with an added step', async () => {
    const meal = buildMeal({
      prep_minutes: 5,
      cook_minutes: 25,
      source_url: 'https://example.com/r',
      tags: ['Dinner', 'Quick'],
      recipe_steps: [{ text: 'Chop', section: null, timer_seconds: 120 }],
    });
    mockUseMeal.mockReturnValue({
      meal,
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });

    const screen = renderScreen({
      ...route,
      params: { mode: 'edit', mealId: meal.id, initialMeal: meal },
    });

    expect(screen.getByDisplayValue('Chop')).toBeTruthy();
    expect(screen.getByDisplayValue('Dinner, Quick')).toBeTruthy();
    expect(screen.getAllByLabelText('Timer (min)')[0]?.props.value).toBe('2');

    fireEvent.press(screen.getByLabelText('Add step'));
    fireEvent.changeText(screen.getByLabelText('Step 2'), 'Simmer');
    pressAction(screen, navigation, 'Save');

    await waitFor(() => {
      expect(mockUpdateMealAsync).toHaveBeenCalledTimes(1);
    });
    expect(mockUpdateMealAsync.mock.calls[0][0]).toMatchObject({
      prep_minutes: 5,
      cook_minutes: 25,
      source_url: 'https://example.com/r',
      tags: ['Dinner', 'Quick'],
      recipe_steps: [
        { text: 'Chop', section: null, timer_seconds: 120 },
        { text: 'Simmer', section: null, timer_seconds: null },
      ],
    });
  });

  it('does not save a recipe with an invalid source link', () => {
    const meal = buildMeal();
    mockUseMeal.mockReturnValue({
      meal,
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });
    const screen = renderScreen({
      ...route,
      params: { mode: 'edit', mealId: meal.id, initialMeal: meal },
    });

    fireEvent.changeText(screen.getByLabelText('Source link'), 'example.com');
    pressAction(screen, navigation, 'Save');

    expect(mockUpdateMealAsync).not.toHaveBeenCalled();
  });

  it('updates an existing meal without changing public visibility', async () => {
    const meal = buildMeal({ is_public: true });
    mockUseMeal.mockReturnValue({
      meal,
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });

    const screen = renderScreen({
      ...route,
      params: { mode: 'edit', mealId: meal.id, initialMeal: meal },
    });

    fireEvent.changeText(
      screen.getByPlaceholderText('e.g. Chicken Rice Bowl'),
      '  Edited Meal  '
    );
    pressAction(screen, navigation, 'Save');

    await waitFor(() => {
      expect(mockUpdateMealAsync).toHaveBeenCalledTimes(1);
    });

    const payload = mockUpdateMealAsync.mock.calls[0][0];
    expect(payload).toEqual({
      name: 'Edited Meal',
      description: 'Tasty',
      notes: null,
      // Meal fixture is serving_size=1, total_servings=2 under the new model.
      serving_size: 1,
      serving_unit: 'serving',
      total_servings: 2,
      // No recipe detail entered: every recipe field is sent cleared.
      prep_minutes: null,
      cook_minutes: null,
      source_url: null,
      tags: [],
      recipe_steps: [],
      foods: [
        {
          food_id: 'food-1',
          variant_id: 'variant-1',
          quantity: 1,
          unit: 'cup',
          food_name: 'Chicken',
          serving_size: 1,
          serving_unit: 'cup',
          calories: 210,
          protein: 28,
          carbs: 0,
          fat: 7,
          added_sugars: null,
        },
      ],
    });
    expect(payload).not.toHaveProperty('is_public');
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
  });

  it('does not overwrite local edits when returning with an ingredient selection', () => {
    const meal = buildMeal();
    mockUseMeal.mockReturnValue({
      meal,
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });

    const screen = renderScreen({
      ...route,
      params: { mode: 'edit', mealId: meal.id, initialMeal: meal },
    });

    fireEvent.changeText(
      screen.getByPlaceholderText('e.g. Chicken Rice Bowl'),
      'Changed Name'
    );
    mockConsumePendingMealIngredientSelection.mockReturnValueOnce({
      ingredient: buildIngredient({
        food_id: 'food-2',
        variant_id: 'variant-2',
        food_name: 'Rice',
      }),
    } as any);

    act(() => {
      focusCallback?.();
    });

    expect(screen.getByDisplayValue('Changed Name')).toBeTruthy();
    expect(screen.getByText(/Rice/)).toBeTruthy();
  });

  it('renders numeric meal macros even when an ingredient draft has incomplete numeric data', () => {
    const screen = renderScreen();

    mockConsumePendingMealIngredientSelection.mockReturnValueOnce({
      ingredient: buildIngredient({
        quantity: undefined as unknown as number,
        serving_size: undefined as unknown as number,
        calories: undefined as unknown as number,
        protein: undefined as unknown as number,
        carbs: undefined as unknown as number,
        fat: undefined as unknown as number,
      }),
    } as any);

    act(() => {
      focusCallback?.();
    });

    expect(screen.queryByText(/NaN/)).toBeNull();
    expect(screen.getAllByText('0 kcal').length).toBeGreaterThan(0);
    expect(screen.getByText('0 cup')).toBeTruthy();
  });

  it('renders small converted-unit nutrition values without rounding them down to zero', () => {
    const screen = renderScreen();

    mockConsumePendingMealIngredientSelection.mockReturnValueOnce({
      ingredient: buildIngredient({
        unit: 'mg',
        serving_unit: 'mg',
        calories: 0.0024,
        protein: 0.001,
        carbs: 0.0016,
        fat: 0.0004,
      }),
    } as any);

    act(() => {
      focusCallback?.();
    });

    expect(screen.queryByText(/NaN/)).toBeNull();
    expect(screen.getAllByText('0.0024 kcal').length).toBeGreaterThan(0);
    expect(
      screen.getByText('0.001g protein · 0.0016g carbs · 0.0004g fat')
    ).toBeTruthy();
  });

  it('coerces numeric-string converted drafts and falls back to serving_unit when unit is blank', () => {
    const screen = renderScreen();

    mockConsumePendingMealIngredientSelection.mockReturnValueOnce({
      ingredient: buildIngredient({
        quantity: '1' as unknown as number,
        unit: '' as unknown as string,
        serving_size: '1' as unknown as number,
        serving_unit: 'oz',
        calories: '120' as unknown as number,
        protein: '10' as unknown as number,
        carbs: '8' as unknown as number,
        fat: '4' as unknown as number,
      }),
    } as any);

    act(() => {
      focusCallback?.();
    });

    expect(screen.getAllByText('120 kcal').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/protein/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/carbs/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/fat/).length).toBeGreaterThan(0);
    expect(screen.getByText('1 oz')).toBeTruthy();

    fireEvent.press(screen.getByText(/Chicken/));

    expect(navigation.navigate).toHaveBeenCalledWith('FoodEntryAdd', {
      item: expect.objectContaining({
        servingUnit: 'oz',
        servingSize: 1,
        calories: 120,
        protein: 10,
        carbs: 8,
        fat: 4,
      }),
      pickerMode: 'meal-builder',
      ingredientIndex: 0,
      returnDepth: 1,
      selectedVariantOverride: expect.any(Object),
    });
  });

  it('reopens meal ingredients with their active unit instead of the fallback serving unit', () => {
    const screen = renderScreen();

    mockConsumePendingMealIngredientSelection.mockReturnValueOnce({
      ingredient: buildIngredient({
        unit: 'oz',
        serving_unit: 'cup',
      }),
    } as any);

    act(() => {
      focusCallback?.();
    });

    fireEvent.press(screen.getByText(/Chicken/));

    expect(navigation.navigate).toHaveBeenCalledWith('FoodEntryAdd', {
      item: expect.objectContaining({
        servingUnit: 'oz',
        variantId: 'variant-1',
      }),
      pickerMode: 'meal-builder',
      ingredientIndex: 0,
      returnDepth: 1,
      selectedVariantOverride: expect.any(Object),
    });
  });

  describe('linked sub-meals', () => {
    const linkedRow = (
      overrides: Partial<MealIngredientDraft> = {}
    ): MealIngredientDraft => ({
      item_type: 'meal',
      child_meal_id: 'meal-pesto',
      food_name: 'Basil Pesto',
      brand: null,
      quantity: 2,
      unit: 'serving',
      serving_size: 4,
      serving_unit: 'serving',
      calories: 400,
      protein: 8,
      carbs: 4,
      fat: 40,
      ...overrides,
    });

    const addLinkedRow = (row: MealIngredientDraft) => {
      mockConsumePendingMealIngredientSelection.mockReturnValueOnce({
        ingredient: row,
      } as ReturnType<typeof consumePendingMealIngredientSelection>);
      act(() => {
        focusCallback?.();
      });
    };

    it('saves a linked row without a variant id', async () => {
      const screen = renderScreen();
      addLinkedRow(linkedRow());
      fireEvent.changeText(
        screen.getByPlaceholderText('e.g. Chicken Rice Bowl'),
        'Pesto Pasta'
      );
      pressAction(screen, navigation, 'Save');

      await waitFor(() => {
        expect(mockCreateMealAsync).toHaveBeenCalledTimes(1);
      });
      expect(mockToast.show).not.toHaveBeenCalled();
      const row = mockCreateMealAsync.mock.calls[0][0].foods[0];
      expect(row).toMatchObject({
        item_type: 'meal',
        child_meal_id: 'meal-pesto',
        quantity: 2,
        unit: 'serving',
      });
      expect(row.variant_id).toBeUndefined();
    });

    it('opens the picker with subMeals excluding the meal being edited', () => {
      const meal = buildMeal();
      mockUseMeal.mockReturnValue({
        meal,
        isLoading: false,
        isError: false,
        refetch: jest.fn(),
      });
      const screen = renderScreen({
        ...route,
        params: { mode: 'edit', mealId: meal.id, initialMeal: meal },
      });

      fireEvent.press(screen.getByText('Add Food'));
      act(() => {
        mockSheet.onMoreSources?.('');
      });

      expect(navigation.push).toHaveBeenCalledWith('FoodSearch', {
        pickerMode: 'meal-builder',
        subMeals: { excludeMealId: 'meal-1' },
      });
    });

    it('edits a linked row through the meal quantity screen', async () => {
      const child = buildMeal({
        id: 'meal-pesto',
        name: 'Basil Pesto',
        total_servings: 4,
      });
      (fetchMeal as jest.Mock).mockResolvedValue(child);
      const screen = renderScreen();
      addLinkedRow(linkedRow());

      fireEvent.press(screen.getByText(/Basil Pesto/));

      await waitFor(() => {
        expect(navigation.navigate).toHaveBeenCalledWith('FoodEntryAdd', {
          item: expect.objectContaining({ source: 'meal', id: 'meal-pesto' }),
          pickerMode: 'meal-builder',
          ingredientIndex: 0,
          returnDepth: 1,
          initialQuantity: 2,
        });
      });
    });

    it('offers only Remove for a linked meal that was deleted', () => {
      const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      const screen = renderScreen();
      addLinkedRow(linkedRow({ child_meal_id: undefined }));

      fireEvent.press(screen.getByText(/Basil Pesto/));

      expect(navigation.navigate).not.toHaveBeenCalled();
      const buttons = alertSpy.mock.calls[0][2] as { text: string }[];
      expect(buttons.map((b) => b.text)).toEqual(['Delete', 'Cancel']);
      alertSpy.mockRestore();
    });

    it('removes a linked row', () => {
      const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      const screen = renderScreen();
      addLinkedRow(linkedRow({ child_meal_id: undefined }));
      fireEvent.press(screen.getByText(/Basil Pesto/));
      const buttons = alertSpy.mock.calls[0][2] as {
        text: string;
        onPress?: () => void;
      }[];
      act(() => {
        buttons[0].onPress?.();
      });

      expect(screen.queryByText(/Basil Pesto/)).toBeNull();
      alertSpy.mockRestore();
    });
  });
});
