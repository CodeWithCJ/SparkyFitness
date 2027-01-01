import { vi, beforeEach, describe, expect, it } from 'vitest';
import type { HealthMetricSamples } from '@workspace/shared';
import { getHealthMetricSamples } from '../models/genericHealthRepository.js';
import {
  getExistingExerciseEntryIds,
  getImportedEntriesWithoutHeartRate,
  getImportedEntriesWithoutHeartRateWithClient,
  getImportedSessionsWithoutHeartRate,
  getImportedSessionsWithoutHeartRateWithClient,
  type ImportedSessionWithoutHeartRate,
} from '../models/workoutTelemetryRepository.js';
import exerciseEntryService from '../services/exerciseEntryService.js';
import { log } from '../config/logging.js';
import { SOURCES_WITHOUT_HEART_RATE } from '../constants/heartRateFillSources.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import { isShuttingDown } from '../utils/shutdownHooks.js';
import { getSystemClient } from '../db/poolManager.js';
import {
  attachHeartRateToImportedWorkouts,
  chooseSource,
  rawWorkoutWindow,
  readingsBySource,
  sessionWindow,
  windowStillStands,
} from '../services/importedWorkoutHeartRate.js';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../models/workoutTelemetryRepository.js', () => ({
  getImportedSessionsWithoutHeartRate: vi.fn(),
  getImportedSessionsWithoutHeartRateWithClient: vi.fn(),
  getImportedEntriesWithoutHeartRate: vi.fn(async () => []),
  getImportedEntriesWithoutHeartRateWithClient: vi.fn(),
  getExistingExerciseEntryIds: vi.fn(async () => new Set<string>()),
}));
vi.mock('../models/genericHealthRepository.js', () => ({
  getHealthMetricSamples: vi.fn(),
}));
vi.mock('../services/exerciseEntryService.js', () => ({
  default: { attachWatchTelemetryToExerciseEntry: vi.fn(async () => true) },
}));
/**
 * A stand-in for Postgres session advisory locks: one lock per key, shared by
 * every connection, as with several instances on one database.
 */
const { lockState } = vi.hoisted(() => ({
  lockState: {
    held: new Set<string>(),
    unlockFails: false,
    released: [] as boolean[],
    /** Releases of a connection whose lock attempt was refused. */
    refusedReleases: 0,
  },
}));
vi.mock('../db/poolManager.js', () => ({
  getSystemClient: vi.fn(async () => {
    let refused = false;
    return {
      query: vi.fn(async (sql: string, [key]: [string]) => {
        if (sql.includes('pg_try_advisory_lock')) {
          if (lockState.held.has(key)) {
            refused = true;
            return { rows: [{ locked: false }] };
          }
          lockState.held.add(key);
          return { rows: [{ locked: true }] };
        }
        if (sql.includes('pg_advisory_unlock')) {
          if (lockState.unlockFails) throw new Error('connection lost');
          return { rows: [{ unlocked: lockState.held.delete(key) }] };
        }
        throw new Error(`unexpected query ${sql}`);
      }),
      release: vi.fn((destroy?: boolean) => {
        lockState.released.push(destroy === true);
        if (refused) lockState.refusedReleases += 1;
      }),
    };
  }),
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
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn().mockResolvedValue('Europe/Berlin'),
}));

const userId = 'user-1';
const NOW = Date.parse('2026-11-26T12:00:00Z');

/** A Liftosaur session at 13:16 Berlin time (12:16 UTC) for 13 minutes. */
function session(
  id = 'entry-owner',
  duration_minutes = 13
): ImportedSessionWithoutHeartRate {
  return {
    id,
    workout_id: 'session-1',
    entry_date: '2026-11-25',
    entry_time: '13:16:00',
    record_timezone: null,
    duration_minutes,
    workout_start_time: null,
    workout_end_time: null,
    workout_date: null,
    workout_duration_seconds: null,
  };
}

/** One reading a minute from `fromIso` up to and including `toIso`. */
function perMinute(fromIso: string, toIso: string, bpm = 115, ex?: string) {
  const samples = [];
  for (let ms = Date.parse(fromIso); ms <= Date.parse(toIso); ms += 60_000) {
    samples.push({
      t: new Date(ms).toISOString(),
      bpm,
      ...(ex ? { ex } : {}),
    });
  }
  return samples;
}

function bucket(
  source_provider: string,
  samples: { t: string; bpm: number; ex?: string; checkin_only?: true }[]
): HealthMetricSamples {
  return {
    id: `${source_provider}-2026-11-25`,
    user_id: userId,
    metric: 'heart_rate',
    entry_date: '2026-11-25',
    source_provider,
    device_name: null,
    samples,
    created_at: null,
    updated_at: null,
  } as unknown as HealthMetricSamples;
}

const WINDOW = {
  startMs: Date.parse('2026-11-25T12:16:00Z'),
  endMs: Date.parse('2026-11-25T12:29:00Z'),
};

const LOCK_KEY = `imported-workout-heart-rate:${userId}`;

beforeEach(() => {
  vi.clearAllMocks();
  lockState.held.clear();
  lockState.unlockFails = false;
  lockState.released = [];
  lockState.refusedReleases = 0;
  backgroundWork.length = 0;
});

