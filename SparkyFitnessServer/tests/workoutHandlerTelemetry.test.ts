import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { MAX_WORKOUT_TRACK_POINTS } from '@workspace/shared';
import type { HealthEntryContext } from '../services/healthDataHandlers.js';
import { MAX_LAP_SAMPLE_WORK } from '../services/workoutTelemetryDerivation.js';

vi.mock('../models/exercise.js', () => ({
  default: {
    findExerciseByNameAndUserId: vi.fn(),
    createExercise: vi.fn(),
    getExerciseBySourceAndSourceId: vi.fn(),
    updateExercise: vi.fn(),
  },
}));
vi.mock('../models/exerciseEntry.js', () => ({
  default: { createExerciseEntry: vi.fn() },
  // The handler imports the real column list to build its allowlist; a trimmed
  // but representative set keeps the mock honest without restating all 41.
  EXERCISE_ENTRY_TELEMETRY_COLUMNS: [
    'max_heart_rate',
    'avg_speed_mps',
    'max_speed_mps',
    'avg_moving_speed_mps',
    'moving_time_seconds',
    'avg_cadence',
    'elevation_gain_meters',
    'elevation_loss_meters',
    'elapsed_time_seconds',
    'active_calories',
    'gear_name',
  ],
}));
vi.mock('../models/activityDetailsRepository.js', () => ({
  default: { createActivityDetail: vi.fn() },
}));
vi.mock('../models/workoutTelemetryRepository.js', () => ({
  bulkInsertExerciseEntryGpsPoints: vi.fn(),
  bulkInsertExerciseEntryLaps: vi.fn(),
  bulkInsertExerciseEntryHrZones: vi.fn(),
  getGpsPointsForExerciseEntry: vi.fn(),
  persistWorkoutTrackAndLapsAtomically: vi.fn(),
}));
vi.mock('../services/healthMetricSampleWriter.js', () => ({
  upsertSamplesByDay: vi.fn(),
}));
vi.mock('../models/measurementRepository.js', () => ({ default: {} }));
// The person's zones: a date of birth of 1990-08-04 on 2026-08-04 and nothing
// set, so max heart rate is the age estimate (Nes, 188).
vi.mock('../services/heartRateZoneService.js', async () => {
  const shared = await import('@workspace/shared');
  return {
    default: {
      resolveZonesForUser: vi.fn(
        async (_userId: string, observedMaxBpm?: number) =>
          shared.resolveHeartRateZones({
            dateOfBirth: '1990-08-04',
            today: '2026-08-04',
            observedMaxBpm,
          })
      ),
    },
  };
});
vi.mock('../models/waterContainerRepository.js', () => ({ default: {} }));

const { HEALTH_TYPE_HANDLERS, invalidWorkoutReason } =
  await import('../services/healthDataHandlers.js');
const exerciseDb = (await import('../models/exercise.js')).default;
const exerciseEntryDb = (await import('../models/exerciseEntry.js')).default;
const activityDetailsRepository = (
  await import('../models/activityDetailsRepository.js')
).default;
const telemetryRepo = await import('../models/workoutTelemetryRepository.js');
const { upsertSamplesByDay } =
  await import('../services/healthMetricSampleWriter.js');

const workoutHandler = HEALTH_TYPE_HANDLERS['Workout'];

const ENTRY_ID = 'entry-uuid-1';

function makeCtx(
  overrides: Partial<HealthEntryContext> = {}
): HealthEntryContext {
  return {
    userId: 'user-1',
    actingUserId: 'user-1',
    parsedDate: '2026-08-04',
    entryTimestamp: '2026-08-04T09:00:00.000Z',
    entryHour: 9,
    legacyWorkoutSetMinutes: false,
    getSleepContext: vi.fn().mockResolvedValue({
      tz: 'UTC',
      userProfile: { date_of_birth: '1990-08-04' },
    }),
    processSleepEntry: vi.fn(),
    resolveCategory: vi.fn(),
    ...overrides,
  } as unknown as HealthEntryContext;
}

const at = (seconds: number): string =>
  new Date(
    Date.parse('2026-08-04T09:00:00.000Z') + seconds * 1000
  ).toISOString();

function baseEntry(extra: Record<string, unknown> = {}) {
  return {
    type: 'ExerciseSession',
    source: 'HealthKit',
    source_id: 'hk-workout-1',
    activityType: 'Outdoor Walk',
    caloriesBurned: 150,
    distance: 2.4,
    duration: 1800,
    ...extra,
  };
}

interface CapturedAtomicPlan {
  gpsRows?: unknown[];
  laps?: unknown[];
}

let capturedAtomicPlans: CapturedAtomicPlan[] = [];

function mockAtomicWithExisting(existingPoints: unknown[]) {
  (
    telemetryRepo.persistWorkoutTrackAndLapsAtomically as Mock
  ).mockImplementationOnce(
    async (
      _userId: string,
      _actingUserId: string,
      _entryId: string,
      options: { readExistingTrack: boolean },
      buildPlan: (
        existing: unknown[]
      ) => CapturedAtomicPlan | Promise<CapturedAtomicPlan>
    ) => {
      const plan = await buildPlan(
        options.readExistingTrack ? existingPoints : []
      );
      capturedAtomicPlans.push(plan);
      return { gpsRows: [], laps: [] };
    }
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  capturedAtomicPlans = [];
  (exerciseDb.getExerciseBySourceAndSourceId as Mock).mockResolvedValue(null);
  (exerciseDb.findExerciseByNameAndUserId as Mock).mockResolvedValue(null);
  (exerciseDb.createExercise as Mock).mockResolvedValue({ id: 'exercise-1' });
  (exerciseDb.updateExercise as Mock).mockResolvedValue({ id: 'exercise-1' });
  (exerciseEntryDb.createExerciseEntry as Mock).mockResolvedValue({
    id: ENTRY_ID,
  });
  (telemetryRepo.bulkInsertExerciseEntryGpsPoints as Mock).mockResolvedValue(
    []
  );
  (telemetryRepo.getGpsPointsForExerciseEntry as Mock).mockResolvedValue(null);
  (
    telemetryRepo.persistWorkoutTrackAndLapsAtomically as Mock
  ).mockImplementation(
    async (
      _userId: string,
      _actingUserId: string,
      _entryId: string,
      _options: { readExistingTrack: boolean },
      buildPlan: (
        existing: unknown[]
      ) => CapturedAtomicPlan | Promise<CapturedAtomicPlan>
    ) => {
      const plan = await buildPlan([]);
      capturedAtomicPlans.push(plan);
      return { gpsRows: [], laps: [] };
    }
  );
});

// The raw provider dump used to be stored after the entry had committed, on a
// connection of its own. That is how the reported sync lost it: a second sync of
// the same source deletes the parent between the two writes, and the detail's
// RLS policy resolves that parent through an EXISTS subquery, so the insert
// fails as a row-level security violation instead of a foreign-key error.
describe('workoutHandler — raw provider data', () => {
  it('hands the raw dump to the entry write instead of a second connection', async () => {
    await workoutHandler.handle(
      baseEntry({ raw_data: { activityId: 'hk-workout-1' } }),
      makeCtx()
    );

    const options = (exerciseEntryDb.createExerciseEntry as Mock).mock
      .calls[0][5];
    expect(options.activityDetail).toEqual({
      provider_name: 'HealthKit',
      detail_type: 'ExerciseSession_raw_data',
      detail_data: JSON.stringify({ activityId: 'hk-workout-1' }),
      created_by_user_id: 'user-1',
      updated_by_user_id: 'user-1',
    });
    expect(
      activityDetailsRepository.createActivityDetail
    ).not.toHaveBeenCalled();
  });

  it('sends no activity detail when the provider sent no raw data', async () => {
    await workoutHandler.handle(baseEntry(), makeCtx());

    const options = (exerciseEntryDb.createExerciseEntry as Mock).mock
      .calls[0][5];
    expect(options?.activityDetail).toBeUndefined();
  });
});

