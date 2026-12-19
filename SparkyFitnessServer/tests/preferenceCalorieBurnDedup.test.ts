import { beforeEach, describe, expect, it, vi } from 'vitest';
import preferenceService from '../services/preferenceService.js';
import preferenceRepository from '../models/preferenceRepository.js';
import { CALORIE_BURN_DEDUP_MODES } from '@workspace/shared';
import type { UserPreferencesMutator } from '@workspace/shared';

vi.mock('../models/preferenceRepository.js');

describe('calorie burn deduplication preference validation (#2613)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(preferenceRepository.updateUserPreferences).mockResolvedValue({
      user_id: 'user-1',
      calorie_burn_dedup_mode: 'off',
    });
    vi.mocked(preferenceRepository.upsertUserPreferences).mockResolvedValue({
      user_id: 'user-1',
      calorie_burn_dedup_mode: 'off',
    });
  });

  it.each(CALORIE_BURN_DEDUP_MODES)('accepts %s', async (mode) => {
    await expect(
      preferenceService.updateUserPreferences('user-1', 'user-1', {
        calorie_burn_dedup_mode: mode,
      })
    ).resolves.toMatchObject({ user_id: 'user-1' });
    expect(preferenceRepository.updateUserPreferences).toHaveBeenCalledWith(
      'user-1',
      { calorie_burn_dedup_mode: mode }
    );
  });

  it('rejects an unsupported mode on update and upsert', async () => {
    const unsupported = {
      calorie_burn_dedup_mode: 'prefer_everything',
    } as unknown as UserPreferencesMutator;
    await expect(
      preferenceService.updateUserPreferences('user-1', 'user-1', unsupported)
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      preferenceService.upsertUserPreferences('user-1', {
        user_id: 'user-1',
        ...unsupported,
      })
    ).rejects.toMatchObject({ status: 400 });
  });

  it('defaults to off when preferences have no stored value', async () => {
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      user_id: 'user-1',
    });
    await expect(
      preferenceService.getUserPreferences('user-1', 'user-1')
    ).resolves.toMatchObject({ calorie_burn_dedup_mode: 'off' });
  });
});