describe('readingsBySource', () => {
  it('keeps each source apart and only untagged readings inside the workout', () => {
    const sources = readingsBySource(
      [
        bucket('SparkyFitness Mobile', [
          ...perMinute('2026-11-25T12:00:00Z', '2026-11-25T12:40:00Z'),
        ]),
        // Readings a recorded workout already owns.
        bucket(
          'Health Connect',
          perMinute(
            '2026-11-25T12:16:00Z',
            '2026-11-25T12:29:00Z',
            130,
            'other-entry'
          )
        ),
      ],
      WINDOW,
      new Set(['other-entry'])
    );

    const mobile = sources.find((s) => s.provider === 'SparkyFitness Mobile')!;
    expect(mobile.during).toHaveLength(14);
    expect(mobile.lastMs).toBe(Date.parse('2026-11-25T12:40:00Z'));
    const healthConnect = sources.find((s) => s.provider === 'Health Connect')!;
    expect(healthConnect.during).toHaveLength(0);
  });

  it('leaves out readings of a live entry tagged in uppercase', () => {
    const live = 'aaaaaaaa-1111-4111-8111-111111111111';
    const [source] = readingsBySource(
      [
        bucket(
          'SparkyFitness Mobile',
          perMinute(
            '2026-11-25T12:16:00Z',
            '2026-11-25T12:40:00Z',
            115,
            live.toUpperCase()
          )
        ),
      ],
      WINDOW,
      new Set([live])
    );

    expect(source!.during).toHaveLength(0);
  });

  it('uses readings tagged with an entry that no longer exists', () => {
    const [source] = readingsBySource(
      [
        bucket(
          'SparkyFitness Mobile',
          perMinute(
            '2026-11-25T12:16:00Z',
            '2026-11-25T12:40:00Z',
            115,
            'deleted-entry'
          )
        ),
      ],
      WINDOW,
      new Set()
    );

    expect(source!.during).toHaveLength(14);
  });

  it.each([
    ['before', '2026-11-24'],
    ['after', '2026-11-26'],
  ])(
    "leaves out the untagged copy of a live entry's readings stored the day %s",
    (_name, day) => {
      const tagged = bucket(
        'SparkyFitness Mobile',
        perMinute('2026-11-25T12:16:00Z', '2026-11-25T12:20:00Z', 115, 'other')
      );
      // Stored before a timezone change, so under another day than the tags.
      const original = {
        ...bucket(
          'SparkyFitness Mobile',
          perMinute('2026-11-25T12:16:00Z', '2026-11-25T12:40:00Z')
        ),
        entry_date: day,
      } as typeof tagged;
      const during = (live: string[], own?: string) =>
        readingsBySource(
          [original, tagged].sort((a, b) =>
            String(a.entry_date).localeCompare(String(b.entry_date))
          ),
          WINDOW,
          new Set(live),
          new Set(),
          own
        )[0]!.during;

      const left = during(['other']);
      expect(left).toHaveLength(9);
      expect(left[0]!.t).toBe('2026-11-25T12:21:00.000Z');
      // Its own readings, or those of a deleted entry, are still free.
      expect(during(['other'], 'other')).toHaveLength(14);
      expect(during([])).toHaveLength(14);
    }
  );

  it("keeps another source's readings at the same instants", () => {
    const sources = readingsBySource(
      [
        bucket(
          'Health Connect',
          perMinute(
            '2026-11-25T12:16:00Z',
            '2026-11-25T12:29:00Z',
            130,
            'other'
          )
        ),
        bucket(
          'SparkyFitness Mobile',
          perMinute('2026-11-25T12:16:00Z', '2026-11-25T12:29:00Z')
        ),
      ],
      WINDOW,
      new Set(['other'])
    );

    expect(sources.map(({ during }) => during.length)).toEqual([0, 14]);
  });
});

describe('windowStillStands', () => {
  const client = { query: vi.fn() };
  const check = (now: ImportedSessionWithoutHeartRate[]) =>
    windowStillStands(
      client,
      'entry-owner',
      WINDOW,
      'Europe/Berlin',
      (...on) => {
        expect(on).toEqual([client, 'entry-owner']);
        return Promise.resolve(now);
      }
    );
  const strava = (elapsed: string) => ({
    ...session(),
    workout_date: '2026-11-25T12:16:00Z',
    workout_duration_seconds: elapsed,
  });

  it('holds while the workout reads the same', async () => {
    expect(await check([session()])).toBe(true);
    expect(await check([strava('780')])).toBe(true);
  });

  it('fails when the raw record has another length', async () => {
    expect(await check([strava('1500')])).toBe(false);
  });

  it("fails when the session's start or longest duration moved", async () => {
    expect(await check([{ ...session(), entry_time: '13:06:00' }])).toBe(false);
    expect(await check([session('entry-owner', 40)])).toBe(false);
  });

  it('fails when the workout is no longer a candidate', async () => {
    expect(await check([])).toBe(false);
  });
});

