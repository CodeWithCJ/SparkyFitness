import { useQuery } from '@tanstack/react-query';
import { LIVE_SHARE_POLL_INTERVAL_MS } from '@workspace/shared';
import { liveShareKeys } from '@/api/keys/liveShare';
import { viewLiveShare } from '@/api/LiveShare/liveShareApi';

/**
 * Follows a live location link until it ends. A failed request keeps the last
 * position on screen and is tried again at the next interval.
 */
export const useLiveShare = (token: string) =>
  useQuery({
    queryKey: liveShareKeys.view(token),
    queryFn: () => viewLiveShare(token),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: ({ state }) =>
      state.data === undefined || state.data?.status === 'live'
        ? LIVE_SHARE_POLL_INTERVAL_MS
        : false,
    refetchOnWindowFocus: ({ state }) =>
      state.data === undefined || state.data?.status === 'live',
  });
