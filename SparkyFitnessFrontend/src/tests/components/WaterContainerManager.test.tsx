import { screen, fireEvent, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import WaterContainerManager from '@/pages/Settings/WaterContainerManager';
import type { WaterContainer } from '@/types/settings';
import { renderWithClient } from '../test-utils';

const mockToast = jest.fn();
const mockCreate = jest.fn();
const mockUpdate = jest.fn();
const mockDelete = jest.fn();
const mockSetPrimary = jest.fn();

const mockContainers: WaterContainer[] = [
  {
    id: 1,
    user_id: 'user-1',
    name: 'Bottle',
    volume: 500,
    unit: 'ml',
    is_primary: true,
    servings_per_container: 1,
    hydration_factor: 1.0,
  },
  {
    id: 2,
    user_id: 'user-1',
    name: 'Tea Mug',
    volume: 250,
    unit: 'ml',
    is_primary: false,
    servings_per_container: 1,
    hydration_factor: 0.9,
    linked_food_id: 'food-123',
    linked_food_name: 'Green Tea',
    linked_quantity: 240,
    linked_variant_serving_size: 240,
    linked_variant_serving_unit: 'ml',
    linked_meal_type_name: 'Breakfast',
  },
];

jest.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: mockToast }),
}));
jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

jest.mock('@/hooks/Foods/useFoods', () => ({
  foodViewOptions: (id: string) => ({
    queryKey: ['food', id],
    queryFn: () =>
      Promise.resolve({
        id,
        name: 'Mock Black Coffee',
        is_custom: false,
        variants: [
          {
            id: 'mock-var-1',
            serving_size: 1,
            serving_unit: 'cup',
            calories: 5,
            protein: 0,
            carbs: 0,
            fat: 0,
            is_default: true,
          },
        ],
      }),
  }),
}));

jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'user-1', activeUserId: 'user-1' } }),
}));

const mockMaterializePreset = jest.fn();

jest.mock('@/hooks/Settings/useWaterContainers', () => ({
  useWaterContainersQuery: () => ({ data: mockContainers }),
  useCreateWaterContainerMutation: () => ({ mutateAsync: mockCreate }),
  useUpdateWaterContainerMutation: () => ({ mutateAsync: mockUpdate }),
  useDeleteWaterContainerMutation: () => ({ mutateAsync: mockDelete }),
  useSetPrimaryWaterContainerMutation: () => ({ mutateAsync: mockSetPrimary }),
  useDrinkPresetCatalogQuery: () => ({
    data: [
      {
        id: 'espresso',
        displayNameKey: 'drink_presets.espresso',
        defaultName: 'Espresso',
        volumeMl: 30,
        servingUnit: 'ml',
        caffeineMg: 63,
        hydrationFactor: 0,
        kind: 'caffeine',
      },
    ],
  }),
  useMaterializeDrinkPresetMutation: () => ({
    mutateAsync: mockMaterializePreset,
    isPending: false,
  }),
}));

jest.mock('@/hooks/Diary/useMealTypes', () => ({
  useMealTypes: () => ({
    data: [
      { id: 'mt-1', name: 'Breakfast' },
      { id: 'mt-2', name: 'Snacks' },
    ],
  }),
}));

jest.mock('@/components/FoodSearch/FoodSearchDialog', () => {
  return function MockFoodSearchDialog({
    open,
    onFoodSelect,
  }: {
    open: boolean;
    onFoodSelect: (item: { id: string; name: string }, type: string) => void;
  }) {
    if (!open) return null;
    return (
      <div data-testid="food-search-dialog">
        <button
          onClick={() =>
            onFoodSelect(
              { id: 'mock-food-id', name: 'Mock Black Coffee' },
              'food'
            )
          }
        >
          Select Coffee
        </button>
        <button
          onClick={() =>
            onFoodSelect({ id: 'meal-1', name: 'Coffee + whey' }, 'meal')
          }
        >
          Select Shake
        </button>
      </div>
    );
  };
});

jest.mock('@/hooks/Foods/useMeals', () => ({
  mealViewOptions: (id: string) => ({
    queryKey: ['meal', id],
    queryFn: () =>
      Promise.resolve({
        id,
        name: 'Coffee + whey',
        serving_unit: 'serving',
        foods: [],
      }),
  }),
}));

