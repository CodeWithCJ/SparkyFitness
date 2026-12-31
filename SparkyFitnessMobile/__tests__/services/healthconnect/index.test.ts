import {
  initHealthConnect,
  getGrantedHealthPermissions,
  requestHealthPermissions,
  requestGrantedHealthPermissions,
  ensureHistoryReadPermission,
  getSyncStartDate,
  readHealthRecords,
  readHealthRecordsDetailed,
  readEarliestRecordDetailed,
  isQuotaExceededError,
  getAggregatedStepsByDate,
  getAggregatedStepsByDateDetailed,
  getAggregatedActiveCaloriesByDate,
  getAggregatedActiveCaloriesByDateDetailed,
  enrichExerciseSessions,
  alignToLocalDayStart,
  sessionCacheKey,
} from '../../../src/services/healthconnect/index';

// Helpers — construct test dates in local time so the per-day window math
// in aggregateCumulativeMetricByDay produces predictable output regardless
// of the runtime timezone.
const localMidnight = (y: number, m1to12: number, d: number) =>
  new Date(y, m1to12 - 1, d, 0, 0, 0, 0);
const localEndOfDay = (y: number, m1to12: number, d: number) =>
  new Date(y, m1to12 - 1, d, 23, 59, 59, 999);

import {
  initialize,
  requestPermission,
  getGrantedPermissions,
  readRecords,
  requestExerciseRoute,
  getChanges,
  aggregateRecord,
  aggregateGroupByDuration,
  aggregateGroupByPeriod,
} from 'react-native-health-connect';
import { prefetchSessionRoutes } from '../../../src/services/healthconnect/workoutTelemetry';
import { transformHealthRecords } from '../../../src/services/healthconnect/dataTransformation';

import type {
  PermissionRequest,
  GrantedPermission,
  TransformedExerciseSession,
} from '../../../src/types/healthRecords';
import type { SyncDuration } from '../../../src/services/healthconnect/preferences';
import {
  createTelemetryRunContext,
  type TelemetryRunContext,
} from '../../../src/services/shared/telemetryBudget';
import AsyncStorage from '@react-native-async-storage/async-storage';

jest.mock('../../../src/services/LogService', () => ({
  addLog: jest.fn(),
}));

jest.mock('../../../src/HealthMetrics', () => ({
  HEALTH_METRICS: [
    {
      recordType: 'Steps',
      stateKey: 'isStepsSyncEnabled',
      unit: 'count',
      type: 'step',
    },
    {
      recordType: 'HeartRate',
      stateKey: 'isHeartRateSyncEnabled',
      unit: 'bpm',
      type: 'heart_rate',
      aggregationStrategy: 'min-max-avg',
    },
    {
      recordType: 'Weight',
      stateKey: 'isWeightSyncEnabled',
      unit: 'kg',
      type: 'weight',
    },
    {
      recordType: 'ActiveCaloriesBurned',
      stateKey: 'isCaloriesSyncEnabled',
      unit: 'kcal',
      type: 'Active Calories',
    },
    {
      recordType: 'TotalCaloriesBurned',
      stateKey: 'isTotalCaloriesSyncEnabled',
      unit: 'kcal',
      type: 'total_calories',
    },
  ],
}));

const mockInitialize = initialize as jest.Mock;
const mockRequestPermission = requestPermission as jest.Mock;
const mockGetGrantedPermissions = getGrantedPermissions as jest.Mock;
const mockReadRecords = readRecords as jest.Mock;
const mockGetChanges = getChanges as jest.Mock;
const mockAggregateRecord = aggregateRecord as jest.Mock;
const mockAggregateGroupByDuration = aggregateGroupByDuration as jest.Mock;
const mockAggregateGroupByPeriod = aggregateGroupByPeriod as jest.Mock;

// Helper to construct an aggregateGroupByPeriod bucket. startTime is the local
// midnight of the day the bucket represents — formatLocalDay parses it with
// the JS runtime's timezone, so we use a midnight ISO with no offset suffix
// to keep tests timezone-independent.
const periodBucket = (
  y: number,
  m1to12: number,
  d: number,
  result: unknown
) => ({
  result,
  startTime: new Date(y, m1to12 - 1, d, 0, 0, 0, 0).toISOString(),
  endTime: new Date(y, m1to12 - 1, d + 1, 0, 0, 0, 0).toISOString(),
});

// The runtime timezone's UTC offset at a given instant, in minutes. Offset
// fixtures are derived relative to this so the fast/slow path split is the
// same on every CI machine's zone.
const deviceOffsetMinutesAt = (instant: Date): number =>
  -instant.getTimezoneOffset();

// A probe record carrying a start-paired zone offset, as the aggregation
// offset probes read them.
const probeRecord = (start: Date, offsetMinutes?: number) => ({
  startTime: start.toISOString(),
  endTime: start.toISOString(),
  ...(offsetMinutes != null
    ? { startZoneOffset: { totalSeconds: offsetMinutes * 60 } }
    : {}),
});

// A probe record that carries no zone offset — keeps aggregation tests on
// the device-zone (aggregateGroupByPeriod) path without attaching an offset,
// mirroring sources that omit zone metadata.
const offsetlessProbeResult = () => ({
  records: [probeRecord(new Date(2024, 0, 15, 12, 0, 0, 0))],
});

// Serves the offset probes (first/last/binary-search reads) from a fixed
// record timeline, honoring the requested window, ordering, and pageSize:1.
const mockProbeTimeline = (
  records: { start: Date; offsetMinutes: number }[]
) => {
  mockReadRecords.mockImplementation(
    (
      _recordType: string,
      options: {
        timeRangeFilter: { startTime: string; endTime: string };
        ascendingOrder?: boolean;
      }
    ) => {
      const startMs = new Date(options.timeRangeFilter.startTime).getTime();
      const endMs = new Date(options.timeRangeFilter.endTime).getTime();
      const inRange = records
        .filter(
          (r) => r.start.getTime() >= startMs && r.start.getTime() <= endMs
        )
        .sort((a, b) => a.start.getTime() - b.start.getTime());
      const ordered =
        options.ascendingOrder === false ? inRange.reverse() : inRange;
      return Promise.resolve({
        records: ordered
          .slice(0, 1)
          .map((r) => probeRecord(r.start, r.offsetMinutes)),
      });
    }
  );
};

const DAY_MS = 24 * 60 * 60 * 1000;

// Instant (epoch ms) of the given local calendar date's midnight interpreted
// at a fixed UTC offset — mirrors the production instantAtOffset arithmetic.
const midnightAtOffset = (
  y: number,
  m1to12: number,
  d: number,
  offsetMinutes: number
): number => Date.UTC(y, m1to12 - 1, d) - offsetMinutes * 60_000;

// An aggregateGroupByDuration bucket whose startTime is an Instant ISO
// string, as the bridge serializes them.
const durationBucket = (startMs: number, result: unknown) => ({
  result,
  startTime: new Date(startMs).toISOString(),
  endTime: new Date(startMs + DAY_MS).toISOString(),
});

describe('initHealthConnect', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('returns true when initialize succeeds', async () => {
    mockInitialize.mockResolvedValue(true);

    const result = await initHealthConnect();

    expect(result).toBe(true);
  });

  test('returns false when initialize returns false', async () => {
    mockInitialize.mockResolvedValue(false);

    const result = await initHealthConnect();

    expect(result).toBe(false);
  });

  test('returns false when initialize throws error', async () => {
    mockInitialize.mockRejectedValue(new Error('Health Connect not available'));

    const result = await initHealthConnect();

    expect(result).toBe(false);
  });
});

describe('getGrantedHealthPermissions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('returns granted read and write permissions from Health Connect', async () => {
    mockGetGrantedPermissions.mockResolvedValue([
      { recordType: 'Steps', accessType: 'read' },
      { recordType: 'Weight', accessType: 'write' },
      { recordType: 'InvalidEntry', accessType: 'unknown' },
    ]);

    const granted = await getGrantedHealthPermissions();

    expect(granted).toEqual([
      { recordType: 'Steps', accessType: 'read' },
      { recordType: 'Weight', accessType: 'write' },
    ]);
  });
});

describe('requestGrantedHealthPermissions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('keeps existing device grants without treating them as the current request', async () => {
    const other = { recordType: 'Weight', accessType: 'read' } as const;
    const selected = { recordType: 'Steps', accessType: 'read' } as const;
    mockGetGrantedPermissions.mockResolvedValueOnce([other]);
    mockRequestPermission.mockResolvedValueOnce([other, selected]);
    expect(await requestGrantedHealthPermissions([selected])).toEqual([
      selected,
    ]);
    expect(mockRequestPermission).toHaveBeenCalledWith([selected, other]);
  });

  test('returns only the requested permissions that came back granted', async () => {
    mockRequestPermission.mockResolvedValue([
      { recordType: 'Steps', accessType: 'read' },
      { recordType: 'Weight', accessType: 'write' },
    ] as GrantedPermission[]);

    const granted = await requestGrantedHealthPermissions([
      { recordType: 'Steps', accessType: 'read' },
      { recordType: 'Steps', accessType: 'read' },
      { recordType: 'HeartRate', accessType: 'read' },
    ]);

    expect(granted).toEqual([{ recordType: 'Steps', accessType: 'read' }]);
  });
});

describe('requestHealthPermissions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('returns true when all requested permissions are granted', async () => {
    const permissions: PermissionRequest[] = [
      { recordType: 'Steps', accessType: 'read' },
      { recordType: 'HeartRate', accessType: 'read' },
    ];

    mockRequestPermission.mockResolvedValue([
      { recordType: 'Steps', accessType: 'read' },
      { recordType: 'HeartRate', accessType: 'read' },
    ] as GrantedPermission[]);

    const result = await requestHealthPermissions(permissions);

    expect(result).toBe(true);
  });

  test('returns false when not all permissions are granted', async () => {
    const permissions: PermissionRequest[] = [
      { recordType: 'Steps', accessType: 'read' },
      { recordType: 'HeartRate', accessType: 'read' },
    ];

    // Only Steps permission granted
    mockRequestPermission.mockResolvedValue([
      { recordType: 'Steps', accessType: 'read' },
    ] as GrantedPermission[]);

    const result = await requestHealthPermissions(permissions);

    expect(result).toBe(false);
  });

  test('returns false when no permissions are granted', async () => {
    const permissions: PermissionRequest[] = [
      { recordType: 'Steps', accessType: 'read' },
    ];

    mockRequestPermission.mockResolvedValue([] as GrantedPermission[]);

    const result = await requestHealthPermissions(permissions);

    expect(result).toBe(false);
  });

  test('throws error when requestPermission fails', async () => {
    const permissions: PermissionRequest[] = [
      { recordType: 'Steps', accessType: 'read' },
    ];

    mockRequestPermission.mockRejectedValue(
      new Error('Permission request failed')
    );

    await expect(requestHealthPermissions(permissions)).rejects.toThrow(
      'Permission request failed'
    );
  });

  test('handles partial grants correctly', async () => {
    const permissions: PermissionRequest[] = [
      { recordType: 'Steps', accessType: 'read' },
      { recordType: 'HeartRate', accessType: 'read' },
      { recordType: 'Weight', accessType: 'read' },
    ];

    // Only 2 of 3 permissions granted
    mockRequestPermission.mockResolvedValue([
      { recordType: 'Steps', accessType: 'read' },
      { recordType: 'Weight', accessType: 'read' },
    ] as GrantedPermission[]);

    const result = await requestHealthPermissions(permissions);

    expect(result).toBe(false);
  });

  test('deduplicates requests and retains native write grants across profile changes', async () => {
    mockGetGrantedPermissions.mockResolvedValueOnce([
      { recordType: 'Weight', accessType: 'write' },
    ]);
    const permissions: PermissionRequest[] = [
      { recordType: 'Distance', accessType: 'read' },
      { recordType: 'ExerciseSession', accessType: 'read' },
      { recordType: 'Distance', accessType: 'read' },
    ];

    mockRequestPermission.mockResolvedValue([
      { recordType: 'Distance', accessType: 'read' },
      { recordType: 'ExerciseSession', accessType: 'read' },
    ] as GrantedPermission[]);

    const result = await requestHealthPermissions(permissions);

    expect(result).toBe(true);
    expect(mockRequestPermission).toHaveBeenCalledWith([
      { recordType: 'Distance', accessType: 'read' },
      { recordType: 'ExerciseSession', accessType: 'read' },
      { recordType: 'Weight', accessType: 'write' },
    ]);
  });
});

describe('getSyncStartDate', () => {
  describe('midnight behavior', () => {
    test("'today' returns today's date at midnight", () => {
      const result = getSyncStartDate('today');
      const expected = new Date();
      expected.setHours(0, 0, 0, 0);

      expect(result.getHours()).toBe(0);
      expect(result.getMinutes()).toBe(0);
      expect(result.getSeconds()).toBe(0);
      expect(result.getMilliseconds()).toBe(0);
    });

    test("'24h' returns exactly 24 hours ago (rolling window, not snapped to midnight)", () => {
      const before = new Date();
      const result = getSyncStartDate('24h');
      const after = new Date();

      // Should be approximately 24 hours ago (within a few ms of test execution)
      const expectedTime = before.getTime() - 24 * 60 * 60 * 1000;
      expect(result.getTime()).toBeGreaterThanOrEqual(expectedTime - 100);
      expect(result.getTime()).toBeLessThanOrEqual(
        after.getTime() - 24 * 60 * 60 * 1000 + 100
      );
    });

    test('day-based durations return midnight (00:00:00.000)', () => {
      // 24h is excluded - it's a true rolling window, not snapped to midnight
      const durations: SyncDuration[] = ['today', '3d', '7d', '30d', '90d'];
      durations.forEach((duration) => {
        const result = getSyncStartDate(duration);
        expect(result.getHours()).toBe(0);
        expect(result.getMinutes()).toBe(0);
        expect(result.getSeconds()).toBe(0);
        expect(result.getMilliseconds()).toBe(0);
      });
    });
  });

  describe('date calculations', () => {
    test("'3d' returns 2 days ago at midnight", () => {
      const result = getSyncStartDate('3d');
      const expected = new Date();
      expected.setDate(expected.getDate() - 2);
      expected.setHours(0, 0, 0, 0);

      expect(result.getDate()).toBe(expected.getDate());
      expect(result.getMonth()).toBe(expected.getMonth());
    });

    test("'7d' returns 6 days ago at midnight", () => {
      const result = getSyncStartDate('7d');
      const expected = new Date();
      expected.setDate(expected.getDate() - 6);
      expected.setHours(0, 0, 0, 0);

      expect(result.getDate()).toBe(expected.getDate());
      expect(result.getMonth()).toBe(expected.getMonth());
    });

    test("'30d' returns 29 days ago at midnight", () => {
      const result = getSyncStartDate('30d');
      const expected = new Date();
      expected.setDate(expected.getDate() - 29);
      expected.setHours(0, 0, 0, 0);

      expect(result.getDate()).toBe(expected.getDate());
      expect(result.getMonth()).toBe(expected.getMonth());
    });

    test("'90d' returns 89 days ago at midnight", () => {
      const result = getSyncStartDate('90d');
      const expected = new Date();
      expected.setDate(expected.getDate() - 89);
      expected.setHours(0, 0, 0, 0);

      expect(result.getDate()).toBe(expected.getDate());
      expect(result.getMonth()).toBe(expected.getMonth());
    });
  });
});

