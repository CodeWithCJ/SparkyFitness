import {
  ENERGY_DENSITY_KCAL_PER_KG,
  estimateFatChangeFromDeficit,
} from '@workspace/shared';

describe('estimateFatChangeFromDeficit (#1992)', () => {
  it('turns a deficit into grams using the shared energy density', () => {
    expect(estimateFatChangeFromDeficit(2500, 2000)).toEqual({
      deficitKcal: 500,
      fatChangeGrams: Math.round((500 / ENERGY_DENSITY_KCAL_PER_KG) * 1000),
      kcalPerKg: ENERGY_DENSITY_KCAL_PER_KG,
    });
  });

  it('reports a surplus as negative values', () => {
    expect(estimateFatChangeFromDeficit(2000, 2600)).toEqual({
      deficitKcal: -600,
      fatChangeGrams: -100,
      kcalPerKg: ENERGY_DENSITY_KCAL_PER_KG,
    });
  });

  it('accepts an explicit energy density', () => {
    expect(estimateFatChangeFromDeficit(2700, 2000, 7000)).toEqual({
      deficitKcal: 700,
      fatChangeGrams: 100,
      kcalPerKg: 7000,
    });
  });

  it.each([
    [0, 2000],
    [-100, 2000],
    [2000, 0],
    [2000, -50],
    [Number.NaN, 2000],
  ])('returns null for expenditure %s and intake %s', (expenditure, eaten) => {
    expect(estimateFatChangeFromDeficit(expenditure, eaten)).toBeNull();
  });

  it('returns null for an invalid energy density', () => {
    expect(estimateFatChangeFromDeficit(2500, 2000, 0)).toBeNull();
  });
});
