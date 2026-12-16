import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { preferencesKeys } from '@/api/keys/settings';
import { patchUserPreferences } from '@/api/Settings/preferences';
import {
  CARB_DISPLAY_BASES,
  DEFAULT_FOOD_QUANTITY_MODE,
  DEFAULT_NUTRIENT_DISPLAY_MODE,
  FOOD_QUANTITY_MODES,
  FOOD_SERVING_UNITS,
  NUTRIENT_DISPLAY_MODES,
  type CarbDisplayBasis,
  type FoodQuantityMode,
  type FoodServingUnitPreference,
  type NutrientDisplayMode,
} from '@workspace/shared';
import type { DefaultPreferences } from '@/contexts/PreferencesContext';
import { preferencesOptions } from '@/hooks/Settings/usePreferences';

interface StoredFoodLoggingPreferences {
  default_food_quantity_mode?: unknown;
  nutrient_display_mode?: unknown;
  default_food_share_public?: unknown;
  default_exercise_share_public?: unknown;
  carb_display_basis?: unknown;
  default_food_serving_unit?: unknown;
}

/**
 * The account's food logging defaults (#3929, #2435) and how nutrient totals
 * show against goals (#2792). Read from the cached preferences; each change is
 * sent alone, so it never rewrites the rest. A server older than these
 * settings sends none of them and the long-standing behaviour applies.
 */
type FoodLoggingPatch = Pick<
  Partial<DefaultPreferences>,
  | 'default_food_quantity_mode'
  | 'nutrient_display_mode'
  | 'default_food_share_public'
  | 'default_exercise_share_public'
  | 'carb_display_basis'
  | 'default_food_serving_unit'
>;

/**
 * Saves one setting at a time, in order, changing only that setting on the
 * server (PUT, never the defaulting upsert). The cache moves at once, so a
 * second tap reads the first one's result, and a response or a failure touches
 * only the keys it was about, so an older answer cannot overwrite a newer one.
 */
function useSaveFoodLoggingPreference() {
  const queryClient = useQueryClient();
  const key = preferencesKeys.user();
  const only = (source: unknown, keys: string[]) =>
    Object.fromEntries(
      keys.map((k) => [k, (source as Record<string, unknown> | null)?.[k]])
    );
  const mutationKey = ['food-logging-preferences'];
  return useMutation({
    mutationKey,
    scope: { id: 'food-logging-preferences' },
    mutationFn: (patch: FoodLoggingPatch) => patchUserPreferences(patch),
    onMutate: async (patch) => {
      await queryClient.cancelQueries({ queryKey: key });
      const keys = Object.keys(patch);
      const before = only(queryClient.getQueryData(key), keys);
      queryClient.setQueryData(key, (cur: unknown) => ({
        ...((cur as object | null) ?? {}),
        ...patch,
      }));
      return { before, keys };
    },
    onError: (_error, _patch, context) => {
      if (!context) return;
      queryClient.setQueryData(key, (cur: unknown) => ({
        ...((cur as object | null) ?? {}),
        ...context.before,
      }));
    },
    // Once the queue has drained, read the stored values again: failed saves
    // roll back to each other's optimistic values, not the server's, and a
    // later success does not repair a key it did not send.
    onSettled: () => {
      if (queryClient.isMutating({ mutationKey }) <= 1) {
        void queryClient.invalidateQueries({ queryKey: key });
      }
    },
    onSuccess: (data, _patch, context) => {
      queryClient.setQueryData(key, (cur: unknown) => ({
        ...((cur as object | null) ?? {}),
        ...only(data, context?.keys ?? []),
      }));
    },
  });
}

export function useFoodLoggingPreferences() {
  const { data } = useQuery(preferencesOptions.user());
  const { mutate } = useSaveFoodLoggingPreference();
  const stored = (data ?? {}) as StoredFoodLoggingPreferences;

  const quantityMode =
    FOOD_QUANTITY_MODES.find((m) => m === stored.default_food_quantity_mode) ??
    DEFAULT_FOOD_QUANTITY_MODE;
  const nutrientDisplayMode =
    NUTRIENT_DISPLAY_MODES.find((m) => m === stored.nutrient_display_mode) ??
    DEFAULT_NUTRIENT_DISPLAY_MODE;
  const carbDisplayBasis =
    CARB_DISPLAY_BASES.find((b) => b === stored.carb_display_basis) ?? 'total';
  const foodServingUnit =
    FOOD_SERVING_UNITS.find((u) => u === stored.default_food_serving_unit) ??
    'metric';

  return {
    quantityMode,
    nutrientDisplayMode,
    carbDisplayBasis,
    foodServingUnit,
    shareFoodsPublic: stored.default_food_share_public === true,
    shareExercisesPublic: stored.default_exercise_share_public === true,
    setQuantityMode: (mode: FoodQuantityMode) =>
      mutate({ default_food_quantity_mode: mode }),
    setNutrientDisplayMode: (mode: NutrientDisplayMode) =>
      mutate({ nutrient_display_mode: mode }),
    setCarbDisplayBasis: (basis: CarbDisplayBasis) =>
      mutate({ carb_display_basis: basis }),
    setFoodServingUnit: (unit: FoodServingUnitPreference) =>
      mutate({ default_food_serving_unit: unit }),
    setShareFoodsPublic: (value: boolean) =>
      mutate({ default_food_share_public: value }),
    setShareExercisesPublic: (value: boolean) =>
      mutate({ default_exercise_share_public: value }),
  };
}