describe('readHealthRecords', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('calls readRecords with correct parameters including pageSize', async () => {
    mockReadRecords.mockResolvedValue({ records: [] });

    const startDate = new Date('2024-01-15T00:00:00Z');
    const endDate = new Date('2024-01-15T23:59:59Z');

    await readHealthRecords('Steps', startDate, endDate);

    expect(readRecords).toHaveBeenCalledWith('Steps', {
      timeRangeFilter: {
        operator: 'between',
        startTime: startDate.toISOString(),
        endTime: endDate.toISOString(),
      },
      pageSize: 5000,
    });
  });

  test('returns records from the response', async () => {
    const mockRecords = [
      { startTime: '2024-01-15T10:00:00Z', count: 5000 },
      { startTime: '2024-01-15T12:00:00Z', count: 3000 },
    ];
    mockReadRecords.mockResolvedValue({ records: mockRecords });

    const result = await readHealthRecords(
      'Steps',
      new Date('2024-01-15T00:00:00Z'),
      new Date('2024-01-15T23:59:59Z')
    );

    expect(result).toEqual(mockRecords);
  });

  test('returns empty array when no records found', async () => {
    mockReadRecords.mockResolvedValue({ records: [] });

    const result = await readHealthRecords(
      'Steps',
      new Date('2024-01-15T00:00:00Z'),
      new Date('2024-01-15T23:59:59Z')
    );

    expect(result).toEqual([]);
  });

  test('returns empty array when readRecords throws error', async () => {
    mockReadRecords.mockRejectedValue(new Error('Failed to read records'));

    const result = await readHealthRecords(
      'Steps',
      new Date('2024-01-15T00:00:00Z'),
      new Date('2024-01-15T23:59:59Z')
    );

    expect(result).toEqual([]);
  });

  test('reads Hydration and appends deletions reported by getChanges', async () => {
    mockReadRecords.mockResolvedValueOnce({
      records: [
        {
          metadata: { id: 'hc-water-1' },
          volume: { inLiters: 0.5 },
          startTime: '2024-01-15T10:00:00.000Z',
        },
      ],
    });

    mockGetChanges.mockResolvedValueOnce({
      upsertionChanges: [],
      deletionChanges: [{ recordId: 'hc-water-del-1' }],
      nextChangesToken: 'new-hc-token-789',
      hasMore: false,
      changesTokenExpired: false,
    });

    const result = await readHealthRecordsDetailed(
      'Hydration',
      new Date('2024-01-15T00:00:00Z'),
      new Date('2024-01-15T23:59:59Z')
    );

    expect(result.error).toBeUndefined();
    expect(result.records).toHaveLength(2);
    expect(result.records[0]).toMatchObject({
      metadata: { id: 'hc-water-1' },
      volume: { inLiters: 0.5 },
    });
    expect(result.records[1]).toEqual({
      deleted: true,
      source_id: 'hc-water-del-1',
    });
  });

  test('does not call native readRecords when the requested window is invalid', async () => {
    const result = await readHealthRecordsDetailed(
      'Steps',
      new Date('2024-01-16T00:00:00Z'),
      new Date('2024-01-15T00:00:00Z')
    );

    expect(result.records).toEqual([]);
    expect(result.error).toContain('startTime');
    expect(mockReadRecords).not.toHaveBeenCalled();
  });

  test('does not split into fallback sub-windows when HC reports quota exceeded', async () => {
    // The original error message format Health Connect returns on quota burst.
    // Splitting the range into 90 daily windows (and each into 24 hourly ones)
    // would multiply the call rate and keep us pinned against the quota, so
    // the fallback path must short-circuit instead of recursing.
    const quotaError = new Error(
      'android.health.connect.HealthConnectException: API call quota exceeded, availableQuota: 0.8 requested: 1'
    );
    mockReadRecords.mockRejectedValue(quotaError);

    const result = await readHealthRecordsDetailed(
      'StepsCadence',
      new Date('2024-01-15T00:00:00Z'),
      new Date('2024-04-14T00:00:00Z') // 90-day range — would normally trigger fallback
    );

    expect(result.records).toEqual([]);
    expect(result.error).toContain('quota exceeded');
    // Exactly one call — no fallback splitting.
    expect(mockReadRecords).toHaveBeenCalledTimes(1);
  });

  test.each([
    new Error(
      "java.lang.SecurityException: Caller doesn't have android.permission.health.READ_WEIGHT to read record type WeightRecord"
    ),
    Object.assign(new Error('No access'), { code: 'PERMISSION_ERROR' }),
  ])(
    'does not split a denied read or report an empty success (%s)',
    async (error) => {
      mockReadRecords.mockRejectedValue(error);
      const result = await readHealthRecordsDetailed(
        'Weight',
        new Date('2024-01-01'),
        new Date('2024-01-08')
      );
      expect(result).toEqual({ records: [], error: error.message });
      expect(mockReadRecords).toHaveBeenCalledTimes(1);
    }
  );

  test.each([
    'API call quota exceeded',
    'Permission denied',
    'Client is not initialized',
  ])(
    'stops daily fallback on %s and retains earlier pages',
    async (message) => {
      const records = [{ weight: { inKilograms: 75 } }];
      mockReadRecords
        .mockRejectedValueOnce(new Error('Corrupt range'))
        .mockResolvedValueOnce({ records, pageToken: 'next' })
        .mockRejectedValueOnce(new Error(message));
      const result = await readHealthRecordsDetailed(
        'Weight',
        new Date('2024-01-01'),
        new Date('2024-01-08')
      );
      expect(result).toEqual({ records, error: message });
      expect(mockReadRecords).toHaveBeenCalledTimes(3);
    }
  );

  test('stops both fallback loops if a narrower read hits quota', async () => {
    const records = [{ weight: { inKilograms: 75 } }];
    mockReadRecords
      .mockRejectedValueOnce(new Error('Corrupt range'))
      .mockRejectedValueOnce(new Error('Corrupt day'))
      .mockResolvedValueOnce({ records })
      .mockRejectedValueOnce(new Error('API call quota exceeded'));
    const result = await readHealthRecordsDetailed(
      'Weight',
      new Date('2024-01-01'),
      new Date('2024-01-08')
    );
    expect(result).toEqual({ records, error: 'API call quota exceeded' });
    expect(mockReadRecords).toHaveBeenCalledTimes(4);
  });

  test('a history restriction still allows recovery of recent windows', async () => {
    const records = [{ weight: { inKilograms: 75 } }];
    mockReadRecords
      .mockRejectedValueOnce(
        new Error('Permission denied for READ_HEALTH_DATA_HISTORY')
      )
      .mockResolvedValueOnce({ records: [] })
      .mockResolvedValueOnce({ records });
    const result = await readHealthRecordsDetailed(
      'Weight',
      new Date('2024-01-01'),
      new Date('2024-01-03')
    );
    expect(result).toEqual({ records });
    expect(mockReadRecords).toHaveBeenCalledTimes(3);
  });

  test('recovers readable sub-windows after a page-one read failure', async () => {
    const recoveredRecords = [
      { startTime: '2024-01-15T00:30:00Z', beatsPerMinute: 72 },
    ];
    mockReadRecords
      .mockRejectedValueOnce(new Error('Corrupt record in range'))
      .mockRejectedValueOnce(new Error('Corrupt record in day'))
      .mockResolvedValueOnce({ records: recoveredRecords })
      .mockResolvedValueOnce({ records: [] });

    const result = await readHealthRecordsDetailed(
      'HeartRate',
      new Date('2024-01-15T00:00:00Z'),
      new Date('2024-01-15T02:00:00Z')
    );

    expect(result).toEqual({ records: recoveredRecords });
    expect(mockReadRecords).toHaveBeenCalledTimes(4);
  });

  test('returns empty array when records is undefined', async () => {
    mockReadRecords.mockResolvedValue({});

    const result = await readHealthRecords(
      'Steps',
      new Date('2024-01-15T00:00:00Z'),
      new Date('2024-01-15T23:59:59Z')
    );

    expect(result).toEqual([]);
  });

  test('fetches multiple pages when pageToken is returned', async () => {
    const page1Records = [{ startTime: '2024-01-15T10:00:00Z', count: 100 }];
    const page2Records = [{ startTime: '2024-01-15T12:00:00Z', count: 200 }];

    mockReadRecords
      .mockResolvedValueOnce({
        records: page1Records,
        pageToken: 'token-page-2',
      })
      .mockResolvedValueOnce({ records: page2Records });

    const result = await readHealthRecords(
      'HeartRate',
      new Date('2024-01-15T00:00:00Z'),
      new Date('2024-01-15T23:59:59Z')
    );

    expect(result).toEqual([...page1Records, ...page2Records]);
    expect(mockReadRecords).toHaveBeenCalledTimes(2);
    // Second call should include the pageToken
    expect(mockReadRecords.mock.calls[1][1]).toMatchObject({
      pageToken: 'token-page-2',
    });
  });

  test('returns partial data when error occurs mid-pagination', async () => {
    const page1Records = [{ startTime: '2024-01-15T10:00:00Z', count: 100 }];

    mockReadRecords
      .mockResolvedValueOnce({
        records: page1Records,
        pageToken: 'token-page-2',
      })
      .mockRejectedValueOnce(new Error('Connection lost'));

    const result = await readHealthRecords(
      'HeartRate',
      new Date('2024-01-15T00:00:00Z'),
      new Date('2024-01-15T23:59:59Z')
    );

    // Should return page 1 records instead of empty array
    expect(result).toEqual(page1Records);
  });

  test('stops at max page limit as safety valve', async () => {
    // Always return a pageToken to simulate infinite pagination
    mockReadRecords.mockImplementation(() =>
      Promise.resolve({ records: [{ value: 1 }], pageToken: 'next' })
    );

    const result = await readHealthRecords(
      'HeartRate',
      new Date('2024-01-15T00:00:00Z'),
      new Date('2024-01-15T23:59:59Z')
    );

    expect(mockReadRecords).toHaveBeenCalledTimes(100);
    expect(result).toHaveLength(100);
  });
});

describe('getAggregatedStepsByDate', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // Default: the offset probe finds a record without zone metadata, so
    // aggregation stays on the device-zone path with no offset attached.
    mockReadRecords.mockResolvedValue(offsetlessProbeResult());
    mockAggregateGroupByPeriod.mockResolvedValue([]);
  });

  test('returns one entry per local day with the native aggregate total', async () => {
    mockAggregateGroupByPeriod.mockResolvedValue([
      periodBucket(2024, 1, 15, { COUNT_TOTAL: 5000 }),
    ]);

    const result = await getAggregatedStepsByDate(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 15)
    );

    expect(result).toEqual([{ date: '2024-01-15', value: 5000, type: 'step' }]);
    expect(mockAggregateGroupByPeriod).toHaveBeenCalledTimes(1);
    expect(mockAggregateGroupByPeriod).toHaveBeenCalledWith(
      expect.objectContaining({
        recordType: 'Steps',
        timeRangeFilter: expect.objectContaining({ operator: 'between' }),
        timeRangeSlicer: { period: 'DAYS', length: 1 },
      })
    );
    // Must NOT pass dataOriginFilter — that would defeat HC's native cross-origin dedup.
    expect(mockAggregateGroupByPeriod.mock.calls[0][0]).not.toHaveProperty(
      'dataOriginFilter'
    );
  });

  test('passes through native cross-origin dedup (regression for #1279)', async () => {
    // Simulates the empirically verified scenario: HC's native aggregate returns the
    // deduped total across multiple origins. The helper must NOT post-process or
    // recombine — it just emits what HC returned. If a future refactor regressed
    // to per-origin Math.max or naive sum, this test would fail.
    mockAggregateGroupByPeriod.mockResolvedValue([
      periodBucket(2024, 1, 15, { COUNT_TOTAL: 7000 }),
    ]);

    const result = await getAggregatedStepsByDate(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 15)
    );

    expect(result[0].value).toBe(7000);
  });

  test('emits one entry per returned bucket in a multi-day range with a single native call', async () => {
    mockAggregateGroupByPeriod.mockResolvedValue([
      periodBucket(2024, 1, 15, { COUNT_TOTAL: 5000 }),
      periodBucket(2024, 1, 16, { COUNT_TOTAL: 6000 }),
    ]);

    const result = await getAggregatedStepsByDate(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 16)
    );

    expect(result).toHaveLength(2);
    expect(result.find((r) => r.date === '2024-01-15')?.value).toBe(5000);
    expect(result.find((r) => r.date === '2024-01-16')?.value).toBe(6000);
    // Single native call regardless of how many days — this is the fix for
    // the HC quota blowup on long syncs.
    expect(mockAggregateGroupByPeriod).toHaveBeenCalledTimes(1);
  });

  test('skips buckets whose aggregate is zero or missing', async () => {
    mockAggregateGroupByPeriod.mockResolvedValue([
      periodBucket(2024, 1, 15, { COUNT_TOTAL: 0 }),
      periodBucket(2024, 1, 16, { COUNT_TOTAL: 4200 }),
    ]);

    const result = await getAggregatedStepsByDate(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 16)
    );

    expect(result).toEqual([{ date: '2024-01-16', value: 4200, type: 'step' }]);
  });

  test('attaches the probed offset to every day when it matches the device zone', async () => {
    mockAggregateGroupByPeriod.mockResolvedValue([
      periodBucket(2024, 1, 15, { COUNT_TOTAL: 3000 }),
      periodBucket(2024, 1, 16, { COUNT_TOTAL: 3500 }),
    ]);
    const probeInstant = new Date(2024, 0, 15, 12, 0, 0, 0);
    const deviceOffset = deviceOffsetMinutesAt(probeInstant);
    mockReadRecords.mockResolvedValue({
      records: [probeRecord(probeInstant, deviceOffset)],
    });

    const result = await getAggregatedStepsByDate(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 16)
    );

    expect(
      result.every((r) => r.record_utc_offset_minutes === deviceOffset)
    ).toBe(true);
    // Stationary syncs must stay at a single pageSize:1 probe read for the
    // whole range — per-day reads are what blew the quota in the first place.
    expect(mockReadRecords).toHaveBeenCalledTimes(1);
    expect(mockReadRecords.mock.calls[0][1]).toMatchObject({ pageSize: 1 });
  });

  test('omits offset when the probe record carries no zone offset', async () => {
    mockAggregateGroupByPeriod.mockResolvedValue([
      periodBucket(2024, 1, 15, { COUNT_TOTAL: 3000 }),
    ]);

    const result = await getAggregatedStepsByDate(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 15)
    );

    expect(result[0]).not.toHaveProperty('record_utc_offset_minutes');
  });

  test('returns empty without calling the native aggregate when the range has no records', async () => {
    mockReadRecords.mockResolvedValue({ records: [] });

    const result = await getAggregatedStepsByDate(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 15)
    );

    expect(result).toEqual([]);
    expect(mockAggregateGroupByPeriod).not.toHaveBeenCalled();
    expect(mockAggregateGroupByDuration).not.toHaveBeenCalled();
  });

  test('returns the error and empty records when aggregateGroupByPeriod rejects', async () => {
    mockAggregateGroupByPeriod.mockRejectedValue(new Error('HC unavailable'));

    const result = await getAggregatedStepsByDateDetailed(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 16)
    );

    expect(result.records).toEqual([]);
    expect(result.error).toBe('HC unavailable');
  });

  test('returns empty array when every bucket has no data', async () => {
    mockAggregateGroupByPeriod.mockResolvedValue([
      periodBucket(2024, 1, 15, { COUNT_TOTAL: 0 }),
    ]);

    const result = await getAggregatedStepsByDate(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 15)
    );

    expect(result).toEqual([]);
  });

  test('does not call native aggregate when the requested window is invalid', async () => {
    const result = await getAggregatedStepsByDateDetailed(
      localEndOfDay(2024, 1, 16),
      localMidnight(2024, 1, 15)
    );

    expect(result.records).toEqual([]);
    expect(result.error).toContain('startTime');
    expect(mockAggregateGroupByPeriod).not.toHaveBeenCalled();
    expect(mockAggregateRecord).not.toHaveBeenCalled();
    expect(mockReadRecords).not.toHaveBeenCalled();
  });

  test('preserves the rolling start but queries through local midnight for display callers', async () => {
    mockAggregateGroupByPeriod.mockResolvedValue([]);

    const rollingStart = new Date(2024, 0, 15, 14, 30, 0, 0);
    const now = new Date(2024, 0, 16, 14, 30, 0, 0);
    const nextLocalMidnight = new Date(2024, 0, 17, 0, 0, 0, 0);

    await getAggregatedStepsByDateDetailed(rollingStart, now);

    const call = mockAggregateGroupByPeriod.mock.calls[0][0];
    expect(call.timeRangeFilter.startTime).toBe(rollingStart.toISOString());
    expect(call.timeRangeFilter.endTime).toBe(nextLocalMidnight.toISOString());
  });

  test('does not push an end time already at local midnight into the next day', async () => {
    mockAggregateGroupByPeriod.mockResolvedValue([]);

    const start = new Date(2024, 0, 15, 0, 0, 0, 0);
    const endAtLocalMidnight = new Date(2024, 0, 17, 0, 0, 0, 0);

    await getAggregatedStepsByDateDetailed(start, endAtLocalMidnight);

    const call = mockAggregateGroupByPeriod.mock.calls[0][0];
    expect(call.timeRangeFilter.endTime).toBe(endAtLocalMidnight.toISOString());
  });

  test('queries HC with the caller-aligned start when sync callers pre-snap to local midnight', async () => {
    // Uploads emit date-only rows. Since HC anchors DAYS buckets at the supplied
    // startTime, cumulative sync callers must snap the start to a calendar-day
    // boundary via alignToLocalDayStart before calling the aggregator.
    mockAggregateGroupByPeriod.mockResolvedValue([]);

    const rollingStart = new Date(2024, 0, 15, 14, 30, 0, 0);
    const now = new Date(2024, 0, 16, 14, 30, 0, 0);

    await getAggregatedStepsByDateDetailed(
      alignToLocalDayStart(rollingStart),
      now
    );

    const call = mockAggregateGroupByPeriod.mock.calls[0][0];
    const queriedStart = new Date(call.timeRangeFilter.startTime);
    expect(queriedStart.getHours()).toBe(0);
    expect(queriedStart.getMinutes()).toBe(0);
    expect(queriedStart.getSeconds()).toBe(0);
    expect(queriedStart.getMilliseconds()).toBe(0);
    expect(queriedStart.getFullYear()).toBe(2024);
    expect(queriedStart.getMonth()).toBe(0);
    expect(queriedStart.getDate()).toBe(15);
    expect(call.timeRangeFilter.endTime).toBe(
      new Date(2024, 0, 17, 0, 0, 0, 0).toISOString()
    );
  });
});

describe('cumulative aggregation timezone-change attribution (#1712)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAggregateGroupByPeriod.mockResolvedValue([]);
    mockAggregateGroupByDuration.mockResolvedValue([]);
  });

  test("buckets a post-travel window at the records' own midnights (regression for #1712)", async () => {
    // Every record still carries the pre-move zone's offset (device already
    // moved): day windows must anchor at the old zone's midnights, not the
    // device zone's — otherwise up to a week of records re-bin across the
    // new midnights and day totals drift.
    const off0 = deviceOffsetMinutesAt(new Date(2024, 0, 15, 6, 0, 0, 0)) + 420;
    mockProbeTimeline([
      { start: new Date(2024, 0, 15, 6, 0, 0, 0), offsetMinutes: off0 },
      { start: new Date(2024, 0, 16, 20, 0, 0, 0), offsetMinutes: off0 },
    ]);
    const anchor = midnightAtOffset(2024, 1, 15, off0);
    mockAggregateGroupByDuration.mockResolvedValue([
      durationBucket(anchor, { COUNT_TOTAL: 5000 }),
      durationBucket(anchor + DAY_MS, { COUNT_TOTAL: 6000 }),
      // Partial tail past the window's last label: records the source
      // stamped into the old zone's next day — dropped, the next sync's
      // window owns that day.
      durationBucket(anchor + 2 * DAY_MS, { COUNT_TOTAL: 300 }),
    ]);

    const endDate = localEndOfDay(2024, 1, 16);
    const queryEndDate = localMidnight(2024, 1, 17);
    const result = await getAggregatedStepsByDate(
      localMidnight(2024, 1, 15),
      endDate
    );

    expect(result).toEqual([
      {
        date: '2024-01-15',
        value: 5000,
        type: 'step',
        record_utc_offset_minutes: off0,
      },
      {
        date: '2024-01-16',
        value: 6000,
        type: 'step',
        record_utc_offset_minutes: off0,
      },
    ]);
    expect(mockAggregateGroupByPeriod).not.toHaveBeenCalled();
    expect(mockAggregateGroupByDuration).toHaveBeenCalledTimes(1);
    const call = mockAggregateGroupByDuration.mock.calls[0][0];
    expect(call.timeRangeFilter.startTime).toBe(new Date(anchor).toISOString());
    expect(call.timeRangeFilter.endTime).toBe(queryEndDate.toISOString());
    expect(call.timeRangeSlicer).toEqual({ duration: 'DAYS', length: 1 });
    // No dataOriginFilter — that would defeat HC's native cross-origin dedup.
    expect(call).not.toHaveProperty('dataOriginFilter');
    // Two pageSize:1 probes (first + last record), no per-day reads.
    expect(mockReadRecords).toHaveBeenCalledTimes(2);
  });

  test('splits a mid-window transition into two contiguous offset segments and folds the westward sliver', async () => {
    const off1 = deviceOffsetMinutesAt(new Date(2024, 0, 18, 20, 0, 0, 0));
    const off0 = off1 + 420;
    mockProbeTimeline([
      { start: new Date(2024, 0, 15, 6, 0, 0, 0), offsetMinutes: off0 },
      { start: new Date(2024, 0, 16, 4, 0, 0, 0), offsetMinutes: off0 },
      { start: new Date(2024, 0, 16, 14, 0, 0, 0), offsetMinutes: off1 },
      { start: new Date(2024, 0, 17, 10, 0, 0, 0), offsetMinutes: off1 },
      { start: new Date(2024, 0, 18, 20, 0, 0, 0), offsetMinutes: off1 },
    ]);
    const anchor = midnightAtOffset(2024, 1, 15, off0);
    const boundary = midnightAtOffset(2024, 1, 17, off1);
    mockAggregateGroupByDuration
      .mockResolvedValueOnce([
        durationBucket(anchor, { COUNT_TOTAL: 5000 }),
        durationBucket(anchor + DAY_MS, { COUNT_TOTAL: 6000 }),
        // 7h sliver between the old grid's end and the new boundary: the
        // extended evening of the day before the switch — folds into it.
        durationBucket(anchor + 2 * DAY_MS, { COUNT_TOTAL: 700 }),
      ])
      .mockResolvedValueOnce([
        durationBucket(boundary, { COUNT_TOTAL: 8000 }),
        durationBucket(boundary + DAY_MS, { COUNT_TOTAL: 900 }),
      ]);

    const endDate = localEndOfDay(2024, 1, 18);
    const queryEndDate = localMidnight(2024, 1, 19);
    const result = await getAggregatedStepsByDate(
      localMidnight(2024, 1, 15),
      endDate
    );

    expect(result).toEqual([
      {
        date: '2024-01-15',
        value: 5000,
        type: 'step',
        record_utc_offset_minutes: off0,
      },
      {
        date: '2024-01-16',
        value: 6700,
        type: 'step',
        record_utc_offset_minutes: off0,
      },
      {
        date: '2024-01-17',
        value: 8000,
        type: 'step',
        record_utc_offset_minutes: off1,
      },
      {
        date: '2024-01-18',
        value: 900,
        type: 'step',
        record_utc_offset_minutes: off1,
      },
    ]);
    expect(mockAggregateGroupByPeriod).not.toHaveBeenCalled();
    expect(mockAggregateGroupByDuration).toHaveBeenCalledTimes(2);
    const [first, second] = mockAggregateGroupByDuration.mock.calls.map(
      (c) => c[0]
    );
    // Segments must be contiguous at the switch day's new-zone midnight —
    // a gap loses records, an overlap double-counts them.
    expect(first.timeRangeFilter.startTime).toBe(
      new Date(anchor).toISOString()
    );
    expect(first.timeRangeFilter.endTime).toBe(
      new Date(boundary).toISOString()
    );
    expect(second.timeRangeFilter.startTime).toBe(
      new Date(boundary).toISOString()
    );
    expect(second.timeRangeFilter.endTime).toBe(queryEndDate.toISOString());
    // 2 edge probes + 2 binary-search probes for a 4-day window.
    expect(mockReadRecords).toHaveBeenCalledTimes(4);
  });

  test('keeps the whole window on the old anchor when the transition falls after the last midnight', async () => {
    const off1 = deviceOffsetMinutesAt(new Date(2024, 0, 16, 19, 30, 0, 0));
    const off0 = off1 + 420;
    mockProbeTimeline([
      { start: new Date(2024, 0, 15, 6, 0, 0, 0), offsetMinutes: off0 },
      { start: new Date(2024, 0, 16, 12, 0, 0, 0), offsetMinutes: off0 },
      { start: new Date(2024, 0, 16, 19, 30, 0, 0), offsetMinutes: off1 },
    ]);
    const anchor = midnightAtOffset(2024, 1, 15, off0);
    mockAggregateGroupByDuration.mockResolvedValue([
      durationBucket(anchor, { COUNT_TOTAL: 5000 }),
      durationBucket(anchor + DAY_MS, { COUNT_TOTAL: 6000 }),
      durationBucket(anchor + 2 * DAY_MS, { COUNT_TOTAL: 300 }),
    ]);

    const endDate = new Date(2024, 0, 16, 20, 0, 0, 0);
    const queryEndDate = localMidnight(2024, 1, 17);
    const result = await getAggregatedStepsByDate(
      localMidnight(2024, 1, 15),
      endDate
    );

    expect(result).toEqual([
      {
        date: '2024-01-15',
        value: 5000,
        type: 'step',
        record_utc_offset_minutes: off0,
      },
      {
        date: '2024-01-16',
        value: 6000,
        type: 'step',
        record_utc_offset_minutes: off0,
      },
    ]);
    expect(mockAggregateGroupByDuration).toHaveBeenCalledTimes(1);
    const call = mockAggregateGroupByDuration.mock.calls[0][0];
    expect(call.timeRangeFilter.startTime).toBe(new Date(anchor).toISOString());
    expect(call.timeRangeFilter.endTime).toBe(queryEndDate.toISOString());
  });

  test('falls back to device-zone buckets when offsets diverge without ending in the device zone', async () => {
    // A UTC-stamping exporter alongside correctly-stamped records looks like
    // a transition but isn't travel; re-bucketing would scramble a
    // stationary user's days.
    const deviceOffset = deviceOffsetMinutesAt(
      new Date(2024, 0, 16, 12, 0, 0, 0)
    );
    mockProbeTimeline([
      {
        start: new Date(2024, 0, 15, 6, 0, 0, 0),
        offsetMinutes: deviceOffset + 420,
      },
      {
        start: new Date(2024, 0, 16, 12, 0, 0, 0),
        offsetMinutes: deviceOffset + 120,
      },
    ]);
    mockAggregateGroupByPeriod.mockResolvedValue([
      periodBucket(2024, 1, 15, { COUNT_TOTAL: 4000 }),
    ]);

    const result = await getAggregatedStepsByDate(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 16)
    );

    expect(result).toEqual([
      {
        date: '2024-01-15',
        value: 4000,
        type: 'step',
        record_utc_offset_minutes: deviceOffset + 420,
      },
    ]);
    expect(mockAggregateGroupByDuration).not.toHaveBeenCalled();
    expect(mockAggregateGroupByPeriod).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['eastward', -1560],
    ['westward', +1560],
  ])(
    'falls back to device-zone buckets when the offset jump exceeds a day (%s)',
    async (_direction, offsetDelta) => {
      // A ≥24h offset jump (dateline hop) degenerates the day-window math in
      // both directions — eastward the segments invert, westward whole
      // misattributed buckets would fold into the pre-switch day. Bail out.
      const off1 = deviceOffsetMinutesAt(new Date(2024, 0, 16, 10, 0, 0, 0));
      const off0 = off1 + offsetDelta;
      mockProbeTimeline([
        { start: new Date(2024, 0, 15, 3, 0, 0, 0), offsetMinutes: off0 },
        { start: new Date(2024, 0, 16, 10, 0, 0, 0), offsetMinutes: off1 },
      ]);
      mockAggregateGroupByPeriod.mockResolvedValue([
        periodBucket(2024, 1, 15, { COUNT_TOTAL: 4000 }),
      ]);

      const result = await getAggregatedStepsByDate(
        localMidnight(2024, 1, 15),
        localEndOfDay(2024, 1, 16)
      );

      expect(result).toHaveLength(1);
      expect(mockAggregateGroupByDuration).not.toHaveBeenCalled();
      expect(mockAggregateGroupByPeriod).toHaveBeenCalledTimes(1);
    }
  );

  test('keeps device-zone buckets without an offset when the probe read fails', async () => {
    mockReadRecords.mockRejectedValue(new Error('probe failed'));
    mockAggregateGroupByPeriod.mockResolvedValue([
      periodBucket(2024, 1, 15, { COUNT_TOTAL: 4200 }),
    ]);

    const result = await getAggregatedStepsByDate(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 15)
    );

    expect(result).toEqual([{ date: '2024-01-15', value: 4200, type: 'step' }]);
    expect(mockAggregateGroupByPeriod).toHaveBeenCalledTimes(1);
  });
});

