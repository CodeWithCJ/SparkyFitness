import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { FitMessages } from '@garmin/fitsdk';
import { decodeFitBuffer } from '../integrations/garminfit/fitDecoder.js';
import { transformFitActivity } from '../integrations/garminfit/fitActivityTransform.js';
import {
  mapGarminCategoryToMuscles,
  mapGarminExerciseCategory,
} from '../services/garmin/garminExerciseMapper.js';

const FIXTURE_PATH = new URL('./fixtures/tennis-activity.fit', import.meta.url);
const START_MS = Date.parse('2026-01-15T02:00:00Z');

function decodeFixture() {
  const buffer = readFileSync(FIXTURE_PATH);
  const decoded = decodeFitBuffer(buffer);
  if (!decoded.messages) throw new Error('Fixture failed to decode');
  return { buffer, messages: decoded.messages, decoded };
}

function transformFixture() {
  const { buffer, messages } = decodeFixture();
  const result = transformFitActivity(messages, buffer);
  if (!result.ok) throw new Error(`Fixture transform failed: ${result.reason}`);
  return result;
}

function createSyntheticStrengthMessages(): FitMessages {
  return {
    fileIdMesgs: [
      { serialNumber: 42, timeCreated: new Date('2026-10-23T14:51:07Z') },
    ],
    sessionMesgs: [
      {
        startTime: new Date('2026-10-23T14:51:07Z'),
        totalTimerTime: 889,
        totalCalories: 59,
        metabolicCalories: 21,
        trainingLoadPeak: 2.58,
        sport: 'training',
        subSport: 'strengthTraining',
      },
    ],
    workoutMesgs: [
      {
        wktName: 'Oberkörper',
        sport: 'training',
        subSport: 'strengthTraining',
        numValidSteps: 12,
      },
    ],
    exerciseTitleMesgs: [
      { exerciseCategory: 'pushUp', exerciseName: 0, wktStepName: 'Push-up' },
      {
        exerciseCategory: 'tricepsExtension',
        exerciseName: 0,
        wktStepName: 'Triceps Press',
      },
    ],
    workoutStepMesgs: [
      {
        intensity: 'active',
        wktStepName: 'Push-up',
        exerciseCategory: 'pushUp',
        exerciseName: 0,
      },
      { intensity: 'recovery' },
      {
        intensity: 'active',
        wktStepName: 'Push-up',
        exerciseCategory: 'pushUp',
        exerciseName: 0,
      },
      { intensity: 'recovery' },
      {
        intensity: 'active',
        wktStepName: 'Push-up',
        exerciseCategory: 'pushUp',
        exerciseName: 0,
      },
      { intensity: 'recovery' },
      {
        intensity: 'active',
        wktStepName: 'Triceps Press',
        exerciseCategory: 'tricepsExtension',
        exerciseName: 0,
      },
      { intensity: 'recovery' },
      {
        intensity: 'active',
        wktStepName: 'Triceps Press',
        exerciseCategory: 'tricepsExtension',
        exerciseName: 0,
      },
      { intensity: 'recovery' },
      {
        intensity: 'active',
        wktStepName: 'Triceps Press',
        exerciseCategory: 'tricepsExtension',
        exerciseName: 0,
      },
      { intensity: 'recovery' },
    ],
    setMesgs: [
      // Push-up 1 (warmup)
      {
        setType: 'warmup',
        repetitions: 10,
        weight: 0,
        duration: 53,
        category: ['pushUp'],
        categorySubType: [0],
        wktStepIndex: 0,
      },
      { setType: 'active', repetitions: 0, duration: 80, wktStepIndex: 1 },
      // Push-up 2
      {
        setType: 'active',
        repetitions: 10,
        weight: 0,
        duration: 24,
        category: ['pushUp'],
        categorySubType: [0],
        wktStepIndex: 2,
      },
      { setType: 'active', repetitions: 0, duration: 63, wktStepIndex: 3 },
      // Push-up 3
      {
        setType: 'active',
        repetitions: 10,
        weight: 0,
        duration: 28,
        category: ['pushUp'],
        categorySubType: [0],
        wktStepIndex: 4,
      },
      { setType: 'active', repetitions: 0, duration: 154, wktStepIndex: 5 },
      // Triceps Press 1
      {
        setType: 'active',
        repetitions: 11,
        weight: 0,
        duration: 40,
        category: ['tricepsExtension'],
        categorySubType: [0],
        wktStepIndex: 6,
      },
      { setType: 'active', repetitions: 0, duration: 164, wktStepIndex: 7 },
      // Triceps Press 2
      {
        setType: 'active',
        repetitions: 10,
        weight: 0,
        duration: 34,
        category: ['tricepsExtension'],
        categorySubType: [0],
        wktStepIndex: 8,
      },
      { setType: 'active', repetitions: 0, duration: 204, wktStepIndex: 9 },
      // Triceps Press 3
      {
        setType: 'active',
        repetitions: 9,
        weight: 0,
        duration: 32,
        category: ['tricepsExtension'],
        categorySubType: [0],
        wktStepIndex: 10,
      },
      { setType: 'active', repetitions: 0, duration: 13, wktStepIndex: 11 },
    ],
  } as unknown as FitMessages;
}

