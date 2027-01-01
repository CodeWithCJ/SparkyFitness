import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getClient } from '../db/poolManager.js';
import {
  upsertSamplesByDay,
  type FlatHealthSample,
} from '../services/healthMetricSampleWriter.js';

vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(),
}));

const DAY = '2026-08-04';

/** `time` is HH:MM:SS on the fixed test day. */
const at = (time: string): string => `${DAY}T${time}.000Z`;

interface StoredSample {
  t: string;
  bpm?: number;
  ex?: string;
  sl?: string;
  site?: string;
  source_id?: string;
  celsius?: number;
  checkin_only?: true;
}

const incoming = (time: string, bpm: number): FlatHealthSample => ({
  entry_date: DAY,
  timestamp: new Date(at(time)),
  bpm,
});

describe('upsertSamplesByDay', () => {
  const mockQuery = vi.fn();
  const mockClient = { query: mockQuery, release: vi.fn() };

  /** What the mocked `SELECT ... FOR UPDATE` reports as already stored. */
  let stored: StoredSample[] | null;
  /** Exercise entry ids the transaction finds (lowercase, as Postgres returns). */
  let liveEntries: string[];

  beforeEach(() => {
    vi.clearAllMocks();
    stored = null;
    liveEntries = [];
    (getClient as ReturnType<typeof vi.fn>).mockResolvedValue(mockClient);
    mockQuery.mockImplementation((sql: string) => {
      if (sql.includes('FOR UPDATE')) {
        return Promise.resolve({
          rows: stored
            ? [
                {
                  id: 'hms-1',
                  user_id: 'user-1',
                  metric: 'heart_rate',
                  entry_date: DAY,
                  source_provider: 'HealthKit',
                  device_name: 'Watch',
                  samples: stored,
                },
              ]
            : [],
        });
      }
      if (sql.includes('FROM exercise_entries')) {
        return Promise.resolve({
          rows: liveEntries.map((id) => ({ id })),
        });
      }
      return Promise.resolve({ rows: [] });
    });
  });

  const entryLookups = () =>
    mockQuery.mock.calls.filter((call) =>
      String(call[0]).includes('FROM exercise_entries')
    );

  const wasReadForUpdate = (): boolean =>
    mockQuery.mock.calls.some((call) => String(call[0]).includes('FOR UPDATE'));

  /** The `samples` array as it was handed to the upsert statement. */
  function writtenSamples(): StoredSample[] {
    const upsert = mockQuery.mock.calls.find((call) =>
      String(call[0]).includes('INSERT INTO health_metric_samples')
    );
    if (!upsert) throw new Error('no upsert was issued');
    return JSON.parse(String(upsert[1][5])) as StoredSample[];
  }

  it('keeps stored samples outside the window and replaces those inside it', async () => {
    // One row holds the whole day, so a 60-second workout write must leave the
    // morning and afternoon readings alone. The window is inclusive at both
    // ends: the stored samples sitting exactly on startMs and endMs must be
    // replaced, not kept.
    stored = [
      { t: at('08:00:00'), bpm: 60 },
      { t: at('09:00:00'), bpm: 200 },
      { t: at('09:00:30'), bpm: 200 },
      { t: at('09:01:00'), bpm: 200 },
      { t: at('12:00:00'), bpm: 70 },
    ];

    const written = await upsertSamplesByDay(
      'user-1',
      'user-1',
      'heart_rate',
      'HealthKit',
      [incoming('09:00:00', 105), incoming('09:01:00', 130)],
      {
        mode: 'merge',
        window: {
          startMs: Date.parse(at('09:00:00')),
          endMs: Date.parse(at('09:01:00')),
        },
      }
    );

    expect(written).toBe(1);
    expect(writtenSamples()).toEqual([
      { t: at('08:00:00'), bpm: 60 },
      { t: at('09:00:00'), bpm: 105 },
      { t: at('09:01:00'), bpm: 130 },
      { t: at('12:00:00'), bpm: 70 },
    ]);
  });

  it("keeps check-in-only readings when a workout's series is stored over them", async () => {
    stored = [
      { t: at('09:00:00'), bpm: 100 },
      { t: at('09:00:30'), bpm: 180, checkin_only: true },
      { t: at('09:01:00'), bpm: 180, checkin_only: true },
    ];

    await upsertSamplesByDay(
      'user-1',
      'user-1',
      'heart_rate',
      'xiaomi',
      [
        { ...incoming('09:00:00', 105), ex: 'workout-1' },
        { ...incoming('09:01:00', 130), ex: 'workout-1' },
      ],
      {
        mode: 'merge',
        window: {
          startMs: Date.parse(at('09:00:00')),
          endMs: Date.parse(at('09:01:00')),
        },
        ex: 'workout-1',
      }
    );

    expect(writtenSamples()).toEqual([
      { t: at('09:00:00'), bpm: 105, ex: 'workout-1' },
      { t: at('09:00:30'), bpm: 180, checkin_only: true },
      { t: at('09:01:00'), bpm: 130, ex: 'workout-1' },
    ]);
  });

  it("keeps another site's samples inside the window and replaces its own", async () => {
    // Fields are checked against the metric's schema, so this uses celsius.
    // Wrist and body temperature share the provider's day row. Syncing only the
    // wrist must not delete the body readings in the same span; a stored sample
    // with no site predates the field and is replaced.
    stored = [
      { t: at('06:00:00'), celsius: 34, site: 'wrist' },
      { t: at('06:30:00'), celsius: 36, site: 'body' },
      { t: at('06:45:00'), celsius: 33 },
    ];

    await upsertSamplesByDay(
      'user-1',
      'user-1',
      'skin_temperature',
      'healthkit',
      [
        {
          entry_date: DAY,
          timestamp: new Date(at('06:15:00')),
          celsius: 35,
          site: 'wrist',
        },
      ],
      {
        mode: 'merge',
        window: {
          startMs: Date.parse(at('06:00:00')),
          endMs: Date.parse(at('07:00:00')),
        },
        site: 'wrist',
      }
    );

    expect(writtenSamples()).toEqual([
      { t: at('06:15:00'), celsius: 35, site: 'wrist' },
      { t: at('06:30:00'), celsius: 36, site: 'body' },
    ]);
  });

  it('a write with no site replaces only untagged samples', async () => {
    // An older app sends skin temperature without a site; it must not delete
    // the wrist and body readings a newer one stored in the same span.
    stored = [
      { t: at('06:00:00'), celsius: 34, site: 'wrist' },
      { t: at('06:30:00'), celsius: 36, site: 'body' },
      { t: at('06:45:00'), celsius: 33 },
    ];

    await upsertSamplesByDay(
      'user-1',
      'user-1',
      'skin_temperature',
      'healthkit',
      [
        {
          entry_date: DAY,
          timestamp: new Date(at('06:15:00')),
          celsius: 35,
        },
      ],
      {
        mode: 'merge',
        window: {
          startMs: Date.parse(at('06:00:00')),
          endMs: Date.parse(at('07:00:00')),
        },
      }
    );

    expect(writtenSamples()).toEqual([
      { t: at('06:00:00'), celsius: 34, site: 'wrist' },
      { t: at('06:15:00'), celsius: 35 },
      { t: at('06:30:00'), celsius: 36, site: 'body' },
    ]);
  });

  it("keeps another entry's samples that sit inside the window", async () => {
    stored = [
      { t: at('08:00:00'), bpm: 60 },
      { t: at('09:00:30'), bpm: 180, ex: 'other-entry' },
      { t: at('09:00:30'), bpm: 140, ex: 'this-entry' },
      { t: at('12:00:00'), bpm: 70 },
    ];

    await upsertSamplesByDay(
      'user-1',
      'user-1',
      'heart_rate',
      'SparkyFitness Watch',
      [
        {
          entry_date: DAY,
          timestamp: new Date(at('09:00:00')),
          ex: 'this-entry',
          bpm: 105,
        },
      ],
      {
        mode: 'merge',
        window: {
          startMs: Date.parse(at('09:00:00')),
          endMs: Date.parse(at('09:01:00')),
        },
        ex: 'this-entry',
      }
    );

    expect(writtenSamples()).toEqual([
      { t: at('08:00:00'), bpm: 60 },
      { t: at('09:00:00'), bpm: 105, ex: 'this-entry' },
      { t: at('09:00:30'), bpm: 180, ex: 'other-entry' },
      { t: at('12:00:00'), bpm: 70 },
    ]);
  });

  it('replaces samples of a deleted entry inside the window, keeping a live one', async () => {
    const live = '11111111-1111-4111-8111-111111111111';
    const deleted = '22222222-2222-4222-8222-222222222222';
    const current = '33333333-3333-4333-8333-333333333333';
    stored = [
      { t: at('09:00:10'), bpm: 120, ex: deleted },
      { t: at('09:00:20'), bpm: 180, ex: live },
      { t: at('10:00:00'), bpm: 90, ex: deleted },
    ];
    liveEntries = [live];

    await upsertSamplesByDay(
      'user-1',
      'user-1',
      'heart_rate',
      'SparkyFitness Mobile',
      [
        {
          entry_date: DAY,
          timestamp: new Date(at('09:00:10')),
          ex: current,
          bpm: 120,
        },
      ],
      {
        mode: 'merge',
        window: {
          startMs: Date.parse(at('09:00:00')),
          endMs: Date.parse(at('09:01:00')),
        },
        ex: current,
      }
    );

    // Only the in-window tags were looked up, in the write's transaction.
    expect(entryLookups()).toHaveLength(1);
    expect(entryLookups()[0]![1]).toEqual(['user-1', [deleted, live]]);
    expect(writtenSamples()).toEqual([
      { t: at('09:00:10'), bpm: 120, ex: current },
      { t: at('09:00:20'), bpm: 180, ex: live },
      // Outside the window: left alone.
      { t: at('10:00:00'), bpm: 90, ex: deleted },
    ]);
  });

  it('keeps samples of a live entry tagged in uppercase', async () => {
    const live = 'AAAAAAAA-1111-4111-8111-111111111111';
    const current = '33333333-3333-4333-8333-333333333333';
    stored = [{ t: at('09:00:20'), bpm: 180, ex: live }];
    // The database returns the id in lowercase.
    liveEntries = [live.toLowerCase()];

    await upsertSamplesByDay(
      'user-1',
      'user-1',
      'heart_rate',
      'SparkyFitness Mobile',
      [
        {
          entry_date: DAY,
          timestamp: new Date(at('09:00:10')),
          ex: current,
          bpm: 120,
        },
      ],
      {
        mode: 'merge',
        window: {
          startMs: Date.parse(at('09:00:00')),
          endMs: Date.parse(at('09:01:00')),
        },
        ex: current,
      }
    );

    expect(entryLookups()[0]![1]).toEqual(['user-1', [live.toLowerCase()]]);
    expect(writtenSamples()).toEqual([
      { t: at('09:00:10'), bpm: 120, ex: current },
      { t: at('09:00:20'), bpm: 180, ex: live },
    ]);
  });

  it("keeps every tagged sample in a delegate's write", async () => {
    const deleted = '22222222-2222-4222-8222-222222222222';
    const current = '33333333-3333-4333-8333-333333333333';
    stored = [{ t: at('09:00:20'), bpm: 120, ex: deleted }];

    await upsertSamplesByDay(
      'user-1',
      'delegate-1',
      'heart_rate',
      'SparkyFitness Mobile',
      [
        {
          entry_date: DAY,
          timestamp: new Date(at('09:00:10')),
          ex: current,
          bpm: 120,
        },
      ],
      {
        mode: 'merge',
        window: {
          startMs: Date.parse(at('09:00:00')),
          endMs: Date.parse(at('09:01:00')),
        },
        ex: current,
      }
    );

    // Its RLS view cannot prove the entry is gone, so nothing is looked up.
    expect(entryLookups()).toHaveLength(0);
    expect(writtenSamples()).toEqual([
      { t: at('09:00:10'), bpm: 120, ex: current },
      { t: at('09:00:20'), bpm: 120, ex: deleted },
    ]);
  });

  it('is purely additive when merging without a window', async () => {
    stored = [{ t: at('08:00:00'), bpm: 60 }];

    await upsertSamplesByDay(
      'user-1',
      'user-1',
      'heart_rate',
      'HealthKit',
      [incoming('09:00:00', 105)],
      { mode: 'merge' }
    );

    expect(writtenSamples()).toEqual([
      { t: at('08:00:00'), bpm: 60 },
      { t: at('09:00:00'), bpm: 105 },
    ]);
  });

  it('overwrites the whole day in replace mode', async () => {
    stored = [{ t: at('08:00:00'), bpm: 60 }];

    await upsertSamplesByDay('user-1', 'user-1', 'heart_rate', 'garmin', [
      incoming('09:00:00', 105),
    ]);

    expect(wasReadForUpdate()).toBe(false);
    expect(writtenSamples()).toEqual([{ t: at('09:00:00'), bpm: 105 }]);
  });

  it("keeps an imported workout's samples when a replace refreshes the day", async () => {
    const imported = '6f1c2b3a-0000-4000-8000-00000000000a';
    const other = '6f1c2b3a-0000-4000-8000-00000000000b';
    liveEntries = [imported];
    stored = [
      { t: at('08:00:00'), bpm: 60 },
      { t: at('09:00:00'), bpm: 120, ex: imported.toUpperCase() },
      { t: at('10:00:00'), bpm: 90, ex: other },
    ];

    await upsertSamplesByDay(
      'user-1',
      'user-1',
      'heart_rate',
      'garmin',
      [
        incoming('08:00:00', 61),
        { ...incoming('09:00:00', 120), ex: other },
        incoming('10:00:00', 91),
      ],
      { keepTagsOfSources: ['Strava'] }
    );

    expect(entryLookups()[0]![1]).toEqual([
      'user-1',
      [imported, other],
      ['Strava'],
    ]);
    expect(writtenSamples()).toEqual([
      { t: at('08:00:00'), bpm: 61 },
      { t: at('09:00:00'), bpm: 120, ex: imported.toUpperCase() },
      { t: at('10:00:00'), bpm: 91 },
    ]);
  });

  describe('keepLinked', () => {
    it('keeps workout and sleep samples inside the window in merge mode', async () => {
      stored = [
        { t: at('08:00:00'), bpm: 60 },
        { t: at('09:00:20'), bpm: 150, ex: 'workout-1' },
        { t: at('09:00:30'), bpm: 90 },
        { t: at('09:00:40'), bpm: 55, sl: 'night-1' },
        { t: at('12:00:00'), bpm: 70 },
      ];

      await upsertSamplesByDay(
        'user-1',
        'user-1',
        'heart_rate',
        'xiaomi',
        [incoming('09:00:00', 58), incoming('09:01:00', 59)],
        {
          mode: 'merge',
          window: {
            startMs: Date.parse(at('09:00:00')),
            endMs: Date.parse(at('09:01:00')),
          },
          keepLinked: true,
        }
      );

      expect(writtenSamples()).toEqual([
        { t: at('08:00:00'), bpm: 60 },
        { t: at('09:00:00'), bpm: 58 },
        { t: at('09:00:20'), bpm: 150, ex: 'workout-1' },
        { t: at('09:00:40'), bpm: 55, sl: 'night-1' },
        { t: at('09:01:00'), bpm: 59 },
        { t: at('12:00:00'), bpm: 70 },
      ]);
    });

    it('keeps workout and sleep samples of the day in replace mode', async () => {
      stored = [
        { t: at('08:00:00'), bpm: 60 },
        { t: at('09:00:20'), bpm: 150, ex: 'workout-1' },
        { t: at('23:30:00'), bpm: 52, sl: 'night-1' },
      ];

      await upsertSamplesByDay(
        'user-1',
        'user-1',
        'heart_rate',
        'xiaomi',
        [incoming('10:00:00', 72)],
        { mode: 'replace', keepLinked: true }
      );

      expect(wasReadForUpdate()).toBe(true);
      expect(writtenSamples()).toEqual([
        { t: at('09:00:20'), bpm: 150, ex: 'workout-1' },
        { t: at('10:00:00'), bpm: 72 },
        { t: at('23:30:00'), bpm: 52, sl: 'night-1' },
      ]);
    });

    it('skips incoming samples at the instants of kept linked samples', async () => {
      // A workout's copy of the readings shares the all-day source, so the
      // all-day re-sync must not add a second, unlinked copy of each one.
      stored = [
        { t: at('09:00:00'), bpm: 140, ex: 'workout-1' },
        { t: at('09:00:10'), bpm: 145, ex: 'workout-1' },
        { t: at('08:00:00'), bpm: 61 },
      ];

      await upsertSamplesByDay(
        'user-1',
        'user-1',
        'heart_rate',
        'Google Health',
        [
          incoming('08:00:00', 62),
          incoming('09:00:00', 140),
          incoming('09:00:10', 145),
          incoming('09:00:20', 130),
        ],
        {
          mode: 'merge',
          window: {
            startMs: Date.parse(at('00:00:00')),
            endMs: Date.parse(at('23:59:59')),
          },
          keepLinked: true,
          skipLinkedDuplicates: true,
        }
      );

      expect(writtenSamples()).toEqual([
        { t: at('08:00:00'), bpm: 62 },
        { t: at('09:00:00'), bpm: 140, ex: 'workout-1' },
        { t: at('09:00:10'), bpm: 145, ex: 'workout-1' },
        { t: at('09:00:20'), bpm: 130 },
      ]);
    });

    it('keeps incoming duplicates of linked samples without skipLinkedDuplicates', async () => {
      stored = [{ t: at('09:00:00'), bpm: 140, ex: 'workout-1' }];

      await upsertSamplesByDay(
        'user-1',
        'user-1',
        'heart_rate',
        'Google Health',
        [incoming('09:00:00', 140)],
        {
          mode: 'merge',
          window: {
            startMs: Date.parse(at('00:00:00')),
            endMs: Date.parse(at('23:59:59')),
          },
          keepLinked: true,
        }
      );

      expect(writtenSamples()).toEqual([
        { t: at('09:00:00'), bpm: 140, ex: 'workout-1' },
        { t: at('09:00:00'), bpm: 140 },
      ]);
    });
  });

  it('acquires multi-day merge locks in chronological order regardless of input order', async () => {
    // A multi-day workout (or a batch straddling midnight) can hand
    // upsertSamplesByDay its later day's samples before its earlier day's.
    // Two concurrent merges covering the same days in opposite orders would
    // deadlock if each acquired its locks in encounter order — Postgres
    // aborts one transaction outright since there is no retry here — so the
    // lock order must be independent of input order.
    const day1 = '2026-08-03';
    const day2 = '2026-08-04';
    const laterDayFirst: FlatHealthSample[] = [
      {
        entry_date: day2,
        timestamp: new Date(`${day2}T09:00:00.000Z`),
        bpm: 100,
      },
      {
        entry_date: day1,
        timestamp: new Date(`${day1}T09:00:00.000Z`),
        bpm: 90,
      },
    ];

    await upsertSamplesByDay(
      'user-1',
      'user-1',
      'heart_rate',
      'HealthKit',
      laterDayFirst,
      { mode: 'merge' }
    );

    const lockCalls = mockQuery.mock.calls.filter((call) =>
      String(call[0]).includes('pg_advisory_xact_lock')
    );
    const lockedDays = lockCalls.map((call) => {
      const key = String((call[1] as unknown[])[0]);
      return key.split(':')[2]; // `${userId}:${metric}:${entry_date}:${sourceProvider}`
    });
    expect(lockedDays).toEqual([day1, day2]);
  });

  describe('listed days without incoming samples', () => {
    const day1 = '2026-08-03';
    const day2 = '2026-08-04';
    /** Rows the mocked `SELECT ... FOR UPDATE` reports, by entry_date. */
    let storedByDay: Record<string, StoredSample[]>;

    beforeEach(() => {
      storedByDay = {};
      mockQuery.mockImplementation((sql: string, params?: unknown[]) => {
        if (sql.includes('FOR UPDATE')) {
          const day = String(params?.[2]);
          const samples = storedByDay[day];
          return Promise.resolve({
            rows: samples
              ? [
                  {
                    id: `hms-${day}`,
                    user_id: 'user-1',
                    metric: 'heart_rate',
                    entry_date: day,
                    source_provider: 'xiaomi',
                    device_name: null,
                    samples,
                  },
                ]
              : [],
          });
        }
        return Promise.resolve({ rows: [] });
      });
    });

    /** entry_date -> samples of every upsert that was issued. */
    function writtenByDay(): Record<string, StoredSample[]> {
      const out: Record<string, StoredSample[]> = {};
      for (const call of mockQuery.mock.calls) {
        if (!String(call[0]).includes('INSERT INTO health_metric_samples')) {
          continue;
        }
        const params = call[1] as unknown[];
        out[String(params[2])] = JSON.parse(
          String(params[5])
        ) as StoredSample[];
      }
      return out;
    }

    const window = {
      startMs: Date.parse(`${day1}T00:00:00.000Z`),
      endMs: Date.parse(`${day2}T23:59:59.000Z`),
    };

    it('clears the window on a listed day the resend no longer covers', async () => {
      // A first write stored readings on both days; the resend of the same
      // window only carries day 1, so day 2's old readings must go too.
      storedByDay[day1] = [{ t: `${day1}T09:00:00.000Z`, bpm: 60 }];
      storedByDay[day2] = [{ t: `${day2}T09:00:00.000Z`, bpm: 61 }];

      const written = await upsertSamplesByDay(
        'user-1',
        'user-1',
        'heart_rate',
        'xiaomi',
        [
          {
            entry_date: day1,
            timestamp: new Date(`${day1}T10:00:00.000Z`),
            bpm: 70,
          },
        ],
        { mode: 'merge', window, days: [day1, day2] }
      );

      expect(written).toBe(2);
      expect(writtenByDay()).toEqual({
        [day1]: [{ t: `${day1}T10:00:00.000Z`, bpm: 70 }],
        [day2]: [],
      });
    });

    it('clears every listed day when the resend carries no samples at all', async () => {
      // The client read the window and found nothing left, for example after
      // the readings were deleted on the device.
      storedByDay[day1] = [{ t: `${day1}T09:00:00.000Z`, bpm: 60 }];
      storedByDay[day2] = [{ t: `${day2}T09:00:00.000Z`, bpm: 61 }];

      const written = await upsertSamplesByDay(
        'user-1',
        'user-1',
        'heart_rate',
        'xiaomi',
        [],
        { mode: 'merge', window, days: [day1, day2] }
      );

      expect(written).toBe(2);
      expect(writtenByDay()).toEqual({ [day1]: [], [day2]: [] });
    });

    it('does not create a row for a listed day with nothing stored', async () => {
      const written = await upsertSamplesByDay(
        'user-1',
        'user-1',
        'heart_rate',
        'xiaomi',
        [
          {
            entry_date: day1,
            timestamp: new Date(`${day1}T10:00:00.000Z`),
            bpm: 70,
          },
        ],
        { mode: 'merge', window, days: [day1, day2] }
      );

      expect(written).toBe(1);
      expect(Object.keys(writtenByDay())).toEqual([day1]);
    });

    it('keeps only linked samples on a listed day the resend no longer covers', async () => {
      storedByDay[day2] = [
        { t: `${day2}T09:00:00.000Z`, bpm: 61 },
        { t: `${day2}T18:00:00.000Z`, bpm: 140, ex: 'workout-1' },
      ];

      await upsertSamplesByDay(
        'user-1',
        'user-1',
        'heart_rate',
        'xiaomi',
        [
          {
            entry_date: day1,
            timestamp: new Date(`${day1}T10:00:00.000Z`),
            bpm: 70,
          },
        ],
        { mode: 'merge', window, days: [day1, day2], keepLinked: true }
      );

      expect(writtenByDay()[day2]).toEqual([
        { t: `${day2}T18:00:00.000Z`, bpm: 140, ex: 'workout-1' },
      ]);
    });

    it('ignores listed days in replace mode', async () => {
      storedByDay[day2] = [{ t: `${day2}T09:00:00.000Z`, bpm: 61 }];

      await upsertSamplesByDay(
        'user-1',
        'user-1',
        'heart_rate',
        'garmin',
        [
          {
            entry_date: day1,
            timestamp: new Date(`${day1}T10:00:00.000Z`),
            bpm: 70,
          },
        ],
        { mode: 'replace', days: [day1, day2] }
      );

      expect(Object.keys(writtenByDay())).toEqual([day1]);
    });

    it('reconciles replaceByDay timestamps for the matching site on same and adjacent days without applying window to untouched readings', async () => {
      const replaceDay1 = '2026-12-29';
      const replaceDay2 = '2026-12-30';
      storedByDay[replaceDay1] = [
        // Independent valid reading on day1 — must survive even if window spans it
        { t: `${replaceDay1}T06:00:00.000Z`, celsius: 34.1, site: 'wrist' },
        // Stale unclipped reading on day1 — must be removed
        { t: `${replaceDay1}T23:00:00.000Z`, celsius: 35.0, site: 'wrist' },
        // Different site at the exact same timestamp — must survive
        { t: `${replaceDay1}T23:00:00.000Z`, celsius: 32.8, site: 'finger' },
      ];
      storedByDay[replaceDay2] = [
        // Stale unclipped reading on day2 outside incoming window — must be removed
        { t: `${replaceDay2}T07:30:00.000Z`, celsius: 35.2, site: 'wrist' },
        // Independent reading on day2 — must survive
        { t: `${replaceDay2}T07:00:00.000Z`, celsius: 34.4, site: 'wrist' },
      ];

      const written = await upsertSamplesByDay(
        'user-1',
        'user-1',
        'skin_temperature',
        'health_connect',
        [
          {
            entry_date: replaceDay2,
            timestamp: new Date(`${replaceDay2}T06:00:00.000Z`),
            celsius: 34.0,
            site: 'wrist',
          },
        ],
        {
          mode: 'merge',
          window: {
            startMs: Date.parse('2026-12-28T06:00:00.000Z'),
            endMs: Date.parse(`${replaceDay2}T06:00:00.000Z`),
          },
          site: 'wrist',
          replaceByDay: new Map([
            [
              replaceDay1,
              new Set([Date.parse(`${replaceDay1}T23:00:00.000Z`)]),
            ],
            [
              replaceDay2,
              new Set([Date.parse(`${replaceDay2}T07:30:00.000Z`)]),
            ],
            ['2026-12-27', new Set([Date.parse('2026-12-27T23:00:00.000Z')])],
          ]),
        }
      );

      // 2026-12-27 had no existing row, so only day1 and day2 are written
      expect(written).toBe(2);
      expect(writtenByDay()).toEqual({
        [replaceDay1]: [
          { t: `${replaceDay1}T06:00:00.000Z`, celsius: 34.1, site: 'wrist' },
          { t: `${replaceDay1}T23:00:00.000Z`, celsius: 32.8, site: 'finger' },
        ],
        [replaceDay2]: [
          { t: `${replaceDay2}T06:00:00.000Z`, celsius: 34.0, site: 'wrist' },
          { t: `${replaceDay2}T07:00:00.000Z`, celsius: 34.4, site: 'wrist' },
        ],
      });
    });

    it('reconciles previous clipped samples by source_id when a sleep cluster expands and supports deletion-only cleanup', async () => {
      const expandDay = '2026-12-29';
      storedByDay[expandDay] = [
        // Earlier clipped sample from block 1 (00:00-04:00) for hc-temp-1
        {
          t: `${expandDay}T04:00:00.000Z`,
          celsius: 34.1,
          site: 'wrist',
          source_id: 'hc-temp-1',
        },
        // Different site carrying the same source_id — merge must preserve it
        {
          t: `${expandDay}T04:00:00.000Z`,
          celsius: 32.7,
          site: 'finger',
          source_id: 'hc-temp-1',
        },
        // Independent record that must stay untouched
        {
          t: `${expandDay}T03:00:00.000Z`,
          celsius: 33.9,
          site: 'wrist',
          source_id: 'hc-other',
        },
      ];

      // Sleep block 2 arrives (05:00-07:00), shifting hc-temp-1 to 07:00 while
      // raw replaced_timestamp still points to 18:00.
      await upsertSamplesByDay(
        'user-1',
        'user-1',
        'skin_temperature',
        'health_connect',
        [
          {
            entry_date: expandDay,
            timestamp: new Date(`${expandDay}T07:00:00.000Z`),
            celsius: 34.3,
            site: 'wrist',
            source_id: 'hc-temp-1',
          },
        ],
        {
          mode: 'merge',
          window: {
            startMs: Date.parse(`${expandDay}T07:00:00.000Z`),
            endMs: Date.parse(`${expandDay}T07:00:00.000Z`),
          },
          site: 'wrist',
          replaceByDay: new Map([
            [expandDay, new Set([Date.parse(`${expandDay}T18:00:00.000Z`)])],
          ]),
          replaceSourceIdsByDay: new Map([[expandDay, new Set(['hc-temp-1'])]]),
        }
      );

      expect(writtenByDay()[expandDay]).toEqual([
        {
          t: `${expandDay}T03:00:00.000Z`,
          celsius: 33.9,
          site: 'wrist',
          source_id: 'hc-other',
        },
        {
          t: `${expandDay}T04:00:00.000Z`,
          celsius: 32.7,
          site: 'finger',
          source_id: 'hc-temp-1',
        },
        {
          t: `${expandDay}T07:00:00.000Z`,
          celsius: 34.3,
          site: 'wrist',
          source_id: 'hc-temp-1',
        },
      ]);

      // Deletion-only reconciliation (flatSamples = []) removes only wrist hc-temp-1
      storedByDay[expandDay] = writtenByDay()[expandDay];
      await upsertSamplesByDay(
        'user-1',
        'user-1',
        'skin_temperature',
        'health_connect',
        [],
        {
          mode: 'merge',
          site: 'wrist',
          replaceByDay: new Map([
            [expandDay, new Set([Date.parse(`${expandDay}T18:00:00.000Z`)])],
          ]),
          replaceSourceIdsByDay: new Map([[expandDay, new Set(['hc-temp-1'])]]),
        }
      );

      expect(writtenByDay()[expandDay]).toEqual([
        {
          t: `${expandDay}T03:00:00.000Z`,
          celsius: 33.9,
          site: 'wrist',
          source_id: 'hc-other',
        },
        {
          t: `${expandDay}T04:00:00.000Z`,
          celsius: 32.7,
          site: 'finger',
          source_id: 'hc-temp-1',
        },
      ]);
    });

    it('preserves unrelated keyed samples sharing a timestamp during timestamp cleanup while removing unkeyed legacy samples', async () => {
      const cleanupDay = '2026-12-29';
      storedByDay[cleanupDay] = [
        // Keyed sample B at 08:00 — must NOT be removed when cleaning up ID A at 08:00
        {
          t: `${cleanupDay}T08:00:00.000Z`,
          celsius: 34.5,
          site: 'wrist',
          source_id: 'hc-temp-B',
        },
        // Unkeyed legacy sample at 08:00 — removed by timestamp fallback
        {
          t: `${cleanupDay}T08:00:00.000Z`,
          celsius: 35.1,
          site: 'wrist',
        },
      ];

      await upsertSamplesByDay(
        'user-1',
        'user-1',
        'skin_temperature',
        'health_connect',
        [],
        {
          mode: 'merge',
          site: 'wrist',
          replaceByDay: new Map([
            [cleanupDay, new Set([Date.parse(`${cleanupDay}T08:00:00.000Z`)])],
          ]),
          replaceSourceIdsByDay: new Map([
            [cleanupDay, new Set(['hc-temp-A'])],
          ]),
        }
      );

      expect(writtenByDay()[cleanupDay]).toEqual([
        {
          t: `${cleanupDay}T08:00:00.000Z`,
          celsius: 34.5,
          site: 'wrist',
          source_id: 'hc-temp-B',
        },
      ]);
    });

    it('preserves unrelated keyed samples at the same timestamp across sequential upload chunks', async () => {
      const chunkDay = '2026-12-29';
      const wakeIso = `${chunkDay}T08:00:00.000Z`;
      const wakeMs = Date.parse(wakeIso);

      // Chunk 1 writes keyed sample B at 08:00
      await upsertSamplesByDay(
        'user-1',
        'user-1',
        'skin_temperature',
        'health_connect',
        [
          {
            entry_date: chunkDay,
            timestamp: new Date(wakeIso),
            celsius: 34.2,
            site: 'wrist',
            source_id: 'hc-temp-B',
          },
        ],
        {
          mode: 'merge',
          window: { startMs: wakeMs, endMs: wakeMs },
          site: 'wrist',
          replaceSourceIdsByDay: new Map([[chunkDay, new Set(['hc-temp-B'])]]),
        }
      );

      // Chunk 2 writes distinct keyed sample A at the exact same 08:00 timestamp
      storedByDay[chunkDay] = writtenByDay()[chunkDay];
      await upsertSamplesByDay(
        'user-1',
        'user-1',
        'skin_temperature',
        'health_connect',
        [
          {
            entry_date: chunkDay,
            timestamp: new Date(wakeIso),
            celsius: 34.6,
            site: 'wrist',
            source_id: 'hc-temp-A',
          },
        ],
        {
          mode: 'merge',
          window: { startMs: wakeMs, endMs: wakeMs },
          site: 'wrist',
          replaceSourceIdsByDay: new Map([[chunkDay, new Set(['hc-temp-A'])]]),
        }
      );

      expect(writtenByDay()[chunkDay]).toEqual([
        {
          t: wakeIso,
          celsius: 34.2,
          site: 'wrist',
          source_id: 'hc-temp-B',
        },
        {
          t: wakeIso,
          celsius: 34.6,
          site: 'wrist',
          source_id: 'hc-temp-A',
        },
      ]);
    });
  });
});
