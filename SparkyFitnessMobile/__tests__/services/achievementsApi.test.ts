import {
  joinAchievementLeaderboard,
  leaveAchievementLeaderboard,
  markAchievementsSeen,
} from '../../src/services/api/achievementsApi';
import { apiFetch } from '../../src/services/api/apiClient';
import { bumpAccountGeneration } from '../../src/offline/accountGeneration';
import { getCacheRow, putCacheRows } from '../../src/offline/cacheStore';
import {
  getActiveServerConfig,
  type ServerConfig,
} from '../../src/services/storage';

jest.mock('../../src/services/api/apiClient', () => ({ apiFetch: jest.fn() }));
jest.mock('../../src/offline/cacheStore', () => ({
  getCacheRow: jest.fn(),
  putCacheRows: jest.fn(),
  clearAllCache: jest.fn(),
}));
jest.mock('../../src/offline/db', () => ({ getOfflineDb: jest.fn() }));
jest.mock('../../src/services/storage', () => ({
  getActiveServerConfig: jest.fn(async () => ({ id: 'server' })),
}));

describe('leaveAchievementLeaderboard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getCacheRow).mockResolvedValue({
      payload: {
        leaderboard: { joined: true, handle: 'a_b', social_handle: null },
      },
    } as unknown as Awaited<ReturnType<typeof getCacheRow>>);
  });

  it('updates the saved copy for the account that left', async () => {
    await leaveAchievementLeaderboard();
    expect(apiFetch).toHaveBeenCalledWith(
      expect.objectContaining({ serverConfig: { id: 'server' } })
    );
    expect(putCacheRows).toHaveBeenCalledTimes(1);
  });

  it('keeps the Social handle in the saved copy', async () => {
    jest.mocked(getCacheRow).mockResolvedValue({
      payload: {
        leaderboard: { joined: true, handle: 'lee', social_handle: 'lee' },
      },
    } as unknown as Awaited<ReturnType<typeof getCacheRow>>);
    await leaveAchievementLeaderboard();
    const [row] = jest.mocked(putCacheRows).mock.calls[0]![3];
    expect(row!.payload).toEqual({
      leaderboard: { joined: false, handle: null, social_handle: 'lee' },
    });
  });

  it.each([
    ['join', () => joinAchievementLeaderboard('lee')],
    ['seen', () => markAchievementsSeen({ level: 2 })],
  ])('sends no %s when the account changes first', async (_name, send) => {
    jest.mocked(getActiveServerConfig).mockImplementationOnce(async () => {
      bumpAccountGeneration();
      return { id: 'server' } as ServerConfig;
    });
    await expect(send()).rejects.toThrow('account changed');
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('sends nothing when the account changes before the request', async () => {
    jest.mocked(getActiveServerConfig).mockImplementationOnce(async () => {
      bumpAccountGeneration();
      return { id: 'other' } as unknown as ServerConfig;
    });
    await expect(leaveAchievementLeaderboard()).rejects.toThrow();
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('leaves the saved copy alone after an account switch on the same server', async () => {
    jest.mocked(apiFetch).mockImplementationOnce(async () => {
      bumpAccountGeneration();
    });
    await leaveAchievementLeaderboard();
    expect(putCacheRows).not.toHaveBeenCalled();
  });
});