describe('readings of a delegate without diary access', () => {
  const checkinOnly = (fromIso: string, toIso: string) =>
    perMinute(fromIso, toIso, 180).map((sample) => ({
      ...sample,
      checkin_only: true as const,
    }));

  it('ignores them for both the readings and the coverage', () => {
    const [source] = readingsBySource(
      [
        bucket('xiaomi', [
          ...perMinute('2026-11-25T12:16:00Z', '2026-11-25T12:20:00Z'),
          ...checkinOnly('2026-11-25T12:21:00Z', '2026-11-25T12:40:00Z'),
        ]),
      ],
      WINDOW
    );

    expect(source!.during).toHaveLength(5);
    expect(source!.during.every(({ bpm }) => bpm === 115)).toBe(true);
    expect(source!.lastMs).toBe(Date.parse('2026-11-25T12:20:00Z'));
    expect(chooseSource([source!], WINDOW)).toBeNull();
  });

  it('never writes them to a Strava activity when a sync runs as the owner', async () => {
    vi.mocked(getImportedSessionsWithoutHeartRate).mockResolvedValue([]);
    vi.mocked(getImportedEntriesWithoutHeartRate).mockResolvedValueOnce([
      session('strava-entry'),
    ]);
    vi.mocked(getHealthMetricSamples).mockResolvedValue([
      bucket(
        'xiaomi',
        checkinOnly('2026-11-25T12:00:00Z', '2026-11-25T12:40:00Z')
      ),
    ]);

    expect(
      await attachHeartRateToImportedWorkouts(
        userId,
        '2026-11-25',
        '2026-11-25',
        { nowMs: NOW }
      )
    ).toBe(0);
    expect(getHealthMetricSamples).toHaveBeenCalled();
    expect(
      exerciseEntryService.attachWatchTelemetryToExerciseEntry
    ).not.toHaveBeenCalled();
  });
});

describe('chooseSource', () => {
  const settled = (provider: string, count: number) => ({
    provider,
    during: perMinute(
      '2026-11-25T12:16:00Z',
      new Date(WINDOW.startMs + (count - 1) * 60_000).toISOString()
    ),
    lastMs: WINDOW.endMs + 60_000,
  });

  it('picks the source with the most readings instead of mixing them', () => {
    expect(
      chooseSource([settled('A', 5), settled('B', 14)], WINDOW)?.provider
    ).toBe('B');
  });

  it('waits for a source that has not uploaded through the end', () => {
    const early = { ...settled('A', 10), lastMs: WINDOW.endMs - 3 * 60_000 };
    expect(chooseSource([early], WINDOW)).toBeNull();
  });

  it('accepts readings a minute apart that stop just before the end', () => {
    // The workout ends at 12:29:59; the last minute reading is at 12:29:00.
    const window = { ...WINDOW, endMs: WINDOW.endMs + 59_000 };
    const stopped = { ...settled('A', 14), lastMs: WINDOW.endMs };
    expect(chooseSource([stopped], window)?.provider).toBe('A');
  });

  it('needs at least two readings for time in zone', () => {
    expect(chooseSource([settled('A', 1)], WINDOW)).toBeNull();
  });
});

describe('sessionWindow', () => {
  it("uses Hevy's own start and end, seconds included", () => {
    // 12:00:00 to 13:00:40 UTC; Hevy stores the entry at 13:00 Berlin time,
    // to the minute, with 61 rounded minutes.
    const window = sessionWindow(
      {
        ...session('entry-owner', 61),
        entry_time: '13:00:00',
        workout_start_time: '2026-11-25T12:00:00Z',
        workout_end_time: '2026-11-25T13:00:40Z',
      },
      'Europe/Berlin'
    );
    expect(window).toEqual({
      startMs: Date.parse('2026-11-25T12:00:00Z'),
      endMs: Date.parse('2026-11-25T13:00:40Z'),
    });
  });

  it("keeps Hevy's start seconds instead of the entry's minute", () => {
    // Started 12:00:20 UTC; the entry stores 13:00 Berlin time, to the minute.
    const window = sessionWindow(
      {
        ...session('entry-owner', 60),
        entry_time: '13:00:00',
        workout_start_time: '2026-11-25T12:00:20Z',
        workout_end_time: '2026-11-25T13:00:40Z',
      },
      'Europe/Berlin'
    );
    expect(window!.startMs).toBe(Date.parse('2026-11-25T12:00:20Z'));
    expect(window!.endMs).toBe(Date.parse('2026-11-25T13:00:40Z'));
  });

  it('covers a Hevy workout of only timed exercises', () => {
    // 5 minutes on the longest entry, 60 minutes of workout.
    const window = sessionWindow(
      {
        ...session('entry-timed', 5),
        workout_start_time: '2026-11-25T12:16:00Z',
        workout_end_time: '2026-11-25T13:16:00Z',
      },
      'Europe/Berlin'
    );
    expect(window!.endMs - window!.startMs).toBe(60 * 60_000);
  });

  it("uses Liftosaur's start and duration in seconds", () => {
    expect(
      sessionWindow(
        {
          ...session(),
          workout_date: '2026-11-25T12:16:14.000Z',
          workout_duration_seconds: '2445',
        },
        'Europe/Berlin'
      )
    ).toEqual({
      startMs: Date.parse('2026-11-25T12:16:14Z'),
      endMs: Date.parse('2026-11-25T12:16:14Z') + 2445_000,
    });
  });

  it('starts a raw duration at the entry when the raw start is missing', () => {
    const window = sessionWindow(
      { ...session('entry-owner', 0), workout_duration_seconds: '600' },
      'Europe/Berlin'
    );
    expect(window).toEqual({
      startMs: Date.parse('2026-11-25T12:16:00Z'),
      endMs: Date.parse('2026-11-25T12:26:00Z'),
    });
  });

  it('ignores raw values that are not times and falls back to the entry', () => {
    for (const raw of [
      { workout_start_time: '2026-11-25T12:16:00Z', workout_end_time: '' },
      { workout_start_time: 'soon', workout_end_time: 'later' },
      { workout_duration_seconds: 'abc' },
      { workout_duration_seconds: '-60' },
    ]) {
      const current = { ...session('entry-owner', 13), ...raw };
      expect(rawWorkoutWindow(current, 0)).toBeNull();
      const window = sessionWindow(current, 'Europe/Berlin');
      expect(window).toEqual({
        startMs: Date.parse('2026-11-25T12:16:00Z'),
        endMs: Date.parse('2026-11-25T12:29:00Z'),
      });
    }
  });

  it('has no window without any duration', () => {
    expect(
      sessionWindow(session('entry-owner', 0), 'Europe/Berlin')
    ).toBeNull();
  });
});