describe('alignToLocalDayStart', () => {
  test('returns a new Date rounded down to local midnight', () => {
    const input = new Date(2024, 0, 15, 14, 30, 45, 123);
    const aligned = alignToLocalDayStart(input);

    expect(aligned).not.toBe(input);
    expect(aligned.getHours()).toBe(0);
    expect(aligned.getMinutes()).toBe(0);
    expect(aligned.getSeconds()).toBe(0);
    expect(aligned.getMilliseconds()).toBe(0);
    expect(aligned.getFullYear()).toBe(2024);
    expect(aligned.getMonth()).toBe(0);
    expect(aligned.getDate()).toBe(15);
    // Source date is untouched.
    expect(input.getHours()).toBe(14);
  });
});

describe('getAggregatedActiveCaloriesByDate', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockReadRecords.mockResolvedValue(offsetlessProbeResult());
    mockAggregateGroupByPeriod.mockResolvedValue([]);
  });

  test.each(['TotalCaloriesBurned', 'BasalMetabolicRate'])(
    'previews native active energy alone if only %s is also readable',
    async (other) => {
      mockAggregateGroupByPeriod.mockResolvedValue([
        periodBucket(2024, 1, 15, {
          ACTIVE_CALORIES_TOTAL: { inKilocalories: 210 },
        }),
      ]);
      const result = await getAggregatedActiveCaloriesByDate(
        localMidnight(2024, 1, 15),
        localEndOfDay(2024, 1, 15),
        new Set(['ActiveCaloriesBurned', other])
      );
      expect(result).toEqual([
        { date: '2024-01-15', value: 210, type: 'active_calories' },
      ]);
      expect(mockAggregateGroupByPeriod).toHaveBeenCalledTimes(1);
      expect(mockAggregateGroupByPeriod).toHaveBeenCalledWith(
        expect.objectContaining({ recordType: 'ActiveCaloriesBurned' })
      );
    }
  );

  test('derives active calories without probing or aggregating the denied type', async () => {
    mockAggregateGroupByPeriod.mockImplementation(
      ({ recordType }: { recordType: string }) =>
        Promise.resolve([
          periodBucket(
            2024,
            1,
            15,
            recordType === 'TotalCaloriesBurned'
              ? { ENERGY_TOTAL: { inKilocalories: 2400 } }
              : { BASAL_CALORIES_TOTAL: { inKilocalories: 1750 } }
          ),
        ])
    );

    const records = await getAggregatedActiveCaloriesByDate(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 15),
      new Set(['TotalCaloriesBurned', 'BasalMetabolicRate'])
    );

    expect(records).toEqual([
      { date: '2024-01-15', value: 650, type: 'active_calories' },
    ]);
    expect(mockReadRecords.mock.calls.map(([type]) => type)).toEqual([
      'TotalCaloriesBurned',
      'BasalMetabolicRate',
    ]);
    expect(
      mockAggregateGroupByPeriod.mock.calls.map(
        ([request]) => request.recordType
      )
    ).toEqual(['TotalCaloriesBurned', 'BasalMetabolicRate']);
  });

  test('returns rounded kcal totals from the native aggregate', async () => {
    mockAggregateGroupByPeriod.mockResolvedValue([
      periodBucket(2024, 1, 15, {
        ACTIVE_CALORIES_TOTAL: { inKilocalories: 500.5 },
      }),
    ]);

    const result = await getAggregatedActiveCaloriesByDate(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 15)
    );

    expect(result).toEqual([
      { date: '2024-01-15', value: 501, type: 'active_calories' },
    ]);
    expect(mockAggregateGroupByPeriod).toHaveBeenCalledWith(
      expect.objectContaining({
        recordType: 'ActiveCaloriesBurned',
        timeRangeSlicer: { period: 'DAYS', length: 1 },
      })
    );
    expect(mockAggregateGroupByPeriod.mock.calls[0][0]).not.toHaveProperty(
      'dataOriginFilter'
    );
  });

  test('passes through native cross-origin dedup (regression for #1279)', async () => {
    // Same regression intent as Steps — assert the dedup value, not a sum.
    mockAggregateGroupByPeriod.mockResolvedValue([
      periodBucket(2024, 1, 15, {
        ACTIVE_CALORIES_TOTAL: { inKilocalories: 600 },
      }),
    ]);

    const result = await getAggregatedActiveCaloriesByDate(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 15)
    );

    expect(result[0].value).toBe(600);
  });

  test('skips buckets whose aggregate envelope is empty', async () => {
    mockAggregateGroupByPeriod.mockResolvedValue([
      periodBucket(2024, 1, 15, {}),
    ]);

    const result = await getAggregatedActiveCaloriesByDate(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 15)
    );

    expect(result).toEqual([]);
  });

  test('derives active calories from total minus basal when active is absent', async () => {
    mockAggregateGroupByPeriod.mockImplementation(
      ({ recordType }: { recordType: string }) => {
        if (recordType === 'TotalCaloriesBurned') {
          return Promise.resolve([
            periodBucket(2024, 1, 15, {
              ENERGY_TOTAL: { inKilocalories: 2400 },
            }),
          ]);
        }
        if (recordType === 'BasalMetabolicRate') {
          return Promise.resolve([
            periodBucket(2024, 1, 15, {
              BASAL_CALORIES_TOTAL: { inKilocalories: 1750 },
            }),
          ]);
        }
        return Promise.resolve([]);
      }
    );

    const result = await getAggregatedActiveCaloriesByDate(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 15)
    );

    expect(result).toEqual([
      { date: '2024-01-15', value: 650, type: 'active_calories' },
    ]);
  });

  test('does not replace a reported active-calorie aggregate', async () => {
    mockAggregateGroupByPeriod.mockImplementation(
      ({ recordType }: { recordType: string }) => {
        if (recordType === 'ActiveCaloriesBurned') {
          return Promise.resolve([
            periodBucket(2024, 1, 15, {
              ACTIVE_CALORIES_TOTAL: { inKilocalories: 525 },
            }),
          ]);
        }
        if (recordType === 'TotalCaloriesBurned') {
          return Promise.resolve([
            periodBucket(2024, 1, 15, {
              ENERGY_TOTAL: { inKilocalories: 2400 },
            }),
          ]);
        }
        return Promise.resolve([
          periodBucket(2024, 1, 15, {
            BASAL_CALORIES_TOTAL: { inKilocalories: 1750 },
          }),
        ]);
      }
    );

    const result = await getAggregatedActiveCaloriesByDate(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 15)
    );

    expect(result[0].value).toBe(525);
    expect(result).toHaveLength(1);
  });

  test('does not query basal calories when total has no dates missing from active', async () => {
    mockAggregateGroupByPeriod.mockImplementation(
      ({ recordType }: { recordType: string }) => {
        if (recordType === 'ActiveCaloriesBurned') {
          return Promise.resolve([
            periodBucket(2024, 1, 15, {
              ACTIVE_CALORIES_TOTAL: { inKilocalories: 525 },
            }),
          ]);
        }
        if (recordType === 'TotalCaloriesBurned') {
          return Promise.resolve([
            periodBucket(2024, 1, 15, {
              ENERGY_TOTAL: { inKilocalories: 2400 },
            }),
          ]);
        }
        return Promise.reject(new Error('Basal permission denied'));
      }
    );

    const result = await getAggregatedActiveCaloriesByDateDetailed(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 15)
    );

    expect(result).toEqual({
      records: [{ date: '2024-01-15', value: 525, type: 'active_calories' }],
    });
    expect(
      mockAggregateGroupByPeriod.mock.calls.map(
        (call: unknown[]) => (call[0] as { recordType: string }).recordType
      )
    ).not.toContain('BasalMetabolicRate');
  });

  test('does not surface an optional total-calorie error after the native active read succeeds', async () => {
    mockAggregateGroupByPeriod.mockImplementation(
      ({ recordType }: { recordType: string }) => {
        if (recordType === 'ActiveCaloriesBurned') {
          return Promise.resolve([
            periodBucket(2024, 1, 15, {
              ACTIVE_CALORIES_TOTAL: { inKilocalories: 525 },
            }),
          ]);
        }
        if (recordType === 'TotalCaloriesBurned') {
          return Promise.reject(new Error('Total permission denied'));
        }
        return Promise.resolve([]);
      }
    );

    const result = await getAggregatedActiveCaloriesByDateDetailed(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 15)
    );

    expect(result).toEqual({
      records: [{ date: '2024-01-15', value: 525, type: 'active_calories' }],
    });
  });

  test('surfaces a total-calorie error when native active coverage is only partial', async () => {
    mockAggregateGroupByPeriod.mockImplementation(
      ({ recordType }: { recordType: string }) => {
        if (recordType === 'ActiveCaloriesBurned') {
          return Promise.resolve([
            periodBucket(2024, 1, 15, {
              ACTIVE_CALORIES_TOTAL: { inKilocalories: 525 },
            }),
          ]);
        }
        if (recordType === 'TotalCaloriesBurned') {
          return Promise.reject(new Error('Total read failed'));
        }
        return Promise.resolve([]);
      }
    );

    const result = await getAggregatedActiveCaloriesByDateDetailed(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 16)
    );

    expect(result.records).toEqual([
      { date: '2024-01-15', value: 525, type: 'active_calories' },
    ]);
    expect(result.error).toContain('Total read failed');
  });

  test('derives only dates missing from a partial active-calorie aggregate', async () => {
    mockAggregateGroupByPeriod.mockImplementation(
      ({ recordType }: { recordType: string }) => {
        if (recordType === 'ActiveCaloriesBurned') {
          return Promise.resolve([
            periodBucket(2024, 1, 15, {
              ACTIVE_CALORIES_TOTAL: { inKilocalories: 525 },
            }),
          ]);
        }
        if (recordType === 'TotalCaloriesBurned') {
          return Promise.resolve([
            periodBucket(2024, 1, 16, {
              ENERGY_TOTAL: { inKilocalories: 2400 },
            }),
          ]);
        }
        return Promise.resolve([
          periodBucket(2024, 1, 16, {
            BASAL_CALORIES_TOTAL: { inKilocalories: 1750 },
          }),
        ]);
      }
    );

    const result = await getAggregatedActiveCaloriesByDate(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 16)
    );

    expect(result).toEqual([
      { date: '2024-01-15', value: 525, type: 'active_calories' },
      { date: '2024-01-16', value: 650, type: 'active_calories' },
    ]);
  });

  test('propagates an active-read error even when fallback rows are derived', async () => {
    mockAggregateGroupByPeriod.mockImplementation(
      ({ recordType }: { recordType: string }) => {
        if (recordType === 'ActiveCaloriesBurned') {
          return Promise.reject(new Error('Active permission denied'));
        }
        if (recordType === 'TotalCaloriesBurned') {
          return Promise.resolve([
            periodBucket(2024, 1, 15, {
              ENERGY_TOTAL: { inKilocalories: 2400 },
            }),
          ]);
        }
        return Promise.resolve([
          periodBucket(2024, 1, 15, {
            BASAL_CALORIES_TOTAL: { inKilocalories: 1750 },
          }),
        ]);
      }
    );

    const result = await getAggregatedActiveCaloriesByDateDetailed(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 15)
    );

    expect(result.records).toEqual([
      { date: '2024-01-15', value: 650, type: 'active_calories' },
    ]);
    expect(result.error).toContain('Active permission denied');
  });

  test('returns empty records when the native aggregate call fails', async () => {
    mockAggregateGroupByPeriod.mockRejectedValue(new Error('HC unavailable'));

    const result = await getAggregatedActiveCaloriesByDate(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 15)
    );

    expect(result).toEqual([]);
  });
});

