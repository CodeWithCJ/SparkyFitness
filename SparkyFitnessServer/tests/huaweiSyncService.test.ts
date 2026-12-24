import { beforeEach, describe, expect, it, vi } from 'vitest';
import huaweiService from '../services/huaweiService.js';
import huaweiProcessor from '../integrations/huawei/huaweiDataProcessor.js';
import * as fetches from '../integrations/huawei/huaweiFetch.js';
import { HuaweiApiError } from '../integrations/huawei/huaweiClient.js';
import { loadRawBundle } from '../utils/diagnosticLogger.js';

const query = vi.hoisted(() => vi.fn());

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../db/poolManager.js', () => ({
  getSystemClient: vi.fn(async () => ({ query, release: vi.fn() })),
}));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn(async () => 'UTC'),
}));
vi.mock('../utils/diagnosticLogger.js', () => ({
  logRawResponse: vi.fn(),
  loadRawBundle: vi.fn(),
}));
vi.mock('../integrations/huawei/huaweiService.js', () => ({
  default: {
    getCredentials: vi.fn(async () => ({ accessToken: 't', clientId: 'c' })),
    refreshAccessToken: vi.fn(),
  },
}));
vi.mock('../integrations/huawei/huaweiDataProcessor.js', () => ({
  default: {
    processDailyTotals: vi.fn(),
    processWorkouts: vi.fn(async () => ({ processed: 0, failed: 0 })),
  },
}));
vi.mock('../integrations/huawei/huaweiFetch.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchDailyGroups: vi.fn(),
  fetchActivityWindow: vi.fn(),
}));

const daily = vi.mocked(fetches.fetchDailyGroups);
const activity = vi.mocked(fetches.fetchActivityWindow);
const movedLastSync = () =>
  query.mock.calls.some(([sql]) =>
    String(sql).includes('last_sync_at = NOW()')
  );

beforeEach(() => {
  vi.clearAllMocks();
  daily.mockResolvedValue([]);
  activity.mockImplementation(async (_session, window) => ({
    ...window,
    records: [],
    deleted: [],
    complete: true,
  }));
});

describe('Huawei sync', () => {
  it('moves last_sync_at after a complete run', async () => {
    const result = await huaweiService.syncHuaweiData('user', 'scheduled');
    expect(result.failedRequiredFetches).toEqual([]);
    expect(movedLastSync()).toBe(true);
  });

  it('keeps going past a denied scope and still moves last_sync_at', async () => {
    daily.mockRejectedValueOnce(new HuaweiApiError('permission', 'denied'));
    const result = await huaweiService.syncHuaweiData('user');
    expect(daily).toHaveBeenCalledTimes(3);
    expect(result.failedRequiredFetches).toEqual([]);
    expect(movedLastSync()).toBe(true);
  });

  it('holds last_sync_at after a failed fetch', async () => {
    activity.mockRejectedValue(new HuaweiApiError('other', 'boom'));
    const result = await huaweiService.syncHuaweiData('user');
    expect(result.failedRequiredFetches).toContain('workouts');
    expect(movedLastSync()).toBe(false);
  });

  it('holds last_sync_at when workout pages were left unread', async () => {
    activity.mockImplementation(async (_session, window) => ({
      ...window,
      records: [],
      deleted: [],
      complete: false,
      truncated: true,
    }));
    const result = await huaweiService.syncHuaweiData('user');
    expect(result.failedRequiredFetches).toContain('workouts');
    expect(movedLastSync()).toBe(false);
  });

  it('stops when sharing is off in the Huawei Health app', async () => {
    daily.mockRejectedValue(new HuaweiApiError('privacy', 'sharing is off'));
    await expect(huaweiService.syncHuaweiData('user')).rejects.toThrow(
      'sharing is off'
    );
    expect(huaweiProcessor.processDailyTotals).not.toHaveBeenCalled();
  });

  it('replays a saved bundle without deleting or moving last_sync_at', async () => {
    vi.mocked(loadRawBundle).mockReturnValue({
      last_updated: '2026-01-01T00:00:00Z',
      responses: {
        raw_activity_records: { data: { activityRecord: [{ id: 'a' }] } },
      },
    });
    await huaweiService.syncHuaweiData('user', 'manual', null, null, 'local');
    const windows = vi.mocked(huaweiProcessor.processWorkouts).mock
      .calls[0]![2];
    expect(windows[0]!.complete).toBe(false);
    expect(daily).not.toHaveBeenCalled();
    expect(movedLastSync()).toBe(false);
  });
});
