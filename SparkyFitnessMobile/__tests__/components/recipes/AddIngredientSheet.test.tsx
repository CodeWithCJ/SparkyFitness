import React, { createRef } from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import AddIngredientSheet, {
  type AddIngredientSheetRef,
} from '../../../src/components/recipes/AddIngredientSheet';
import type { FoodItem, FoodVariantDetail } from '../../../src/types/foods';

const mockSearch = { results: [] as FoodItem[], active: false };
const mockRecent: FoodItem[] = [];
let mockVariants: FoodVariantDetail[] | undefined;

jest.mock('../../../src/hooks/useFoodSearch', () => ({
  useFoodSearch: () => ({
    searchResults: mockSearch.results,
    isSearching: false,
    isSearchActive: mockSearch.active,
    isSearchError: false,
  }),
}));
jest.mock('../../../src/hooks/useFoods', () => ({
  useFoods: () => ({ recentFoods: mockRecent, topFoods: [] }),
}));
jest.mock('../../../src/hooks/useFoodVariants', () => ({
  useFoodVariants: () => ({ variants: mockVariants }),
}));
jest.mock('../../../src/components/Icon', () => () => null);

const salmon: FoodItem = {
  id: 'food-salmon',
  name: 'Salmon fillet',
  brand: null,
  is_custom: true,
  default_variant: {
    id: 'v-100g',
    serving_size: 100,
    serving_unit: 'g',
    calories: 208,
    protein: 20,
    carbs: 0,
    fat: 13,
  },
};

function renderSheet() {
  const ref = createRef<AddIngredientSheetRef>();
  const props = {
    onAdd: jest.fn(),
    onMoreSources: jest.fn(),
    onScan: jest.fn(),
    onClose: jest.fn(),
  };
  const screen = render(<AddIngredientSheet ref={ref} {...props} />);
  return { ref, props, ...screen };
}

describe('AddIngredientSheet', () => {
  beforeEach(() => {
    mockSearch.results = [];
    mockSearch.active = false;
    mockRecent.length = 0;
    mockVariants = undefined;
  });

  it('lists recent foods before a search and adds one serving by default', () => {
    mockRecent.push(salmon);
    const { getByText, getByLabelText, props } = renderSheet();

    expect(getByText('Recent foods')).toBeTruthy();
    fireEvent.press(getByLabelText('Add Salmon fillet'));
    expect(getByLabelText('Amount in g').props.value).toBe('100');
    fireEvent.press(getByText('Add to meal'));

    expect(props.onAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        food_id: 'food-salmon',
        variant_id: 'v-100g',
        quantity: 100,
        unit: 'g',
      })
    );
  });

  it('fills the amount from an imported line, converting its unit', () => {
    mockSearch.results = [salmon];
    mockSearch.active = true;
    const { ref, getByText, getByLabelText, props } = renderSheet();

    act(() => {
      ref.current?.present({
        query: 'salmon',
        line: {
          text: '0.5 kg salmon',
          quantity: 0.5,
          unit: 'kg',
          name: 'salmon',
        },
      });
    });
    expect(getByText('From the recipe: 0.5 kg salmon')).toBeTruthy();
    fireEvent.press(getByLabelText('Add Salmon fillet'));
    expect(getByLabelText('Amount in g').props.value).toBe('500');
    fireEvent.press(getByText('Add to meal'));
    expect(props.onAdd).toHaveBeenCalledWith(
      expect.objectContaining({ quantity: 500 })
    );
  });

  it('switches to another saved serving', () => {
    mockRecent.push(salmon);
    mockVariants = [
      { ...salmon.default_variant, id: 'v-100g', food_id: 'food-salmon' },
      {
        id: 'v-fillet',
        food_id: 'food-salmon',
        serving_size: 1,
        serving_unit: 'fillet',
        calories: 350,
        protein: 34,
        carbs: 0,
        fat: 22,
      },
    ];
    const { getByText, getByLabelText, props } = renderSheet();

    fireEvent.press(getByLabelText('Add Salmon fillet'));
    fireEvent.press(getByText('1 fillet'));
    fireEvent.changeText(getByLabelText('Amount in fillet'), '2');
    fireEvent.press(getByText('Add to meal'));
    expect(props.onAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        variant_id: 'v-fillet',
        quantity: 2,
        unit: 'fillet',
        calories: 350,
      })
    );
  });

  it('hands the search over to full food search', () => {
    const { getByText, getByLabelText, props } = renderSheet();
    fireEvent.changeText(getByLabelText('Search your foods'), ' tofu ');
    fireEvent.press(getByText('Search online sources or create a food'));
    expect(props.onMoreSources).toHaveBeenCalledWith('tofu');
  });

  it('does not add without an amount', () => {
    mockRecent.push(salmon);
    const { getByText, getByLabelText, props } = renderSheet();
    fireEvent.press(getByLabelText('Add Salmon fillet'));
    fireEvent.changeText(getByLabelText('Amount in g'), '');
    fireEvent.press(getByText('Add to meal'));
    expect(props.onAdd).not.toHaveBeenCalled();
  });
});
