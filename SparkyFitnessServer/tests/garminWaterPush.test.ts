import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../models/garminWaterPushRepository.js', () => ({
  getWaterDaysToPush: vi.fn(),
  upsertPushes: vi.fn(),
  getPushSetting: vi.fn(),
  setPushSetting: vi.fn(),
  getPushSummary: vi.fn(),
  getUsersWithPushEnabled: vi.fn(),
  getSentWaterByDays: vi.fn(),
  deleteGarminWaterForDays: vi.fn(),
  clearPushes: vi.fn(),
}));
vi.mock('../integrations/garminconnect/garminConnectService.js', () => ({
  default: { pushWaterChanges: vi.fn() },
}));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn(async () => 'UTC'),
}));
vi.mock('../services/providerSyncClaim.js', () => ({
  startProviderSync: vi.fn(),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../utils/shutdownHooks.js', () => ({
  isShuttingDown: vi.fn(() => false),
}));

import * as repo from '../models/garminWaterPushRepository.js';
import garminConnectService from '../integrations/garminconnect/garminConnectService.js';
import { startProviderSync } from '../services/providerSyncClaim.js';
import { isShuttingDown } from '../utils/shutdownHooks.js';
import {
  GarminWaterPushError,
  pushWater,
  runScheduledWaterPush,
  subtractPushedWater,
} from '../integrations/garminconnect/garminWaterPush.js';

beforeEach(() => {
  vi.resetAllMocks();
});

describe('pushWater', () => {
  beforeEach(() => {
    vi.mocked(repo.getPushSetting).mockResolvedValue(true);
  });

  it('sends nothing while the setting is off', async () => {
    vi.mocked(repo.getPushSetting).mockResolvedValue(false);
    expect(await pushWater('u1', '2026-12-05')).toEqual({ sent: 0 });
    expect(repo.getWaterDaysToPush).not.toHaveBeenCalled();
  });

  it('asks for the three days ending on the given day and calls Garmin only for changes', async () => {
    vi.mocked(repo.getWaterDaysToPush).mockResolvedValue([]);
    await pushWater('u1', '2026-12-05');
    expect(repo.getWaterDaysToPush).toHaveBeenCalledWith(
      'u1',
      '2026-12-03',
      '2026-12-05'
    );
    expect(garminConnectService.pushWaterChanges).not.toHaveBeenCalled();
  });

  it('sends the difference from what was sent, a deleted drink as a negative change', async () => {
    vi.mocked(repo.getWaterDaysToPush).mockResolvedValue([
      { entry_date: '2026-12-04', water_ml: 1500, sent_ml: 1000 },
      { entry_date: '2026-12-05', water_ml: 250, sent_ml: 500 },
    ]);
    vi.mocked(garminConnectService.pushWaterChanges).mockResolvedValue({
      results: [
        { date: '2026-12-04', status: 'sent', change_ml: 500 },
        { date: '2026-12-05', status: 'sent', change_ml: -250 },
      ],
      error: null,
    });
    expect(await pushWater('u1', '2026-12-05')).toEqual({ sent: 2 });
    expect(garminConnectService.pushWaterChanges).toHaveBeenCalledWith('u1', [
      { date: '2026-12-04', change_ml: 500 },
      { date: '2026-12-05', change_ml: -250 },
    ]);
    expect(repo.upsertPushes).toHaveBeenCalledWith('u1', [
      { entry_date: '2026-12-04', water_ml: 1500 },
      { entry_date: '2026-12-05', water_ml: 250 },
    ]);
  });

  it('records the days Garmin took before reporting the day it refused', async () => {
    vi.mocked(repo.getWaterDaysToPush).mockResolvedValue([
      { entry_date: '2026-12-04', water_ml: 500, sent_ml: 0 },
      { entry_date: '2026-12-05', water_ml: 750, sent_ml: 0 },
    ]);
    vi.mocked(garminConnectService.pushWaterChanges).mockResolvedValue({
      results: [{ date: '2026-12-04', status: 'sent', change_ml: 500 }],
      error: 'Garmin refused the water for 2026-12-05',
    });
    await expect(pushWater('u1', '2026-12-05')).rejects.toBeInstanceOf(
      GarminWaterPushError
    );
    expect(repo.upsertPushes).toHaveBeenCalledWith('u1', [
      { entry_date: '2026-12-04', water_ml: 500 },
    ]);
  });

  it('records only the part Garmin took of a split change', async () => {
    vi.mocked(repo.getWaterDaysToPush).mockResolvedValue([
      { entry_date: '2026-12-04', water_ml: 12500, sent_ml: 0 },
    ]);
    vi.mocked(garminConnectService.pushWaterChanges).mockResolvedValue({
      results: [{ date: '2026-12-04', status: 'partial', change_ml: 10000 }],
      error: 'Garmin refused part of the water for 2026-12-04',
    });
    await expect(pushWater('u1', '2026-12-04')).rejects.toBeInstanceOf(
      GarminWaterPushError
    );
    expect(repo.upsertPushes).toHaveBeenCalledWith('u1', [
      { entry_date: '2026-12-04', water_ml: 10000 },
    ]);
  });

  it('records nothing when the Garmin service could not be reached', async () => {
    vi.mocked(repo.getWaterDaysToPush).mockResolvedValue([
      { entry_date: '2026-12-05', water_ml: 500, sent_ml: 0 },
    ]);
    vi.mocked(garminConnectService.pushWaterChanges).mockRejectedValue(
      new Error('down')
    );
    await expect(pushWater('u1', '2026-12-05')).rejects.toThrow('down');
    expect(repo.upsertPushes).not.toHaveBeenCalled();
  });
});