describe('enrichExerciseSessions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  const makeSession = (overrides: Record<string, unknown> = {}) => ({
    startTime: '2024-01-15T10:00:00Z',
    endTime: '2024-01-15T11:00:00Z',
    metadata: { dataOrigin: 'com.fitbit' },
    ...overrides,
  });

  test('returns empty array for empty input', async () => {
    const result = await enrichExerciseSessions(
      [],
      createTelemetryRunContext()
    );
    expect(result).toEqual([]);
    expect(mockAggregateRecord).not.toHaveBeenCalled();
  });

  test('attaches ActiveCaloriesBurned when available', async () => {
    mockAggregateRecord.mockImplementation(
      ({ recordType }: { recordType: string }) => {
        if (recordType === 'ActiveCaloriesBurned') {
          return Promise.resolve({
            ACTIVE_CALORIES_TOTAL: { inKilocalories: 350 },
          });
        }
        if (recordType === 'Distance') {
          return Promise.resolve({ DISTANCE: { inMeters: 5000 } });
        }
        return Promise.resolve({});
      }
    );

    const result = await enrichExerciseSessions(
      [makeSession()],
      createTelemetryRunContext()
    );

    expect(result[0]).toMatchObject({
      energy: { inKilocalories: 350 },
      distance: { inMeters: 5000 },
    });
  });

  test('attaches only steps associated with the exercise session source', async () => {
    mockAggregateRecord.mockImplementation(
      (request: { recordType: string; dataOriginFilter?: string[] }) => {
        if (request.recordType === 'Steps') {
          return Promise.resolve({ COUNT_TOTAL: 6123 });
        }
        return Promise.resolve({});
      }
    );

    const result = await enrichExerciseSessions(
      [makeSession()],
      createTelemetryRunContext()
    );

    expect(result[0]).toMatchObject({ steps: 6123 });
    expect(mockAggregateRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        recordType: 'Steps',
        dataOriginFilter: ['com.fitbit'],
      })
    );
  });

  test('does not attach incidental steps when the workout source reports none', async () => {
    mockAggregateRecord.mockImplementation(
      (request: { recordType: string; dataOriginFilter?: string[] }) => {
        if (request.recordType === 'Steps') {
          return Promise.resolve({ COUNT_TOTAL: 0 });
        }
        return Promise.resolve({});
      }
    );

    const hevySession = makeSession({
      exerciseType: 70,
      metadata: { dataOrigin: 'com.hevy' },
    });
    const result = await enrichExerciseSessions(
      [hevySession],
      createTelemetryRunContext()
    );

    expect(result[0]).not.toHaveProperty('steps');
    const stepRequests = mockAggregateRecord.mock.calls
      .map(([request]) => request)
      .filter((request) => request.recordType === 'Steps');
    expect(stepRequests).toEqual([
      expect.objectContaining({ dataOriginFilter: ['com.hevy'] }),
    ]);
  });

  test('falls back to TotalCaloriesBurned when ActiveCaloriesBurned returns 0 (Android bridge default)', async () => {
    mockAggregateRecord.mockImplementation(
      ({ recordType }: { recordType: string }) => {
        if (recordType === 'ActiveCaloriesBurned') {
          // Android bridge defaults missing data to 0.0
          return Promise.resolve({
            ACTIVE_CALORIES_TOTAL: { inKilocalories: 0 },
          });
        }
        if (recordType === 'TotalCaloriesBurned') {
          return Promise.resolve({ ENERGY_TOTAL: { inKilocalories: 380 } });
        }
        if (recordType === 'Distance') {
          return Promise.resolve({});
        }
        return Promise.resolve({});
      }
    );

    const result = await enrichExerciseSessions(
      [makeSession()],
      createTelemetryRunContext()
    );

    expect(result[0]).toMatchObject({
      energy: { inKilocalories: 380 },
    });
  });

  test('falls back to TotalCaloriesBurned when ActiveCaloriesBurned returns nothing', async () => {
    mockAggregateRecord.mockImplementation(
      ({ recordType }: { recordType: string }) => {
        if (recordType === 'ActiveCaloriesBurned') {
          return Promise.resolve({}); // No ACTIVE_CALORIES_TOTAL
        }
        if (recordType === 'TotalCaloriesBurned') {
          return Promise.resolve({ ENERGY_TOTAL: { inKilocalories: 420 } });
        }
        if (recordType === 'Distance') {
          return Promise.resolve({});
        }
        return Promise.resolve({});
      }
    );

    const result = await enrichExerciseSessions(
      [makeSession()],
      createTelemetryRunContext()
    );

    expect(result[0]).toMatchObject({
      energy: { inKilocalories: 420 },
    });
  });

  test('falls back to TotalCaloriesBurned when ActiveCaloriesBurned rejects', async () => {
    mockAggregateRecord.mockImplementation(
      ({ recordType }: { recordType: string }) => {
        if (recordType === 'ActiveCaloriesBurned') {
          return Promise.reject(new Error('Permission denied'));
        }
        if (recordType === 'TotalCaloriesBurned') {
          return Promise.resolve({ ENERGY_TOTAL: { inKilocalories: 200 } });
        }
        if (recordType === 'Distance') {
          return Promise.resolve({});
        }
        return Promise.resolve({});
      }
    );

    const result = await enrichExerciseSessions(
      [makeSession()],
      createTelemetryRunContext()
    );

    expect(result[0]).toMatchObject({
      energy: { inKilocalories: 200 },
    });
  });

  test.each([
    'ActiveCaloriesBurned',
    'TotalCaloriesBurned',
    'BasalMetabolicRate',
  ])('rejects an asynchronous %s calorie read failure', async (failedType) => {
    const failure = new Error('Binder transaction failed');
    mockAggregateRecord.mockImplementation(
      ({ recordType }: { recordType: string }) => {
        if (recordType === failedType) return Promise.reject(failure);
        if (recordType === 'ActiveCaloriesBurned') {
          return Promise.resolve({
            ACTIVE_CALORIES_TOTAL: { inKilocalories: 0 },
          });
        }
        if (recordType === 'TotalCaloriesBurned') {
          return Promise.resolve({ ENERGY_TOTAL: { inKilocalories: 75 } });
        }
        if (recordType === 'BasalMetabolicRate') {
          return Promise.resolve({
            BASAL_CALORIES_TOTAL: { inKilocalories: 75 },
          });
        }
        return Promise.resolve({});
      }
    );

    await expect(
      enrichExerciseSessions([makeSession()], createTelemetryRunContext())
    ).rejects.toBe(failure);
  });

  test.each([
    ['ActiveCaloriesBurned', 'API call quota exceeded'],
    ['TotalCaloriesBurned', 'Health Connect client is not initialized'],
  ])(
    'rejects an asynchronous fallback %s failure',
    async (failedType, message) => {
      const failure = new Error(message);
      mockAggregateRecord.mockImplementation(
        ({
          recordType,
          dataOriginFilter,
        }: {
          recordType: string;
          dataOriginFilter?: string[];
        }) => {
          if (!dataOriginFilter && recordType === failedType) {
            return Promise.reject(failure);
          }
          if (recordType === 'ActiveCaloriesBurned') {
            return Promise.resolve({
              ACTIVE_CALORIES_TOTAL: { inKilocalories: 0 },
            });
          }
          if (recordType === 'TotalCaloriesBurned') {
            return Promise.resolve({ ENERGY_TOTAL: { inKilocalories: 75 } });
          }
          if (recordType === 'BasalMetabolicRate') {
            return Promise.resolve({
              BASAL_CALORIES_TOTAL: { inKilocalories: 75 },
            });
          }
          return Promise.resolve({});
        }
      );

      await expect(
        enrichExerciseSessions([makeSession()], createTelemetryRunContext())
      ).rejects.toBe(failure);
    }
  );

  test.each<[string, string, number]>([
    ['ActiveCaloriesBurned', 'Permission denied', 225],
    ['TotalCaloriesBurned', 'Record type is not supported', 200],
    ['BasalMetabolicRate', 'SecurityException: permission denied', 200],
  ])(
    'keeps the optional %s fallback when access is unavailable',
    async (unavailableType, message, expectedCalories) => {
      mockAggregateRecord.mockImplementation(
        ({ recordType }: { recordType: string }) => {
          if (recordType === unavailableType) {
            return Promise.reject(new Error(message));
          }
          if (recordType === 'ActiveCaloriesBurned') {
            return Promise.resolve({
              ACTIVE_CALORIES_TOTAL: { inKilocalories: 200 },
            });
          }
          if (recordType === 'TotalCaloriesBurned') {
            return Promise.resolve({ ENERGY_TOTAL: { inKilocalories: 300 } });
          }
          if (recordType === 'BasalMetabolicRate') {
            return Promise.resolve({
              BASAL_CALORIES_TOTAL: { inKilocalories: 75 },
            });
          }
          return Promise.resolve({});
        }
      );

      const result = await enrichExerciseSessions(
        [makeSession()],
        createTelemetryRunContext()
      );
      expect(result[0]).toMatchObject({
        energy: { inKilocalories: expectedCalories },
      });
    }
  );

  test.each([
    'PERMISSION_ERROR',
    'AGGREGATION_NOT_SUPPORTED',
    'SDK_VERSION_ERROR',
  ])(
    'keeps active calories when optional basal access fails with code %s',
    async (code) => {
      mockAggregateRecord.mockImplementation(
        ({ recordType }: { recordType: string }) => {
          if (recordType === 'BasalMetabolicRate') {
            return Promise.reject(
              Object.assign(new Error('Native read failed'), { code })
            );
          }
          if (recordType === 'ActiveCaloriesBurned') {
            return Promise.resolve({
              ACTIVE_CALORIES_TOTAL: { inKilocalories: 200 },
            });
          }
          if (recordType === 'TotalCaloriesBurned') {
            return Promise.resolve({ ENERGY_TOTAL: { inKilocalories: 300 } });
          }
          return Promise.resolve({});
        }
      );

      const result = await enrichExerciseSessions(
        [makeSession()],
        createTelemetryRunContext()
      );
      expect(result[0]).toMatchObject({ energy: { inKilocalories: 200 } });
    }
  );

  test('keeps valid calories when optional distance and step reads fail', async () => {
    mockAggregateRecord.mockImplementation(
      ({ recordType }: { recordType: string }) => {
        if (recordType === 'Distance' || recordType === 'Steps') {
          return Promise.reject(new Error('Binder transaction failed'));
        }
        if (recordType === 'ActiveCaloriesBurned') {
          return Promise.resolve({
            ACTIVE_CALORIES_TOTAL: { inKilocalories: 200 },
          });
        }
        if (recordType === 'TotalCaloriesBurned') {
          return Promise.resolve({ ENERGY_TOTAL: { inKilocalories: 300 } });
        }
        return Promise.resolve({
          BASAL_CALORIES_TOTAL: { inKilocalories: 75 },
        });
      }
    );

    const result = await enrichExerciseSessions(
      [makeSession()],
      createTelemetryRunContext()
    );
    expect(result[0]).toMatchObject({ energy: { inKilocalories: 225 } });
  });

  test('leaves record untouched when both calorie aggregates return 0', async () => {
    mockAggregateRecord.mockImplementation(
      ({ recordType }: { recordType: string }) => {
        if (recordType === 'ActiveCaloriesBurned') {
          return Promise.resolve({
            ACTIVE_CALORIES_TOTAL: { inKilocalories: 0 },
          });
        }
        if (recordType === 'TotalCaloriesBurned') {
          return Promise.resolve({ ENERGY_TOTAL: { inKilocalories: 0 } });
        }
        if (recordType === 'Distance') {
          return Promise.resolve({});
        }
        return Promise.resolve({});
      }
    );

    const session = makeSession();
    const result = await enrichExerciseSessions(
      [session],
      createTelemetryRunContext()
    );

    expect(result[0]).toEqual(session);
  });

  test('leaves record untouched when both calorie sources return nothing', async () => {
    mockAggregateRecord.mockResolvedValue({});

    const session = makeSession();
    const result = await enrichExerciseSessions(
      [session],
      createTelemetryRunContext()
    );

    expect(result[0]).toEqual(session);
  });

  test('leaves record untouched when all aggregate calls fail', async () => {
    mockAggregateRecord.mockRejectedValue(new Error('Permission denied'));

    const session = makeSession();
    const result = await enrichExerciseSessions(
      [session],
      createTelemetryRunContext()
    );

    expect(result[0]).toEqual(session);
  });

  test('skips records without startTime or endTime', async () => {
    const incompleteSession = { metadata: { dataOrigin: 'com.fitbit' } };

    const result = await enrichExerciseSessions(
      [incompleteSession],
      createTelemetryRunContext()
    );

    expect(result[0]).toEqual(incompleteSession);
    expect(mockAggregateRecord).not.toHaveBeenCalled();
  });

  test('does not enrich records with invalid time ranges', async () => {
    const invalidSession = makeSession({
      startTime: '2024-01-15T11:00:00Z',
      endTime: '2024-01-15T10:00:00Z',
    });

    const result = await enrichExerciseSessions(
      [invalidSession],
      createTelemetryRunContext()
    );

    expect(result[0]).toEqual(invalidSession);
    expect(mockAggregateRecord).not.toHaveBeenCalled();
  });

  test('keeps complete calorie, distance, and step aggregates scoped to the session origin', async () => {
    mockAggregateRecord.mockImplementation(
      ({ recordType }: { recordType: string }) => {
        if (recordType === 'ActiveCaloriesBurned') {
          return Promise.resolve({
            ACTIVE_CALORIES_TOTAL: { inKilocalories: 300 },
          });
        }
        if (recordType === 'TotalCaloriesBurned') {
          return Promise.resolve({ ENERGY_TOTAL: { inKilocalories: 350 } });
        }
        return Promise.resolve({ DISTANCE: { inMeters: 5000 } });
      }
    );

    const result = await enrichExerciseSessions(
      [makeSession({ metadata: { dataOrigin: 'com.ohealth' } })],
      createTelemetryRunContext()
    );

    const requests = mockAggregateRecord.mock.calls.map(
      (call: unknown[]) =>
        call[0] as {
          recordType: string;
          dataOriginFilter?: string[];
        }
    );
    expect(requests).toHaveLength(7);
    expect(
      requests.find((request) => request.recordType === 'BasalMetabolicRate')
    ).not.toHaveProperty('dataOriginFilter');
    expect(
      requests
        .filter((request) => request.recordType !== 'BasalMetabolicRate')
        .every((request) => request.dataOriginFilter?.[0] === 'com.ohealth')
    ).toBe(true);
    expect(requests.map((request) => request.recordType)).toEqual(
      expect.arrayContaining(['ElevationGained', 'FloorsClimbed'])
    );
    expect(result[0]).toMatchObject({
      energy: { inKilocalories: 300 },
      distance: { inMeters: 5000 },
    });
  });

  test('uses total minus basal calories when it exceeds a low Hevy active value', async () => {
    mockAggregateRecord.mockImplementation(
      ({ recordType }: { recordType: string }) => {
        if (recordType === 'ActiveCaloriesBurned') {
          return Promise.resolve({
            ACTIVE_CALORIES_TOTAL: { inKilocalories: 71 },
            dataOrigins: ['com.hevy'],
          });
        }
        if (recordType === 'TotalCaloriesBurned') {
          return Promise.resolve({
            ENERGY_TOTAL: { inKilocalories: 180 },
            dataOrigins: ['com.hevy'],
          });
        }
        if (recordType === 'BasalMetabolicRate') {
          return Promise.resolve({
            BASAL_CALORIES_TOTAL: { inKilocalories: 60 },
            dataOrigins: ['com.samsung.android.app.health'],
          });
        }
        return Promise.resolve({ dataOrigins: [] });
      }
    );

    const result = await enrichExerciseSessions(
      [
        makeSession({
          startTime: '2024-01-15T10:00:00Z',
          endTime: '2024-01-15T10:57:00Z',
          metadata: { dataOrigin: 'com.hevy' },
        }),
      ],
      createTelemetryRunContext()
    );

    expect(
      (result[0] as { energy: { inKilocalories: number } }).energy
    ).toEqual({ inKilocalories: 120 });
  });

  test('ignores an implausible synthesized basal aggregate (issue #2382: 66-min Samsung table tennis)', async () => {
    mockAggregateRecord.mockImplementation(
      ({ recordType }: { recordType: string }) => {
        if (recordType === 'TotalCaloriesBurned') {
          return Promise.resolve({
            ENERGY_TOTAL: { inKilocalories: 606 },
            dataOrigins: ['com.sec.android.app.shealth'],
          });
        }
        if (recordType === 'BasalMetabolicRate') {
          return Promise.resolve({
            BASAL_CALORIES_TOTAL: { inKilocalories: 512.2 },
          });
        }
        return Promise.resolve({ dataOrigins: [] });
      }
    );

    const result = await enrichExerciseSessions(
      [
        makeSession({
          startTime: '2026-09-19T10:04:00Z',
          endTime: '2026-09-19T11:10:27Z',
          metadata: { dataOrigin: 'com.sec.android.app.shealth' },
        }),
      ],
      createTelemetryRunContext()
    );

    expect(
      (result[0] as { energy: { inKilocalories: number } }).energy
    ).toEqual({ inKilocalories: 606 });
  });

  test('uses total calories as active energy when the basal aggregate is zero', async () => {
    mockAggregateRecord.mockImplementation(
      ({ recordType }: { recordType: string }) => {
        if (recordType === 'ActiveCaloriesBurned') {
          return Promise.resolve({
            ACTIVE_CALORIES_TOTAL: { inKilocalories: 100 },
          });
        }
        if (recordType === 'TotalCaloriesBurned') {
          return Promise.resolve({ ENERGY_TOTAL: { inKilocalories: 180 } });
        }
        if (recordType === 'BasalMetabolicRate') {
          return Promise.resolve({
            BASAL_CALORIES_TOTAL: { inKilocalories: 0 },
          });
        }
        return Promise.resolve({});
      }
    );

    const result = await enrichExerciseSessions(
      [
        makeSession({
          startTime: '2024-01-15T10:00:00Z',
          endTime: '2024-01-15T10:57:00Z',
        }),
      ],
      createTelemetryRunContext()
    );

    expect(
      (result[0] as { energy: { inKilocalories: number } }).energy
    ).toEqual({ inKilocalories: 180 });
    expect(mockAggregateRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        recordType: 'BasalMetabolicRate',
        timeRangeFilter: {
          operator: 'between',
          startTime: '2024-01-15T10:00:00Z',
          endTime: '2024-01-15T10:57:00Z',
        },
      })
    );
  });

  test.each([75, 80])(
    'preserves zero active energy for 75 kcal total and basal %s within the resting-rate cap',
    async (basal) => {
      mockAggregateRecord.mockImplementation(
        ({ recordType }: { recordType: string }) => {
          if (recordType === 'ActiveCaloriesBurned') {
            return Promise.resolve({
              ACTIVE_CALORIES_TOTAL: { inKilocalories: 0 },
            });
          }
          if (recordType === 'TotalCaloriesBurned') {
            return Promise.resolve({ ENERGY_TOTAL: { inKilocalories: 75 } });
          }
          if (recordType === 'BasalMetabolicRate') {
            return Promise.resolve({
              BASAL_CALORIES_TOTAL: { inKilocalories: basal },
            });
          }
          return Promise.resolve({});
        }
      );

      const result = await enrichExerciseSessions(
        [makeSession({ exerciseType: 70 })],
        createTelemetryRunContext()
      );

      expect(result[0]).toMatchObject({ energy: { inKilocalories: 0 } });
    }
  );

  test('keeps the legacy total fallback when basal exceeds the resting-rate cap', async () => {
    mockAggregateRecord.mockImplementation(
      ({ recordType }: { recordType: string }) => {
        if (recordType === 'ActiveCaloriesBurned') {
          return Promise.resolve({});
        }
        if (recordType === 'TotalCaloriesBurned') {
          return Promise.resolve({ ENERGY_TOTAL: { inKilocalories: 180 } });
        }
        if (recordType === 'BasalMetabolicRate') {
          return Promise.resolve({
            BASAL_CALORIES_TOTAL: { inKilocalories: 180 },
          });
        }
        return Promise.resolve({});
      }
    );

    const result = await enrichExerciseSessions(
      [
        makeSession({
          startTime: '2024-01-15T10:00:00Z',
          endTime: '2024-01-15T10:57:00Z',
        }),
      ],
      createTelemetryRunContext()
    );

    expect(
      (result[0] as { energy: { inKilocalories: number } }).energy
    ).toEqual({ inKilocalories: 180 });
  });

  test('keeps the legacy active selection when the optional basal read fails', async () => {
    mockAggregateRecord.mockImplementation(
      ({ recordType }: { recordType: string }) => {
        if (recordType === 'ActiveCaloriesBurned') {
          return Promise.resolve({
            ACTIVE_CALORIES_TOTAL: { inKilocalories: 71 },
          });
        }
        if (recordType === 'TotalCaloriesBurned') {
          return Promise.resolve({ ENERGY_TOTAL: { inKilocalories: 180 } });
        }
        if (recordType === 'BasalMetabolicRate') {
          return Promise.reject(new Error('Basal permission denied'));
        }
        return Promise.resolve({});
      }
    );

    const result = await enrichExerciseSessions(
      [
        makeSession({
          startTime: '2024-01-15T10:00:00Z',
          endTime: '2024-01-15T10:57:00Z',
        }),
      ],
      createTelemetryRunContext()
    );

    expect(
      (result[0] as { energy: { inKilocalories: number } }).energy
    ).toEqual({ inKilocalories: 71 });
  });

  test('uses cross-origin calories when the Hevy-scoped pair is incomplete', async () => {
    mockAggregateRecord.mockImplementation(
      (request: { recordType: string; dataOriginFilter?: string[] }) => {
        if (request.recordType === 'ActiveCaloriesBurned') {
          return Promise.resolve({
            ACTIVE_CALORIES_TOTAL: { inKilocalories: 50 },
          });
        }
        if (request.recordType === 'TotalCaloriesBurned') {
          return Promise.resolve(
            request.dataOriginFilter
              ? {}
              : { ENERGY_TOTAL: { inKilocalories: 307 } }
          );
        }
        return Promise.resolve({});
      }
    );

    const result = await enrichExerciseSessions(
      [
        makeSession({
          startTime: '2024-01-15T10:00:00Z',
          endTime: '2024-01-15T10:40:00Z',
          metadata: { dataOrigin: 'app.hevy' },
        }),
      ],
      createTelemetryRunContext()
    );

    expect(
      (result[0] as { energy: { inKilocalories: number } }).energy
    ).toEqual({ inKilocalories: 307 });
    const calorieRequests = mockAggregateRecord.mock.calls
      .map(
        (call: unknown[]) =>
          call[0] as { recordType: string; dataOriginFilter?: string[] }
      )
      .filter(
        (request) =>
          request.recordType === 'ActiveCaloriesBurned' ||
          request.recordType === 'TotalCaloriesBurned'
      );
    expect(calorieRequests).toEqual([
      expect.objectContaining({
        recordType: 'ActiveCaloriesBurned',
        dataOriginFilter: ['app.hevy'],
      }),
      expect.objectContaining({
        recordType: 'TotalCaloriesBurned',
        dataOriginFilter: ['app.hevy'],
      }),
      expect.objectContaining({ recordType: 'ActiveCaloriesBurned' }),
      expect.objectContaining({ recordType: 'TotalCaloriesBurned' }),
    ]);
    expect(calorieRequests[2]).not.toHaveProperty('dataOriginFilter');
    expect(calorieRequests[3]).not.toHaveProperty('dataOriginFilter');
  });

  test('uses cross-origin calories when the scoped pair fails the session ratio check', async () => {
    mockAggregateRecord.mockImplementation(
      (request: { recordType: string; dataOriginFilter?: string[] }) => {
        if (request.recordType === 'ActiveCaloriesBurned') {
          return Promise.resolve({
            ACTIVE_CALORIES_TOTAL: {
              inKilocalories: request.dataOriginFilter ? 20 : 45,
            },
          });
        }
        if (request.recordType === 'TotalCaloriesBurned') {
          return Promise.resolve({
            ENERGY_TOTAL: {
              inKilocalories: request.dataOriginFilter ? 150 : 307,
            },
          });
        }
        return Promise.resolve({});
      }
    );

    const result = await enrichExerciseSessions(
      [
        makeSession({
          startTime: '2024-01-15T10:00:00Z',
          endTime: '2024-01-15T10:40:00Z',
          metadata: { dataOrigin: 'app.hevy' },
        }),
      ],
      createTelemetryRunContext()
    );

    expect(
      (result[0] as { energy: { inKilocalories: number } }).energy
    ).toEqual({ inKilocalories: 307 });
    const calorieRequests = mockAggregateRecord.mock.calls
      .map(
        (call: unknown[]) =>
          call[0] as { recordType: string; dataOriginFilter?: string[] }
      )
      .filter(
        (request) =>
          request.recordType === 'ActiveCaloriesBurned' ||
          request.recordType === 'TotalCaloriesBurned'
      );
    expect(calorieRequests).toHaveLength(4);
    expect(
      calorieRequests
        .slice(0, 2)
        .every((request) => request.dataOriginFilter?.[0] === 'app.hevy')
    ).toBe(true);
    expect(
      calorieRequests
        .slice(2)
        .every((request) => request.dataOriginFilter == null)
    ).toBe(true);
  });

  test('rejects scoped active calories above total and retries across origins', async () => {
    mockAggregateRecord.mockImplementation(
      (request: { recordType: string; dataOriginFilter?: string[] }) => {
        if (request.recordType === 'ActiveCaloriesBurned') {
          return Promise.resolve({
            ACTIVE_CALORIES_TOTAL: {
              inKilocalories: request.dataOriginFilter ? 400 : 320,
            },
          });
        }
        if (request.recordType === 'TotalCaloriesBurned') {
          return Promise.resolve({
            ENERGY_TOTAL: {
              inKilocalories: request.dataOriginFilter ? 300 : 350,
            },
          });
        }
        return Promise.resolve({});
      }
    );

    const result = await enrichExerciseSessions(
      [makeSession({ metadata: { dataOrigin: 'app.hevy' } })],
      createTelemetryRunContext()
    );

    expect(
      (result[0] as { energy: { inKilocalories: number } }).energy
    ).toEqual({ inKilocalories: 320 });
    const calorieRequests = mockAggregateRecord.mock.calls
      .map(
        (call: unknown[]) =>
          call[0] as { recordType: string; dataOriginFilter?: string[] }
      )
      .filter(
        (request) =>
          request.recordType === 'ActiveCaloriesBurned' ||
          request.recordType === 'TotalCaloriesBurned'
      );
    expect(calorieRequests).toHaveLength(4);
  });

  test('subtracts basal energy when ActiveCaloriesBurned is a tiny passive fragment (issue #1296: 41-min walk)', async () => {
    mockAggregateRecord.mockImplementation(
      ({ recordType }: { recordType: string }) => {
        if (recordType === 'ActiveCaloriesBurned') {
          return Promise.resolve({
            ACTIVE_CALORIES_TOTAL: { inKilocalories: 43.5 },
          });
        }
        if (recordType === 'TotalCaloriesBurned') {
          return Promise.resolve({ ENERGY_TOTAL: { inKilocalories: 265 } });
        }
        if (recordType === 'BasalMetabolicRate') {
          return Promise.resolve({
            BASAL_CALORIES_TOTAL: { inKilocalories: 45 },
          });
        }
        return Promise.resolve({});
      }
    );

    // 41-minute walk
    const result = await enrichExerciseSessions(
      [
        makeSession({
          startTime: '2024-01-15T10:00:00Z',
          endTime: '2024-01-15T10:41:00Z',
        }),
      ],
      createTelemetryRunContext()
    );

    expect(
      (result[0] as { energy: { inKilocalories: number } }).energy
    ).toEqual({ inKilocalories: 220 });
  });

  test('prefers TotalCaloriesBurned when ActiveCaloriesBurned is near-zero passive noise (issue #1296: indoor bike)', async () => {
    mockAggregateRecord.mockImplementation(
      ({ recordType }: { recordType: string }) => {
        if (recordType === 'ActiveCaloriesBurned') {
          return Promise.resolve({
            ACTIVE_CALORIES_TOTAL: { inKilocalories: 2.4 },
          });
        }
        if (recordType === 'TotalCaloriesBurned') {
          return Promise.resolve({ ENERGY_TOTAL: { inKilocalories: 314 } });
        }
        return Promise.resolve({});
      }
    );

    // 35-minute indoor bike
    const result = await enrichExerciseSessions(
      [
        makeSession({
          startTime: '2024-01-15T10:00:00Z',
          endTime: '2024-01-15T10:35:00Z',
        }),
      ],
      createTelemetryRunContext()
    );

    expect(
      (result[0] as { energy: { inKilocalories: number } }).energy
    ).toEqual({ inKilocalories: 314 });
  });

  test('keeps ActiveCaloriesBurned when its ratio to TotalCaloriesBurned is high (issue #593: Garmin BMR exclusion)', async () => {
    mockAggregateRecord.mockImplementation(
      ({ recordType }: { recordType: string }) => {
        if (recordType === 'ActiveCaloriesBurned') {
          return Promise.resolve({
            ACTIVE_CALORIES_TOTAL: { inKilocalories: 337 },
          });
        }
        if (recordType === 'TotalCaloriesBurned') {
          return Promise.resolve({ ENERGY_TOTAL: { inKilocalories: 385 } });
        }
        if (recordType === 'BasalMetabolicRate') {
          return Promise.resolve({
            BASAL_CALORIES_TOTAL: { inKilocalories: 48 },
          });
        }
        return Promise.resolve({});
      }
    );

    const result = await enrichExerciseSessions(
      [makeSession()],
      createTelemetryRunContext()
    );

    expect(
      (result[0] as { energy: { inKilocalories: number } }).energy
    ).toEqual({ inKilocalories: 337 });
  });

  test('keeps ActiveCaloriesBurned at the exact ratio=0.5 boundary', async () => {
    mockAggregateRecord.mockImplementation(
      ({ recordType }: { recordType: string }) => {
        if (recordType === 'ActiveCaloriesBurned') {
          return Promise.resolve({
            ACTIVE_CALORIES_TOTAL: { inKilocalories: 200 },
          });
        }
        if (recordType === 'TotalCaloriesBurned') {
          return Promise.resolve({ ENERGY_TOTAL: { inKilocalories: 400 } });
        }
        return Promise.resolve({});
      }
    );

    const result = await enrichExerciseSessions(
      [makeSession()],
      createTelemetryRunContext()
    );

    expect(
      (result[0] as { energy: { inKilocalories: number } }).energy
    ).toEqual({ inKilocalories: 200 });
  });

  test('keeps ActiveCaloriesBurned when delta is plausible BMR for the duration even if ratio is below 0.5', async () => {
    mockAggregateRecord.mockImplementation(
      ({ recordType }: { recordType: string }) => {
        if (recordType === 'ActiveCaloriesBurned') {
          return Promise.resolve({
            ACTIVE_CALORIES_TOTAL: { inKilocalories: 100 },
          });
        }
        if (recordType === 'TotalCaloriesBurned') {
          return Promise.resolve({ ENERGY_TOTAL: { inKilocalories: 180 } });
        }
        return Promise.resolve({});
      }
    );

    // 60-minute session: cap = 120, delta = 80 → passes OR-clause
    const result = await enrichExerciseSessions(
      [
        makeSession({
          startTime: '2024-01-15T10:00:00Z',
          endTime: '2024-01-15T11:00:00Z',
        }),
      ],
      createTelemetryRunContext()
    );

    expect(
      (result[0] as { energy: { inKilocalories: number } }).energy
    ).toEqual({ inKilocalories: 100 });
  });

  test('falls back to TotalCaloriesBurned when delta exceeds plausible BMR for the duration', async () => {
    mockAggregateRecord.mockImplementation(
      ({ recordType }: { recordType: string }) => {
        if (recordType === 'ActiveCaloriesBurned') {
          return Promise.resolve({
            ACTIVE_CALORIES_TOTAL: { inKilocalories: 20 },
          });
        }
        if (recordType === 'TotalCaloriesBurned') {
          return Promise.resolve({ ENERGY_TOTAL: { inKilocalories: 300 } });
        }
        return Promise.resolve({});
      }
    );

    // 35-minute session: cap = 70, delta = 280 → fails OR-clause; ratio = 0.067 → fails
    const result = await enrichExerciseSessions(
      [
        makeSession({
          startTime: '2024-01-15T10:00:00Z',
          endTime: '2024-01-15T10:35:00Z',
        }),
      ],
      createTelemetryRunContext()
    );

    expect(
      (result[0] as { energy: { inKilocalories: number } }).energy
    ).toEqual({ inKilocalories: 300 });
  });

  test('drops fabricated distance for long sessions with implausibly small aggregate (issue #1296)', async () => {
    mockAggregateRecord.mockImplementation(
      ({ recordType }: { recordType: string }) => {
        if (recordType === 'Distance') {
          return Promise.resolve({ DISTANCE: { inMeters: 51 } });
        }
        return Promise.resolve({});
      }
    );

    // 35-minute session, 51 m aggregate distance (HealthSync indoor bike contamination)
    const result = await enrichExerciseSessions(
      [
        makeSession({
          startTime: '2024-01-15T10:00:00Z',
          endTime: '2024-01-15T10:35:00Z',
        }),
      ],
      createTelemetryRunContext()
    );

    expect('distance' in (result[0] as Record<string, unknown>)).toBe(false);
  });

  test('keeps short-session distances near the floor', async () => {
    mockAggregateRecord.mockImplementation(
      ({ recordType }: { recordType: string }) => {
        if (recordType === 'Distance') {
          return Promise.resolve({ DISTANCE: { inMeters: 90 } });
        }
        return Promise.resolve({});
      }
    );

    // 5-minute session, 90 m: short enough that the plausibility floor doesn't apply
    const result = await enrichExerciseSessions(
      [
        makeSession({
          startTime: '2024-01-15T10:00:00Z',
          endTime: '2024-01-15T10:05:00Z',
        }),
      ],
      createTelemetryRunContext()
    );

    expect((result[0] as { distance: { inMeters: number } }).distance).toEqual({
      inMeters: 90,
    });
  });

  describe('GPS Haversine distance fallback (1A)', () => {
    beforeEach(() => {
      mockReadRecords.mockResolvedValue({ records: [] });
      mockAggregateRecord.mockResolvedValue({});
    });

    // ~1.11 km north along longitude -122.4 (0.01 deg latitude)
    const routeApprox1110m = () => [
      { time: '2024-01-15T10:00:00Z', latitude: 37.7, longitude: -122.4 },
      { time: '2024-01-15T10:01:00Z', latitude: 37.705, longitude: -122.4 },
      { time: '2024-01-15T10:02:00Z', latitude: 37.71, longitude: -122.4 },
    ];

    test('falls back to routeDistanceMeters when HC Distance is absent', async () => {
      const result = await enrichExerciseSessions(
        [
          makeSession({
            exerciseRoute: { type: 'DATA', route: routeApprox1110m() },
          }),
        ],
        createTelemetryRunContext()
      );

      const distance = (result[0] as { distance?: { inMeters: number } })
        .distance;
      expect(distance?.inMeters).toBeGreaterThan(1000);
      expect(distance?.inMeters).toBeLessThan(1200);
    });

    test('falls back to routeDistanceMeters when HC Distance returns 0 on a short session (bridge sentinel)', async () => {
      mockAggregateRecord.mockImplementation(
        ({ recordType }: { recordType: string }) =>
          recordType === 'Distance'
            ? Promise.resolve({ DISTANCE: { inMeters: 0 } })
            : Promise.resolve({})
      );

      const result = await enrichExerciseSessions(
        [
          makeSession({
            startTime: '2024-01-15T10:00:00Z',
            endTime: '2024-01-15T10:05:00Z',
            exerciseRoute: { type: 'DATA', route: routeApprox1110m() },
          }),
        ],
        createTelemetryRunContext()
      );

      const distance = (result[0] as { distance?: { inMeters: number } })
        .distance;
      expect(distance?.inMeters).toBeGreaterThan(1000);
      expect(distance?.inMeters).toBeLessThan(1200);
    });

    test('falls back to routeDistanceMeters when HC Distance is rejected by isPlausibleSessionDistance', async () => {
      mockAggregateRecord.mockImplementation(
        ({ recordType }: { recordType: string }) =>
          recordType === 'Distance'
            ? Promise.resolve({ DISTANCE: { inMeters: 51 } })
            : Promise.resolve({})
      );

      const result = await enrichExerciseSessions(
        [
          makeSession({
            startTime: '2024-01-15T10:00:00Z',
            endTime: '2024-01-15T10:35:00Z',
            exerciseRoute: { type: 'DATA', route: routeApprox1110m() },
          }),
        ],
        createTelemetryRunContext()
      );

      const distance = (result[0] as { distance?: { inMeters: number } })
        .distance;
      expect(distance?.inMeters).toBeGreaterThan(1000);
      expect(distance?.inMeters).toBeLessThan(1200);
    });

    test('NEVER overrides a plausible HC Distance aggregate with routeDistanceMeters', async () => {
      mockAggregateRecord.mockImplementation(
        ({ recordType }: { recordType: string }) =>
          recordType === 'Distance'
            ? Promise.resolve({ DISTANCE: { inMeters: 5000 } })
            : Promise.resolve({})
      );

      const result = await enrichExerciseSessions(
        [
          makeSession({
            exerciseRoute: { type: 'DATA', route: routeApprox1110m() },
          }),
        ],
        createTelemetryRunContext()
      );

      expect(
        (result[0] as { distance?: { inMeters: number } }).distance
      ).toEqual({ inMeters: 5000 });
    });

    test('does not attach routeDistanceMeters when it fails isPlausibleSessionDistance', async () => {
      // Two fixes ~11 m apart on a 35-minute session -> below 100 m floor.
      const tinyRoute = [
        { time: '2024-01-15T10:00:00Z', latitude: 37.7, longitude: -122.4 },
        { time: '2024-01-15T10:00:30Z', latitude: 37.7001, longitude: -122.4 },
      ];

      const result = await enrichExerciseSessions(
        [
          makeSession({
            startTime: '2024-01-15T10:00:00Z',
            endTime: '2024-01-15T10:35:00Z',
            exerciseRoute: { type: 'DATA', route: tinyRoute },
          }),
        ],
        createTelemetryRunContext()
      );

      expect('distance' in (result[0] as Record<string, unknown>)).toBe(false);
    });
  });

  describe('HealthKit parity aggregates (ElevationGained, FloorsClimbed, resting_calories)', () => {
    beforeEach(() => {
      mockReadRecords.mockResolvedValue({ records: [] });
      mockAggregateRecord.mockResolvedValue({});
    });

    test('attaches elevation_gain_meters, floors_climbed, resting_calories, and active_calories even without sample series', async () => {
      mockAggregateRecord.mockImplementation(
        ({ recordType }: { recordType: string }) => {
          if (recordType === 'ActiveCaloriesBurned') {
            return Promise.resolve({
              ACTIVE_CALORIES_TOTAL: { inKilocalories: 340 },
            });
          }
          if (recordType === 'TotalCaloriesBurned') {
            return Promise.resolve({ ENERGY_TOTAL: { inKilocalories: 410 } });
          }
          if (recordType === 'BasalMetabolicRate') {
            return Promise.resolve({
              BASAL_CALORIES_TOTAL: { inKilocalories: 70 },
            });
          }
          if (recordType === 'ElevationGained') {
            return Promise.resolve({
              ELEVATION_GAINED_TOTAL: { inMeters: 245.5 },
            });
          }
          if (recordType === 'FloorsClimbed') {
            return Promise.resolve({ FLOORS_CLIMBED_TOTAL: 18.6 });
          }
          return Promise.resolve({});
        }
      );

      const result = await enrichExerciseSessions(
        [makeSession()],
        createTelemetryRunContext({ budget: 0 })
      );

      expect(result[0]).toMatchObject({
        energy: { inKilocalories: 340 },
        telemetry: {
          elevation_gain_meters: 245.5,
          floors_climbed: 19,
          resting_calories: 70,
          active_calories: 340,
        },
      });
    });

    test('ignores zero bridge sentinels and over-cap synthesized basal calories while keeping empty sessions untouched', async () => {
      mockAggregateRecord.mockImplementation(
        ({ recordType }: { recordType: string }) => {
          if (recordType === 'BasalMetabolicRate') {
            // Over the 2 kcal/min BMR cap for a 60-minute session (cap = 120)
            return Promise.resolve({
              BASAL_CALORIES_TOTAL: { inKilocalories: 500 },
            });
          }
          if (recordType === 'ElevationGained') {
            return Promise.resolve({
              ELEVATION_GAINED_TOTAL: { inMeters: 0 },
            });
          }
          if (recordType === 'FloorsClimbed') {
            return Promise.resolve({ FLOORS_CLIMBED_TOTAL: 0 });
          }
          return Promise.resolve({});
        }
      );

      const session = makeSession();
      const result = await enrichExerciseSessions(
        [session],
        createTelemetryRunContext()
      );

      expect(result[0]).toEqual(session);
    });

    test('keeps calories and HR when optional ElevationGained and FloorsClimbed reads reject', async () => {
      mockAggregateRecord.mockImplementation(
        ({ recordType }: { recordType: string }) => {
          if (
            recordType === 'ElevationGained' ||
            recordType === 'FloorsClimbed'
          ) {
            return Promise.reject(new Error('Permission denied'));
          }
          if (recordType === 'ActiveCaloriesBurned') {
            return Promise.resolve({
              ACTIVE_CALORIES_TOTAL: { inKilocalories: 250 },
            });
          }
          return Promise.resolve({});
        }
      );
      mockReadRecords.mockImplementation((recordType: string) =>
        recordType === 'HeartRate'
          ? Promise.resolve({
              records: [
                {
                  samples: [
                    { time: '2024-01-15T10:15:00Z', beatsPerMinute: 135 },
                  ],
                },
              ],
            })
          : Promise.resolve({ records: [] })
      );

      const result = await enrichExerciseSessions(
        [makeSession()],
        createTelemetryRunContext()
      );

      expect(result[0]).toMatchObject({
        energy: { inKilocalories: 250 },
        telemetry: {
          avg_heart_rate: 135,
          max_heart_rate: 135,
          active_calories: 250,
        },
      });
    });
  });

  describe('telemetry (gps_points/hr_samples/laps/telemetry)', () => {
    beforeEach(() => {
      // jest.clearAllMocks() (outer beforeEach) clears call history but NOT
      // mockImplementation — an earlier test's readRecords/aggregateRecord
      // implementation otherwise leaks into whichever test runs next.
      mockReadRecords.mockResolvedValue({ records: [] });
      mockAggregateRecord.mockResolvedValue({});
    });

    test('attaches hr_samples and derived summary telemetry when HeartRate records exist in the session window', async () => {
      mockReadRecords.mockImplementation((recordType: string) => {
        if (recordType === 'HeartRate') {
          return Promise.resolve({
            records: [
              {
                startTime: '2024-01-15T10:00:00Z',
                endTime: '2024-01-15T11:00:00Z',
                samples: [
                  { time: '2024-01-15T10:10:00Z', beatsPerMinute: 100 },
                  { time: '2024-01-15T10:20:00Z', beatsPerMinute: 140 },
                ],
              },
            ],
          });
        }
        return Promise.resolve({ records: [] });
      });

      const result = await enrichExerciseSessions(
        [makeSession()],
        createTelemetryRunContext()
      );

      const enriched = result[0] as Record<string, unknown>;
      expect(enriched.hr_samples).toEqual([
        { t: '2024-01-15T10:10:00Z', bpm: 100 },
        { t: '2024-01-15T10:20:00Z', bpm: 140 },
      ]);
      expect(
        (enriched.telemetry as { avg_heart_rate?: number })?.avg_heart_rate
      ).toBe(120);
      expect(
        (enriched.telemetry as { max_heart_rate?: number })?.max_heart_rate
      ).toBe(140);
    });

    test('merges the already-computed calorie aggregate into telemetry.active_calories', async () => {
      mockAggregateRecord.mockImplementation(
        ({ recordType }: { recordType: string }) => {
          if (recordType === 'ActiveCaloriesBurned') {
            return Promise.resolve({
              ACTIVE_CALORIES_TOTAL: { inKilocalories: 220 },
            });
          }
          return Promise.resolve({});
        }
      );
      mockReadRecords.mockImplementation((recordType: string) => {
        if (recordType === 'HeartRate') {
          return Promise.resolve({
            records: [
              {
                samples: [
                  { time: '2024-01-15T10:10:00Z', beatsPerMinute: 100 },
                ],
              },
            ],
          });
        }
        return Promise.resolve({ records: [] });
      });

      const result = await enrichExerciseSessions(
        [makeSession()],
        createTelemetryRunContext()
      );

      expect(
        (result[0] as { telemetry: { active_calories?: number } }).telemetry
          .active_calories
      ).toBe(220);
    });

    test('attaches laps built from session.laps', async () => {
      const result = await enrichExerciseSessions(
        [
          makeSession({
            laps: [
              {
                startTime: '2024-01-15T10:00:00Z',
                endTime: '2024-01-15T10:30:00Z',
              },
              {
                startTime: '2024-01-15T10:30:00Z',
                endTime: '2024-01-15T11:00:00Z',
              },
            ],
          }),
        ],
        createTelemetryRunContext()
      );

      expect(result[0]).toMatchObject({
        laps: [
          {
            start_time: '2024-01-15T10:00:00Z',
            end_time: '2024-01-15T10:30:00Z',
            lap_index: 1,
          },
          {
            start_time: '2024-01-15T10:30:00Z',
            end_time: '2024-01-15T11:00:00Z',
            lap_index: 2,
          },
        ],
      });
    });

    test('a session with no telemetry data attaches no telemetry fields at all', async () => {
      // readRecords/aggregateRecord default to empty via jest.setup.js — this
      // is the "nothing to enrich" baseline every other case in this describe
      // block is a variation of.
      const result = await enrichExerciseSessions(
        [makeSession()],
        createTelemetryRunContext()
      );

      const enriched = result[0] as Record<string, unknown>;
      expect(enriched.gps_points).toBeUndefined();
      expect(enriched.hr_samples).toBeUndefined();
      expect(enriched.laps).toBeUndefined();
      expect(enriched.telemetry).toBeUndefined();
    });

    test('an exhausted telemetry budget skips telemetry collection entirely, leaving calories/distance untouched', async () => {
      mockAggregateRecord.mockImplementation(
        ({ recordType }: { recordType: string }) => {
          if (recordType === 'ActiveCaloriesBurned') {
            return Promise.resolve({
              ACTIVE_CALORIES_TOTAL: { inKilocalories: 300 },
            });
          }
          return Promise.resolve({});
        }
      );
      mockReadRecords.mockImplementation((recordType: string) => {
        if (recordType === 'HeartRate') {
          return Promise.resolve({
            records: [
              {
                samples: [
                  { time: '2024-01-15T10:10:00Z', beatsPerMinute: 100 },
                ],
              },
            ],
          });
        }
        return Promise.resolve({ records: [] });
      });
      const result = await enrichExerciseSessions(
        [makeSession()],
        createTelemetryRunContext({ budget: 0 })
      );

      const enriched = result[0] as Record<string, unknown>;
      // Calorie/distance enrichment happens before the budget gate and must
      // still land even when the budget is exhausted.
      expect(enriched.energy).toEqual({ inKilocalories: 300 });
      expect(enriched.hr_samples).toBeUndefined();
      expect(enriched.telemetry).toBeUndefined();
    });

    test('a partial budget goes to the newest sessions, not read-completion order', async () => {
      mockReadRecords.mockImplementation((recordType: string) => {
        if (recordType === 'HeartRate') {
          return Promise.resolve({
            records: [
              {
                samples: [
                  { time: '2024-01-15T10:10:00Z', beatsPerMinute: 100 },
                ],
              },
            ],
          });
        }
        return Promise.resolve({ records: [] });
      });

      const older = makeSession({
        startTime: '2024-01-14T10:00:00Z',
        endTime: '2024-01-14T11:00:00Z',
      });
      const newer = makeSession();

      // Oldest first in the input — the slot must still go to the newer one.
      const result = await enrichExerciseSessions(
        [older, newer],
        createTelemetryRunContext({ budget: 1 })
      );

      const enrichedOlder = result[0] as Record<string, unknown>;
      const enrichedNewer = result[1] as Record<string, unknown>;
      expect(enrichedOlder.hr_samples).toBeUndefined();
      expect(enrichedNewer.hr_samples).toBeDefined();
    });

    test('an invalid session window does not consume a budget slot', async () => {
      mockReadRecords.mockImplementation((recordType: string) => {
        if (recordType === 'HeartRate') {
          return Promise.resolve({
            records: [
              {
                samples: [
                  { time: '2024-01-15T10:10:00Z', beatsPerMinute: 100 },
                ],
              },
            ],
          });
        }
        return Promise.resolve({ records: [] });
      });

      // Newest by startTime, but its window is inverted — the enrichment loop
      // rejects it, so it must not have claimed the only slot first.
      const invalid = makeSession({
        startTime: '2024-01-16T10:00:00Z',
        endTime: '2024-01-16T09:00:00Z',
      });
      const valid = makeSession();

      const result = await enrichExerciseSessions(
        [invalid, valid],
        createTelemetryRunContext({ budget: 1 })
      );

      const enrichedInvalid = result[0] as Record<string, unknown>;
      const enrichedValid = result[1] as Record<string, unknown>;
      expect(enrichedInvalid.hr_samples).toBeUndefined();
      expect(enrichedValid.hr_samples).toBeDefined();
    });
  });
});

