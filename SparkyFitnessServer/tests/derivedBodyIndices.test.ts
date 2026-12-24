import { describe, expect, it } from 'vitest';
import {
  bmiCategory,
  calculateBmi,
  calculateBodyFatBmi,
  calculateBodyFatNavy,
  calculateRelativeFatMass,
  calculateWaistToHeight,
  calculateWaistToHip,
  BodyFatAlgorithm,
  computeDerivedBodyIndices,
  estimateBodyFatNavy,
  waistToHipThreshold,
  WAIST_TO_HEIGHT_REFERENCE,
} from '@workspace/shared';

describe('calculateBmi', () => {
  it('is weight in kg over height in metres squared', () => {
    // 70 kg at 175 cm: 70 / 1.75^2 = 22.857...
    expect(calculateBmi(70, 175)).toBeCloseTo(22.857, 3);
  });

  it('is null without a usable weight or height', () => {
    expect(calculateBmi(null, 175)).toBeNull();
    expect(calculateBmi(70, null)).toBeNull();
    expect(calculateBmi(undefined, undefined)).toBeNull();
    expect(calculateBmi(0, 175)).toBeNull();
    expect(calculateBmi(70, 0)).toBeNull();
    expect(calculateBmi(-70, 175)).toBeNull();
    expect(calculateBmi(70, -175)).toBeNull();
    expect(calculateBmi(Number.NaN, 175)).toBeNull();
  });
});

describe('bmiCategory', () => {
  it.each([
    [18.49, 'underweight'],
    [18.5, 'normal'],
    [24.9, 'normal'],
    [25, 'overweight'],
    [29.9, 'overweight'],
    [30, 'obesity_1'],
    [34.9, 'obesity_1'],
    [35, 'obesity_2'],
    [39.9, 'obesity_2'],
    [40, 'obesity_3'],
    [55, 'obesity_3'],
  ])('classifies BMI %s as %s', (bmi, category) => {
    expect(bmiCategory(bmi)).toBe(category);
  });

  it('uses the same adult cut-offs whatever the sex', () => {
    expect(bmiCategory(27, 40)).toBe('overweight');
    expect(bmiCategory(27, 65)).toBe('overweight');
  });

  it('does not apply the adult category to a known minor', () => {
    expect(bmiCategory(22, 17)).toBeNull();
    expect(bmiCategory(22, 18)).toBe('normal');
  });

  it('is null for a missing or unusable BMI', () => {
    expect(bmiCategory(null)).toBeNull();
    expect(bmiCategory(0)).toBeNull();
    expect(bmiCategory(-5)).toBeNull();
    expect(bmiCategory(Number.NaN)).toBeNull();
  });
});

describe('waist ratios', () => {
  it('waist-to-height is waist over height in the same unit', () => {
    expect(calculateWaistToHeight(90, 180)).toBe(0.5);
    expect(calculateWaistToHeight(35.43, 70.87)).toBeCloseTo(0.5, 2);
    expect(WAIST_TO_HEIGHT_REFERENCE).toBe(0.5);
  });

  it('waist-to-hip is waist over hips in the same unit', () => {
    expect(calculateWaistToHip(90, 100)).toBeCloseTo(0.9, 10);
    expect(calculateWaistToHip(75, 100)).toBeCloseTo(0.75, 10);
  });

  it('both ratios are null without usable inputs', () => {
    expect(calculateWaistToHeight(null, 180)).toBeNull();
    expect(calculateWaistToHeight(90, 0)).toBeNull();
    expect(calculateWaistToHeight(-90, 180)).toBeNull();
    expect(calculateWaistToHip(90, null)).toBeNull();
    expect(calculateWaistToHip(0, 100)).toBeNull();
    expect(calculateWaistToHip(90, -100)).toBeNull();
  });

  it('carries the WHO waist-to-hip thresholds by sex', () => {
    expect(waistToHipThreshold('male')).toBe(0.9);
    expect(waistToHipThreshold('female')).toBe(0.85);
    expect(waistToHipThreshold(null)).toBeNull();
    expect(waistToHipThreshold(undefined)).toBeNull();
  });
});

describe('calculateRelativeFatMass', () => {
  it('applies the male and female formulas', () => {
    // 64 - 20 * (180 / 90) = 24; 76 - 20 * (170 / 85) = 36
    expect(calculateRelativeFatMass('male', 180, 90)).toBe(24);
    expect(calculateRelativeFatMass('female', 170, 85)).toBe(36);
  });

  it('is unit-invariant when height and waist share a unit', () => {
    expect(calculateRelativeFatMass('male', 70.87, 35.43)).toBeCloseTo(
      calculateRelativeFatMass('male', 180, 90) as number,
      1
    );
  });

  it('is null without a sex or usable measurements', () => {
    expect(calculateRelativeFatMass(null, 180, 90)).toBeNull();
    expect(calculateRelativeFatMass('male', null, 90)).toBeNull();
    expect(calculateRelativeFatMass('male', 180, 0)).toBeNull();
    expect(calculateRelativeFatMass('female', -170, 85)).toBeNull();
  });

  it('is null when the formula leaves its domain instead of going negative', () => {
    // 64 - 20 * (200 / 60) is negative; 76 - 20 * (200 / 50) is negative too.
    expect(calculateRelativeFatMass('male', 200, 60)).toBeNull();
    expect(calculateRelativeFatMass('female', 200, 50)).toBeNull();
    expect(calculateRelativeFatMass('male', 180, 90)).toBe(24);
  });
});

