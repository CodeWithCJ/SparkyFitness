import {
  syncHealthData,
  initHealthConnect,
  enrichExerciseSessions,
} from '../../src/services/healthConnectService.ios';

import {
  isHealthDataAvailable,
  queryStatisticsCollectionForQuantity,
  queryQuantitySamples,
} from '@kingstinct/react-native-healthkit';

import { allDayHeartRateSettled } from '../../src/services/shared/healthSyncEngine';
import type { HealthMetricStates } from '../../src/types/healthRecords';
import type { SyncDuration } from '../../src/services/healthkit/preferences';

// The all-day heart rate phase runs only for the account the sync started for.
jest.mock('../../src/services/shared/writebackAccount', () =>
  require('../helpers/healthImportAccount')
);
jest.mock('../../src/services/shared/importConsent', () => ({
  filterConsentedMetrics: async (_owner: unknown, metrics: unknown[]) =>
    metrics,
}));

jest.mock('../../src/services/storage', () => ({
  ...jest.requireActual('../../src/services/storage'),
  getActiveServerConfig: jest.fn().mockResolvedValue({
    id: 'server-1',
    url: 'https://sparky.example',
    apiKey: 'key-1',
  }),
}));

jest.mock('../../src/services/LogService', () => ({
  addLog: jest.fn(),
}));

jest.mock('../../src/services/api/healthDataApi', () => ({
  syncHealthData: jest.fn(),
}));

jest.mock('../../src/services/api/preferencesApi', () => ({
  fetchMoveRingActiveCaloriesSetting: jest.fn().mockResolvedValue(false),
}));

jest.mock('../../src/HealthMetrics', () => ({
  // Real derivation logic — the facade's readKind triage depends on it.
  metricReadKind: jest.requireActual('../../src/HealthMetrics').metricReadKind,
  HEALTH_METRICS: [
    {
      recordType: 'Steps',
      stateKey: 'isStepsSyncEnabled',
      unit: 'count',
      type: 'step',
      readKind: 'cumulative-day',
    },
    {
      recordType: 'HeartRate',
      stateKey: 'isHeartRateSyncEnabled',
      unit: 'bpm',
      type: 'heart_rate',
      aggregationStrategy: 'min-max-avg',
    },
    {
      recordType: 'HeartRateVariabilitySDNN',
      stateKey: 'isHeartRateVariabilitySyncEnabled',
      unit: 'ms',
      type: 'HRV_SDNN',
      aggregationStrategy: 'min-max-avg',
    },
    {
      recordType: 'ActiveCaloriesBurned',
      stateKey: 'isCaloriesSyncEnabled',
      unit: 'kcal',
      type: 'active_calories',
      readKind: 'cumulative-day',
    },
    {
      recordType: 'TotalCaloriesBurned',
      stateKey: 'isTotalCaloriesSyncEnabled',
      unit: 'kcal',
      type: 'total_calories',
      readKind: 'cumulative-day',
    },
    {
      recordType: 'RunningSpeed',
      stateKey: 'isRunningSpeedSyncEnabled',
      unit: 'm/s',
      type: 'running_speed',
      aggregationStrategy: 'min-max-avg',
    },
    {
      recordType: 'RestingHeartRate',
      stateKey: 'isRestingHeartRateSyncEnabled',
      unit: 'bpm',
      type: 'resting_heart_rate',
    },
  ],
}));

const mockIsHealthDataAvailable = isHealthDataAvailable as jest.Mock;
const mockQueryStatisticsCollection =
  queryStatisticsCollectionForQuantity as jest.Mock;
const mockQueryQuantitySamples = queryQuantitySamples as jest.Mock;

const api = require('../../src/services/api/healthDataApi') as {
  syncHealthData: jest.Mock;
};

const startOfToday = () => {
  const day = new Date();
  day.setHours(0, 0, 0, 0);
  return day;
};

const startOfTomorrow = () => {
  const day = startOfToday();
  day.setDate(day.getDate() + 1);
  return day;
};

// Today's statistics-collection bucket with a cumulative sum.
const sumBucket = (quantity: number, unit = 'kcal') => ({
  startDate: startOfToday(),
  endDate: startOfTomorrow(),
  sumQuantity: { unit, quantity },
});

// Today's statistics-collection bucket with discrete min/max/avg.
const statsBucket = (
  min: number,
  max: number,
  avg: number,
  unit = 'count/min'
) => ({
  startDate: startOfToday(),
  endDate: startOfTomorrow(),
  minimumQuantity: { unit, quantity: min },
  maximumQuantity: { unit, quantity: max },
  averageQuantity: { unit, quantity: avg },
});

