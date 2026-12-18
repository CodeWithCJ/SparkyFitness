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
import withingsDataProcessor from '../integrations/withings/withingsDataProcessor.js';

const UID = 'user-1';
const fetches = withingsIntegrationService as unknown as Record<
  string,
  ReturnType<typeof vi.fn>
>;
const processors = withingsDataProcessor as unknown as Record<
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

describe('syncWithingsData sleep', () => {
  const STAGES = [{ startdate: 1000, enddate: 2000, state: 1 }];

  it('leaves stored sleep alone when the summary fetch fails', async () => {
    fetches.fetchSleepData.mockResolvedValue(STAGES);
    fetches.fetchSleepSummaryData.mockRejectedValue(
      new Error('Withings sleep summary request failed with status 601.')
    );
    fetches.fetchActivityData.mockResolvedValue([{ date: '2020-01-01' }]);

    const result = await syncWithingsData(UID, 'scheduled');

    expect(processors.processWithingsSleepData).not.toHaveBeenCalled();
    expect(processors.processWithingsMeasures).toHaveBeenCalled();
    expect(processors.processWithingsActivity).toHaveBeenCalled();
    expect(result.failedRequiredFetches).toEqual([]);
    expect(lastSyncUpdates()).toHaveLength(1);
  });

  it('still processes stages when the summary fetch returns no items', async () => {
    fetches.fetchSleepData.mockResolvedValue(STAGES);

    await syncWithingsData(UID, 'scheduled');

    expect(processors.processWithingsSleepData).toHaveBeenCalledWith(
      UID,
      UID,
      STAGES,
      [],
      'UTC'
    );
  });
});
