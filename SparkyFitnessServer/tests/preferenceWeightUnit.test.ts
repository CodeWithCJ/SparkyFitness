import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getClient } from '../db/poolManager.js';
import preferenceService from '../services/preferenceService.js';

vi.mock('../db/poolManager.js', () => ({ getClient: vi.fn() }));
const query =
  vi.fn<(sql: string, params: unknown[]) => Promise<{ rows: object[] }>>();

beforeEach(() => {
  vi.clearAllMocks();
  query.mockResolvedValue({ rows: [{ user_id: 'user-1' }] });
  vi.mocked(getClient).mockResolvedValue({
    query,
    release: vi.fn(),
  } as unknown as Awaited<ReturnType<typeof getClient>>);
});

const boundWeightUnit = () =>
  query.mock.calls[0]?.[1]?.find(
    (value) => value === 'kg' || value === 'lbs' || value === 'st_lbs'
  );

describe('weight unit preference (#4069)', () => {
  it.each(['kg', 'lbs', 'st_lbs'])('keeps %s as sent', async (unit) => {
    const data = { default_weight_unit: unit };
    await preferenceService.updateUserPreferences('user-1', 'user-1', data);
    expect(data.default_weight_unit).toBe(unit);
    expect(boundWeightUnit()).toBe(unit);
  });

  it.each([
    ['lb', 'lbs'],
    ['pounds', 'lbs'],
  ])('saves an unknown unit %s as %s', async (unit, saved) => {
    const data = { default_weight_unit: unit };
    await preferenceService.upsertUserPreferences('user-1', {
      user_id: 'user-1',
      ...data,
    });
    expect(boundWeightUnit()).toBe(saved);
  });

  it.each([1, null, true, { toString: null }])(
    'rejects %s with a 400',
    async (unit) => {
      await expect(
        preferenceService.updateUserPreferences('user-1', 'user-1', {
          default_weight_unit: unit,
        } as never)
      ).rejects.toMatchObject({ status: 400 });
      expect(query).not.toHaveBeenCalled();
    }
  );

  it('leaves an omitted unit alone', async () => {
    await expect(
      preferenceService.updateUserPreferences('user-1', 'user-1', {})
    ).resolves.toEqual({ user_id: 'user-1' });
  });
});
