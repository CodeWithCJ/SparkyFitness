import { formatContainerPressLabel } from '../../src/utils/waterContainerLabels';

describe('formatContainerPressLabel', () => {
  it('shows linked quantity and unit for food-linked containers with volume 0', () => {
    expect(
      formatContainerPressLabel({
        volume: 0,
        unit: 'ml',
        linked_food_id: 'food-1',
        linked_food_name: 'Black Coffee',
        linked_quantity: 300,
        linked_variant_serving_size: 300,
        linked_variant_serving_unit: 'ml',
      })
    ).toBe('300 ml');
  });

  it('rounds fractional linked quantities cleanly', () => {
    expect(
      formatContainerPressLabel({
        volume: 0,
        unit: 'ml',
        linked_food_id: 'food-1',
        linked_food_name: 'Espresso',
        linked_quantity: 1.5,
        linked_variant_serving_size: 1,
        linked_variant_serving_unit: 'shot',
      })
    ).toBe('1.5 shot');
  });

  it('falls back to variant serving size or food name when quantity is absent', () => {
    expect(
      formatContainerPressLabel({
        volume: 0,
        unit: 'ml',
        linked_food_id: 'food-1',
        linked_food_name: 'Green Tea',
        linked_quantity: 0,
        linked_variant_serving_size: 240,
        linked_variant_serving_unit: 'ml',
      })
    ).toBe('240 ml');

    expect(
      formatContainerPressLabel({
        volume: 0,
        unit: 'ml',
        linked_food_id: 'food-1',
        linked_food_name: 'Green Tea',
        linked_quantity: 1,
        linked_variant_serving_size: null,
        linked_variant_serving_unit: null,
      })
    ).toBe('Green Tea');
  });

  it('formats plain water and meal-linked containers from volume and unit', () => {
    expect(
      formatContainerPressLabel({
        volume: 500,
        unit: 'ml',
        linked_food_id: null,
        linked_food_name: null,
        linked_quantity: 1,
        linked_variant_serving_size: null,
        linked_variant_serving_unit: null,
      })
    ).toBe('500 ml');

    expect(
      formatContainerPressLabel({
        volume: 1000,
        unit: 'liter',
        linked_food_id: null,
        linked_food_name: null,
        linked_quantity: 1,
        linked_variant_serving_size: null,
        linked_variant_serving_unit: null,
      })
    ).toBe('1.00 L');

    expect(
      formatContainerPressLabel({
        volume: 295.735,
        unit: 'oz',
        linked_food_id: null,
        linked_food_name: null,
        linked_quantity: 1,
        linked_variant_serving_size: null,
        linked_variant_serving_unit: null,
      })
    ).toBe('10.0 oz');
  });
});
