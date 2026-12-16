import * as shared from '@workspace/shared';

describe('named food portions', () => {
  const fish = {
    id: 'reference',
    food_id: 'one-food',
    is_default: true,
    serving_size: 100,
    serving_unit: 'g',
    calories: 120,
    protein: 20,
    carbs: 0,
    fat: 4,
    water_ml: 70,
    caffeine_mg: 2,
    alcohol_g: 1,
    abv_percent: 5,
    glycemic_index: 'Low',
    custom_nutrients: { iodine: '12' },
  };

  it('defines a 150 g packet without changing or duplicating the reference food', () => {
    const before = { ...fish, custom_nutrients: { ...fish.custom_nutrients } };
    const portion = shared.buildNamedFoodPortion(fish, {
      name: 'packet',
      amount: 150,
      unit: 'g',
    });
    expect(portion).toMatchObject({
      serving_size: 1,
      serving_unit: 'packet (150 g)',
      calories: 180,
      protein: 30,
      fat: 6,
      water_ml: 105,
      caffeine_mg: 3,
      alcohol_g: 1.5,
      custom_nutrients: { iodine: 18 },
      abv_percent: 5,
      glycemic_index: 'Low',
    });
    expect(portion).not.toHaveProperty('id');
    expect(portion).not.toHaveProperty('food_id');
    expect(portion).not.toHaveProperty('is_default');
    expect(fish).toEqual(before);
    expect((portion?.calories ?? 0) * 0.5).toBe(90);
    expect((portion?.calories ?? 0) * 2).toBe(360);
  });

  it('converts reference units and handles bottle volumes', () => {
    expect(
      shared.buildNamedFoodPortion(
        { ...fish, serving_size: 0.1, serving_unit: 'kg' },
        {
          name: 'Packung',
          amount: 150,
          unit: 'g',
        }
      )?.calories
    ).toBeCloseTo(180);
    expect(
      shared.buildNamedFoodPortion(
        { ...fish, serving_unit: 'ml', calories: 40 },
        {
          name: 'bottle',
          amount: 500,
          unit: 'ml',
        }
      )?.calories
    ).toBe(200);
  });

  it.each([0, -1, NaN, Infinity])(
    'rejects invalid portion amounts (%s)',
    (amount) => {
      expect(
        shared.buildNamedFoodPortion(fish, {
          name: 'packet',
          amount,
          unit: 'g',
        })
      ).toBeNull();
    }
  );

  it('rejects blank names, nonpositive reference servings and incompatible measurements', () => {
    expect(
      shared.buildNamedFoodPortion(fish, {
        name: ' ',
        amount: 150,
        unit: 'g',
      })
    ).toBeNull();
    expect(
      shared.buildNamedFoodPortion(
        { ...fish, serving_size: 0 },
        { name: 'packet', amount: 150, unit: 'g' }
      )
    ).toBeNull();
    expect(
      shared.buildNamedFoodPortion(fish, {
        name: 'bottle',
        amount: 500,
        unit: 'ml',
      })
    ).toBeNull();
  });

  it('round-trips the explicit metric context and preserves literal user names', () => {
    expect(shared.parseNamedFoodPortion('Meine Packung (150.5 g)')).toEqual({
      name: 'Meine Packung',
      amount: 150.5,
      unit: 'g',
    });
    expect(shared.parseNamedFoodPortion('packet (0 g)')).toBeNull();
    expect(shared.parseNamedFoodPortion('g')).toBeNull();
    expect(shared.getFoodPortionUnit('oz')).toBe('g');
    expect(shared.getFoodPortionUnit('l')).toBe('ml');
    expect(shared.getFoodPortionUnit('piece')).toBeNull();
  });

  describe('labelledServingOf', () => {
    const reference = { id: 'ref', serving_size: 100, serving_unit: 'g' };

    it('is the described serving, not the 100 g reference', () => {
      const described = {
        id: 'cup',
        serving_size: 1,
        serving_unit: 'cup',
        serving_description: '1 cup (240 ml)',
      };
      expect(shared.labelledServingOf([reference, described])).toBe(described);
    });

    it('reads a named portion such as "slice (30 g)"', () => {
      const slice = {
        id: 'slice',
        serving_size: 1,
        serving_unit: 'slice (30 g)',
      };
      expect(shared.labelledServingOf([reference, slice])).toBe(slice);
    });

    it('is undefined when only the reference serving exists', () => {
      expect(shared.labelledServingOf([reference])).toBeUndefined();
      expect(shared.labelledServingOf([])).toBeUndefined();
    });

    it('never picks a 100 g or 100 ml reference even with a description', () => {
      const labelled100 = {
        id: 'ref2',
        serving_size: 100,
        serving_unit: 'ml',
        serving_description: 'per 100 ml',
      };
      expect(shared.labelledServingOf([labelled100])).toBeUndefined();
    });

    it('works with variants that have no description field at all', () => {
      expect(
        shared.labelledServingOf([{ serving_size: 30, serving_unit: 'g' }])
      ).toBeUndefined();
    });

    it('reads a provider portion named in words, such as "1 cup, cooked"', () => {
      const cookedCup = {
        id: 'cooked-cup',
        serving_size: 1,
        serving_unit: 'cup, cooked',
      };
      const dryOunce = {
        id: 'dry-oz',
        serving_size: 1,
        serving_unit: 'oz, dry, yields',
      };
      expect(shared.labelledServingOf([reference, cookedCup, dryOunce])).toBe(
        cookedCup
      );
    });

    it('skips a portion with no name, such as "quantity not specified"', () => {
      const unnamed = {
        id: 'unnamed',
        serving_size: 1,
        serving_unit: 'quantity not specified',
      };
      expect(shared.labelledServingOf([reference, unnamed])).toBeUndefined();
    });
  });
});