/** Minimal valid message set for unit tests that craft their own inputs. */
function baseMessages(overrides: Partial<FitMessages> = {}): FitMessages {
  return {
    fileIdMesgs: [
      { serialNumber: 42, timeCreated: new Date('2026-03-01T10:00:00Z') },
    ],
    sessionMesgs: [
      {
        startTime: new Date('2026-03-01T10:00:00Z'),
        totalTimerTime: 600,
        totalCalories: 100,
        sport: 'tennis',
      },
    ],
    ...overrides,
  } as FitMessages;
}

describe('fitDecoder', () => {
  it('decodes the synthetic fixture with clean integrity', () => {
    const { decoded } = decodeFixture();
    expect(decoded.isFit).toBe(true);
    expect(decoded.integrityOk).toBe(true);
    expect(decoded.errors).toEqual([]);
    expect(decoded.messages?.recordMesgs).toHaveLength(5);
  });

  it('rejects a non-FIT buffer without throwing', () => {
    const decoded = decodeFitBuffer(Buffer.from('definitely not a fit file'));
    expect(decoded.isFit).toBe(false);
    expect(decoded.messages).toBeNull();
  });
});

describe('transformFitActivity — fixture end-to-end', () => {
  it('produces the exercise entry row data', () => {
    const result = transformFixture();
    expect(result.kind).toBe('simple');
    expect(result.entryData.duration_minutes).toBeCloseTo(3600.5 / 60, 6);
    expect(result.entryData.calories_burned).toBe(850);
    expect(result.entryData.distance).toBeCloseTo(1.2005, 6);
    expect(result.entryData.avg_heart_rate).toBe(120);
    expect(result.entryData.steps).toBeNull();
    expect(result.entryData.notes).toBe(
      'Garmin FIT Import: Synthetic Tennis (tennis)'
    );
  });

  it('builds source_id from serial number and creation epoch', () => {
    const result = transformFixture();
    expect(result.sourceId).toBe(`1234567890_${START_MS / 1000}`);
  });

  it('derives the device-local entry date from the activity message offset', () => {
    const result = transformFixture();
    // 02:00 UTC with a -3h device offset is still the previous local day.
    expect(result.entryDate).toBe('2026-01-14');
    expect(result.warnings).toEqual([]);
  });

  it('builds the activity summary with Garmin Connect units and no foreign markers', () => {
    const { activity } = transformFixture().detailData;
    expect(activity.activityName).toBe('Synthetic Tennis');
    expect(activity.activityType).toEqual({ typeKey: 'tennis' });
    expect(activity.duration).toBeCloseTo(60.00833, 4); // minutes
    expect(activity.distance).toBeCloseTo(1.2005, 6); // km
    expect(activity.calories).toBe(850);
    expect(activity.active_calories).toBe(850);
    expect(activity.averageHR).toBe(120);
    expect(activity.maxHR).toBe(175);
    expect(activity.averageSpeed).toBeCloseTo(0.33, 6); // m/s
    expect(activity.averageRunCadenceInStepsPerMinute).toBe(12); // not doubled for tennis
    expect(activity.startTimeLocal).toBe('2026-01-14T23:00:00');
    // Strava/Fitbit provider-detection markers would mis-scale duration/distance.
    for (const marker of [
      'sport_type',
      'moving_time',
      'elapsed_time',
      'activeDuration',
      'averageHeartRate',
      'logId',
    ]) {
      expect(activity).not.toHaveProperty(marker);
    }
  });

  it('emits one metric row per record with ms-epoch timestamps and null gaps', () => {
    const { details } = transformFixture().detailData;
    // Latitude/longitude ride in activityDetailMetrics, not only in the
    // polyline: extractGarminGpsPoints stops at activityDetailMetrics whenever
    // it is non-empty, so coordinates carried solely by geoPolylineDTO produced
    // a whole track of (0, 0) points.
    expect(details.metricDescriptors).toEqual([
      { key: 'directTimestamp', metricsIndex: 0 },
      { key: 'directLatitude', metricsIndex: 1 },
      { key: 'directLongitude', metricsIndex: 2 },
      { key: 'directHeartRate', metricsIndex: 3 },
      { key: 'sumDistance', metricsIndex: 4 },
      { key: 'directSpeed', metricsIndex: 5 },
      { key: 'directElevation', metricsIndex: 6 },
      { key: 'directDoubleCadence', metricsIndex: 7 },
    ]);
    expect(details.activityDetailMetrics).toHaveLength(5);
    // fractionalCadence 0.5 is added to cadence 12.
    const first = details.activityDetailMetrics[0].metrics;
    expect(first[0]).toBe(START_MS);
    expect(first[1]).toBeCloseTo(45, 6);
    expect(first[2]).toBeCloseTo(-90, 6);
    expect(first.slice(3)).toEqual([80, 0, 0, 10, 12.5]);
    // Record 4 has no heart rate — the slot must be null, not dropped. It also
    // has no position, so both coordinate slots are null rather than 0: a
    // literal (0, 0) is a real place off the coast of Africa.
    expect(details.activityDetailMetrics[3].metrics).toEqual([
      START_MS + 3000,
      null,
      null,
      null,
      30,
      3.5,
      13,
      12,
    ]);
    // Frontend treats values >= 1e12 as absolute ms epochs.
    expect(START_MS).toBeGreaterThanOrEqual(1e12);
  });

  it('converts GPS semicircles to a degree polyline', () => {
    const { details } = transformFixture().detailData;
    expect(details.geoPolylineDTO?.polyline).toHaveLength(2);
    expect(details.geoPolylineDTO?.polyline[0].lat).toBeCloseTo(45, 6);
    expect(details.geoPolylineDTO?.polyline[0].lon).toBeCloseTo(-90, 6);
  });

  it('maps laps to Garmin Connect lapDTOs', () => {
    const { splits } = transformFixture().detailData;
    expect(splits.lapDTOs).toEqual([
      {
        lapIndex: 1,
        // Without these, extractGarminLaps drops the lap outright
        // (exercise_entry_laps.start_time is NOT NULL), so no FIT import ever
        // stored a single lap. LapMesg.timestamp is the lap's END.
        startTimeGMT: '2026-01-15T02:00:00.000Z',
        endTimeGMT: '2026-01-15T03:01:40.000Z',
        distance: 1200.5,
        duration: 3600.5,
        movingDuration: 3600.5,
        elapsedDuration: 3700,
        averageSpeed: 0.33,
        averageMovingSpeed: 0.33,
        maxSpeed: 5.5,
        averageHR: 120,
        maxHR: 175,
        averageRunCadence: 12,
        maxRunCadence: 40,
        calories: 850,
      },
    ]);
  });

  it('maps the session-referenced HR zones, not the first time-in-zone message', () => {
    const { hr_in_timezones } = transformFixture().detailData;
    expect(hr_in_timezones).toHaveLength(7);
    expect(hr_in_timezones[0]).toEqual({
      zoneNumber: 0,
      zoneLowBoundary: 0,
      secsInZone: 100,
    });
    expect(hr_in_timezones[1]).toEqual({
      zoneNumber: 1,
      zoneLowBoundary: 90,
      secsInZone: 200,
    });
    expect(hr_in_timezones[6]).toEqual({
      zoneNumber: 6,
      zoneLowBoundary: 190,
      secsInZone: 0,
    });
  });
});

