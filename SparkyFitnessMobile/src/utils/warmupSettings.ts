import {
  DEFAULT_WARMUP_DUMBBELL_ROUNDING,
  DEFAULT_WARMUP_PLATE_ROUNDING,
  normalizeWarmupMethod,
  usesDumbbells,
  warmupBarWeightKg,
  type ExerciseEquipmentLinkRef,
  type MachineWeightStack,
  type PlateInventoryConfig,
  type WarmupOptions,
} from '@workspace/shared';
import type { AppPreferencesData } from '../stores/appPreferencesStore';

type WarmupPreferences = Pick<
  AppPreferencesData,
  'warmupMethod' | 'warmupPlateRounding' | 'warmupDumbbellRounding'
>;

/**
 * What `calculateWarmupSets` is given for one exercise: the lifter's ramp and
 * the step to round to. A dumbbell exercise rounds to the dumbbell step, every
 * other to the plate step, each in the lifter's display unit. A value that was
 * never set or is not a usable step falls back to the default. With the plate
 * inventory, a barbell exercise also gets its bar's weight (the bar linked to
 * the exercise, else the one its equipment suggests), so no warm-up goes
 * under the empty bar. On a gym machine with a weight stack (#3990), the
 * warm-ups are lowered to weights the machine has instead.
 */
export function resolveWarmupOptions(
  preferences: WarmupPreferences,
  unit: 'kg' | 'lbs',
  equipment: readonly string[] | string | null | undefined,
  inventory?: Pick<PlateInventoryConfig, 'unit' | 'bars'> | null,
  machineStack?: MachineWeightStack | null,
  link?: ExerciseEquipmentLinkRef | null
): WarmupOptions {
  const dumbbells = usesDumbbells(equipment);
  const chosen = dumbbells
    ? preferences.warmupDumbbellRounding?.[unit]
    : preferences.warmupPlateRounding?.[unit];
  const fallback = dumbbells
    ? DEFAULT_WARMUP_DUMBBELL_ROUNDING[unit]
    : DEFAULT_WARMUP_PLATE_ROUNDING[unit];
  const barWeightKg = warmupBarWeightKg(equipment, inventory, link);
  return {
    method: normalizeWarmupMethod(preferences.warmupMethod),
    increment: chosen != null && chosen > 0 ? chosen : fallback,
    ...(barWeightKg != null ? { barWeightKg } : {}),
    ...(machineStack != null ? { machineStack } : {}),
  };
}
