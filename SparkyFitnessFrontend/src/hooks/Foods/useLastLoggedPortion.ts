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
    // A temporary food (not yet saved) has no history, and its id is no uuid.
    enabled: enabled && Boolean(foodId) && !foodId?.startsWith('temp-'),
    // Re-read each time the dialog opens: the last entry changes as you log.
    staleTime: 0,
  });
