import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchFoodVariants } from '../services/api/foodsApi';
import { foodVariantsQueryKey } from './queryKeys';

/** What a units line reads from one serving. */
export interface RowUnit {
  serving_size: number;
  serving_unit: string;
  serving_description?: string | null;
}

interface FoodRowUnitsParams {
  /** A food in the library; its units are read from its saved variants. */
  foodId?: string;
  /** False disables asking, so no request is spent. */
  enabled?: boolean;
}

const SETTLE_MS = 700;

/**
 * The other units a food in the library offers beside its reference serving
 * (#3929). A list sends only the reference serving, so the rest are read from
 * the food's saved variants, which are local and cached. The request waits for
 * the row to settle, so a list still being typed or paged does not spend a
 * request per row per keystroke. An online result uses the units its search
 * response carries: a provider details call per row would spend the server's
 * single shared product read on rows nobody opens.
 */
export function useFoodRowUnits({
  foodId,
  enabled = true,
}: FoodRowUnitsParams): RowUnit[] | undefined {
  const canLoadLocal = !!foodId;

  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!enabled || !canLoadLocal) return;
    const timer = setTimeout(() => setSettled(true), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [enabled, canLoadLocal]);

  const { data } = useQuery({
    queryKey: foodVariantsQueryKey(foodId ?? ''),
    queryFn: () => fetchFoodVariants(foodId ?? ''),
    enabled: enabled && settled && canLoadLocal,
    staleTime: 1000 * 60 * 5,
  });

  return data && data.length > 1 ? data : undefined;
}
