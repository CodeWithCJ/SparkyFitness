import type { TFunction } from 'i18next';
import type { EnergyUnit, WorkoutRefuelDay } from '@workspace/shared';
import { energyUnitLabel, formatEnergyNumber } from './energyUnit';

/** "+222 kcal from your workouts" on a day refuel raised the goal, else null. */
export function workoutRefuelLabel(
  refuel: WorkoutRefuelDay | undefined,
  energyUnit: EnergyUnit,
  t: TFunction
): string | null {
  if (!refuel || refuel.addedKcal <= 0) return null;
  return t('diarySummary.workoutRefuel', {
    defaultValue: '+{{amount}} {{unit}} from your workouts',
    amount: formatEnergyNumber(refuel.addedKcal, energyUnit),
    unit: energyUnitLabel(energyUnit, t),
  });
}
