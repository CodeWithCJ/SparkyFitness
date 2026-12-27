/**
 * Body-fat estimation formulas shared by the web Daily Check-In and the mobile
 * measurements screen.
 *
 * Both algorithms take metric inputs (kg / cm) and return a percentage rounded
 * to one decimal place, which is the precision the web check-in has always
 * used. Surfaces that display two decimals (the web check-in renders
 * `toFixed(2)`) format the returned number themselves rather than rounding a
 * second time here, so the two callers can never drift.
 *
 * These are the same formulas the server keeps in its own
 * `services/bodyCompositionService.ts`; that copy rounds to two decimals and is
 * used for stored health data, so it is intentionally left alone.
 */

export const BodyFatAlgorithm = {
  US_NAVY: 'U.S. Navy',
  BMI: 'BMI Method',
} as const;

export type BodyFatAlgorithm =
  (typeof BodyFatAlgorithm)[keyof typeof BodyFatAlgorithm];

export type BodyFatGender = 'male' | 'female';

/** Constants for centimeter to inch conversion. */
const CM_TO_INCH = 1 / 2.54;

/**
 * Calculates body fat percentage using the U.S. Navy method.
 * All measurements should be in centimeters.
 *
 * Returns 0 when the log arguments fall outside their domain (for example a
 * waist no larger than the neck), matching the long-standing web behaviour.
 * Callers should treat a non-positive result as uncomputable rather than as a
 * real measurement.
 */
export const calculateBodyFatNavy = (
  gender: BodyFatGender,
  height: number, // in cm
  waist: number, // in cm
  neck: number, // in cm
  hips?: number // in cm, required for females
): number => {
  if (gender === 'male') {
    if (!height || !waist || !neck)
      throw new Error(
        'Height, waist, and neck measurements are required for males.'
      );

    const heightIn = height * CM_TO_INCH;
    const waistIn = waist * CM_TO_INCH;
    const neckIn = neck * CM_TO_INCH;

    const logValue = waistIn - neckIn;
    if (logValue <= 0 || heightIn <= 0) return 0;
    // Imperial formula constants are used, so input must be in inches
    const bfp =
      86.01 * Math.log10(logValue) - 70.041 * Math.log10(heightIn) + 36.76;
    return parseFloat(bfp.toFixed(1));
  } else if (gender === 'female') {
    if (!height || !waist || !neck || !hips)
      throw new Error(
        'Height, waist, neck, and hips measurements are required for females.'
      );

    const heightIn = height * CM_TO_INCH;
    const waistIn = waist * CM_TO_INCH;
    const neckIn = neck * CM_TO_INCH;
    const hipsIn = hips * CM_TO_INCH;

    const logValue = waistIn + hipsIn - neckIn;
    if (logValue <= 0 || heightIn <= 0) return 0;
    // Imperial formula constants are used, so input must be in inches
    const bfp =
      163.205 * Math.log10(logValue) - 97.684 * Math.log10(heightIn) - 78.387;
    return parseFloat(bfp.toFixed(1));
  } else {
    throw new Error("Invalid gender provided. Must be 'male' or 'female'.");
  }
};

/**
 * Calculates body fat percentage using the BMI method.
 * Weight is in kilograms, height in centimeters and age in years.
 */
export const calculateBodyFatBmi = (
  weight: number, // in kg
  height: number, // in cm
  age: number, // in years
  gender: BodyFatGender
): number => {
  if (!weight || !height || !age || !gender) {
    throw new Error(
      'Weight, height, age, and gender are required for BMI body fat calculation.'
    );
  }
  const heightInMeters = height / 100;
  const bmi = weight / (heightInMeters * heightInMeters);

  let bfp: number;
  if (gender === 'male') {
    bfp = 1.2 * bmi + 0.23 * age - 16.2;
  } else {
    // female
    bfp = 1.2 * bmi + 0.23 * age - 5.4;
  }

  return parseFloat(bfp.toFixed(1));
};

/**
 * Derived body indices (#4440), computed at the point of use from measurements
 * already recorded. Nothing here is stored: the check-in intentionally has no
 * BMI field (see the web check-in form), so every surface derives these from
 * weight/height/waist/hips/neck on read and a missing input yields `null`,
 * never 0. Weight is in kg and lengths in cm unless a function says the two
 * lengths only need to share a unit (the ratios are then unit-invariant).
 */

