/**
 * Extra calories while breastfeeding (#1929). Ids and numbers only; each app
 * supplies the words. The amounts are milk energy output from the IOM 2005
 * Dietary Reference Intakes for Energy.
 */
import { isAdaptiveTdeeMature } from './calorieCalculations.ts';
import { addMonths, compareDays, isDayString } from './timezone.ts';

export const BREASTFEEDING_MODES = ['off', 'exclusive', 'partial'] as const;
export type BreastfeedingMode = (typeof BREASTFEEDING_MODES)[number];

export const LACTATION_MILK_KCAL = {
  months0to6: 500,
  months6to12: 400,
} as const;
export const PARTIAL_BREASTFEEDING_FACTOR = 0.5;
export const BREASTFEEDING_KCAL_OVERRIDE_MAX = 1500;

/**
 * True when the day's goal rests on a settled measured expenditure (adaptive
 * TDEE). Milk energy is already part of what was measured there.
 */
export function isMeasuredExpenditureGoal(i: {
  adjustmentMode: string;
  calculationMethod: string;
  tdee: number | null | undefined;
  isFallback: boolean | null | undefined;
  daysOfData: number | null | undefined;
}): boolean {
  return (
    (i.adjustmentMode === 'adaptive' || i.calculationMethod === 'adaptive') &&
    isAdaptiveTdeeMature(i.tdee, i.isFallback, i.daysOfData)
  );
}

export const LACTATION_ENERGY_STATUSES = [
  'off',
  'added',
  'included_in_measured',
  'ended',
  'needs_birth_date',
] as const;
export type LactationEnergyStatus = (typeof LACTATION_ENERGY_STATUSES)[number];

export interface LactationEnergy {
  status: LactationEnergyStatus;
  /** From the rule or the own number; 0 when off, ended or before birth. */
  calculatedKcal: number;
  /** What the goal actually gets this day. */
  addedKcal: number;
  source: 'calculated' | 'override' | null;
  stage: 'months0to6' | 'months6to12' | 'over12' | null;
}

export interface LactationEnergyInput {
  /** YYYY-MM-DD diary day. */
  day: string;
  mode: BreastfeedingMode | string | null | undefined;
  babyBirthDate: string | null | undefined;
  /** null = use the calculated value. */
  overrideKcal: number | null | undefined;
  expenditureMeasured: boolean;
}

const NONE: LactationEnergy = {
  status: 'off',
  calculatedKcal: 0,
  addedKcal: 0,
  source: null,
  stage: null,
};

export function lactationEnergy({
  day,
  mode,
  babyBirthDate,
  overrideKcal,
  expenditureMeasured,
}: LactationEnergyInput): LactationEnergy {
  if (mode !== 'exclusive' && mode !== 'partial') return NONE;
  if (!isDayString(day)) return NONE;
  if (!babyBirthDate) return { ...NONE, status: 'needs_birth_date' };
  if (!isDayString(babyBirthDate)) return NONE;
  // Before the birth there is no milk energy yet.
  if (compareDays(day, babyBirthDate) < 0) return NONE;

  const stage =
    compareDays(day, addMonths(babyBirthDate, 6)) < 0
      ? 'months0to6'
      : compareDays(day, addMonths(babyBirthDate, 12)) < 0
        ? 'months6to12'
        : 'over12';
  const override =
    typeof overrideKcal === 'number' &&
    Number.isInteger(overrideKcal) &&
    overrideKcal >= 0 &&
    overrideKcal <= BREASTFEEDING_KCAL_OVERRIDE_MAX
      ? overrideKcal
      : null;
  const byRule =
    stage === 'over12'
      ? 0
      : Math.round(
          LACTATION_MILK_KCAL[stage] *
            (mode === 'partial' ? PARTIAL_BREASTFEEDING_FACTOR : 1)
        );
  const calculatedKcal = override ?? byRule;
  const source = override !== null ? 'override' : 'calculated';

  if (stage === 'over12' && override === null) {
    return { ...NONE, status: 'ended', stage };
  }
  if (expenditureMeasured) {
    return {
      status: 'included_in_measured',
      calculatedKcal,
      addedKcal: 0,
      source,
      stage,
    };
  }
  return {
    status: 'added',
    calculatedKcal,
    addedKcal: calculatedKcal,
    source,
    stage,
  };
}
