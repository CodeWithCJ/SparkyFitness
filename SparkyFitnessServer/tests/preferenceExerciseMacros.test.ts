import { beforeEach, describe, expect, it, vi } from 'vitest';
import { userPreferencesMutatorSchema } from '@workspace/shared';
import preferenceService from '../services/preferenceService.js';
import preferenceRepository from '../models/preferenceRepository.js';

vi.mock('../models/preferenceRepository.js');

describe('exercise macro preference', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([true, false])(
    'preserves the boolean %s in the shared contract',
    (enabled) => {
      expect(
        userPreferencesMutatorSchema.parse({
          adjust_macros_with_exercise: enabled,
        })
      ).toHaveProperty('adjust_macros_with_exercise', enabled);
    }
  );

  it.each([null, 'false', 0, {}])(
    'rejects invalid value %j before persistence',
    async (value) => {
      const payload = { adjust_macros_with_exercise: value } as never;
      await expect(
        preferenceService.updateUserPreferences('user-1', 'user-1', payload)
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        preferenceService.upsertUserPreferences('user-1', payload)
      ).rejects.toMatchObject({ status: 400 });
      expect(preferenceRepository.updateUserPreferences).not.toHaveBeenCalled();
      expect(preferenceRepository.upsertUserPreferences).not.toHaveBeenCalled();
    }
  );

  it.each([
    { exercise_macro_split_mode: 'custm' },
    { exercise_macro_split: [30, 30, 30] },
    { exercise_macro_split: [50, 50] },
  ])('rejects the split payload %j', async (value) => {
    const payload = value as never;
    await expect(
      preferenceService.updateUserPreferences('user-1', 'user-1', payload)
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      preferenceService.upsertUserPreferences('user-1', payload)
    ).rejects.toMatchObject({ status: 400 });
    expect(preferenceRepository.updateUserPreferences).not.toHaveBeenCalled();
  });

  it.each([
    { breastfeeding_mode: 'yes' },
    { breastfeeding_kcal_override: 1501 },
    { breastfeeding_baby_birth_date: '2999-01-01', timezone: 'UTC' },
    { breastfeeding_baby_birth_date: '2001-01-01', timezone: 'UTC' },
  ])('rejects the breastfeeding payload %j', async (value) => {
    await expect(
      preferenceService.updateUserPreferences(
        'user-1',
        'user-1',
        value as never
      )
    ).rejects.toMatchObject({ status: 400 });
    expect(preferenceRepository.updateUserPreferences).not.toHaveBeenCalled();
  });
});
