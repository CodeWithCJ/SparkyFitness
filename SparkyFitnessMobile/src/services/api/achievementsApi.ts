import type {
  AchievementEvents,
  AchievementHistory,
  AchievementLeaderboard,
  AchievementLeaderboardPeriod,
  AchievementsOverview,
  AchievementsSeenBody,
} from '@workspace/shared';
import { accountGeneration } from '../../offline/accountGeneration';
import { cachedRead } from '../../offline/cachedRead';
import { getCacheRow, putCacheRows } from '../../offline/cacheStore';
import { CACHE_COLLECTIONS } from '../../offline/collections';
import { getOfflineDb } from '../../offline/db';
import { getActiveServerConfig } from '../storage';
import { apiFetch } from './apiClient';
import { ApiError } from './errors';

const SERVICE = 'Achievements API';
const BASE = '/api/v2/achievements';

const get = <T>(path: string, operation: string): Promise<T> =>
  apiFetch<T>({
    endpoint: `${BASE}${path}`,
    serviceName: SERVICE,
    operation,
  });

/** Read from the phone's own copy while the server is away. */
const saved = <T>(key: string, path: string, operation: string): Promise<T> =>
  cachedRead<T>(CACHE_COLLECTIONS.achievements, key, () =>
    get<T>(path, operation)
  );

/** A server from before the feature answers 404, which reads as off. */
export const fetchAchievementsStatus = (): Promise<{ enabled: boolean }> =>
  cachedRead(CACHE_COLLECTIONS.achievements, 'status', async () => {
    try {
      const status = await get<{ enabled: boolean }>('/status', 'fetch status');
      return { enabled: status?.enabled === true };
    } catch (error) {
      if (error instanceof ApiError && error.statusCode === 404) {
        return { enabled: false };
      }
      throw error;
    }
  });

export const fetchAchievements = () =>
  saved<AchievementsOverview>('overview', '', 'fetch achievements');

export const fetchAchievementHistory = (from: string, to: string) =>
  saved<AchievementHistory>(
    'history',
    `/history?${new URLSearchParams({ from, to })}`,
    'fetch XP history'
  );

export const fetchAchievementEvents = () =>
  saved<AchievementEvents>('events', '/events', 'fetch events');

/** Other people's names: shown live only, never kept on the phone. */
export const fetchAchievementLeaderboard = (
  period: AchievementLeaderboardPeriod
) =>
  get<AchievementLeaderboard>(
    `/leaderboard?${new URLSearchParams({ period })}`,
    'fetch leaderboard'
  );

export const markAchievementsSeen = (
  body: AchievementsSeenBody
): Promise<void> =>
  apiFetch<void>({
    endpoint: `${BASE}/seen`,
    method: 'POST',
    body,
    serviceName: SERVICE,
    operation: 'mark as seen',
  });

export const joinAchievementLeaderboard = (
  displayName: string
): Promise<void> =>
  apiFetch<void>({
    endpoint: `${BASE}/leaderboard/membership`,
    method: 'POST',
    body: { display_name: displayName },
    serviceName: SERVICE,
    operation: 'join leaderboard',
  });

/** The saved copy must not bring the membership back while offline. */
async function forgetSavedMembership(
  serverConfigId: string,
  account: number
): Promise<void> {
  // Another account on the same server shares the configuration.
  const stale = () => account !== accountGeneration();
  try {
    const db = await getOfflineDb();
    const collection = CACHE_COLLECTIONS.achievements;
    const row = await getCacheRow(db, serverConfigId, collection, 'overview');
    if (!row || stale()) return;
    await putCacheRows(db, serverConfigId, collection, [
      {
        key: 'overview',
        payload: {
          ...(row.payload as AchievementsOverview),
          leaderboard: { joined: false, display_name: null },
        },
      },
    ]);
  } catch {
    // Leaving succeeded; the saved copy is only a convenience.
  }
}

export const leaveAchievementLeaderboard = async (): Promise<void> => {
  // Taken before the request: the account on screen can change while it runs.
  const account = accountGeneration();
  const serverConfig = await getActiveServerConfig();
  if (!serverConfig || account !== accountGeneration())
    throw new Error('The account changed before leaving the leaderboard.');
  await apiFetch<void>({
    serverConfig,
    endpoint: `${BASE}/leaderboard/membership`,
    method: 'DELETE',
    serviceName: SERVICE,
    operation: 'leave leaderboard',
  });
  await forgetSavedMembership(serverConfig.id, account);
};
