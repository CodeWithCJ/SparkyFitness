import {
  MENSTRUATION_STATUSES,
  MineralCalculationAlgorithm,
  VitaminCalculationAlgorithm,
  calculateMineralTargets,
  calculateVitaminTargets,
  type MenstruationStatus,
  type UserNutrientData,
} from '@workspace/shared';

const person = (
  age: number,
  sex: 'male' | 'female',
  menstruationStatus?: MenstruationStatus | null
): UserNutrientData => ({
  age,
  sex,
  weightKg: 70,
  calories: 2000,
  totalFatGrams: 67,
  activityLevel: 'moderate',
  menstruationStatus,
});

const DACH_MINERALS = MineralCalculationAlgorithm.DACH_REFERENCE;
const DACH_VITAMINS = VitaminCalculationAlgorithm.DACH_REFERENCE;
const EFSA_MINERALS = MineralCalculationAlgorithm.EFSA_DRV;
const EFSA_VITAMINS = VitaminCalculationAlgorithm.EFSA_DRV;

describe('D-A-CH reference values', () => {
  // One age from each D-A-CH age group (DGE/ÖGE tables).
  it.each([
    // age, sodium, potassium, calcium
    [10, 1100, 2900, 1100],
    [13, 1400, 3600, 1200],
    [15, 1500, 4000, 1200],
    [19, 1500, 4000, 1000],
    [25, 1500, 4000, 1000],
    [51, 1500, 4000, 1000],
    [65, 1500, 4000, 1000],
  ])(
    'age %i: sodium %i, potassium %i, calcium %i mg',
    (age, sodium, potassium, calcium) => {
      for (const sex of ['male', 'female'] as const) {
        const targets = calculateMineralTargets(
          person(age, sex),
          DACH_MINERALS
        );
        expect(targets.sodium).toBe(sodium);
        expect(targets.potassium).toBe(potassium);
        expect(targets.calcium).toBe(calcium);
        expect(targets.cholesterol).toBe(300);
      }
    }
  );

  it.each([
    // age, vitamin A male, vitamin A female, vitamin C male, vitamin C female
    [12, 600, 600, 65, 65],
    [14, 800, 700, 85, 85],
    [18, 950, 800, 105, 90],
    [24, 850, 700, 110, 95],
    [50, 850, 700, 110, 95],
    [64, 850, 700, 110, 95],
    [80, 800, 700, 110, 95],
  ])(
    'age %i: vitamin A %i/%i µg, vitamin C %i/%i mg',
    (age, aM, aF, cM, cF) => {
      expect(
        calculateVitaminTargets(person(age, 'male'), DACH_VITAMINS)
      ).toEqual({
        vitamin_a: aM,
        vitamin_c: cM,
      });
      expect(
        calculateVitaminTargets(person(age, 'female'), DACH_VITAMINS)
      ).toEqual({ vitamin_a: aF, vitamin_c: cF });
    }
  );

  it('gives men 14 mg iron at 10–12 and 11 mg from 13', () => {
    expect(
      calculateMineralTargets(person(12, 'male'), DACH_MINERALS).iron
    ).toBe(14);
    expect(
      calculateMineralTargets(person(13, 'male'), DACH_MINERALS).iron
    ).toBe(11);
    expect(
      calculateMineralTargets(person(70, 'male'), DACH_MINERALS).iron
    ).toBe(11);
  });

  it.each([
    // age, menstruating, not menstruating, postmenopausal, not set
    [11, 16, 14, 14, 14],
    [16, 16, 11, 11, 16],
    [22, 16, 11, 11, 16],
    [40, 16, 11, 14, 16],
    [55, 16, 11, 14, 14],
    [70, 14, 14, 14, 14],
  ])(
    'women aged %i: iron %i / %i / %i mg, %i mg when the status is not set',
    (age, menstruating, notMenstruating, postmenopausal, notSet) => {
      const iron = (status?: MenstruationStatus | null) =>
        calculateMineralTargets(person(age, 'female', status), DACH_MINERALS)
          .iron;
      expect(iron('menstruating')).toBe(menstruating);
      expect(iron('not_menstruating')).toBe(notMenstruating);
      expect(iron('postmenopausal')).toBe(postmenopausal);
      expect(iron(null)).toBe(notSet);
      expect(iron(undefined)).toBe(notSet);
    }
  );
});