describe('transformFitActivity — unit behaviour', () => {
  it('keeps the power a ride recorded', () => {
    const start = new Date('2026-01-15T08:00:00Z');
    const result = transformFitActivity(
      baseMessages({
        sessionMesgs: [
          {
            sport: 'cycling',
            startTime: start,
            totalTimerTime: 2,
            avgPower: 210,
            maxPower: 250,
            normalizedPower: 215,
          },
        ],
        recordMesgs: [
          { timestamp: start, power: 170 },
          { timestamp: new Date(start.getTime() + 1000), power: 250 },
        ],
      }),
      Buffer.from('ride')
    );
    if (!result.ok || result.kind !== 'simple') throw new Error('not simple');
    const { activity, activityDetails } = result.detailData as unknown as {
      activity: Record<string, unknown>;
      activityDetails?: unknown;
    };
    expect(activity.avgPower).toBe(210);
    expect(activity.maxPower).toBe(250);
    expect(activity.normPower).toBe(215);
    expect(JSON.stringify(activityDetails ?? result.detailData)).toContain(
      'directPower'
    );
  });

  it('doubles cadence and derives steps for running', () => {
    const messages = baseMessages({
      sessionMesgs: [
        {
          startTime: new Date('2026-03-01T10:00:00Z'),
          totalTimerTime: 1800,
          totalCalories: 300,
          sport: 'running',
          avgCadence: 80,
          totalStrides: 2500,
        },
      ],
      recordMesgs: [
        { timestamp: new Date('2026-03-01T10:00:00Z'), cadence: 80 },
      ],
    } as Partial<FitMessages>);
    const result = transformFitActivity(messages, Buffer.from('x'));
    if (!result.ok) throw new Error(result.reason);
    expect(result.detailData.activity.averageRunCadenceInStepsPerMinute).toBe(
      160
    );
    expect(result.entryData.steps).toBe(5000);
    expect(result.detailData.details.activityDetailMetrics[0].metrics).toEqual([
      Date.parse('2026-03-01T10:00:00Z'),
      160,
    ]);
  });

  it('round-trips through extractGarminGpsPoints with a non-null cadence', async () => {
    // Regression for PR #1990 review feedback: extractGarminGpsPoints used to
    // look for 'directRunCadence'/'cadence' only, but this transform emits
    // 'directDoubleCadence' (see the descriptor comment above), so cadence
    // came back null for every FIT-imported trackpoint.
    const { extractGarminGpsPoints } =
      await import('../services/garmin/garminTelemetryExtractors.js');
    const messages = baseMessages({
      sessionMesgs: [
        {
          startTime: new Date('2026-03-01T10:00:00Z'),
          totalTimerTime: 1800,
          totalCalories: 300,
          sport: 'running',
          avgCadence: 80,
          totalStrides: 2500,
        },
      ],
      recordMesgs: [
        { timestamp: new Date('2026-03-01T10:00:00Z'), cadence: 80 },
      ],
    } as Partial<FitMessages>);
    const result = transformFitActivity(messages, Buffer.from('x'));
    if (!result.ok) throw new Error(result.reason);

    const descriptorKey = result.detailData.details.metricDescriptors.find(
      (d) => d.metricsIndex === 1
    )?.key;
    expect(descriptorKey).toBe('directDoubleCadence');

    const [point] = extractGarminGpsPoints({
      details: result.detailData.details,
    });
    expect(point.cadence).toBe(160);
  });

  it('normalizes camelCase sports to snake_case type keys', () => {
    const messages = baseMessages({
      sessionMesgs: [
        {
          startTime: new Date('2026-03-01T10:00:00Z'),
          totalTimerTime: 60,
          sport: 'trailRunning',
        },
      ],
    } as Partial<FitMessages>);
    const result = transformFitActivity(messages, Buffer.from('x'));
    if (!result.ok) throw new Error(result.reason);
    expect(result.sport).toBe('trail_running');
    expect(result.activityName).toBe('Trail Running');
  });

  it('handles localTimestamp arriving as a shifted Date', () => {
    const messages = baseMessages({
      activityMesgs: [
        {
          timestamp: new Date('2026-03-01T10:00:00Z'),
          // Some SDK paths convert localDateTime to a shifted Date (+2h here).
          localTimestamp: new Date('2026-03-01T12:00:00Z'),
        },
      ],
      sessionMesgs: [
        {
          startTime: new Date('2026-03-01T23:00:00Z'),
          totalTimerTime: 60,
          sport: 'tennis',
        },
      ],
    } as Partial<FitMessages>);
    const result = transformFitActivity(messages, Buffer.from('x'));
    if (!result.ok) throw new Error(result.reason);
    // 23:00 UTC + 2h offset rolls into the next local day.
    expect(result.entryDate).toBe('2026-03-02');
  });

  it('ignores an implausible localTimestamp (20 years ahead) and keeps the real date', () => {
    const messages = baseMessages({
      activityMesgs: [
        {
          timestamp: new Date('2026-10-17T17:17:53Z'),
          // Some exporters write a Unix-epoch value in this FIT-epoch field: +20 years.
          localTimestamp: 1792261073,
        },
      ],
      sessionMesgs: [
        {
          startTime: new Date('2026-10-17T16:00:00Z'),
          totalTimerTime: 60,
          sport: 'cycling',
        },
      ],
    } as Partial<FitMessages>);
    const result = transformFitActivity(messages, Buffer.from('x'));
    if (!result.ok) throw new Error(result.reason);
    expect(result.entryDate).toBeNull(); // caller falls back to the profile timezone
    expect(result.detailData.activity.startTimeLocal).toBeUndefined();
    expect(result.warnings).toEqual([
      expect.stringContaining('no device-local time'),
    ]);
  });

  it('returns a null entry date and a warning when local time is missing', () => {
    const result = transformFitActivity(baseMessages(), Buffer.from('x'));
    if (!result.ok) throw new Error(result.reason);
    expect(result.entryDate).toBeNull();
    expect(result.warnings).toHaveLength(1);
  });

  it('falls back to a buffer hash source_id without file id data', () => {
    const buffer = Buffer.from('some fit file bytes');
    const result = transformFitActivity(
      baseMessages({ fileIdMesgs: [] } as Partial<FitMessages>),
      buffer
    );
    if (!result.ok) throw new Error(result.reason);
    expect(result.sourceId).toBe(
      createHash('sha256').update(buffer).digest('hex')
    );
  });

  it('classifies strength files without changing the v1 summary shape', () => {
    const messages = baseMessages({
      sessionMesgs: [
        {
          startTime: new Date('2026-03-01T10:00:00Z'),
          totalTimerTime: 1800,
          sport: 'training',
          subSport: 'strengthTraining',
        },
      ],
    } as Partial<FitMessages>);
    const result = transformFitActivity(messages, Buffer.from('x'));
    if (!result.ok) throw new Error(result.reason);
    expect(result.kind).toBe('strength');
    expect(result.sport).toBe('training');
  });

  it('rejects multi-session files', () => {
    const session = {
      startTime: new Date('2026-03-01T10:00:00Z'),
      totalTimerTime: 60,
      sport: 'tennis',
    };
    const result = transformFitActivity(
      baseMessages({
        sessionMesgs: [session, session],
      } as Partial<FitMessages>),
      Buffer.from('x')
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected rejection');
    expect(result.reason).toMatch(/multi-session/i);
  });

  it('rejects files without a session', () => {
    const result = transformFitActivity(
      baseMessages({ sessionMesgs: [] } as Partial<FitMessages>),
      Buffer.from('x')
    );
    expect(result.ok).toBe(false);
  });

  it('rejects files above the record cap', () => {
    const record = { timestamp: new Date('2026-03-01T10:00:00Z') };
    const result = transformFitActivity(
      baseMessages({
        recordMesgs: new Array(100_001).fill(record),
      } as Partial<FitMessages>),
      Buffer.from('x')
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected rejection');
    expect(result.reason).toMatch(/100000/);
  });

  it('rejects files above the set cap', () => {
    const set = {
      timestamp: new Date('2026-03-01T10:00:00Z'),
      duration: 30,
      repetitions: 10,
    };
    const result = transformFitActivity(
      baseMessages({
        setMesgs: new Array(10_001).fill(set),
      } as Partial<FitMessages>),
      Buffer.from('x')
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected rejection');
    expect(result.reason).toMatch(/10000/);
  });

  it('rejects files above the exercise title cap', () => {
    const title = {
      wktStepName: 'Bench Press',
      exerciseCategory: 'benchPress',
    };
    const result = transformFitActivity(
      baseMessages({
        exerciseTitleMesgs: new Array(1_001).fill(title),
      } as unknown as Partial<FitMessages>),
      Buffer.from('x')
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected rejection');
    expect(result.reason).toMatch(/1000/);
  });

  it('rejects files above the workout step cap', () => {
    const step = { wktStepName: 'Step 1' };
    const result = transformFitActivity(
      baseMessages({
        workoutStepMesgs: new Array(1_001).fill(step),
      } as unknown as Partial<FitMessages>),
      Buffer.from('x')
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected rejection');
    expect(result.reason).toMatch(/1000/);
  });

  it('rejects files whose decoded detail data exceeds the size cap', () => {
    const messages = baseMessages({
      sportMesgs: [{ name: 'x'.repeat(11 * 1024 * 1024) }],
    } as Partial<FitMessages>);
    const result = transformFitActivity(messages, Buffer.from('x'));
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected rejection');
    expect(result.reason).toMatch(/limit 10MB/);
  });
});

describe('transformFitActivity — strength workout transformation', () => {
  it('correctly parses exercises, sets, reps, and weights from synthetic strength FIT messages', () => {
    const messages = createSyntheticStrengthMessages();
    const result = transformFitActivity(
      messages,
      Buffer.from('synthetic-strength-buffer')
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('Expected successful transform');
    expect(result.kind).toBe('strength');
    expect(result.sport).toBe('training');
    expect(result.strengthWorkout).toBeDefined();

    const sw = result.strengthWorkout!;
    expect(sw.workoutName).toBe('Oberkörper');
    expect(sw.groupedExercises).toHaveLength(2);

    // Exercise 1: Push-up (3 active sets, set 1 is Warmup)
    const pushUp = sw.groupedExercises[0];
    expect(pushUp.name).toBe('Push-up');
    expect(pushUp.category).toBe('pushUp');
    expect(pushUp.sets).toHaveLength(3);
    expect(pushUp.sets[0]).toEqual({
      set_number: 1,
      set_type: 'Warmup',
      reps: 10,
      weight: 0,
      duration: 53,
      rest_time: 80,
      notes: '',
    });
    expect(pushUp.sets[1]).toEqual({
      set_number: 2,
      set_type: 'Working Set',
      reps: 10,
      weight: 0,
      duration: 24,
      rest_time: 63,
      notes: '',
    });
    expect(pushUp.sets[2]).toEqual({
      set_number: 3,
      set_type: 'Working Set',
      reps: 10,
      weight: 0,
      duration: 28,
      rest_time: 154,
      notes: '',
    });

    // Exercise 2: Triceps Press (3 active sets)
    const triceps = sw.groupedExercises[1];
    expect(triceps.name).toBe('Triceps Press');
    expect(triceps.category).toBe('tricepsExtension');
    expect(triceps.sets).toHaveLength(3);
    expect(triceps.sets[0]).toEqual({
      set_number: 1,
      set_type: 'Working Set',
      reps: 11,
      weight: 0,
      duration: 40,
      rest_time: 164,
      notes: '',
    });
    expect(triceps.sets[1]).toEqual({
      set_number: 2,
      set_type: 'Working Set',
      reps: 10,
      weight: 0,
      duration: 34,
      rest_time: 204,
      notes: '',
    });
    expect(triceps.sets[2]).toEqual({
      set_number: 3,
      set_type: 'Working Set',
      reps: 9,
      weight: 0,
      duration: 32,
      rest_time: 13,
      notes: '',
    });

    // Calories: total 59, metabolic 21 -> active 38
    expect(result.detailData.activity.calories).toBe(59);
    expect(result.detailData.activity.active_calories).toBe(38);

    // Training Load Peak
    expect(result.detailData.activity.training_load).toBe(2.58);
    expect(result.entryData.training_load).toBe(2.58);

    // Workout data structure for WorkoutReportVisualizer
    expect(sw.workoutData.workoutName).toBe('Oberkörper');
    expect(sw.workoutData.sportType).toEqual({ sportTypeKey: 'training' });
    expect(sw.workoutData.workoutSegments).toHaveLength(1);
    expect(sw.workoutData.workoutSegments![0].workoutSteps).toHaveLength(6);
    expect(sw.workoutData.workoutSegments![0].workoutSteps[0]).toMatchObject({
      type: 'ExecutableStepDTO',
      stepOrder: 1,
      exerciseName: 'Push-up',
      category: 'pushUp',
      weightValue: 0,
      endCondition: { conditionTypeKey: 'reps' },
      endConditionValue: 10,
    });
  });

  it('correctly maps camelCase Garmin FIT categories to muscle groups and strength modality', () => {
    const pushUpMuscles = mapGarminCategoryToMuscles('pushUp');
    expect(pushUpMuscles).toEqual({
      primary: ['chest'],
      secondary: ['triceps', 'shoulders'],
    });
    expect(mapGarminExerciseCategory('pushUp')).toBe('strength');

    const tricepsMuscles = mapGarminCategoryToMuscles('tricepsExtension');
    expect(tricepsMuscles).toEqual({
      primary: ['triceps'],
      secondary: [],
    });
    expect(mapGarminExerciseCategory('tricepsExtension')).toBe('strength');

    const benchMuscles = mapGarminCategoryToMuscles('benchPress');
    expect(benchMuscles).toEqual({
      primary: ['chest'],
      secondary: ['triceps', 'shoulders'],
    });
    expect(mapGarminExerciseCategory('benchPress')).toBe('strength');

    // Cardio categories must not be classified as strength
    expect(mapGarminExerciseCategory('RUN')).toBe('cardio');
    expect(mapGarminExerciseCategory('bike')).toBe('cardio');
    expect(mapGarminExerciseCategory('plyo')).toBe('plyometrics');
    expect(mapGarminExerciseCategory('olympic_lift')).toBe(
      'olympic weightlifting'
    );
    expect(mapGarminExerciseCategory('warmUp')).toBe('general');
    expect(mapGarminExerciseCategory('WARM_UP')).toBe('general');
  });

  it('does not incorrectly fall back to category-only title when a specific subtype is requested', () => {
    const messages: FitMessages = {
      fileIdMesgs: [
        { serialNumber: 100, timeCreated: new Date('2026-10-23T14:51:07Z') },
      ],
      sessionMesgs: [
        {
          startTime: new Date('2026-10-23T14:51:07Z'),
          totalTimerTime: 300,
          sport: 'training',
          subSport: 'strengthTraining',
        },
      ],
      exerciseTitleMesgs: [
        {
          exerciseCategory: 'benchPress',
          exerciseName: 1,
          wktStepName: 'Custom Flat Bench',
        },
      ],
      setMesgs: [
        {
          timestamp: new Date('2026-10-23T14:52:00Z'),
          duration: 30,
          category: ['benchPress'],
          categorySubtype: [8], // inclineBarbellBenchPress
          reps: 8,
          weight: 60,
          setType: 1, // active
        },
      ],
    };

    const result = transformFitActivity(
      messages,
      Buffer.from('synthetic-strength-buffer-2')
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('Expected successful transform');

    const sw = result.strengthWorkout;
    expect(sw).toBeDefined();
    expect(sw!.groupedExercises).toHaveLength(1);
    // Subtype 8 must resolve via Profile.types to 'Incline Barbell Bench Press',
    // NOT fall back to 'Custom Flat Bench' (which was registered for subtype 1)
    expect(sw!.groupedExercises[0].name).toBe('Incline Barbell Bench Press');
  });
});
