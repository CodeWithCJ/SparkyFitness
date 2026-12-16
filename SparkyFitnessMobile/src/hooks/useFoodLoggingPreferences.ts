import {
  CARB_DISPLAY_BASES,
  DEFAULT_FOOD_QUANTITY_MODE,
  FOOD_QUANTITY_MODES,
  FOOD_SERVING_UNITS,
  type CarbDisplayBasis,
  type FoodQuantityMode,
  type FoodServingUnitPreference,
} from '@workspace/shared';
import { usePreferences } from './usePreferences';

/**
 * The account's food logging defaults (#3929, #2435), read from the cached
 * preferences. A server older than these settings sends none of them, and a
 * value this app does not know reads as the default, so the long-standing
 * behaviour applies. They are changed in Food Settings.
 */
export function useFoodLoggingPreferences(): {
  quantityMode: FoodQuantityMode;
  carbDisplayBasis: CarbDisplayBasis;
  foodServingUnit: FoodServingUnitPreference;
  shareFoodsPublic: boolean;
  shareExercisesPublic: boolean;
} {
  const { preferences } = usePreferences();
  return {
    quantityMode:
      FOOD_QUANTITY_MODES.find(
        (mode) => mode === preferences?.default_food_quantity_mode
      ) ?? DEFAULT_FOOD_QUANTITY_MODE,
    carbDisplayBasis:
      CARB_DISPLAY_BASES.find((b) => b === preferences?.carb_display_basis) ??
      'total',
    foodServingUnit:
      FOOD_SERVING_UNITS.find(
        (u) => u === preferences?.default_food_serving_unit
      ) ?? 'metric',
    shareFoodsPublic: preferences?.default_food_share_public === true,
    shareExercisesPublic: preferences?.default_exercise_share_public === true,
  };
}
