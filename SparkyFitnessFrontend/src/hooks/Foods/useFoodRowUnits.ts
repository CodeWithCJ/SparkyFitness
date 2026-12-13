import { useQuery } from '@tanstack/react-query';
import type { Food, FoodVariant } from '@/types/food';
import { foodVariantsOptions } from './useFoodVariants';

interface FoodRowUnitsParams {
  food: Food;
  /** True for an online provider result, false for a food or meal in the library. */
  isOnline: boolean;
  /**
   * False until the row has settled, so a list still being typed or paged
   * does not spend a request per row per keystroke.
   */
  enabled: boolean;
}

/**
 * The units a food row offers. A library food is read from its saved variants,
 * which are local and cached. An online result keeps only the units its search
 * response carries: a details call per row would spend the instance's single
 * Open Food Facts product read on rows nobody opens, and that permit is shared
 * with every barcode scan and food detail on the server.
 */
export function useFoodRowUnits({
  food,
  isOnline,
  enabled,
}: FoodRowUnitsParams): FoodVariant[] {
  const missingUnits = (food.variants?.length ?? 0) < 2;
  const canLoadLocalUnits = !isOnline && missingUnits && !!food.id;

  const { data: localVariants } = useQuery({
    ...foodVariantsOptions(food.id ?? ''),
    enabled: enabled && canLoadLocalUnits,
  });

  if ((localVariants?.length ?? 0) > 1) return localVariants ?? [];
  return food.variants ?? [];
}
