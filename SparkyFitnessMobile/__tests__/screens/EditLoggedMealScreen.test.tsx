import React from 'react';
import { testLiveDailyTotalsLayout } from './helpers/liveDailyTotalsLayoutTestUtils';
import { Platform, ScrollView } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { pressAction } from './helpers/nativeHeaderTestUtils';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import EditLoggedMealScreen from '../../src/screens/EditLoggedMealScreen';
import { useFoodEntryMealDetails } from '../../src/hooks/useFoodEntryMealDetails';
import { useUpdateFoodEntryMeal } from '../../src/hooks/useUpdateFoodEntryMeal';
import { useDeleteFoodEntryMeal } from '../../src/hooks/useDeleteFoodEntryMeal';
import { useMealTypes } from '../../src/hooks';
import { consumePendingMealIngredientSelection } from '../../src/services/mealBuilderSelection';
import type {
  FoodEntryMeal,
  FoodEntryMealFood,
} from '../../src/types/foodEntryMeals';
import type { MealIngredientDraft } from '../../src/types/meals';
import type { RootStackScreenProps } from '../../src/types/navigation';
import i18n, { initializeI18n } from '../../src/localization/i18n';
import { catalogText } from '../helpers/catalogText';

let focusCallback: (() => void) | undefined;
const mockUseFocusEffect = jest.fn();
const mockNavigation = {
  setOptions: jest.fn(),
  goBack: jest.fn(),
  navigate: jest.fn(),
  push: jest.fn(),
  setParams: jest.fn(),
} as unknown as RootStackScreenProps<'EditLoggedMeal'>['navigation'];

jest.mock('../../src/components/LiveDailyTotalsStrip', () =>
  require('./helpers/liveDailyTotalsLayoutTestUtils').mockLiveDailyTotalsStrip()
);

jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native');
  return {
    ...actual,
    useFocusEffect: (callback: () => void) => mockUseFocusEffect(callback),
    useNavigation: () => mockNavigation,
  };
});

jest.mock('../../src/services/mealBuilderSelection', () => ({
  consumePendingMealIngredientSelection: jest.fn(),
}));

jest.mock('../../src/hooks/useFoodEntryMealDetails', () => ({
  useFoodEntryMealDetails: jest.fn(),
}));

jest.mock('../../src/hooks/useUpdateFoodEntryMeal', () => ({
  useUpdateFoodEntryMeal: jest.fn(),
}));

jest.mock('../../src/hooks/useDeleteFoodEntryMeal', () => ({
  useDeleteFoodEntryMeal: jest.fn(),
}));

const mockUseTemplateMeal = jest.fn(
  (): { meal: unknown; isLoading?: boolean } => ({
    meal: null,
    isLoading: false,
  })
);
jest.mock('../../src/hooks/useMeals', () => ({
  useMeal: () => mockUseTemplateMeal(),
}));

jest.mock('../../src/hooks', () => ({
  useMealTypes: jest.fn(),
  usePreferences: jest.fn(() => ({
    preferences: undefined,
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  })),
  useSetFoodEntryMealImages: jest.fn(() => ({
    setImages: jest.fn(),
    setImagesAsync: jest.fn().mockResolvedValue(undefined),
    isPending: false,
  })),
  useClearFoodEntryMealImage: jest.fn(() => ({
    clearImage: jest.fn(),
    isPending: false,
  })),
}));

jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: jest.fn(() => 0),
}));

jest.mock('uniwind', () => ({
  useCSSVariable: (keys: string | string[]) =>
    Array.isArray(keys) ? keys.map(() => '#111827') : '#111827',
}));

jest.mock('../../src/components/Icon', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ name }: any) => <View testID={`icon-${name}`} />,
  };
});

jest.mock('../../src/components/NutritionMacroCard', () => {
  const { Text, View } = require('react-native');
  return {
    __esModule: true,
    default: ({ calories }: any) => (
      <View>
        <Text>{Math.round(calories)} calories</Text>
      </View>
    ),
  };
});

// Render the ingredient rows as plain buttons so the screen's edit/remove
// wiring can be exercised without the swipe gesture/Alert layer.
jest.mock('../../src/components/SwipeableIngredientRow', () => {
  const { Text, Pressable } = require('react-native');
  return {
    __esModule: true,
    default: ({ foodName, onPress, onConfirmDelete }: any) => (
      <>
        <Pressable testID={`edit-${foodName}`} onPress={onPress}>
          <Text>{foodName}</Text>
        </Pressable>
        <Pressable testID={`remove-${foodName}`} onPress={onConfirmDelete}>
          <Text>remove {foodName}</Text>
        </Pressable>
      </>
    ),
  };
});

jest.mock('../../src/components/FormInput', () => {
  const React = require('react');
  const { TextInput } = require('react-native');
  return {
    __esModule: true,
    default: React.forwardRef((props: any, ref: any) => (
      <TextInput
        ref={ref}
        testID={
          props.testID ??
          (props.placeholder === 'Meal name' ? 'meal-name-input' : undefined)
        }
        accessibilityLabel={props.accessibilityLabel}
        value={props.value}
        onChangeText={props.onChangeText}
        placeholder={props.placeholder}
      />
    )),
  };
});

