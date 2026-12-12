import { vi, beforeEach, describe, it, expect } from 'vitest';

const { queryMock, releaseMock } = vi.hoisted(() => ({
  queryMock: vi.fn().mockResolvedValue({ rows: [] }),
  releaseMock: vi.fn(),
}));

vi.mock('../integrations/withings/withingsService.js', () => ({
  default: {
    fetchMeasuresData: vi.fn(),
    fetchHeartData: vi.fn(),
    fetchSleepData: vi.fn(),
    fetchSleepSummaryData: vi.fn(),
    fetchWorkoutsData: vi.fn(),
    fetchActivityData: vi.fn(),
  },
}));
vi.mock('../integrations/withings/withingsDataProcessor.js', () => ({
  default: {
    processWithingsMeasures: vi.fn(),
    processWithingsHeartData: vi.fn(),
    processWithingsSleepData: vi.fn(),
    processWithingsWorkouts: vi.fn(),
    processWithingsActivity: vi.fn(),
  },
}));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn().mockResolvedValue('UTC'),
}));
vi.mock('../db/poolManager.js', () => ({
  getSystemClient: vi.fn().mockImplementation(async () => ({
    query: queryMock,
    release: releaseMock,
  })),
}));
vi.mock('../utils/diagnosticLogger.js', () => ({ loadRawBundle: vi.fn() }));
vi.mock('../utils/mockDataContext.js', () => ({
  setMockDataContext: vi.fn(),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

import { syncWithingsData } from '../services/withingsService.js';
import withingsIntegrationService from '../integrations/withings/withingsService.js';

const UID = 'user-1';
const fetches = withingsIntegrationService as unknown as Record<
  string,
  ReturnType<typeof vi.fn>
>;

const lastSyncUpdates = () =>
  queryMock.mock.calls.filter(([sql]) => String(sql).includes('last_sync_at'));

beforeEach(() => {
  vi.clearAllMocks();
  for (const fetch of Object.values(fetches)) fetch.mockResolvedValue([]);
});

describe('syncWithingsData last_sync_at', () => {
  it('moves last_sync_at when every required fetch succeeds', async () => {
    fetches.fetchHeartData.mockRejectedValue(new Error('heart unavailable'));

    const result = await syncWithingsData(UID, 'scheduled');

    expect(result.failedRequiredFetches).toEqual([]);
    expect(lastSyncUpdates()).toHaveLength(1);
  });

  it('leaves last_sync_at alone when the measures fetch fails', async () => {
    fetches.fetchMeasuresData.mockRejectedValue(new Error('status 500'));

    const result = await syncWithingsData(UID, 'scheduled');

    expect(result.failedRequiredFetches).toEqual(['raw_measures']);
    expect(lastSyncUpdates()).toHaveLength(0);
  });

  it('does not count a permission rejection as a failed fetch', async () => {
    fetches.fetchMeasuresData.mockRejectedValue(
      Object.assign(new Error('forbidden'), { response: { status: 403 } })
    );

    const result = await syncWithingsData(UID, 'scheduled');

    expect(result.failedRequiredFetches).toEqual([]);
    expect(lastSyncUpdates()).toHaveLength(1);
  });
});
