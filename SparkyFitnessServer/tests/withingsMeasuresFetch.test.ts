import { vi, beforeEach, describe, expect, it } from 'vitest';
import axios from 'axios';
import { getClient } from '../db/poolManager.js';
import { fetchMeasuresData } from '../integrations/withings/withingsService.js';
import { isPermissionRejection } from '../services/providerFetchResult.js';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../utils/diagnosticLogger.js', () => ({ logRawResponse: vi.fn() }));
vi.mock('../integrations/withings/withingsDataProcessor.js', () => ({
  default: {},
}));
vi.mock('axios', () => ({ default: { post: vi.fn() } }));
vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));
vi.mock('../security/encryption.js', () => ({
  ENCRYPTION_KEY: 'test-key',
  encrypt: vi.fn(),
  decrypt: vi.fn().mockResolvedValue('access-token'),
}));

const answer = (data: unknown) =>
  vi.mocked(axios.post).mockResolvedValue({ data });

const failure = () =>
  fetchMeasuresData('user-1', 0, 1).then(
    () => undefined,
    (error: unknown) => error
  );

beforeEach(() => {
  vi.mocked(axios.post).mockReset();
  vi.mocked(getClient).mockResolvedValue({
    query: vi.fn().mockResolvedValue({
      rows: [
        {
          external_user_id: 'withings-user',
          token_expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        },
      ],
    }),
    release: vi.fn(),
  } as unknown as Awaited<ReturnType<typeof getClient>>);
});

describe('fetchMeasuresData', () => {
  it('rejects an HTTP 200 answer that carries a failed Withings status', async () => {
    answer({ status: 401, error: 'invalid_token', body: {} });

    await expect(fetchMeasuresData('user-1', 0, 1)).rejects.toThrow(
      'Withings measures request failed with status 401: invalid_token.'
    );
  });

  it.each([214, 277, 2553, 2555])(
    'reports the "Unauthorized" status %i as a permission rejection',
    async (status) => {
      answer({ status, body: {} });

      const error = await failure();

      expect(error).toBeInstanceOf(Error);
      expect(isPermissionRejection(error)).toBe(true);
    }
  );

  it.each([401, 601, 2554])(
    'reports status %i as a failure, not a permission rejection',
    async (status) => {
      answer({ status, body: {} });

      const error = await failure();

      expect(error).toBeInstanceOf(Error);
      expect(isPermissionRejection(error)).toBe(false);
    }
  );

  it('returns the groups of a successful answer', async () => {
    answer({ status: 0, body: { measuregrps: [{ grpid: 1 }], more: 0 } });

    expect(await fetchMeasuresData('user-1', 0, 1)).toEqual([{ grpid: 1 }]);
  });

  it('keeps a successful answer with no measures as an empty result', async () => {
    answer({ status: 0, body: {} });

    expect(await fetchMeasuresData('user-1', 0, 1)).toEqual([]);
  });
});