describe('readEarliestRecordDetailed', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('issues a single ascending pageSize-1 read from the 1970 epoch', async () => {
    mockReadRecords.mockResolvedValue({
      records: [{ startTime: '2019-03-04T08:00:00Z' }],
    });

    const result = await readEarliestRecordDetailed('Steps');

    expect(mockReadRecords).toHaveBeenCalledTimes(1);
    const [recordType, options] = mockReadRecords.mock.calls[0];
    expect(recordType).toBe('Steps');
    expect(options.pageSize).toBe(1);
    expect(options.ascendingOrder).toBe(true);
    expect(options.timeRangeFilter.operator).toBe('between');
    expect(options.timeRangeFilter.startTime).toBe('1970-01-01T00:00:00.000Z');
    expect(result).toEqual({
      records: [{ startTime: '2019-03-04T08:00:00Z' }],
    });
  });

  test('maps an instantaneous record time onto startTime', async () => {
    mockReadRecords.mockResolvedValue({
      records: [{ time: '2020-06-01T07:30:00Z' }],
    });

    const result = await readEarliestRecordDetailed('Weight');

    expect(result).toEqual({
      records: [{ startTime: '2020-06-01T07:30:00Z' }],
    });
  });

  test('returns an empty result (no error) when no records exist', async () => {
    mockReadRecords.mockResolvedValue({ records: [] });

    const result = await readEarliestRecordDetailed('Steps');

    expect(result).toEqual({ records: [] });
  });

  test('surfaces failures as an error envelope with the quota string intact', async () => {
    mockReadRecords.mockRejectedValue(new Error('API call quota exceeded'));

    const result = await readEarliestRecordDetailed('HeartRate');

    expect(result.records).toEqual([]);
    expect(result.error).toBe('API call quota exceeded');
    expect(isQuotaExceededError(result.error)).toBe(true);
  });
});

