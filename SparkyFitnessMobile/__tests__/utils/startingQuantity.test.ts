import {
  labelledServingStart,
  lastUsedStart,
  type StartingVariant,
} from '../../src/utils/startingQuantity';

const reference: StartingVariant = {
  id: 'ref',
  serving_size: 100,
  serving_unit: 'g',
};
const cup: StartingVariant = {
  id: 'cup',
  serving_size: 1,
  serving_unit: 'cup',
  serving_description: '1 cup (240 ml)',
};
const slice: StartingVariant = {
  id: 'slice',
  serving_size: 2,
  serving_unit: 'slice (30 g)',
};
const all = ['ref', 'cup', 'slice'];

describe('labelledServingStart', () => {
  it('starts from the described serving at its own size', () => {
    expect(labelledServingStart([reference, cup], all)).toEqual({
      variantId: 'cup',
      quantity: 1,
    });
  });

  it('reads a named portion such as "slice (30 g)"', () => {
    expect(labelledServingStart([reference, slice], all)).toEqual({
      variantId: 'slice',
      quantity: 2,
    });
  });

  it('starts from a provider portion named in words, such as "1 cup, cooked"', () => {
    const cookedCup: StartingVariant = {
      id: 'cooked-cup',
      serving_size: 1,
      serving_unit: 'cup, cooked',
    };
    expect(
      labelledServingStart([reference, cookedCup], [...all, 'cooked-cup'])
    ).toEqual({ variantId: 'cooked-cup', quantity: 1 });
  });

  it('is undefined for a food with only the 100 g reference', () => {
    expect(labelledServingStart([reference], all)).toBeUndefined();
    expect(labelledServingStart([], [])).toBeUndefined();
  });

  it('is undefined when the labelled serving is not offered in the picker', () => {
    expect(labelledServingStart([reference, cup], ['ref'])).toBeUndefined();
  });

  it('is undefined when the labelled serving has no usable size', () => {
    expect(
      labelledServingStart([{ ...cup, serving_size: 0 }], all)
    ).toBeUndefined();
    expect(
      labelledServingStart([{ ...cup, serving_size: null }], all)
    ).toBeUndefined();
  });
});

describe('lastUsedStart', () => {
  const last = { quantity: 3, unit: 'cup', variant_id: 'cup' };

  it('starts from the last amount in the variant it was logged in', () => {
    expect(lastUsedStart([reference, cup], all, last)).toEqual({
      variantId: 'cup',
      quantity: 3,
    });
  });

  it('falls back to a variant with the same unit when the variant is gone', () => {
    expect(
      lastUsedStart([reference, cup], all, { ...last, variant_id: 'deleted' })
    ).toEqual({ variantId: 'cup', quantity: 3 });
    expect(
      lastUsedStart([reference, cup], all, { ...last, variant_id: null })
    ).toEqual({ variantId: 'cup', quantity: 3 });
  });

  it('does not reuse a variant id whose unit changed since the amount was logged', () => {
    // 200 g was logged against `heavy`; it is now called kg, so 200 must not become 200 kg.
    const heavy: StartingVariant = {
      id: 'heavy',
      serving_size: 1,
      serving_unit: 'kg',
    };
    const grams: StartingVariant = {
      id: 'grams',
      serving_size: 100,
      serving_unit: 'g',
    };
    expect(
      lastUsedStart([heavy, grams], ['heavy', 'grams'], {
        quantity: 200,
        unit: 'g',
        variant_id: 'heavy',
      })
    ).toEqual({ variantId: 'grams', quantity: 200 });
    // With no variant left in the logged unit, the normal start stands.
    expect(
      lastUsedStart([heavy], ['heavy'], {
        quantity: 200,
        unit: 'g',
        variant_id: 'heavy',
      })
    ).toBeUndefined();
  });

  it('is undefined when nothing was logged before', () => {
    expect(lastUsedStart([reference], all, null)).toBeUndefined();
    expect(lastUsedStart([reference], all, undefined)).toBeUndefined();
  });

  it('is undefined when no variant matches the variant or the unit', () => {
    expect(
      lastUsedStart([reference], all, {
        quantity: 2,
        unit: 'cup',
        variant_id: 'x',
      })
    ).toBeUndefined();
  });

  it('ignores a variant that is not offered in the unit picker', () => {
    expect(lastUsedStart([reference, cup], ['ref'], last)).toBeUndefined();
  });

  it('ignores a last amount that is not a positive number', () => {
    expect(
      lastUsedStart([reference, cup], all, { ...last, quantity: 0 })
    ).toBeUndefined();
    expect(
      lastUsedStart([reference, cup], all, { ...last, quantity: Number.NaN })
    ).toBeUndefined();
  });
});
