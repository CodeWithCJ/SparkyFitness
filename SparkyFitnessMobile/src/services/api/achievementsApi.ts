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
    // One saved copy per range, so another range never answers for it.
    `history:${from}:${to}`,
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

/**
 * Sends to the account on screen when it was asked for. The configuration is
 * read first and checked, so a server switch in between sends nothing.
 */
async function sendAsCurrentAccount(request: {
  path: string;
  method: 'POST' | 'DELETE';
  body?: unknown;
  operation: string;
}): Promise<{ serverConfigId: string; account: number }> {
  const account = accountGeneration();
  const serverConfig = await getActiveServerConfig();
  if (!serverConfig || account !== accountGeneration())
    throw new Error(`The account changed before: ${request.operation}.`);
  await apiFetch<void>({
    serverConfig,
    endpoint: `${BASE}${request.path}`,
    method: request.method,
    ...(request.body !== undefined && { body: request.body }),
    serviceName: SERVICE,
    operation: request.operation,
  });
  return { serverConfigId: serverConfig.id, account };
}

export const markAchievementsSeen = async (
  body: AchievementsSeenBody
): Promise<void> => {
  await sendAsCurrentAccount({
    path: '/seen',
    method: 'POST',
    body,
    operation: 'mark as seen',
  });
};

export const joinAchievementLeaderboard = async (
  handle?: string
): Promise<void> => {
  await sendAsCurrentAccount({
    path: '/leaderboard/membership',
    method: 'POST',
    body: { handle },
    operation: 'join leaderboard',
  });
};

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
    const overview = row.payload as AchievementsOverview;
    await putCacheRows(db, serverConfigId, collection, [
      {
        key: 'overview',
        payload: {
          ...overview,
          leaderboard: {
            ...overview.leaderboard,
            joined: false,
            handle: null,
          },
        },
      },
    ]);
  } catch {
    // Leaving succeeded; the saved copy is only a convenience.
  }
}

export const leaveAchievementLeaderboard = async (): Promise<void> => {
  const { serverConfigId, account } = await sendAsCurrentAccount({
    path: '/leaderboard/membership',
    method: 'DELETE',
    operation: 'leave leaderboard',
  });
  await forgetSavedMembership(serverConfigId, account);
};
