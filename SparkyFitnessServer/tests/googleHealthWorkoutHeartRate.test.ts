import { vi, beforeEach, describe, expect, it } from 'vitest';
import { log } from '../config/logging.js';
import { createMockDbClient } from './helpers/mockDbClient.js';
import { getHealthMetricSamples } from '../models/genericHealthRepository.js';
import {
  getExerciseEntryWorkoutIds,
  getWorkoutEntriesWithoutHeartRate,
} from '../models/workoutTelemetryRepository.js';
import { withUserLock } from '../services/importedWorkoutHeartRate.js';
import exerciseEntryService from '../services/exerciseEntryService.js';
import { fetchHeartRateSamples } from '../integrations/googlehealth/googleHealthService.js';
import {
  attachHeartRateToLoggedWorkouts,
  mergeWindows,
  parseHeartRateSamples,
} from '../integrations/googlehealth/googleHealthWorkoutHeartRate.js';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../db/poolManager.js', () => ({ getClient: vi.fn() }));
vi.mock('../models/workoutTelemetryRepository.js', () => ({
  getWorkoutEntriesWithoutHeartRate: vi.fn(),
  getExerciseEntryWorkoutIds: vi.fn(async () => new Map<string, string>()),
}));
vi.mock('../models/genericHealthRepository.js', () => ({
  getHealthMetricSamples: vi.fn(async () => []),
}));
vi.mock('../services/importedWorkoutHeartRate.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../services/importedWorkoutHeartRate.js')
  >()),
  withUserLock: vi.fn((_userId: string, pass: () => Promise<number>) => pass()),
}));
const { backgroundWork } = vi.hoisted(() => ({
  backgroundWork: [] as Promise<unknown>[],
}));
vi.mock('../utils/shutdownHooks.js', () => ({
  isShuttingDown: vi.fn(() => false),
  trackBackgroundWork: vi.fn(<T>(work: Promise<T>) => {
    backgroundWork.push(work);
    return work;
  }),
}));
vi.mock('../services/exerciseEntryService.js', () => ({
  default: { attachWatchTelemetryToExerciseEntry: vi.fn() },
}));
vi.mock('../integrations/googlehealth/googleHealthService.js', () => ({
  fetchHeartRateSamples: vi.fn(),
}));

const userId = 'user-1';
const NOW = Date.parse('2026-11-02T20:00:00Z');

/** A Google Health `heart-rate` data point as the v4 API returns it. */
function point(iso: string, bpm: number | string) {
  return {
    name: `users/me/dataTypes/heart-rate/dataPoints/${iso}`,
    heartRate: {
      sampleTime: { physicalTime: iso, utcOffset: '-18000s' },
      beatsPerMinute: String(bpm),
    },
  };
}

/** One reading every 10 seconds from `fromIso` up to (not including) `toIso`. */
function readings(fromIso: string, toIso: string, bpm = 120) {
  const points = [];
  for (let ms = Date.parse(fromIso); ms < Date.parse(toIso); ms += 10_000) {
    points.push(point(new Date(ms).toISOString(), bpm));
  }
  return { dataPoints: points };
}

