import goalPresetRepository from '../models/goalPresetRepository.js';
import { log } from '../config/logging.js';
import { resolveMacroGrams } from '@workspace/shared';
// Convert water_goal_ml to the correct repository field name
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapWaterGoalMlToDb(presetData: any) {
  const { water_goal_ml, custom_meal_percentages, ...rest } = presetData;
  return {
    ...rest,
    water_goal: water_goal_ml,
    custom_meal_percentages: custom_meal_percentages || {},
  };
}
// Convert water_goal repository field name to water_goal_ml
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapDbToWaterGoalMl(presetData: any) {
  const { water_goal, ...rest } = presetData;
  return {
    ...rest,
    water_goal_ml: water_goal,
  };
}
function applyPresetMacroModes(presetData: Record<string, unknown>) {
  const calories = Number(presetData.calories);
  const hasCalories =
    presetData.calories !== null &&
    presetData.calories !== undefined &&
    Number.isFinite(calories);
  const dietaryFiber = Number(presetData.dietary_fiber) || 0;
  const rawRefWeightKg = Number(presetData.macro_reference_weight_kg);
  const hasRefWeight = Number.isFinite(rawRefWeightKg) && rawRefWeightKg > 0;
  const refWeightKg = hasRefWeight
    ? Math.round(rawRefWeightKg * 1000) / 1000
    : NaN;
  if (hasRefWeight && refWeightKg > 999.999) {
    const err = new Error(
      'macro_reference_weight_kg must be between 0 and 999.999.'
    ) as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }
  let anyGPerKg = false;

  const isPresentNumber = (v: unknown) =>
    typeof v === 'number'
      ? Number.isFinite(v)
      : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v));

  for (const macro of ['protein', 'carbs', 'fat'] as const) {
    const pct = presetData[`${macro}_percentage`];
    const gPerKg = presetData[`${macro}_g_per_kg`];
    if (isPresentNumber(pct)) {
      if (hasCalories) {
        presetData[macro] = resolveMacroGrams({
          macro,
          mode: 'percentage',
          value: Number(pct),
          calories,
          dietaryFiber,
        });
      }
      presetData[`${macro}_g_per_kg`] = null;
    } else if (isPresentNumber(gPerKg) && Number(gPerKg) >= 0) {
      const roundedRate = Math.round(Number(gPerKg) * 1000) / 1000;
      if (roundedRate > 999.999) {
        const err = new Error(
          'g/kg macro rate must be between 0 and 999.999.'
        ) as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
      }
      anyGPerKg = true;
      presetData[`${macro}_g_per_kg`] = roundedRate;
      if (hasRefWeight) {
        presetData[macro] = resolveMacroGrams({
          macro,
          mode: 'g_per_kg',
          value: roundedRate,
          referenceWeightKg: refWeightKg,
        });
      }
      presetData[`${macro}_percentage`] = null;
    } else {
      presetData[`${macro}_percentage`] = null;
      presetData[`${macro}_g_per_kg`] = null;
    }
  }

  if (!anyGPerKg) {
    presetData.macro_reference_weight_kg = null;
  } else if (hasRefWeight) {
    presetData.macro_reference_weight_kg = refWeightKg;
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function createGoalPreset(userId: any, presetData: any) {
  try {
    applyPresetMacroModes(presetData);
    const dbPresetData = mapWaterGoalMlToDb({ ...presetData, user_id: userId });
    const newPreset = await goalPresetRepository.createGoalPreset(dbPresetData);
    return newPreset;
  } catch (error) {
    if ((error as { statusCode?: number })?.statusCode) {
      throw error;
    }
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.code === '23505') {
      throw new Error('A goal preset with this name already exists.', {
        cause: error,
      });
    }
    log('error', `Error creating goal preset for user ${userId}:`, error);
    throw new Error('Failed to create goal preset.', { cause: error });
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getGoalPresets(userId: any) {
  try {
    const presets = await goalPresetRepository.getGoalPresetsByUserId(userId);
    return presets.map(mapDbToWaterGoalMl);
  } catch (error) {
    log('error', `Error fetching goal presets for user ${userId}:`, error);
    throw new Error('Failed to fetch goal presets.', { cause: error });
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getGoalPreset(presetId: any, userId: any) {
  try {
    const preset = await goalPresetRepository.getGoalPresetById(
      presetId,
      userId
    );
    return preset ? mapDbToWaterGoalMl(preset) : null;
  } catch (error) {
    log(
      'error',
      `Error fetching goal preset ${presetId} for user ${userId}:`,
      error
    );
    throw new Error('Failed to fetch goal preset.', { cause: error });
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function updateGoalPreset(presetId: any, userId: any, presetData: any) {
  try {
    applyPresetMacroModes(presetData);
    const dbPresetData = mapWaterGoalMlToDb({ ...presetData, user_id: userId });
    const updatedPreset = await goalPresetRepository.updateGoalPreset(
      presetId,
      dbPresetData
    );
    return updatedPreset;
  } catch (error) {
    if ((error as { statusCode?: number })?.statusCode) {
      throw error;
    }
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.code === '23505') {
      throw new Error('A goal preset with this name already exists.', {
        cause: error,
      });
    }
    log(
      'error',
      `Error updating goal preset ${presetId} for user ${userId}:`,
      error
    );
    throw new Error('Failed to update goal preset.', { cause: error });
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function deleteGoalPreset(presetId: any, userId: any) {
  try {
    const deletedPreset = await goalPresetRepository.deleteGoalPreset(
      presetId,
      userId
    );
    return deletedPreset;
  } catch (error) {
    log(
      'error',
      `Error deleting goal preset ${presetId} for user ${userId}:`,
      error
    );
    throw new Error('Failed to delete goal preset.', { cause: error });
  }
}
export { createGoalPreset };
export { getGoalPresets };
export { getGoalPreset };
export { updateGoalPreset };
export { deleteGoalPreset };
export default {
  createGoalPreset,
  getGoalPresets,
  getGoalPreset,
  updateGoalPreset,
  deleteGoalPreset,
};
