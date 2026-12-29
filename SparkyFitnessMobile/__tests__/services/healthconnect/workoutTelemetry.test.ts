import { createTelemetryRunContext } from '../../../src/services/shared/telemetryBudget';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { readRecords, requestExerciseRoute } from 'react-native-health-connect';
import {
  collectSessionRoute,
  collectSessionTelemetry,
  prefetchSessionRoutes,
} from '../../../src/services/healthconnect/workoutTelemetry';
import {
  _resetEnrichedSessionCacheForTests,
  markEnrichedSessions,
} from '../../../src/services/shared/enrichedSessionCache';

jest.mock('../../../src/services/LogService', () => ({
  addLog: jest.fn(),
}));

const mockReadRecords = readRecords as unknown as jest.Mock;
const mockRequestRoute = requestExerciseRoute as unknown as jest.Mock;

/**
 * prefetchSessionRoutes runs before the enrichment pass and outside its
 * telemetry budget. Unbounded, a year-long window pages through thousands of
 * sessions and serially resolves consent for each one — recreating the
 * foreground stall that bounding exists to prevent (#2191).
 */
describe('prefetchSessionRoutes is bounded', () => {
  const consentRequired = (i: number) => ({
    startTime: `2024-01-${String(1 + (i % 28)).padStart(2, '0')}T10:00:00.000Z`,
    endTime: `2024-01-${String(1 + (i % 28)).padStart(2, '0')}T11:00:00.000Z`,
    exerciseRoute: { type: 'CONSENT_REQUIRED' },
    metadata: {
      id: `session-${i}`,
      lastModifiedTime: '2024-01-01T00:00:00.000Z',
    },
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    _resetEnrichedSessionCacheForTests();
    await AsyncStorage.clear();
    mockReadRecords.mockResolvedValue({ records: [] });
    mockRequestRoute.mockResolvedValue([]);
  });

  test('stops at the limit instead of resolving consent for every session', async () => {
    mockReadRecords.mockResolvedValue({
      records: Array.from({ length: 200 }, (_, i) => consentRequired(i)),
    });

    await prefetchSessionRoutes(
      new Date('2024-01-01'),
      new Date('2024-02-01'),
      5,
      createTelemetryRunContext()
    );

    // Exactly, not at most: an upper bound also passes if the implementation
    // resolved nothing, which would hide a prefetch that stopped too early.
    expect(mockRequestRoute).toHaveBeenCalledTimes(5);
  });

  test('the limit counts enrichment candidates, not consent requests', async () => {
    // enrichExerciseSessions claims a budget slot for EVERY valid uncached
    // session, whether or not it needs consent. Counting only issued requests
    // let the prefetch skip past the newest sessions (embedded route, or none)
    // without spending its limit, walk back to older ones, and prompt for
    // sessions enrichment would never reach.
    const withEmbeddedRoute = (i: number) => ({
      ...consentRequired(i),
      exerciseRoute: {
        type: 'DATA',
        route: [
          { time: '2024-01-01T10:00:00.000Z', latitude: 1, longitude: 2 },
        ],
      },
    });

    mockReadRecords.mockResolvedValue({
      records: [
        // Newest five already carry their route — candidates all the same.
        ...Array.from({ length: 5 }, (_, i) => withEmbeddedRoute(27 - i)),
        ...Array.from({ length: 20 }, (_, i) => consentRequired(i)),
      ],
    });

    await prefetchSessionRoutes(
      new Date('2024-01-01'),
      new Date('2024-02-01'),
      5,
      createTelemetryRunContext()
    );

    // The five newest consumed the whole limit, so nothing older is prompted.
    expect(mockRequestRoute).not.toHaveBeenCalled();
  });

  test('sessions with an unusable window are not candidates', async () => {
    // Enrichment rejects these before claiming, so the prefetch must not spend
    // its limit on them either — otherwise the two walks diverge.
    const invalid = (i: number) => ({
      ...consentRequired(i),
      endTime: '2024-01-01T09:00:00.000Z',
      startTime: '2024-01-01T10:00:00.000Z',
    });

    mockReadRecords.mockResolvedValue({
      records: [
        ...Array.from({ length: 5 }, (_, i) => invalid(i)),
        ...Array.from({ length: 5 }, (_, i) => consentRequired(100 + i)),
      ],
    });

    await prefetchSessionRoutes(
      new Date('2024-01-01'),
      new Date('2024-02-01'),
      5,
      createTelemetryRunContext()
    );

    expect(mockRequestRoute).toHaveBeenCalledTimes(5);
  });

  test('a zero limit resolves nothing at all', async () => {
    mockReadRecords.mockResolvedValue({ records: [consentRequired(0)] });

    await prefetchSessionRoutes(
      new Date('2024-01-01'),
      new Date('2024-02-01'),
      0,
      createTelemetryRunContext()
    );

    expect(mockRequestRoute).not.toHaveBeenCalled();
  });

  test('spends the limit newest-first, matching enrichment claim order', async () => {
    mockReadRecords.mockResolvedValue({
      records: [consentRequired(0), consentRequired(5), consentRequired(20)],
    });

    await prefetchSessionRoutes(
      new Date('2024-01-01'),
      new Date('2024-02-01'),
      1,
      createTelemetryRunContext()
    );

    expect(mockRequestRoute).toHaveBeenCalledTimes(1);
    expect(mockRequestRoute).toHaveBeenCalledWith('session-20');
  });

  test('Quick Sync skips Sparky exports and reserves room for the backlog', async () => {
    const now = Date.parse('2024-01-28T16:00:00.000Z');
    const recent = consentRequired(27);
    const another = {
      ...consentRequired(26),
      startTime: '2024-01-28T08:00:00.000Z',
      endTime: '2024-01-28T09:00:00.000Z',
    };
    const own = {
      ...consentRequired(25),
      startTime: '2024-01-28T12:00:00.000Z',
      endTime: '2024-01-28T13:00:00.000Z',
      metadata: { id: 'own', clientRecordId: 'sparky-exercise-1' },
    };
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    try {
      mockReadRecords.mockResolvedValue({
        records: [recent, another, own, consentRequired(0)],
      });
      await prefetchSessionRoutes(
        new Date('2024-01-01'),
        new Date(now),
        2,
        createTelemetryRunContext({ budget: 2 })
      );
      expect(mockRequestRoute.mock.calls.map(([id]) => id)).toEqual([
        'session-27',
        'session-0',
      ]);
    } finally {
      clock.mockRestore();
    }
  });

  test('a headless run never reads sessions or prompts for routes during prefetch', async () => {
    mockReadRecords.mockResolvedValue({ records: [consentRequired(0)] });
    await prefetchSessionRoutes(
      new Date('2024-01-01'),
      new Date('2024-02-01'),
      2,
      createTelemetryRunContext({ interactive: false })
    );
    expect(mockReadRecords).not.toHaveBeenCalled();
    expect(mockRequestRoute).not.toHaveBeenCalled();
  });

  test('skips sessions whose telemetry was already collected', async () => {
    const already = consentRequired(3);
    await markEnrichedSessions('owner', [
      `${already.metadata.id}:${already.metadata.lastModifiedTime}`,
    ]);
    mockReadRecords.mockResolvedValue({ records: [already] });

    await prefetchSessionRoutes(
      new Date('2024-01-01'),
      new Date('2024-02-01'),
      5,
      createTelemetryRunContext({ importScope: 'owner' })
    );

    // Enrichment will skip this session, so warming its route is wasted
    // consent work.
    expect(mockRequestRoute).not.toHaveBeenCalled();
    await prefetchSessionRoutes(
      new Date('2024-01-01'),
      new Date('2024-02-01'),
      5,
      createTelemetryRunContext({ importScope: 'second' })
    );
    expect(mockRequestRoute).toHaveBeenCalledWith(already.metadata.id);
  });
});