/** A strength exercise logged at 12:00 New York time (EST, 17:00 UTC) for 20 minutes. */
function entry(
  id: string,
  entry_time = '12:00:00',
  duration_minutes = 20,
  workout_id = 'session-1'
) {
  return {
    id,
    workout_id,
    entry_date: '2026-11-02',
    entry_time,
    record_timezone: null,
    duration_minutes,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('parseHeartRateSamples', () => {
  it('reads the time and bpm of each point, oldest first', () => {
    expect(
      parseHeartRateSamples({
        dataPoints: [
          point('2026-11-02T17:00:10Z', '121'),
          point('2026-11-02T17:00:00Z', 118),
        ],
      })
    ).toEqual([
      { t: '2026-11-02T17:00:00.000Z', bpm: 118 },
      { t: '2026-11-02T17:00:10.000Z', bpm: 121 },
    ]);
  });

  it('skips points without a usable time or bpm', () => {
    expect(
      parseHeartRateSamples({
        dataPoints: [
          { heartRate: { beatsPerMinute: '100' } },
          point('not a time', 100),
          point('2026-11-02T17:00:00Z', 0),
          point('2026-11-02T17:00:10Z', 'abc'),
          { weight: {} },
        ],
      })
    ).toEqual([]);
  });

  it('returns nothing for an empty response', () => {
    expect(parseHeartRateSamples({})).toEqual([]);
  });
});

describe('mergeWindows', () => {
  it('joins workouts within an hour of each other into one span', () => {
    expect(
      mergeWindows([
        { id: 'b', window: { startMs: 3_000_000, endMs: 4_000_000 } },
        { id: 'a', window: { startMs: 0, endMs: 1_000_000 } },
        { id: 'c', window: { startMs: 20_000_000, endMs: 21_000_000 } },
      ])
    ).toEqual([
      { startMs: 0, endMs: 4_000_000 },
      { startMs: 20_000_000, endMs: 21_000_000 },
    ]);
  });
});

describe('attachHeartRateToLoggedWorkouts', () => {
  it('attaches the readings taken during each exercise', async () => {
    vi.mocked(getWorkoutEntriesWithoutHeartRate).mockResolvedValue([
      entry('bench', '12:00:00', 20),
      entry('row', '12:20:00', 15),
    ]);
    vi.mocked(fetchHeartRateSamples).mockResolvedValue(
      readings('2026-11-02T16:55:00Z', '2026-11-02T17:45:00Z')
    );

    const attached = await attachHeartRateToLoggedWorkouts(
      userId,
      '2026-11-01',
      '2026-11-02',
      'America/New_York',
      'token',
      0,
      NOW
    );

    expect(attached).toBe(2);
    // One request covers the whole session plus the settle margin.
    expect(fetchHeartRateSamples).toHaveBeenCalledTimes(1);
    expect(fetchHeartRateSamples).toHaveBeenCalledWith(
      userId,
      '2026-11-02T17:00:00.000Z',
      '2026-11-02T17:40:00.000Z',
      'token'
    );
    const calls = vi.mocked(
      exerciseEntryService.attachWatchTelemetryToExerciseEntry
    ).mock.calls;
    const bench = calls.find((call) => call[2] === 'bench')!;
    expect(bench[0]).toBe(userId);
    expect(bench[3]!.length).toBe(121); // 17:00:00 through 17:20:00 inclusive
    expect(bench[3]![0]).toEqual({ t: '2026-11-02T17:00:00.000Z', bpm: 120 });
    expect(bench[3]![120]).toEqual({ t: '2026-11-02T17:20:00.000Z', bpm: 120 });
    expect(bench[9]).toBe('Google Health');
    // Calories, duration, zones, stride and cadence are left to the workout.
    expect(bench.slice(4, 9)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('waits when the tracker has not synced past the end of the workout', async () => {
    vi.mocked(getWorkoutEntriesWithoutHeartRate).mockResolvedValue([
      entry('bench'),
    ]);
    vi.mocked(fetchHeartRateSamples).mockResolvedValue(
      readings('2026-11-02T17:00:00Z', '2026-11-02T17:12:00Z')
    );

    const attached = await attachHeartRateToLoggedWorkouts(
      userId,
      '2026-11-01',
      '2026-11-02',
      'America/New_York',
      'token',
      0,
      NOW
    );

    expect(attached).toBe(0);
    expect(
      exerciseEntryService.attachWatchTelemetryToExerciseEntry
    ).not.toHaveBeenCalled();
  });

  it('leaves a workout that has not finished yet for a later sync', async () => {
    vi.mocked(getWorkoutEntriesWithoutHeartRate).mockResolvedValue([
      entry('bench', '12:00:00', 20),
    ]);

    const attached = await attachHeartRateToLoggedWorkouts(
      userId,
      '2026-11-01',
      '2026-11-02',
      'America/New_York',
      'token',
      0,
      Date.parse('2026-11-02T17:10:00Z')
    );

    expect(attached).toBe(0);
    expect(fetchHeartRateSamples).not.toHaveBeenCalled();
  });

  it('does nothing without logged workouts', async () => {
    vi.mocked(getWorkoutEntriesWithoutHeartRate).mockResolvedValue([]);

    await expect(
      attachHeartRateToLoggedWorkouts(
        userId,
        '2026-11-01',
        '2026-11-02',
        'America/New_York',
        'token',
        0,
        NOW
      )
    ).resolves.toBe(0);
    expect(fetchHeartRateSamples).not.toHaveBeenCalled();
  });

  it('skips a workout with fewer than two readings', async () => {
    vi.mocked(getWorkoutEntriesWithoutHeartRate).mockResolvedValue([
      entry('bench'),
    ]);
    vi.mocked(fetchHeartRateSamples).mockResolvedValue({
      dataPoints: [
        point('2026-11-02T17:05:00Z', 110),
        point('2026-11-02T17:30:00Z', 90),
      ],
    });

    await expect(
      attachHeartRateToLoggedWorkouts(
        userId,
        '2026-11-01',
        '2026-11-02',
        'America/New_York',
        'token',
        0,
        NOW
      )
    ).resolves.toBe(0);
  });

  it('uses the zone the workout was recorded in', async () => {
    vi.mocked(getWorkoutEntriesWithoutHeartRate).mockResolvedValue([
      { ...entry('bench', '10:00:00', 20), record_timezone: 'America/Denver' },
    ]);
    vi.mocked(fetchHeartRateSamples).mockResolvedValue(
      readings('2026-11-02T17:00:00Z', '2026-11-02T17:30:00Z')
    );

    await attachHeartRateToLoggedWorkouts(
      userId,
      '2026-11-01',
      '2026-11-02',
      'America/New_York',
      'token',
      0,
      NOW
    );

    // 10:00 in Denver is 17:00 UTC on 2 November (MST, UTC-7).
    expect(vi.mocked(fetchHeartRateSamples).mock.calls[0][1]).toBe(
      '2026-11-02T17:00:00.000Z'
    );
  });

  it('keeps going when one workout cannot be updated', async () => {
    vi.mocked(getWorkoutEntriesWithoutHeartRate).mockResolvedValue([
      entry('bench', '12:00:00', 20),
      entry('row', '12:20:00', 15),
    ]);
    vi.mocked(fetchHeartRateSamples).mockResolvedValue(
      readings('2026-11-02T16:55:00Z', '2026-11-02T17:45:00Z')
    );
    vi.mocked(exerciseEntryService.attachWatchTelemetryToExerciseEntry)
      .mockRejectedValueOnce(new Error('gone'))
      .mockResolvedValueOnce(true);

    await expect(
      attachHeartRateToLoggedWorkouts(
        userId,
        '2026-11-01',
        '2026-11-02',
        'America/New_York',
        'token',
        0,
        NOW
      )
    ).resolves.toBe(1);
  });

  it('keeps going when the readings for one span cannot be fetched', async () => {
    // More than an hour apart, so each workout gets its own request.
    vi.mocked(getWorkoutEntriesWithoutHeartRate).mockResolvedValue([
      entry('morning', '10:00:00', 20),
      entry('afternoon', '13:00:00', 20),
    ]);
    vi.mocked(fetchHeartRateSamples)
      .mockRejectedValueOnce(new Error('quota exceeded'))
      .mockResolvedValueOnce(
        readings('2026-11-02T17:55:00Z', '2026-11-02T18:30:00Z')
      );

    await expect(
      attachHeartRateToLoggedWorkouts(
        userId,
        '2026-11-01',
        '2026-11-02',
        'America/New_York',
        'token',
        0,
        NOW
      )
    ).resolves.toBe(1);
    expect(fetchHeartRateSamples).toHaveBeenCalledTimes(2);
    const calls = vi.mocked(
      exerciseEntryService.attachWatchTelemetryToExerciseEntry
    ).mock.calls;
    expect(calls.map((call) => call[2])).toEqual(['afternoon']);
  });

  it('passes onlyIfSessionFinished and does not count entries rejected under lock', async () => {
    vi.mocked(getWorkoutEntriesWithoutHeartRate).mockResolvedValue([
      entry('unfinished', '12:00:00', 20),
      entry('finished', '12:20:00', 15),
    ]);
    vi.mocked(fetchHeartRateSamples).mockResolvedValue(
      readings('2026-11-02T16:55:00Z', '2026-11-02T17:45:00Z')
    );
    vi.mocked(exerciseEntryService.attachWatchTelemetryToExerciseEntry)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);

    const attached = await attachHeartRateToLoggedWorkouts(
      userId,
      '2026-11-01',
      '2026-11-02',
      'America/New_York',
      'token',
      0,
      NOW
    );

    expect(attached).toBe(1);
    const calls = vi.mocked(
      exerciseEntryService.attachWatchTelemetryToExerciseEntry
    ).mock.calls;
    const options = {
      onlyIfSessionFinished: true,
      requireHeartRateSeries: true,
    };
    expect(calls[0][11]).toEqual({
      ...options,
      onlyIfUnchanged: entry('unfinished', '12:00:00', 20),
    });
    expect(calls[1][11]).toEqual({
      ...options,
      onlyIfUnchanged: entry('finished', '12:20:00', 15),
    });
  });

  describe('one reading, one workout', () => {
    const OTHER = '11111111-1111-4111-8111-111111111111';
    const run = () =>
      attachHeartRateToLoggedWorkouts(
        userId,
        '2026-11-01',
        '2026-11-02',
        'America/New_York',
        'token',
        0,
        NOW
      );
    const attachCalls = () =>
      vi.mocked(exerciseEntryService.attachWatchTelemetryToExerciseEntry).mock
        .calls;
    /** Google Health readings from 17:00 to 17:10 UTC tagged with OTHER. */
    const storeTagged = () =>
      vi.mocked(getHealthMetricSamples).mockResolvedValueOnce([
        {
          metric: 'heart_rate',
          entry_date: '2026-11-02',
          source_provider: 'Google Health',
          samples: parseHeartRateSamples(
            readings('2026-11-02T17:00:00Z', '2026-11-02T17:10:00Z')
          ).map((sample) => ({ ...sample, ex: OTHER.toUpperCase() })),
        },
      ] as unknown as Awaited<ReturnType<typeof getHealthMetricSamples>>);

    beforeEach(() => {
      backgroundWork.length = 0;
      vi.mocked(getWorkoutEntriesWithoutHeartRate).mockResolvedValue([
        entry('bench'),
      ]);
      vi.mocked(fetchHeartRateSamples).mockResolvedValue(
        readings('2026-11-02T16:55:00Z', '2026-11-02T17:45:00Z')
      );
    });

    it('leaves out readings that belong to another workout', async () => {
      storeTagged();
      vi.mocked(getExerciseEntryWorkoutIds).mockResolvedValueOnce(
        new Map([[OTHER, OTHER]])
      );

      expect(await run()).toBe(1);
      expect(getExerciseEntryWorkoutIds).toHaveBeenCalledWith(userId, [OTHER]);
      expect(attachCalls()[0]![3]![0]!.t).toBe('2026-11-02T17:10:00.000Z');
    });

    it('uses readings whose tagged entry is gone or in the same session', async () => {
      storeTagged();
      expect(await run()).toBe(1);
      storeTagged();
      vi.mocked(getExerciseEntryWorkoutIds).mockResolvedValueOnce(
        new Map([[OTHER, 'session-1']])
      );
      expect(await run()).toBe(1);
      for (const call of attachCalls()) {
        expect(call[3]![0]!.t).toBe('2026-11-02T17:00:00.000Z');
      }
    });

    it('does not share readings between overlapping workouts', async () => {
      vi.mocked(getWorkoutEntriesWithoutHeartRate).mockResolvedValue([
        entry('bench', '12:00:00', 20, 'session-1'),
        entry('row', '12:10:00', 20, 'session-2'),
      ]);

      expect(await run()).toBe(2);
      expect(attachCalls()[1]![3]![0]!.t).toBe('2026-11-02T17:20:10.000Z');
    });

    it('lets exercises of one session share a span', async () => {
      vi.mocked(getWorkoutEntriesWithoutHeartRate).mockResolvedValue([
        entry('bench'),
        entry('squat'),
      ]);

      expect(await run()).toBe(2);
      expect(attachCalls()[1]![3]).toEqual(attachCalls()[0]![3]);
    });

    it('attaches in the background while another pass holds the lock', async () => {
      vi.mocked(withUserLock).mockResolvedValueOnce(null);

      expect(await run()).toBe(0);
      expect(backgroundWork).toHaveLength(1);
      await Promise.all(backgroundWork);
      expect(vi.mocked(withUserLock).mock.calls.map((call) => call[2])).toEqual(
        [false, true]
      );
      expect(attachCalls()).toHaveLength(1);
    });

    it('says which days are left when the background pass gives up', async () => {
      vi.mocked(withUserLock)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);

      expect(await run()).toBe(0);
      await Promise.all(backgroundWork);

      expect(attachCalls()).toHaveLength(0);
      expect(log).toHaveBeenCalledWith(
        'warn',
        expect.stringContaining('from 2026-11-02 to 2026-11-02')
      );
    });

    it('uses the times and session a workout has once the lock is held', async () => {
      storeTagged();
      vi.mocked(getExerciseEntryWorkoutIds).mockResolvedValueOnce(
        new Map([[OTHER, 'session-2']])
      );
      vi.mocked(getWorkoutEntriesWithoutHeartRate)
        .mockResolvedValueOnce([entry('bench')])
        .mockResolvedValueOnce([entry('bench', '12:05:00', 10, 'session-2')]);

      expect(await run()).toBe(1);
      const during = attachCalls()[0]![3]!;
      expect(during[0]!.t).toBe('2026-11-02T17:05:00.000Z');
      expect(during[during.length - 1]!.t).toBe('2026-11-02T17:15:00.000Z');
    });

    it('leaves a workout moved outside the fetched readings for the next sync', async () => {
      vi.mocked(getWorkoutEntriesWithoutHeartRate)
        .mockResolvedValueOnce([entry('bench')])
        .mockResolvedValueOnce([entry('bench', '11:50:00')]);

      expect(await run()).toBe(0);
      expect(attachCalls()).toHaveLength(0);
    });

    it('skips a workout another pass filled before the lock was free', async () => {
      vi.mocked(getWorkoutEntriesWithoutHeartRate)
        .mockResolvedValueOnce([entry('bench')])
        .mockResolvedValueOnce([]);

      expect(await run()).toBe(0);
      expect(attachCalls()).toHaveLength(0);
    });
  });
});

describe('getWorkoutEntriesWithoutHeartRate', () => {
  it('joins exercise_preset_entries and excludes unfinished sessions', async () => {
    const client = createMockDbClient([]);
    const { getClient } = await import('../db/poolManager.js');
    vi.mocked(getClient).mockResolvedValue(
      client as unknown as Awaited<ReturnType<typeof getClient>>
    );

    const actual = await vi.importActual<
      typeof import('../models/workoutTelemetryRepository.js')
    >('../models/workoutTelemetryRepository.js');
    const result = await actual.getWorkoutEntriesWithoutHeartRate(
      userId,
      '2026-11-01',
      '2026-11-02'
    );

    expect(result).toEqual([]);
    expect(getClient).toHaveBeenCalledWith(userId);
    expect(client.query).toHaveBeenCalledTimes(1);
    const [sql, params] = client.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('FROM exercise_entries ee');
    expect(sql).toContain('LEFT JOIN exercise_preset_entries epe');
    expect(sql).toContain('OR NOT (epe.finished_at IS NULL AND (');
    expect(sql).toContain("IN ('sparky', 'workout plan')");
    expect(sql).toContain('pe_e.workout_plan_assignment_id IS NOT NULL');
    expect(sql).toContain('AND pe_s.completed_at IS NOT NULL');
    expect(sql).not.toContain('started_at');
    expect(params).toEqual([userId, '2026-11-01', '2026-11-02']);
    expect(client.release).toHaveBeenCalledTimes(1);
  });
});

describe('applyWatchTelemetryAtomically (onlyIfSessionFinished)', () => {
  const entryId = 'entry-1';
  const presetId = 'preset-1';

  it('rolls back without updating when the session is unfinished under lock', async () => {
    const client = createMockDbClient();
    client.query.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT * FROM exercise_entries')) {
        return {
          rows: [
            {
              id: entryId,
              entry_date: '2026-11-02',
              exercise_preset_entry_id: presetId,
            },
          ],
        };
      }
      if (sql.includes('FROM exercise_preset_entries epe')) {
        return { rows: [{ '?column?': 1 }] };
      }
      return { rows: [] };
    });

    const { getClient } = await import('../db/poolManager.js');
    vi.mocked(getClient).mockResolvedValue(
      client as unknown as Awaited<ReturnType<typeof getClient>>
    );

    const actual = await vi.importActual<
      typeof import('../models/exerciseEntry.js')
    >('../models/exerciseEntry.js');
    const onHrAccepted = vi.fn().mockResolvedValue(undefined);

    const written = await actual.default.applyWatchTelemetryAtomically(
      entryId,
      userId,
      userId,
      { avg_heart_rate: 132, max_heart_rate: 158 },
      null,
      onHrAccepted,
      false,
      false,
      true
    );

    expect(written).toBe(false);
    expect(onHrAccepted).not.toHaveBeenCalled();
    const sqls = client.query.mock.calls.map((call) => String(call[0]));
    expect(sqls).toContain('ROLLBACK');
    expect(sqls).not.toContain('COMMIT');
    expect(sqls.some((sql) => sql.includes('UPDATE exercise_entries'))).toBe(
      false
    );
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('updates and commits when the session is finished under lock', async () => {
    const client = createMockDbClient();
    client.query.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT * FROM exercise_entries')) {
        return {
          rows: [
            {
              id: entryId,
              entry_date: '2026-11-02',
              exercise_preset_entry_id: presetId,
            },
          ],
        };
      }
      if (sql.includes('FROM exercise_preset_entries epe')) {
        return { rows: [] };
      }
      return { rows: [] };
    });

    const { getClient } = await import('../db/poolManager.js');
    vi.mocked(getClient).mockResolvedValue(
      client as unknown as Awaited<ReturnType<typeof getClient>>
    );

    const actual = await vi.importActual<
      typeof import('../models/exerciseEntry.js')
    >('../models/exerciseEntry.js');
    const onHrAccepted = vi.fn().mockResolvedValue(undefined);

    const written = await actual.default.applyWatchTelemetryAtomically(
      entryId,
      userId,
      userId,
      { avg_heart_rate: 132, max_heart_rate: 158 },
      null,
      onHrAccepted,
      false,
      false,
      true
    );

    expect(written).toBe(true);
    expect(onHrAccepted).toHaveBeenCalledTimes(1);
    const sqls = client.query.mock.calls.map((call) => String(call[0]));
    expect(sqls).toContain('COMMIT');
    expect(sqls.some((sql) => sql.includes('UPDATE exercise_entries'))).toBe(
      true
    );
    expect(client.release).toHaveBeenCalledTimes(1);
  });
});