// The FormInput mock above hardcodes one testID, so any second FormInput on
// the screen would collide with the meal-name field. The notes editor has its
// own behaviour and its own coverage; this suite only cares that the screen
// forwards a note into the save payload.
jest.mock('../../src/components/MarkdownNotesField', () => {
  const React = require('react');
  const { TextInput } = require('react-native');
  return {
    __esModule: true,
    default: (props: any) => (
      <TextInput
        testID="meal-notes-input"
        value={props.value}
        onChangeText={props.onCommit}
      />
    ),
  };
});

jest.mock('../../src/components/StepperInput', () => {
  const React = require('react');
  const { TextInput } = require('react-native');
  return {
    __esModule: true,
    default: ({ value, onChangeText, onBlur }: any) => (
      <TextInput
        testID="quantity-input"
        value={value}
        onChangeText={onChangeText}
        onBlur={onBlur}
      />
    ),
  };
});

jest.mock('../../src/components/BottomSheetPicker', () => {
  const React = require('react');
  const { View, Text, Pressable } = require('react-native');
  return {
    __esModule: true,
    default: ({ options, onSelect, renderTrigger, value }: any) => (
      <View>
        {renderTrigger?.({
          onPress: () => {},
          selectedOption: options.find((o: any) => o.value === value),
        })}
        {options.map((opt: any) => (
          <Pressable
            key={opt.value}
            onPress={() => onSelect(opt.value)}
            testID={`mealtype-${opt.value}`}
          >
            <Text>{opt.label}</Text>
          </Pressable>
        ))}
      </View>
    ),
  };
});

jest.mock('../../src/components/CalendarSheet', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: React.forwardRef((_p: any, ref: any) => {
      React.useImperativeHandle(ref, () => ({ present: jest.fn() }));
      return <View />;
    }),
  };
});

jest.mock('../../src/components/TimeSheet', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: React.forwardRef((_p: any, ref: any) => {
      React.useImperativeHandle(ref, () => ({ present: jest.fn() }));
      return <View />;
    }),
  };
});

const mockUseFoodEntryMealDetails =
  useFoodEntryMealDetails as jest.MockedFunction<
    typeof useFoodEntryMealDetails
  >;
const mockUseUpdateFoodEntryMeal =
  useUpdateFoodEntryMeal as jest.MockedFunction<typeof useUpdateFoodEntryMeal>;
const mockUseDeleteFoodEntryMeal =
  useDeleteFoodEntryMeal as jest.MockedFunction<typeof useDeleteFoodEntryMeal>;
const mockUseMealTypes = useMealTypes as jest.MockedFunction<
  typeof useMealTypes
>;
const mockConsume =
  consumePendingMealIngredientSelection as jest.MockedFunction<
    typeof consumePendingMealIngredientSelection
  >;

const insets = { top: 0, bottom: 0, left: 0, right: 0 };
const frame = { x: 0, y: 0, width: 390, height: 844 };

const chicken: FoodEntryMealFood = {
  food_id: 'food-1',
  food_name: 'Chicken',
  variant_id: 'var-1',
  quantity: 100,
  unit: 'g',
  serving_size: 100,
  serving_unit: 'g',
  calories: 165,
  protein: 31,
  carbs: 0,
  fat: 4,
};

const rice: FoodEntryMealFood = {
  food_id: 'food-2',
  food_name: 'Rice',
  variant_id: 'var-2',
  quantity: 150,
  unit: 'g',
  serving_size: 100,
  serving_unit: 'g',
  calories: 130,
  protein: 2.7,
  carbs: 28,
  fat: 0.3,
};

const baseMeal: FoodEntryMeal = {
  id: 'fem-1',
  user_id: 'user-1',
  meal_template_id: 'tpl-1',
  meal_type: 'breakfast',
  meal_type_id: 'mt-breakfast',
  entry_date: '2026-05-15',
  name: 'My Meal',
  description: null,
  quantity: 1,
  unit: 'serving',
  foods: [chicken],
  calories: 200,
  protein: 30,
  carbs: 5,
  fat: 5,
};

const buildIngredient = (
  overrides: Partial<MealIngredientDraft> = {}
): MealIngredientDraft => ({
  food_id: 'food-9',
  variant_id: 'var-9',
  quantity: 50,
  unit: 'g',
  brand: null,
  food_name: 'Almonds',
  serving_size: 100,
  serving_unit: 'g',
  calories: 579,
  protein: 21,
  carbs: 22,
  fat: 50,
  ...overrides,
});

