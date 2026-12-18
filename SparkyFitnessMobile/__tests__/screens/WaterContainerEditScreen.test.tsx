import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import i18n, { initializeI18n } from '../../src/localization/i18n';
import WaterContainerEditScreen from '../../src/screens/WaterContainerEditScreen';
import { setPendingContainerLinkSelection } from '../../src/services/waterContainerLinkSelection';

const mockCreate = jest.fn().mockResolvedValue(undefined);

jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (callback: () => void) => {
    const { useEffect } = require('react');
    useEffect(callback, [callback]);
  },
}));
jest.mock('../../src/hooks', () => ({
  useWaterContainersQuery: () => ({ containers: [], isLoading: false }),
  useCreateWaterContainerMutation: () => ({
    createWaterContainerAsync: mockCreate,
    isPending: false,
  }),
  useUpdateWaterContainerMutation: () => ({ isPending: false }),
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
    await act(async () => {
      await initializeI18n('en');
      await i18n.changeLanguage('en');
    });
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
        })
      )
    );
  });
});