describe('applyWatchTelemetryAtomically (onlyIfUnchanged)', () => {
  /** Runs the write; `unchanged` is what the comparison under lock finds. */
  async function write(unchanged: boolean) {
    const client = createMockDbClient();
    client.query.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT * FROM exercise_entries')) {
        return { rows: [{ id: 'entry-1', entry_date: '2026-11-02' }] };
      }
      if (sql.includes('entry_time = $4::time')) {
        return { rows: unchanged ? [{ '?column?': 1 }] : [] };
      }
      return { rows: [] };
    });
    const { getClient } = await import('../db/poolManager.js');
    vi.mocked(getClient).mockResolvedValue(
      client as unknown as Awaited<ReturnType<typeof getClient>>
    );
    const actual = await vi.importActual<
      typeof import('../models/exerciseEntry.js')
    >('../models/exerciseEntry.js');
    const onHrAccepted = vi.fn().mockResolvedValue(undefined);
    const written = await actual.default.applyWatchTelemetryAtomically(
      'entry-1',
      userId,
      userId,
      { avg_heart_rate: 132, max_heart_rate: 158 },
      null,
      onHrAccepted,
      false,
      false,
      true,
      entry('entry-1')
    );
    const sqls = client.query.mock.calls.map((call) => String(call[0]));
    return { written, onHrAccepted, sqls };
  }

  it('writes nothing when the workout was edited before the lock', async () => {
    const { written, onHrAccepted, sqls } = await write(false);
    expect(written).toBe(false);
    expect(onHrAccepted).not.toHaveBeenCalled();
    expect(sqls).toContain('ROLLBACK');
    expect(sqls).not.toContain('COMMIT');
    // An average entered since the read also counts as a change.
    expect(sqls.find((sql) => sql.includes('entry_time = $4::time'))).toContain(
      'AND avg_heart_rate IS NULL'
    );
    // Compared only once the row is locked.
    expect(sqls.findIndex((sql) => sql.includes('FOR UPDATE'))).toBeLessThan(
      sqls.findIndex((sql) => sql.includes('entry_time = $4::time'))
    );
  });

  it('writes when the workout is as it was read', async () => {
    const { written, onHrAccepted, sqls } = await write(true);
    expect(written).toBe(true);
    expect(onHrAccepted).toHaveBeenCalledTimes(1);
    expect(sqls).toContain('COMMIT');
  });
});
