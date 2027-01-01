import {
  buildQuickAddPresetOption,
  formatContainerPressLabel,
} from '../../src/utils/waterContainerLabels';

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

  it('uses per-serving volume only when perServing is enabled', () => {
    const multiServing = {
      volume: 1000,
      unit: 'ml' as const,
      servings_per_container: 4,
      linked_food_id: null,
      linked_food_name: null,
      linked_quantity: 1,
      linked_variant_serving_size: null,
      linked_variant_serving_unit: null,
    };
    const noGroupFmt = (value: number, options?: Intl.NumberFormatOptions) =>
      value.toLocaleString('en-US', { ...options, useGrouping: false });

    expect(
      formatContainerPressLabel(multiServing, { formatNumber: noGroupFmt })
    ).toBe('1000 ml');
    expect(
      formatContainerPressLabel(multiServing, {
        perServing: true,
        formatNumber: noGroupFmt,
      })
    ).toBe('250 ml');
  });

  it('formats linked and unlinked numbers in the provided app locale', () => {
    const deFmt = (value: number, options?: Intl.NumberFormatOptions) =>
      value.toLocaleString('de-DE', options);

    expect(
      formatContainerPressLabel(
        {
          volume: 0,
          unit: 'ml',
          linked_food_id: 'food-1',
          linked_food_name: 'Espresso',
          linked_quantity: 1.5,
          linked_variant_serving_size: 1,
          linked_variant_serving_unit: 'shot',
        },
        { formatNumber: deFmt }
      )
    ).toBe('1,5 shot');

    expect(
      formatContainerPressLabel(
        {
          volume: 0,
          unit: 'ml',
          linked_food_id: 'food-1',
          linked_food_name: 'Tea',
          linked_quantity: 0,
          linked_variant_serving_size: 240.5,
          linked_variant_serving_unit: 'ml',
        },
        { formatNumber: deFmt }
      )
    ).toBe('240,5 ml');

    expect(
      formatContainerPressLabel(
        {
          volume: 1000,
          unit: 'liter',
          linked_food_id: null,
          linked_food_name: null,
          linked_quantity: 1,
          linked_variant_serving_size: null,
          linked_variant_serving_unit: null,
        },
        { formatNumber: deFmt }
      )
    ).toBe('1,00 L');
  });
});

describe('buildQuickAddPresetOption', () => {
  const fmt = (value: number, options?: Intl.NumberFormatOptions) =>
    value.toLocaleString('en-US', options);

  it('prefers the preset name over the linked food name', () => {
    expect(
      buildQuickAddPresetOption(
        {
          id: 12,
          name: 'Test drink',
          volume: 0,
          unit: 'ml',
          linked_food_id: 'food-1',
          linked_food_name: 'Rhubarb',
          linked_meal_id: null,
          linked_meal_name: null,
          linked_meal_serving_unit: null,
          linked_quantity: 300,
          linked_variant_serving_size: 3.3,
          linked_variant_serving_unit: 'can',
        },
        fmt
      )
    ).toEqual({
      id: 12,
      name: 'Test drink',
      pressLabel: '300 can',
    });
  });

  it('falls back to linked food or meal name only when preset name is blank', () => {
    expect(
      buildQuickAddPresetOption(
        {
          id: 13,
          name: '   ',
          volume: 0,
          unit: 'ml',
          linked_food_id: 'food-1',
          linked_food_name: 'Black Coffee',
          linked_meal_id: null,
          linked_meal_name: null,
          linked_meal_serving_unit: null,
          linked_quantity: 300,
          linked_variant_serving_size: 300,
          linked_variant_serving_unit: 'ml',
        },
        fmt
      )
    ).toEqual({
      id: 13,
      name: 'Black Coffee',
      pressLabel: '300 ml',
    });

    expect(
      buildQuickAddPresetOption(
        {
          id: 14,
          name: '',
          volume: 400,
          unit: 'ml',
          linked_food_id: null,
          linked_food_name: null,
          linked_meal_id: 'meal-1',
          linked_meal_name: 'Morning Shake',
          linked_meal_serving_unit: 'serving',
          linked_quantity: 1,
          linked_variant_serving_size: null,
          linked_variant_serving_unit: null,
        },
        fmt
      )
    ).toEqual({
      id: 14,
      name: 'Morning Shake',
      pressLabel: '1 serving',
    });
  });

  it('shows per-serving volume pressLabel for unlinked multi-serving quick-add containers', () => {
    expect(
      buildQuickAddPresetOption(
        {
          id: 16,
          name: 'Pitcher Cup',
          volume: 1000,
          unit: 'ml',
          servings_per_container: 4,
          linked_food_id: null,
          linked_food_name: null,
          linked_meal_id: null,
          linked_meal_name: null,
          linked_meal_serving_unit: null,
          linked_quantity: 1,
          linked_variant_serving_size: null,
          linked_variant_serving_unit: null,
        },
        fmt
      )
    ).toEqual({
      id: 16,
      name: 'Pitcher Cup',
      pressLabel: '250 ml',
    });
  });

  it('shows volume pressLabel for unlinked plain quick-add containers', () => {
    expect(
      buildQuickAddPresetOption(
        {
          id: 15,
          name: 'Cold Water',
          volume: 300,
          unit: 'ml',
          linked_food_id: null,
          linked_food_name: null,
          linked_meal_id: null,
          linked_meal_name: null,
          linked_meal_serving_unit: null,
          linked_quantity: 1,
          linked_variant_serving_size: null,
          linked_variant_serving_unit: null,
        },
        fmt
      )
    ).toEqual({
      id: 15,
      name: 'Cold Water',
      pressLabel: '300 ml',
    });
  });
});
