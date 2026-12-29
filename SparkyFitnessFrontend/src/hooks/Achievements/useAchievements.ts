import { useEffect } from 'react';
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import i18n from 'i18next';
import type {
  AchievementLeaderboardPeriod,
  AchievementsOverview,
} from '@workspace/shared';
import { HttpApiError } from '@/api/api';
import * as achievementsApi from '@/api/Achievements/achievementsApi';
import { achievementKeys } from '@/api/keys/achievements';
import { socialKeys } from '@/api/keys/social';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { useWebFeatures } from '@/hooks/Settings/useWebFeatures';
import { toast } from '@/hooks/use-toast';
import { startedOn } from '@/utils/queryOwner';

/** The server scores a change within a minute or so; an open page follows. */
const REFETCH_MS = 60 * 1000;

/** Whether the server has Achievements on, for the owner of the account. */
export const useAchievementsStatus = () => {
  const { isActingOnBehalf } = useActiveUser();
  return useQuery({
    queryKey: achievementKeys.status(),
    queryFn: achievementsApi.getAchievementsStatus,
    staleTime: 5 * 60 * 1000,
    enabled: !isActingOnBehalf,
  });
};

/**
 * Whether Achievements show for the person on screen: the admin switch and
 * their own feature switch are on, and it is their own account.
 */
export const useAchievementsAvailable = (): boolean => {
  const { isActingOnBehalf } = useActiveUser();
  const { isEnabled } = useWebFeatures();
  const status = useAchievementsStatus();
  return (
    !isActingOnBehalf &&
    isEnabled('achievements') &&
    status.data?.enabled === true
  );
};

export const useAchievementsOverview = (enabled = true) => {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: achievementKeys.overview(),
    queryFn: achievementsApi.getAchievements,
    refetchInterval: REFETCH_MS,
    enabled,
  });
  // An admin turned them off while this was on screen: ask again, which hides
  // the feature and stops the polling.
  const turnedOff =
    query.error instanceof HttpApiError &&
    query.error.code === 'ACHIEVEMENTS_DISABLED';
  useEffect(() => {
    if (turnedOff)
      void queryClient.invalidateQueries({
        queryKey: achievementKeys.status(),
      });
  }, [turnedOff, queryClient]);
  return query;
};

export const useAchievementHistory = (from: string, to: string) =>
  useQuery({
    queryKey: achievementKeys.history(from, to),
    queryFn: () => achievementsApi.getAchievementHistory(from, to),
    // Scoring runs after a diary change, so an open view asks again.
    refetchInterval: REFETCH_MS,
  });

export const useAchievementEvents = () =>
  useQuery({
    queryKey: achievementKeys.events(),
    queryFn: achievementsApi.getAchievementEvents,
    refetchInterval: REFETCH_MS,
  });

export const useAchievementLeaderboard = (
  period: AchievementLeaderboardPeriod
) =>
  useQuery({
    queryKey: achievementKeys.leaderboard(period),
    queryFn: () => achievementsApi.getAchievementLeaderboard(period),
    refetchInterval: REFETCH_MS,
  });

export const useMarkAchievementsSeen = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: achievementsApi.markAchievementsSeen,
    onMutate: () => startedOn(queryClient, achievementKeys.overview()),
    onSuccess: (_data, seen, account) => {
      if (!account?.isCurrent()) return;
      queryClient.setQueryData<AchievementsOverview>(
        achievementKeys.overview(),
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
    // Announced again next time; nothing the person has to act on.
    meta: { silentError: true },
  });
};

const refresh = (queryClient: QueryClient) =>
  queryClient.invalidateQueries({ queryKey: achievementKeys.scored() });

/** Social's join form is prefilled with the leaderboard handle. */
const refreshMembership = (queryClient: QueryClient) =>
  Promise.all([
    refresh(queryClient),
    queryClient.invalidateQueries({ queryKey: socialKeys.status() }),
  ]);

const leaderboardErrorText = (code: string | undefined) => {
  if (code === 'CHILD_ACCOUNT')
    return i18n.t(
      'achievements.leaderboard.childAccount',
      'A child account cannot join the leaderboard.'
    );
  if (code === 'HANDLE_TAKEN')
    return i18n.t(
      'achievements.leaderboard.handleTaken',
      'That handle is taken. Choose another.'
    );
  if (code === 'HANDLE_NOT_ALLOWED')
    return i18n.t(
      'achievements.leaderboard.handleNotAllowed',
      'This server does not allow that handle. Choose another.'
    );
  return i18n.t(
    'achievements.leaderboard.saveFailed',
    'Could not save this. Try again.'
  );
};

const toastLeaderboardError = (error: unknown) =>
  toast({
    title: i18n.t('common.error', 'Error'),
    description: leaderboardErrorText(
      error instanceof HttpApiError ? error.code : undefined
    ),
    variant: 'destructive',
  });

export const useJoinAchievementLeaderboard = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: achievementsApi.joinAchievementLeaderboard,
    onSuccess: () => refreshMembership(queryClient),
    onError: toastLeaderboardError,
    meta: { silentError: true },
  });
};

export const useLeaveAchievementLeaderboard = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: achievementsApi.leaveAchievementLeaderboard,
    onMutate: () => startedOn(queryClient, achievementKeys.overview()),
    onSuccess: (_data, _variables, account) => {
      if (!account?.isCurrent()) return;
      // Back to the Join form before anything refetches: the board refuses
      // people who have left.
      queryClient.setQueryData<AchievementsOverview>(
        achievementKeys.overview(),
        (old) =>
          old && {
            ...old,
            leaderboard: { ...old.leaderboard, joined: false, handle: null },
          }
      );
      queryClient.removeQueries({ queryKey: achievementKeys.leaderboards() });
      return refreshMembership(queryClient);
    },
    onError: toastLeaderboardError,
    meta: { silentError: true },
  });
};
