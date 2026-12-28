import { describe, it, expect, vi, beforeEach } from 'vitest';
import exerciseEntryDb from '../models/exerciseEntry.js';
import exerciseRepository from '../models/exercise.js';
import { processStravaActivities } from '../integrations/strava/stravaDataProcessor.js';
import * as poolManager from '../db/poolManager.js';

vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

// A provider's raw dump used to be stored after the exercise entry had already
// committed, on a connection of its own. That leaves a window in which another
// sync of the same source deletes the parent it is about to reference, and
// because the exercise_entry_activity_details RLS policy resolves the parent
// through an EXISTS subquery, the insert fails as a row-level security
// violation rather than a foreign-key error. The workout survives, its raw data
// does not, and the failure reads like a permissions misconfiguration.
describe('createExerciseEntry with a provider activity detail', () => {
  const ENTRY_ID = 'entry-created-by-this-request';

  const entryData = {
    exercise_id: 'ex-1',
    entry_date: '2026-08-30',
    duration_minutes: 45,
    calories_burned: 400,
    source_id: 'hc-activity-9',
  };

  const activityDetail = {
    provider_name: 'Health Connect',
    detail_type: 'ExerciseSession_raw_data',
    detail_data: JSON.stringify({ activityId: 'hc-activity-9' }),
    created_by_user_id: 'user-1',
    updated_by_user_id: 'user-1',
  };

  const mockClient = { query: vi.fn(), release: vi.fn() };

  const arrange = (opts: { detailInsertFails?: boolean } = {}) => {
    mockClient.query.mockImplementation((sql: string) => {
      if (/^\s*(BEGIN|COMMIT|ROLLBACK)/i.test(sql)) return { rows: [] };
      // No match on the dedup lookup: this is a brand new entry.
      if (/SELECT id FROM exercise_entries/i.test(sql)) {
        return { rows: [], rowCount: 0 };
      }
      if (/FROM exercises WHERE id/i.test(sql)) {
        return { rows: [{ name: 'Calisthenics', modality: 'strength' }] };
      }
      if (/INSERT INTO exercise_entries/i.test(sql)) {
        return { rows: [{ id: ENTRY_ID }], rowCount: 1 };
      }
      if (/INSERT INTO exercise_entry_activity_details/i.test(sql)) {
        if (opts.detailInsertFails) {
          throw new Error('new row violates row-level security policy');
        }
        return { rows: [{ id: 'detail-1' }], rowCount: 1 };
      }
      return { rows: [{ id: ENTRY_ID, ...entryData }], rowCount: 1 };
    });
  };

  const statements = () =>
    mockClient.query.mock.calls.map((c: unknown[]) => String(c[0]));

  const indexOfStatement = (pattern: RegExp) =>
    statements().findIndex((sql) => pattern.test(sql));

  beforeEach(() => {
    vi.clearAllMocks();
    (poolManager.getClient as ReturnType<typeof vi.fn>).mockResolvedValue(
      mockClient
    );
  });

  it('writes the detail on the entry transaction, before it commits', async () => {
    arrange();

    await exerciseEntryDb.createExerciseEntry(
      'user-1',
      entryData,
      'user-1',
      'Health Connect',
      null,
      { activityDetail }
    );

    // One connection means one transaction: a second getClient would put the
    // detail back on its own connection, which is the defect being fixed.
    expect(poolManager.getClient).toHaveBeenCalledTimes(1);
    const detailAt = indexOfStatement(
      /INSERT INTO exercise_entry_activity_details/i
    );
    expect(detailAt).toBeGreaterThan(indexOfStatement(/^\s*BEGIN/i));
    expect(detailAt).toBeLessThan(indexOfStatement(/^\s*COMMIT/i));
  });

  it('carries the entry id and the caller detail into the insert', async () => {
    arrange();

    await exerciseEntryDb.createExerciseEntry(
      'user-1',
      entryData,
      'user-1',
      'Health Connect',
      null,
      { activityDetail }
    );

    const call = mockClient.query.mock.calls.find(
      (c: unknown[]) =>
        typeof c[0] === 'string' &&
        /INSERT INTO exercise_entry_activity_details/i.test(c[0])
    );
    const values = call?.[1] as unknown[];
    expect(values[0]).toBe(ENTRY_ID);
    expect(values[2]).toBe('Health Connect');
    expect(values[3]).toBe('ExerciseSession_raw_data');
    expect(values[4]).toEqual({ activityId: 'hc-activity-9' });
  });

  // Atomicity in the other direction. A half-written pair is what made the
  // reported failure so hard to see, so a detail that cannot be stored must
  // take the entry down with it rather than leave the workout without it.
  it('rolls the entry back when the detail cannot be written', async () => {
    arrange({ detailInsertFails: true });

    await expect(
      exerciseEntryDb.createExerciseEntry(
        'user-1',
        entryData,
        'user-1',
        'Health Connect',
        null,
        { activityDetail }
      )
    ).rejects.toThrow(/row-level security policy/);

    expect(statements().some((sql) => /^\s*ROLLBACK/i.test(sql))).toBe(true);
    expect(statements().some((sql) => /^\s*COMMIT/i.test(sql))).toBe(false);
  });

  it('writes no detail when the caller has none', async () => {
    arrange();

    await exerciseEntryDb.createExerciseEntry(
      'user-1',
      entryData,
      'user-1',
      'Health Connect'
    );

    expect(
      indexOfStatement(/INSERT INTO exercise_entry_activity_details/i)
    ).toBe(-1);
  });

  describe('with only newer fields for the stored detail', () => {
    const activityDetailPatch = {
      provider_name: 'Strava',
      detail_type: 'full_activity_data',
      fields: { start_date: '2026-08-30T10:00:00Z', elapsed_time: 900 },
    };
    const PATCH = /UPDATE exercise_entry_activity_details/i;
    const save = () =>
      exerciseEntryDb.createExerciseEntry(
        'user-1',
        entryData,
        'user-1',
        'Strava',
        null,
        { activityDetailPatch }
      );

    it('patches the detail of an existing entry on its transaction', async () => {
      mockClient.query.mockImplementation((sql: string) => {
        if (/^\s*(BEGIN|COMMIT|ROLLBACK)/i.test(sql)) return { rows: [] };
        if (/FROM exercises WHERE id/i.test(sql)) {
          return { rows: [{ name: 'Row', modality: 'cardio' }] };
        }
        return {
          rows: [{ id: ENTRY_ID, user_id: 'user-1', ...entryData }],
          rowCount: 1,
        };
      });

      await save();

      expect(poolManager.getClient).toHaveBeenCalledTimes(1);
      const patchAt = indexOfStatement(PATCH);
      expect(patchAt).toBeGreaterThan(
        indexOfStatement(/UPDATE exercise_entries/i)
      );
      expect(patchAt).toBeLessThan(indexOfStatement(/^\s*COMMIT/i));
      expect(mockClient.query.mock.calls[patchAt]![1]).toEqual([
        ENTRY_ID,
        'Strava',
        'full_activity_data',
        JSON.stringify(activityDetailPatch.fields),
      ]);
      expect(
        indexOfStatement(/INSERT INTO exercise_entry_activity_details/i)
      ).toBe(-1);
      // The rest of the complete dump stays.
      expect(
        indexOfStatement(/DELETE FROM exercise_entry_activity_details/i)
      ).toBe(-1);
    });

    it.each([
      ['without the heart rate it released', 900, false, null],
      ['as saved when the timing is the same', 600, false, 117],
      ['as saved when a watch uploaded its series', 900, true, 117],
    ])('returns the entry %s', async (_name, elapsed, watch, average) => {
      let stored: number | null = 117;
      mockClient.query.mockImplementation((sql: string) => {
        if (/^\s*(BEGIN|COMMIT|ROLLBACK)/i.test(sql)) return { rows: [] };
        if (/FROM exercises WHERE id/i.test(sql)) {
          return { rows: [{ name: 'Row', modality: 'cardio' }] };
        }
        if (/^\s*SELECT detail_data/i.test(sql)) {
          const detail_data = {
            ...activityDetailPatch.fields,
            elapsed_time: 600,
          };
          return { rows: [{ detail_data }] };
        }
        if (/^\s*SELECT 1 FROM health_metric_samples/i.test(sql)) {
          return { rows: watch ? [{}] : [] };
        }
        if (/SET avg_heart_rate = NULL/i.test(sql)) stored = null;
        return {
          rows: [
            {
              id: ENTRY_ID,
              user_id: 'user-1',
              ...entryData,
              avg_heart_rate: stored,
            },
          ],
          rowCount: 1,
        };
      });

      const entry = await exerciseEntryDb.createExerciseEntry(
        'user-1',
        entryData,
        'user-1',
        'Strava',
        null,
        {
          activityDetailPatch,
          currentTimingWithoutHeartRate: {
            ...activityDetailPatch.fields,
            elapsed_time: elapsed,
          },
        }
      );

      expect(entry.avg_heart_rate).toBe(average);
      expect(poolManager.getClient).toHaveBeenCalledTimes(1);
    });

    it("keeps Strava's own average when a later sync brings only new timing", async () => {
      // As a tracker's fill left it.
      const row = {
        id: ENTRY_ID,
        user_id: 'user-1',
        ...entryData,
        avg_heart_rate: 117 as number | null,
        max_heart_rate: 123 as number | null,
        hr_source: null as string | null,
        watch_telemetry_observed_at: '2026-08-30T10:10:00Z' as string | null,
      };
      const detail: Record<string, unknown> = {
        ...activityDetailPatch.fields,
        elapsed_time: 600,
      };
      mockClient.query.mockImplementation((sql: string, params?: unknown[]) => {
        if (/^\s*(BEGIN|COMMIT|ROLLBACK)/i.test(sql)) return { rows: [] };
        if (/FROM exercises WHERE id/i.test(sql)) {
          return { rows: [{ name: 'Row', modality: 'cardio' }] };
        }
        if (/^\s*SELECT detail_data/i.test(sql)) {
          return { rows: [{ detail_data: { ...detail } }] };
        }
        if (/^\s*SELECT 1 FROM health_metric_samples/i.test(sql)) {
          return { rows: [] };
        }
        if (PATCH.test(sql)) {
          Object.assign(detail, JSON.parse(String(params![3])));
        } else if (/SET avg_heart_rate = NULL/i.test(sql)) {
          if (row.watch_telemetry_observed_at === null) return { rows: [] };
          row.avg_heart_rate = null;
        } else if (/SET watch_telemetry_observed_at = NULL/i.test(sql)) {
          row.watch_telemetry_observed_at = null;
          row.hr_source = null;
          row.max_heart_rate = null;
        } else if (/avg_heart_rate = \$9/.test(sql)) {
          row.avg_heart_rate = params![8] as number | null;
        }
        return { rows: [{ ...row }], rowCount: 1 };
      });
      vi.spyOn(
        exerciseRepository,
        'findExerciseByNameAndUserId'
      ).mockResolvedValue({ id: 'ex-1', name: 'Row' });
      const sync = (elapsed_time: number, average_heartrate?: number) =>
        processStravaActivities('user-1', 'user-1', [
          {
            id: 9,
            name: 'Row',
            start_date: '2026-08-30T10:00:00Z',
            start_date_local: '2026-08-30T10:00:00Z',
            elapsed_time,
            average_heartrate,
          },
        ]);

      expect(await sync(600, 140.4)).toEqual({ processed: 1, failed: 0 });
      expect(row).toMatchObject({
        avg_heart_rate: 140,
        max_heart_rate: null,
        watch_telemetry_observed_at: null,
      });
      // The fill's zones and claimed readings go with its average.
      expect(
        indexOfStatement(/DELETE FROM exercise_entry_hr_zones/i)
      ).toBeGreaterThan(-1);
      expect(indexOfStatement(/UPDATE health_metric_samples/i)).toBeGreaterThan(
        -1
      );

      expect(await sync(900)).toEqual({ processed: 1, failed: 0 });
      expect(detail.elapsed_time).toBe(900);
      expect(row.avg_heart_rate).toBe(140);
    });

    describe('a sync run by a delegate without check-in access', () => {
      const OWNER = 'user-1';
      const DELEGATE = 'delegate-1';
      const timing = { ...activityDetailPatch.fields, elapsed_time: 900 };

      /** Runs a re-sync; readings are visible only to the owner. */
      const resync = async (
        watchSeries: boolean,
        options: Parameters<typeof exerciseEntryDb.createExerciseEntry>[5]
      ) => {
        let actor = DELEGATE;
        let untagged = false;
        mockClient.query.mockImplementation(
          (sql: string, params?: unknown[]) => {
            if (/^\s*(BEGIN|COMMIT|ROLLBACK)/i.test(sql)) return { rows: [] };
            if (/set_app_context/i.test(sql)) {
              actor = String(params![1]);
              return { rows: [{}] };
            }
            if (/current_setting/i.test(sql)) return { rows: [{ actor }] };
            if (/FROM exercises WHERE id/i.test(sql)) {
              return { rows: [{ name: 'Row', modality: 'cardio' }] };
            }
            if (/^\s*SELECT detail_data/i.test(sql)) {
              const detail_data = { ...timing, elapsed_time: 600 };
              return { rows: [{ detail_data }] };
            }
            if (/^\s*SELECT 1 FROM health_metric_samples/i.test(sql)) {
              return { rows: watchSeries && actor === OWNER ? [{}] : [] };
            }
            if (/UPDATE health_metric_samples/i.test(sql)) {
              untagged = actor === OWNER;
            }
            return {
              rows: [{ id: ENTRY_ID, user_id: OWNER, ...entryData }],
              rowCount: 1,
            };
          }
        );
        await exerciseEntryDb.createExerciseEntry(
          OWNER,
          entryData,
          DELEGATE,
          'Strava',
          null,
          { activityDetailPatch, ...options }
        );
        expect(actor).toBe(DELEGATE);
        return { untagged };
      };

      it.each([
        ['new timing', { currentTimingWithoutHeartRate: timing }],
        ["Strava's own average", { heartRateFromSource: true }],
      ])('frees the readings of a fill on %s', async (_name, options) => {
        expect(await resync(false, options)).toEqual({ untagged: true });
      });

      it.each([
        ['new timing', { currentTimingWithoutHeartRate: timing }],
        ["Strava's own average", { heartRateFromSource: true }],
      ])('keeps what a watch uploaded on %s', async (_name, options) => {
        expect(await resync(true, options)).toEqual({ untagged: false });
        expect(indexOfStatement(/watch_telemetry_observed_at = NULL/i)).toBe(
          -1
        );
        expect(indexOfStatement(/DELETE FROM exercise_entry_hr_zones/i)).toBe(
          -1
        );
      });
    });

    const INSERT = /INSERT INTO exercise_entry_activity_details/i;

    it('stores the fields alone on a new entry', async () => {
      arrange();
      await save();
      expect(indexOfStatement(PATCH)).toBe(-1);
      const insertAt = indexOfStatement(INSERT);
      expect(insertAt).toBeLessThan(indexOfStatement(/^\s*COMMIT/i));
      expect(mockClient.query.mock.calls[insertAt]![1]).toEqual([
        ENTRY_ID,
        undefined,
        'Strava',
        'full_activity_data',
        activityDetailPatch.fields,
        'user-1',
        'user-1',
      ]);
    });

    it('stores the fields alone on an existing entry with no detail', async () => {
      mockClient.query.mockImplementation((sql: string) => {
        if (PATCH.test(sql)) return { rows: [], rowCount: 0 };
        if (/FROM exercises WHERE id/i.test(sql)) {
          return { rows: [{ name: 'Row', modality: 'cardio' }] };
        }
        return {
          rows: [{ id: ENTRY_ID, user_id: 'user-1', ...entryData }],
          rowCount: 1,
        };
      });
      await save();
      expect(indexOfStatement(INSERT)).toBeGreaterThan(indexOfStatement(PATCH));
    });

    it('merges into a record stored as JSON text without a second row', async () => {
      const stored = { id: 9, name: 'Row', elapsed_time: 100 };
      mockClient.query.mockImplementation((sql: string) => {
        if (/SELECT id, detail_data/i.test(sql)) {
          return {
            rows: [{ id: 'detail-1', detail_data: JSON.stringify(stored) }],
            rowCount: 1,
          };
        }
        // The in-place merge only matches a record stored as an object.
        if (PATCH.test(sql) && /= 'object'/.test(sql)) {
          return { rows: [], rowCount: 0 };
        }
        if (/FROM exercises WHERE id/i.test(sql)) {
          return { rows: [{ name: 'Row', modality: 'cardio' }] };
        }
        return {
          rows: [{ id: ENTRY_ID, user_id: 'user-1', ...entryData }],
          rowCount: 1,
        };
      });

      await save();

      expect(indexOfStatement(INSERT)).toBe(-1);
      const merge = mockClient.query.mock.calls.find(
        (c: unknown[]) =>
          PATCH.test(String(c[0])) && /WHERE id = /.test(String(c[0]))
      );
      const [id, data] = merge?.[1] as [string, string];
      expect(id).toBe('detail-1');
      expect(JSON.parse(data)).toEqual({
        ...stored,
        ...activityDetailPatch.fields,
      });
    });
  });

  it('replaces the matching detail when the same source record is synced twice', async () => {
    let parentExists = false;
    let detailRows = 0;
    mockClient.query.mockImplementation((sql: string) => {
      if (/^\s*(BEGIN|COMMIT|ROLLBACK)/i.test(sql)) return { rows: [] };
      if (/pg_advisory_xact_lock/i.test(sql)) return { rows: [] };
      if (/DELETE FROM exercise_entry_activity_details/i.test(sql)) {
        detailRows = 0;
        return { rows: [], rowCount: 1 };
      }
      if (/SELECT id FROM exercise_entries/i.test(sql)) {
        return {
          rows: parentExists ? [{ id: ENTRY_ID }] : [],
          rowCount: parentExists ? 1 : 0,
        };
      }
      if (/SELECT \* FROM exercise_entries/i.test(sql)) {
        return {
          rows: [{ id: ENTRY_ID, user_id: 'user-1', ...entryData }],
          rowCount: 1,
        };
      }
      if (/UPDATE exercise_entries/i.test(sql)) {
        return { rows: [{ id: ENTRY_ID }], rowCount: 1 };
      }
      if (/FROM exercises WHERE id/i.test(sql)) {
        return { rows: [{ name: 'Calisthenics', modality: 'strength' }] };
      }
      if (/INSERT INTO exercise_entries/i.test(sql)) {
        parentExists = true;
        return { rows: [{ id: ENTRY_ID }], rowCount: 1 };
      }
      if (/INSERT INTO exercise_entry_activity_details/i.test(sql)) {
        detailRows += 1;
        return { rows: [{ id: `detail-${detailRows}` }], rowCount: 1 };
      }
      return { rows: [{ id: ENTRY_ID, ...entryData }], rowCount: 1 };
    });

    await exerciseEntryDb.createExerciseEntry(
      'user-1',
      entryData,
      'user-1',
      'Health Connect',
      null,
      { activityDetail }
    );
    await exerciseEntryDb.createExerciseEntry(
      'user-1',
      entryData,
      'user-1',
      'Health Connect',
      null,
      { activityDetail }
    );

    expect(detailRows).toBe(1);
    const deleteCalls = mockClient.query.mock.calls.filter(
      (call) =>
        typeof call[0] === 'string' &&
        /DELETE FROM exercise_entry_activity_details/i.test(call[0])
    );
    expect(deleteCalls).toHaveLength(1);
    expect(deleteCalls[0][1]).toEqual([
      ENTRY_ID,
      'Health Connect',
      'user-1',
      'ExerciseSession_raw_data',
    ]);
  });
});
