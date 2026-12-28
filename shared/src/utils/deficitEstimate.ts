import { ENERGY_DENSITY_KCAL_PER_KG } from '../constants/calorieConstants.ts';

export interface DeficitEstimate {
  /** Expenditure minus intake, kcal. Positive is a deficit, negative a surplus. */
  deficitKcal: number;
  /** Estimated body-fat change in grams. Positive is loss, negative is gain. */
  fatChangeGrams: number;
  /** Energy density used for the estimate, kcal per kg. */
  kcalPerKg: number;
}

/**
 * Rough daily body-fat change from a calorie deficit (#1992).
 *
 * Uses the app's existing energy density (`ENERGY_DENSITY_KCAL_PER_KG`) so the
 * Diary estimate matches the weight-change figures used by goals and Adaptive
 * TDEE. Returns null when the inputs cannot give a meaningful estimate: no
 * known burn, no logged intake, or an invalid density.
 */
export function estimateFatChangeFromDeficit(
  expenditureKcal: number,
  eatenKcal: number,
  kcalPerKg: number = ENERGY_DENSITY_KCAL_PER_KG
): DeficitEstimate | null {
  if (
    !Number.isFinite(expenditureKcal) ||
    !Number.isFinite(eatenKcal) ||
    !Number.isFinite(kcalPerKg) ||
    expenditureKcal <= 0 ||
    eatenKcal <= 0 ||
    kcalPerKg <= 0
  ) {
    return null;
  }
  const deficitKcal = expenditureKcal - eatenKcal;
  return {
    deficitKcal: Math.round(deficitKcal),
    fatChangeGrams: Math.round((deficitKcal / kcalPerKg) * 1000),
    kcalPerKg,
  };
}