describe('ensureHistoryReadPermission', () => {
  const historyGrant = {
    accessType: 'read',
    recordType: 'ReadHealthDataHistory',
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('returns true without a request when already granted', async () => {
    mockGetGrantedPermissions.mockResolvedValue([
      { accessType: 'read', recordType: 'Steps' },
      historyGrant,
    ]);

    await expect(ensureHistoryReadPermission()).resolves.toBe(true);
    expect(mockRequestPermission).not.toHaveBeenCalled();
  });

  test('requests the permission and returns true on a fresh grant', async () => {
    mockGetGrantedPermissions.mockResolvedValue([
      { accessType: 'read', recordType: 'Steps' },
    ]);
    mockRequestPermission.mockResolvedValue([historyGrant]);

    await expect(ensureHistoryReadPermission()).resolves.toBe(true);
    expect(mockRequestPermission).toHaveBeenCalledWith([historyGrant]);
  });

  test('returns false when the user declines', async () => {
    mockGetGrantedPermissions.mockResolvedValue([]);
    mockRequestPermission.mockResolvedValue([]);

    await expect(ensureHistoryReadPermission()).resolves.toBe(false);
  });

  test('returns false (never throws) when the bridge errors', async () => {
    mockGetGrantedPermissions.mockRejectedValue(
      new Error('bridge unavailable')
    );

    await expect(ensureHistoryReadPermission()).resolves.toBe(false);
  });
});

const scopedRun = (options?: Parameters<typeof createTelemetryRunContext>[0]) =>
  createTelemetryRunContext({ importScope: 'owner', ...options });

describe('enrichExerciseSessions bounded fan-out and reuse (#2191)', () => {
  const {
    _resetEnrichedSessionCacheForTests,
    markEnrichedSessions,
    hasEnrichedSession,
  } = require('../../../src/services/shared/enrichedSessionCache');

  // Enrichment only stages cache keys on the run context; the sync shell drains
  // and persists them after the server accepts the upload. This stands in for
  // that boundary.
  const enrichAndUpload = async (
    records: unknown[],
    ctx: TelemetryRunContext
  ) => {
    const result = await enrichExerciseSessions(records, ctx);
    await markEnrichedSessions(ctx.importScope, ctx.drainCollected());
    return result;
  };

  const session = (id: string, startTime: string) => ({
    startTime,
    endTime: new Date(Date.parse(startTime) + 60 * 60 * 1000).toISOString(),
    metadata: { dataOrigin: 'com.fitbit', id, lastModifiedTime: startTime },
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    _resetEnrichedSessionCacheForTests();
    await AsyncStorage.clear();
    mockAggregateRecord.mockResolvedValue({});
    mockReadRecords.mockResolvedValue({ records: [] });
  });

  const trackPeak = (mock: jest.Mock, result: unknown) => {
    const state = { inFlight: 0, peak: 0 };
    mock.mockImplementation(async () => {
      state.inFlight++;
      state.peak = Math.max(state.peak, state.inFlight);
      await new Promise((resolve) => setTimeout(resolve, 0));
      state.inFlight--;
      return result;
    });
    return state;
  };

  const tenSessions = () =>
    Array.from({ length: 10 }, (_, i) =>
      session(
        `s${i}`,
        `2024-01-${String(10 + i).padStart(2, '0')}T10:00:00.000Z`
      )
    );

  test('a session whose telemetry read hit the quota is not cached as collected', async () => {
    // A quota or dead-client failure says nothing about whether this session
    // has telemetry — it is the same read failing for everyone. Caching it
    // would be permanent: the cache has no expiry, so the session is re-sent
    // summary-only forever (#2191 follow-up).
    mockReadRecords.mockRejectedValue(new Error('API call quota exceeded'));
    const s1 = session('s1', '2024-01-10T10:00:00.000Z');

    await enrichAndUpload([s1], scopedRun());

    expect(await hasEnrichedSession('owner', sessionCacheKey(s1))).toBe(false);
  });

  test('a dead client is treated the same as a quota failure', async () => {
    mockReadRecords.mockRejectedValue(new Error('client is not initialized'));
    const s1 = session('s1', '2024-01-10T10:00:00.000Z');

    await enrichAndUpload([s1], scopedRun());

    expect(await hasEnrichedSession('owner', sessionCacheKey(s1))).toBe(false);
  });

  test('an old session (>24h) that had nothing beyond its summary IS cached', async () => {
    // The reads that established there is nothing are exactly what must not
    // repeat every sync after the grace period expires.
    mockReadRecords.mockResolvedValue({ records: [] });
    const s1 = session('s1', '2024-01-10T10:00:00.000Z');

    await enrichAndUpload([s1], scopedRun());

    expect(await hasEnrichedSession('owner', sessionCacheKey(s1))).toBe(true);
  });

  test('a session cached without its route is read again once Health Connect hands the route over (#3616)', async () => {
    // Cached while its route still needed consent (or after a remembered
    // refusal), with heart rate, so it was marked collected. Granting route
    // access later does not change the record, so it must not stay cached.
    const waiting = {
      ...session('s1', '2024-01-10T10:00:00.000Z'),
      exerciseRoute: { type: 'CONSENT_REQUIRED', route: [] },
    };
    mockReadRecords.mockImplementation((type: string) =>
      Promise.resolve(
        type === 'HeartRate'
          ? {
              records: [
                {
                  samples: [
                    { time: '2024-01-10T10:05:00.000Z', beatsPerMinute: 100 },
                    { time: '2024-01-10T10:50:00.000Z', beatsPerMinute: 134 },
                  ],
                },
              ],
            }
          : { records: [] }
      )
    );
    await enrichAndUpload([waiting], scopedRun({ interactive: false }));
    // A background run never caches; a foreground one with a remembered
    // refusal does, which is the state this test needs.
    await markEnrichedSessions('owner', [sessionCacheKey(waiting)]);
    expect(await hasEnrichedSession('owner', sessionCacheKey(waiting))).toBe(
      true
    );

    const granted = {
      ...waiting,
      exerciseRoute: {
        type: 'DATA',
        route: [
          {
            time: '2024-01-10T10:05:00.000Z',
            latitude: 51.5,
            longitude: -0.12,
          },
          {
            time: '2024-01-10T10:06:00.000Z',
            latitude: 51.51,
            longitude: -0.12,
          },
        ],
      },
    };
    expect(await hasEnrichedSession('owner', sessionCacheKey(granted))).toBe(
      false
    );

    const [enriched] = (await enrichAndUpload([granted], scopedRun())) as {
      gps_points?: unknown[];
    }[];
    expect(enriched.gps_points).toHaveLength(2);
    expect(await hasEnrichedSession('owner', sessionCacheKey(granted))).toBe(
      true
    );
  });

  test('a session without route data keeps the key it was cached under', () => {
    const plain = session('s1', '2024-01-10T10:00:00.000Z');
    const noData = { ...plain, exerciseRoute: { type: 'NO_DATA', route: [] } };
    const consent = {
      ...plain,
      exerciseRoute: { type: 'CONSENT_REQUIRED', route: [] },
    };
    expect(sessionCacheKey(noData)).toBe(sessionCacheKey(plain));
    expect(sessionCacheKey(consent)).toBe(sessionCacheKey(plain));
  });

  test('a recent session (<24h) that had nothing beyond its summary is NOT cached yet (#2300)', async () => {
    // Recent empty sessions must not be cached permanently so late-arriving
    // wearable HR data (e.g. via Gadgetbridge) can be picked up on subsequent syncs.
    mockReadRecords.mockResolvedValue({ records: [] });
    const recentStartTime = new Date(
      Date.now() - 2 * 60 * 60 * 1000
    ).toISOString();
    const s1 = session('s1', recentStartTime);

    await enrichAndUpload([s1], scopedRun());

    expect(await hasEnrichedSession('owner', sessionCacheKey(s1))).toBe(false);
  });

  test('a recent session (<24h) that found telemetry IS cached (#2300)', async () => {
    const recentStartTime = new Date(
      Date.now() - 2 * 60 * 60 * 1000
    ).toISOString();
    mockReadRecords.mockImplementation(async (type) => {
      if (type === 'HeartRate') {
        return {
          records: [
            {
              samples: [
                {
                  time: recentStartTime,
                  beatsPerMinute: 140,
                },
              ],
            },
          ],
        };
      }
      return { records: [] };
    });
    const s1 = session('s1', recentStartTime);

    await enrichAndUpload([s1], scopedRun());

    expect(await hasEnrichedSession('owner', sessionCacheKey(s1))).toBe(true);
  });

  test('a recent session with speed but no heart rate is NOT cached (#2300)', async () => {
    // The reported case: Google Fit writes the walk with its own speed and
    // cadence, and the ring's heart rate lands in Health Connect hours later.
    // Caching on "any telemetry" locked that session out for good, so the
    // gate has to be heart rate specifically.
    const recentStartTime = new Date(
      Date.now() - 2 * 60 * 60 * 1000
    ).toISOString();
    mockReadRecords.mockImplementation(async (type) => {
      if (type === 'Speed') {
        return {
          records: [
            {
              samples: [
                {
                  time: recentStartTime,
                  speed: { inMetersPerSecond: 1.4 },
                },
              ],
            },
          ],
        };
      }
      return { records: [] };
    });
    const s1 = session('s1', recentStartTime);

    await enrichAndUpload([s1], scopedRun());

    expect(await hasEnrichedSession('owner', sessionCacheKey(s1))).toBe(false);
  });

  test('an old session with speed but no heart rate IS cached (#2300)', async () => {
    // Past the grace window the answer is final: a phone-only walk genuinely
    // has no heart rate, and re-reading it every sync is what #2191 fixed.
    const oldStartTime = '2024-01-10T10:00:00.000Z';
    mockReadRecords.mockImplementation(async (type) => {
      if (type === 'Speed') {
        return {
          records: [
            {
              samples: [
                {
                  time: oldStartTime,
                  speed: { inMetersPerSecond: 1.4 },
                },
              ],
            },
          ],
        };
      }
      return { records: [] };
    });
    const s1 = session('s1', oldStartTime);

    await enrichAndUpload([s1], scopedRun());

    expect(await hasEnrichedSession('owner', sessionCacheKey(s1))).toBe(true);
  });

  test('a generic native read failure is not cached as empty telemetry', async () => {
    // Neither proof the series is absent nor a stable authorization result.
    // The default has to be "retry", because caching it is permanent.
    mockReadRecords.mockRejectedValue(new Error('Binder transaction failed'));
    const s1 = session('s1', '2024-01-10T10:00:00.000Z');

    await enrichAndUpload([s1], scopedRun());

    expect(await hasEnrichedSession('owner', sessionCacheKey(s1))).toBe(false);
  });

  test('an unavailable record type is a stable answer and still caches', async () => {
    // Distinct from the retryable failures above: "this type is unavailable or
    // unauthorized here" does not change between syncs, so re-reading it every
    // sync is the cost the cache exists to avoid.
    mockReadRecords.mockRejectedValue(
      new Error('SecurityException: not authorized')
    );
    const s1 = session('s1', '2024-01-10T10:00:00.000Z');

    await enrichAndUpload([s1], scopedRun());

    expect(await hasEnrichedSession('owner', sessionCacheKey(s1))).toBe(true);
  });

  test('the cheap calorie, distance, step, elevation, and floor aggregates run at the wider limit', async () => {
    const aggregates = trackPeak(mockAggregateRecord, {});
    trackPeak(mockReadRecords, { records: [] });

    await enrichExerciseSessions(tenSessions(), scopedRun());

    // AGGREGATE_CONCURRENCY (4) sessions × 7 scalar aggregates each. The point
    // is that ten sessions do not become seventy concurrent calls.
    expect(aggregates.peak).toBeLessThanOrEqual(28);
  });

  test('All Sync prepares consent for the same uncached and least recently collected workouts it reads', async () => {
    const pending = (id: string, day: number) => ({
      ...session(id, `2024-01-0${day}T10:00:00.000Z`),
      exerciseRoute: { type: 'CONSENT_REQUIRED' },
    });
    const unseen = pending('unseen', 1);
    const oldestReceipt = pending('oldest-receipt', 2);
    const recentReceipt = pending('recent-receipt', 3);
    const records = [recentReceipt, unseen, oldestReceipt];
    await markEnrichedSessions('owner', [
      sessionCacheKey(oldestReceipt),
      sessionCacheKey(recentReceipt),
    ]);
    mockReadRecords.mockResolvedValueOnce({ records });
    const request = jest.mocked(requestExerciseRoute);
    request.mockResolvedValue([]);
    const run = scopedRun({ force: true, budget: 2 });

    await prefetchSessionRoutes(
      new Date('2024-01-01'),
      new Date('2024-01-04'),
      2,
      run
    );
    expect(request.mock.calls.map(([id]) => id)).toEqual([
      'unseen',
      'oldest-receipt',
    ]);

    // Preflight must not spend the actual collection budget or leave a
    // permission dialog for the timed metric read.
    request.mockClear();
    await enrichExerciseSessions(records, run);
    expect(request).not.toHaveBeenCalled();
    expect(run.drainCollected().sort()).toEqual(
      [sessionCacheKey(unseen), sessionCacheKey(oldestReceipt)].sort()
    );
  });

  test.each(['late arrival', 'failed prefetch'])(
    'defers unprepared route consent to the next sync after a %s',
    async (scenario) => {
      if (scenario === 'failed prefetch')
        mockReadRecords.mockRejectedValueOnce(new Error('unavailable'));
      const run = scopedRun({ budget: 1 });
      const arriving = {
        ...session('arriving', '2024-01-01T10:00:00.000Z'),
        exerciseRoute: { type: 'CONSENT_REQUIRED' },
      };
      await prefetchSessionRoutes(
        new Date('2024-01-01'),
        new Date('2024-01-04'),
        1,
        run
      );
      await enrichExerciseSessions([arriving], run);
      expect(requestExerciseRoute).not.toHaveBeenCalled();
      expect(run.drainCollected()).toEqual([]);

      mockReadRecords.mockResolvedValueOnce({ records: [arriving] });
      await prefetchSessionRoutes(
        new Date('2024-01-01'),
        new Date('2024-01-04'),
        1,
        scopedRun({ budget: 1 })
      );
      expect(requestExerciseRoute).toHaveBeenCalledWith('arriving');
    }
  );

  test('a session whose route consent threw stays uncached across 24h cooldown without re-prompting, then re-prompts and caches after DENIAL_EXPIRY_MS', async () => {
    const mockRequestRoute = requestExerciseRoute as unknown as jest.Mock;
    const nowSpy = jest.spyOn(Date, 'now');
    const t0 = Date.parse('2024-01-12T12:00:00.000Z');
    nowSpy.mockReturnValue(t0);
    const s1 = {
      ...session('prefetch-denial-s1', '2024-01-10T10:00:00.000Z'),
      exerciseRoute: { type: 'CONSENT_REQUIRED', route: [] },
    };
    mockReadRecords.mockImplementation((recordType: string) =>
      Promise.resolve(
        recordType === 'ExerciseSession'
          ? { records: [s1] }
          : recordType === 'HeartRate'
            ? {
                records: [
                  {
                    samples: [
                      {
                        time: '2024-01-10T10:15:00.000Z',
                        beatsPerMinute: 132,
                      },
                    ],
                  },
                ],
              }
            : { records: [] }
      )
    );
    try {
      mockRequestRoute.mockRejectedValueOnce(new Error('transient refusal'));

      // Sync 1: prefetch throws -> session carries HR, stays uncached.
      const firstRun = scopedRun();
      await prefetchSessionRoutes(
        new Date('2024-01-10T00:00:00.000Z'),
        new Date('2024-01-11T00:00:00.000Z'),
        5,
        firstRun
      );
      const [first] = (await enrichAndUpload([s1], firstRun)) as {
        hr_samples?: unknown[];
      }[];
      expect(first.hr_samples).toHaveLength(1);
      expect(mockRequestRoute).toHaveBeenCalledTimes(1);
      expect(await hasEnrichedSession('owner', sessionCacheKey(s1))).toBe(
        false
      );

      // Sync 2 within 24h: denial cooldown skips re-prompting AND keeps the
      // session uncached so DENIAL_EXPIRY_MS can actually expire.
      nowSpy.mockReturnValue(t0 + 6 * 60 * 60 * 1000);
      const secondRun = scopedRun();
      await prefetchSessionRoutes(
        new Date('2024-01-10T00:00:00.000Z'),
        new Date('2024-01-11T00:00:00.000Z'),
        5,
        secondRun
      );
      await enrichAndUpload([s1], secondRun);
      expect(mockRequestRoute).toHaveBeenCalledTimes(1);
      expect(await hasEnrichedSession('owner', sessionCacheKey(s1))).toBe(
        false
      );

      // Sync 3 past DENIAL_EXPIRY_MS (24h): prompts again, succeeds with route,
      // and caches the session on success.
      nowSpy.mockReturnValue(t0 + 25 * 60 * 60 * 1000);
      mockRequestRoute.mockResolvedValueOnce([
        {
          time: '2024-01-10T10:10:00.000Z',
          latitude: 37.7,
          longitude: -122.4,
        },
        {
          time: '2024-01-10T10:15:00.000Z',
          latitude: 37.705,
          longitude: -122.4,
        },
      ]);
      const thirdRun = scopedRun();
      await prefetchSessionRoutes(
        new Date('2024-01-10T00:00:00.000Z'),
        new Date('2024-01-11T00:00:00.000Z'),
        5,
        thirdRun
      );
      const [third] = (await enrichAndUpload([s1], thirdRun)) as {
        gps_points?: unknown[];
        hr_samples?: unknown[];
      }[];
      expect(mockRequestRoute).toHaveBeenCalledTimes(2);
      expect(third.gps_points).toHaveLength(2);
      // A second profile misses the receipt. A headless import cannot reuse
      // the first profile's one-time route grant, even for the same workout.
      const [other] = await enrichAndUpload(
        [s1],
        scopedRun({ interactive: false, importScope: 'second' })
      );
      expect(other).not.toHaveProperty('gps_points');
      expect(mockRequestRoute).toHaveBeenCalledTimes(2);
      expect(third.hr_samples).toHaveLength(1);
      expect(await hasEnrichedSession('owner', sessionCacheKey(s1))).toBe(true);
    } finally {
      nowSpy.mockRestore();
    }
  });

  test('forwards incomplete_series on partial series failure while preserving route, heart rate, and laps on the wire payload', async () => {
    const route = [
      { time: '2024-01-10T10:00:00.000Z', latitude: 37.7, longitude: -122.4 },
      { time: '2024-01-10T10:05:00.000Z', latitude: 37.705, longitude: -122.4 },
    ];
    const s1 = {
      ...session('partial-series-s1', '2024-01-10T10:00:00.000Z'),
      exerciseType: 8,
      laps: [
        {
          startTime: '2024-01-10T10:00:00.000Z',
          endTime: '2024-01-10T10:30:00.000Z',
        },
      ],
      exerciseRoute: { type: 'DATA', route },
    };
    const metricConfig = {
      recordType: 'ExerciseSession',
      unit: 'min',
      type: 'exercise_session',
    };

    mockReadRecords.mockImplementation((recordType: string) => {
      if (recordType === 'Power') {
        return Promise.reject(new Error('API call quota exceeded'));
      }
      if (recordType === 'HeartRate') {
        return Promise.resolve({
          records: [
            {
              samples: [
                { time: '2024-01-10T10:00:00.000Z', beatsPerMinute: 140 },
              ],
            },
          ],
        });
      }
      return Promise.resolve({ records: [] });
    });

    const enriched = await enrichAndUpload([s1], scopedRun());
    expect(await hasEnrichedSession('owner', sessionCacheKey(s1))).toBe(false);

    const [transformed] = transformHealthRecords(
      enriched,
      metricConfig
    ) as TransformedExerciseSession[];
    expect(transformed.incomplete_series).toEqual(['power']);
    expect(transformed.gps_points).toHaveLength(2);
    expect(transformed.hr_samples).toHaveLength(1);
    expect(transformed.laps).toHaveLength(1);
    expect(transformed.raw_data).not.toHaveProperty('incomplete_series');

    // Verify Speed failures are forwarded as ['speed'] as well.
    mockReadRecords.mockImplementation((recordType: string) => {
      if (recordType === 'Speed') {
        return Promise.reject(new Error('Binder transaction failed'));
      }
      return Promise.resolve({ records: [] });
    });

    const speedEnriched = await enrichAndUpload([s1], scopedRun());
    const [speedTransformed] = transformHealthRecords(
      speedEnriched,
      metricConfig
    ) as TransformedExerciseSession[];
    expect(speedTransformed.incomplete_series).toEqual(['speed']);
    expect(speedTransformed.gps_points).toHaveLength(2);
    expect(speedTransformed.laps).toHaveLength(1);
  });

  test('re-syncing a cached session with an embedded route preserves GPS-derived distance at zero native telemetry cost', async () => {
    const route = [
      { time: '2024-01-10T10:00:00.000Z', latitude: 37.7, longitude: -122.4 },
      { time: '2024-01-10T10:01:00.000Z', latitude: 37.705, longitude: -122.4 },
      { time: '2024-01-10T10:02:00.000Z', latitude: 37.71, longitude: -122.4 },
    ];
    const s1 = {
      ...session('cached-embedded-dist-s1', '2024-01-10T10:00:00.000Z'),
      exerciseType: 8,
      exerciseRoute: { type: 'DATA', route },
    };
    const metricConfig = {
      recordType: 'ExerciseSession',
      unit: 'min',
      type: 'exercise_session',
    };

    // Sync 1: derives ~1.11 km from GPS route and caches the session.
    const firstEnriched = await enrichAndUpload([s1], scopedRun());
    const [firstTransformed] = transformHealthRecords(
      firstEnriched,
      metricConfig
    ) as TransformedExerciseSession[];
    expect(firstTransformed.distance).toBeGreaterThan(1);
    expect(await hasEnrichedSession('owner', sessionCacheKey(s1))).toBe(true);

    // Sync 2: cached -> skips collectSessionTelemetry (no readRecords calls),
    // yet derives the same distance from the embedded route in memory.
    mockReadRecords.mockClear();
    const secondEnriched = await enrichAndUpload([s1], scopedRun());
    expect(mockReadRecords).not.toHaveBeenCalled();
    const [secondTransformed] = transformHealthRecords(
      secondEnriched,
      metricConfig
    ) as TransformedExerciseSession[];
    expect(secondTransformed.distance).toBe(firstTransformed.distance);
  });

  test('re-syncing a cached CONSENT_REQUIRED session omits distance instead of overwriting server distance with 0', async () => {
    const mockRequestRoute = requestExerciseRoute as unknown as jest.Mock;
    const route = [
      { time: '2024-01-10T10:00:00.000Z', latitude: 37.7, longitude: -122.4 },
      { time: '2024-01-10T10:01:00.000Z', latitude: 37.705, longitude: -122.4 },
      { time: '2024-01-10T10:02:00.000Z', latitude: 37.71, longitude: -122.4 },
    ];
    const s1 = {
      ...session('cached-consent-dist-s1', '2024-01-10T10:00:00.000Z'),
      exerciseType: 8,
      exerciseRoute: { type: 'CONSENT_REQUIRED', route: [] },
    };
    const metricConfig = {
      recordType: 'ExerciseSession',
      unit: 'min',
      type: 'exercise_session',
    };
    mockRequestRoute.mockResolvedValueOnce(route);

    // Sync 1 (interactive): route consent granted -> derives ~1.11 km and caches.
    const firstEnriched = await enrichAndUpload(
      [s1],
      scopedRun({ interactive: true })
    );
    const [firstTransformed] = transformHealthRecords(
      firstEnriched,
      metricConfig
    ) as TransformedExerciseSession[];
    expect(firstTransformed.distance).toBeGreaterThan(1);
    expect(await hasEnrichedSession('owner', sessionCacheKey(s1))).toBe(true);

    // Sync 2 (cached foreground or background): telemetry skipped and route is
    // not embedded -> distance is omitted (undefined), never 0.
    mockReadRecords.mockClear();
    const secondEnriched = await enrichAndUpload(
      [s1],
      scopedRun({ interactive: false })
    );
    expect(mockReadRecords).not.toHaveBeenCalled();
    const [secondTransformed] = transformHealthRecords(
      secondEnriched,
      metricConfig
    ) as TransformedExerciseSession[];
    expect(secondTransformed.distance).toBeUndefined();
    expect('distance' in secondTransformed).toBe(false);
  });

  test('telemetry stays capped at two sessions however wide the outer batch runs', async () => {
    trackPeak(mockAggregateRecord, {});
    const telemetryReads = trackPeak(mockReadRecords, { records: [] });

    await enrichExerciseSessions(tenSessions(), scopedRun());

    // Only readRecords carries telemetry (route plus up to five sample series).
    // TELEMETRY_CONCURRENCY (2) sessions × 6 parallel reads = 12. Without the
    // limiter the outer batch of 4 would put ~24 in flight — and the original
    // unbounded version put all ten sessions' worth in flight at once, which is
    // what froze the UI in #2191.
    expect(telemetryReads.peak).toBeLessThanOrEqual(12);
  });

  test('preserves input order despite batching', async () => {
    mockAggregateRecord.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 3));
      return {};
    });

    const sessions = Array.from({ length: 6 }, (_, i) =>
      session(
        `s${i}`,
        `2024-01-${String(10 + i).padStart(2, '0')}T10:00:00.000Z`
      )
    );

    const result = await enrichExerciseSessions(sessions, scopedRun());

    expect(
      result.map((r) => (r as { metadata: { id: string } }).metadata.id)
    ).toEqual(['s0', 's1', 's2', 's3', 's4', 's5']);
  });

  test('a session collected once is not re-collected on the next run', async () => {
    const sessions = [session('s1', '2024-01-15T10:00:00.000Z')];

    await enrichAndUpload(sessions, scopedRun());
    const firstRunReads = mockReadRecords.mock.calls.length;
    expect(firstRunReads).toBeGreaterThan(0);

    mockReadRecords.mockClear();
    await enrichAndUpload(sessions, scopedRun());

    expect(mockReadRecords).not.toHaveBeenCalled();
  });

  test('a second profile on the same phone still collects the workout after restart', async () => {
    const sessions = [session('s1', '2024-01-15T10:00:00.000Z')];
    await enrichAndUpload(sessions, scopedRun());
    _resetEnrichedSessionCacheForTests();
    mockReadRecords.mockClear();
    await enrichAndUpload(sessions, scopedRun({ importScope: 'second' }));
    expect(mockReadRecords).toHaveBeenCalled();
    mockReadRecords.mockClear();
    await enrichAndUpload(sessions, scopedRun());
    expect(mockReadRecords).not.toHaveBeenCalled();
  });

  test('a cached session does not consume a budget slot, so the next one still gets it', async () => {
    const cached = session('cached', '2024-01-16T10:00:00.000Z');
    const fresh = session('fresh', '2024-01-15T10:00:00.000Z');

    // Prime the cache with the newer session only.
    await enrichAndUpload([cached], scopedRun());
    mockReadRecords.mockClear();

    // Budget of exactly 1: without the skip, the newest-first claim would spend
    // it on the already-collected session and the fresh one would get nothing.
    await enrichAndUpload([cached, fresh], scopedRun({ budget: 1 }));

    const windows = mockReadRecords.mock.calls.map(
      (c) => c[1].timeRangeFilter.startTime
    );
    expect(windows).toContain(fresh.startTime);
    expect(windows).not.toContain(cached.startTime);
  });

  test('a re-edited session is collected again rather than frozen', async () => {
    const original = session('s1', '2024-01-15T10:00:00.000Z');
    await enrichAndUpload([original], scopedRun());
    mockReadRecords.mockClear();

    const edited = {
      ...original,
      metadata: {
        ...original.metadata,
        lastModifiedTime: '2024-01-15T12:00:00.000Z',
      },
    };
    await enrichAndUpload([edited], scopedRun());

    expect(mockReadRecords).toHaveBeenCalled();
  });
});

