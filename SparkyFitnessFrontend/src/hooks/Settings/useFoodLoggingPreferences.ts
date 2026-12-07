import { useQuery } from '@tanstack/react-query';
import {
  DEFAULT_FOOD_QUANTITY_MODE,
  DEFAULT_NUTRIENT_DISPLAY_MODE,
  FOOD_QUANTITY_MODES,
  NUTRIENT_DISPLAY_MODES,
  type FoodQuantityMode,
  type NutrientDisplayMode,
} from '@workspace/shared';
import {
  preferencesOptions,
  useUpdatePreferencesMutation,
} from '@/hooks/Settings/usePreferences';

interface StoredFoodLoggingPreferences {
  default_food_quantity_mode?: unknown;
  nutrient_display_mode?: unknown;
  default_food_share_public?: unknown;
  default_exercise_share_public?: unknown;
}

/**
 * The account's food logging defaults (#3929, #2435) and how nutrient totals
 * show against goals (#2792). Read from the cached preferences; each change is
 * sent alone, so it never rewrites the rest. A server older than these
 * settings sends none of them and the long-standing behaviour applies.
 */
export function useFoodLoggingPreferences() {
  const { data } = useQuery(preferencesOptions.user());
  const { mutate } = useUpdatePreferencesMutation();
  const stored = (data ?? {}) as StoredFoodLoggingPreferences;

  const quantityMode =
    FOOD_QUANTITY_MODES.find((m) => m === stored.default_food_quantity_mode) ??
    DEFAULT_FOOD_QUANTITY_MODE;
  const nutrientDisplayMode =
    NUTRIENT_DISPLAY_MODES.find((m) => m === stored.nutrient_display_mode) ??
    DEFAULT_NUTRIENT_DISPLAY_MODE;

  return {
    quantityMode,
    nutrientDisplayMode,
    shareFoodsPublic: stored.default_food_share_public === true,
    shareExercisesPublic: stored.default_exercise_share_public === true,
    setQuantityMode: (mode: FoodQuantityMode) =>
      mutate({ default_food_quantity_mode: mode }),
    setNutrientDisplayMode: (mode: NutrientDisplayMode) =>
      mutate({ nutrient_display_mode: mode }),
    setShareFoodsPublic: (value: boolean) =>
      mutate({ default_food_share_public: value }),
    setShareExercisesPublic: (value: boolean) =>
      mutate({ default_exercise_share_public: value }),
  };
}
