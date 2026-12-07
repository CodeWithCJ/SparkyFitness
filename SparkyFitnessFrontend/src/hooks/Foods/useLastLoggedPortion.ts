import { useQuery } from '@tanstack/react-query';
import { getLastLoggedPortion } from '@/api/Foods/foodService';

/** What was last logged for a food, for the "last used" starting quantity. */
export const useLastLoggedPortion = (
  foodId: string | undefined,
  enabled: boolean
) =>
  useQuery({
    queryKey: ['food-entries', 'last-portion', foodId],
    queryFn: () => getLastLoggedPortion(foodId as string),
    enabled: enabled && Boolean(foodId),
    // Re-read each time the dialog opens: the last entry changes as you log.
    staleTime: 0,
  });
