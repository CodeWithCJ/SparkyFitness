import { renderHook } from '@testing-library/react-native';
import { useFoodLoggingPreferences } from '../../src/hooks/useFoodLoggingPreferences';
import { preferencesQueryKey } from '../../src/hooks/queryKeys';
import { createQueryWrapper, createTestQueryClient } from './queryTestUtils';

jest.mock('../../src/services/api/preferencesApi', () => ({
  fetchPreferences: jest.fn(() => new Promise(() => {})),
}));

const read = (preferences: Record<string, unknown> | undefined) => {
  const client = createTestQueryClient();
  if (preferences) client.setQueryData(preferencesQueryKey, preferences);
  return renderHook(() => useFoodLoggingPreferences(), {
    wrapper: createQueryWrapper(client),
  }).result.current;
};

describe('useFoodLoggingPreferences', () => {
  it('reads the stored defaults', () => {
    expect(
      read({
        default_food_quantity_mode: 'last_used',
        default_food_share_public: true,
        default_exercise_share_public: true,
      })
    ).toEqual({
      quantityMode: 'last_used',
      shareFoodsPublic: true,
      shareExercisesPublic: true,
      carbDisplayBasis: 'total',
      foodServingUnit: 'metric',
    });
  });

  it.each(['current', 'serving', 'last_used', 'blank'])(
    'accepts the %s quantity mode',
    (mode) => {
      expect(read({ default_food_quantity_mode: mode }).quantityMode).toBe(
        mode
      );
    }
  );

  it('falls back to the long-standing behaviour while the preferences load', () => {
    expect(read(undefined)).toEqual({
      quantityMode: 'current',
      shareFoodsPublic: false,
      shareExercisesPublic: false,
      carbDisplayBasis: 'total',
      foodServingUnit: 'metric',
    });
  });

  it('falls back for a server that predates the settings', () => {
    expect(read({ default_weight_unit: 'kg' })).toEqual({
      quantityMode: 'current',
      shareFoodsPublic: false,
      shareExercisesPublic: false,
      carbDisplayBasis: 'total',
      foodServingUnit: 'metric',
    });
  });

  it('reads a mode this app does not know as the default', () => {
    expect(
      read({ default_food_quantity_mode: 'from_the_future' }).quantityMode
    ).toBe('current');
  });

  it('shares only on an explicit true, never a truthy string', () => {
    expect(
      read({
        default_food_share_public: 'true',
        default_exercise_share_public: 1,
      })
    ).toMatchObject({ shareFoodsPublic: false, shareExercisesPublic: false });
  });
});
