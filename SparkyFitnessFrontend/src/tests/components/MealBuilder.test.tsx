import { act, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import MealBuilder from '@/components/MealBuilder';
import type { Food, FoodVariant } from '@/types/food';
import {
  createFoodEntryMeal,
  getFoodEntryMealWithComponents,
  updateFoodEntryMeal,
} from '@/api/Diary/foodEntryService';
import { renderWithClient } from '../test-utils';

// Mock react-i18next
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'user-1', activeUserId: 'user-1' } }),
}));

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

jest.mock('@/hooks/Settings/useFeatureChoices', () => ({
  useSetWebFeatureChoice: () => ({
    state: 'ready',
    isPending: false,
    setFeatureOn: jest.fn(),
  }),
}));

// Mock contexts
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({ activeUserId: 'test-user-id' }),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    loggingLevel: 'debug',
    itemDisplayLimit: 100,
    nutrientDisplayPreferences: [
      {
        view_group: 'quick_info',
        platform: 'desktop',
        visible_nutrients: ['calories', 'protein', 'carbs', 'fat'],
      },
    ],
    energyUnit: 'kcal' as const,
    convertEnergy: (value: number) => value,
  }),
}));

jest.mock('@/hooks/Settings/useFoodLoggingPreferences', () => ({
  useFoodLoggingPreferences: () => ({
    foodServingUnit: 'metric' as const,
    quantityMode: 'default' as const,
    nutrientDisplayMode: 'consumed' as const,
    carbDisplayBasis: 'total' as const,
  }),
}));

// Mock toast
const mockToast = jest.fn();
jest.mock('@/hooks/use-toast', () => ({
  toast: (...args: unknown[]) => mockToast(...args),
}));

// Mock logging
jest.mock('@/utils/logging', () => ({
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
}));

// Mock services
const mockCreateMeal = jest.fn();
const mockUpdateMeal = jest.fn();
const mockGetMealById = jest.fn();
jest.mock('@/api/Foods/meals', () => ({
  createMeal: (...args: unknown[]) => mockCreateMeal(...args),
  updateMeal: (...args: unknown[]) => mockUpdateMeal(...args),
  getMealById: (...args: unknown[]) => mockGetMealById(...args),
}));

jest.mock('@/api/Diary/foodEntryService', () => ({
  createFoodEntryMeal: jest.fn(),
  updateFoodEntryMeal: jest.fn(),
  getFoodEntryMealWithComponents: jest.fn().mockResolvedValue(null),
}));

// Mock complex sub-components as simple stubs
jest.mock('@/components/FoodUnitSelector', () => {
  return function MockFoodUnitSelector({
    food,
    onSelect,
  }: {
    food: Food;
    onSelect: (
      food: Food,
      quantity: number,
      unit: string,
      variant: FoodVariant
    ) => void;
  }) {
    if (!food.default_variant) return null;
    // The picker supplies a stand-in ID for a serving without a library link.
    const selected = {
      ...food.default_variant,
      id:
        food.default_variant.id ||
        (food.id.startsWith('temp-') ? 'default' : food.id),
    };
    return (
      <button onClick={() => onSelect(food, 2, 'piece', selected)}>
        Double amount
      </button>
    );
  };
});

jest.mock('@/components/FoodSearch/FoodSearchDialog', () => {
  return function MockFoodSearchDialog(props: {
    open?: boolean;
    initialSearchTerm?: string;
  }) {
    return (
      <div data-testid="food-search-dialog">
        FoodSearchDialog
        {props.open ? ` open:${props.initialSearchTerm ?? ''}` : ''}
      </div>
    );
  };
});

const sampleFoods = [
  {
    food_id: 'food1',
    food_name: 'Apple',
    variant_id: 'v1',
    quantity: 1,
    unit: 'piece',
    calories: 95,
    protein: 0.5,
    carbs: 25,
    fat: 0.3,
    serving_size: 1,
    serving_unit: 'piece',
  },
];