describe('estimateBodyFatNavy', () => {
  it('reuses calculateBodyFatNavy', () => {
    expect(estimateBodyFatNavy('male', 180, 90, 40)).toBe(
      calculateBodyFatNavy('male', 180, 90, 40)
    );
    expect(estimateBodyFatNavy('female', 170, 75, 35, 100)).toBe(
      calculateBodyFatNavy('female', 170, 75, 35, 100)
    );
  });

  it('is null instead of throwing or returning 0 outside its domain', () => {
    expect(estimateBodyFatNavy(null, 180, 90, 40)).toBeNull();
    expect(estimateBodyFatNavy('male', null, 90, 40)).toBeNull();
    expect(estimateBodyFatNavy('male', 180, null, 40)).toBeNull();
    expect(estimateBodyFatNavy('male', 180, 90, null)).toBeNull();
    expect(estimateBodyFatNavy('female', 170, 75, 35)).toBeNull();
    expect(estimateBodyFatNavy('male', 180, 40, 40)).toBeNull();
    expect(estimateBodyFatNavy('male', 180, -90, 40)).toBeNull();
  });
});

describe('computeDerivedBodyIndices', () => {
  it('derives every index from one set of measurements', () => {
    const indices = computeDerivedBodyIndices({
      weightKg: 70,
      heightCm: 175,
      waistCm: 84,
      hipsCm: 98,
      neckCm: 38,
      gender: 'male',
      ageYears: 35,
    });
    expect(indices.bmi).toBeCloseTo(22.857, 3);
    expect(indices.bmiCategory).toBe('normal');
    expect(indices.waistToHeight).toBeCloseTo(0.48, 10);
    expect(indices.waistToHip).toBeCloseTo(84 / 98, 10);
    expect(indices.waistToHipThreshold).toBe(0.9);
    expect(indices.relativeFatMass).toBeCloseTo(64 - 20 * (175 / 84), 10);
    expect(indices.bodyFatEstimate).toBe(
      calculateBodyFatNavy('male', 175, 84, 38)
    );
    expect(indices.bodyFatEstimateMethod).toBe('navy');
  });

  it('follows the chosen body-fat algorithm for the estimate', () => {
    const indices = computeDerivedBodyIndices({
      weightKg: 70,
      heightCm: 175,
      waistCm: 84,
      hipsCm: 98,
      neckCm: 38,
      gender: 'male',
      ageYears: 35,
      bodyFatAlgorithm: BodyFatAlgorithm.BMI,
    });
    expect(indices.bodyFatEstimateMethod).toBe('bmi');
    expect(indices.bodyFatEstimate).toBe(
      calculateBodyFatBmi(70, 175, 35, 'male')
    );

    // Without an age the BMI-method estimate cannot be made.
    const noAge = computeDerivedBodyIndices({
      weightKg: 70,
      heightCm: 175,
      gender: 'male',
      bodyFatAlgorithm: BodyFatAlgorithm.BMI,
    });
    expect(noAge.bodyFatEstimate).toBeNull();
  });

  it('leaves each index null when its own inputs are missing', () => {
    const indices = computeDerivedBodyIndices({ weightKg: 70, heightCm: 175 });
    expect(indices.bmi).not.toBeNull();
    expect(indices.waistToHeight).toBeNull();
    expect(indices.waistToHip).toBeNull();
    expect(indices.relativeFatMass).toBeNull();
    expect(indices.bodyFatEstimate).toBeNull();
  });

  it('keeps the BMI value but drops the adult category in pregnancy', () => {
    const indices = computeDerivedBodyIndices({
      weightKg: 70,
      heightCm: 175,
      ageYears: 30,
      pregnant: true,
    });
    expect(indices.bmi).not.toBeNull();
    expect(indices.bmiCategory).toBeNull();
  });

  it('gives a known minor no adult body-fat estimate or reference', () => {
    const measurements = {
      weightKg: 60,
      heightCm: 165,
      waistCm: 72,
      hipsCm: 88,
      neckCm: 33,
      gender: 'male',
    } as const;
    const minor = computeDerivedBodyIndices({ ...measurements, ageYears: 17 });
    expect(minor.relativeFatMass).toBeNull();
    expect(minor.bodyFatEstimate).toBeNull();
    expect(minor.waistToHipThreshold).toBeNull();
    expect(minor.waistToHip).not.toBeNull();
    expect(minor.waistToHeight).not.toBeNull();

    const adult = computeDerivedBodyIndices({ ...measurements, ageYears: 18 });
    expect(adult.relativeFatMass).not.toBeNull();
    expect(adult.bodyFatEstimate).not.toBeNull();
    expect(adult.waistToHipThreshold).toBe(0.9);
  });

  it('keeps the BMI value but drops the adult category for a minor', () => {
    const indices = computeDerivedBodyIndices({
      weightKg: 50,
      heightCm: 160,
      ageYears: 15,
    });
    expect(indices.bmi).not.toBeNull();
    expect(indices.bmiCategory).toBeNull();
  });
});