describe('EditLoggedMealScreen', () => {
  const navigation = mockNavigation;

  const mockUpdateMeal = jest.fn();
  const mockConfirmAndDelete = jest.fn();
  const mockDeleteEntry = jest.fn();

  const mockMeal = (meal: FoodEntryMeal) =>
    mockUseFoodEntryMealDetails.mockReturnValue({
      meal,
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    } as any);

  beforeEach(async () => {
    await initializeI18n('en');
    await i18n.changeLanguage('en');
    jest.clearAllMocks();
    focusCallback = undefined;
    mockUseFocusEffect.mockImplementation((callback: () => void) => {
      focusCallback = callback;
    });
    mockConsume.mockReturnValue(null);
    mockMeal(baseMeal);
    mockUseUpdateFoodEntryMeal.mockReturnValue({
      updateMeal: mockUpdateMeal,
      isPending: false,
      invalidateCache: jest.fn(),
    });
    mockUseDeleteFoodEntryMeal.mockReturnValue({
      confirmAndDelete: mockConfirmAndDelete,
      deleteEntry: mockDeleteEntry,
      isPending: false,
      invalidateCache: jest.fn(),
    });
    mockUseMealTypes.mockReturnValue({
      mealTypes: [
        {
          id: 'mt-breakfast',
          name: 'breakfast',
          is_visible: true,
          sort_order: 1,
        },
        { id: 'mt-lunch', name: 'lunch', is_visible: true, sort_order: 2 },
      ] as any,
      defaultMealTypeId: 'mt-breakfast',
      isLoading: false,
      isError: false,
    });
  });

  const renderScreen = () =>
    render(
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <EditLoggedMealScreen
          navigation={navigation}
          route={
            {
              key: 'k',
              name: 'EditLoggedMeal',
              params: { foodEntryMealId: 'fem-1' },
            } as RootStackScreenProps<'EditLoggedMeal'>['route']
          }
        />
      </SafeAreaProvider>
    );

  testLiveDailyTotalsLayout(renderScreen, ScrollView, '-mx-4 -mt-4');

  it('saves merged payload (name, meal_type, meal_type_id, foods) on Save', () => {
    const screen = renderScreen();

    fireEvent.changeText(
      screen.getByTestId('meal-name-input'),
      'Updated Meal Name'
    );
    fireEvent.changeText(screen.getByTestId('quantity-input'), '2');
    fireEvent.press(screen.getByTestId('mealtype-mt-lunch'));

    pressAction(screen, navigation, 'Save');

    expect(mockUpdateMeal).toHaveBeenCalledTimes(1);
    const payload = mockUpdateMeal.mock.calls[0][0];
    expect(payload.name).toBe('Updated Meal Name');
    expect(payload.quantity).toBe(2);
    expect(payload.meal_type).toBe('lunch');
    expect(payload.meal_type_id).toBe('mt-lunch');
    expect(payload.meal_template_id).toBe('tpl-1');
    expect(payload.foods).toEqual([
      expect.objectContaining({
        food_id: 'food-1',
        variant_id: 'var-1',
        quantity: 100,
        unit: 'g',
      }),
    ]);
    // brand is a draft-only field and must not leak into the wire payload.
    expect(payload.foods[0]).not.toHaveProperty('brand');
  });

  it('updates the selected system meal type when the mounted screen changes languages', async () => {
    await i18n.changeLanguage('pl');
    const screen = renderScreen();

    expect(
      screen.getAllByText(catalogText('pl', 'mealTypes.breakfast'))
    ).not.toHaveLength(0);

    await act(async () => {
      await i18n.changeLanguage('en');
    });
    expect(screen.getAllByText('Breakfast')).not.toHaveLength(0);

    await act(async () => {
      await i18n.changeLanguage('pl');
    });
    expect(
      screen.getAllByText(catalogText('pl', 'mealTypes.breakfast'))
    ).not.toHaveLength(0);
  });

  it('scales component food quantities client-side when meal has no template', () => {
    mockMeal({ ...baseMeal, meal_template_id: null });

    const screen = renderScreen();
    fireEvent.changeText(screen.getByTestId('quantity-input'), '2');
    pressAction(screen, navigation, 'Save');

    const payload = mockUpdateMeal.mock.calls[0][0];
    expect(payload.meal_template_id).toBeNull();
    expect(payload.quantity).toBe(2);
    expect(payload.foods[0].quantity).toBe(200);
  });

  // An entry whose template was deleted keeps its snapshotted yield, and the
  // server still scales it by quantity / entry_total_servings. Treating it as
  // unscaled (the old meal_template_id check) sent client-scaled quantities
  // into a server that scales again, doubling the portion.
  it('sends base quantities for an orphaned meal that kept its snapshot', () => {
    mockMeal({
      ...baseMeal,
      meal_template_id: null,
      entry_total_servings: 2,
    });

    const screen = renderScreen();
    fireEvent.changeText(screen.getByTestId('quantity-input'), '2');
    pressAction(screen, navigation, 'Save');

    const payload = mockUpdateMeal.mock.calls[0][0];
    expect(payload.quantity).toBe(2);
    expect(payload.entry_total_servings).toBe(2);
    // Base, not 200: the server applies the multiplier on write.
    expect(payload.foods[0].quantity).toBe(100);
  });

  it('scales an orphaned snapshotted meal to the consumed total on the card', () => {
    mockMeal({
      ...baseMeal,
      meal_template_id: null,
      entry_total_servings: 2,
    });

    const screen = renderScreen();
    // Foods sum to 165 base cal; meal.calories is the consumed total.
    expect(screen.getByText('200 calories')).toBeTruthy();
  });

  it('confirms deletion when the Delete Meal button is pressed', () => {
    const screen = renderScreen();
    fireEvent.press(screen.getByText('Delete Meal'));
    expect(mockConfirmAndDelete).toHaveBeenCalled();
  });

  it('disables Save when nothing has changed', () => {
    const screen = renderScreen();
    pressAction(screen, navigation, 'Save');
    expect(mockUpdateMeal).not.toHaveBeenCalled();
  });

  it('enables Save for a note-only change', () => {
    // `dirty` did not include the note, so editing only the note left Save
    // disabled and the edit could not be saved at all.
    const screen = renderScreen();

    fireEvent.changeText(
      screen.getByTestId('meal-notes-input'),
      'reheated at work'
    );
    pressAction(screen, navigation, 'Save');

    expect(mockUpdateMeal).toHaveBeenCalledWith(
      expect.objectContaining({ notes: 'reheated at work' }),
      // The meal as one Diary entry while the save waits on the phone.
      expect.objectContaining({ entry_date: expect.any(String) })
    );
  });

  it.each(['name', 'amount', 'add', 'remove'] as const)(
    'enables Android Save after a %s edit when an ingredient has no library links',
    (edit) => {
      const os = jest.replaceProperty(Platform, 'OS', 'android');
      try {
        mockMeal({
          ...baseMeal,
          meal_template_id: null,
          foods: [
            {
              ...chicken,
              food_entry_id: 'row-1',
              food_id: null,
              variant_id: null,
            },
            { ...rice, food_entry_id: 'row-2' },
          ],
        });
        const screen = renderScreen();
        expect(
          screen.getByRole('button', { name: 'Save meal' })
        ).toBeDisabled();

        if (edit === 'name') {
          fireEvent.changeText(screen.getByTestId('meal-name-input'), 'Lunch');
        } else if (edit === 'remove') {
          fireEvent.press(screen.getByTestId('remove-Rice'));
        } else {
          mockConsume.mockReturnValueOnce({
            ingredient: buildIngredient(
              edit === 'amount' ? { ...rice, quantity: 250 } : {}
            ),
            ...(edit === 'amount' ? { ingredientIndex: 1 } : {}),
          });
          act(() => focusCallback?.());
        }

        expect(screen.getByRole('button', { name: 'Save meal' })).toBeEnabled();
        fireEvent.press(screen.getByRole('button', { name: 'Save meal' }));
        expect(mockUpdateMeal).toHaveBeenCalledWith(
          expect.objectContaining({
            foods: expect.arrayContaining([
              expect.objectContaining({
                food_name: 'Chicken',
                quantity: 100,
                calories: 165,
                serving_size: 100,
              }),
            ]),
          }),
          // The meal as one Diary entry while the save waits on the phone.
          expect.objectContaining({ entry_date: expect.any(String) })
        );
        const saved = mockUpdateMeal.mock.calls[0][0];
        expect(saved.foods[0].food_entry_id).toBe('row-1');
        if (edit !== 'remove')
          expect(saved.foods[1].food_entry_id).toBe('row-2');
        if (edit === 'add') expect(saved.foods[2].food_entry_id).toBeNull();
        expect(saved.name).toBe(edit === 'name' ? 'Lunch' : baseMeal.name);
        expect(saved.foods).toHaveLength(
          edit === 'add' ? 3 : edit === 'remove' ? 1 : 2
        );
        if (edit === 'remove') {
          expect(saved.foods).not.toEqual(
            expect.arrayContaining([
              expect.objectContaining({ food_name: 'Rice' }),
            ])
          );
        } else {
          expect(saved.foods).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                ...rice,
                quantity: edit === 'amount' ? 250 : 150,
              }),
            ])
          );
        }
        if (edit === 'add') {
          expect(saved.foods).toEqual(
            expect.arrayContaining([
              expect.objectContaining({ food_name: 'Almonds', quantity: 50 }),
            ])
          );
        }
      } finally {
        os.restore();
      }
    }
  );

  it('opens the meal-builder picker when Add Food is pressed', () => {
    const screen = renderScreen();
    fireEvent.press(screen.getByText('Add Food'));
    expect(navigation.push).toHaveBeenCalledWith('FoodSearch', {
      pickerMode: 'meal-builder',
    });
  });

  it('saves a changed meal while preserving a zero-quantity recipe ingredient', () => {
    mockMeal({ ...baseMeal, foods: [chicken, { ...rice, quantity: 0 }] });
    const screen = renderScreen();
    fireEvent.changeText(screen.getByTestId('meal-name-input'), 'Updated Meal');
    pressAction(screen, navigation, 'Save');
    expect(mockUpdateMeal).toHaveBeenCalledWith(
      expect.objectContaining({
        foods: [
          expect.objectContaining({ quantity: 100 }),
          expect.objectContaining({ food_id: 'food-2', quantity: 0 }),
        ],
      }),
      // The meal as one Diary entry while the save waits on the phone.
      expect.objectContaining({ entry_date: expect.any(String) })
    );
  });

  it('keeps Save disabled when all ingredient amounts are zero', () => {
    mockMeal({ ...baseMeal, foods: [{ ...chicken, quantity: 0 }] });
    const screen = renderScreen();
    fireEvent.changeText(screen.getByTestId('meal-name-input'), 'Updated Meal');
    pressAction(screen, navigation, 'Save');
    expect(mockUpdateMeal).not.toHaveBeenCalled();
  });

  it('appends a food picked via the meal builder to the saved payload', () => {
    // Non-template so displayScale is 1 and the picked 50 g is stored as-is.
    mockMeal({ ...baseMeal, meal_template_id: null });
    const screen = renderScreen();

    mockConsume.mockReturnValueOnce({ ingredient: buildIngredient() });
    act(() => {
      focusCallback?.();
    });

    pressAction(screen, navigation, 'Save');

    const payload = mockUpdateMeal.mock.calls[0][0];
    expect(payload.foods).toHaveLength(2);
    expect(payload.foods[1]).toEqual(
      expect.objectContaining({
        food_id: 'food-9',
        variant_id: 'var-9',
        quantity: 50,
        unit: 'g',
      })
    );
  });

  it('navigates to the meal builder to edit an ingredient on row tap', () => {
    const screen = renderScreen();
    fireEvent.press(screen.getByTestId('edit-Chicken'));
    expect(navigation.navigate).toHaveBeenCalledWith(
      'FoodEntryAdd',
      expect.objectContaining({
        pickerMode: 'meal-builder',
        ingredientIndex: 0,
        returnDepth: 1,
      })
    );
  });

  it('replaces an edited ingredient at its index on return', () => {
    // Non-template so displayScale is 1 and the edited 250 g is stored as-is.
    mockMeal({ ...baseMeal, meal_template_id: null });
    const screen = renderScreen();

    mockConsume.mockReturnValueOnce({
      ingredient: buildIngredient({
        food_id: 'food-1',
        variant_id: 'var-1',
        food_name: 'Chicken',
        quantity: 250,
      }),
      ingredientIndex: 0,
    });
    act(() => {
      focusCallback?.();
    });

    pressAction(screen, navigation, 'Save');

    const payload = mockUpdateMeal.mock.calls[0][0];
    expect(payload.foods).toHaveLength(1);
    expect(payload.foods[0].quantity).toBe(250);
  });

  it('unscales a picked food by the servings multiplier before storing', () => {
    // Non-template, servings bumped to 2 -> displayScale 2. The picker returns
    // consumed amounts, so a 100 g pick is stored at base 50 and saved back to
    // the consumed 100 (base 50 x scaleFactor 2).
    mockMeal({ ...baseMeal, meal_template_id: null });
    const screen = renderScreen();
    fireEvent.changeText(screen.getByTestId('quantity-input'), '2');

    mockConsume.mockReturnValueOnce({
      ingredient: buildIngredient({ quantity: 100 }),
    });
    act(() => {
      focusCallback?.();
    });

    pressAction(screen, navigation, 'Save');

    const payload = mockUpdateMeal.mock.calls[0][0];
    expect(payload.foods[1]).toEqual(
      expect.objectContaining({ food_id: 'food-9', quantity: 100 })
    );
  });

  it('stages removal of a non-last ingredient until Save (no immediate delete)', () => {
    mockMeal({ ...baseMeal, foods: [chicken, rice] });
    const screen = renderScreen();

    fireEvent.press(screen.getByTestId('remove-Rice'));

    expect(mockDeleteEntry).not.toHaveBeenCalled();

    pressAction(screen, navigation, 'Save');
    const payload = mockUpdateMeal.mock.calls[0][0];
    expect(payload.foods).toHaveLength(1);
    expect(payload.foods[0].food_id).toBe('food-1');
  });

  it('stages removal of the last ingredient instead of deleting the meal', () => {
    const screen = renderScreen();
    fireEvent.press(screen.getByTestId('remove-Chicken'));
    // No immediate server action; the meal entry is preserved.
    expect(mockDeleteEntry).not.toHaveBeenCalled();
    expect(mockConfirmAndDelete).not.toHaveBeenCalled();
    // An empty meal cannot be saved.
    pressAction(screen, navigation, 'Save');
    expect(mockUpdateMeal).not.toHaveBeenCalled();
  });

  it('scales a template meal to the consumed total on the nutrition card', () => {
    // baseMeal is template-linked: foods sum to 165 base cal, but meal.calories
    // is the consumed total (200). The card must show 200, not the base 165.
    const screen = renderScreen();
    expect(screen.getByText('200 calories')).toBeTruthy();
  });

  it('switches a logged serving meal to grams with auto-summed batch weight and saves unit and entry_total_servings', () => {
    mockUseTemplateMeal.mockReturnValue({
      meal: {
        id: 'tpl-1',
        serving_size: 1,
        serving_unit: 'serving',
        total_servings: 2,
      },
    });
    mockMeal({
      ...baseMeal,
      unit: 'serving',
      quantity: 1,
      entry_total_servings: 2,
      foods: [
        { ...chicken, quantity: 400, unit: 'g' },
        { ...rice, quantity: 200, unit: 'g' },
      ],
    });

    const screen = renderScreen();

    fireEvent.press(screen.getByTestId('mealtype-g'));

    const batchInput = screen.getByLabelText('Total dish weight (g)');
    expect(batchInput.props.value).toBe('600');
    expect(screen.getByTestId('quantity-input').props.value).toBe('300');

    fireEvent.changeText(screen.getByTestId('quantity-input'), '157');
    pressAction(screen, navigation, 'Save');

    const payload = mockUpdateMeal.mock.calls[0][0];
    expect(payload).toEqual(
      expect.objectContaining({
        unit: 'g',
        quantity: 157,
        entry_total_servings: 600,
      })
    );
  });

  it('restores the exact gram portion after switching g -> serving -> g', () => {
    mockUseTemplateMeal.mockReturnValue({
      meal: {
        id: 'tpl-1',
        serving_size: 1,
        serving_unit: 'serving',
        total_servings: 4,
      },
    });
    mockMeal({
      ...baseMeal,
      unit: 'g',
      quantity: 350,
      entry_total_servings: 700,
      foods: [
        { ...chicken, quantity: 500, unit: 'g' },
        { ...rice, quantity: 200, unit: 'g' },
      ],
    });

    const screen = renderScreen();

    fireEvent.press(screen.getByTestId('mealtype-serving'));
    expect(screen.getByTestId('quantity-input').props.value).toBe('2');

    fireEvent.press(screen.getByTestId('mealtype-g'));
    expect(screen.getByLabelText('Total dish weight (g)').props.value).toBe(
      '700'
    );
    expect(screen.getByTestId('quantity-input').props.value).toBe('350');
  });

  it('uses the entry snapshotted yield when returning to the original unit after template yield changed', () => {
    // Template was later edited to 2 servings, while the diary entry still has
    // its snapshotted 4-serving yield.
    mockUseTemplateMeal.mockReturnValue({
      meal: {
        id: 'tpl-1',
        serving_size: 1,
        serving_unit: 'serving',
        total_servings: 2,
      },
    });
    mockMeal({
      ...baseMeal,
      unit: 'serving',
      quantity: 1,
      entry_total_servings: 4,
      foods: [
        { ...chicken, quantity: 500, unit: 'g' },
        { ...rice, quantity: 200, unit: 'g' },
      ],
    });

    const screen = renderScreen();

    fireEvent.press(screen.getByTestId('mealtype-g'));
    expect(screen.getByTestId('quantity-input').props.value).toBe('175');

    fireEvent.press(screen.getByTestId('mealtype-serving'));
    expect(screen.getByTestId('quantity-input').props.value).toBe('1');
  });

  it('preserves legacy_serving_unit_math in both conversion directions and preview', () => {
    mockUseTemplateMeal.mockReturnValue({
      meal: {
        id: 'tpl-1',
        serving_size: 1,
        serving_unit: 'serving',
        total_servings: 4,
      },
    });
    mockMeal({
      ...baseMeal,
      unit: 'serving',
      quantity: 1,
      entry_total_servings: 4,
      legacy_serving_unit_math: true,
      calories: 1000,
      foods: [
        {
          ...chicken,
          quantity: 500,
          unit: 'g',
          serving_size: 100,
          calories: 200,
        },
      ],
    });

    const screen = renderScreen();
    expect(screen.getByText('1000 calories')).toBeTruthy();

    fireEvent.press(screen.getByTestId('mealtype-g'));
    expect(screen.getByLabelText('Total dish weight (g)').props.value).toBe(
      '500'
    );
    expect(screen.getByTestId('quantity-input').props.value).toBe('500');
    expect(screen.getByText('1000 calories')).toBeTruthy();

    fireEvent.press(screen.getByTestId('mealtype-serving'));
    expect(screen.getByTestId('quantity-input').props.value).toBe('1');
    expect(screen.getByText('1000 calories')).toBeTruthy();
  });

  it('keeps historical weight entries with null entry_total_servings editable for metadata changes', () => {
    mockUseTemplateMeal.mockReturnValue({ meal: undefined });
    mockMeal({
      ...baseMeal,
      meal_template_id: null,
      unit: 'g',
      quantity: 250,
      entry_total_servings: null,
    });

    const screen = renderScreen();
    fireEvent.changeText(screen.getByTestId('meal-name-input'), 'Renamed');
    pressAction(screen, navigation, 'Save');

    expect(mockUpdateMeal).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Renamed',
        unit: 'g',
        quantity: 250,
        entry_total_servings: null,
      }),
      expect.anything()
    );
  });

  it('preserves legacy_serving_unit_math when reopening a legacy entry saved in grams and switching back to servings', () => {
    mockUseTemplateMeal.mockReturnValue({
      meal: {
        id: 'tpl-1',
        serving_size: 1,
        serving_unit: 'serving',
        total_servings: 4,
      },
    });
    mockMeal({
      ...baseMeal,
      unit: 'g',
      quantity: 500,
      entry_total_servings: 500,
      legacy_serving_unit_math: true,
      calories: 1000,
      foods: [
        {
          ...chicken,
          quantity: 500,
          unit: 'g',
          serving_size: 100,
          calories: 200,
        },
      ],
    });

    const screen = renderScreen();
    expect(screen.getByText('1000 calories')).toBeTruthy();

    fireEvent.press(screen.getByTestId('mealtype-serving'));
    expect(screen.getByTestId('quantity-input').props.value).toBe('1');
    expect(screen.getByText('1000 calories')).toBeTruthy();

    pressAction(screen, navigation, 'Save');
    expect(mockUpdateMeal).toHaveBeenCalledWith(
      expect.objectContaining({
        unit: 'serving',
        quantity: 1,
      }),
      expect.anything()
    );
  });

  it('does not apply legacy denominator-one scaling to template-less entries with null entry_total_servings', () => {
    mockUseTemplateMeal.mockReturnValue({ meal: undefined });
    mockMeal({
      ...baseMeal,
      meal_template_id: null,
      unit: 'serving',
      quantity: 2,
      entry_total_servings: null,
      legacy_serving_unit_math: true,
      calories: 1000,
      foods: [
        {
          ...chicken,
          quantity: 500,
          unit: 'g',
          serving_size: 100,
          calories: 200,
        },
      ],
    });

    const screen = renderScreen();
    fireEvent.press(screen.getByTestId('mealtype-g'));

    expect(screen.getByLabelText('Total dish weight (g)').props.value).toBe(
      '500'
    );
    expect(screen.getByTestId('quantity-input').props.value).toBe('500');
  });

  it('retains an explicit ingredient-sum reset across g -> serving -> g round trips', () => {
    mockUseTemplateMeal.mockReturnValue({
      meal: {
        id: 'tpl-1',
        serving_size: 1,
        serving_unit: 'serving',
        total_servings: 4,
      },
    });
    mockMeal({
      ...baseMeal,
      unit: 'g',
      quantity: 350,
      entry_total_servings: 700,
      foods: [{ ...chicken, quantity: 500, unit: 'g' }],
    });

    const screen = renderScreen();
    fireEvent.press(screen.getByText('Use ingredient sum (500 g)'));
    expect(screen.getByLabelText('Total dish weight (g)').props.value).toBe(
      '500'
    );

    fireEvent.press(screen.getByTestId('mealtype-serving'));
    fireEvent.press(screen.getByTestId('mealtype-g'));

    expect(screen.getByLabelText('Total dish weight (g)').props.value).toBe(
      '500'
    );
    expect(screen.getByTestId('quantity-input').props.value).toBe('350');
  });

  it('snapshots the destination serving total when converting from grams so a later template refetch does not alter the portion', () => {
    mockUseTemplateMeal.mockReturnValue({
      meal: {
        id: 'tpl-1',
        serving_size: 1,
        serving_unit: 'serving',
        total_servings: 4,
      },
    });
    mockMeal({
      ...baseMeal,
      unit: 'g',
      quantity: 350,
      entry_total_servings: 700,
      calories: 500,
      foods: [
        {
          ...chicken,
          quantity: 500,
          unit: 'g',
          serving_size: 100,
          calories: 200,
        },
        { ...rice, quantity: 200, unit: 'g', serving_size: 100, calories: 0 },
      ],
    });

    const screen = renderScreen();
    fireEvent.press(screen.getByTestId('mealtype-serving'));
    expect(screen.getByTestId('quantity-input').props.value).toBe('2');

    // Simulate a late template refetch changing the template yield from 4 to 2.
    mockUseTemplateMeal.mockReturnValue({
      meal: {
        id: 'tpl-1',
        serving_size: 1,
        serving_unit: 'serving',
        total_servings: 2,
      },
    });
    screen.rerender(
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <EditLoggedMealScreen
          navigation={navigation}
          route={
            {
              key: 'k',
              name: 'EditLoggedMeal',
              params: { foodEntryMealId: 'fem-1' },
            } as RootStackScreenProps<'EditLoggedMeal'>['route']
          }
        />
      </SafeAreaProvider>
    );

    expect(screen.getByText('500 calories')).toBeTruthy();
    pressAction(screen, navigation, 'Save');
    expect(mockUpdateMeal).toHaveBeenCalledWith(
      expect.objectContaining({
        unit: 'serving',
        quantity: 2,
        entry_total_servings: 4,
      }),
      expect.anything()
    );
  });

  it('rejects non-finite batch weights so Save stays disabled instead of sending null entry_total_servings', () => {
    mockUseTemplateMeal.mockReturnValue({
      meal: {
        id: 'tpl-1',
        serving_size: 1,
        serving_unit: 'serving',
        total_servings: 4,
      },
      isLoading: false,
    });
    mockMeal({
      ...baseMeal,
      unit: 'g',
      quantity: 250,
      entry_total_servings: 500,
    });

    const screen = renderScreen();
    fireEvent.changeText(
      screen.getByLabelText('Total dish weight (g)'),
      '9'.repeat(310)
    );

    pressAction(screen, navigation, 'Save');
    expect(mockUpdateMeal).not.toHaveBeenCalled();
  });

  it('keeps the original logged unit available after switching to grams when the template unit changed', () => {
    mockUseTemplateMeal.mockReturnValue({
      meal: {
        id: 'tpl-1',
        serving_size: 1,
        serving_unit: 'piece',
        total_servings: 4,
      },
      isLoading: false,
    });
    mockMeal({
      ...baseMeal,
      unit: 'serving',
      quantity: 1,
      entry_total_servings: 4,
    });

    const screen = renderScreen();
    fireEvent.press(screen.getByTestId('mealtype-g'));

    expect(screen.getByTestId('mealtype-serving')).toBeTruthy();
    expect(screen.getByTestId('mealtype-piece')).toBeTruthy();
  });

  it('defers unit switching while a linked non-legacy entry without stored yield is still loading its template', () => {
    mockUseTemplateMeal.mockReturnValue({
      meal: undefined,
      isLoading: true,
    });
    mockMeal({
      ...baseMeal,
      meal_template_id: 'tpl-1',
      unit: 'serving',
      quantity: 1,
      entry_total_servings: null,
      legacy_serving_unit_math: false,
      foods: [{ ...chicken, quantity: 400, unit: 'g' }],
    });

    const screen = renderScreen();
    const trigger = screen.getByLabelText('Select Unit');
    expect(trigger.props.accessibilityState?.disabled).toBe(true);

    // Trying to switch while template yield is still loading must be ignored.
    fireEvent.press(screen.getByTestId('mealtype-g'));
    expect(screen.getByTestId('quantity-input').props.value).toBe('1');

    // Once the template resolves (4 servings), switching to grams converts 1/4 of 400g = 100g.
    mockUseTemplateMeal.mockReturnValue({
      meal: {
        id: 'tpl-1',
        serving_size: 1,
        serving_unit: 'serving',
        total_servings: 4,
      },
      isLoading: false,
    });
    screen.rerender(
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <EditLoggedMealScreen
          navigation={navigation}
          route={
            {
              key: 'k',
              name: 'EditLoggedMeal',
              params: { foodEntryMealId: 'fem-1' },
            } as RootStackScreenProps<'EditLoggedMeal'>['route']
          }
        />
      </SafeAreaProvider>
    );

    expect(
      screen.getByLabelText('Select Unit').props.accessibilityState?.disabled
    ).toBe(false);
    fireEvent.press(screen.getByTestId('mealtype-g'));
    expect(screen.getByTestId('quantity-input').props.value).toBe('100');
  });

  it('keeps unit conversion disabled after a template lookup fails while still allowing independent edits', () => {
    mockUseTemplateMeal.mockReturnValue({
      meal: undefined,
      isLoading: false,
    });
    mockMeal({
      ...baseMeal,
      meal_template_id: 'tpl-1',
      unit: 'serving',
      quantity: 1,
      entry_total_servings: null,
      legacy_serving_unit_math: false,
      foods: [{ ...chicken, quantity: 400, unit: 'g' }],
    });

    const screen = renderScreen();
    expect(
      screen.getByLabelText('Select Unit').props.accessibilityState?.disabled
    ).toBe(true);

    fireEvent.press(screen.getByTestId('mealtype-g'));
    expect(screen.getByTestId('quantity-input').props.value).toBe('1');

    fireEvent.changeText(screen.getByTestId('meal-name-input'), 'Renamed');
    pressAction(screen, navigation, 'Save');
    expect(mockUpdateMeal).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Renamed',
        unit: 'serving',
        quantity: 1,
      }),
      expect.anything()
    );
  });

  it('blocks switching from grams back to servings when the batch weight is empty', () => {
    mockUseTemplateMeal.mockReturnValue({
      meal: {
        id: 'tpl-1',
        serving_size: 1,
        serving_unit: 'serving',
        total_servings: 4,
      },
      isLoading: false,
    });
    mockMeal({
      ...baseMeal,
      unit: 'serving',
      quantity: 1,
      entry_total_servings: 4,
      foods: [{ ...chicken, quantity: 400, unit: 'g' }],
    });

    const screen = renderScreen();
    fireEvent.press(screen.getByTestId('mealtype-g'));
    expect(screen.getByTestId('quantity-input').props.value).toBe('100');

    // Clear the batch weight, then try switching back to serving.
    fireEvent.changeText(screen.getByLabelText('Total dish weight (g)'), '');
    fireEvent.press(screen.getByTestId('mealtype-serving'));

    // Unit and quantity remain unchanged instead of inflating to 100 servings.
    expect(screen.getByLabelText('Total dish weight (g)')).toBeTruthy();
    expect(screen.getByTestId('quantity-input').props.value).toBe('100');
    pressAction(screen, navigation, 'Save');
    expect(mockUpdateMeal).not.toHaveBeenCalled();
  });

  it('snapshots the source yield during serving-to-gram conversion so a later template refetch does not skew preview calories', () => {
    mockUseTemplateMeal.mockReturnValue({
      meal: {
        id: 'tpl-1',
        serving_size: 1,
        serving_unit: 'serving',
        total_servings: 4,
      },
      isLoading: false,
    });
    mockMeal({
      ...baseMeal,
      meal_template_id: 'tpl-1',
      unit: 'serving',
      quantity: 1,
      entry_total_servings: null,
      legacy_serving_unit_math: false,
      calories: 250,
      foods: [
        {
          ...chicken,
          quantity: 500,
          unit: 'g',
          serving_size: 100,
          calories: 200,
        },
        { ...rice, quantity: 200, unit: 'g', serving_size: 100, calories: 0 },
      ],
    });

    const screen = renderScreen();
    fireEvent.press(screen.getByTestId('mealtype-g'));
    expect(screen.getByTestId('quantity-input').props.value).toBe('175');
    expect(screen.getByLabelText('Total dish weight (g)').props.value).toBe(
      '700'
    );
    expect(screen.getByText('250 calories')).toBeTruthy();

    // Simulate a late template refetch changing yield from 4 to 2.
    mockUseTemplateMeal.mockReturnValue({
      meal: {
        id: 'tpl-1',
        serving_size: 1,
        serving_unit: 'serving',
        total_servings: 2,
      },
      isLoading: false,
    });
    screen.rerender(
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <EditLoggedMealScreen
          navigation={navigation}
          route={
            {
              key: 'k',
              name: 'EditLoggedMeal',
              params: { foodEntryMealId: 'fem-1' },
            } as RootStackScreenProps<'EditLoggedMeal'>['route']
          }
        />
      </SafeAreaProvider>
    );

    expect(screen.getByText('250 calories')).toBeTruthy();
  });
});