jest.mock('@/pages/Foods/MealUnitSelector', () => {
  return function MockMealUnitSelector({
    meal,
    onSelect,
  }: {
    meal: { id: string; name: string; serving_unit: string };
    onSelect: (meal: unknown, quantity: number, unit: string) => void;
  }) {
    return (
      <button onClick={() => onSelect(meal, 1, meal.serving_unit)}>
        Confirm meal
      </button>
    );
  };
});

// The container form asks for quantity and unit with the diary's own picker,
// so the test stands in for it and confirms a 250 ml choice.
jest.mock('@/components/FoodUnitSelector', () => {
  return function MockFoodUnitSelector({
    open,
    food,
    onSelect,
  }: {
    open: boolean;
    food: { id: string; name: string };
    onSelect: (
      food: { id: string; name: string },
      quantity: number,
      unit: string,
      variant: { id: string; serving_size: number; serving_unit: string }
    ) => void;
  }) {
    if (!open) return null;
    return (
      <div data-testid="food-unit-selector">
        <button
          onClick={() =>
            onSelect(food, 250, 'ml', {
              id: 'mock-var-ml',
              serving_size: 250,
              serving_unit: 'ml',
            })
          }
        >
          Confirm 250 ml
        </button>
      </div>
    );
  };
});

describe('WaterContainerManager', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders container list and displays linked food badge and hydration factor', () => {
    renderWithClient(<WaterContainerManager />);

    expect(screen.getByText('Manage Water Containers')).toBeInTheDocument();
    expect(screen.getByText(/Bottle/)).toBeInTheDocument();
    expect(screen.getByText(/Tea Mug/)).toBeInTheDocument();

    // Verify linked food pill
    expect(screen.getByText(/Linked Food: Green Tea/)).toBeInTheDocument();
    expect(screen.getByText(/Hydration Factor: 0.9x/)).toBeInTheDocument();
  });

  it('submits a new container with hydration factor', async () => {
    renderWithClient(<WaterContainerManager />);

    const nameInput = screen.getByLabelText('Container Name');
    const volumeInput = screen.getByLabelText('Volume');
    const servingsInput = screen.getByLabelText('Servings per Container');
    const hydrationInput = screen.getByLabelText('Hydration Factor');

    fireEvent.change(nameInput, { target: { value: 'Espresso Cup' } });
    fireEvent.change(volumeInput, { target: { value: '60' } });
    fireEvent.change(servingsInput, { target: { value: '1' } });
    fireEvent.change(hydrationInput, { target: { value: '0.8' } });

    const submitBtn = screen.getByText('Add Container');
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Espresso Cup',
          volume: 60,
          servings_per_container: 1,
          hydration_factor: 0.8,
        })
      );
    });
  });

  it('keeps a 0 hydration factor when adding a container', async () => {
    renderWithClient(<WaterContainerManager />);

    fireEvent.change(screen.getByLabelText('Container Name'), {
      target: { value: 'Beer' },
    });
    fireEvent.change(screen.getByLabelText('Volume'), {
      target: { value: '568' },
    });
    fireEvent.change(screen.getByLabelText('Servings per Container'), {
      target: { value: '1' },
    });
    fireEvent.change(screen.getByLabelText('Hydration Factor'), {
      target: { value: '0' },
    });
    fireEvent.click(screen.getByText('Add Container'));

    await waitFor(() => {
      expect(mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Beer', hydration_factor: 0 })
      );
    });
  });

  it('still defaults the hydration factor to 1 when it is left alone', async () => {
    renderWithClient(<WaterContainerManager />);

    fireEvent.change(screen.getByLabelText('Container Name'), {
      target: { value: 'Glass' },
    });
    fireEvent.change(screen.getByLabelText('Volume'), {
      target: { value: '250' },
    });
    fireEvent.change(screen.getByLabelText('Servings per Container'), {
      target: { value: '1' },
    });
    fireEvent.click(screen.getByText('Add Container'));

    await waitFor(() => {
      expect(mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Glass', hydration_factor: 1 })
      );
    });
  });

  it('keeps a 0 hydration factor when editing a container', async () => {
    renderWithClient(<WaterContainerManager />);

    fireEvent.click(screen.getAllByText('Edit')[0]!);

    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Hydration Factor'), {
      target: { value: '0' },
    });
    fireEvent.click(within(dialog).getByText('Save Changes'));

    await waitFor(() => {
      expect(mockUpdate).toHaveBeenCalledWith({
        id: 1,
        containerData: expect.objectContaining({ hydration_factor: 0 }),
      });
    });
  });

  it('allows linking a food item in the add form', async () => {
    renderWithClient(<WaterContainerManager />);

    // Linking lives on its own tab now, so the plain-water fields and the
    // food fields can never both be on screen at once.
    // Radix tabs activate on mousedown, not click.
    fireEvent.mouseDown(screen.getByText('Drink (linked food or meal)'));

    const linkFoodBtn = screen.getByText('Link to food or meal');
    fireEvent.click(linkFoodBtn);

    // Food search dialog opens
    const selectCoffeeBtn = screen.getByText('Select Coffee');
    fireEvent.click(selectCoffeeBtn);

    // The diary picker takes over for quantity and unit
    const confirmBtn = await screen.findByText('Confirm 250 ml');
    fireEvent.click(confirmBtn);

    // Food is now linked, and the press logs what the picker returned
    await waitFor(() => {
      expect(screen.getByText('Mock Black Coffee')).toBeInTheDocument();
    });
    expect(screen.getByText('250 ml')).toBeInTheDocument();
  });

  it('links a saved meal with a glass volume and no food (#2898)', async () => {
    renderWithClient(<WaterContainerManager />);
    fireEvent.mouseDown(screen.getByText('Drink (linked food or meal)'));
    fireEvent.click(screen.getByText('Link to food or meal'));
    fireEvent.click(screen.getByText('Select Shake'));
    fireEvent.click(await screen.findByText('Confirm meal'));

    expect(await screen.findByText('1 serving')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Container Name'), {
      target: { value: 'Morning shake' },
    });
    const volume = screen.getByLabelText('Glass volume');
    expect(volume).toBeRequired();
    fireEvent.change(volume, { target: { value: '400' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Container' }));

    await waitFor(() =>
      expect(mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          volume: 400,
          linked_quantity: 1,
          linked_meal_id: 'meal-1',
          linked_food_id: null,
          linked_variant_id: null,
        })
      )
    );
  });

  it('says a meal drink needs a glass volume instead of doing nothing', async () => {
    mockToast.mockClear();
    mockCreate.mockClear();
    renderWithClient(<WaterContainerManager />);
    fireEvent.mouseDown(screen.getByText('Drink (linked food or meal)'));
    fireEvent.click(screen.getByText('Link to food or meal'));
    fireEvent.click(screen.getByText('Select Shake'));
    fireEvent.click(await screen.findByText('Confirm meal'));
    await screen.findByText('1 serving');
    fireEvent.change(screen.getByLabelText('Container Name'), {
      target: { value: 'Morning shake' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add Container' }));

    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Enter the glass volume for a meal drink.',
          variant: 'destructive',
        })
      )
    );
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('also rejects a 0 glass volume for a meal drink with our message', async () => {
    mockToast.mockClear();
    mockCreate.mockClear();
    renderWithClient(<WaterContainerManager />);
    fireEvent.mouseDown(screen.getByText('Drink (linked food or meal)'));
    fireEvent.click(screen.getByText('Link to food or meal'));
    fireEvent.click(screen.getByText('Select Shake'));
    fireEvent.click(await screen.findByText('Confirm meal'));
    await screen.findByText('1 serving');
    fireEvent.change(screen.getByLabelText('Container Name'), {
      target: { value: 'Morning shake' },
    });
    fireEvent.change(screen.getByLabelText('Glass volume'), {
      target: { value: '0' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add Container' }));

    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Enter the glass volume for a meal drink.',
        })
      )
    );
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('opens catalog dialog and adds a drink preset', async () => {
    renderWithClient(<WaterContainerManager />);

    const addCatalogButtons = screen.getAllByText('Add from Catalog');
    fireEvent.click(addCatalogButtons[0]!);

    expect(screen.getByText('Drink Preset Catalog')).toBeInTheDocument();
    expect(screen.getByText('Espresso')).toBeInTheDocument();

    const addPresetBtn = screen.getByText('Add Preset');
    fireEvent.click(addPresetBtn);

    await waitFor(() => {
      expect(mockMaterializePreset).toHaveBeenCalledWith('espresso');
    });
  });

  // A linked container carries volume 0 on purpose -- its amount lives on the
  // food -- so printing the volume column showed every drink preset as
  // "Double Espresso - 0 ml".
  it('describes a linked container by what one press logs, not by its empty volume', () => {
    renderWithClient(<WaterContainerManager />);

    expect(screen.getByText(/Tea Mug - 240 ml/)).toBeInTheDocument();
    expect(screen.queryByText(/Tea Mug - 0/)).not.toBeInTheDocument();
    // Servings divide a plain container's volume; they mean nothing here.
    expect(screen.getByText(/Tea Mug/).textContent).not.toMatch(/serving/);
  });

  it('still shows volume and servings for a plain container', () => {
    renderWithClient(<WaterContainerManager />);
    expect(screen.getByText(/Bottle - 500 ml/)).toBeInTheDocument();
  });

  it('creates a custom quick-add drink preset from the preset card button', async () => {
    renderWithClient(<WaterContainerManager />);

    fireEvent.click(screen.getAllByText('Add Custom Preset')[0]!);

    fireEvent.click(screen.getByText('Link to food or meal'));
    fireEvent.click(screen.getByText('Select Coffee'));
    fireEvent.click(await screen.findByText('Confirm 250 ml'));

    await waitFor(() => {
      expect(screen.getByLabelText('Container Name')).toHaveValue(
        'Mock Black Coffee'
      );
    });

    fireEvent.click(screen.getByRole('button', { name: 'Add Container' }));

    await waitFor(() => {
      expect(mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Mock Black Coffee',
          volume: 0,
          linked_food_id: 'mock-food-id',
          linked_variant_id: 'mock-var-ml',
          linked_quantity: 250,
          is_quick_add: true,
          is_primary: false,
          sort_order: 1,
        })
      );
    });
  });

  it('clears is_primary when promoting a primary container to quick-add', async () => {
    renderWithClient(<WaterContainerManager />);

    fireEvent.click(screen.getAllByText('Edit')[0]!);
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByLabelText('Show in Quick-Add Drinks'));
    fireEvent.click(within(dialog).getByText('Save Changes'));

    await waitFor(() => {
      expect(mockUpdate).toHaveBeenCalledWith({
        id: 1,
        containerData: expect.objectContaining({
          is_quick_add: true,
          is_primary: false,
        }),
      });
    });
  });

  it('allows converting a quick-add preset back to a regular container', async () => {
    mockContainers.push({
      id: 3,
      user_id: 'user-1',
      name: 'Black Coffee',
      volume: 0,
      unit: 'ml',
      is_primary: false,
      is_quick_add: true,
      servings_per_container: 1,
      hydration_factor: 1.0,
      linked_food_id: 'food-coffee',
      linked_food_name: 'Mock Black Coffee',
      linked_quantity: 300,
      linked_variant_serving_size: 300,
      linked_variant_serving_unit: 'ml',
    });
    try {
      renderWithClient(<WaterContainerManager />);
      fireEvent.click(screen.getAllByText('Edit')[0]!);
      const dialog = await screen.findByRole('dialog');
      const toggle = within(dialog).getByLabelText('Show in Quick-Add Drinks');
      expect(toggle).toBeChecked();
      fireEvent.click(toggle);
      fireEvent.click(within(dialog).getByText('Save Changes'));

      await waitFor(() => {
        expect(mockUpdate).toHaveBeenCalledWith({
          id: 3,
          containerData: expect.objectContaining({
            is_quick_add: false,
          }),
        });
      });
    } finally {
      mockContainers.pop();
    }
  });

  it('shows per-serving volume for unlinked multi-serving quick-add presets while keeping full volume for regular containers', () => {
    mockContainers.push(
      {
        id: 4,
        user_id: 'user-1',
        name: 'Quick Pitcher',
        volume: 1000,
        unit: 'ml',
        is_primary: false,
        is_quick_add: true,
        servings_per_container: 4,
        hydration_factor: 1.0,
      },
      {
        id: 5,
        user_id: 'user-1',
        name: 'Regular Pitcher',
        volume: 1000,
        unit: 'ml',
        is_primary: false,
        is_quick_add: false,
        servings_per_container: 4,
        hydration_factor: 1.0,
      }
    );
    try {
      renderWithClient(<WaterContainerManager />);
      expect(screen.getByText('Quick Pitcher - 250 ml')).toBeInTheDocument();
      expect(
        screen.getByText('Regular Pitcher - 1000 ml (4 servings)')
      ).toBeInTheDocument();
    } finally {
      mockContainers.pop();
      mockContainers.pop();
    }
  });
});