describe('workoutHandler — backward compatibility', () => {
  // The regression guard that makes the server safe to deploy ahead of any app
  // release: a client that sends no telemetry must take exactly the old path.
  it('writes no telemetry tables for a payload without telemetry', async () => {
    const result = await workoutHandler.handle(baseEntry(), makeCtx());

    expect(result.status).toBe('success');
    expect(
      telemetryRepo.persistWorkoutTrackAndLapsAtomically
    ).not.toHaveBeenCalled();
    expect(
      telemetryRepo.bulkInsertExerciseEntryGpsPoints
    ).not.toHaveBeenCalled();
    expect(telemetryRepo.bulkInsertExerciseEntryLaps).not.toHaveBeenCalled();
    expect(telemetryRepo.bulkInsertExerciseEntryHrZones).not.toHaveBeenCalled();
    expect(upsertSamplesByDay).not.toHaveBeenCalled();
  });

  it('does not invent telemetry columns when none were sent', async () => {
    await workoutHandler.handle(baseEntry(), makeCtx());

    const payload = (exerciseEntryDb.createExerciseEntry as Mock).mock
      .calls[0][1];
    expect(payload.avg_heart_rate).toBeUndefined();
    expect(payload.max_speed_mps).toBeUndefined();
  });

  it('passes the payload source_id through to the entry', async () => {
    // source_id is the dedup key: dropping it turns every re-sync of the same
    // session into a duplicate entry.
    await workoutHandler.handle(
      baseEntry({ telemetry: { max_heart_rate: 138 } }),
      makeCtx()
    );

    const payload = (exerciseEntryDb.createExerciseEntry as Mock).mock
      .calls[0][1];
    expect(payload.source_id).toBe('hk-workout-1');
  });

  it('stores the workout start as a local entry time', async () => {
    await workoutHandler.handle(baseEntry(), makeCtx());

    const payload = (exerciseEntryDb.createExerciseEntry as Mock).mock
      .calls[0][1];
    expect(payload.entry_time).toBe('09:00:00');
  });

  it('still saves the workout when record_timezone is not a real zone', async () => {
    const result = await workoutHandler.handle(
      baseEntry({ record_timezone: 'Not/AZone' }),
      makeCtx()
    );

    expect(result.status).toBe('success');
    const payload = (exerciseEntryDb.createExerciseEntry as Mock).mock
      .calls[0][1];
    expect(payload.entry_time).toBeUndefined();
  });

  it('persists provider-associated workout steps for calorie deduplication', async () => {
    await workoutHandler.handle(baseEntry({ steps: 6123 }), makeCtx());

    const payload = (exerciseEntryDb.createExerciseEntry as Mock).mock
      .calls[0][1];
    expect(payload.steps).toBe(6123);
  });

  it('does not invent workout steps when the provider sends none', async () => {
    await workoutHandler.handle(baseEntry(), makeCtx());

    const payload = (exerciseEntryDb.createExerciseEntry as Mock).mock
      .calls[0][1];
    expect(payload.steps).toBeUndefined();
  });

  it('omits distance instead of coercing to 0 when the provider omits or nulls it', async () => {
    const withoutDistance = baseEntry();
    delete (withoutDistance as Record<string, unknown>).distance;
    await workoutHandler.handle(withoutDistance, makeCtx());

    const omittedPayload = (exerciseEntryDb.createExerciseEntry as Mock).mock
      .calls[0][1];
    expect(omittedPayload.distance).toBeUndefined();
    expect('distance' in omittedPayload).toBe(false);

    await workoutHandler.handle(baseEntry({ distance: null }), makeCtx());
    const nullPayload = (exerciseEntryDb.createExerciseEntry as Mock).mock
      .calls[1][1];
    expect(nullPayload.distance).toBeUndefined();
    expect('distance' in nullPayload).toBe(false);
  });
});

describe('workoutHandler — exercise modality', () => {
  it('creates an outdoor walk as a distance activity', async () => {
    await workoutHandler.handle(baseEntry(), makeCtx());

    expect(exerciseDb.createExercise as Mock).toHaveBeenCalledWith(
      expect.objectContaining({
        category: 'Cardio',
        modality: 'duration_distance',
      })
    );
  });

  it('creates a stationary bike as duration-only', async () => {
    await workoutHandler.handle(
      baseEntry({ activityType: 'Indoor Cycle' }),
      makeCtx()
    );

    expect(exerciseDb.createExercise as Mock).toHaveBeenCalledWith(
      expect.objectContaining({ modality: 'duration' })
    );
  });
});

describe('workoutHandler — telemetry columns', () => {
  it('passes allowlisted telemetry through to the entry', async () => {
    await workoutHandler.handle(
      baseEntry({
        telemetry: {
          avg_heart_rate: 112,
          max_heart_rate: 138,
          elevation_gain_meters: 24,
          gear_name: 'Trail shoes',
        },
      }),
      makeCtx()
    );

    const payload = (exerciseEntryDb.createExerciseEntry as Mock).mock
      .calls[0][1];
    expect(payload).toMatchObject({
      avg_heart_rate: 112,
      max_heart_rate: 138,
      elevation_gain_meters: 24,
      gear_name: 'Trail shoes',
    });
  });

  it('drops unknown keys so the payload cannot write arbitrary columns', async () => {
    await workoutHandler.handle(
      baseEntry({
        telemetry: {
          avg_heart_rate: 112,
          user_id: 'attacker',
          notes: 'injected',
          id: 'forced-id',
        },
      }),
      makeCtx()
    );

    const payload = (exerciseEntryDb.createExerciseEntry as Mock).mock
      .calls[0][1];
    expect(payload.user_id).toBeUndefined();
    expect(payload.notes).not.toBe('injected');
    expect(payload.id).toBeUndefined();
  });

  it('rejects non-finite numbers', async () => {
    await workoutHandler.handle(
      baseEntry({
        telemetry: { max_heart_rate: Number.NaN, avg_cadence: Infinity },
      }),
      makeCtx()
    );

    const payload = (exerciseEntryDb.createExerciseEntry as Mock).mock
      .calls[0][1];
    expect(payload.max_heart_rate).toBeUndefined();
    expect(payload.avg_cadence).toBeUndefined();
  });

  it('lets a device-reported value win over one derived from the series', async () => {
    await workoutHandler.handle(
      baseEntry({
        telemetry: { avg_heart_rate: 999 },
        hr_samples: [
          { t: at(0), bpm: 100 },
          { t: at(10), bpm: 120 },
        ],
      }),
      makeCtx()
    );

    const payload = (exerciseEntryDb.createExerciseEntry as Mock).mock
      .calls[0][1];
    expect(payload.avg_heart_rate).toBe(999);
  });

  it('backfills summary values the device omitted', async () => {
    await workoutHandler.handle(
      baseEntry({
        hr_samples: [
          { t: at(0), bpm: 100 },
          { t: at(10), bpm: 120 },
        ],
      }),
      makeCtx()
    );

    const payload = (exerciseEntryDb.createExerciseEntry as Mock).mock
      .calls[0][1];
    expect(payload.avg_heart_rate).toBe(110);
    expect(payload.max_heart_rate).toBe(120);
  });
});