describe('readHealthRecordsDetailed fallback short-circuits (#2191)', () => {
  const wideStart = new Date('2024-01-01T00:00:00.000Z');
  const wideEnd = new Date('2024-01-15T00:00:00.000Z');
  const addLog = require('../../../src/services/LogService')
    .addLog as jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  const retryLogs = () =>
    addLog.mock.calls.filter(([message]: [string]) =>
      String(message).includes('day window(s)')
    );

  test('a dead client is not split into per-day retries', async () => {
    mockReadRecords.mockRejectedValue(
      new Error('Health Connect client is not initialized')
    );

    const result = await readHealthRecordsDetailed(
      'Weight',
      wideStart,
      wideEnd
    );

    // One failed read, not one per day in the window.
    expect(mockReadRecords).toHaveBeenCalledTimes(1);
    expect(retryLogs()).toHaveLength(0);
    expect(result.error).toContain('client is not initialized');
  });

  test('an ordinary read failure still splits into day windows', async () => {
    mockReadRecords.mockRejectedValue(
      new Error('Something transient went wrong')
    );

    await readHealthRecordsDetailed('Weight', wideStart, wideEnd);

    expect(retryLogs()).toHaveLength(1);
    expect(mockReadRecords.mock.calls.length).toBeGreaterThan(1);
  });
});

