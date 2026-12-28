import type { TFunction } from 'i18next';
import type { EnergyUnit, LactationEnergy } from '@workspace/shared';
import { energyUnitLabel, formatEnergyNumber } from './energyUnit';

/** "+500 kcal breastfeeding" for a day that has the extra (#1929), else null. */
export function breastfeedingLabel(
  breastfeeding: LactationEnergy | undefined,
  energyUnit: EnergyUnit,
  t: TFunction
): string | null {
  if (breastfeeding?.status === 'included_in_measured') {
    return t('diarySummary.breastfeeding.included', {
      defaultValue: 'Breastfeeding: included in measured expenditure',
    });
  }
  if (breastfeeding?.status !== 'added' || breastfeeding.addedKcal <= 0) {
    return null;
  }
  return t('diarySummary.breastfeeding.added', {
    defaultValue: '+{{amount}} {{unit}} breastfeeding',
    amount: formatEnergyNumber(breastfeeding.addedKcal, energyUnit),
    unit: energyUnitLabel(energyUnit, t),
  });
}

/** "+50 g from exercise" under a macro goal (#1955), else undefined. */
export function fromExerciseNote(
  grams: number | undefined,
  t: TFunction
): string | undefined {
  const rounded = Math.round(grams ?? 0);
  if (rounded <= 0) return undefined;
  return t('diarySummary.fromExercise', {
    defaultValue: '+{{grams}} g from exercise',
    grams: rounded,
  });
}