describe('MealBuilder', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it.each(['food1', undefined])(
    'keeps the diary snapshot when editing an amount without a variant (food %s)',
    async (food_id) => {
      const ingredient = sampleFoods[0];
      if (!ingredient) throw new Error('Missing meal fixture ingredient');
      const detached = {
        ...ingredient,
        food_entry_id: 'logged-apple',
        food_id,
        variant_id: undefined,
      };
      renderWithClient(
        <MealBuilder
          initialFoods={[detached]}
          source="food-diary"
          foodEntryId="entry-1"
          foodEntryDate="2026-10-16"
          foodEntryMealType="dinner"
        />
      );
      fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
      fireEvent.click(screen.getByRole('button', { name: 'Double amount' }));
      fireEvent.change(screen.getByLabelText('Meal Name'), {
        target: { value: 'Edited meal' },
      });
      fireEvent.click(screen.getByText('Update Entry'));
      await waitFor(() =>
        expect(updateFoodEntryMeal).toHaveBeenCalledWith(
          'entry-1',
          expect.objectContaining({
            name: 'Edited meal',
            foods: [expect.objectContaining({ ...detached, quantity: 2 })],
          })
        )
      );
      expect(mockCreateMeal).not.toHaveBeenCalled();
    }
  );

  it('gives a photo-built diary meal the full serving model', async () => {
    // A new custom meal in the diary (no mealId, no foodEntryId) is the photo
    // path: the ingredients are a whole dish, so it gets the same unit +
    // amount + serving size controls a saved meal has, plus how much was eaten.
    renderWithClient(
      <MealBuilder
        initialFoods={sampleFoods}
        source="food-diary"
        foodEntryDate="2026-08-28"
        foodEntryMealType="dinner"
      />
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Total Servings')).toBeInTheDocument();
    });
    expect(
      screen.getByLabelText('Quantity Consumed (serving)')
    ).toBeInTheDocument();
    // The unit is a real choice here, unlike the template-backed diary flows.
    expect(screen.getByRole('combobox')).toBeEnabled();
  });

  it('calculates the consumed meal quantity and updates nutrition', async () => {
    renderWithClient(
      <MealBuilder
        initialFoods={sampleFoods}
        source="food-diary"
        foodEntryDate="2026-08-28"
        foodEntryMealType="dinner"
      />
    );
    const input = await screen.findByLabelText('Quantity Consumed (serving)');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '1/2' } });
    fireEvent.blur(input);
    expect(input).toHaveValue('0.5');
    expect(
      screen
        .getAllByText((_content, element) =>
          /^Calories:/.test(element?.textContent ?? '')
        )
        .at(-1)?.textContent
    ).toMatch(/48/);
    fireEvent.change(input, { target: { value: '1/0' } });
    expect(screen.getByRole('button', { name: 'Update Entry' })).toBeDisabled();
  });

  it('toggles diary nutrition between the consumed portion and the whole dish', async () => {
    // The diary dialog shows the portion by default, but the whole-dish totals
    // have to stay reachable so the ingredient list above (which is always at
    // dish scale) can be reconciled against a number.
    renderWithClient(
      <MealBuilder
        initialFoods={sampleFoods}
        source="food-diary"
        foodEntryDate="2026-08-28"
        foodEntryMealType="dinner"
      />
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Total Servings')).toBeInTheDocument();
    });

    // The label and value are separate text nodes, so read the row's textContent.
    const caloriesRow = () =>
      screen
        .getAllByText((_content, element) =>
          /^Calories:/.test(element?.textContent ?? '')
        )
        .at(-1)?.textContent;

    // Default: one serving of a dish that yields one, so the portion is all of it.
    expect(screen.getByRole('tab', { name: 'Consumed' })).toBeInTheDocument();
    expect(caloriesRow()).toMatch(/95/);

    // Yield 4, still one serving consumed: the portion is a quarter (95/4,
    // shown rounded)...
    fireEvent.change(screen.getByLabelText('Total Servings'), {
      target: { value: '4' },
    });
    await waitFor(() => {
      expect(caloriesRow()).toMatch(/24/);
    });

    // ...while Total keeps showing the whole dish.
    // Radix tabs activate on mousedown, not click.
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Total' }));
    await waitFor(() => {
      expect(caloriesRow()).toMatch(/95/);
    });
  });

  it('restricts diary unit choices to the meal unit plus weight units and shows whole dish yield', async () => {
    renderWithClient(
      <MealBuilder
        initialFoods={sampleFoods}
        source="food-diary"
        foodEntryId="entry-1"
        foodEntryDate="2026-08-28"
        foodEntryMealType="dinner"
      />
    );

    await waitFor(() => {
      expect(
        screen.getByLabelText('Quantity Consumed (serving)')
      ).toBeInTheDocument();
      expect(screen.getByRole('combobox')).not.toBeDisabled();
    });
    const unitTrigger = screen.getByRole('combobox');
    fireEvent.click(unitTrigger);
    expect(
      await screen.findByRole('option', { name: /serving/i })
    ).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /grams/i })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /ounces/i })).toBeInTheDocument();
    expect(
      screen.queryByRole('option', { name: /cup/i })
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText('Total Servings')).toBeInTheDocument();
  });

  it('rounds derived total_servings for non-serving meals before saving', async () => {
    mockCreateMeal.mockResolvedValue({ id: 'new-meal', name: 'My Meal' });

    renderWithClient(
      <MealBuilder
        initialFoods={sampleFoods}
        initialServingUnit="ml"
        initialServingSize={333}
      />
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Meal Name')).toHaveValue('Logged Meal');
    });
    fireEvent.change(screen.getByLabelText('Meal Name'), {
      target: { value: 'My Meal' },
    });

    fireEvent.change(screen.getByLabelText('Total Amount (ml)'), {
      target: { value: '1000' },
    });
    fireEvent.change(screen.getByLabelText('Default Serving Size (ml)'), {
      target: { value: '333' },
    });
    fireEvent.click(screen.getByText('Save Meal'));

    await waitFor(() => {
      expect(mockCreateMeal).toHaveBeenCalledWith(
        expect.objectContaining({
          serving_unit: 'ml',
          serving_size: 333,
          total_servings: 3.003003,
        }),
        []
      );
    });
  });

  it('renders in create mode with correct labels', () => {
    renderWithClient(<MealBuilder />);

    expect(screen.getByText('Meal Name')).toBeInTheDocument();
    expect(screen.getByText('Description (Optional)')).toBeInTheDocument();
    expect(screen.getByText('Share with Public')).toBeInTheDocument();
    expect(screen.getByText('Save Meal')).toBeInTheDocument();
    expect(screen.getByText('Cancel')).toBeInTheDocument();
    expect(screen.getByText('Add Food')).toBeInTheDocument();
  });

  it('shows empty state message when no foods added', () => {
    renderWithClient(<MealBuilder />);
    expect(
      screen.getByText('No foods added to this meal yet.')
    ).toBeInTheDocument();
  });

  it('shows validation error when saving with no foods', () => {
    renderWithClient(<MealBuilder />);
    fireEvent.click(screen.getByText('Save Meal'));

    expect(mockToast).toHaveBeenCalledWith({
      title: 'Error',
      description: 'A meal must contain at least one food item.',
      variant: 'destructive',
    });
  });

  it('shows validation error for empty meal name when foods exist', async () => {
    renderWithClient(<MealBuilder initialFoods={sampleFoods} />);

    // useEffect sets name to 'Logged Meal' — wait for it, then clear it
    await waitFor(() => {
      expect(screen.getByLabelText('Meal Name')).toHaveValue('Logged Meal');
    });
    fireEvent.change(screen.getByLabelText('Meal Name'), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByText('Save Meal'));

    expect(mockToast).toHaveBeenCalledWith({
      title: 'Error',
      description: 'Meal name cannot be empty.',
      variant: 'destructive',
    });
  });

  it('loads existing meal data in edit mode', async () => {
    const mockMeal = {
      id: 'meal1',
      name: 'Test Meal',
      description: 'A test description',
      is_public: true,
      serving_size: 1,
      serving_unit: 'serving',
      foods: sampleFoods,
    };
    mockGetMealById.mockResolvedValue(mockMeal);

    renderWithClient(<MealBuilder mealId="meal1" />);

    await waitFor(() => {
      expect(mockGetMealById).toHaveBeenCalledWith('meal1');
    });

    await waitFor(() => {
      expect(screen.getByDisplayValue('Test Meal')).toBeInTheDocument();
      expect(
        screen.getByDisplayValue('A test description')
      ).toBeInTheDocument();
      expect(screen.getByText('Apple')).toBeInTheDocument();
    });
  });

  it('calls createMeal on save with valid data', async () => {
    const mockResult = { id: 'new-meal', name: 'My Meal', foods: sampleFoods };
    mockCreateMeal.mockResolvedValue(mockResult);
    const onSave = jest.fn();

    renderWithClient(
      <MealBuilder initialFoods={sampleFoods} onSave={onSave} />
    );

    // Set meal name
    fireEvent.change(screen.getByLabelText('Meal Name'), {
      target: { value: 'My Meal' },
    });
    fireEvent.click(screen.getByText('Save Meal'));

    await waitFor(() => {
      expect(mockCreateMeal).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'My Meal' }),
        // No image files staged in this flow.
        []
      );
    });

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith();
    });
  });

  it('calls updateMeal when saving in edit mode', async () => {
    const mockMeal = {
      id: 'meal1',
      name: 'Original',
      description: '',
      is_public: false,
      serving_size: 1,
      serving_unit: 'serving',
      foods: sampleFoods,
    };
    mockGetMealById.mockResolvedValue(mockMeal);
    const mockUpdated = { ...mockMeal, name: 'Updated' };
    mockUpdateMeal.mockResolvedValue(mockUpdated);
    const onSave = jest.fn();

    renderWithClient(<MealBuilder mealId="meal1" onSave={onSave} />);

    await waitFor(() => {
      expect(screen.getByDisplayValue('Original')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('Meal Name'), {
      target: { value: 'Updated' },
    });
    fireEvent.click(screen.getByText('Save Meal'));

    await waitFor(() => {
      expect(mockUpdateMeal).toHaveBeenCalledWith(
        'meal1',
        expect.objectContaining({ name: 'Updated' }),
        // No image files staged in this flow.
        []
      );
    });

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith();
    });
  });

  it('loads recipe fields and saves them back with an added step', async () => {
    mockGetMealById.mockResolvedValue({
      id: 'meal1',
      name: 'Soup',
      description: '',
      is_public: false,
      serving_size: 1,
      serving_unit: 'serving',
      prep_minutes: 10,
      cook_minutes: 20,
      source_url: 'https://example.com/soup',
      tags: ['Dinner'],
      recipe_steps: [{ text: 'Chop', section: null, timer_seconds: null }],
      foods: sampleFoods,
    });
    mockUpdateMeal.mockResolvedValue({ id: 'meal1' });

    renderWithClient(<MealBuilder mealId="meal1" />);

    await waitFor(() => {
      expect(screen.getByDisplayValue('Chop')).toBeInTheDocument();
    });
    expect(screen.getByLabelText('Prep time (min)')).toHaveValue('10');

    fireEvent.click(screen.getByText('Add step'));
    fireEvent.change(screen.getByLabelText('Step 2'), {
      target: { value: 'Simmer' },
    });
    fireEvent.click(screen.getByText('Save Meal'));

    await waitFor(() => {
      expect(mockUpdateMeal).toHaveBeenCalledWith(
        'meal1',
        expect.objectContaining({
          prep_minutes: 10,
          cook_minutes: 20,
          source_url: 'https://example.com/soup',
          tags: ['Dinner'],
          recipe_steps: [
            { text: 'Chop', section: null, timer_seconds: null },
            { text: 'Simmer', section: null, timer_seconds: null },
          ],
        }),
        []
      );
    });
  });

  it('saves meal changes without validating or replacing a hidden recipe', async () => {
    mockGetMealById.mockResolvedValue({
      id: 'meal1',
      name: 'Soup',
      serving_size: 1,
      serving_unit: 'serving',
      source_url: 'legacy link',
      tags: ['Dinner'],
      recipe_steps: [{ text: 'Chop', section: null, timer_seconds: null }],
      foods: sampleFoods,
    });
    mockUpdateMeal.mockResolvedValue({ id: 'meal1' });
    renderWithClient(<MealBuilder mealId="meal1" showRecipeBook={false} />);
    const name = await screen.findByDisplayValue('Soup');
    expect(screen.queryByDisplayValue('Chop')).toBeNull();
    expect(screen.queryByText('Add step')).toBeNull();
    fireEvent.change(name, { target: { value: 'Hot soup' } });
    fireEvent.click(screen.getByText('Save Meal'));
    await waitFor(() => expect(mockUpdateMeal).toHaveBeenCalled());
    const saved = mockUpdateMeal.mock.calls[0][1];
    expect(saved.name).toBe('Hot soup');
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

  it('pauses a manually edited recipe and restores the edits for saving', async () => {
    mockGetMealById.mockResolvedValue({
      id: 'meal1',
      name: 'Soup',
      serving_size: 1,
      serving_unit: 'serving',
      recipe_steps: [{ text: 'Chop', section: null, timer_seconds: null }],
      foods: sampleFoods,
    });
    mockUpdateMeal.mockResolvedValue({ id: 'meal1' });
    const { rerender } = renderWithClient(<MealBuilder mealId="meal1" />);
    fireEvent.change(await screen.findByDisplayValue('Chop'), {
      target: { value: 'Chop finely' },
    });
    rerender(<MealBuilder mealId="meal1" showRecipeBook={false} />);
    expect(screen.queryByText('Save Meal')).toBeNull();
    expect(screen.getByText('Turn on')).toBeInTheDocument();
    rerender(<MealBuilder mealId="meal1" />);
    expect(screen.getByDisplayValue('Chop finely')).toBeVisible();
    fireEvent.click(screen.getByText('Save Meal'));
    await waitFor(() => expect(mockUpdateMeal).toHaveBeenCalled());
    expect(mockUpdateMeal.mock.calls[0][1].recipe_steps[0].text).toBe(
      'Chop finely'
    );
  });

  describe('unfinished recipe tags', () => {
    beforeEach(() => {
      mockGetMealById.mockResolvedValue({
        id: 'meal1',
        name: 'Soup',
        tags: ['Dinner'],
        serving_size: 1,
        serving_unit: 'serving',
        foods: sampleFoods,
      });
      mockUpdateMeal.mockResolvedValue({ id: 'meal1' });
    });

    it('pauses for pending text alone and restores it for a single commit', async () => {
      const { rerender } = renderWithClient(<MealBuilder mealId="meal1" />);
      fireEvent.change(await screen.findByLabelText('Tags'), {
        target: { value: '  Vegetar' },
      });
      rerender(<MealBuilder mealId="meal1" showRecipeBook={false} />);
      expect(screen.queryByText('Save Meal')).toBeNull();
      expect(screen.getByText('Turn on')).toBeInTheDocument();

      rerender(<MealBuilder mealId="meal1" />);
      const input = screen.getByLabelText('Tags');
      expect(input).toHaveValue('  Vegetar');
      fireEvent.change(input, { target: { value: '  Vegetarian' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(input).toHaveValue('');
      fireEvent.change(input, { target: { value: 'Unfinished' } });
      fireEvent.click(screen.getByText('Save Meal'));
      await waitFor(() => expect(mockUpdateMeal).toHaveBeenCalled());
      expect(mockUpdateMeal.mock.calls[0][1].tags).toEqual([
        'Dinner',
        'Vegetarian',
      ]);
    });

    it('discards pending text and restores the original saved tags', async () => {
      const { rerender } = renderWithClient(<MealBuilder mealId="meal1" />);
      const input = await screen.findByLabelText('Tags');
      fireEvent.change(input, { target: { value: 'Quick' } });
      fireEvent.keyDown(input, { key: ',' });
      expect(input).toHaveValue('');
      fireEvent.change(input, { target: { value: 'Veg' } });
      rerender(<MealBuilder mealId="meal1" showRecipeBook={false} />);
      fireEvent.click(screen.getByText('Discard recipe changes'));
      expect(screen.getByText('Save Meal')).toBeVisible();

      rerender(<MealBuilder mealId="meal1" />);
      expect(screen.getByLabelText('Tags')).toHaveValue('');
      expect(screen.getByText('Dinner')).toBeVisible();
      expect(screen.queryByText('Quick')).toBeNull();
    });

    it('clears pending text when another meal loads', async () => {
      const { rerender } = renderWithClient(<MealBuilder mealId="meal1" />);
      fireEvent.change(await screen.findByLabelText('Tags'), {
        target: { value: 'Veg' },
      });
      mockGetMealById.mockResolvedValue({
        id: 'meal2',
        name: 'Salad',
        foods: sampleFoods,
      });
      rerender(<MealBuilder mealId="meal2" />);
      await screen.findByDisplayValue('Salad');
      expect(screen.getByLabelText('Tags')).toHaveValue('');
    });
  });

  it.each([false, true])(
    'copies the saved recipe while off (initial recipe visibility: %s)',
    async (initiallyVisible) => {
      const recipe = {
        prep_minutes: 10,
        cook_minutes: 20,
        source_url: 'https://example.com/soup',
        tags: ['Dinner'],
        recipe_steps: [{ text: 'Simmer', section: 'Soup', timer_seconds: 125 }],
      };
      mockGetMealById.mockResolvedValue({
        id: 'meal1',
        name: 'Soup',
        is_public: true,
        serving_size: 1,
        serving_unit: 'serving',
        foods: sampleFoods,
        ...recipe,
      });
      mockCreateMeal.mockResolvedValue({ id: 'copy' });
      const { rerender } = renderWithClient(
        <MealBuilder
          duplicateFromMealId="meal1"
          showRecipeBook={initiallyVisible}
        />
      );

      await screen.findByDisplayValue('Soup (copy)');
      if (initiallyVisible) {
        // A late preference must not save edits the user can no longer see.
        fireEvent.change(screen.getByDisplayValue('Simmer'), {
          target: { value: 'Unsaved step' },
        });
        rerender(
          <MealBuilder duplicateFromMealId="meal1" showRecipeBook={false} />
        );
        expect(screen.queryByDisplayValue('Unsaved step')).toBeNull();
        expect(screen.queryByText('Save Meal')).toBeNull();
        fireEvent.click(screen.getByText('Discard recipe changes'));
      }
      expect(screen.queryByDisplayValue('Simmer')).toBeNull();
      fireEvent.click(screen.getByText('Save Meal'));
      await waitFor(() => expect(mockCreateMeal).toHaveBeenCalled());
      expect(mockCreateMeal.mock.calls[0][0]).toMatchObject({
        ...recipe,
        is_public: false,
      });
      expect(mockUpdateMeal).not.toHaveBeenCalled();
    }
  );

  it('blocks saving a recipe with an invalid source link', async () => {
    mockGetMealById.mockResolvedValue({
      id: 'meal1',
      name: 'Soup',
      serving_size: 1,
      serving_unit: 'serving',
      foods: sampleFoods,
    });

    renderWithClient(<MealBuilder mealId="meal1" />);
    await waitFor(() => {
      expect(screen.getByDisplayValue('Soup')).toBeInTheDocument();
    });
    fireEvent.change(screen.getByLabelText('Source link'), {
      target: { value: 'example.com/soup' },
    });
    fireEvent.click(screen.getByText('Save Meal'));

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ variant: 'destructive' })
      );
    });
    expect(mockUpdateMeal).not.toHaveBeenCalled();
  });

  it('pre-fills a new meal from an imported recipe and lists ingredients to match', () => {
    renderWithClient(
      <MealBuilder
        importedRecipe={{
          method: 'structured',
          name: 'Imported Soup',
          description: 'Warming',
          servings: 4,
          prepMinutes: 10,
          cookMinutes: 30,
          sourceUrl: 'https://example.com/soup',
          imageUrl: null,
          tags: ['Dinner'],
          steps: [{ text: 'Simmer', section: null, timer_seconds: null }],
          ingredients: [
            { text: '2 carrots', quantity: 2, unit: null, name: 'carrots' },
            {
              text: 'Salt to taste',
              quantity: null,
              unit: null,
              name: 'Salt to taste',
            },
          ],
        }}
      />
    );
    expect(screen.getByDisplayValue('Imported Soup')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Simmer')).toBeInTheDocument();
    expect(
      screen.getByDisplayValue('https://example.com/soup')
    ).toBeInTheDocument();
    expect(screen.getByText('Ingredients to match (2)')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Skip Salt to taste'));
    expect(screen.queryByText('Salt to taste')).toBeNull();
    expect(screen.getByText('Ingredients to match (1)')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Find food'));
    expect(screen.getByTestId('food-search-dialog')).toHaveTextContent(
      'open:carrots'
    );
  });

  // Regression: review fix #1.
  // Without this validation, the save handler used `parseFloat(x) || 1` which
  // silently coerced 0 / NaN to 1 and sent valid-looking data to the server.
  it('shows a validation toast (not a silent save) when Total Servings is 0', async () => {
    renderWithClient(<MealBuilder initialFoods={sampleFoods} />);

    await waitFor(() => {
      expect(screen.getByLabelText('Meal Name')).toHaveValue('Logged Meal');
    });
    fireEvent.change(screen.getByLabelText('Meal Name'), {
      target: { value: 'My Meal' },
    });

    // Default unit is 'serving', so the Total Servings input is visible.
    fireEvent.change(screen.getByLabelText('Total Servings'), {
      target: { value: '0' },
    });
    fireEvent.click(screen.getByText('Save Meal'));

    expect(mockToast).toHaveBeenCalledWith({
      title: 'Error',
      description: 'Total servings must be greater than zero.',
      variant: 'destructive',
    });
    expect(mockCreateMeal).not.toHaveBeenCalled();
  });

  // Regression: review fix #1 (non-serving branch).
  it('shows a validation toast when Total Amount is empty for a non-serving meal', async () => {
    // Start in ml mode directly via prop — avoids interacting with the shadcn Select.
    renderWithClient(
      <MealBuilder
        initialFoods={sampleFoods}
        initialServingUnit="ml"
        initialServingSize={250}
      />
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Meal Name')).toHaveValue('Logged Meal');
    });
    fireEvent.change(screen.getByLabelText('Meal Name'), {
      target: { value: 'My Meal' },
    });

    await waitFor(() => {
      expect(screen.getByLabelText('Total Amount (ml)')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('Total Amount (ml)'), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByText('Save Meal'));

    expect(mockToast).toHaveBeenCalledWith({
      title: 'Error',
      description: 'Total amount must be greater than zero.',
      variant: 'destructive',
    });
    expect(mockCreateMeal).not.toHaveBeenCalled();
  });

  // Regression: P1 Codex finding.
  // After editing in a quantity-based unit and toggling back to 'serving',
  // total_servings must be DERIVED from totalAmount / servingSize, not left as
  // the stale value the field had before the user entered ml mode.
  it('derives total_servings from totalAmount/servingSize when toggling ml → serving', async () => {
    mockCreateMeal.mockResolvedValue({ id: 'new-meal', name: 'My Meal' });

    renderWithClient(
      <MealBuilder
        initialFoods={sampleFoods}
        initialServingUnit="ml"
        initialServingSize={250}
      />
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Meal Name')).toHaveValue('Logged Meal');
    });
    fireEvent.change(screen.getByLabelText('Meal Name'), {
      target: { value: 'My Meal' },
    });

    await waitFor(() => {
      expect(screen.getByLabelText('Total Amount (ml)')).toBeInTheDocument();
    });

    // 2000 ml batch with 250 ml servings = 8 servings.
    fireEvent.change(screen.getByLabelText('Total Amount (ml)'), {
      target: { value: '2000' },
    });
    fireEvent.change(screen.getByLabelText('Default Serving Size (ml)'), {
      target: { value: '250' },
    });

    // Toggle BACK to 'serving' via the shadcn Select. SelectTrigger renders
    // a button with role="combobox" (Radix). The label htmlFor isn't wired to
    // an id on the trigger, so query by role instead.
    const unitTrigger = screen.getByRole('combobox');
    fireEvent.click(unitTrigger);
    const servingOption = await screen.findByRole('option', {
      name: /serving/i,
    });
    fireEvent.click(servingOption);

    // After toggle: serving_size resets to 1 (tautological) AND
    // total_servings is derived from the pre-toggle totalAmount/servingSize.
    await waitFor(() => {
      expect(screen.getByLabelText('Total Servings')).toHaveValue(8);
    });

    fireEvent.click(screen.getByText('Save Meal'));

    await waitFor(() => {
      expect(mockCreateMeal).toHaveBeenCalledWith(
        expect.objectContaining({
          serving_unit: 'serving',
          serving_size: 1,
          total_servings: 8,
        }),
        // No image files staged in this flow.
        []
      );
    });
  });

  describe('logging saved recipes by weight (g / oz)', () => {
    const chiliTemplate = {
      id: 'meal-chili',
      name: 'Homemade Chili',
      description: '',
      notes: '',
      serving_size: 1,
      serving_unit: 'serving',
      total_servings: 4,
      images: [],
      foods: [
        {
          food_id: 'beef',
          food_name: 'Ground Beef',
          variant_id: 'v-beef',
          quantity: 500,
          unit: 'g',
          serving_size: 100,
          serving_unit: 'g',
          calories: 250,
          protein: 26,
          carbs: 0,
          fat: 15,
        },
        {
          food_id: 'broth',
          food_name: 'Beef Broth',
          variant_id: 'v-broth',
          quantity: 200,
          unit: 'ml',
          serving_size: 100,
          serving_unit: 'ml',
          calories: 10,
          protein: 1,
          carbs: 1,
          fat: 0,
        },
      ],
    };

    it('lets the user switch a serving-based recipe to grams, auto-sums ingredients, and logs the weighed portion', async () => {
      mockGetMealById.mockResolvedValue(chiliTemplate);
      (createFoodEntryMeal as jest.Mock).mockResolvedValue({
        id: 'logged-chili-1',
      });

      renderWithClient(
        <MealBuilder
          source="food-diary"
          mealId="meal-chili"
          foodEntryDate="2026-12-25"
          foodEntryMealType="Lunch"
        />
      );

      await waitFor(() => {
        expect(screen.getByLabelText('Total Servings')).toHaveValue(4);
      });

      const unitTrigger = screen.getByRole('combobox');
      expect(unitTrigger).not.toBeDisabled();
      fireEvent.click(unitTrigger);
      fireEvent.click(await screen.findByRole('option', { name: /grams/i }));

      await waitFor(() => {
        expect(screen.getByLabelText('Total Dish Amount (g)')).toHaveValue(700);
      });
      // 1 serving out of 4 in a 700 g dish converts to 175 g.
      expect(screen.getByLabelText('Quantity Consumed (g)')).toHaveValue('175');

      fireEvent.change(screen.getByLabelText('Quantity Consumed (g)'), {
        target: { value: '350' },
      });
      fireEvent.click(screen.getByText('Update Entry'));

      await waitFor(() => {
        expect(createFoodEntryMeal).toHaveBeenCalledWith(
          expect.objectContaining({
            meal_template_id: 'meal-chili',
            unit: 'g',
            quantity: 350,
            entry_total_servings: 700,
          }),
          expect.anything()
        );
      });
    });

    it('lets the user override total dish weight and reset back to the ingredient sum', async () => {
      mockGetMealById.mockResolvedValue(chiliTemplate);

      renderWithClient(
        <MealBuilder
          source="food-diary"
          mealId="meal-chili"
          foodEntryDate="2026-12-25"
          foodEntryMealType="Lunch"
        />
      );

      await waitFor(() => {
        expect(screen.getByLabelText('Total Servings')).toHaveValue(4);
      });

      fireEvent.click(screen.getByRole('combobox'));
      fireEvent.click(await screen.findByRole('option', { name: /grams/i }));

      await waitFor(() => {
        expect(screen.getByLabelText('Total Dish Amount (g)')).toHaveValue(700);
      });

      fireEvent.change(screen.getByLabelText('Total Dish Amount (g)'), {
        target: { value: '620' },
      });
      expect(screen.getByLabelText('Total Dish Amount (g)')).toHaveValue(620);

      fireEvent.click(
        screen.getByRole('button', { name: /use ingredient sum/i })
      );
      expect(screen.getByLabelText('Total Dish Amount (g)')).toHaveValue(700);
    });

    it('shows read-only estimated weight in the recipe editor', async () => {
      mockGetMealById.mockResolvedValue(chiliTemplate);

      renderWithClient(
        <MealBuilder source="meal-management" mealId="meal-chili" />
      );

      await waitFor(() => {
        expect(screen.getByText(/700 g/i)).toBeInTheDocument();
        expect(screen.getByText(/175 g/i)).toBeInTheDocument();
      });
    });

    it('keeps converted oz batch weight and meal_template_id if template metadata resolves after a unit switch', async () => {
      let resolveTemplate!: (meal: typeof chiliTemplate) => void;
      const pendingTemplate = new Promise<typeof chiliTemplate>((resolve) => {
        resolveTemplate = resolve;
      });
      mockGetMealById.mockReturnValue(pendingTemplate);
      (getFoodEntryMealWithComponents as jest.Mock).mockResolvedValueOnce({
        id: 'logged-gram-1',
        meal_template_id: 'meal-chili',
        name: 'Homemade Chili',
        description: '',
        notes: '',
        unit: 'g',
        quantity: 350,
        entry_total_servings: 700,
        legacy_serving_unit_math: false,
        foods: chiliTemplate.foods,
      });
      (updateFoodEntryMeal as jest.Mock).mockResolvedValueOnce({
        id: 'logged-gram-1',
      });

      renderWithClient(
        <MealBuilder
          source="food-diary"
          foodEntryId="logged-gram-1"
          foodEntryDate="2026-12-25"
          foodEntryMealType="Lunch"
        />
      );

      await waitFor(() => {
        expect(screen.getByLabelText('Total Dish Amount (g)')).toHaveValue(700);
      });

      fireEvent.click(screen.getByRole('combobox'));
      fireEvent.click(await screen.findByRole('option', { name: /ounces/i }));

      await waitFor(() => {
        const batchOz = screen.getByLabelText(
          'Total Dish Amount (oz)'
        ) as HTMLInputElement;
        expect(Number(batchOz.value)).toBeCloseTo(24.692, 2);
      });

      // Late resolution of the optional template metadata fetch must not
      // overwrite the converted oz batch amount back to 700.
      await act(async () => {
        resolveTemplate(chiliTemplate);
        await pendingTemplate;
      });

      const batchOzAfterResolve = screen.getByLabelText(
        'Total Dish Amount (oz)'
      ) as HTMLInputElement;
      const qtyOzAfterResolve = screen.getByLabelText(
        'Quantity Consumed (oz)'
      ) as HTMLInputElement;
      expect(Number(batchOzAfterResolve.value)).toBeCloseTo(24.692, 2);
      expect(Number(qtyOzAfterResolve.value)).toBeCloseTo(12.346, 2);

      fireEvent.click(screen.getByText('Update Entry'));

      await waitFor(() => {
        expect(updateFoodEntryMeal).toHaveBeenCalledWith(
          'logged-gram-1',
          expect.objectContaining({
            meal_template_id: 'meal-chili',
            unit: 'oz',
            quantity: expect.closeTo(12.346, 2),
            entry_total_servings: expect.closeTo(24.692, 2),
          })
        );
      });
    });

    it('preserves legacy_serving_unit_math when converting a legacy serving entry to grams', async () => {
      mockGetMealById.mockResolvedValue(chiliTemplate);
      (getFoodEntryMealWithComponents as jest.Mock).mockResolvedValueOnce({
        id: 'logged-legacy-1',
        meal_template_id: 'meal-chili',
        name: 'Homemade Chili',
        description: '',
        notes: '',
        unit: 'serving',
        quantity: 1,
        entry_total_servings: 4,
        legacy_serving_unit_math: true,
        foods: chiliTemplate.foods,
      });

      renderWithClient(
        <MealBuilder
          source="food-diary"
          foodEntryId="logged-legacy-1"
          foodEntryDate="2026-12-25"
          foodEntryMealType="Lunch"
        />
      );

      await waitFor(() => {
        expect(screen.getByLabelText('Total Servings')).toHaveValue(4);
      });

      fireEvent.click(screen.getByRole('combobox'));
      fireEvent.click(await screen.findByRole('option', { name: /grams/i }));

      await waitFor(() => {
        expect(screen.getByLabelText('Total Dish Amount (g)')).toHaveValue(700);
      });
      // Legacy serving multiplier is quantity (1), so 1 legacy serving equals the full 700 g base.
      expect(screen.getByLabelText('Quantity Consumed (g)')).toHaveValue('700');
    });

    it('preserves legacy_serving_unit_math when reopening a legacy entry saved in grams and switching back to servings', async () => {
      mockGetMealById.mockResolvedValue(chiliTemplate);
      (getFoodEntryMealWithComponents as jest.Mock).mockResolvedValueOnce({
        id: 'logged-legacy-grams-1',
        meal_template_id: 'meal-chili',
        name: 'Homemade Chili',
        description: '',
        notes: '',
        unit: 'g',
        quantity: 700,
        entry_total_servings: 700,
        legacy_serving_unit_math: true,
        foods: chiliTemplate.foods,
      });
      (updateFoodEntryMeal as jest.Mock).mockResolvedValueOnce({
        id: 'logged-legacy-grams-1',
      });

      renderWithClient(
        <MealBuilder
          source="food-diary"
          foodEntryId="logged-legacy-grams-1"
          foodEntryDate="2026-12-25"
          foodEntryMealType="Lunch"
        />
      );

      await waitFor(() => {
        expect(screen.getByLabelText('Total Dish Amount (g)')).toHaveValue(700);
      });

      fireEvent.click(screen.getByRole('combobox'));
      fireEvent.click(await screen.findByRole('option', { name: /serving/i }));

      await waitFor(() => {
        expect(
          screen.getByLabelText('Quantity Consumed (serving)')
        ).toHaveValue('1');
      });

      fireEvent.click(screen.getByText('Update Entry'));
      await waitFor(() => {
        expect(updateFoodEntryMeal).toHaveBeenCalledWith(
          'logged-legacy-grams-1',
          expect.objectContaining({
            unit: 'serving',
            quantity: 1,
          })
        );
      });
    });

    it('does not apply legacy denominator-one scaling to template-less entries with null entry_total_servings', async () => {
      (getFoodEntryMealWithComponents as jest.Mock).mockResolvedValueOnce({
        id: 'logged-legacy-adhoc-1',
        meal_template_id: null,
        name: 'Ad-hoc Chili',
        description: '',
        notes: '',
        unit: 'serving',
        quantity: 2,
        entry_total_servings: null,
        legacy_serving_unit_math: true,
        foods: [chiliTemplate.foods[0]],
      });

      renderWithClient(
        <MealBuilder
          source="food-diary"
          foodEntryId="logged-legacy-adhoc-1"
          foodEntryDate="2026-12-25"
          foodEntryMealType="Lunch"
        />
      );

      await waitFor(() => {
        expect(screen.getByLabelText('Total Servings')).toHaveValue(2);
      });

      fireEvent.click(screen.getByRole('combobox'));
      fireEvent.click(await screen.findByRole('option', { name: /grams/i }));

      await waitFor(() => {
        expect(screen.getByLabelText('Total Dish Amount (g)')).toHaveValue(500);
      });
      // Without template or yield, server multiplier is 1, so recorded 500 g stays 500 g (not 1000 g).
      expect(screen.getByLabelText('Quantity Consumed (g)')).toHaveValue('500');

      // Returning to servings persists a positive entry_total_servings snapshot,
      // so legacy denominator-one semantics apply (500 g -> 1 serving, not 2).
      fireEvent.click(screen.getByRole('combobox'));
      fireEvent.click(await screen.findByRole('option', { name: /serving/i }));

      await waitFor(() => {
        expect(
          screen.getByLabelText('Quantity Consumed (serving)')
        ).toHaveValue('1');
      });
    });

    it('clears a retained automatic ingredient estimate when all weighed ingredients are removed during a serving detour', async () => {
      mockGetMealById.mockResolvedValue({
        ...chiliTemplate,
        foods: [
          chiliTemplate.foods[0],
          {
            food_id: 'egg',
            food_name: 'Egg',
            variant_id: 'v-egg',
            quantity: 2,
            unit: 'piece',
            serving_size: 1,
            serving_unit: 'piece',
            calories: 70,
            protein: 6,
            carbs: 0,
            fat: 5,
          },
        ],
      });

      renderWithClient(
        <MealBuilder
          source="food-diary"
          mealId="meal-chili"
          foodEntryDate="2026-12-25"
          foodEntryMealType="Lunch"
        />
      );

      await waitFor(() => {
        expect(screen.getByLabelText('Total Servings')).toHaveValue(4);
      });

      fireEvent.click(screen.getByRole('combobox'));
      fireEvent.click(await screen.findByRole('option', { name: /grams/i }));
      await waitFor(() => {
        expect(screen.getByLabelText('Total Dish Amount (g)')).toHaveValue(500);
      });

      fireEvent.click(screen.getByRole('combobox'));
      fireEvent.click(await screen.findByRole('option', { name: /serving/i }));
      await waitFor(() => {
        expect(screen.getByLabelText('Total Servings')).toHaveValue(4);
      });

      // Remove Ground Beef (the only weight-based ingredient).
      const [firstEditButton] = screen.getAllByRole('button', {
        name: 'Edit',
      });
      const removeButton = firstEditButton?.nextElementSibling as
        HTMLElement | null | undefined;
      expect(removeButton).toBeTruthy();
      fireEvent.click(removeButton!);

      fireEvent.click(screen.getByRole('combobox'));
      fireEvent.click(await screen.findByRole('option', { name: /grams/i }));
      await waitFor(() => {
        expect(screen.getByLabelText('Total Dish Amount (g)')).toHaveValue(
          null
        );
      });
    });

    it('retains a saved batch weight in canonical grams across g -> serving -> oz round trips', async () => {
      mockGetMealById.mockResolvedValue(chiliTemplate);
      (getFoodEntryMealWithComponents as jest.Mock).mockResolvedValueOnce({
        id: 'logged-batch-600',
        meal_template_id: 'meal-chili',
        name: 'Homemade Chili',
        description: '',
        notes: '',
        unit: 'g',
        quantity: 300,
        entry_total_servings: 600,
        legacy_serving_unit_math: false,
        foods: chiliTemplate.foods,
      });

      renderWithClient(
        <MealBuilder
          source="food-diary"
          foodEntryId="logged-batch-600"
          foodEntryDate="2026-12-25"
          foodEntryMealType="Lunch"
        />
      );

      await waitFor(() => {
        expect(screen.getByLabelText('Total Dish Amount (g)')).toHaveValue(600);
      });

      fireEvent.click(screen.getByRole('combobox'));
      fireEvent.click(await screen.findByRole('option', { name: /serving/i }));

      await waitFor(() => {
        expect(
          screen.getByLabelText('Quantity Consumed (serving)')
        ).toHaveValue('2');
      });

      fireEvent.click(screen.getByRole('combobox'));
      fireEvent.click(await screen.findByRole('option', { name: /ounces/i }));

      await waitFor(() => {
        const batchOz = screen.getByLabelText(
          'Total Dish Amount (oz)'
        ) as HTMLInputElement;
        const qtyOz = screen.getByLabelText(
          'Quantity Consumed (oz)'
        ) as HTMLInputElement;
        // Preserves 600 g (~21.164 oz) and 300 g (~10.582 oz), not the 700 g ingredient estimate.
        expect(Number(batchOz.value)).toBeCloseTo(21.164, 2);
        expect(Number(qtyOz.value)).toBeCloseTo(10.582, 2);
      });
    });

    it('disables unit conversion until template yield resolves for a linked non-legacy entry with null entry_total_servings', async () => {
      let resolveTemplate!: (meal: typeof chiliTemplate) => void;
      const pendingTemplate = new Promise<typeof chiliTemplate>((resolve) => {
        resolveTemplate = resolve;
      });
      mockGetMealById.mockReturnValueOnce(pendingTemplate);
      (getFoodEntryMealWithComponents as jest.Mock).mockResolvedValueOnce({
        id: 'logged-null-yield',
        meal_template_id: 'meal-chili',
        name: 'Homemade Chili',
        description: '',
        notes: '',
        unit: 'serving',
        quantity: 1,
        entry_total_servings: null,
        legacy_serving_unit_math: false,
        foods: chiliTemplate.foods,
      });

      renderWithClient(
        <MealBuilder
          source="food-diary"
          foodEntryId="logged-null-yield"
          foodEntryDate="2026-12-25"
          foodEntryMealType="Lunch"
        />
      );

      await waitFor(() => {
        expect(screen.getByDisplayValue('Homemade Chili')).toBeInTheDocument();
        expect(
          screen.getByLabelText('Quantity Consumed (serving)')
        ).toHaveValue('1');
      });
      expect(screen.getByRole('combobox')).toBeDisabled();

      resolveTemplate(chiliTemplate);

      await waitFor(() => {
        expect(screen.getByRole('combobox')).not.toBeDisabled();
      });

      fireEvent.click(screen.getByRole('combobox'));
      fireEvent.click(await screen.findByRole('option', { name: /grams/i }));

      await waitFor(() => {
        expect(screen.getByLabelText('Quantity Consumed (g)')).toHaveValue(
          '175'
        );
      });
    });

    it('keeps unit conversion disabled while entry details load even when initialFoods is passed, and initializes template yield after a quantity-only edit', async () => {
      let resolveEntry!: (entry: Record<string, unknown>) => void;
      const pendingEntry = new Promise<Record<string, unknown>>((resolve) => {
        resolveEntry = resolve;
      });
      let resolveTemplate!: (meal: typeof chiliTemplate) => void;
      const pendingTemplate = new Promise<typeof chiliTemplate>((resolve) => {
        resolveTemplate = resolve;
      });
      (getFoodEntryMealWithComponents as jest.Mock).mockReturnValueOnce(
        pendingEntry
      );
      mockGetMealById.mockReturnValueOnce(pendingTemplate);

      renderWithClient(
        <MealBuilder
          initialFoods={chiliTemplate.foods}
          initialMealName="Homemade Chili"
          source="food-diary"
          foodEntryId="logged-null-yield-qty-edit"
          foodEntryDate="2026-12-25"
          foodEntryMealType="Lunch"
        />
      );

      // Even with preloaded initialFoods, conversion must stay disabled until details load.
      expect(screen.getByRole('combobox')).toBeDisabled();

      resolveEntry({
        id: 'logged-null-yield-qty-edit',
        meal_template_id: 'meal-chili',
        name: 'Homemade Chili',
        description: '',
        notes: '',
        unit: 'serving',
        quantity: 1,
        entry_total_servings: null,
        legacy_serving_unit_math: false,
        foods: chiliTemplate.foods,
      });

      await waitFor(() => {
        expect(
          screen.getByLabelText('Quantity Consumed (serving)')
        ).toHaveValue('1');
      });
      expect(screen.getByRole('combobox')).toBeDisabled();

      // Edit consumed quantity from 1 -> 2 while template yield is still pending.
      fireEvent.change(screen.getByLabelText('Quantity Consumed (serving)'), {
        target: { value: '2' },
      });

      resolveTemplate(chiliTemplate);

      await waitFor(() => {
        expect(screen.getByRole('combobox')).not.toBeDisabled();
        expect(screen.getByLabelText('Total Servings')).toHaveValue(4);
      });

      fireEvent.click(screen.getByRole('combobox'));
      fireEvent.click(await screen.findByRole('option', { name: /grams/i }));

      await waitFor(() => {
        expect(screen.getByLabelText('Quantity Consumed (g)')).toHaveValue(
          '350'
        );
      });
    });

    it('blocks saving a linked non-legacy diary entry when its missing template yield fails to load', async () => {
      mockGetMealById.mockRejectedValueOnce(new Error('Network error'));
      (getFoodEntryMealWithComponents as jest.Mock).mockResolvedValueOnce({
        id: 'logged-failed-template',
        meal_template_id: 'meal-chili',
        name: 'Homemade Chili',
        description: '',
        notes: '',
        unit: 'serving',
        quantity: 1,
        entry_total_servings: null,
        legacy_serving_unit_math: false,
        foods: chiliTemplate.foods,
      });

      renderWithClient(
        <MealBuilder
          source="food-diary"
          foodEntryId="logged-failed-template"
          foodEntryDate="2026-12-25"
          foodEntryMealType="Lunch"
        />
      );

      await waitFor(() => {
        expect(screen.getByDisplayValue('Homemade Chili')).toBeInTheDocument();
      });

      const updateButton = screen.getByRole('button', {
        name: /update entry/i,
      });
      expect(updateButton).toBeDisabled();
      fireEvent.click(updateButton);
      expect(updateFoodEntryMeal).not.toHaveBeenCalled();

      // Edit consumed quantity while yield load has failed, then retry template load.
      fireEvent.change(screen.getByLabelText('Quantity Consumed (serving)'), {
        target: { value: '2' },
      });

      mockGetMealById.mockResolvedValueOnce(chiliTemplate);
      const retryButton = await screen.findByRole('button', {
        name: /retry loading meal/i,
      });
      fireEvent.click(retryButton);

      await waitFor(() => {
        expect(screen.getByLabelText('Total Servings')).toHaveValue(4);
        expect(
          screen.getByLabelText('Quantity Consumed (serving)')
        ).toHaveValue('2');
        expect(screen.getByRole('combobox')).not.toBeDisabled();
        expect(updateButton).not.toBeDisabled();
      });
    });

    it('retains an edited serving yield across a serving -> g -> serving round trip', async () => {
      mockGetMealById.mockResolvedValue(chiliTemplate);
      (getFoodEntryMealWithComponents as jest.Mock).mockResolvedValueOnce({
        id: 'logged-yield-edit',
        meal_template_id: 'meal-chili',
        name: 'Homemade Chili',
        description: '',
        notes: '',
        unit: 'serving',
        quantity: 1,
        entry_total_servings: 4,
        legacy_serving_unit_math: false,
        foods: chiliTemplate.foods,
      });

      renderWithClient(
        <MealBuilder
          source="food-diary"
          foodEntryId="logged-yield-edit"
          foodEntryDate="2026-12-25"
          foodEntryMealType="Lunch"
        />
      );

      await waitFor(() => {
        expect(screen.getByLabelText('Total Servings')).toHaveValue(4);
      });

      fireEvent.change(screen.getByLabelText('Total Servings'), {
        target: { value: '8' },
      });

      fireEvent.click(screen.getByRole('combobox'));
      fireEvent.click(await screen.findByRole('option', { name: /grams/i }));
      await waitFor(() => {
        expect(screen.getByLabelText('Quantity Consumed (g)')).toHaveValue(
          '87.5'
        );
      });

      fireEvent.click(screen.getByRole('combobox'));
      fireEvent.click(await screen.findByRole('option', { name: /serving/i }));
      await waitFor(() => {
        expect(screen.getByLabelText('Total Servings')).toHaveValue(8);
        expect(
          screen.getByLabelText('Quantity Consumed (serving)')
        ).toHaveValue('1');
      });
    });
  });
});