describe('typed unit names (#4161, #1940)', () => {
  const check = (name: string, existing: string[] = []) =>
    shared.checkFoodUnitName(name, existing);

  it('normalizes spacing', () => {
    expect(check('  My   bottle ')).toEqual({ ok: true, name: 'My bottle' });
    expect(check('St._Bottle')).toEqual({ ok: true, name: 'St._Bottle' });
  });

  it('rejects empty, long and bracketed names', () => {
    expect(check('   ')).toEqual({ ok: false, reason: 'empty' });
    expect(check('a'.repeat(40))).toMatchObject({ ok: true });
    expect(check('a'.repeat(41))).toEqual({ ok: false, reason: 'long' });
    expect(check('Jar (big)')).toEqual({ ok: false, reason: 'chars' });
    expect(check('Jar\nbig')).toEqual({ ok: false, reason: 'chars' });
  });

  it.each([
    ['sleeve', ['Sleeve']],
    ['jar', ['Jar (500 g)']],
    ['cup', []],
    ['G', []],
    ['Piece', []],
    ['serving', []],
  ])('treats %s as a unit the food already has', (name, existing) => {
    expect(check(name, existing)).toEqual({ ok: false, reason: 'duplicate' });
  });

  it('builds a named portion from an amount and a metric reference', () => {
    const reference = {
      serving_size: 100,
      serving_unit: 'g',
      calories: 120,
      protein: 20,
      carbs: 0,
      fat: 4,
    };
    expect(
      shared.buildFoodUnitVariant({ name: 'Jar', amount: 500, reference })
    ).toEqual(
      shared.buildNamedFoodPortion(reference, {
        name: 'Jar',
        amount: 500,
        unit: 'g',
      })
    );
  });

  it('counts the reference unit when it is not a weight or volume', () => {
    expect(
      shared.buildFoodUnitVariant({
        name: 'Sleeve',
        amount: 3,
        reference: {
          serving_size: 1,
          serving_unit: 'piece',
          calories: 50,
          protein: 1,
          carbs: 2,
          fat: 3,
        },
      })
    ).toMatchObject({ serving_unit: 'Sleeve', serving_size: 1, calories: 150 });
  });

  it('leaves the nutrients at zero without an amount', () => {
    expect(shared.buildFoodUnitVariant({ name: 'My bottle' })).toMatchObject({
      serving_unit: 'My bottle',
      serving_size: 1,
      calories: 0,
    });
  });

  it('measures against the default weight or volume serving', () => {
    const piece = { serving_unit: 'piece', is_default: true };
    const grams = { serving_unit: 'g' };
    const milliliters = { serving_unit: 'ml', is_default: true };
    expect(shared.foodPortionReference([piece, grams])).toBe(grams);
    expect(shared.foodPortionReference([grams, milliliters])).toBe(milliliters);
    expect(shared.foodPortionReference([piece])).toBeUndefined();
  });

  it.each([
    ['your own food', { saved: true, ownerId: 'me', viewerId: 'me' }, true],
    ['another owner', { saved: true, ownerId: 'you', viewerId: 'me' }, false],
    ['an unsaved food', { saved: false, ownerId: 'you', viewerId: 'me' }, true],
    ['an unknown owner', { saved: true, viewerId: 'me' }, true],
    [
      'acting for someone',
      { saved: false, viewerId: 'me', actingOnBehalf: true },
      false,
    ],
  ])('offers a new unit for %s', (_label, input, expected) => {
    expect(shared.canAddFoodUnit(input)).toBe(expected);
  });
});