describe('EFSA dietary reference values', () => {
  it.each([
    // age, sodium, potassium, calcium
    [11, 2000, 2700, 1150],
    [15, 2000, 3500, 1150],
    [18, 2000, 3500, 1000],
    [25, 2000, 3500, 950],
    [70, 2000, 3500, 950],
  ])(
    'age %i: sodium %i, potassium %i, calcium %i mg',
    (age, sodium, potassium, calcium) => {
      for (const sex of ['male', 'female'] as const) {
        const targets = calculateMineralTargets(
          person(age, sex),
          EFSA_MINERALS
        );
        expect(targets.sodium).toBe(sodium);
        expect(targets.potassium).toBe(potassium);
        expect(targets.calcium).toBe(calcium);
        expect(targets.cholesterol).toBe(300);
      }
    }
  );

  it.each([
    // age, vitamin A male, vitamin A female, vitamin C male, vitamin C female
    [11, 600, 600, 70, 70],
    [15, 750, 650, 100, 90],
    [18, 750, 650, 110, 95],
    [70, 750, 650, 110, 95],
  ])(
    'age %i: vitamin A %i/%i µg, vitamin C %i/%i mg',
    (age, aM, aF, cM, cF) => {
      expect(
        calculateVitaminTargets(person(age, 'male'), EFSA_VITAMINS)
      ).toEqual({
        vitamin_a: aM,
        vitamin_c: cM,
      });
      expect(
        calculateVitaminTargets(person(age, 'female'), EFSA_VITAMINS)
      ).toEqual({ vitamin_a: aF, vitamin_c: cF });
    }
  );

  it('gives men 11 mg iron from 11', () => {
    for (const age of [11, 15, 30, 70]) {
      expect(
        calculateMineralTargets(person(age, 'male'), EFSA_MINERALS).iron
      ).toBe(11);
    }
  });

  it.each([
    // age, menstruating, not menstruating, postmenopausal, not set
    [11, 11, 11, 11, 11],
    [12, 13, 13, 13, 13],
    [17, 13, 13, 13, 13],
    [18, 16, 11, 11, 16],
    [50, 16, 11, 11, 16],
    [51, 16, 11, 11, 11],
  ])(
    'women aged %i: iron %i / %i / %i mg, %i mg when the status is not set',
    (age, menstruating, notMenstruating, postmenopausal, notSet) => {
      const iron = (status?: MenstruationStatus | null) =>
        calculateMineralTargets(person(age, 'female', status), EFSA_MINERALS)
          .iron;
      expect(iron('menstruating')).toBe(menstruating);
      expect(iron('not_menstruating')).toBe(notMenstruating);
      expect(iron('postmenopausal')).toBe(postmenopausal);
      expect(iron(null)).toBe(notSet);
    }
  );
});

describe('fallbacks and unchanged options', () => {
  it('uses RDA Standard below the youngest age group, including an unknown age (0)', () => {
    for (const [age, minerals, vitamins] of [
      [0, DACH_MINERALS, DACH_VITAMINS],
      [9, DACH_MINERALS, DACH_VITAMINS],
      [0, EFSA_MINERALS, EFSA_VITAMINS],
      [10, EFSA_MINERALS, EFSA_VITAMINS],
    ] as const) {
      for (const sex of ['male', 'female'] as const) {
        expect(calculateMineralTargets(person(age, sex), minerals)).toEqual(
          calculateMineralTargets(
            person(age, sex),
            MineralCalculationAlgorithm.RDA_STANDARD
          )
        );
        expect(calculateVitaminTargets(person(age, sex), vitamins)).toEqual(
          calculateVitaminTargets(
            person(age, sex),
            VitaminCalculationAlgorithm.RDA_STANDARD
          )
        );
      }
    }
  });

  it('ignores the menstruation status for men', () => {
    for (const status of MENSTRUATION_STATUSES) {
      expect(
        calculateMineralTargets(person(30, 'male', status), DACH_MINERALS).iron
      ).toBe(11);
      expect(
        calculateMineralTargets(person(30, 'male', status), EFSA_MINERALS).iron
      ).toBe(11);
    }
  });

  it('leaves the existing options unaffected by the menstruation status', () => {
    for (const algorithm of [
      MineralCalculationAlgorithm.RDA_STANDARD,
      MineralCalculationAlgorithm.ATHLETIC_PERFORMANCE,
      MineralCalculationAlgorithm.HEART_HEALTH,
    ]) {
      for (const status of MENSTRUATION_STATUSES) {
        expect(
          calculateMineralTargets(person(55, 'female', status), algorithm)
        ).toEqual(calculateMineralTargets(person(55, 'female'), algorithm));
      }
    }
  });
});
