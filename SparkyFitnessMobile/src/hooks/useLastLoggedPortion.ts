import { useQuery } from '@tanstack/react-query';
import { fetchLastLoggedPortion } from '../services/api/foodEntriesApi';
import { isPendingFoodId } from '../offline/foodCreateHandOver';
import { lastLoggedPortionQueryKey } from './queryKeys';

/**
 * What the person last logged for a food, for the "last used" starting
 * quantity (#3929). Read each time a food is opened, since the last entry
 * changes as they log. A food still waiting on the phone has no history on the
 * server, and a failed read only leaves the normal starting quantity.
 */
export function useLastLoggedPortion(
  foodId: string | undefined,
  enabled: boolean
) {
  return useQuery({
    queryKey: lastLoggedPortionQueryKey(foodId ?? ''),
    queryFn: () => fetchLastLoggedPortion(foodId!),
    enabled: enabled && !!foodId && !isPendingFoodId(foodId),
    staleTime: 0,
    retry: false,
  });
}
