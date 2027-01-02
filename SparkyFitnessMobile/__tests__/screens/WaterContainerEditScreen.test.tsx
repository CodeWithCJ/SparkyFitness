import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import i18n, { initializeI18n } from '../../src/localization/i18n';
import WaterContainerEditScreen from '../../src/screens/WaterContainerEditScreen';
import { setPendingContainerLinkSelection } from '../../src/services/waterContainerLinkSelection';

const mockCreate = jest.fn().mockResolvedValue(undefined);
const mockUpdate = jest.fn().mockResolvedValue(undefined);
let mockContainers: Record<string, unknown>[] = [];

jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (callback: () => void) => {
    const { useEffect } = require('react');
    useEffect(callback, [callback]);
  },
}));
jest.mock('../../src/hooks', () => ({
  useWaterContainersQuery: () => ({
    containers: mockContainers,
    isLoading: false,
  }),
  useCreateWaterContainerMutation: () => ({
    createWaterContainerAsync: mockCreate,
    isPending: false,
  }),
  useUpdateWaterContainerMutation: () => ({
    updateWaterContainerAsync: mockUpdate,
    isPending: false,
  }),
  useDeleteWaterContainerMutation: () => ({ isPending: false }),
  useMealTypes: () => ({ mealTypes: [] }),
}));
jest.mock('../../src/hooks/useFoodVariants', () => ({
  useFoodVariants: () => ({ variants: [] }),
}));
jest.mock('../../src/hooks/useActionTags', () => ({
  useActionTagsQuery: () => ({ tags: [] }),
}));
jest.mock('../../src/hooks/useNfcSupport', () => ({
  useNfcSupport: () => ({ supported: false }),
}));
jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
}));
jest.mock('../../src/services/nativeTabBarPreference', () => ({
  useNativeIOSHeadersActive: () => false,
}));
jest.mock('../../src/components/BottomSheetPicker', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('react-native-keyboard-controller', () => {
  const { ScrollView } = require('react-native');
  return { KeyboardAwareScrollView: ScrollView };
});

const navigation = { goBack: jest.fn(), navigate: jest.fn() } as never;
const route = { params: {} } as never;

describe('WaterContainerEditScreen meal link (#2898)', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    mockContainers = [];
    await act(async () => {
      await initializeI18n('en');
      await i18n.changeLanguage('en');
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('needs a glass volume and sends the meal instead of a food', async () => {
    setPendingContainerLinkSelection({
      kind: 'meal',
      mealId: 'meal-1',
      name: 'Coffee + whey',
      quantity: 1,
      unit: 'serving',
    });
    const screen = render(
      <WaterContainerEditScreen navigation={navigation} route={route} />
    );
    fireEvent.press(screen.getByText('Drink (linked food or meal)'));
    // Switching tabs keeps the picked meal.
    fireEvent.changeText(
      screen.getByPlaceholderText('e.g. My Water Bottle'),
      'Morning shake'
    );

    expect(screen.getByText('Coffee + whey')).toBeTruthy();
    expect(screen.getByText('Meal')).toBeTruthy();

    fireEvent.press(screen.getByText('Save'));
    expect(mockCreate).not.toHaveBeenCalled();

    fireEvent.changeText(screen.getByLabelText('Volume'), '400');
    // The footer ignores a second press that follows too closely.
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 10_000);
    fireEvent.press(screen.getByText('Save'));
    await waitFor(() =>
      expect(mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          volume: 400,
          linked_meal_id: 'meal-1',
          linked_food_id: null,
          linked_variant_id: null,
          linked_quantity: 1,
          is_quick_add: false,
          is_primary: false,
          sort_order: 1,
        })
      )
    );
  });
});

describe('WaterContainerEditScreen custom quick-add drink presets', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    mockContainers = [
      {
        id: 1,
        user_id: 'user-1',
        name: 'Bottle',
        volume: 500,
        unit: 'ml',
        is_primary: true,
        is_quick_add: false,
        servings_per_container: 1,
        hydration_factor: 1,
        sort_order: 4,
      },
    ];
    await act(async () => {
      await initializeI18n('en');
      await i18n.changeLanguage('en');
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('opens in drink mode, hides primary toggle, auto-fills name, and saves as quick-add', async () => {
    setPendingContainerLinkSelection({
      kind: 'food',
      foodId: 'food-coffee',
      variantId: 'var-300',
      foodName: 'Black Coffee',
      quantity: 300,
    });
    const screen = render(
      <WaterContainerEditScreen
        navigation={navigation}
        route={{ params: { defaultQuickAdd: true } } as never}
      />
    );

    expect(screen.queryByText('Primary container')).toBeNull();
    expect(screen.getByDisplayValue('Black Coffee')).toBeTruthy();

    fireEvent.press(screen.getByText('Save'));
    await waitFor(() =>
      expect(mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Black Coffee',
          volume: 0,
          is_quick_add: true,
          is_primary: false,
          linked_food_id: 'food-coffee',
          linked_variant_id: 'var-300',
          linked_quantity: 300,
          sort_order: 5,
        })
      )
    );
  });

  it('hides primary toggle and clears is_primary when quick-add is switched on', async () => {
    const screen = render(
      <WaterContainerEditScreen navigation={navigation} route={route} />
    );

    expect(screen.getByText('Primary container')).toBeTruthy();
    fireEvent(screen.getByLabelText('Primary container'), 'valueChange', true);
    fireEvent(
      screen.getByLabelText('Quick-add drink preset'),
      'valueChange',
      true
    );

    expect(screen.queryByText('Primary container')).toBeNull();
    fireEvent.changeText(
      screen.getByPlaceholderText('e.g. My Water Bottle'),
      'Afternoon Tea'
    );
    fireEvent.changeText(screen.getByLabelText('Volume'), '300');
    fireEvent.press(screen.getByText('Save'));

    await waitFor(() =>
      expect(mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Afternoon Tea',
          is_quick_add: true,
          is_primary: false,
          sort_order: 5,
        })
      )
    );
  });

  it('hides primary toggle when editing an existing quick-add preset', async () => {
    mockContainers = [
      {
        id: 10,
        user_id: 'user-1',
        name: 'Black Tea',
        volume: 0,
        unit: 'ml',
        is_primary: false,
        is_quick_add: true,
        servings_per_container: 1,
        hydration_factor: 1,
        linked_food_id: 'food-tea',
        linked_variant_id: 'var-tea',
        linked_food_name: 'Black Tea',
        linked_quantity: 300,
        sort_order: 9,
      },
    ];
    const screen = render(
      <WaterContainerEditScreen
        navigation={navigation}
        route={{ params: { containerId: 10 } } as never}
      />
    );

    expect(screen.queryByText('Primary container')).toBeNull();
    expect(screen.getByLabelText('Quick-add drink preset').props.value).toBe(
      true
    );
    fireEvent.press(screen.getByText('Save'));

    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith(
        10,
        expect.objectContaining({
          name: 'Black Tea',
          is_quick_add: true,
          is_primary: false,
        })
      )
    );
  });
});