describe('subtractPushedWater', () => {
  it('passes the totals through when nothing was sent', async () => {
    vi.mocked(repo.getSentWaterByDays).mockResolvedValue(new Map());
    const hydration = [{ date: '2026-12-05', hydration: 800 }];
    expect(await subtractPushedWater('u1', hydration)).toBe(hydration);
    expect(repo.deleteGarminWaterForDays).not.toHaveBeenCalled();
  });

  it("keeps only Garmin's own water, and clears days that hold nothing else", async () => {
    vi.mocked(repo.getSentWaterByDays).mockResolvedValue(
      new Map([
        ['2026-12-04', 500],
        ['2026-12-05', 500],
      ])
    );
    const result = await subtractPushedWater('u1', [
      { date: '2026-12-03', hydration: 400 },
      { date: '2026-12-04', hydration: 800 },
      { date: '2026-12-05', hydration: 500 },
    ]);
    expect(repo.getSentWaterByDays).toHaveBeenCalledWith('u1', [
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
    ]);
    expect(result).toEqual([
      { date: '2026-12-03', hydration: 400 },
      { date: '2026-12-04', hydration: 300 },
    ]);
    expect(repo.deleteGarminWaterForDays).toHaveBeenCalledWith('u1', [
      '2026-12-05',
    ]);
  });

  it('leaves an empty or missing list alone', async () => {
    expect(await subtractPushedWater('u1', undefined)).toBeUndefined();
    expect(await subtractPushedWater('u1', [])).toEqual([]);
    expect(repo.getSentWaterByDays).not.toHaveBeenCalled();
  });
});

describe('runScheduledWaterPush', () => {
  it('claims and sends only for users with a changed day', async () => {
    vi.mocked(repo.getUsersWithPushEnabled).mockResolvedValue([
      { user_id: 'quiet', provider_id: 'p1' },
      { user_id: 'busy', provider_id: 'p2' },
    ]);
    vi.mocked(repo.getWaterDaysToPush).mockImplementation(async (userId) =>
      userId === 'busy'
        ? [{ entry_date: '2026-12-05', water_ml: 500, sent_ml: 0 }]
        : []
    );
    vi.mocked(startProviderSync).mockResolvedValue({
      running: Promise.resolve(undefined),
    });
    await runScheduledWaterPush();
    expect(startProviderSync).toHaveBeenCalledTimes(1);
    expect(startProviderSync).toHaveBeenCalledWith(
      { userId: 'busy', providerId: 'p2' },
      expect.any(Function)
    );
  });

  it('starts no push when shutdown begins while the day check is pending', async () => {
    vi.mocked(repo.getUsersWithPushEnabled).mockResolvedValue([
      { user_id: 'busy', provider_id: 'p2' },
    ]);
    vi.mocked(repo.getWaterDaysToPush).mockImplementation(async () => {
      vi.mocked(isShuttingDown).mockReturnValue(true);
      return [{ entry_date: '2026-12-05', water_ml: 500, sent_ml: 0 }];
    });
    await runScheduledWaterPush();
    expect(startProviderSync).not.toHaveBeenCalled();
  });

  it('never throws when the user list cannot be read', async () => {
    vi.mocked(repo.getUsersWithPushEnabled).mockRejectedValue(new Error('db'));
    await expect(runScheduledWaterPush()).resolves.toBeUndefined();
  });
});
