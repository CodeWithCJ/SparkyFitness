import { useQuery } from '@tanstack/react-query';
import { fetchUserAiConfigAllowed } from '../services/api/aiSettingsApi';
import { userAiConfigAllowedQueryKey } from './queryKeys';

export function useUserAiConfigAllowed(options?: {
  enabled?: boolean;
  staleTime?: number;
  /** Make a failed request an error instead of "not allowed". */
  throwOnFailure?: boolean;
}) {
  const {
    enabled = true,
    staleTime = 1000 * 60 * 5,
    throwOnFailure = false,
  } = options ?? {};
  return useQuery<boolean>({
    queryKey: userAiConfigAllowedQueryKey,
    queryFn: () => fetchUserAiConfigAllowed({ throwOnFailure }),
    staleTime,
    enabled,
  });
}