describe('syncHealthData (iOS)', () => {
  beforeEach(async () => {
    // A heart rate phase from an earlier sync must finish first, so the calls
    // a test sees are its own sync's.
    await allDayHeartRateSettled();
    jest.clearAllMocks();
    // Initialize HealthKit as available for most tests
    mockIsHealthDataAvailable.mockResolvedValue(true);
    mockQueryStatisticsCollection.mockReset().mockResolvedValue([]);
    await initHealthConnect();
  });

  test('enrichExerciseSessions is a passthrough (HealthKit enriches inside the read layer)', async () => {
    const sessions = [{ workoutActivityType: 37 }];
    await expect(enrichExerciseSessions(sessions)).resolves.toBe(sessions);
  });

  test('returns success with no data when no metrics enabled', async () => {
    const result = await syncHealthData(
      '24h' as SyncDuration,
      {} as HealthMetricStates
    );

    expect(result.success).toBe(true);
    expect(result.message).toBe('No new health data to sync.');
    expect(api.syncHealthData).not.toHaveBeenCalled();
  });

  test('sends transformed data to API and returns response', async () => {
    // Steps aggregation: one statistics-collection bucket for today
    mockQueryStatisticsCollection.mockResolvedValue([sumBucket(5000, 'count')]);
    api.syncHealthData.mockResolvedValue({ processed: 1, success: true });

    const result = await syncHealthData('today' as SyncDuration, {
      isStepsSyncEnabled: true,
    });

    expect(result.success).toBe(true);
    expect(result.apiResponse).toEqual({ processed: 1, success: true });

    // Verify the data shape sent to API - this catches transformation bugs
    expect(api.syncHealthData).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'step',
          value: 5000,
          date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
          unit: 'count',
        }),
      ]),
      expect.objectContaining({ current: expect.any(Function) })
    );
  });

  test('returns error when API call fails', async () => {
    mockQueryStatisticsCollection.mockResolvedValue([sumBucket(5000, 'count')]);
    api.syncHealthData.mockRejectedValue(new Error('Network error'));

    const result = await syncHealthData('today' as SyncDuration, {
      isStepsSyncEnabled: true,
    });

    expect(result.success).toBe(false);
    expect(result.error).toBe('Network error');
  });

  test('continues processing when one metric returns no data', async () => {
    // Steps collection returns no buckets; HeartRate day statistics succeed
    mockQueryStatisticsCollection.mockImplementation((identifier: string) => {
      if (identifier === 'HKQuantityTypeIdentifierHeartRate') {
        return Promise.resolve([statsBucket(64, 80, 72)]);
      }
      return Promise.resolve([]);
    });
    api.syncHealthData.mockResolvedValue({ success: true });

    const result = await syncHealthData('today' as SyncDuration, {
      isStepsSyncEnabled: true,
      isHeartRateSyncEnabled: true,
    });

    expect(result.success).toBe(true);

    // HeartRate day statistics map to min/max/avg records
    const sentData = api.syncHealthData.mock.calls[0][0];
    const types = sentData.map((r: { type: string }) => r.type);

    expect(types).toContain('heart_rate_min');
    expect(types).toContain('heart_rate_max');
    expect(types).toContain('heart_rate_avg');
    expect(types).not.toContain('heart_rate');

    const minRecord = sentData.find(
      (r: { type: string }) => r.type === 'heart_rate_min'
    );
    const maxRecord = sentData.find(
      (r: { type: string }) => r.type === 'heart_rate_max'
    );
    const avgRecord = sentData.find(
      (r: { type: string }) => r.type === 'heart_rate_avg'
    );

    expect(minRecord.value).toBe(64);
    expect(maxRecord.value).toBe(80);
    expect(avgRecord.value).toBe(72);
    expect(minRecord.unit).toBe('bpm');
  });

  test('HeartRate daily figures use native day statistics; raw samples are read only for the all-day upload', async () => {
    mockQueryStatisticsCollection.mockResolvedValue([
      statsBucket(48, 120, 72.4),
    ]);
    api.syncHealthData.mockResolvedValue({ success: true });

    const result = await syncHealthData('today' as SyncDuration, {
      isHeartRateSyncEnabled: true,
    });

    expect(result.success).toBe(true);
    // The daily min/max/avg come from one discrete-statistics collection query. The
    // only raw sample read is the separate all-day heart rate upload, which runs
    // after the sync has returned.
    await allDayHeartRateSettled();
    expect(mockQueryQuantitySamples).toHaveBeenCalled();
    for (const call of mockQueryQuantitySamples.mock.calls) {
      expect(call[0]).toBe('HKQuantityTypeIdentifierHeartRate');
    }
    expect(mockQueryStatisticsCollection).toHaveBeenCalledWith(
      'HKQuantityTypeIdentifierHeartRate',
      ['discreteMin', 'discreteMax', 'discreteAverage'],
      expect.any(Date),
      { day: 1 },
      expect.objectContaining({ unit: 'count/min' })
    );
  });

  test('aggregates HeartRateVariabilitySDNN into min/max/avg daily HRV records via day statistics', async () => {
    mockQueryStatisticsCollection.mockResolvedValue([
      statsBucket(30, 52, 43.333, 'ms'),
    ]);
    api.syncHealthData.mockResolvedValue({ success: true });

    const result = await syncHealthData('today' as SyncDuration, {
      isHeartRateVariabilitySyncEnabled: true,
    });

    expect(result.success).toBe(true);
    expect(api.syncHealthData).toHaveBeenCalledTimes(1);
    expect(mockQueryQuantitySamples).not.toHaveBeenCalled();

    const sentData = api.syncHealthData.mock.calls[0][0];
    const types = sentData.map((r: { type: string }) => r.type);

    // Apple HRV is SDNN (a distinct metric from RMSSD), sent as HRV_SDNN
    expect(types).toContain('HRV_SDNN_min');
    expect(types).toContain('HRV_SDNN_max');
    expect(types).toContain('HRV_SDNN_avg');
    expect(types).not.toContain('HRV_SDNN');

    const minRecord = sentData.find(
      (r: { type: string }) => r.type === 'HRV_SDNN_min'
    );
    const maxRecord = sentData.find(
      (r: { type: string }) => r.type === 'HRV_SDNN_max'
    );
    const avgRecord = sentData.find(
      (r: { type: string }) => r.type === 'HRV_SDNN_avg'
    );

    expect(minRecord.value).toBe(30);
    expect(maxRecord.value).toBe(52);
    expect(avgRecord.value).toBe(43.33);
    expect(minRecord.unit).toBe('ms');
  });

  test('aggregates RunningSpeed into min/max/avg records via the raw sample fallback', async () => {
    const today = new Date();
    const todayStr = today.toISOString();

    // RunningSpeed has no verified day-statistics spec, so it stays on
    // queryQuantitySamples (standard quantity handler) + aggregateByDay.
    mockQueryQuantitySamples.mockResolvedValue([
      { startDate: todayStr, endDate: todayStr, quantity: 2.5 },
      { startDate: todayStr, endDate: todayStr, quantity: 3.0 },
      { startDate: todayStr, endDate: todayStr, quantity: 4.0 },
    ]);
    api.syncHealthData.mockResolvedValue({ success: true });

    const result = await syncHealthData('today' as SyncDuration, {
      isRunningSpeedSyncEnabled: true,
    });

    expect(result.success).toBe(true);
    expect(api.syncHealthData).toHaveBeenCalledTimes(1);
    // The fallback must not issue a day-statistics query.
    expect(mockQueryStatisticsCollection).not.toHaveBeenCalled();

    const sentData = api.syncHealthData.mock.calls[0][0];
    const types = sentData.map((r: { type: string }) => r.type);

    // Should contain aggregated types, not raw running_speed
    expect(types).toContain('running_speed_min');
    expect(types).toContain('running_speed_max');
    expect(types).toContain('running_speed_avg');
    expect(types).not.toContain('running_speed');

    // Verify values
    const minRecord = sentData.find(
      (r: { type: string }) => r.type === 'running_speed_min'
    );
    const maxRecord = sentData.find(
      (r: { type: string }) => r.type === 'running_speed_max'
    );
    const avgRecord = sentData.find(
      (r: { type: string }) => r.type === 'running_speed_avg'
    );

    expect(minRecord.value).toBe(2.5);
    expect(maxRecord.value).toBe(4.0);
    expect(avgRecord.value).toBeCloseTo(3.17, 2);
  });

  test('TotalCaloriesBurned uses aggregation API, not raw records', async () => {
    // The collection query runs twice: basal + active energy (1000 kcal each)
    mockQueryStatisticsCollection.mockResolvedValue([sumBucket(1000)]);
    api.syncHealthData.mockResolvedValue({ success: true });

    const result = await syncHealthData('today' as SyncDuration, {
      isTotalCaloriesSyncEnabled: true,
    });

    expect(result.success).toBe(true);

    // Should NOT read raw samples — only the statistics API should be used
    expect(mockQueryQuantitySamples).not.toHaveBeenCalled();
    expect(mockQueryStatisticsCollection).toHaveBeenCalledTimes(2);

    const sentData = api.syncHealthData.mock.calls[0][0];
    const calorieRecords = sentData.filter(
      (r: { type: string }) => r.type === 'total_calories'
    );
    expect(calorieRecords.length).toBeGreaterThan(0);
    // 1000 basal + 1000 active = 2000
    expect(calorieRecords[0].value).toBe(2000);
  });

  test('puts a failed metric read into syncErrors while other metrics still sync', async () => {
    mockQueryStatisticsCollection.mockImplementation((identifier: string) => {
      if (identifier === 'HKQuantityTypeIdentifierStepCount') {
        return Promise.reject(new Error('Query failed'));
      }
      return Promise.resolve([statsBucket(64, 80, 72)]); // HeartRate
    });
    api.syncHealthData.mockResolvedValue({ success: true });

    const result = await syncHealthData('today' as SyncDuration, {
      isStepsSyncEnabled: true,
      isHeartRateSyncEnabled: true,
    });

    expect(result.success).toBe(true);
    expect(result.syncErrors).toEqual([
      { type: 'Steps', error: 'Query failed' },
    ]);

    const sentData = api.syncHealthData.mock.calls[0][0];
    const types = sentData.map((r: { type: string }) => r.type);
    expect(types).toContain('heart_rate_min');
  });

  describe("'24h' day-aligned cumulative windows", () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    test('day-aggregated reads filter from local midnight while plain raw reads keep the rolling start', async () => {
      // Regression: day-aggregated payloads (cumulative totals and min/max/avg)
      // land as full-day SETs on the server, so a mid-afternoon '24h' sync with
      // the raw rolling start produced a partial first day that overwrote
      // yesterday's full-day server value (issue #1978). Pin the clock
      // mid-afternoon so the rolling start (yesterday 15:30) is distinguishable
      // from its local midnight.
      jest.useFakeTimers({ now: new Date(2026, 6, 3, 15, 30, 0) });

      mockQueryStatisticsCollection.mockResolvedValue([
        sumBucket(5000, 'count'),
      ]);
      mockQueryQuantitySamples.mockResolvedValue([]);
      api.syncHealthData.mockResolvedValue({ success: true });

      const result = await syncHealthData('24h' as SyncDuration, {
        isStepsSyncEnabled: true,
        isRunningSpeedSyncEnabled: true,
        isRestingHeartRateSyncEnabled: true,
      });

      expect(result.success).toBe(true);

      // Steps (cumulative): the native FILTER start — not just the bucket anchor, which
      // was already midnight — must be the local midnight of the rolling start.
      expect(mockQueryStatisticsCollection).toHaveBeenCalledTimes(1);
      const statsOptions = mockQueryStatisticsCollection.mock.calls[0][4];
      expect(statsOptions.filter.date.startDate).toEqual(
        new Date(2026, 6, 2, 0, 0, 0, 0)
      );

      const sampleCallsByIdentifier = Object.fromEntries(
        mockQueryQuantitySamples.mock.calls.map(
          (call: [string, { filter: { date: { startDate: Date } } }]) => [
            call[0],
            call[1],
          ]
        )
      );

      // RunningSpeed (min-max-avg raw fallback — no day-statistics spec) emits
      // full-day min/max/avg values, so its read must also cover the whole day.
      expect(
        sampleCallsByIdentifier['HKQuantityTypeIdentifierRunningSpeed'].filter
          .date.startDate
      ).toEqual(new Date(2026, 6, 2, 0, 0, 0, 0));

      // RestingHeartRate (plain raw, no aggregation strategy) must keep the
      // requested rolling window untouched.
      expect(
        sampleCallsByIdentifier['HKQuantityTypeIdentifierRestingHeartRate']
          .filter.date.startDate
      ).toEqual(new Date(2026, 6, 2, 15, 30, 0));
    });
  });

  test('locked-device read failures surface as sync errors instead of "synced, 0 records"', async () => {
    // Regression: read errors used to be swallowed (log + return []), so a locked-device
    // sync looked successful, syncErrors stayed empty, and the cursor advanced past the
    // unread window. useSyncHealthData holds lastSyncedTime whenever syncErrors is
    // non-empty, so surfacing the error here is what keeps the cursor in place.
    mockQueryQuantitySamples.mockRejectedValue(
      new Error('Protected health data is inaccessible')
    );
    mockQueryStatisticsCollection.mockResolvedValue([sumBucket(5000, 'count')]);
    api.syncHealthData.mockResolvedValue({ success: true });

    const result = await syncHealthData('today' as SyncDuration, {
      isStepsSyncEnabled: true,
      isRunningSpeedSyncEnabled: true,
    });

    expect(result.success).toBe(true);
    expect(result.syncErrors).toEqual([
      {
        type: 'RunningSpeed',
        error: expect.stringContaining('Protected health data'),
      },
    ]);
    // Partial data (Steps) still syncs.
    expect(api.syncHealthData).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ type: 'step', value: 5000 }),
      ]),
      expect.objectContaining({ current: expect.any(Function) })
    );
  });
});