describe('enrichExerciseSessions failure and cache semantics (#2191)', () => {
  const {
    _resetEnrichedSessionCacheForTests,
    markEnrichedSessions,
  } = require('../../../src/services/shared/enrichedSessionCache');

  const enrichAndUpload = async (
    records: unknown[],
    ctx: TelemetryRunContext
  ) => {
    const result = await enrichExerciseSessions(records, ctx);
    await markEnrichedSessions(ctx.importScope, ctx.drainCollected());
    return result;
  };

  const session = (id: string) => ({
    startTime: '2024-01-15T10:00:00.000Z',
    endTime: '2024-01-15T11:00:00.000Z',
    metadata: {
      dataOrigin: 'com.fitbit',
      id,
      lastModifiedTime: '2024-01-15T11:00:00.000Z',
    },
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    _resetEnrichedSessionCacheForTests();
    await AsyncStorage.clear();
    mockAggregateRecord.mockResolvedValue({});
    mockReadRecords.mockResolvedValue({ records: [] });
  });

  test('a rejected enrichment still fails the read, so the sync cursor holds', async () => {
    mockAggregateRecord.mockImplementation(() => {
      throw new Error('bridge exploded');
    });

    await expect(
      enrichExerciseSessions([session('s1')], scopedRun())
    ).rejects.toThrow('bridge exploded');
  });

  test('a headless run does not cache, so the next interactive run still collects the route', async () => {
    const sessions = [session('s1')];

    await enrichAndUpload(
      sessions,
      scopedRun({ budget: 3, interactive: false })
    );
    mockReadRecords.mockClear();

    // A background run cannot answer the route-consent dialog. Caching it there
    // would strand the route forever.
    await enrichAndUpload(sessions, scopedRun());

    expect(mockReadRecords).toHaveBeenCalled();
  });
});

describe('dead Health Connect client is reconnected, not abandoned (#2191)', () => {
  const {
    resetClientUnavailableState,
    getClientUnavailableCount,
  } = require('../../../src/services/healthconnect/index');
  const addLog = require('../../../src/services/LogService')
    .addLog as jest.Mock;

  const wideStart = new Date('2024-01-01T00:00:00.000Z');
  const wideEnd = new Date('2024-01-15T00:00:00.000Z');
  const deadClient = () =>
    new Error('Health Connect client is not initialized');

  beforeEach(() => {
    jest.clearAllMocks();
    resetClientUnavailableState();
    mockInitialize.mockResolvedValue(true);
  });

  const retryLogs = () =>
    addLog.mock.calls.filter(([m]: [string]) =>
      String(m).includes('day window(s)')
    );

  test('reconnects once and returns the records the retry finds', async () => {
    mockReadRecords
      .mockRejectedValueOnce(deadClient())
      .mockResolvedValueOnce({ records: [{ id: 'recovered' }] });

    const result = await readHealthRecordsDetailed(
      'Weight',
      wideStart,
      wideEnd
    );

    expect(mockInitialize).toHaveBeenCalledTimes(1);
    expect(result.records).toEqual([{ id: 'recovered' }]);
    expect(result.error).toBeUndefined();
  });

  test('reconnects once per RUN, not once per metric', async () => {
    mockReadRecords.mockRejectedValue(deadClient());

    await readHealthRecordsDetailed('Weight', wideStart, wideEnd);
    await readHealthRecordsDetailed('Steps', wideStart, wideEnd);
    await readHealthRecordsDetailed('HeartRate', wideStart, wideEnd);

    // Three metrics, one reconnect. Without the per-run guard, 33 enabled
    // metrics would mean 33 reconnect attempts.
    expect(mockInitialize).toHaveBeenCalledTimes(1);
    expect(getClientUnavailableCount()).toBe(3);
  });

  test('a still-dead client surfaces the error without day-window retries', async () => {
    mockReadRecords.mockRejectedValue(deadClient());

    const result = await readHealthRecordsDetailed(
      'Weight',
      wideStart,
      wideEnd
    );

    expect(retryLogs()).toHaveLength(0);
    expect(result.error).toContain('client is not initialized');
  });

  test('a new run gets a fresh reconnect attempt', async () => {
    mockReadRecords.mockRejectedValue(deadClient());
    await readHealthRecordsDetailed('Weight', wideStart, wideEnd);
    expect(mockInitialize).toHaveBeenCalledTimes(1);

    resetClientUnavailableState();
    await readHealthRecordsDetailed('Weight', wideStart, wideEnd);

    expect(mockInitialize).toHaveBeenCalledTimes(2);
  });

  test('a healthy read never reconnects', async () => {
    mockReadRecords.mockResolvedValue({ records: [] });

    await readHealthRecordsDetailed('Weight', wideStart, wideEnd);

    expect(mockInitialize).not.toHaveBeenCalled();
    expect(getClientUnavailableCount()).toBe(0);
  });

  test('reconnects and retries when aggregateGroupByPeriod hits a dead client', async () => {
    mockReadRecords.mockResolvedValue(offsetlessProbeResult());
    mockAggregateGroupByPeriod
      .mockRejectedValueOnce(deadClient())
      .mockResolvedValueOnce([
        periodBucket(2024, 1, 15, { COUNT_TOTAL: 5000 }),
      ]);

    const result = await getAggregatedStepsByDateDetailed(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 15)
    );

    expect(mockInitialize).toHaveBeenCalledTimes(1);
    expect(result.records).toHaveLength(1);
    expect(result.records[0].value).toBe(5000);
    expect(result.error).toBeUndefined();
  });

  test('surfaces aggregateGroupByPeriod error and tracks count when client remains dead after reconnect', async () => {
    mockReadRecords.mockResolvedValue(offsetlessProbeResult());
    mockAggregateGroupByPeriod.mockRejectedValue(deadClient());

    const result = await getAggregatedStepsByDateDetailed(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 15)
    );

    expect(mockInitialize).toHaveBeenCalledTimes(1);
    expect(getClientUnavailableCount()).toBe(1);
    expect(result.records).toHaveLength(0);
    expect(result.error).toContain('client is not initialized');
  });

  describe('record-offset aggregation recovery', () => {
    const start = localMidnight(2024, 1, 15);
    const end = localEndOfDay(2024, 1, 15);
    const probeInstant = new Date(2024, 0, 15, 12);
    const offset = deviceOffsetMinutesAt(probeInstant) + 120;
    const anchor = midnightAtOffset(2024, 1, 15, offset);

    beforeEach(() => {
      mockProbeTimeline([{ start: probeInstant, offsetMinutes: offset }]);
      mockAggregateGroupByDuration.mockReset();
    });

    test('retries the same segment and preserves the record day and offset', async () => {
      mockAggregateGroupByDuration
        .mockRejectedValueOnce(deadClient())
        .mockResolvedValueOnce([durationBucket(anchor, { COUNT_TOTAL: 5000 })]);

      const result = await getAggregatedStepsByDateDetailed(start, end);

      expect(result).toEqual({
        records: [
          {
            date: '2024-01-15',
            value: 5000,
            type: 'step',
            record_utc_offset_minutes: offset,
          },
        ],
      });
      expect(mockInitialize).toHaveBeenCalledTimes(1);
      expect(getClientUnavailableCount()).toBe(1);
      expect(mockAggregateGroupByDuration).toHaveBeenCalledTimes(2);
      const expectedQuery = {
        recordType: 'Steps',
        timeRangeFilter: {
          operator: 'between',
          startTime: new Date(anchor).toISOString(),
          endTime: localMidnight(2024, 1, 16).toISOString(),
        },
        timeRangeSlicer: { duration: 'DAYS', length: 1 },
      };
      expect(mockAggregateGroupByDuration).toHaveBeenNthCalledWith(
        1,
        expectedQuery
      );
      expect(mockAggregateGroupByDuration).toHaveBeenNthCalledWith(
        2,
        expectedQuery
      );
      expect(mockAggregateGroupByPeriod).not.toHaveBeenCalled();
    });

    test('returns the retry error without further attempts', async () => {
      mockAggregateGroupByDuration
        .mockRejectedValueOnce(deadClient())
        .mockRejectedValueOnce(new Error('permission revoked'));

      const result = await getAggregatedStepsByDateDetailed(start, end);

      expect(result).toEqual({ records: [], error: 'permission revoked' });
      expect(mockInitialize).toHaveBeenCalledTimes(1);
      expect(mockAggregateGroupByDuration).toHaveBeenCalledTimes(2);
    });

    test('preserves the original error when reconnection fails', async () => {
      mockInitialize.mockResolvedValue(false);
      mockAggregateGroupByDuration.mockRejectedValue(deadClient());

      const result = await getAggregatedStepsByDateDetailed(start, end);

      expect(result).toEqual({
        records: [],
        error: 'Health Connect client is not initialized',
      });
      expect(mockInitialize).toHaveBeenCalledTimes(1);
      expect(mockAggregateGroupByDuration).toHaveBeenCalledTimes(1);
    });

    test('does not reconnect for an unrelated aggregation error', async () => {
      mockAggregateGroupByDuration.mockRejectedValue(
        new Error('quota exceeded')
      );

      const result = await getAggregatedStepsByDateDetailed(start, end);

      expect(result).toEqual({ records: [], error: 'quota exceeded' });
      expect(mockInitialize).not.toHaveBeenCalled();
      expect(getClientUnavailableCount()).toBe(0);
      expect(mockAggregateGroupByDuration).toHaveBeenCalledTimes(1);
    });

    test('shares the reconnect budget with device-zone aggregation', async () => {
      mockReadRecords.mockResolvedValue(offsetlessProbeResult());
      mockAggregateGroupByPeriod
        .mockRejectedValueOnce(deadClient())
        .mockResolvedValueOnce([]);
      await getAggregatedStepsByDateDetailed(start, end);
      mockProbeTimeline([{ start: probeInstant, offsetMinutes: offset }]);
      mockAggregateGroupByDuration.mockRejectedValue(deadClient());

      const result = await getAggregatedStepsByDateDetailed(start, end);

      expect(result.error).toBe('Health Connect client is not initialized');
      expect(mockInitialize).toHaveBeenCalledTimes(1);
      expect(getClientUnavailableCount()).toBe(2);
      expect(mockAggregateGroupByDuration).toHaveBeenCalledTimes(1);
    });
  });

  test('concurrent aggregate reads share the in-flight reconnect attempt', async () => {
    mockReadRecords.mockResolvedValue(offsetlessProbeResult());
    let resolveInit!: (val: boolean) => void;
    const initPromise = new Promise<boolean>((resolve) => {
      resolveInit = resolve;
    });
    mockInitialize.mockImplementation(() => initPromise);
    mockAggregateGroupByPeriod
      .mockRejectedValueOnce(deadClient())
      .mockRejectedValueOnce(deadClient())
      .mockResolvedValueOnce([periodBucket(2024, 1, 15, { COUNT_TOTAL: 5000 })])
      .mockResolvedValueOnce([
        periodBucket(2024, 1, 16, { COUNT_TOTAL: 7000 }),
      ]);

    const stepsPromise = getAggregatedStepsByDateDetailed(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 15)
    );
    const stepsPromise2 = getAggregatedStepsByDateDetailed(
      localMidnight(2024, 1, 16),
      localEndOfDay(2024, 1, 16)
    );

    await new Promise((r) => setTimeout(r, 10));
    resolveInit(true);

    const [steps1, steps2] = await Promise.all([stepsPromise, stepsPromise2]);

    expect(mockInitialize).toHaveBeenCalledTimes(1);
    expect(steps1.records[0].value).toBe(5000);
    expect(steps2.records[0].value).toBe(7000);
  });
});

describe('telemetry cache commits only after a successful upload (PR #2218 review)', () => {
  const {
    _resetEnrichedSessionCacheForTests,
    markEnrichedSessions,
  } = require('../../../src/services/shared/enrichedSessionCache');

  const session = (id: string) => ({
    startTime: '2024-01-15T10:00:00.000Z',
    endTime: '2024-01-15T11:00:00.000Z',
    metadata: {
      dataOrigin: 'com.fitbit',
      id,
      lastModifiedTime: '2024-01-15T11:00:00.000Z',
    },
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    _resetEnrichedSessionCacheForTests();
    await AsyncStorage.clear();
    mockAggregateRecord.mockResolvedValue({});
    mockReadRecords.mockResolvedValue({ records: [] });
  });

  test('a failed upload leaves nothing cached, so the retry re-collects telemetry', async () => {
    const sessions = [session('s1')];

    // Upload failed: the shell never drains this run's context, so nothing is
    // persisted and the discarded context takes its staging with it.
    await enrichExerciseSessions(sessions, scopedRun());
    mockReadRecords.mockClear();

    await enrichExerciseSessions(sessions, scopedRun());

    // Without this, the retry would send a summary-only record and the route
    // and samples would be lost until the workout changed or the entry aged out.
    expect(mockReadRecords).toHaveBeenCalled();
  });

  test('a successful upload does cache, so the next run skips the reads', async () => {
    const sessions = [session('s1')];

    const ctx = scopedRun();
    await enrichExerciseSessions(sessions, ctx);
    await markEnrichedSessions(ctx.importScope, ctx.drainCollected());
    mockReadRecords.mockClear();

    await enrichExerciseSessions(sessions, scopedRun());

    expect(mockReadRecords).not.toHaveBeenCalled();
  });
});

describe('daily totals leave out exercise write-back records (#1750)', () => {
  const {
    setOwnPackageName,
  } = require('../../../src/services/healthconnect/dataTransformation');
  const {
    saveHealthPreference,
  } = require('../../../src/services/healthconnect/preferences');

  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
    mockReadRecords.mockResolvedValue(offsetlessProbeResult());
    setOwnPackageName('com.sparky.app');
  });

  afterEach(() => {
    setOwnPackageName(null);
  });

  // Answers per record type and filter, since the active-calorie read also
  // asks for other calorie types.
  const answer = (withOwn: number, withoutOwn: number, origins: string[]) =>
    mockAggregateGroupByPeriod.mockImplementation(
      async (request: { recordType: string; dataOriginFilter?: string[] }) => {
        if (request.recordType !== 'ActiveCaloriesBurned') return [];
        return request.dataOriginFilter
          ? [
              periodBucket(2024, 1, 15, {
                ACTIVE_CALORIES_TOTAL: { inKilocalories: withoutOwn },
                dataOrigins: request.dataOriginFilter,
              }),
            ]
          : [
              periodBucket(2024, 1, 15, {
                ACTIVE_CALORIES_TOTAL: { inKilocalories: withOwn },
                dataOrigins: origins,
              }),
            ];
      }
    );

  const activeCalls = () =>
    mockAggregateGroupByPeriod.mock.calls
      .map(([request]) => request)
      .filter(
        (request: { recordType: string }) =>
          request.recordType === 'ActiveCaloriesBurned'
      );

  test('re-aggregates without this app once it has written a workout', async () => {
    await saveHealthPreference('writebackExerciseFilterOwn', true);
    answer(700, 500, ['com.sparky.app', 'com.watch.app']);

    const result = await getAggregatedActiveCaloriesByDate(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 15)
    );

    expect(result[0].value).toBe(500);
    expect(activeCalls()[1]).toMatchObject({
      dataOriginFilter: ['com.watch.app'],
    });
  });

  test('leaves the query alone until something was written', async () => {
    answer(700, 500, ['com.sparky.app', 'com.watch.app']);

    const result = await getAggregatedActiveCaloriesByDate(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 15)
    );

    expect(result[0].value).toBe(700);
    expect(activeCalls()).toHaveLength(1);
  });

  test('reads nothing when this app was the only contributor', async () => {
    await saveHealthPreference('writebackExerciseFilterOwn', true);
    answer(300, 0, ['com.sparky.app']);

    const result = await getAggregatedActiveCaloriesByDate(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 15)
    );

    expect(result).toEqual([]);
  });

  test('finds an app hidden behind this app by priority deduplication', async () => {
    await saveHealthPreference('writebackExerciseFilterOwn', true);
    answer(300, 200, ['com.sparky.app']);
    const ownStart = '2024-01-15T08:00:00.000Z';
    mockReadRecords.mockImplementation(
      async (
        _recordType: string,
        options: {
          dataOriginFilter?: string[];
          timeRangeFilter?: { startTime?: string };
        }
      ) => {
        if (options.dataOriginFilter?.includes('com.sparky.app')) {
          return {
            records: [
              {
                startTime: ownStart,
                endTime: '2024-01-15T08:30:00.000Z',
                metadata: { dataOrigin: 'com.sparky.app' },
              },
            ],
          };
        }
        if (options.timeRangeFilter?.startTime === ownStart) {
          return {
            records: [
              { metadata: { dataOrigin: 'com.sparky.app' } },
              { metadata: { dataOrigin: 'com.watch.app' } },
            ],
          };
        }
        return offsetlessProbeResult();
      }
    );

    const result = await getAggregatedActiveCaloriesByDate(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 15)
    );

    expect(result[0].value).toBe(200);
    expect(activeCalls()[1]).toMatchObject({
      dataOriginFilter: ['com.watch.app'],
    });
  });

  test('excludes own workouts from a derived preview without reading active records', async () => {
    await saveHealthPreference('writebackExerciseFilterOwn', true);
    // The watch is hidden by Sparky's higher priority until we look at the
    // underlying total records. The active-energy windows are not readable.
    mockReadRecords.mockImplementation(
      async (_type: string, options: { pageSize?: number }) =>
        options.pageSize === 1
          ? offsetlessProbeResult()
          : { records: [{ metadata: { dataOrigin: 'com.watch.app' } }] }
    );
    mockAggregateGroupByPeriod.mockImplementation(
      async ({
        recordType,
        dataOriginFilter,
      }: {
        recordType: string;
        dataOriginFilter?: string[];
      }) => {
        if (recordType === 'BasalMetabolicRate')
          return [
            periodBucket(2024, 1, 15, {
              BASAL_CALORIES_TOTAL: { inKilocalories: 1750 },
            }),
          ];
        return [
          periodBucket(2024, 1, 15, {
            ENERGY_TOTAL: { inKilocalories: dataOriginFilter ? 2400 : 2700 },
            dataOrigins: dataOriginFilter ?? ['com.sparky.app'],
          }),
        ];
      }
    );
    const records = await getAggregatedActiveCaloriesByDate(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 15),
      new Set(['TotalCaloriesBurned', 'BasalMetabolicRate'])
    );
    expect(records[0]?.value).toBe(650);
    expect(mockAggregateGroupByPeriod).toHaveBeenCalledWith(
      expect.objectContaining({
        recordType: 'TotalCaloriesBurned',
        dataOriginFilter: ['com.watch.app'],
      })
    );
    expect(mockReadRecords.mock.calls.map(([type]) => type)).not.toContain(
      'ActiveCaloriesBurned'
    );
  });

  test('fails the day when origin discovery cannot be read', async () => {
    await saveHealthPreference('writebackExerciseFilterOwn', true);
    answer(300, 200, ['com.sparky.app']);
    mockReadRecords.mockImplementation(
      async (_recordType: string, options: { dataOriginFilter?: string[] }) => {
        if (options.dataOriginFilter?.includes('com.sparky.app')) {
          throw new Error('quota');
        }
        return offsetlessProbeResult();
      }
    );

    const result = await getAggregatedActiveCaloriesByDateDetailed(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 15)
    );

    expect(result.error).toContain('quota');
    expect(result.records).toEqual([]);
  });

  test('fails the day when origin discovery runs past its page limit', async () => {
    await saveHealthPreference('writebackExerciseFilterOwn', true);
    answer(300, 200, ['com.sparky.app']);
    mockReadRecords.mockImplementation(
      async (_recordType: string, options: { dataOriginFilter?: string[] }) => {
        if (options.dataOriginFilter?.includes('com.sparky.app')) {
          return { records: [], pageToken: 'more' };
        }
        return offsetlessProbeResult();
      }
    );

    const result = await getAggregatedActiveCaloriesByDateDetailed(
      localMidnight(2024, 1, 15),
      localEndOfDay(2024, 1, 15)
    );

    expect(result.error).toContain('origin discovery exceeded');
  });

  test('drops written sessions before enrichment', async () => {
    const result = await enrichExerciseSessions(
      [
        {
          startTime: '2024-01-15T08:00:00Z',
          endTime: '2024-01-15T08:30:00Z',
          metadata: {
            clientRecordId: 'sparky-exercise-individual-e1-session-1',
          },
        },
      ],
      createTelemetryRunContext()
    );
    expect(result).toEqual([]);
  });
});
