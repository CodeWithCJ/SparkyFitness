import { useQuery } from '@tanstack/react-query';
import type { Food, FoodVariant } from '@/types/food';
import { foodDetailsV2Options } from './useFoodsV2';
import { foodVariantsOptions } from './useFoodVariants';

interface FoodRowUnitsParams {
  food: Food;
  /** True for an online provider result, false for a food or meal in the library. */
  isOnline: boolean;
  /** The provider row the result came from, needed for the details call. */
  providerId?: string;
  /**
   * False until the row has settled, so a list still being typed or paged
   * does not spend a request per row per keystroke.
   */
  enabled: boolean;
}

/**
 * The units a food search row offers. A provider search row and the local food
 * search send only the reference serving, so the other units are read from the
 * food's details (providers) or from its saved variants (a library food). Both
 * are cached, and nothing is requested when the row already lists its units.
 */
export function useFoodRowUnits({
  food,
  isOnline,
  providerId,
  enabled,
}: FoodRowUnitsParams): FoodVariant[] {
  const missingUnits = (food.variants?.length ?? 0) < 2;
  const canLoadProviderUnits =
    isOnline &&
    missingUnits &&
    !!food.provider_external_id &&
    !!food.provider_type &&
    food.provider_type !== 'nutritionix';
  const canLoadLocalUnits = !isOnline && missingUnits && !!food.id;

  const { data: details } = useQuery({
    ...foodDetailsV2Options(
      food.provider_type ?? '',
      food.provider_external_id ?? '',
      providerId
    ),
    enabled: enabled && canLoadProviderUnits,
  });
  const { data: localVariants } = useQuery({
    ...foodVariantsOptions(food.id ?? ''),
    enabled: enabled && canLoadLocalUnits,
  });

  if ((details?.variants?.length ?? 0) > 1) return details?.variants ?? [];
  if ((localVariants?.length ?? 0) > 1) return localVariants ?? [];
  return food.variants ?? [];
}
