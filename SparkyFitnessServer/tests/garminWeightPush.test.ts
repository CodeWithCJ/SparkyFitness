import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../models/garminWeightPushRepository.js', () => ({
  getWeighInsToPush: vi.fn(),
  upsertPushes: vi.fn(),
  getPushSetting: vi.fn(),
  setPushSetting: vi.fn(),
  getPushSummary: vi.fn(),
  getUsersWithPushEnabled: vi.fn(),
}));
vi.mock('../integrations/garminconnect/garminConnectService.js', () => ({
  default: { pushWeighIns: vi.fn() },
}));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn(async () => 'UTC'),
}));
vi.mock('../services/providerSyncClaim.js', () => ({
  startProviderSync: vi.fn(),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

import * as repo from '../models/garminWeightPushRepository.js';
import garminConnectService from '../integrations/garminconnect/garminConnectService.js';
import { startProviderSync } from '../services/providerSyncClaim.js';
import {
  pushWeight,
  runNightlyWeightPush,
} from '../integrations/garminconnect/garminWeightPush.js';

const weighIn = (entry_date: string, weight_kg = 80) => ({
  entry_date,
  weight_kg,
  body_fat_percentage: null,
});

beforeEach(() => {
  vi.resetAllMocks();
});

describe('pushWeight', () => {
  beforeEach(() => {
    vi.mocked(repo.getPushSetting).mockResolvedValue(true);
  });

  it('sends nothing while the setting is off', async () => {
    vi.mocked(repo.getPushSetting).mockResolvedValue(false);
    const result = await pushWeight('u1', '2026-12-05');
    expect(result).toEqual({ sent: 0, alreadyOnGarmin: 0 });
    expect(repo.getWeighInsToPush).not.toHaveBeenCalled();
  });

  it('asks for the three days ending on the given day', async () => {
    vi.mocked(repo.getWeighInsToPush).mockResolvedValue([]);
    await pushWeight('u1', '2026-12-05');
    expect(repo.getWeighInsToPush).toHaveBeenCalledWith(
      'u1',
      '2026-12-03',
      '2026-12-05'
    );
    expect(garminConnectService.pushWeighIns).not.toHaveBeenCalled();
  });

  it('sends the weigh-ins, logs the answered days and counts echoes', async () => {
    vi.mocked(repo.getWeighInsToPush).mockResolvedValue([
      weighIn('2026-12-04'),
      weighIn('2026-12-05'),
    ]);
    vi.mocked(garminConnectService.pushWeighIns).mockResolvedValue([
      { date: '2026-12-04', status: 'sent' },
      { date: '2026-12-05', status: 'already_on_garmin' },
    ]);
    const result = await pushWeight('u1', '2026-12-05');
    expect(result).toEqual({ sent: 1, alreadyOnGarmin: 1 });
    expect(repo.upsertPushes).toHaveBeenCalledWith('u1', [
      weighIn('2026-12-04'),
      weighIn('2026-12-05'),
    ]);
  });

  it('does not log a day Garmin gave no answer for', async () => {
    vi.mocked(repo.getWeighInsToPush).mockResolvedValue([
      weighIn('2026-12-04'),
      weighIn('2026-12-05'),
    ]);
    vi.mocked(garminConnectService.pushWeighIns).mockResolvedValue([
      { date: '2026-12-04', status: 'sent' },
    ]);
    await pushWeight('u1', '2026-12-05');
    expect(repo.upsertPushes).toHaveBeenCalledWith('u1', [
      weighIn('2026-12-04'),
    ]);
  });

  it('logs nothing when Garmin rejects the push', async () => {
    vi.mocked(repo.getWeighInsToPush).mockResolvedValue([
      weighIn('2026-12-05'),
    ]);
    vi.mocked(garminConnectService.pushWeighIns).mockRejectedValue(
      new Error('503')
    );
    await expect(pushWeight('u1', '2026-12-05')).rejects.toThrow('503');
    expect(repo.upsertPushes).not.toHaveBeenCalled();
  });
});

describe('runNightlyWeightPush', () => {
  it('skips a user who turned it off since the list was read', async () => {
    vi.mocked(repo.getUsersWithPushEnabled).mockResolvedValue([
      { user_id: 'u1', provider_id: 'p1' },
    ]);
    vi.mocked(repo.getPushSetting).mockResolvedValue(false);
    vi.mocked(startProviderSync).mockImplementation(async (_t, sync) => ({
      running: Promise.resolve(await sync()),
    }));
    await runNightlyWeightPush();
    expect(repo.getWeighInsToPush).not.toHaveBeenCalled();
  });

  it('never throws when the user list cannot be read', async () => {
    vi.mocked(repo.getUsersWithPushEnabled).mockRejectedValue(new Error('db'));
    await expect(runNightlyWeightPush()).resolves.toBeUndefined();
  });
});
