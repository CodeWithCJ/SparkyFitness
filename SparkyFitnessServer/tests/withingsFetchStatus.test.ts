import { vi, beforeEach, describe, expect, it } from 'vitest';
import axios from 'axios';
import { getClient } from '../db/poolManager.js';
import {
  fetchActivityData,
  fetchHeartData,
  fetchSleepSummaryData,
  fetchWorkoutsData,
} from '../integrations/withings/withingsService.js';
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

const FETCHES = [
  {
    name: 'fetchHeartData',
    context: 'heart',
    fetch: () => fetchHeartData('user-1', 0, 1),
    body: { series: [{ deviceid: 'd1' }], more: 0 },
  },
  {
    name: 'fetchSleepSummaryData',
    context: 'sleep summary',
    fetch: () => fetchSleepSummaryData('user-1', '2020-01-01', '2020-01-02'),
    body: { series: [{ id: 1 }], more: 0 },
  },
  {
    name: 'fetchActivityData',
    context: 'activity',
    fetch: () => fetchActivityData('user-1', '2020-01-01', '2020-01-02'),
    body: { activities: [{ date: '2020-01-01' }], more: 0 },
  },
  {
    name: 'fetchWorkoutsData',
    context: 'workouts',
    fetch: () => fetchWorkoutsData('user-1', '2020-01-01', '2020-01-02'),
    body: { series: [{ id: 1 }], more: 0 },
  },
];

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

describe.each(FETCHES)('$name', ({ context, fetch, body }) => {
  const failure = () =>
    fetch().then(
      () => undefined,
      (error: unknown) => error
    );

  it('rejects an HTTP 200 answer that carries a failed Withings status', async () => {
    answer({ status: 401, error: 'invalid_token', body: {} });

    await expect(fetch()).rejects.toThrow(
      `Withings ${context} request failed with status 401: invalid_token.`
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

  it('returns the items of a successful answer', async () => {
    answer({ status: 0, body });

    expect(await fetch()).toEqual(Object.values(body)[0]);
  });

  it('keeps a successful answer with no items as an empty result', async () => {
    answer({ status: 0, body: {} });

    expect(await fetch()).toEqual([]);
  });
});

describe('fetchSleepSummaryData paging', () => {
  it('rejects when a later page carries a failed status', async () => {
    vi.mocked(axios.post)
      .mockResolvedValueOnce({
        data: { status: 0, body: { series: [{ id: 1 }], more: 1, offset: 1 } },
      })
      .mockResolvedValueOnce({ data: { status: 601, body: {} } });

    await expect(
      fetchSleepSummaryData('user-1', '2020-01-01', '2020-01-02')
    ).rejects.toThrow('Withings sleep summary request failed with status 601');
  });
});
