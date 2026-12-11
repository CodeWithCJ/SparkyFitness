import {
  DEFAULT_FOOD_QUANTITY_MODE,
  FOOD_QUANTITY_MODES,
  type FoodQuantityMode,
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
  shareFoodsPublic: boolean;
  shareExercisesPublic: boolean;
} {
  const { preferences } = usePreferences();
  return {
    quantityMode:
      FOOD_QUANTITY_MODES.find(
        (mode) => mode === preferences?.default_food_quantity_mode
      ) ?? DEFAULT_FOOD_QUANTITY_MODE,
    shareFoodsPublic: preferences?.default_food_share_public === true,
    shareExercisesPublic: preferences?.default_exercise_share_public === true,
  };
}