const positiveOrNull = (value: number | null | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : null;

/** Body mass index: weight (kg) / height (m)^2. */
export const calculateBmi = (
  weightKg: number | null | undefined,
  heightCm: number | null | undefined
): number | null => {
  const weight = positiveOrNull(weightKg);
  const height = positiveOrNull(heightCm);
  if (weight === null || height === null) return null;
  const heightM = height / 100;
  return weight / (heightM * heightM);
};

/** Adult WHO BMI categories, as ids; apps translate them. */
export type BmiCategory =
  | 'underweight'
  | 'normal'
  | 'overweight'
  | 'obesity_1'
  | 'obesity_2'
  | 'obesity_3';

/**
 * The adult WHO category for a BMI. The same cut-offs apply to adults of any
 * sex. When the person's age at the measurement is known and under 18 the
 * adult category does not apply (children use age/sex percentiles instead),
 * so this returns null; an unknown age still classifies, as the cut-offs are
 * the adult default every other app shows.
 */
export const bmiCategory = (
  bmi: number | null | undefined,
  ageYears?: number | null
): BmiCategory | null => {
  if (bmi == null || !Number.isFinite(bmi) || bmi <= 0) return null;
  if (typeof ageYears === 'number' && ageYears < 18) return null;
  if (bmi < 18.5) return 'underweight';
  if (bmi < 25) return 'normal';
  if (bmi < 30) return 'overweight';
  if (bmi < 35) return 'obesity_1';
  if (bmi < 40) return 'obesity_2';
  return 'obesity_3';
};

/** Waist-to-height reference: keep the waist under half the height. */
export const WAIST_TO_HEIGHT_REFERENCE = 0.5;

/** Waist / height. Both lengths must use the same unit. */
export const calculateWaistToHeight = (
  waist: number | null | undefined,
  height: number | null | undefined
): number | null => {
  const w = positiveOrNull(waist);
  const h = positiveOrNull(height);
  if (w === null || h === null) return null;
  return w / h;
};

/** Waist / hips. Both lengths must use the same unit. */
export const calculateWaistToHip = (
  waist: number | null | undefined,
  hips: number | null | undefined
): number | null => {
  const w = positiveOrNull(waist);
  const h = positiveOrNull(hips);
  if (w === null || h === null) return null;
  return w / h;
};

/**
 * WHO waist-to-hip thresholds for substantially increased risk: 0.90 for men,
 * 0.85 for women. Null without a known sex.
 */
export const waistToHipThreshold = (
  gender: BodyFatGender | null | undefined
): number | null =>
  gender === 'male' ? 0.9 : gender === 'female' ? 0.85 : null;

/**
 * Relative Fat Mass (Woolcott & Bergman, 2018): an estimate of body-fat
 * percentage from height and waist alone — men `64 - 20 * (height / waist)`,
 * women `76 - 20 * (height / waist)`. Height and waist must share a unit.
 */
export const calculateRelativeFatMass = (
  gender: BodyFatGender | null | undefined,
  height: number | null | undefined,
  waist: number | null | undefined
): number | null => {
  const h = positiveOrNull(height);
  const w = positiveOrNull(waist);
  if (h === null || w === null) return null;
  // A waist under a third of the height (or under a quarter for women) makes
  // the formula go negative — outside its domain, so no estimate, never a
  // negative percentage shown as one.
  const result =
    gender === 'male'
      ? 64 - 20 * (h / w)
      : gender === 'female'
        ? 76 - 20 * (h / w)
        : null;
  return result !== null && result > 0 ? result : null;
};

/** Metric inputs for a body-fat calculation, as the API stores them (kg / cm). */
export interface BodyFatMeasurementInputs {
  weightKg: number | null;
  heightCm: number | null;
  waistCm: number | null;
  neckCm: number | null;
  hipsCm: number | null;
}

/**
 * The inputs a body-fat calculation runs on. A value in the form always wins;
 * with `useRecent`, an empty field is filled from the last recorded value.
 * `recentValues` must be the latest on or before the day being edited, so a
 * past day never uses a later measurement.
 *
 * The web and mobile Calculate buttons and the web check-in's derived estimate
 * all resolve through here, so they cannot show different numbers.
 */
export const resolveBodyFatInputs = (params: {
  useRecent: boolean;
  formValues: BodyFatMeasurementInputs;
  recentValues: Partial<BodyFatMeasurementInputs>;
}): BodyFatMeasurementInputs => {
  const { useRecent, formValues, recentValues } = params;
  if (!useRecent) return formValues;
  return {
    weightKg: formValues.weightKg ?? recentValues.weightKg ?? null,
    heightCm: formValues.heightCm ?? recentValues.heightCm ?? null,
    waistCm: formValues.waistCm ?? recentValues.waistCm ?? null,
    neckCm: formValues.neckCm ?? recentValues.neckCm ?? null,
    hipsCm: formValues.hipsCm ?? recentValues.hipsCm ?? null,
  };
};

/** Why a body-fat calculation gave no value, as codes the apps translate. */
export type BodyFatCalculationFailure =
  | 'profile-required'
  | 'bmi-required-fields'
  | 'navy-required-fields'
  | 'uncomputable';

export type BodyFatCalculationResult =
  | { ok: true; percentage: number }
  | { ok: false; reason: BodyFatCalculationFailure };

/**
 * Runs the person's chosen algorithm ('BMI Method', anything else is U.S. Navy)
 * over the resolved inputs. A result the check-in could not save (0 or less,
 * 100 or more, such as a waist no larger than the neck) is `uncomputable`.
 */
export const calculateBodyFatPercentage = (params: {
  algorithm: string | null | undefined;
  gender: string | null | undefined;
  /** Age in whole years on the day being calculated; only the BMI Method uses it. */
  age: number | null | undefined;
  inputs: BodyFatMeasurementInputs;
}): BodyFatCalculationResult => {
  const { algorithm, gender, inputs } = params;
  if (gender !== 'male' && gender !== 'female') {
    return { ok: false, reason: 'profile-required' };
  }
  const height = positiveOrNull(inputs.heightCm);

  let percentage: number;
  if (algorithm === BodyFatAlgorithm.BMI) {
    const weight = positiveOrNull(inputs.weightKg);
    const age = positiveOrNull(params.age);
    if (weight === null || height === null || age === null) {
      return { ok: false, reason: 'bmi-required-fields' };
    }
    percentage = calculateBodyFatBmi(weight, height, age, gender);
  } else {
    const waist = positiveOrNull(inputs.waistCm);
    const neck = positiveOrNull(inputs.neckCm);
    const hips = positiveOrNull(inputs.hipsCm);
    if (
      height === null ||
      waist === null ||
      neck === null ||
      (gender === 'female' && hips === null)
    ) {
      return { ok: false, reason: 'navy-required-fields' };
    }
    percentage = calculateBodyFatNavy(
      gender,
      height,
      waist,
      neck,
      hips ?? undefined
    );
  }

  if (!Number.isFinite(percentage) || percentage <= 0 || percentage >= 100) {
    return { ok: false, reason: 'uncomputable' };
  }
  return { ok: true, percentage };
};

/** Which existing body-fat algorithm a derived estimate came from. */
export type DerivedBodyFatEstimateMethod = 'navy' | 'bmi';

export interface DerivedBodyIndexInput {
  weightKg?: number | null;
  heightCm?: number | null;
  waistCm?: number | null;
  hipsCm?: number | null;
  neckCm?: number | null;
  gender?: BodyFatGender | null;
  /** Age in whole years at the measurement, when known. */
  ageYears?: number | null;
  /** Pregnant at the measurement, or not ruled out: the adult BMI category is left out (the numeric BMI is not). */
  pregnant?: boolean;
  /**
   * The person's chosen body-fat algorithm; the derived estimate follows it
   * ('BMI Method' estimates by BMI + age/sex, anything else by Navy), the
   * same choice the check-in Calculate button already honours. Display only:
   * no surface writes this estimate over a recorded/synced body-fat value.
   */
  bodyFatAlgorithm?: BodyFatAlgorithm | null;
}

export interface DerivedBodyIndices {
  bmi: number | null;
  bmiCategory: BmiCategory | null;
  waistToHeight: number | null;
  waistToHip: number | null;
  waistToHipThreshold: number | null;
  relativeFatMass: number | null;
  bodyFatEstimate: number | null;
  bodyFatEstimateMethod: DerivedBodyFatEstimateMethod;
}

/** The indices a surface can offer, in display order. */
export const DERIVED_BODY_INDEX_KEYS = [
  'bmi',
  'waistToHeight',
  'waistToHip',
  'relativeFatMass',
  'bodyFatEstimate',
] as const;

export type DerivedBodyIndexKey = (typeof DERIVED_BODY_INDEX_KEYS)[number];

/** Every derived index for one set of measurements; each is null without its inputs. */
export const computeDerivedBodyIndices = (
  input: DerivedBodyIndexInput
): DerivedBodyIndices => {
  const bmi = calculateBmi(input.weightKg, input.heightCm);
  const waistToHip = calculateWaistToHip(input.waistCm, input.hipsCm);
  // The body-fat formulas and the waist-to-hip reference are for adults, like
  // the BMI category: a known minor gets the plain measurements only.
  const isMinor = typeof input.ageYears === 'number' && input.ageYears < 18;
  const adultGender = isMinor ? null : input.gender;
  const bodyFat = calculateBodyFatPercentage({
    algorithm: input.bodyFatAlgorithm,
    gender: adultGender,
    age: input.ageYears,
    inputs: {
      weightKg: input.weightKg ?? null,
      heightCm: input.heightCm ?? null,
      waistCm: input.waistCm ?? null,
      neckCm: input.neckCm ?? null,
      hipsCm: input.hipsCm ?? null,
    },
  });
  return {
    bmi,
    bmiCategory: input.pregnant ? null : bmiCategory(bmi, input.ageYears),
    waistToHeight: calculateWaistToHeight(input.waistCm, input.heightCm),
    waistToHip,
    waistToHipThreshold: waistToHipThreshold(adultGender),
    relativeFatMass: calculateRelativeFatMass(
      adultGender,
      input.heightCm,
      input.waistCm
    ),
    bodyFatEstimateMethod:
      input.bodyFatAlgorithm === BodyFatAlgorithm.BMI ? 'bmi' : 'navy',
    bodyFatEstimate: bodyFat.ok ? bodyFat.percentage : null,
  };
};
