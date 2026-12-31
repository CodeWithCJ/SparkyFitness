import { useQuery } from '@tanstack/react-query';
import { fetchActivityMap } from '@/api/Exercises/activityMapService';
import { exerciseEntryKeys } from '@/api/keys/exercises';

/** How soon to look again while the server is still adding old activities. */
const PENDING_REFETCH_MS = 10_000;

/** The person's own activity map. Do not use it while acting on behalf. */
export const useActivityMap = () =>
  useQuery({
    queryKey: exerciseEntryKeys.activityMap(),
    queryFn: fetchActivityMap,
    refetchInterval: (query) =>
      (query.state.data?.pendingCount ?? 0) > 0 ? PENDING_REFETCH_MS : false,
  });
