import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import Toast from 'react-native-toast-message';
import type {
  AchievementLeaderboardPeriod,
  AchievementsOverview,
  AchievementsSeenBody,
} from '@workspace/shared';
import * as achievementsApi from '../services/api/achievementsApi';
import { ApiError } from '../services/api/errors';
import { startedOn } from './queryOwner';
import { useMobileFeatures } from './useMobileFeatures';
import { socialQueryKeys } from './useSocial';

/** The server scores a change within a minute or so; what is on screen follows. */
const REFETCH_MS = 60_000;

export const achievementsQueryKeyRoot = ['achievements'] as const;
export const achievementsOverviewQueryKey = [
  ...achievementsQueryKeyRoot,
  'overview',
] as const;

/** Whether the server has Achievements on, whatever the app's own switch says. */
export const useAchievementsServerStatus = (enabled = true) =>
  useQuery({
    queryKey: [...achievementsQueryKeyRoot, 'status'],
    queryFn: achievementsApi.fetchAchievementsStatus,
    staleTime: 5 * REFETCH_MS,
    enabled,
  });

/**
 * Whether Achievements show: the server has them on, and so has the app's own
 * switch (Settings → Features). Nothing is read while the switch is off.
 */
export function useAchievementsStatus() {
  const isOn = useMobileFeatures().isEnabled('achievements');
  const query = useAchievementsServerStatus(isOn);
  return {
    isOn,
    isAvailable: isOn && query.data?.enabled === true,
    isLoading: isOn && query.isLoading,
    isError: query.isError,
    refetch: query.refetch,
  };
}

/** `poll` is for a screen or card showing it. */
export const useAchievements = ({
  enabled = true,
  poll = false,
}: { enabled?: boolean; poll?: boolean } = {}) => {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: achievementsOverviewQueryKey,
    queryFn: achievementsApi.fetchAchievements,
    refetchInterval: poll ? REFETCH_MS : false,
    enabled,
  });
  // An admin turned them off while this was on screen: ask again, which hides
  // the feature and stops the polling.
  const turnedOff =
    query.error instanceof ApiError &&
    query.error.body?.includes('ACHIEVEMENTS_DISABLED') === true;
  useEffect(() => {
    if (turnedOff)
      void queryClient.invalidateQueries({
        queryKey: [...achievementsQueryKeyRoot, 'status'],
      });
  }, [turnedOff, queryClient]);
  return query;
};

export const useAchievementHistory = (from: string, to: string) =>
  useQuery({
    queryKey: [...achievementsQueryKeyRoot, 'history', from, to],
    queryFn: () => achievementsApi.fetchAchievementHistory(from, to),
    // Scoring runs after a diary change, so an open view asks again.
    refetchInterval: REFETCH_MS,
    staleTime: REFETCH_MS,
  });

export const useAchievementEvents = () =>
  useQuery({
    queryKey: [...achievementsQueryKeyRoot, 'events'],
    queryFn: achievementsApi.fetchAchievementEvents,
    refetchInterval: REFETCH_MS,
    staleTime: REFETCH_MS,
  });

export const useAchievementLeaderboard = (
  period: AchievementLeaderboardPeriod
) =>
  useQuery({
    queryKey: [...achievementsQueryKeyRoot, 'leaderboard', period],
    queryFn: () => achievementsApi.fetchAchievementLeaderboard(period),
    staleTime: 0,
    refetchInterval: REFETCH_MS,
  });

/** A failure is left alone: the same news is told again next time. */
export function useMarkAchievementsSeen() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: AchievementsSeenBody) =>
      achievementsApi.markAchievementsSeen(body),
    onMutate: () => startedOn(queryClient, achievementsOverviewQueryKey),
    onSuccess: (_data, seen, account) => {
      if (!account?.isCurrent()) return;
      queryClient.setQueryData<AchievementsOverview>(
        achievementsOverviewQueryKey,
        (old) =>
          old && {
            ...old,
            last_seen_level: Math.max(old.last_seen_level, seen.level ?? 1),
            badges: old.badges.map((b) =>
              seen.badges?.some((s) => s.badge === b.badge && s.tier === b.tier)
                ? { ...b, seen: true }
                : b
            ),
          }
      );
    },
  });
}

const refresh = (queryClient: QueryClient) =>
  queryClient.invalidateQueries({ queryKey: achievementsQueryKeyRoot });

/** Social's join form is prefilled with the leaderboard handle. */
const refreshMembership = (queryClient: QueryClient) =>
  Promise.all([
    refresh(queryClient),
    queryClient.invalidateQueries({ queryKey: socialQueryKeys.status }),
  ]);

function useLeaderboardError() {
  const { t } = useTranslation();
  const text = (body: string) => {
    if (body.includes('CHILD_ACCOUNT'))
      return t('achievements.leaderboard.childAccount', {
        defaultValue: 'A child account cannot join the leaderboard.',
      });
    if (body.includes('HANDLE_TAKEN'))
      return t('achievements.leaderboard.handleTaken', {
        defaultValue: 'That handle is taken. Choose another.',
      });
    if (body.includes('HANDLE_NOT_ALLOWED'))
      return t('achievements.leaderboard.handleNotAllowed', {
        defaultValue: 'This server does not allow that handle. Choose another.',
      });
    return t('achievements.leaderboard.saveFailed', {
      defaultValue: 'Could not save this. Try again.',
    });
  };
  return (error: unknown) =>
    Toast.show({
      type: 'error',
      text1: text(error instanceof ApiError ? (error.body ?? '') : ''),
    });
}

export function useJoinAchievementLeaderboard() {
  const queryClient = useQueryClient();
  const onError = useLeaderboardError();
  return useMutation({
    mutationFn: (handle: string | undefined) =>
      achievementsApi.joinAchievementLeaderboard(handle),
    onSuccess: () => refreshMembership(queryClient),
    onError,
  });
}

export function useLeaveAchievementLeaderboard() {
  const queryClient = useQueryClient();
  const onError = useLeaderboardError();
  return useMutation({
    mutationFn: () => achievementsApi.leaveAchievementLeaderboard(),
    onMutate: () => startedOn(queryClient, achievementsOverviewQueryKey),
    onSuccess: (_data, _variables, account) => {
      if (!account?.isCurrent()) return;
      // Back to the Join form before anything refetches: the board refuses
      // people who have left.
      queryClient.setQueryData<AchievementsOverview>(
        achievementsOverviewQueryKey,
        (old) =>
          old && {
            ...old,
            leaderboard: { ...old.leaderboard, joined: false, handle: null },
          }
      );
      queryClient.removeQueries({
        queryKey: [...achievementsQueryKeyRoot, 'leaderboard'],
      });
      return refreshMembership(queryClient);
    },
    onError,
  });
}