describe('workoutHandler — GPS, laps and zones', () => {
  const gpsEntry = () =>
    baseEntry({
      // Two points inside each lap window, so per-lap deltas (elevation,
      // distance) have something to measure against.
      gps_points: [
        {
          t: at(0),
          lat: 37.7749,
          lon: -122.4194,
          alt: 10,
          speed: 1.3,
          hr: 105,
        },
        {
          t: at(15),
          lat: 37.7754,
          lon: -122.4188,
          alt: 16,
          speed: 1.35,
          hr: 112,
        },
        { t: at(30), lat: 37.776, lon: -122.418, alt: 22, speed: 1.4, hr: 120 },
        {
          t: at(45),
          lat: 37.7765,
          lon: -122.4175,
          alt: 26,
          speed: 1.3,
          hr: 135,
        },
        { t: at(60), lat: 37.777, lon: -122.417, alt: 18, speed: 1.2, hr: 150 },
      ],
      hr_samples: [
        { t: at(0), bpm: 105 },
        { t: at(15), bpm: 112 },
        { t: at(30), bpm: 120 },
        { t: at(45), bpm: 135 },
        { t: at(60), bpm: 150 },
      ],
      laps: [
        { lap_index: 1, start_time: at(0), end_time: at(30) },
        { lap_index: 2, start_time: at(30), end_time: at(60) },
      ],
    });

  it('writes flat trackpoint rows and laps together in one atomic transaction', async () => {
    await workoutHandler.handle(gpsEntry(), makeCtx());

    expect(
      telemetryRepo.persistWorkoutTrackAndLapsAtomically
    ).toHaveBeenCalledTimes(1);
    const [userId, actingUserId, entryId, options] = (
      telemetryRepo.persistWorkoutTrackAndLapsAtomically as Mock
    ).mock.calls[0];
    expect(userId).toBe('user-1');
    expect(actingUserId).toBe('user-1');
    expect(entryId).toBe(ENTRY_ID);
    expect(options).toEqual({ readExistingTrack: false });
    const rows = capturedAtomicPlans[0]?.gpsRows as Array<
      Record<string, unknown>
    >;
    expect(rows).toHaveLength(5);
    expect(rows[0]).toMatchObject({
      exercise_entry_id: ENTRY_ID,
      entry_date: '2026-08-04',
      latitude: 37.7749,
      longitude: -122.4194,
      heart_rate_bpm: 105,
    });
    expect(rows[0].timestamp).toBeInstanceOf(Date);
    expect(
      telemetryRepo.bulkInsertExerciseEntryGpsPoints
    ).not.toHaveBeenCalled();
    expect(telemetryRepo.bulkInsertExerciseEntryLaps).not.toHaveBeenCalled();
  });

  it('writes laps with server-derived aggregates and Date bounds', async () => {
    await workoutHandler.handle(gpsEntry(), makeCtx());

    const rows = capturedAtomicPlans[0]?.laps as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(2);
    expect(rows[0].start_time).toBeInstanceOf(Date);
    expect(rows[0].duration_seconds).toBe(30);
    expect(rows[0].avg_heart_rate).toBeGreaterThan(0);
    expect(rows[0].elevation_gain_meters).toBeGreaterThan(0);
  });

  it('writes heart-rate zones', async () => {
    await workoutHandler.handle(gpsEntry(), makeCtx());

    const rows = (telemetryRepo.bulkInsertExerciseEntryHrZones as Mock).mock
      .calls[0][2];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0]).toMatchObject({
      exercise_entry_id: ENTRY_ID,
      entry_date: '2026-08-04',
    });
  });

  it('derives zones from trackpoint heart rate when no series was sent', async () => {
    const entry = gpsEntry();
    delete (entry as Record<string, unknown>).hr_samples;

    await workoutHandler.handle(entry, makeCtx());

    expect(telemetryRepo.bulkInsertExerciseEntryHrZones).toHaveBeenCalled();
  });

  it('still writes zones for an indoor workout with no GPS', async () => {
    await workoutHandler.handle(
      baseEntry({
        activityType: 'Indoor Cycle',
        hr_samples: [
          { t: at(0), bpm: 140 },
          { t: at(30), bpm: 150 },
          { t: at(60), bpm: 155 },
        ],
      }),
      makeCtx()
    );

    expect(
      telemetryRepo.persistWorkoutTrackAndLapsAtomically
    ).not.toHaveBeenCalled();
    expect(telemetryRepo.bulkInsertExerciseEntryHrZones).toHaveBeenCalled();
  });

  it('ignores malformed trackpoints instead of failing the workout', async () => {
    await workoutHandler.handle(
      baseEntry({
        gps_points: [
          { t: at(0), lat: 37.7749, lon: -122.4194 },
          { t: 'not-a-date', lat: 1, lon: 1 },
          { t: at(30), lat: null, lon: -122.418 },
          { t: at(60), lat: 37.777, lon: -122.417 },
        ],
      }),
      makeCtx()
    );

    const rows = capturedAtomicPlans[0]?.gpsRows as Array<
      Record<string, unknown>
    >;
    expect(rows).toHaveLength(2);
  });

  it('nulls unusable sensor readings without discarding the fix', async () => {
    await workoutHandler.handle(
      baseEntry({
        gps_points: [
          {
            t: at(0),
            lat: 37.7749,
            lon: -122.4194,
            alt: Number.NaN,
            speed: '1.3',
            hr: Infinity,
            hacc: 4.2,
            vacc: null,
            course: 271.5,
          },
        ],
      }),
      makeCtx()
    );

    const rows = capturedAtomicPlans[0]?.gpsRows as Array<
      Record<string, unknown>
    >;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      latitude: 37.7749,
      altitude_meters: null,
      speed_mps: null,
      heart_rate_bpm: null,
      horizontal_accuracy_meters: 4.2,
      vertical_accuracy_meters: null,
      course_degrees: 271.5,
    });
  });

  it('accepts coordinate-free indoor trackpoints with telemetry and rejects half-coordinates or empty points', async () => {
    await workoutHandler.handle(
      baseEntry({
        activityType: 'Indoor Cycle',
        gps_points: [
          // Valid coordinate-free indoor points (omitted or null lat/lon)
          { t: at(0), hr: 132, power: 210, cad: 88, speed: 8.5, dist: 0 },
          {
            t: at(10),
            lat: null,
            lon: null,
            hr: 140,
            gct: 245,
            vo: 82,
            stride: 112,
          },
          // Invalid half-coordinates (must be rejected even with valid hr)
          { t: at(20), lat: 37.7749, hr: 142 },
          { t: at(30), lon: -122.4194, hr: 143 },
          { t: at(40), lat: null, lon: -122.4194, hr: 144 },
          // Out-of-range / non-finite coordinates (must be rejected)
          { t: at(50), lat: 95, lon: 0, hr: 145 },
          { t: at(60), lat: 37.7749, lon: 185, hr: 146 },
          { t: at(70), lat: Number.NaN, lon: Number.NaN, hr: 147 },
          // Empty coordinate-free points with no finite telemetry metric (dropped)
          { t: at(80) },
          { t: at(90), hr: Number.NaN, hacc: 4.5 },
        ],
      }),
      makeCtx()
    );

    const rows = capturedAtomicPlans[0]?.gpsRows as Array<
      Record<string, unknown>
    >;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      latitude: null,
      longitude: null,
      heart_rate_bpm: 132,
      power_watts: 210,
      cadence: 88,
      speed_mps: 8.5,
      distance_meters: 0,
    });
    expect(rows[1]).toMatchObject({
      latitude: null,
      longitude: null,
      heart_rate_bpm: 140,
      ground_contact_time_ms: 245,
      vertical_oscillation_mm: 82,
      stride_length_cm: 112,
    });
  });

  it('derives speed telemetry from GPS-only points and lets device summary telemetry win', async () => {
    const gpsOnly = Array.from({ length: 20 }, (_, i) => ({
      t: at(i * 5),
      lat: 51.0 + i * 0.0002,
      lon: 0.0,
    }));

    // Without entry.telemetry, server derives avg/max speed from GPS hops.
    await workoutHandler.handle(
      baseEntry({ source: 'Health Connect', gps_points: gpsOnly }),
      makeCtx()
    );
    const derivedPayload = (exerciseEntryDb.createExerciseEntry as Mock).mock
      .calls[0][1];
    expect(derivedPayload.avg_speed_mps).toBeCloseTo(4.45, 1);
    expect(derivedPayload.max_speed_mps).toBeCloseTo(4.45, 1);

    // When entry.telemetry provides summary speeds, device values win.
    await workoutHandler.handle(
      baseEntry({
        source: 'Health Connect',
        gps_points: gpsOnly,
        telemetry: { avg_speed_mps: 6.1, max_speed_mps: 9.4 },
      }),
      makeCtx()
    );
    const overriddenPayload = (exerciseEntryDb.createExerciseEntry as Mock).mock
      .calls[1][1];
    expect(overriddenPayload.avg_speed_mps).toBe(6.1);
    expect(overriddenPayload.max_speed_mps).toBe(9.4);
  });
});

