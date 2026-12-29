import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getClient } from '../db/poolManager.js';
import preferenceRepository from '../models/preferenceRepository.js';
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

describe('cycling threshold power preference', () => {
  it('binds the value and a "was sent" flag in both statements', async () => {
    await preferenceRepository.updateUserPreferences('user-1', {
      cycling_ftp_watts: 243,
    });
    await preferenceRepository.upsertUserPreferences({
      user_id: 'user-1',
      cycling_ftp_watts: 243,
    });
    const [[updateSql, updateParams], [upsertSql, upsertParams]] =
      query.mock.calls;
    for (const [sql, params] of [
      [updateSql, updateParams],
      [upsertSql, upsertParams],
    ] as const) {
      expect(sql).toContain('cycling_ftp_watts = CASE WHEN $90');
      expect(params[88]).toBe(243);
      expect(params[89]).toBe(true);
      // Running critical power is a different number and stays untouched.
      expect(params[87]).toBe(false);
    }
    expect(upsertSql).toContain('$89::integer,');
  });

  it('can clear the value with null, and leaves it alone when omitted', async () => {
    await preferenceRepository.updateUserPreferences('user-1', {
      cycling_ftp_watts: null,
    });
    await preferenceRepository.updateUserPreferences('user-1', {});
    const [[, cleared], [, omitted]] = query.mock.calls;
    expect(cleared[88]).toBeNull();
    expect(cleared[89]).toBe(true);
    expect(omitted[89]).toBe(false);
  });

  it.each([49, 601, 243.5])('rejects %s watts', async (watts) => {
    await expect(
      preferenceService.updateUserPreferences('user-1', 'user-1', {
        cycling_ftp_watts: watts,
      })
    ).rejects.toMatchObject({ status: 400 });
    expect(query).not.toHaveBeenCalled();
  });
});
