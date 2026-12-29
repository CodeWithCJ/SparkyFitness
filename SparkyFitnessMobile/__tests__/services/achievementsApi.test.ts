import { leaveAchievementLeaderboard } from '../../src/services/api/achievementsApi';
import { apiFetch } from '../../src/services/api/apiClient';
import { bumpAccountGeneration } from '../../src/offline/accountGeneration';
import { getCacheRow, putCacheRows } from '../../src/offline/cacheStore';

jest.mock('../../src/services/api/apiClient', () => ({ apiFetch: jest.fn() }));
jest.mock('../../src/offline/cacheStore', () => ({
  getCacheRow: jest.fn(),
  putCacheRows: jest.fn(),
  clearAllCache: jest.fn(),
}));
jest.mock('../../src/offline/db', () => ({ getOfflineDb: jest.fn() }));
jest.mock('../../src/services/storage', () => ({
  getActiveServerConfigId: jest.fn(async () => 'server'),
}));

describe('leaveAchievementLeaderboard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getCacheRow).mockResolvedValue({
      payload: { leaderboard: { joined: true, display_name: 'A' } },
    } as unknown as Awaited<ReturnType<typeof getCacheRow>>);
  });

  it('updates the saved copy for the account that left', async () => {
    await leaveAchievementLeaderboard();
    expect(putCacheRows).toHaveBeenCalledTimes(1);
  });

  it('leaves the saved copy alone after an account switch on the same server', async () => {
    jest.mocked(apiFetch).mockImplementationOnce(async () => {
      bumpAccountGeneration();
    });
    await leaveAchievementLeaderboard();
    expect(putCacheRows).not.toHaveBeenCalled();
  });
});