describe('workoutHandler — heart-rate samples', () => {
  it('merges rather than replacing the day bucket', async () => {
    // health_metric_samples holds one row per (user, metric, day, provider);
    // replace mode here would delete the rest of the day's readings.
    await workoutHandler.handle(
      baseEntry({
        hr_samples: [
          { t: at(0), bpm: 105 },
          { t: at(60), bpm: 130 },
        ],
      }),
      makeCtx()
    );

    const call = (upsertSamplesByDay as Mock).mock.calls[0];
    expect(call[2]).toBe('heart_rate');
    expect(call[3]).toBe('HealthKit');
    expect(call[5]).toMatchObject({ mode: 'merge' });
    expect(call[5].window.startMs).toBe(Date.parse(at(0)));
    expect(call[5].window.endMs).toBe(Date.parse(at(60)));
  });

  it('links every sample back to its workout', async () => {
    await workoutHandler.handle(
      baseEntry({
        hr_samples: [
          { t: at(0), bpm: 105 },
          { t: at(60), bpm: 130 },
        ],
      }),
      makeCtx()
    );

    const samples = (upsertSamplesByDay as Mock).mock.calls[0][4];
    expect(samples.every((s: { ex: string }) => s.ex === ENTRY_ID)).toBe(true);
  });

  it('buckets a workout crossing midnight onto both local days', async () => {
    await workoutHandler.handle(
      baseEntry({
        hr_samples: [
          { t: '2026-08-04T23:50:00.000Z', bpm: 120 },
          { t: '2026-08-05T00:10:00.000Z', bpm: 125 },
        ],
      }),
      makeCtx()
    );

    const samples = (upsertSamplesByDay as Mock).mock.calls[0][4];
    expect(samples.map((s: { entry_date: string }) => s.entry_date)).toEqual([
      '2026-08-04',
      '2026-08-05',
    ]);
  });
});

describe('workoutHandler — failure isolation', () => {
  it('still reports success when telemetry persistence fails', async () => {
    // The session itself saved; losing the map should not make the client
    // re-send the whole workout.
    (
      telemetryRepo.persistWorkoutTrackAndLapsAtomically as Mock
    ).mockRejectedValueOnce(new Error('gps table unavailable'));

    const result = await workoutHandler.handle(
      baseEntry({
        gps_points: [
          { t: at(0), lat: 1, lon: 1 },
          { t: at(30), lat: 1.001, lon: 1 },
        ],
      }),
      makeCtx()
    );

    expect(result.status).toBe('success');
  });

  it('reports an error when the entry itself fails', async () => {
    (exerciseEntryDb.createExerciseEntry as Mock).mockRejectedValue(
      new Error('db down')
    );

    const result = await workoutHandler.handle(baseEntry(), makeCtx());

    expect(result.status).toBe('error');
  });
});

describe('workoutHandler — start time zone', () => {
  it('stores the zone the phone recorded the workout in with entry_time', async () => {
    await workoutHandler.handle(
      baseEntry({ record_timezone: 'America/New_York' }),
      makeCtx()
    );

    const data = (exerciseEntryDb.createExerciseEntry as Mock).mock.calls[0][1];
    expect(data.entry_time).toBe('05:00:00');
    expect(data.record_timezone).toBe('America/New_York');
  });

  it('stores the profile zone when the phone sent none', async () => {
    await workoutHandler.handle(baseEntry(), makeCtx());

    const data = (exerciseEntryDb.createExerciseEntry as Mock).mock.calls[0][1];
    expect(data.entry_time).toBe('09:00:00');
    expect(data.record_timezone).toBe('UTC');
  });

  it('stores no zone when the start time could not be resolved', async () => {
    await workoutHandler.handle(
      baseEntry({ record_timezone: 'Not/AZone' }),
      makeCtx()
    );

    const data = (exerciseEntryDb.createExerciseEntry as Mock).mock.calls[0][1];
    expect(data.entry_time).toBeUndefined();
    expect(data.record_timezone).toBeUndefined();
  });
});

describe('workoutHandler — exercise library matching and renaming resilience', () => {
  it('matches exercise by exercise_source_id even when the user renamed the exercise', async () => {
    // The user renamed "Elliptical" to "Crosstrainer" in the library
    (exerciseDb.getExerciseBySourceAndSourceId as Mock).mockResolvedValueOnce({
      id: 'existing-crosstrainer-id',
      name: 'Crosstrainer',
      source: 'HealthKit',
      source_id: '16',
    });

    await workoutHandler.handle(
      baseEntry({
        activityType: 'Elliptical',
        exercise_source_id: '16',
      }),
      makeCtx()
    );

    // Should have checked by source and source_id
    expect(exerciseDb.getExerciseBySourceAndSourceId).toHaveBeenCalledWith(
      'HealthKit',
      '16',
      'user-1'
    );
    // Should NOT have created a new exercise
    expect(exerciseDb.createExercise).not.toHaveBeenCalled();
    // Entry should link to the existing renamed exercise
    const entryData = (exerciseEntryDb.createExerciseEntry as Mock).mock
      .calls[0][1];
    expect(entryData.exercise_id).toBe('existing-crosstrainer-id');
  });

  it('backfills source_id on legacy exercise matched by name', async () => {
    // Existing exercise created before source_id was populated
    (exerciseDb.getExerciseBySourceAndSourceId as Mock).mockResolvedValueOnce(
      null
    );
    (exerciseDb.findExerciseByNameAndUserId as Mock).mockResolvedValueOnce({
      id: 'legacy-elliptical-id',
      name: 'Elliptical',
      source: 'HealthKit',
      source_id: null,
    });

    await workoutHandler.handle(
      baseEntry({
        activityType: 'Elliptical',
        exercise_source_id: '16',
      }),
      makeCtx()
    );

    // Backfill called
    expect(exerciseDb.updateExercise).toHaveBeenCalledWith(
      'legacy-elliptical-id',
      'user-1',
      { source_id: '16' }
    );
    // Should not create a new exercise
    expect(exerciseDb.createExercise).not.toHaveBeenCalled();
    const entryData = (exerciseEntryDb.createExerciseEntry as Mock).mock
      .calls[0][1];
    expect(entryData.exercise_id).toBe('legacy-elliptical-id');
  });

  it('creates new exercise with source_id when neither source_id nor name matches', async () => {
    (exerciseDb.getExerciseBySourceAndSourceId as Mock).mockResolvedValueOnce(
      null
    );
    (exerciseDb.findExerciseByNameAndUserId as Mock).mockResolvedValueOnce(
      null
    );
    (exerciseDb.createExercise as Mock).mockResolvedValueOnce({
      id: 'new-exercise-id',
    });

    await workoutHandler.handle(
      baseEntry({
        activityType: 'Elliptical',
        exercise_source_id: '16',
      }),
      makeCtx()
    );

    expect(exerciseDb.createExercise).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Elliptical',
        source: 'HealthKit',
        source_id: '16',
        user_id: 'user-1',
      })
    );
    const entryData = (exerciseEntryDb.createExerciseEntry as Mock).mock
      .calls[0][1];
    expect(entryData.exercise_id).toBe('new-exercise-id');
  });

  it('falls back to name matching when exercise_source_id is omitted', async () => {
    (exerciseDb.findExerciseByNameAndUserId as Mock).mockResolvedValueOnce({
      id: 'name-matched-id',
      name: 'Outdoor Walk',
    });

    await workoutHandler.handle(
      baseEntry({
        activityType: 'Outdoor Walk',
        // exercise_source_id omitted (e.g. from an older client)
      }),
      makeCtx()
    );

    expect(exerciseDb.getExerciseBySourceAndSourceId).not.toHaveBeenCalled();
    expect(exerciseDb.findExerciseByNameAndUserId).toHaveBeenCalledWith(
      'Outdoor Walk',
      'user-1'
    );
    expect(exerciseDb.createExercise).not.toHaveBeenCalled();
    const entryData = (exerciseEntryDb.createExerciseEntry as Mock).mock
      .calls[0][1];
    expect(entryData.exercise_id).toBe('name-matched-id');
  });

  it('rejects cross-source name matches when exercise_source_id is provided', async () => {
    (exerciseDb.getExerciseBySourceAndSourceId as Mock).mockResolvedValueOnce(
      null
    );
    // Same-name exercise exists, but from another source (e.g. garmin)
    (exerciseDb.findExerciseByNameAndUserId as Mock).mockResolvedValueOnce({
      id: 'garmin-exercise-id',
      name: 'Running',
      source: 'garmin',
      source_id: 'garmin-123',
    });
    (exerciseDb.createExercise as Mock).mockResolvedValueOnce({
      id: 'new-healthkit-running-id',
    });

    await workoutHandler.handle(
      baseEntry({
        activityType: 'Running',
        exercise_source_id: '16',
      }),
      makeCtx()
    );

    // Should NOT backfill or use the garmin exercise
    expect(exerciseDb.updateExercise).not.toHaveBeenCalled();
    // Should create a provider-specific exercise instead
    expect(exerciseDb.createExercise).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Running',
        source: 'HealthKit',
        source_id: '16',
        user_id: 'user-1',
      })
    );
    const entryData = (exerciseEntryDb.createExerciseEntry as Mock).mock
      .calls[0][1];
    expect(entryData.exercise_id).toBe('new-healthkit-running-id');
  });
});