describe('attachHeartRateToImportedWorkouts', () => {
  it('fills a Strava activity timed only by its raw record', async () => {
    vi.mocked(getImportedSessionsWithoutHeartRate).mockResolvedValue([]);
    vi.mocked(getImportedEntriesWithoutHeartRate).mockResolvedValueOnce([
      {
        ...session('strava-entry', 28),
        entry_time: null,
        workout_date: '2026-11-25T12:16:00Z',
        workout_duration_seconds: '780',
      },
    ]);
    vi.mocked(getHealthMetricSamples).mockResolvedValue([
      bucket(
        'Google Health',
        perMinute('2026-11-25T12:00:00Z', '2026-11-25T12:40:00Z')
      ),
    ]);

    expect(
      await attachHeartRateToImportedWorkouts(
        userId,
        '2026-11-25',
        '2026-11-25',
        { nowMs: NOW }
      )
    ).toBe(1);
    expect(getImportedEntriesWithoutHeartRate).toHaveBeenCalledWith(
      userId,
      '2026-11-22',
      '2026-11-27',
      ['Strava']
    );
    const call = vi.mocked(
      exerciseEntryService.attachWatchTelemetryToExerciseEntry
    ).mock.lastCall!;
    expect(call[2]).toBe('strava-entry');
    expect(call[3]).toHaveLength(14);
    expect(call[9]).toBe('Google Health');
  });

  it('attaches the readings to the session entry under their own source', async () => {
    vi.mocked(getImportedSessionsWithoutHeartRate).mockResolvedValue([
      session(),
    ]);
    vi.mocked(getHealthMetricSamples).mockResolvedValue([
      bucket(
        'SparkyFitness Mobile',
        perMinute('2026-11-25T12:00:00Z', '2026-11-25T12:40:00Z')
      ),
    ]);

    const attached = await attachHeartRateToImportedWorkouts(
      userId,
      '2026-11-19',
      '2026-11-26',
      { nowMs: NOW }
    );

    expect(attached).toBe(1);
    // Logged and storage days can be two days apart, and a workout up to a
    // day long can end a day later still: three days back, two ahead.
    expect(getImportedSessionsWithoutHeartRate).toHaveBeenCalledWith(
      userId,
      '2026-11-16',
      '2026-11-28',
      SOURCES_WITHOUT_HEART_RATE
    );
    // The days around the workout, for readings filed under a neighbouring day.
    expect(getHealthMetricSamples).toHaveBeenCalledWith(
      userId,
      userId,
      'heart_rate',
      '2026-11-23',
      '2026-11-27'
    );
    const call = vi.mocked(
      exerciseEntryService.attachWatchTelemetryToExerciseEntry
    ).mock.calls[0]!;
    // A sync writes as the owner.
    expect(call[1]).toBe(userId);
    expect(call[2]).toBe('entry-owner');
    expect(call[3]).toHaveLength(14);
    expect(call[3]![0]).toEqual({ t: '2026-11-25T12:16:00.000Z', bpm: 115 });
    // No calories: they stay as imported.
    expect(call[4]).toBeUndefined();
    expect(call[9]).toBe('SparkyFitness Mobile');
  });

  it('writes as the delegate whose upload started it, reading as the owner', async () => {
    vi.mocked(getImportedSessionsWithoutHeartRate).mockResolvedValue([
      session(),
    ]);
    vi.mocked(getHealthMetricSamples).mockResolvedValue([
      bucket(
        'SparkyFitness Mobile',
        perMinute('2026-11-25T12:00:00Z', '2026-11-25T12:40:00Z')
      ),
    ]);

    await attachHeartRateToImportedWorkouts(
      userId,
      '2026-11-25',
      '2026-11-25',
      {
        actingUserId: 'delegate-1',
        nowMs: NOW,
      }
    );

    const write = vi.mocked(
      exerciseEntryService.attachWatchTelemetryToExerciseEntry
    ).mock.calls[0]!;
    expect(write[0]).toBe(userId);
    expect(write[1]).toBe('delegate-1');
    // Its readings must be stored as taken too, as in the owner's own pass.
    expect(write[11]).toMatchObject({ requireHeartRateSeries: true });
    const read = vi.mocked(getHealthMetricSamples).mock.calls[0]!;
    expect(read[0]).toBe(userId);
    expect(read[1]).toBe(userId);
  });

  it('looks up which tagged entries still exist, by uuid only', async () => {
    const live = '6f1c2b3a-0000-4000-8000-000000000001';
    vi.mocked(getImportedSessionsWithoutHeartRate).mockResolvedValue([
      session(),
    ]);
    vi.mocked(getHealthMetricSamples).mockResolvedValue([
      bucket('SparkyFitness Mobile', [
        ...perMinute('2026-11-25T12:00:00Z', '2026-11-25T12:40:00Z'),
        { t: '2026-11-25T12:20:30.000Z', bpm: 150, ex: live },
        { t: '2026-11-25T12:21:30.000Z', bpm: 150, ex: 'not-a-uuid' },
      ]),
    ]);
    vi.mocked(getExistingExerciseEntryIds).mockResolvedValueOnce(
      new Set([live])
    );

    await attachHeartRateToImportedWorkouts(
      userId,
      '2026-11-25',
      '2026-11-25',
      { nowMs: NOW }
    );

    expect(getExistingExerciseEntryIds).toHaveBeenCalledWith(userId, [live]);
    const readings = vi.mocked(
      exerciseEntryService.attachWatchTelemetryToExerciseEntry
    ).mock.calls[0]![3]!;
    // The live workout's reading is left out; the stray tag counts as none.
    expect(readings).toHaveLength(15);
    expect(readings.some((r) => r.t === '2026-11-25T12:20:30.000Z')).toBe(
      false
    );
  });

  it('fills a workout whose own readings are already tagged with it', async () => {
    // An earlier write stored the readings but not the average.
    const own = '6f1c2b3a-0000-4000-8000-000000000002';
    vi.mocked(getImportedSessionsWithoutHeartRate).mockResolvedValue([
      session(own),
    ]);
    vi.mocked(getHealthMetricSamples).mockResolvedValue([
      bucket('garmin', [
        ...perMinute(
          '2026-11-25T12:16:00Z',
          '2026-11-25T12:29:00Z',
          115,
          own.toUpperCase()
        ),
        // The same instant stored untagged too: counted once.
        { t: '2026-11-25T12:20:00.000Z', bpm: 115 },
      ]),
    ]);
    vi.mocked(getExistingExerciseEntryIds).mockResolvedValueOnce(
      new Set([own])
    );

    expect(
      await attachHeartRateToImportedWorkouts(
        userId,
        '2026-11-25',
        '2026-11-25',
        { nowMs: NOW }
      )
    ).toBe(1);
    expect(
      vi.mocked(exerciseEntryService.attachWatchTelemetryToExerciseEntry).mock
        .calls[0]![3]
    ).toHaveLength(14);
  });

  it('reads the storage days from the workout instants, not the logged day', async () => {
    // Logged at 00:30 on Nov 25 at UTC+14 (10:30 UTC on Nov 24); the user
    // is at UTC-12 now, where the readings were stored under Nov 23.
    vi.mocked(loadUserTimezone).mockResolvedValueOnce('Etc/GMT+12');
    vi.mocked(getImportedSessionsWithoutHeartRate).mockResolvedValue([
      {
        ...session(),
        entry_time: '00:30:00',
        record_timezone: 'Pacific/Kiritimati',
      },
    ]);
    vi.mocked(getHealthMetricSamples).mockResolvedValue([
      {
        ...bucket(
          'SparkyFitness Mobile',
          perMinute('2026-11-24T10:20:00Z', '2026-11-24T10:50:00Z')
        ),
        entry_date: '2026-11-23',
      } as HealthMetricSamples,
    ]);

    // An upload of the storage day alone still finds the workout.
    const attached = await attachHeartRateToImportedWorkouts(
      userId,
      '2026-11-23',
      '2026-11-23',
      { nowMs: NOW }
    );

    expect(getImportedSessionsWithoutHeartRate).toHaveBeenCalledWith(
      userId,
      '2026-11-20',
      '2026-11-25',
      SOURCES_WITHOUT_HEART_RATE
    );
    expect(getHealthMetricSamples).toHaveBeenCalledWith(
      userId,
      userId,
      'heart_rate',
      '2026-11-21',
      '2026-11-25'
    );
    expect(attached).toBe(1);
  });

  it('gives a reading to only one of two overlapping workouts', async () => {
    vi.mocked(getImportedSessionsWithoutHeartRate).mockResolvedValue([
      session('entry-a'),
      // Starts five minutes into the first one.
      { ...session('entry-b'), entry_time: '13:21:00' },
    ]);
    vi.mocked(getHealthMetricSamples).mockResolvedValue([
      bucket(
        'SparkyFitness Mobile',
        perMinute('2026-11-25T12:00:00Z', '2026-11-25T12:50:00Z')
      ),
    ]);

    await attachHeartRateToImportedWorkouts(
      userId,
      '2026-11-25',
      '2026-11-25',
      { nowMs: NOW }
    );

    const calls = vi.mocked(
      exerciseEntryService.attachWatchTelemetryToExerciseEntry
    ).mock.calls;
    const first = new Set(calls[0]![3]!.map((r) => r.t));
    const second = calls[1]![3]!.map((r) => r.t);
    expect(first.size).toBe(14);
    // 12:21-12:34 overlaps; the second workout keeps only 12:30-12:34.
    expect(second).toHaveLength(5);
    expect(second.some((t) => first.has(t))).toBe(false);
  });

  it.each([
    [
      'session',
      getImportedSessionsWithoutHeartRate,
      getImportedSessionsWithoutHeartRateWithClient,
    ],
    [
      'single entry',
      getImportedEntriesWithoutHeartRate,
      getImportedEntriesWithoutHeartRateWithClient,
    ],
  ])('rechecks a %s over the same days it was read', async (_, read, again) => {
    vi.mocked(getImportedSessionsWithoutHeartRate).mockResolvedValue([]);
    vi.mocked(read).mockResolvedValueOnce([session('entry-a')]);
    vi.mocked(again).mockResolvedValue([session('entry-a')]);
    vi.mocked(getHealthMetricSamples).mockResolvedValue([
      bucket(
        'SparkyFitness Mobile',
        perMinute('2026-11-25T12:00:00Z', '2026-11-25T12:50:00Z')
      ),
    ]);

    await attachHeartRateToImportedWorkouts(
      userId,
      '2026-11-25',
      '2026-11-25',
      { nowMs: NOW }
    );

    const options = vi.mocked(
      exerciseEntryService.attachWatchTelemetryToExerciseEntry
    ).mock.calls[0]![11]!;
    const client = {} as Parameters<
      NonNullable<typeof options.onlyIfConfirmed>
    >[0];
    expect(await options.onlyIfConfirmed!(client)).toBe(true);
    const [, , from, to, sources] = vi.mocked(again).mock.calls[0]!;
    expect(vi.mocked(read).mock.calls[0]).toEqual([userId, from, to, sources]);
    expect(again).toHaveBeenCalledWith(
      client,
      userId,
      from,
      to,
      sources,
      'entry-a'
    );
  });

  it('neither counts nor claims a workout that got heart rate meanwhile', async () => {
    vi.mocked(getImportedSessionsWithoutHeartRate).mockResolvedValue([
      session('entry-a'),
      // Starts five minutes into the first one.
      { ...session('entry-b'), entry_time: '13:21:00' },
    ]);
    vi.mocked(getHealthMetricSamples).mockResolvedValue([
      bucket(
        'SparkyFitness Mobile',
        perMinute('2026-11-25T12:00:00Z', '2026-11-25T12:50:00Z')
      ),
    ]);
    // Heart rate was entered by hand on the first one after the read.
    vi.mocked(exerciseEntryService.attachWatchTelemetryToExerciseEntry)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);

    const attached = await attachHeartRateToImportedWorkouts(
      userId,
      '2026-11-25',
      '2026-11-25',
      { nowMs: NOW }
    );

    expect(attached).toBe(1);
    const calls = vi.mocked(
      exerciseEntryService.attachWatchTelemetryToExerciseEntry
    ).mock.calls;
    expect(calls[0]![11]).toEqual({
      onlyIfSessionHasNoHeartRate: true,
      onlyIfConfirmed: expect.any(Function),
      requireHeartRateSeries: true,
    });
    // The overlap the first one would have taken stays with the second.
    expect(calls[1]![3]).toHaveLength(14);
  });

  it('reads a long sync a month at a time and skips days no workout needs', async () => {
    vi.mocked(getImportedSessionsWithoutHeartRate).mockResolvedValue([
      { ...session('entry-sep'), entry_date: '2026-09-15' },
      { ...session('entry-jun-1'), entry_date: '2026-06-01' },
      { ...session('entry-jun-27'), entry_date: '2026-06-27' },
      { ...session('entry-jun-28'), entry_date: '2026-06-28' },
    ]);
    vi.mocked(getHealthMetricSamples).mockResolvedValue([]);

    await attachHeartRateToImportedWorkouts(
      userId,
      '2026-01-01',
      '2026-11-25',
      { nowMs: NOW }
    );

    const ranges = vi
      .mocked(getHealthMetricSamples)
      .mock.calls.map((call) => [call[3], call[4]]);
    expect(ranges).toEqual([
      // May 30 to Jun 29 is 31 days; Jun 28's days run to Jun 30.
      ['2026-05-30', '2026-06-29'],
      ['2026-06-26', '2026-06-30'],
      // July and August hold no workout and are never read.
      ['2026-09-13', '2026-09-17'],
    ]);
  });

  it('stops before the next chunk once shutdown begins', async () => {
    vi.mocked(isShuttingDown)
      // Before taking the lock, then before each chunk.
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);
    vi.mocked(getImportedSessionsWithoutHeartRate).mockResolvedValue([
      { ...session('entry-jun'), entry_date: '2026-06-01' },
      { ...session('entry-sep'), entry_date: '2026-09-15' },
    ]);
    vi.mocked(getHealthMetricSamples).mockResolvedValue([]);

    await attachHeartRateToImportedWorkouts(
      userId,
      '2026-01-01',
      '2026-11-25',
      { nowMs: NOW }
    );

    expect(getHealthMetricSamples).toHaveBeenCalledTimes(1);
  });

  it('reads nothing for a raw record that spans more than a day', async () => {
    vi.mocked(getImportedSessionsWithoutHeartRate).mockResolvedValue([
      {
        ...session(),
        workout_start_time: '2025-01-01T12:00:00Z',
        workout_end_time: '2026-11-25T12:29:00Z',
      },
    ]);

    await attachHeartRateToImportedWorkouts(
      userId,
      '2026-11-25',
      '2026-11-25',
      { nowMs: NOW }
    );

    expect(getHealthMetricSamples).not.toHaveBeenCalled();
  });

  it("runs one user's passes one after another", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const order: string[] = [];
    vi.mocked(getImportedSessionsWithoutHeartRate).mockImplementation(
      async (_user, start) => {
        order.push(`start ${start}`);
        if (start === '2026-11-22') await gate;
        order.push(`end ${start}`);
        return [];
      }
    );

    const firstPass = attachHeartRateToImportedWorkouts(
      userId,
      '2026-11-25',
      '2026-11-25',
      { nowMs: NOW }
    );
    const secondPass = attachHeartRateToImportedWorkouts(
      userId,
      '2026-11-26',
      '2026-11-26',
      { nowMs: NOW, waitForLock: true }
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(order).toEqual(['start 2026-11-22']);
    // The waiting pass was refused the lock and gave that connection back,
    // whole, while the first pass was still running.
    expect(lockState.refusedReleases).toBeGreaterThan(0);
    expect(lockState.released.every((destroyed) => !destroyed)).toBe(true);
    release();
    await Promise.all([firstPass, secondPass]);

    expect(order).toEqual([
      'start 2026-11-22',
      'end 2026-11-22',
      'start 2026-11-23',
      'end 2026-11-23',
    ]);
    expect(lockState.held.size).toBe(0);
  });

  it('lets only two passes per instance hold a pool connection at once', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.mocked(getImportedSessionsWithoutHeartRate).mockImplementation(
      async () => {
        await gate;
        return [];
      }
    );

    const passes = ['user-a', 'user-b', 'user-c'].map((user) =>
      attachHeartRateToImportedWorkouts(user, '2026-11-25', '2026-11-25', {
        nowMs: NOW,
        waitForLock: true,
      })
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(getImportedSessionsWithoutHeartRate).toHaveBeenCalledTimes(2);
    expect(getSystemClient).toHaveBeenCalledTimes(2);

    release();
    await Promise.all(passes);
    expect(getImportedSessionsWithoutHeartRate).toHaveBeenCalledTimes(3);
    expect(lockState.held.size).toBe(0);
  });

  it('waits for a pass another instance holds the lock for', async () => {
    lockState.held.add(LOCK_KEY);
    vi.mocked(getImportedSessionsWithoutHeartRate).mockResolvedValue([]);

    const pass = attachHeartRateToImportedWorkouts(
      userId,
      '2026-11-25',
      '2026-11-25',
      { nowMs: NOW, waitForLock: true }
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(getImportedSessionsWithoutHeartRate).not.toHaveBeenCalled();

    lockState.held.delete(LOCK_KEY);
    await pass;
    expect(getImportedSessionsWithoutHeartRate).toHaveBeenCalledTimes(1);
    expect(lockState.held.size).toBe(0);
  });

  it('stops waiting for the lock once shutdown begins', async () => {
    lockState.held.add(LOCK_KEY);
    vi.mocked(isShuttingDown).mockReturnValueOnce(true);

    await expect(
      attachHeartRateToImportedWorkouts(userId, '2026-11-25', '2026-11-25', {
        nowMs: NOW,
        waitForLock: true,
      })
    ).resolves.toBe(0);
    expect(getImportedSessionsWithoutHeartRate).not.toHaveBeenCalled();
  });

  it('returns at once when another pass holds the lock and fills the days in the background', async () => {
    lockState.held.add(LOCK_KEY);
    vi.mocked(getImportedSessionsWithoutHeartRate).mockResolvedValue([]);

    await expect(
      attachHeartRateToImportedWorkouts(userId, '2026-11-25', '2026-11-25', {
        nowMs: NOW,
      })
    ).resolves.toBe(0);
    expect(getImportedSessionsWithoutHeartRate).not.toHaveBeenCalled();
    // The refused connection went back to the pool whole.
    expect(lockState.released.every((destroyed) => !destroyed)).toBe(true);
    expect(backgroundWork).toHaveLength(1);

    // The background pass waits for the lock, then covers the same days.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(getImportedSessionsWithoutHeartRate).not.toHaveBeenCalled();
    lockState.held.delete(LOCK_KEY);
    await Promise.all(backgroundWork);
    expect(getImportedSessionsWithoutHeartRate).toHaveBeenCalledTimes(1);
    expect(getImportedSessionsWithoutHeartRate).toHaveBeenCalledWith(
      userId,
      '2026-11-22',
      '2026-11-27',
      expect.anything()
    );
    // Only one retry, however long it waited.
    expect(backgroundWork).toHaveLength(1);
    expect(lockState.held.size).toBe(0);
  });

  it('starts no background pass once shutdown begins', async () => {
    lockState.held.add(LOCK_KEY);
    vi.mocked(isShuttingDown)
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);

    await expect(
      attachHeartRateToImportedWorkouts(userId, '2026-11-25', '2026-11-25', {
        nowMs: NOW,
      })
    ).resolves.toBe(0);
    expect(backgroundWork).toHaveLength(0);
  });

  it('returns at once when both slots are taken and fills the days in the background', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.mocked(getImportedSessionsWithoutHeartRate).mockImplementation(
      async () => {
        await gate;
        return [];
      }
    );
    const running = ['user-a', 'user-b'].map((user) =>
      attachHeartRateToImportedWorkouts(user, '2026-11-25', '2026-11-25', {
        nowMs: NOW,
      })
    );
    await new Promise((resolve) => setTimeout(resolve, 20));

    await expect(
      attachHeartRateToImportedWorkouts('user-c', '2026-11-25', '2026-11-25', {
        nowMs: NOW,
      })
    ).resolves.toBe(0);
    expect(getSystemClient).toHaveBeenCalledTimes(2);
    expect(backgroundWork).toHaveLength(1);

    release();
    await Promise.all([...running, ...backgroundWork]);
    expect(getImportedSessionsWithoutHeartRate).toHaveBeenCalledWith(
      'user-c',
      '2026-11-22',
      '2026-11-27',
      expect.anything()
    );
    expect(lockState.held.size).toBe(0);
  });

  it('closes the lock connection when the unlock does not go through', async () => {
    lockState.unlockFails = true;
    vi.mocked(getImportedSessionsWithoutHeartRate).mockResolvedValue([]);

    await attachHeartRateToImportedWorkouts(
      userId,
      '2026-11-25',
      '2026-11-25',
      { nowMs: NOW }
    );

    // Back in the pool, the connection would keep the lock.
    expect(lockState.released).toEqual([true]);
  });

  it('never throws when no connection for the lock can be had', async () => {
    vi.mocked(getSystemClient).mockRejectedValueOnce(new Error('pool closed'));

    await expect(
      attachHeartRateToImportedWorkouts(userId, '2026-11-25', '2026-11-25', {
        nowMs: NOW,
      })
    ).resolves.toBe(0);
    expect(log).toHaveBeenCalledWith(
      'warn',
      expect.stringContaining('pool closed')
    );
  });

  it('leaves a workout that has not ended yet for a later pass', async () => {
    vi.mocked(getImportedSessionsWithoutHeartRate).mockResolvedValue([
      session(),
    ]);

    const attached = await attachHeartRateToImportedWorkouts(
      userId,
      '2026-11-25',
      '2026-11-25',
      { nowMs: Date.parse('2026-11-25T12:20:00Z') }
    );

    expect(attached).toBe(0);
    expect(getHealthMetricSamples).not.toHaveBeenCalled();
  });

  it('attaches nothing without readings and reads no samples without sessions', async () => {
    vi.mocked(getImportedSessionsWithoutHeartRate).mockResolvedValue([]);
    expect(
      await attachHeartRateToImportedWorkouts(
        userId,
        '2026-11-25',
        '2026-11-25',
        { nowMs: NOW }
      )
    ).toBe(0);
    expect(getHealthMetricSamples).not.toHaveBeenCalled();

    vi.mocked(getImportedSessionsWithoutHeartRate).mockResolvedValue([
      session(),
    ]);
    vi.mocked(getHealthMetricSamples).mockResolvedValue([]);
    expect(
      await attachHeartRateToImportedWorkouts(
        userId,
        '2026-11-25',
        '2026-11-25',
        { nowMs: NOW }
      )
    ).toBe(0);
    expect(
      exerciseEntryService.attachWatchTelemetryToExerciseEntry
    ).not.toHaveBeenCalled();
  });

  it('never throws, so it cannot fail the sync or upload that called it', async () => {
    vi.mocked(getImportedSessionsWithoutHeartRate).mockRejectedValue(
      new Error('db down')
    );

    await expect(
      attachHeartRateToImportedWorkouts(userId, '2026-11-25', '2026-11-25', {
        nowMs: NOW,
      })
    ).resolves.toBe(0);
    expect(log).toHaveBeenCalledWith(
      'warn',
      expect.stringContaining('db down')
    );
  });

  it('keeps going when one workout cannot be attached', async () => {
    vi.mocked(getImportedSessionsWithoutHeartRate).mockResolvedValue([
      session('entry-a'),
      { ...session('entry-b'), entry_time: '15:00:00', duration_minutes: 10 },
    ]);
    vi.mocked(getHealthMetricSamples).mockResolvedValue([
      bucket(
        'SparkyFitness Mobile',
        perMinute('2026-11-25T12:00:00Z', '2026-11-25T14:30:00Z')
      ),
    ]);
    vi.mocked(exerciseEntryService.attachWatchTelemetryToExerciseEntry)
      .mockRejectedValueOnce(new Error('gone'))
      .mockResolvedValueOnce(true);

    expect(
      await attachHeartRateToImportedWorkouts(
        userId,
        '2026-11-25',
        '2026-11-25',
        { nowMs: NOW }
      )
    ).toBe(1);
  });
});