describe('prefetchSessionRoutes denial propagation (A3)', () => {
  const consentSession = (id: string) => ({
    startTime: '2024-01-15T10:00:00.000Z',
    endTime: '2024-01-15T11:00:00.000Z',
    exerciseRoute: { type: 'CONSENT_REQUIRED', route: [] },
    metadata: {
      id,
      dataOrigin: 'com.gadgetbridge',
      lastModifiedTime: '2024-01-15T11:05:00.000Z',
    },
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    _resetEnrichedSessionCacheForTests();
    await AsyncStorage.clear();
    mockReadRecords.mockResolvedValue({ records: [] });
    mockRequestRoute.mockResolvedValue([]);
  });

  test('keeps a route-denied session uncached while the 24h cooldown is active without re-prompting, then heals once expired', async () => {
    const session = consentSession('denial-1');
    const nowSpy = jest.spyOn(Date, 'now');
    const t0 = Date.parse('2024-01-15T12:00:00.000Z');
    nowSpy.mockReturnValue(t0);
    mockReadRecords.mockImplementation((recordType: string) =>
      Promise.resolve(
        recordType === 'ExerciseSession'
          ? { records: [session] }
          : recordType === 'HeartRate'
            ? {
                records: [
                  {
                    samples: [
                      { time: '2024-01-15T10:15:00.000Z', beatsPerMinute: 120 },
                    ],
                  },
                ],
              }
            : { records: [] }
      )
    );
    try {
      mockRequestRoute.mockRejectedValueOnce(new Error('transient error'));

      // Sync 1: prefetch throws -> writes 'denied' and records in-run denial.
      const firstRun = createTelemetryRunContext();
      await prefetchSessionRoutes(
        new Date('2024-01-15T00:00:00.000Z'),
        new Date('2024-01-16T00:00:00.000Z'),
        5,
        firstRun
      );
      expect(mockRequestRoute).toHaveBeenCalledTimes(1);

      // Non-interactive background read must NOT consume the in-run denial marker.
      const bgOnDenial = jest.fn();
      await collectSessionRoute(session, false, bgOnDenial);
      expect(bgOnDenial).not.toHaveBeenCalled();

      // Sync 1 telemetry collection consumes the marker -> incomplete: true,
      // without re-prompting, while still keeping the HR telemetry that succeeded.
      const firstBundle = await collectSessionTelemetry(session, firstRun);
      expect(mockRequestRoute).toHaveBeenCalledTimes(1);
      expect(firstBundle.incomplete).toBe(true);
      expect(firstBundle.hr_samples).toHaveLength(1);

      // Sync 2 within 24h: a fresh run has no denial marker and respects the
      // 24h cooldown (no re-prompt), AND collectSessionRoute still flags
      // incomplete so the session is NOT permanently cached before expiry.
      nowSpy.mockReturnValue(t0 + 6 * 60 * 60 * 1000);
      const secondRun = createTelemetryRunContext();
      await prefetchSessionRoutes(
        new Date('2024-01-15T00:00:00.000Z'),
        new Date('2024-01-16T00:00:00.000Z'),
        5,
        secondRun
      );
      expect(mockRequestRoute).toHaveBeenCalledTimes(1);

      const secondBundle = await collectSessionTelemetry(session, secondRun);
      expect(mockRequestRoute).toHaveBeenCalledTimes(1);
      expect(secondBundle.incomplete).toBe(true);
      expect(secondBundle.hr_samples).toHaveLength(1);

      // Sync 3 after DENIAL_EXPIRY_MS (24h): prefetch prompts again, succeeds,
      // and bundle settles cleanly with the route.
      nowSpy.mockReturnValue(t0 + 25 * 60 * 60 * 1000);
      mockRequestRoute.mockResolvedValueOnce([
        { time: '2024-01-15T10:10:00.000Z', latitude: 51.5, longitude: -0.12 },
      ]);
      const thirdRun = createTelemetryRunContext();
      await prefetchSessionRoutes(
        new Date('2024-01-15T00:00:00.000Z'),
        new Date('2024-01-16T00:00:00.000Z'),
        5,
        thirdRun
      );
      expect(mockRequestRoute).toHaveBeenCalledTimes(2);

      const thirdBundle = await collectSessionTelemetry(session, thirdRun);
      expect(thirdBundle.incomplete).toBeUndefined();
      expect(thirdBundle.gps_points).toHaveLength(1);
      expect(thirdBundle.hr_samples).toHaveLength(1);
    } finally {
      nowSpy.mockRestore();
    }
  });

  test('re-prompts and heals after the 24h denial window expires', async () => {
    const session = consentSession('denial-expire-1');
    mockReadRecords.mockResolvedValue({ records: [session] });
    const nowSpy = jest.spyOn(Date, 'now');
    const t0 = Date.parse('2024-01-15T12:00:00.000Z');
    nowSpy.mockReturnValue(t0);
    try {
      mockRequestRoute.mockRejectedValueOnce(new Error('transient error'));
      const denialRun = createTelemetryRunContext();
      await prefetchSessionRoutes(
        new Date('2024-01-15T00:00:00.000Z'),
        new Date('2024-01-16T00:00:00.000Z'),
        5,
        denialRun
      );
      const onDenial = jest.fn();
      expect(
        await collectSessionRoute(session, true, onDenial, denialRun.routes)
      ).toEqual([]);
      expect(onDenial).toHaveBeenCalledTimes(1);

      // Advance past 24h DENIAL_EXPIRY_MS -> prefetch re-prompts and succeeds.
      nowSpy.mockReturnValue(t0 + 25 * 60 * 60 * 1000);
      mockRequestRoute.mockResolvedValueOnce([
        { time: '2024-01-15T10:10:00.000Z', latitude: 51.5, longitude: -0.12 },
      ]);
      const retryRun = createTelemetryRunContext();
      await prefetchSessionRoutes(
        new Date('2024-01-15T00:00:00.000Z'),
        new Date('2024-01-16T00:00:00.000Z'),
        5,
        retryRun
      );
      const onDenialAfter = jest.fn();
      const points = await collectSessionRoute(
        session,
        true,
        onDenialAfter,
        retryRun.routes
      );
      expect(mockRequestRoute).toHaveBeenCalledTimes(2);
      expect(onDenialAfter).not.toHaveBeenCalled();
      expect(points).toHaveLength(1);
    } finally {
      nowSpy.mockRestore();
    }
  });
});

