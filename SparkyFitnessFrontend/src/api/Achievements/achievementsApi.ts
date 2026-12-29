import { apiCall } from '@/api/api';
import type {
  AchievementEvents,
  AchievementHistory,
  AchievementLeaderboard,
  AchievementLeaderboardPeriod,
  AchievementsOverview,
  AchievementsSeenBody,
} from '@workspace/shared';

/**
 * `/api/v2/achievements`. Every route but `/status` is owner-only and answers
 * 403 while the admin switch is off. Failures show in place, so no call here
 * shows a toast of its own.
 */
const get = <T>(path: string, params?: Record<string, string>): Promise<T> =>
  apiCall(`/v2/achievements${path}`, {
    method: 'GET',
    params,
    suppressErrorToast: true,
  });

export const getAchievementsStatus = () => get<{ enabled: boolean }>('/status');
export const getAchievements = () => get<AchievementsOverview>('');
export const getAchievementHistory = (from: string, to: string) =>
  get<AchievementHistory>('/history', { from, to });
export const getAchievementEvents = () => get<AchievementEvents>('/events');
export const getAchievementLeaderboard = (
  period: AchievementLeaderboardPeriod
) => get<AchievementLeaderboard>('/leaderboard', { period });

export const markAchievementsSeen = (
  body: AchievementsSeenBody
): Promise<void> =>
  apiCall('/v2/achievements/seen', {
    method: 'POST',
    body,
    suppressErrorToast: true,
  });

export const joinAchievementLeaderboard = (
  displayName: string
): Promise<void> =>
  apiCall('/v2/achievements/leaderboard/membership', {
    method: 'POST',
    body: { display_name: displayName },
    suppressErrorToast: true,
  });

export const leaveAchievementLeaderboard = (): Promise<void> =>
  apiCall('/v2/achievements/leaderboard/membership', {
    method: 'DELETE',
    suppressErrorToast: true,
  });