describe('workoutHandler — ingest caps and partial re-sync preservation', () => {
  it('rejects oversized gps_points and hr_samples before derivation or writes (CWE-407)', async () => {
    const oversizedGps = Array.from(
      { length: MAX_WORKOUT_TRACK_POINTS + 1 },
      () => ({ t: at(0), lat: 51.0, lon: 0.0 })
    );
    const gpsResult = await workoutHandler.handle(
      baseEntry({ source: 'Health Connect', gps_points: oversizedGps }),
      makeCtx()
    );
    expect(gpsResult.status).toBe('error');
    expect(exerciseEntryDb.createExerciseEntry).not.toHaveBeenCalled();
    expect(
      telemetryRepo.persistWorkoutTrackAndLapsAtomically
    ).not.toHaveBeenCalled();

    const oversizedHr = Array.from(
      { length: MAX_WORKOUT_TRACK_POINTS + 1 },
      () => ({ t: at(0), bpm: 130 })
    );
    const hrResult = await workoutHandler.handle(
      baseEntry({ source: 'Health Connect', hr_samples: oversizedHr }),
      makeCtx()
    );
    expect(hrResult.status).toBe('error');
    expect(exerciseEntryDb.createExerciseEntry).not.toHaveBeenCalled();
  });

  it('asks createExerciseEntry to preserve existing DB speed summaries when speed is in incomplete_series', async () => {
    const gpsOnly = Array.from({ length: 10 }, (_, i) => ({
      t: at(i * 5),
      lat: 51.0 + i * 0.0002,
      lon: 0.0,
    }));

    await workoutHandler.handle(
      baseEntry({
        source: 'Health Connect',
        gps_points: gpsOnly,
        incomplete_series: ['speed', 'unknown_series', 42],
      }),
      makeCtx()
    );

    const payload = (exerciseEntryDb.createExerciseEntry as Mock).mock
      .calls[0][1];
    const options = (exerciseEntryDb.createExerciseEntry as Mock).mock
      .calls[0][5];
    // GPS fallback is still included in the payload for first inserts / null DB values...
    expect(payload.avg_speed_mps).toBeCloseTo(4.45, 1);
    // ...while existing stored device speed and moving-time summaries are protected on updates.
    expect(options.preserveExistingTelemetryColumns).toEqual([
      'avg_speed_mps',
      'max_speed_mps',
      'avg_moving_speed_mps',
      'moving_time_seconds',
    ]);

    // When speed is NOT in incomplete_series, no preservation override is set.
    await workoutHandler.handle(
      baseEntry({ source: 'Health Connect', gps_points: gpsOnly }),
      makeCtx()
    );
    const normalOptions = (exerciseEntryDb.createExerciseEntry as Mock).mock
      .calls[1][5];
    expect(normalOptions.preserveExistingTelemetryColumns).toBeUndefined();
  });

  it('losslessly preserves denser stored failed-channel readings at exact timestamps and remains idempotent across retries', async () => {
    const existingPoints = [
      { t: at(0), lat: 51.0, lon: 0.0, power: 220, hr: 140 },
      // Denser stored readings within ±5 s of incoming t=0 and t=10 must ALL be
      // retained verbatim at their original timestamps instead of thinned out.
      { t: at(2), lat: 51.0001, lon: 0.0, power: 230, hr: 141 },
      { t: at(11), lat: 51.0003, lon: 0.0, power: 250, hr: 144 },
      { t: at(12), lat: 51.0004, lon: 0.0, power: 255, hr: 145 },
      // Farther stored point carrying failed-channel `power` must be retained as
      // coordinate-free with ONLY the failed channel (`power`), never stale coords or `hr`.
      { t: at(20), lat: 51.0007, lon: 0.0, power: 265, hr: 999, cad: 75 },
      // Stored point without `power` must NOT be retained.
      { t: at(22), lat: 51.0008, lon: 0.0, hr: 888 },
      { t: at(30), lat: 51.001, lon: 0.0, power: 280, hr: 150 },
    ];
    mockAtomicWithExisting(existingPoints);

    const partialUpload = baseEntry({
      source: 'Health Connect',
      incomplete_series: ['power'],
      gps_points: [
        // Exact match at t=0 -> absorbs stored power=220 onto incoming point
        { t: at(0), lat: 51.0, lon: 0.0, hr: 142 },
        // No exact match at t=10 -> power stays null while t=11 and t=12 survive verbatim
        { t: at(10), lat: 51.0004, lon: 0.0, hr: 147 },
        // Explicit incoming power=310 at exact match t=30 must NOT be overwritten
        { t: at(30), lat: 51.001, lon: 0.0, hr: 152, power: 310 },
        { t: at(45), lat: 51.0015, lon: 0.0, hr: 155 },
      ],
    });
    await workoutHandler.handle(partialUpload, makeCtx());

    expect(
      telemetryRepo.persistWorkoutTrackAndLapsAtomically
    ).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      ENTRY_ID,
      { readExistingTrack: true },
      expect.any(Function)
    );
    expect(
      telemetryRepo.bulkInsertExerciseEntryGpsPoints
    ).not.toHaveBeenCalled();

    const rows = capturedAtomicPlans[0]?.gpsRows as Array<{
      timestamp: Date;
      latitude: number | null;
      longitude: number | null;
      power_watts: number | null;
      heart_rate_bpm: number | null;
      cadence: number | null;
    }>;
    expect(rows).toHaveLength(8);
    expect(rows.map((r) => r.timestamp.toISOString())).toEqual([
      at(0),
      at(2),
      at(10),
      at(11),
      at(12),
      at(20),
      at(30),
      at(45),
    ]);
    expect(rows.map((r) => r.power_watts)).toEqual([
      220,
      230,
      null,
      250,
      255,
      265,
      310,
      null,
    ]);
    // Fresh HR from the re-sync is kept on incoming points; retained stored points
    // carry ONLY the failed channel (`power`), leaving coords and non-failed fields null.
    expect(rows.map((r) => r.heart_rate_bpm)).toEqual([
      142,
      null,
      147,
      null,
      null,
      null,
      152,
      155,
    ]);
    expect(rows[5]).toMatchObject({
      latitude: null,
      longitude: null,
      power_watts: 265,
      heart_rate_bpm: null,
      cadence: null,
    });

    // Repeating the partial re-sync against the previously merged rows is
    // idempotent: stored power points stay intact without accumulating duplicates.
    const persistedAfterFirst = rows.map((r) => ({
      t: r.timestamp.toISOString(),
      lat: r.latitude,
      lon: r.longitude,
      power: r.power_watts,
      hr: r.heart_rate_bpm,
      cad: r.cadence,
    }));
    mockAtomicWithExisting(persistedAfterFirst);
    await workoutHandler.handle(partialUpload, makeCtx());
    const rowsAfterRetry = capturedAtomicPlans[1]?.gpsRows as typeof rows;
    expect(rowsAfterRetry.map((r) => r.timestamp.toISOString())).toEqual(
      rows.map((r) => r.timestamp.toISOString())
    );
    expect(rowsAfterRetry.map((r) => r.power_watts)).toEqual(
      rows.map((r) => r.power_watts)
    );
  });

  it('preserves the existing stored track untouched instead of growing past MAX_WORKOUT_TRACK_POINTS when a partial re-sync would exceed budget, and skips overwriting HR zones when hr read failed', async () => {
    const storedHr = Array.from(
      { length: MAX_WORKOUT_TRACK_POINTS },
      (_, i) => ({
        t: new Date(Date.parse(at(0)) + i * 1_000 + 500).toISOString(),
        lat: 51.0 + i * 0.00001,
        lon: -0.1,
        hr: 140 + (i % 20),
      })
    );
    const incomingGps = Array.from(
      { length: MAX_WORKOUT_TRACK_POINTS },
      (_, i) => ({
        t: new Date(Date.parse(at(0)) + i * 1_000).toISOString(),
        lat: 51.0 + i * 0.00001,
        lon: -0.1,
      })
    );
    mockAtomicWithExisting(storedHr);

    await workoutHandler.handle(
      baseEntry({
        source: 'Health Connect',
        incomplete_series: ['hr'],
        gps_points: incomingGps,
      }),
      makeCtx()
    );

    // Lossless merge of 50,000 + 50,000 disjoint points would exceed
    // MAX_WORKOUT_TRACK_POINTS: leave the stored track untouched so zero stored
    // HR readings are lost and repeated shifted partial syncs cannot grow the row.
    expect(capturedAtomicPlans[0]?.gpsRows).toBeUndefined();
    // Because `hr` was explicitly marked incomplete and no dedicated `hr_samples`
    // arrived, previously stored exercise_entry_hr_zones must NOT be overwritten.
    expect(telemetryRepo.bulkInsertExerciseEntryHrZones).not.toHaveBeenCalled();

    // When disjoint incoming + stored fits within MAX_WORKOUT_TRACK_POINTS,
    // every incoming GPS point and every stored HR reading merges losslessly.
    const half = Math.floor(MAX_WORKOUT_TRACK_POINTS / 2);
    mockAtomicWithExisting(storedHr.slice(0, half));
    await workoutHandler.handle(
      baseEntry({
        source: 'Health Connect',
        incomplete_series: ['hr'],
        gps_points: incomingGps.slice(0, half),
      }),
      makeCtx()
    );
    const mergedRows = capturedAtomicPlans[1]?.gpsRows as Array<{
      heart_rate_bpm: number | null;
      latitude: number | null;
    }>;
    expect(mergedRows).toHaveLength(half * 2);
    expect(mergedRows.filter((r) => r.heart_rate_bpm !== null)).toHaveLength(
      half
    );
    expect(mergedRows.filter((r) => r.latitude !== null)).toHaveLength(half);
    expect(telemetryRepo.bulkInsertExerciseEntryHrZones).not.toHaveBeenCalled();
  });

  it('merges duplicate-timestamp buckets in linear O(n + m) time without quadratic scans', async () => {
    const sameInstant = at(0);
    const storedHr = Array.from(
      { length: MAX_WORKOUT_TRACK_POINTS },
      (_, i) => ({
        t: sameInstant,
        hr: 120 + (i % 50),
      })
    );
    const incomingSpeed = Array.from(
      { length: MAX_WORKOUT_TRACK_POINTS },
      () => ({
        t: sameInstant,
        speed: 4.2,
      })
    );
    mockAtomicWithExisting(storedHr);

    const startMs = Date.now();
    await workoutHandler.handle(
      baseEntry({
        source: 'Health Connect',
        incomplete_series: ['hr'],
        gps_points: incomingSpeed,
      }),
      makeCtx()
    );
    const elapsedMs = Date.now() - startMs;

    const rows = capturedAtomicPlans[0]?.gpsRows as Array<{
      heart_rate_bpm: number | null;
      speed_mps: number | null;
    }>;
    expect(rows).toHaveLength(MAX_WORKOUT_TRACK_POINTS);
    expect(rows.every((r) => r.heart_rate_bpm !== null)).toBe(true);
    expect(rows.every((r) => r.speed_mps === 4.2)).toBe(true);
    // Strict linear time (50k + 50k completes well under 5 s; quadratic would hang).
    expect(elapsedMs).toBeLessThan(5_000);
  });

  it('retains dense coordinate-free HR readings within 5 seconds of stored GPS fixes and passes all of them to HR zone derivation', async () => {
    const existingRoute = [
      { t: at(0), lat: 51.0, lon: -0.1, alt: 10 },
      { t: at(5), lat: 51.0002, lon: -0.1, alt: 11 },
    ];
    mockAtomicWithExisting(existingRoute);

    await workoutHandler.handle(
      baseEntry({
        source: 'Health Connect',
        gps_points: [
          { t: at(1), hr: 110 },
          { t: at(2), hr: 145 },
          { t: at(3), hr: 165 },
          { t: at(4), hr: 175 },
        ],
      }),
      makeCtx()
    );

    const rows = capturedAtomicPlans[0]?.gpsRows as Array<{
      timestamp: Date;
      latitude: number | null;
      heart_rate_bpm: number | null;
    }>;
    expect(rows.map((r) => r.timestamp.toISOString())).toEqual([
      at(0),
      at(1),
      at(2),
      at(3),
      at(4),
      at(5),
    ]);
    expect(rows.map((r) => r.heart_rate_bpm)).toEqual([
      null,
      110,
      145,
      165,
      175,
      null,
    ]);
    expect(rows[0].latitude).toBe(51.0);
    expect(rows[5].latitude).toBe(51.0002);
    // All four dense HR readings (spanning multiple HR zones) participate in zone derivation.
    expect(telemetryRepo.bulkInsertExerciseEntryHrZones).toHaveBeenCalledTimes(
      1
    );
    const zoneRows = (telemetryRepo.bulkInsertExerciseEntryHrZones as Mock).mock
      .calls[0][2] as Array<{ zone_index: number }>;
    expect(zoneRows.length).toBeGreaterThanOrEqual(2);
  });

  it('logs a warning when coordinate-free sensor readings are dropped because the stored route fills the point budget', async () => {
    const fullRoute = Array.from(
      { length: MAX_WORKOUT_TRACK_POINTS },
      (_, i) => ({
        t: new Date(Date.parse(at(0)) + i * 2_000).toISOString(),
        lat: 51.0 + i * 0.00001,
        lon: -0.1,
      })
    );
    mockAtomicWithExisting(fullRoute);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await workoutHandler.handle(
        baseEntry({
          source: 'Health Connect',
          gps_points: [
            // Exact match at t=0 overlays cleanly onto the stored route point.
            { t: at(0), hr: 145 },
            // Two off-timestamp readings cannot be appended when route is at budget.
            { t: at(1), hr: 150 },
            { t: at(3), hr: 155 },
          ],
        }),
        makeCtx()
      );
      const rows = capturedAtomicPlans[0]?.gpsRows as Array<{
        heart_rate_bpm: number | null;
      }>;
      expect(rows).toHaveLength(MAX_WORKOUT_TRACK_POINTS);
      expect(rows[0].heart_rate_bpm).toBe(145);
      expect(
        warnSpy.mock.calls.some((args) =>
          String(args.join(' ')).includes(
            'Dropped 2 coordinate-free sensor reading(s)'
          )
        )
      ).toBe(true);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('preserves existing stored GPS route geometry atomically, lets explicit incoming values win, and retains unmatched coordinate-free samples', async () => {
    const existingPoints = [
      {
        t: at(0),
        lat: 51.0,
        lon: -0.1,
        alt: 12,
        hr: 130,
        power: 210,
        cad: 80,
      },
      {
        t: at(60),
        lat: 51.002,
        lon: -0.1,
        alt: 16,
        hr: 140,
        power: 250,
        cad: 85,
      },
    ];
    mockAtomicWithExisting(existingPoints);

    await workoutHandler.handle(
      baseEntry({
        source: 'Health Connect',
        // Even when 'cad' is marked incomplete (e.g. StepsCadence failed while
        // CyclingPedalingCadence succeeded), explicit finite incoming cad wins
        // while omitted fields fall back to stored values.
        incomplete_series: ['power', 'cad'],
        gps_points: [
          { t: at(0), hr: 148, cad: 92 },
          // 30 s away (> ±5 s) from both stored GPS fixes: retained in order!
          { t: at(30), hr: 155, cad: 95 },
          { t: at(60), hr: 160 },
        ],
      }),
      makeCtx()
    );

    expect(
      telemetryRepo.persistWorkoutTrackAndLapsAtomically
    ).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      ENTRY_ID,
      { readExistingTrack: true },
      expect.any(Function)
    );
    const rows = capturedAtomicPlans[0]?.gpsRows as Array<
      Record<string, unknown>
    >;
    expect(rows).toHaveLength(3);
    // Stored GPS coordinates & elevation are preserved intact at t=0 and t=60.
    expect(rows[0]).toMatchObject({
      timestamp: new Date(at(0)),
      latitude: 51.0,
      longitude: -0.1,
      altitude_meters: 12,
      heart_rate_bpm: 148,
      // Explicit incoming cad wins even though 'cad' is in incomplete_series.
      cadence: 92,
      // Missing incoming power falls back to stored value.
      power_watts: 210,
    });
    // Unmatched incoming sample at t=30 is retained chronologically between GPS points.
    expect(rows[1]).toMatchObject({
      timestamp: new Date(at(30)),
      latitude: null,
      longitude: null,
      heart_rate_bpm: 155,
      cadence: 95,
    });
    expect(rows[2]).toMatchObject({
      timestamp: new Date(at(60)),
      latitude: 51.002,
      longitude: -0.1,
      altitude_meters: 16,
      heart_rate_bpm: 160,
      // Missing incoming cad and power fall back to stored values.
      cadence: 85,
      power_watts: 250,
    });
    // Unmatched HR sample at t=30 also participates in HR zone derivation.
    expect(telemetryRepo.bulkInsertExerciseEntryHrZones).toHaveBeenCalledTimes(
      1
    );
  });

  it('never truncates legacy stored routes exceeding MAX_WORKOUT_TRACK_POINTS during route or incomplete-series merge', async () => {
    const legacyCount = MAX_WORKOUT_TRACK_POINTS + 5;
    const legacyStored = Array.from({ length: legacyCount }, (_, i) => ({
      t: at(i * 10),
      lat: 51.0 + i * 0.00001,
      lon: -0.1,
      hr: 140,
      power: 220,
    }));

    // 1. Coordinate-free re-sync (mergeMetricsOntoStoredRoute): all 50,005 route
    //    points survive intact without truncation to 50,000.
    mockAtomicWithExisting(legacyStored);

    await workoutHandler.handle(
      baseEntry({
        source: 'Health Connect',
        gps_points: [{ t: at(0), hr: 155 }],
      }),
      makeCtx()
    );
    expect(capturedAtomicPlans[0]?.gpsRows).toHaveLength(legacyCount);

    // 2. Partial-series re-sync (mergeIncompleteSeriesIntoPoints): incoming
    //    points + unmatched stored failed-channel points use the full legacy
    //    length budget rather than truncating down to 50,000.
    mockAtomicWithExisting(legacyStored);

    await workoutHandler.handle(
      baseEntry({
        source: 'Health Connect',
        incomplete_series: ['power'],
        gps_points: [{ t: at(0), lat: 51.0, lon: -0.1, hr: 155 }],
      }),
      makeCtx()
    );
    expect(capturedAtomicPlans[1]?.gpsRows).toHaveLength(legacyCount);
  });

  it('retains mixed coordinate-free HR samples through the real repository round-trip', async () => {
    const realRepo = await vi.importActual<
      typeof import('../models/workoutTelemetryRepository.js')
    >('../models/workoutTelemetryRepository.js');
    const existingPoints = [
      { t: at(0), lat: 51.0, lon: -0.1, hr: 130 },
      { t: at(60), lat: 51.002, lon: -0.1, hr: 140 },
    ];
    let persistedPoints: unknown[] = [];
    const mockDbClient = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        const trimmed = sql.trim();
        if (trimmed.startsWith('INSERT INTO exercise_entry_gps_points')) {
          persistedPoints = JSON.parse(String(params?.[3] ?? '[]'));
          return { rows: [{ points: persistedPoints }] };
        }
        return { rows: [] };
      }),
    };

    (
      telemetryRepo.persistWorkoutTrackAndLapsAtomically as Mock
    ).mockImplementationOnce(
      async (
        userId: string,
        _actingUserId: string,
        _entryId: string,
        _options: { readExistingTrack: boolean },
        buildPlan: (
          existing: unknown[]
        ) => CapturedAtomicPlan | Promise<CapturedAtomicPlan>
      ) => {
        const plan = await buildPlan(existingPoints);
        const flatRows = (plan.gpsRows ?? []) as Parameters<
          typeof realRepo._bulkInsertExerciseEntryGpsPointsWithClient
        >[2];
        const gpsRows =
          await realRepo._bulkInsertExerciseEntryGpsPointsWithClient(
            mockDbClient,
            userId,
            flatRows
          );
        return { gpsRows, laps: [] };
      }
    );

    await workoutHandler.handle(
      baseEntry({
        source: 'Health Connect',
        gps_points: [
          { t: at(0), hr: 145 },
          { t: at(30), hr: 158 },
          { t: at(60), hr: 162 },
        ],
      }),
      makeCtx()
    );

    expect(persistedPoints).toEqual([
      { t: at(0), lat: 51.0, lon: -0.1, hr: 145 },
      { t: at(30), hr: 158 },
      { t: at(60), lat: 51.002, lon: -0.1, hr: 162 },
    ]);
  });

  it('rejects workouts whose overlapping laps exceed MAX_LAP_SAMPLE_WORK before entry or lap writes', async () => {
    const gpsPoints = Array.from({ length: 1_000 }, (_, i) => ({
      t: at(i),
      lat: 51.0 + i * 0.00004,
      lon: -0.1,
      hr: 145,
    }));
    const overBudgetLapCount = Math.floor(MAX_LAP_SAMPLE_WORK / 1_000) + 1;
    const overlappingLaps = Array.from(
      { length: overBudgetLapCount },
      (_, i) => ({
        lap_index: i + 1,
        start_time: at(0),
        end_time: at(1_000),
      })
    );
    const payload = baseEntry({
      source: 'Health Connect',
      gps_points: gpsPoints,
      laps: overlappingLaps,
    });

    expect(invalidWorkoutReason(payload)).toMatch(/sample derivation budget/i);
    const result = await workoutHandler.handle(payload, makeCtx());
    expect(result.status).toBe('error');
    expect(exerciseEntryDb.createExerciseEntry).not.toHaveBeenCalled();
    expect(
      telemetryRepo.persistWorkoutTrackAndLapsAtomically
    ).not.toHaveBeenCalled();
    expect(
      telemetryRepo.bulkInsertExerciseEntryGpsPoints
    ).not.toHaveBeenCalled();
    expect(telemetryRepo.bulkInsertExerciseEntryLaps).not.toHaveBeenCalled();

    // Legitimate non-overlapping laps whose raw laps x points product exceeds
    // MAX_LAP_SAMPLE_WORK still pass validation and persist cleanly.
    const nonOverlappingLaps = Array.from({ length: 500 }, (_, i) => ({
      lap_index: i + 1,
      start_time: at(i * 2),
      end_time: at((i + 1) * 2),
    }));
    const legitimate = baseEntry({
      source: 'Health Connect',
      gps_points: gpsPoints,
      laps: nonOverlappingLaps,
    });
    expect(invalidWorkoutReason(legitimate)).toBeNull();
    const okResult = await workoutHandler.handle(legitimate, makeCtx());
    expect(okResult.status).toBe('success');
    expect(
      telemetryRepo.persistWorkoutTrackAndLapsAtomically
    ).toHaveBeenCalledTimes(1);
    expect(capturedAtomicPlans[0]?.laps).toHaveLength(500);
  });

  it('skips lap writes while still committing the merged track when merging onto a stored route pushes laps over budget', async () => {
    const storedRoute = Array.from({ length: 1_000 }, (_, i) => ({
      t: at(i),
      lat: 51.0 + i * 0.00004,
      lon: -0.1,
      hr: 140,
    }));
    const overBudgetLapCount = Math.floor(MAX_LAP_SAMPLE_WORK / 1_000) + 1;
    const overlappingLaps = Array.from(
      { length: overBudgetLapCount },
      (_, i) => ({
        lap_index: i + 1,
        start_time: at(0),
        end_time: at(1_000),
      })
    );
    mockAtomicWithExisting(storedRoute);

    // Incoming payload has only 1 coordinate-free point (251 * 1 <= 250,000),
    // so invalidWorkoutReason passes, then merging onto the 1,000-point stored
    // route pushes deriveLaps over MAX_LAP_SAMPLE_WORK.
    const result = await workoutHandler.handle(
      baseEntry({
        source: 'Health Connect',
        gps_points: [{ t: at(0), hr: 150 }],
        laps: overlappingLaps,
      }),
      makeCtx()
    );

    expect(result.status).toBe('success');
    expect(capturedAtomicPlans[0]?.gpsRows).toHaveLength(1_000);
    expect(capturedAtomicPlans[0]?.laps).toBeUndefined();
    // Heart rate zones still persist even when over-budget lap derivation is skipped.
    expect(telemetryRepo.bulkInsertExerciseEntryHrZones).toHaveBeenCalledTimes(
      1
    );
  });

  it('loads the stored GPS track under the lock on a GPS-less lap re-sync so route-derived lap metrics are preserved instead of overwritten with null', async () => {
    const storedRoute = [
      {
        t: at(0),
        lat: 37.7749,
        lon: -122.4194,
        alt: 10,
        speed: 3.0,
        hr: 135,
      },
      {
        t: at(15),
        lat: 37.7754,
        lon: -122.4188,
        alt: 18,
        speed: 3.2,
        hr: 142,
      },
      {
        t: at(30),
        lat: 37.776,
        lon: -122.418,
        alt: 24,
        speed: 3.4,
        hr: 150,
      },
      {
        t: at(45),
        lat: 37.7765,
        lon: -122.4175,
        alt: 28,
        speed: 3.1,
        hr: 156,
      },
      {
        t: at(60),
        lat: 37.777,
        lon: -122.417,
        alt: 20,
        speed: 2.9,
        hr: 160,
      },
    ];
    mockAtomicWithExisting(storedRoute);

    // Partial/background Health Connect re-sync with laps and NO gps_points.
    const result = await workoutHandler.handle(
      baseEntry({
        source: 'Health Connect',
        laps: [
          { lap_index: 1, start_time: at(0), end_time: at(30) },
          { lap_index: 2, start_time: at(30), end_time: at(60) },
        ],
      }),
      makeCtx()
    );

    expect(result.status).toBe('success');
    expect(
      telemetryRepo.persistWorkoutTrackAndLapsAtomically
    ).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      ENTRY_ID,
      { readExistingTrack: true },
      expect.any(Function)
    );
    // Stored GPS points are NOT rewritten on a GPS-less lap re-sync.
    expect(capturedAtomicPlans[0]?.gpsRows).toBeUndefined();
    // Route-derived lap metrics are preserved from the stored track rather than nulled.
    const laps = capturedAtomicPlans[0]?.laps as Array<Record<string, unknown>>;
    expect(laps).toHaveLength(2);
    expect(laps[0].distance_meters).toBeGreaterThan(0);
    expect(laps[0].avg_speed_mps).toBeGreaterThan(0);
    expect(laps[0].elevation_gain_meters).toBeGreaterThan(0);
    expect(laps[0].moving_time_seconds).toBeGreaterThan(0);
    expect(laps[0].avg_heart_rate).toBeGreaterThan(0);
    // Do not clobber stored HR zones (e.g. device zones) when no hr_samples or gps_points were uploaded.
    expect(telemetryRepo.bulkInsertExerciseEntryHrZones).not.toHaveBeenCalled();
  });

  it('combines stored GPS route geometry with fresh hr_samples on a GPS-less lap re-sync and safely skips over-budget laps', async () => {
    const storedRoute = Array.from({ length: 1_000 }, (_, i) => ({
      t: at(i),
      lat: 51.0 + i * 0.00004,
      lon: -0.1,
      alt: 10 + (i % 20),
      speed: 3.1,
      hr: 120,
    }));

    // 1. Fresh hr_samples update lap HR while stored track preserves route metrics.
    mockAtomicWithExisting(storedRoute);
    const res1 = await workoutHandler.handle(
      baseEntry({
        source: 'Health Connect',
        hr_samples: [
          { t: at(0), bpm: 155 },
          { t: at(10), bpm: 165 },
        ],
        laps: [{ lap_index: 1, start_time: at(0), end_time: at(30) }],
      }),
      makeCtx()
    );
    expect(res1.status).toBe('success');
    expect(capturedAtomicPlans[0]?.gpsRows).toBeUndefined();
    const laps = capturedAtomicPlans[0]?.laps as Array<Record<string, unknown>>;
    expect(laps).toHaveLength(1);
    expect(laps[0].distance_meters).toBeGreaterThan(0);
    expect(laps[0].avg_speed_mps).toBeCloseTo(3.1, 1);
    expect(laps[0].avg_heart_rate).toBe(160);
    expect(laps[0].max_heart_rate).toBe(165);

    // 2. Over-budget overlapping laps against stored track are skipped safely without throwing.
    const overBudgetLapCount = Math.floor(MAX_LAP_SAMPLE_WORK / 1_000) + 1;
    const overlappingLaps = Array.from(
      { length: overBudgetLapCount },
      (_, i) => ({
        lap_index: i + 1,
        start_time: at(0),
        end_time: at(1_000),
      })
    );
    mockAtomicWithExisting(storedRoute);
    const res2 = await workoutHandler.handle(
      baseEntry({
        source: 'Health Connect',
        laps: overlappingLaps,
      }),
      makeCtx()
    );
    expect(res2.status).toBe('success');
    expect(capturedAtomicPlans[1]?.gpsRows).toBeUndefined();
    expect(capturedAtomicPlans[1]?.laps).toBeUndefined();
  });
});