describe('collectSessionTelemetry incompleteSeries reporting', () => {
  const bikingSession = {
    startTime: '2024-01-15T10:00:00.000Z',
    endTime: '2024-01-15T10:30:00.000Z',
    exerciseType: 8, // Biking
    laps: [
      {
        startTime: '2024-01-15T10:00:00.000Z',
        endTime: '2024-01-15T10:30:00.000Z',
      },
    ],
    exerciseRoute: {
      type: 'DATA',
      route: [
        { time: '2024-01-15T10:00:00.000Z', latitude: 51.5, longitude: -0.12 },
        {
          time: '2024-01-15T10:01:00.000Z',
          latitude: 51.505,
          longitude: -0.12,
        },
      ],
    },
    metadata: {
      id: 'incomplete-series-1',
      dataOrigin: 'com.gadgetbridge',
      lastModifiedTime: '2024-01-15T10:35:00.000Z',
    },
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    _resetEnrichedSessionCacheForTests();
    await AsyncStorage.clear();
    mockReadRecords.mockResolvedValue({ records: [] });
    mockRequestRoute.mockResolvedValue([]);
  });

  test('records failed Power and Speed series in incompleteSeries while preserving fulfilled telemetry', async () => {
    mockReadRecords.mockImplementation((recordType: string) => {
      if (recordType === 'Power' || recordType === 'Speed') {
        return Promise.reject(new Error('API call quota exceeded'));
      }
      if (recordType === 'HeartRate') {
        return Promise.resolve({
          records: [
            {
              samples: [
                { time: '2024-01-15T10:00:00.000Z', beatsPerMinute: 135 },
              ],
            },
          ],
        });
      }
      return Promise.resolve({ records: [] });
    });

    const bundle = await collectSessionTelemetry(bikingSession, {
      interactive: true,
    });

    expect(bundle.incomplete).toBe(true);
    expect(bundle.incompleteSeries).toEqual(['speed', 'power']);
    expect(bundle.gps_points).toHaveLength(2);
    expect(bundle.hr_samples).toHaveLength(1);
    expect(bundle.laps).toHaveLength(1);
  });

  test('deduplicates cadence failures across both cadence record types into a single cad key', async () => {
    const unknownTypeSession = {
      ...bikingSession,
      exerciseType: undefined,
    };
    mockReadRecords.mockImplementation((recordType: string) => {
      if (
        recordType === 'StepsCadence' ||
        recordType === 'CyclingPedalingCadence'
      ) {
        return Promise.reject(new Error('Binder transaction failed'));
      }
      return Promise.resolve({ records: [] });
    });

    const bundle = await collectSessionTelemetry(unknownTypeSession, {
      interactive: true,
    });

    expect(bundle.incomplete).toBe(true);
    expect(bundle.incompleteSeries).toEqual(['cad']);
  });

  test('omits incompleteSeries when errors are permanent unauthorized failures', async () => {
    mockReadRecords.mockRejectedValue(
      new Error('SecurityException: not authorized')
    );

    const bundle = await collectSessionTelemetry(bikingSession, {
      interactive: true,
    });

    expect(bundle.incomplete).toBeUndefined();
    expect(bundle.incompleteSeries).toBeUndefined();
  });
});
