import { describe, expect, it } from 'vitest';
import { PROGRESSION_HISTORY_SESSIONS } from '@workspace/shared';
import { execFileSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SHARED_SCHEMA_FILE =
  '../../shared/src/schemas/api/ExerciseEntries.api.zod.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function runSchema(schemaName: any, payload: any) {
  // ÄNDERUNG: import * as schemaModule verwenden
  const script = `
    import * as schemaModule from '${SHARED_SCHEMA_FILE}';
    const schema = schemaModule.${schemaName};
    const result = schema.safeParse(${JSON.stringify(payload)});
    const output = result.success
      ? { success: true, data: result.data }
      : { success: false, issues: result.error.issues.map((issue) => issue.message) };
    console.log(JSON.stringify(output));
  `;

  return JSON.parse(
    execFileSync(process.execPath, ['--import', 'tsx', '-e', script], {
      encoding: 'utf8',
      cwd: __dirname,
    }).trim()
  );
}

describe('Exercise entry API schemas', () => {
  const exerciseId = '11111111-1111-4111-8111-111111111111';

  const entryBody = {
    exercise_id: '123e4567-e89b-42d3-a456-426614174000',
    entry_date: '2026-11-21',
    entry_time: '10:56',
    duration_minutes: 25,
  };

  it('accepts the zone an entry time was read in', () => {
    const result = runSchema('createExerciseEntryRequestSchema', {
      ...entryBody,
      record_timezone: 'America/Los_Angeles',
    });
    expect(result.success).toBe(true);
    expect(result.data.record_timezone).toBe('America/Los_Angeles');
  });

  it('keeps accepting an entry with no zone', () => {
    const result = runSchema('createExerciseEntryRequestSchema', entryBody);
    expect(result.success).toBe(true);
  });

  it('rejects a zone that does not exist', () => {
    const result = runSchema('createExerciseEntryRequestSchema', {
      ...entryBody,
      record_timezone: 'Mars/Olympus',
    });
    expect(result.success).toBe(false);
  });

  it('accepts preset-based create payloads', () => {
    const result = runSchema('createPresetSessionRequestSchema', {
      workout_preset_id: 42,
      entry_date: '2026-03-12',
      notes: null,
    });
    expect(result).toEqual({
      success: true,
      data: {
        workout_preset_id: 42,
        entry_date: '2026-03-12',
        notes: null,
        source: 'manual',
      },
    });
  });

  it('accepts freeform inline create payloads', () => {
    const result = runSchema('createPresetSessionRequestSchema', {
      name: 'Morning Workout',
      entry_date: '2026-03-12',
      description: null,
      notes: null,
      source: 'sparky',
      exercises: [
        {
          exercise_id: exerciseId,
          sort_order: 0,
          duration_minutes: 0,
          notes: null,
          sets: [
            {
              set_number: 1,
              set_type: 'working',
              reps: 10,
              weight: 60,
              notes: null,
            },
          ],
        },
      ],
    });
    expect(result.success).toBe(true);
    expect(result.data.name).toBe('Morning Workout');
    expect(result.data.exercises).toHaveLength(1);
  });

  it('accepts create payloads that provide both workout sources (preset-tagged, client-supplied exercises)', () => {
    const result = runSchema('createPresetSessionRequestSchema', {
      workout_preset_id: 42,
      name: 'Morning Workout',
      entry_date: '2026-03-12',
      exercises: [
        {
          exercise_id: exerciseId,
        },
      ],
    });
    expect(result.success).toBe(true);
    expect(result.data.workout_preset_id).toBe(42);
    expect(result.data.exercises).toHaveLength(1);
  });

  it('rejects create payloads that provide neither workout source', () => {
    const result = runSchema('createPresetSessionRequestSchema', {
      entry_date: '2026-03-12',
      name: 'Morning Workout',
    });
    expect(result.success).toBe(false);
  });

  it('rejects empty exercise arrays', () => {
    const result = runSchema('createPresetSessionRequestSchema', {
      name: 'Morning Workout',
      entry_date: '2026-03-12',
      exercises: [],
    });
    expect(result.success).toBe(false);
  });

  it('accepts nullable fields in update payloads', () => {
    const result = runSchema('updatePresetSessionRequestSchema', {
      description: null,
      notes: null,
    });
    expect(result).toEqual({
      success: true,
      data: {
        description: null,
        notes: null,
      },
    });
  });

  it('rejects empty update payloads', () => {
    const result = runSchema('updatePresetSessionRequestSchema', {});
    expect(result.success).toBe(false);
  });

  it('accepts a stats payload with both bestSet and lastSet populated', () => {
    const result = runSchema('exerciseStatsResponseSchema', {
      bestSet: {
        entryDate: '2026-05-20',
        weight: 100,
        reps: 5,
        setNumber: 3,
      },
      lastSet: {
        entryDate: '2026-05-19',
        weight: 80,
        reps: 8,
        setNumber: 1,
      },
      recentSessions: [],
    });
    expect(result.success).toBe(true);
    expect(result.data.bestSet.weight).toBe(100);
    expect(result.data.lastSet.setNumber).toBe(1);
  });

  it('accepts a stats payload with both nulls (no history)', () => {
    const result = runSchema('exerciseStatsResponseSchema', {
      bestSet: null,
      lastSet: null,
      recentSessions: [],
    });
    expect(result).toEqual({
      success: true,
      data: { bestSet: null, lastSet: null, recentSessions: [] },
    });
  });

  it('accepts lastSet with null weight (bodyweight exercise)', () => {
    const result = runSchema('exerciseStatsResponseSchema', {
      bestSet: null,
      lastSet: {
        entryDate: '2026-05-19',
        weight: null,
        reps: 10,
        setNumber: 2,
      },
      recentSessions: [],
    });
    expect(result.success).toBe(true);
    expect(result.data.lastSet.weight).toBeNull();
  });

  it('rejects stats payloads with non-YYYY-MM-DD entryDate', () => {
    const result = runSchema('exerciseStatsResponseSchema', {
      bestSet: {
        entryDate: '05/20/2026',
        weight: 100,
        reps: 5,
        setNumber: 1,
      },
      lastSet: null,
      recentSessions: [],
    });
    expect(result.success).toBe(false);
  });

  it('rejects stats payloads with unknown keys (strict)', () => {
    const result = runSchema('exerciseStatsResponseSchema', {
      bestSet: null,
      lastSet: null,
      recentSessions: [],
      extra: 'nope',
    });
    expect(result.success).toBe(false);
  });

  it('rejects non-integer reps in a set stats row', () => {
    const result = runSchema('exerciseStatsResponseSchema', {
      bestSet: {
        entryDate: '2026-05-20',
        weight: 100,
        reps: 5.5,
        setNumber: 1,
      },
      lastSet: null,
      recentSessions: [],
    });
    expect(result.success).toBe(false);
  });

  it('rejects stats payloads missing recentSessions', () => {
    const result = runSchema('exerciseStatsResponseSchema', {
      bestSet: null,
      lastSet: null,
    });
    expect(result.success).toBe(false);
  });

  it('accepts populated recentSessions incl. warmup and reps-only sets', () => {
    const result = runSchema('exerciseStatsResponseSchema', {
      bestSet: null,
      lastSet: null,
      recentSessions: [
        {
          entryDate: '2026-05-19',
          sets: [
            { setNumber: 1, setType: 'warmup', weight: 60, reps: 8 },
            { setNumber: 2, setType: null, weight: 100, reps: 5 },
            { setNumber: 3, setType: null, weight: null, reps: 12 },
          ],
        },
        {
          entryDate: '2026-05-16',
          sets: [{ setNumber: 1, setType: null, weight: 100, reps: null }],
        },
      ],
    });
    expect(result.success).toBe(true);
    expect(result.data.recentSessions[0].sets).toHaveLength(3);
  });

  it('rejects recent-session sets with unknown keys (strict)', () => {
    const result = runSchema('exerciseStatsResponseSchema', {
      bestSet: null,
      lastSet: null,
      recentSessions: [
        {
          entryDate: '2026-05-19',
          sets: [
            { setNumber: 1, setType: null, weight: 100, reps: 5, id: 'nope' },
          ],
        },
      ],
    });
    expect(result.success).toBe(false);
  });

  // Duration-only sets are what a `duration` or `duration_distance` exercise
  // records; before #1903 stage 2 they could never reach the parse.
  it('accepts recent-session sets carrying only a duration', () => {
    const result = runSchema('exerciseStatsResponseSchema', {
      bestSet: null,
      lastSet: null,
      recentSessions: [
        {
          entryDate: '2026-05-19',
          sets: [
            {
              setNumber: 1,
              setType: null,
              weight: null,
              reps: null,
              duration: 45,
            },
          ],
        },
      ],
    });
    expect(result.success).toBe(true);
    expect(result.data.recentSessions[0].sets[0].duration).toBe(45);
  });

  it('rejects recent-session sets with weight, reps and duration all null', () => {
    const result = runSchema('exerciseStatsResponseSchema', {
      bestSet: null,
      lastSet: null,
      recentSessions: [
        {
          entryDate: '2026-05-19',
          sets: [
            {
              setNumber: 1,
              setType: null,
              weight: null,
              reps: null,
              duration: null,
            },
          ],
        },
      ],
    });
    expect(result.success).toBe(false);
  });

  it('rejects recent-session sets with weight and reps null and no duration key', () => {
    const result = runSchema('exerciseStatsResponseSchema', {
      bestSet: null,
      lastSet: null,
      recentSessions: [
        {
          entryDate: '2026-05-19',
          sets: [{ setNumber: 1, setType: null, weight: null, reps: null }],
        },
      ],
    });
    expect(result.success).toBe(false);
  });

  it('accepts up to PROGRESSION_HISTORY_SESSIONS recent sessions and rejects more', () => {
    const session = {
      entryDate: '2026-05-19',
      sets: [{ setNumber: 1, setType: null, weight: 100, reps: 5 }],
    };
    const result = runSchema('exerciseStatsResponseSchema', {
      bestSet: null,
      lastSet: null,
      recentSessions: Array.from(
        { length: PROGRESSION_HISTORY_SESSIONS + 1 },
        () => session
      ),
    });
    expect(result.success).toBe(false);
    const most = runSchema('exerciseStatsResponseSchema', {
      bestSet: null,
      lastSet: null,
      recentSessions: Array.from(
        { length: PROGRESSION_HISTORY_SESSIONS },
        () => session
      ),
    });
    expect(most.success).toBe(true);
  });

  it('keeps workout_format on progress rows', () => {
    const row = {
      exercise_entry_id: 'e1',
      entry_date: '2026-11-21',
      notes: null,
      image_url: null,
      distance: null,
      avg_heart_rate: null,
      provider_name: null,
      sets: [],
    };
    const result = runSchema('exerciseProgressResponseSchema', {
      ...row,
      workout_format: 'amrap',
    });
    if (!result.success) throw new Error(JSON.stringify(result.issues));
    expect(result.data.workout_format).toBe('amrap');
    expect(
      runSchema('exerciseProgressResponseSchema', {
        ...row,
        workout_format: null,
      }).success
    ).toBe(true);
    expect(runSchema('exerciseProgressResponseSchema', row).success).toBe(true);
    expect(
      runSchema('exerciseProgressResponseSchema', {
        ...row,
        workout_format: 5,
      }).success
    ).toBe(false);
  });

  describe('exercise snapshot modality', () => {
    const baseSnapshot = {
      id: exerciseId,
      name: 'Plank',
      category: 'Isometric',
      images: null,
      primary_muscles: null,
      secondary_muscles: null,
      equipment: null,
      instructions: null,
      force: null,
      level: null,
      mechanic: null,
    };

    it('round-trips a snapshot modality', () => {
      const result = runSchema('exerciseSnapshotResponseSchema', {
        ...baseSnapshot,
        modality: 'duration',
      });
      expect(result.success).toBe(true);
      expect(result.data.modality).toBe('duration');
    });

    it('accepts a null modality and a snapshot from a pre-modality server', () => {
      const withNull = runSchema('exerciseSnapshotResponseSchema', {
        ...baseSnapshot,
        modality: null,
      });
      expect(withNull.success).toBe(true);
      expect(withNull.data.modality).toBeNull();

      const omitted = runSchema('exerciseSnapshotResponseSchema', baseSnapshot);
      expect(omitted.success).toBe(true);
      expect(omitted.data).not.toHaveProperty('modality');
    });

    it('rejects a snapshot modality outside the enum', () => {
      const result = runSchema('exerciseSnapshotResponseSchema', {
        ...baseSnapshot,
        modality: 'time_only',
      });
      expect(result.success).toBe(false);
    });
  });

  describe('superset_group', () => {
    const baseExercise = {
      exercise_id: exerciseId,
      sort_order: 0,
      duration_minutes: 0,
      sets: [],
    };

    const baseEntryResponse = {
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      exercise_id: exerciseId,
      duration_minutes: 0,
      calories_burned: 0,
      entry_date: '2026-03-12',
      notes: null,
      distance: null,
      avg_heart_rate: null,
      source: 'manual',
      sets: [],
      exercise_snapshot: null,
      activity_details: [],
    };

    it('accepts an integer superset_group on session exercises', () => {
      const result = runSchema('createPresetSessionRequestSchema', {
        name: 'Morning Workout',
        entry_date: '2026-03-12',
        exercises: [{ ...baseExercise, superset_group: 1 }],
      });
      expect(result.success).toBe(true);
      expect(result.data.exercises[0].superset_group).toBe(1);
    });

    it('accepts null and omitted superset_group on session exercises', () => {
      const withNull = runSchema('createPresetSessionRequestSchema', {
        name: 'Morning Workout',
        entry_date: '2026-03-12',
        exercises: [{ ...baseExercise, superset_group: null }],
      });
      expect(withNull.success).toBe(true);
      expect(withNull.data.exercises[0].superset_group).toBeNull();

      const omitted = runSchema('createPresetSessionRequestSchema', {
        name: 'Morning Workout',
        entry_date: '2026-03-12',
        exercises: [baseExercise],
      });
      expect(omitted.success).toBe(true);
      expect(omitted.data.exercises[0]).not.toHaveProperty('superset_group');
    });

    it('rejects non-integer superset_group values', () => {
      const result = runSchema('createPresetSessionRequestSchema', {
        name: 'Morning Workout',
        entry_date: '2026-03-12',
        exercises: [{ ...baseExercise, superset_group: 1.5 }],
      });
      expect(result.success).toBe(false);
    });

    it('requires superset_group on entry responses', () => {
      const missing = runSchema(
        'exerciseEntryResponseSchema',
        baseEntryResponse
      );
      expect(missing.success).toBe(false);

      const withValue = runSchema('exerciseEntryResponseSchema', {
        ...baseEntryResponse,
        superset_group: 2,
      });
      expect(withValue.success).toBe(true);

      const withNull = runSchema('exerciseEntryResponseSchema', {
        ...baseEntryResponse,
        superset_group: null,
      });
      expect(withNull.success).toBe(true);
    });

    // Deleting a library exercise nulls the pointer instead of cascading
    // (20260912150000_preserve_data_on_user_and_library_deletes.sql), so an
    // entry that outlived its exercise has to survive the response parse --
    // the routes parse with this schema before replying, and a throw here
    // would take out the whole diary for everyone who logged that exercise.
    it('accepts an entry whose library exercise has been deleted', () => {
      const orphaned = runSchema('exerciseEntryResponseSchema', {
        ...baseEntryResponse,
        exercise_id: null,
        superset_group: null,
        exercise_snapshot: {
          id: null,
          name: 'Deleted Exercise',
          category: null,
          images: null,
          primary_muscles: null,
          secondary_muscles: null,
          equipment: null,
          instructions: null,
          force: null,
          level: null,
          mechanic: null,
        },
      });
      expect(orphaned.success).toBe(true);
      expect(orphaned.data.exercise_id).toBeNull();
    });
  });

  describe('set duration (integer seconds)', () => {
    const baseSetRequest = {
      set_number: 1,
      set_type: 'working',
      reps: 10,
      weight: 60,
    };

    it('accepts integer and null set durations', () => {
      const withSeconds = runSchema('exerciseEntrySetRequestSchema', {
        ...baseSetRequest,
        duration: 90,
      });
      expect(withSeconds.success).toBe(true);
      expect(withSeconds.data.duration).toBe(90);

      const withNull = runSchema('exerciseEntrySetRequestSchema', {
        ...baseSetRequest,
        duration: null,
      });
      expect(withNull.success).toBe(true);
    });

    it('rejects fractional set durations (issue #1903)', () => {
      const result = runSchema('exerciseEntrySetRequestSchema', {
        ...baseSetRequest,
        duration: 1.5,
      });
      expect(result.success).toBe(false);
    });
  });

  describe('set RIR (reps in reserve)', () => {
    const baseSetRequest = { set_number: 1, reps: 8, weight: 100 };

    it('accepts 0-10 and null', () => {
      for (const rir of [0, 2.5, 10, null]) {
        expect(
          runSchema('exerciseEntrySetRequestSchema', { ...baseSetRequest, rir })
            .success
        ).toBe(true);
      }
    });

    it('rejects values outside 0-10 (numeric(3,1) column)', () => {
      for (const rir of [-1, 11, 150]) {
        expect(
          runSchema('exerciseEntrySetRequestSchema', { ...baseSetRequest, rir })
            .success
        ).toBe(false);
      }
    });
  });

  describe('set side (single-arm / single-leg)', () => {
    const baseSetRequest = { set_number: 1, reps: 8, weight: 20 };

    it('accepts left, right and null', () => {
      for (const side of ['left', 'right', null]) {
        expect(
          runSchema('exerciseEntrySetRequestSchema', {
            ...baseSetRequest,
            side,
          }).success
        ).toBe(true);
      }
    });

    it('rejects any other side', () => {
      for (const side of ['both', 'Left', '']) {
        expect(
          runSchema('exerciseEntrySetRequestSchema', {
            ...baseSetRequest,
            side,
          }).success
        ).toBe(false);
      }
    });
  });

  describe('session location', () => {
    const baseSession = { workout_preset_id: 42, entry_date: '2026-09-24' };

    it('trims the location and stores blank as null', () => {
      const trimmed = runSchema('createPresetSessionRequestSchema', {
        ...baseSession,
        location: '  Home Gym  ',
      });
      expect(trimmed.success).toBe(true);
      expect(trimmed.data.location).toBe('Home Gym');

      const blank = runSchema('updatePresetSessionRequestSchema', {
        location: '   ',
      });
      expect(blank.success).toBe(true);
      expect(blank.data.location).toBeNull();
    });

    it('rejects a location longer than the varchar(255) column', () => {
      const result = runSchema('updatePresetSessionRequestSchema', {
        location: 'x'.repeat(256),
      });
      expect(result.success).toBe(false);
    });
  });

  describe('set distance (km)', () => {
    const baseSetRequest = {
      set_number: 1,
      set_type: 'working',
      reps: null,
      weight: null,
    };

    const baseSetResponse = {
      id: 7,
      set_number: 1,
      set_type: 'working',
      reps: null,
      weight: null,
      duration: 1800,
      rest_time: null,
      notes: null,
      rpe: null,
      completed_at: null,
      is_pr: false,
    };

    it('accepts fractional, null, and omitted set distances on requests', () => {
      const withKm = runSchema('exerciseEntrySetRequestSchema', {
        ...baseSetRequest,
        duration: 1800,
        distance: 5.2,
      });
      expect(withKm.success).toBe(true);
      expect(withKm.data.distance).toBe(5.2);

      const withNull = runSchema('exerciseEntrySetRequestSchema', {
        ...baseSetRequest,
        reps: 10,
        distance: null,
      });
      expect(withNull.success).toBe(true);

      const omitted = runSchema('exerciseEntrySetRequestSchema', {
        ...baseSetRequest,
        reps: 10,
      });
      expect(omitted.success).toBe(true);
      expect(omitted.data).not.toHaveProperty('distance');
    });

    it('accepts distance on set responses and tolerates pre-distance servers omitting it', () => {
      const withKm = runSchema('exerciseEntrySetResponseSchema', {
        ...baseSetResponse,
        distance: 5.2,
      });
      expect(withKm.success).toBe(true);
      expect(withKm.data.distance).toBe(5.2);

      const omitted = runSchema(
        'exerciseEntrySetResponseSchema',
        baseSetResponse
      );
      expect(omitted.success).toBe(true);
    });

    it('accepts recent-session sets carrying only a distance', () => {
      const result = runSchema('exerciseStatsResponseSchema', {
        bestSet: null,
        lastSet: null,
        recentSessions: [
          {
            entryDate: '2026-07-26',
            sets: [
              {
                setNumber: 1,
                setType: 'working',
                weight: null,
                reps: null,
                duration: null,
                distance: 5.2,
              },
            ],
          },
        ],
      });
      expect(result.success).toBe(true);
      expect(result.data.recentSessions[0].sets[0].distance).toBe(5.2);
    });
  });

  describe('completed_at', () => {
    const baseSetRequest = {
      set_number: 1,
      set_type: 'working',
      reps: 10,
      weight: 60,
    };

    const baseSetResponse = {
      id: 7,
      set_number: 1,
      set_type: 'working',
      reps: 10,
      weight: 60,
      duration: null,
      rest_time: null,
      notes: null,
      rpe: null,
      is_pr: false,
    };

    it('accepts ISO, null, and omitted completed_at on set requests', () => {
      const withIso = runSchema('exerciseEntrySetRequestSchema', {
        ...baseSetRequest,
        completed_at: '2026-07-06T15:04:05.123Z',
      });
      expect(withIso.success).toBe(true);
      expect(withIso.data.completed_at).toBe('2026-07-06T15:04:05.123Z');

      const withNull = runSchema('exerciseEntrySetRequestSchema', {
        ...baseSetRequest,
        completed_at: null,
      });
      expect(withNull.success).toBe(true);
      expect(withNull.data.completed_at).toBeNull();

      const omitted = runSchema(
        'exerciseEntrySetRequestSchema',
        baseSetRequest
      );
      expect(omitted.success).toBe(true);
      expect(omitted.data).not.toHaveProperty('completed_at');
    });

    it('rejects non-ISO completed_at on set requests', () => {
      const result = runSchema('exerciseEntrySetRequestSchema', {
        ...baseSetRequest,
        completed_at: 'yesterday at noon',
      });
      expect(result.success).toBe(false);
    });

    it('requires completed_at on set responses', () => {
      const missing = runSchema(
        'exerciseEntrySetResponseSchema',
        baseSetResponse
      );
      expect(missing.success).toBe(false);

      const withValue = runSchema('exerciseEntrySetResponseSchema', {
        ...baseSetResponse,
        completed_at: '2026-07-06T15:04:05.123Z',
      });
      expect(withValue.success).toBe(true);

      const withNull = runSchema('exerciseEntrySetResponseSchema', {
        ...baseSetResponse,
        completed_at: null,
      });
      expect(withNull.success).toBe(true);
    });
  });

  describe('is_pr', () => {
    const baseSetRequest = {
      set_number: 1,
      set_type: 'working',
      reps: 10,
      weight: 60,
    };

    const baseSetResponse = {
      id: 7,
      set_number: 1,
      set_type: 'working',
      reps: 10,
      weight: 60,
      duration: null,
      rest_time: null,
      notes: null,
      rpe: null,
      completed_at: null,
    };

    it('accepts boolean and omitted is_pr on set requests', () => {
      const withTrue = runSchema('exerciseEntrySetRequestSchema', {
        ...baseSetRequest,
        is_pr: true,
      });
      expect(withTrue.success).toBe(true);
      expect(withTrue.data.is_pr).toBe(true);

      const omitted = runSchema(
        'exerciseEntrySetRequestSchema',
        baseSetRequest
      );
      expect(omitted.success).toBe(true);
      expect(omitted.data).not.toHaveProperty('is_pr');
    });

    it('requires is_pr on set responses', () => {
      const missing = runSchema(
        'exerciseEntrySetResponseSchema',
        baseSetResponse
      );
      expect(missing.success).toBe(false);

      const withValue = runSchema('exerciseEntrySetResponseSchema', {
        ...baseSetResponse,
        is_pr: true,
      });
      expect(withValue.success).toBe(true);
    });
  });

  // #1353: RN's whatwg-fetch appends `_=<timestamp>` to GET URLs when callers
  // pass `cache: 'no-store'`. The strict history query schema must tolerate it.
  it('accepts the whatwg-fetch `_` cache-buster param', () => {
    const result = runSchema('exerciseHistoryQuerySchema', {
      page: '2',
      _: '1733419200000',
    });
    expect(result.success).toBe(true);
  });

  // Keeping `.strict()` so genuine client typos still fail loudly.
  it('still rejects unknown keys like a misspelled param', () => {
    const result = runSchema('exerciseHistoryQuerySchema', { pageSzie: '50' });
    expect(result.success).toBe(false);
  });

  it('accepts a UUID exerciseId filter and rejects non-UUID values', () => {
    const valid = runSchema('exerciseHistoryQuerySchema', {
      exerciseId: '11111111-1111-4111-8111-111111111111',
    });
    expect(valid.success).toBe(true);

    const invalid = runSchema('exerciseHistoryQuerySchema', {
      exerciseId: 'push-ups',
    });
    expect(invalid.success).toBe(false);
  });

  it('rejects unbounded sets, activity details and session exercises', () => {
    const tooManySets = runSchema('createExerciseEntryRequestSchema', {
      ...entryBody,
      sets: Array.from({ length: 201 }, () => ({ reps: 1 })),
    });
    expect(tooManySets.success).toBe(false);

    const tooManyDetails = runSchema('createExerciseEntryRequestSchema', {
      ...entryBody,
      activity_details: Array.from({ length: 101 }, () => ({
        detail_type: 'x',
      })),
    });
    expect(tooManyDetails.success).toBe(false);

    const tooManyExercises = runSchema('createPresetSessionRequestSchema', {
      entry_date: '2026-03-12',
      name: 'Too many',
      exercises: Array.from({ length: 101 }, () => ({
        exercise_id: exerciseId,
        sets: [],
      })),
    });
    expect(tooManyExercises.success).toBe(false);
  });

  it('rejects sessions whose exercises exceed the aggregate set budget', () => {
    const sets = Array.from({ length: 200 }, (_, index) => ({
      set_number: index + 1,
    }));
    const session = (exerciseCount: number) => ({
      entry_date: '2026-03-12',
      name: 'Set budget',
      exercises: Array.from({ length: exerciseCount }, () => ({
        exercise_id: exerciseId,
        sets,
      })),
    });

    expect(
      runSchema('createPresetSessionRequestSchema', session(10)).success
    ).toBe(true);
    expect(
      runSchema('createPresetSessionRequestSchema', session(11)).success
    ).toBe(false);
    expect(
      runSchema('updatePresetSessionRequestSchema', {
        exercises: session(11).exercises,
      }).success
    ).toBe(false);
  });
});
