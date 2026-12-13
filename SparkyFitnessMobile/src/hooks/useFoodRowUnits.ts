import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchFoodVariants } from '../services/api/foodsApi';
import { fetchExternalFoodDetails } from '../services/api/externalFoodSearchApi';
import { foodVariantsQueryKey } from './queryKeys';

/** What a units line reads from one serving, provider or local alike. */
export interface RowUnit {
  serving_size: number;
  serving_unit: string;
  serving_description?: string | null;
}

interface FoodRowUnitsParams {
  /** A food in the library; its units are read from its saved variants. */
  foodId?: string;
  /** An online result; its units are read from the provider's details. */
  providerType?: string | null;
  providerExternalId?: string | null;
  /** The provider row the result came from, needed for its details call. */
  providerId?: string;
  /** Units the list already sent, if any, so nothing is requested for them. */
  knownUnits?: readonly unknown[] | null;
  /** False hides the row or disables asking, so no request is spent. */
  enabled?: boolean;
}

const SETTLE_MS = 700;

/**
 * The units a food offers beside its reference serving (#3929). A search result
 * and the library list send only the reference serving, so the others are read
 * from the food's saved variants or from the provider's details. Both are
 * cached, and the request waits for the row to settle, so a list still being
 * typed or paged does not spend a request per row per keystroke.
 */
export function useFoodRowUnits({
  foodId,
  providerType,
  providerExternalId,
  providerId,
  knownUnits,
  enabled = true,
}: FoodRowUnitsParams): RowUnit[] | undefined {
  const missingUnits = (knownUnits?.length ?? 0) < 2;
  const canLoadLocal = !!foodId && missingUnits;
  const canLoadProvider =
    missingUnits &&
    !!providerType &&
    !!providerExternalId &&
    providerType !== 'nutritionix';

  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!enabled || (!canLoadLocal && !canLoadProvider)) return;
    const timer = setTimeout(() => setSettled(true), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [enabled, canLoadLocal, canLoadProvider]);

  const ask = enabled && settled;

  const local = useQuery({
    queryKey: foodVariantsQueryKey(foodId ?? ''),
    queryFn: () => fetchFoodVariants(foodId ?? ''),
    enabled: ask && canLoadLocal,
    staleTime: 1000 * 60 * 5,
  });
  const provider = useQuery({
    queryKey: [
      'externalFoodDetailsV2',
      providerType,
      providerExternalId,
      providerId,
    ],
    queryFn: () =>
      fetchExternalFoodDetails(
        providerType ?? '',
        providerExternalId ?? '',
        providerId
      ),
    enabled: ask && canLoadProvider,
    staleTime: 1000 * 60 * 5,
  });

  const providerUnits = provider.data?.variants;
  if (providerUnits && providerUnits.length > 1) return providerUnits;
  if (local.data && local.data.length > 1) return local.data;
  return undefined;
}
