/**
 * merge_exercises and update_exercise against real rows: what a merge
 * repoints, what it refuses, and the muscles update_exercise gives the
 * profile's diary entries. Everything runs as the app user under row-level
 * security, as the tools do.
 *
 * Skipped unless a test database is reachable.
 */

import { exerciseLockKey } from '../utils/exerciseLockKey.js';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { endPool } from '../db/poolManager.js';
import {
  mergeExercises,
  MergeExercisesError,
} from '../models/exerciseMerge.js';
import { buildExerciseTools } from '../ai/tools/exerciseTools.js';
import { toolOpts } from './helpers/toolExecutionOptions.js';

function ownerClient() {
  return new pg.Client({
    host: process.env.SPARKY_FITNESS_DB_HOST,
    port: Number(process.env.SPARKY_FITNESS_DB_PORT) || 5432,
    database: process.env.SPARKY_FITNESS_DB_NAME,
    user: process.env.SPARKY_FITNESS_DB_USER,
    password: process.env.SPARKY_FITNESS_DB_PASSWORD,
    connectionTimeoutMillis: 2000,
  });
}

async function isDbReachable(): Promise<boolean> {
  // CI provisions the database for this file: a missing or unsafe setting,
  // or a failed probe, is a failure there, not a reason to skip.
  const required = process.env.REQUIRE_TEST_DB === '1';
  if (process.env.SKIP_RLS_MATRIX === '1' && !required) return false;
  const configured =
    !!process.env.SPARKY_FITNESS_DB_HOST &&
    /(^|[_-])test([_-]|$)/i.test(process.env.SPARKY_FITNESS_DB_NAME ?? '');
  if (!configured) {
    if (required) {
      throw new Error(
        'REQUIRE_TEST_DB=1 needs SPARKY_FITNESS_DB_HOST and a SPARKY_FITNESS_DB_NAME containing "test".'
      );
    }
    return false;
  }
  const probe = ownerClient();
  try {
    await probe.connect();
    await probe.query('SELECT 1');
    return true;
  } catch (error) {
    if (required) throw error;
    return false;
  } finally {
    await probe.end().catch(() => {});
  }
}

const RUN = await isDbReachable();

describe.runIf(RUN)('exercise merge and update', () => {
  const db = ownerClient();
  const userId = randomUUID();
  const otherId = randomUUID();
  // A unique word keeps other tests' and seeded exercises out of the matches.
  const word = `zx${randomUUID().slice(0, 6)}`;
  const libraryIds: string[] = [];

  const addUser = (id: string) =>
    db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [id, `exercise-merge-${id}@example.test`]
    );
  const addExercise = async (
    owner: string | null,
    name: string,
    extra: {
      isPublic?: boolean;
      primary?: string[];
      secondary?: string[];
      quick?: boolean;
      modality?: string;
    } = {}
  ) => {
    const id = (
      await db.query(
        `INSERT INTO public.exercises
           (user_id, name, source, category, is_custom, shared_with_public,
            primary_muscles, secondary_muscles, is_quick_exercise, modality)
         VALUES ($1, $2, 'manual', 'custom', $3, $4, $5, $6, $7, $8) RETURNING id`,
        [
          owner,
          name,
          owner !== null,
          // A library exercise is visible to everyone only while public.
          extra.isPublic ?? owner === null,
          extra.primary ? JSON.stringify(extra.primary) : null,
          extra.secondary ? JSON.stringify(extra.secondary) : null,
          extra.quick ?? false,
          extra.modality ?? 'weight_reps',
        ]
      )
    ).rows[0].id as string;
    if (owner === null) libraryIds.push(id);
    return id;
  };
  const logEntry = async (
    owner: string,
    exerciseId: string,
    name: string,
    date: string,
    weight: number,
    primary: string[] | null = null
  ) => {
    const entryId = (
      await db.query(
        `INSERT INTO public.exercise_entries
           (user_id, exercise_id, exercise_name, entry_date, duration_minutes,
            calories_burned, primary_muscles)
         VALUES ($1, $2, $3, $4, 30, 100, $5) RETURNING id`,
        [
          owner,
          exerciseId,
          name,
          date,
          primary ? JSON.stringify(primary) : null,
        ]
      )
    ).rows[0].id as string;
    await db.query(
      `INSERT INTO public.exercise_entry_sets (exercise_entry_id, set_number, reps, weight)
       VALUES ($1, 1, 5, $2)`,
      [entryId, weight]
    );
    return entryId;
  };
  const addPreset = async (owner: string, exerciseIds: string[]) => {
    const presetId = (
      await db.query(
        'INSERT INTO public.workout_presets (user_id, name) VALUES ($1, $2) RETURNING id',
        [owner, `${word} preset`]
      )
    ).rows[0].id as number;
    for (const exerciseId of exerciseIds) {
      await db.query(
        `INSERT INTO public.workout_preset_exercises (workout_preset_id, exercise_id)
         VALUES ($1, $2)`,
        [presetId, exerciseId]
      );
    }
    return presetId;
  };
  const addPlanItem = async (owner: string, exerciseId: string) => {
    const templateId = (
      await db.query(
        'INSERT INTO public.workout_plan_templates (user_id, plan_name) VALUES ($1, $2) RETURNING id',
        [owner, `${word} plan`]
      )
    ).rows[0].id as number;
    await db.query(
      `INSERT INTO public.workout_plan_template_assignments (template_id, exercise_id, day_of_week)
       VALUES ($1, $2, 1)`,
      [templateId, exerciseId]
    );
    return templateId;
  };

  const cleanUp = async () => {
    for (const id of [userId, otherId]) {
      await db.query('DELETE FROM public.exercise_entries WHERE user_id = $1', [
        id,
      ]);
      await db.query(
        'DELETE FROM public.workout_plan_templates WHERE user_id = $1',
        [id]
      );
      await db.query('DELETE FROM public.workout_presets WHERE user_id = $1', [
        id,
      ]);
      await db.query('DELETE FROM public.exercises WHERE user_id = $1', [id]);
      await db.query('DELETE FROM public."user" WHERE id = $1', [id]);
    }
    if (libraryIds.length > 0) {
      await db.query(
        'DELETE FROM public.exercises WHERE id = ANY($1::uuid[])',
        [libraryIds]
      );
    }
  };

  beforeAll(async () => {
    await db.connect();
    await addUser(userId);
    await addUser(otherId);
  });

  afterAll(async () => {
    await cleanUp().catch(() => {});
    await db.end().catch(() => {});
    await endPool();
  });

  describe('mergeExercises', () => {
    it('handles every table that references exercises', async () => {
      // A new reference to exercises must be repointed by mergeExercises (or
      // knowingly left to its ON DELETE rule), or a merge silently loses it.
      const handled = new Set([
        'exercise_entries.exercise_id',
        'workout_preset_exercises.exercise_id',
        'workout_plan_template_assignments.exercise_id',
        'exercise_movement_guides.exercise_id',
        'exercise_equipment_links.exercise_id',
        'garmin_exercise_links.exercise_id',
      ]);
      const refs = await db.query(
        `SELECT c.conrelid::regclass::text || '.' || a.attname AS ref
         FROM pg_constraint c
         JOIN pg_attribute a
           ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
         WHERE c.contype = 'f'
           AND c.confrelid = 'public.exercises'::regclass`
      );
      const unhandled = refs.rows
        .map((r: { ref: string }) => r.ref.replace(/^public\./, ''))
        .filter((ref: string) => !handled.has(ref));
      expect(unhandled).toEqual([]);
    });

    it('moves entries, presets and plans to the kept exercise and deletes the rest', async () => {
      const keep = await addExercise(userId, `${word} Deadlift (Barbell)`, {
        primary: ['hamstrings', 'glutes'],
        secondary: ['lower back'],
      });
      const dup = await addExercise(userId, `${word} Deadlift`);
      const dup2 = await addExercise(userId, `${word} deadlift`);
      await logEntry(
        userId,
        keep,
        `${word} Deadlift (Barbell)`,
        '2026-01-10',
        140
      );
      const moved = await logEntry(
        userId,
        dup,
        `${word} Deadlift`,
        '2026-01-03',
        130
      );
      const tagged = await logEntry(
        userId,
        dup2,
        `${word} deadlift`,
        '2026-01-01',
        120,
        ['lower back']
      );
      await db.query(
        "UPDATE public.exercise_entries SET modality = 'duration' WHERE id = $1",
        [tagged]
      );
      // The same exercise twice in one preset: no unique key to collide on.
      const presetId = await addPreset(userId, [keep, dup, dup2]);
      const templateId = await addPlanItem(userId, dup);

      const result = await mergeExercises(userId, keep.toUpperCase(), [
        dup,
        dup2,
        dup,
        keep,
      ]);
      expect(result).toEqual({
        keep_exercise_id: keep,
        keep_name: `${word} Deadlift (Barbell)`,
        removed_exercise_ids: [dup, dup2],
        moved_diary_entries: 2,
        moved_preset_items: 2,
        moved_plan_items: 1,
        // The moved entry without muscles, and the kept exercise's own.
        filled_entry_muscles: 2,
        other_modality_entries: 1,
      });

      const left = await db.query(
        'SELECT id FROM public.exercises WHERE id = ANY($1::uuid[])',
        [[keep, dup, dup2]]
      );
      expect(left.rows.map((r: { id: string }) => r.id)).toEqual([keep]);
      const entries = await db.query(
        `SELECT id, exercise_id, exercise_name, primary_muscles, secondary_muscles
         FROM public.exercise_entries WHERE user_id = $1 AND id = ANY($2::uuid[])
         ORDER BY entry_date`,
        [userId, [moved, tagged]]
      );
      expect(entries.rows).toEqual([
        // Its own muscle stays: a muscle on an entry is never replaced.
        {
          id: tagged,
          exercise_id: keep,
          exercise_name: `${word} Deadlift (Barbell)`,
          primary_muscles: '["lower back"]',
          secondary_muscles: null,
        },
        {
          id: moved,
          exercise_id: keep,
          exercise_name: `${word} Deadlift (Barbell)`,
          primary_muscles: '["hamstrings","glutes"]',
          secondary_muscles: '["lower back"]',
        },
      ]);
      // Sets stay on their entries.
      const sets = await db.query(
        'SELECT COUNT(*)::int AS n FROM public.exercise_entry_sets WHERE exercise_entry_id = ANY($1::uuid[])',
        [[moved, tagged]]
      );
      expect(sets.rows[0].n).toBe(2);
      const presetItems = await db.query(
        'SELECT exercise_id FROM public.workout_preset_exercises WHERE workout_preset_id = $1',
        [presetId]
      );
      expect(
        presetItems.rows.map((r: { exercise_id: string }) => r.exercise_id)
      ).toEqual([keep, keep, keep]);
      const planItems = await db.query(
        'SELECT exercise_id FROM public.workout_plan_template_assignments WHERE template_id = $1',
        [templateId]
      );
      expect(planItems.rows).toEqual([{ exercise_id: keep }]);

      // Running it again finds nothing to remove and says the merge is done.
      const again = await mergeExercises(userId, keep, [dup]).catch((e) => e);
      expect(again).toBeInstanceOf(MergeExercisesError);
      expect(again.code).toBe('NOT_FOUND');
      expect(again.message).toContain('the merge is done');
    });

    it('shows one series in get_exercise_progress after a merge into a library exercise', async () => {
      const library = await addExercise(null, `${word} Pull Up`, {
        primary: ['lats'],
      });
      const mine = await addExercise(userId, `${word} Chin Up`);
      await logEntry(userId, library, `${word} Pull Up`, '2026-02-02', 10);
      await logEntry(userId, mine, `${word} Chin Up`, '2026-02-01', 5);

      await mergeExercises(userId, library, [mine]);

      const tools = buildExerciseTools(userId, 'UTC');
      const progress = await tools.sparky_get_exercise_progress.execute!(
        {
          exercise_id: library,
          start_date: '2026-01-01',
          end_date: '2026-03-01',
        },
        toolOpts
      );
      expect(progress).toContain('2026-02-01');
      expect(progress).toContain('2026-02-02');
      // The library exercise itself is untouched.
      const row = await db.query(
        'SELECT user_id, name FROM public.exercises WHERE id = $1',
        [library]
      );
      expect(row.rows).toEqual([{ user_id: null, name: `${word} Pull Up` }]);
    });

    it('refuses, changing nothing, when another account uses a removed exercise', async () => {
      const keep = await addExercise(userId, `${word} Row`);
      const logged = await addExercise(userId, `${word} row`);
      const preset = await addExercise(userId, `${word} ROW`);
      const planned = await addExercise(userId, `${word} Row.`);
      const free = await addExercise(userId, `${word} Row!`);
      await logEntry(userId, logged, `${word} row`, '2026-01-02', 50);
      await logEntry(otherId, logged, `${word} row`, '2026-01-02', 60);
      await addPreset(otherId, [preset]);
      await addPlanItem(otherId, planned);

      const error = await mergeExercises(userId, keep, [
        logged,
        preset,
        planned,
        free,
      ]).catch((e) => e);
      expect(error).toBeInstanceOf(MergeExercisesError);
      expect(error.code).toBe('FORBIDDEN');
      expect(error.message).toContain(
        [logged, preset, planned].sort().join(', ')
      );
      expect(error.message).not.toContain(free);

      const left = await db.query(
        'SELECT id FROM public.exercises WHERE id = ANY($1::uuid[])',
        [[keep, logged, preset, planned, free]]
      );
      expect(left.rowCount).toBe(5);
      const entries = await db.query(
        'SELECT user_id FROM public.exercise_entries WHERE exercise_id = $1',
        [logged]
      );
      expect(entries.rowCount).toBe(2);

      // The exercise no one else uses still merges.
      const merged = await mergeExercises(userId, keep, [free]);
      expect(merged.removed_exercise_ids).toEqual([free]);
    });

    it("answers the other-accounts check only for the current profile's exercises", async () => {
      const mine = await addExercise(userId, `${word} Curl`);
      const theirs = await addExercise(otherId, `${word} curl`);
      await logEntry(otherId, mine, `${word} Curl`, '2026-01-02', 10);
      await logEntry(userId, theirs, `${word} curl`, '2026-01-02', 10);
      const ask = async (asUser: string) => {
        await db.query('BEGIN');
        try {
          await db.query("SELECT set_config('app.user_id', $1, true)", [
            asUser,
          ]);
          return (
            await db.query(
              'SELECT exercise_id FROM public.exercises_used_by_other_accounts($1::uuid[]) AS exercise_id',
              [[mine, theirs]]
            )
          ).rows.map((r: { exercise_id: string }) => r.exercise_id);
        } finally {
          await db.query('ROLLBACK');
        }
      };
      expect(await ask(userId)).toEqual([mine]);
      expect(await ask(otherId)).toEqual([theirs]);
      expect(await ask(randomUUID())).toEqual([]);
    });

    it("never removes a library, public or another account's exercise", async () => {
      const keep = await addExercise(userId, `${word} Press`);
      const library = await addExercise(null, `${word} press`);
      const theirs = await addExercise(otherId, `${word} PRESS`);
      const shared = await addExercise(userId, `${word} Press.`, {
        isPublic: true,
      });

      for (const remove of [library, theirs]) {
        const error = await mergeExercises(userId, keep, [remove]).catch(
          (e) => e
        );
        expect(error.code).toBe('NOT_FOUND');
      }
      const error = await mergeExercises(userId, keep, [shared]).catch(
        (e) => e
      );
      expect(error.code).toBe('FORBIDDEN');
      // Nor keeps another account's private exercise.
      const keepTheirs = await mergeExercises(userId, theirs, [keep]).catch(
        (e) => e
      );
      expect(keepTheirs.code).toBe('NOT_FOUND');
      const left = await db.query(
        'SELECT COUNT(*)::int AS n FROM public.exercises WHERE id = ANY($1::uuid[])',
        [[keep, library, theirs, shared]]
      );
      expect(left.rows[0].n).toBe(4);
    });

    it('refuses to keep a hidden exercise or to merge Active Calories', async () => {
      const hidden = await addExercise(userId, `${word} Hidden`, {
        quick: true,
      });
      const dup = await addExercise(userId, `${word} hidden`);
      expect(
        (await mergeExercises(userId, hidden, [dup]).catch((e) => e)).code
      ).toBe('VALIDATION');
      const calories = await addExercise(userId, 'Active Calories');
      expect(
        (await mergeExercises(userId, dup, [calories]).catch((e) => e)).code
      ).toBe('VALIDATION');
      // Renamed, it still holds the health imports' daily entries.
      const renamed = await addExercise(userId, `${word} Daily energy`);
      await logEntry(userId, renamed, 'Active Calories', '2026-04-01', 0);
      expect(
        (await mergeExercises(userId, dup, [renamed]).catch((e) => e)).code
      ).toBe('VALIDATION');
      expect(
        (await mergeExercises(userId, renamed, [dup]).catch((e) => e)).code
      ).toBe('VALIDATION');
    });

    it('refuses to move a negative preset or plan weight off a bodyweight exercise', async () => {
      const keep = await addExercise(userId, `${word} Lat Pulldown`);
      const dup = await addExercise(userId, `${word} Assisted Pull-Up`, {
        modality: 'bodyweight_reps',
      });
      const presetId = await addPreset(userId, [dup]);
      await db.query(
        `INSERT INTO public.workout_preset_exercise_sets (workout_preset_exercise_id, set_number, reps, weight)
         SELECT id, 1, 8, -10 FROM public.workout_preset_exercises WHERE workout_preset_id = $1`,
        [presetId]
      );
      const refused = await mergeExercises(userId, keep, [dup]).catch((e) => e);
      expect(refused).toBeInstanceOf(MergeExercisesError);
      expect(refused.code).toBe('VALIDATION');
      const still = await db.query(
        'SELECT exercise_id FROM public.workout_preset_exercises WHERE workout_preset_id = $1',
        [presetId]
      );
      expect(still.rows).toEqual([{ exercise_id: dup }]);

      // A plan alone is checked too.
      const planned = await addExercise(userId, `${word} Assisted Dip`, {
        modality: 'bodyweight_reps',
      });
      const templateId = await addPlanItem(userId, planned);
      await db.query(
        `INSERT INTO public.workout_plan_assignment_sets (assignment_id, set_number, reps, weight)
         SELECT id, 1, 8, -15 FROM public.workout_plan_template_assignments WHERE template_id = $1`,
        [templateId]
      );
      const planRefused = await mergeExercises(userId, keep, [planned]).catch(
        (e) => e
      );
      expect(planRefused.code).toBe('VALIDATION');
      const plan = await db.query(
        'SELECT exercise_id FROM public.workout_plan_template_assignments WHERE template_id = $1',
        [templateId]
      );
      expect(plan.rows).toEqual([{ exercise_id: planned }]);

      // Kept as a bodyweight exercise, the assisted set stays valid.
      const bodyweight = await addExercise(userId, `${word} Pull-Up`, {
        modality: 'bodyweight_reps',
      });
      const merged = await mergeExercises(userId, bodyweight, [dup]);
      expect(merged.moved_preset_items).toBe(1);
    });

    it('updates an own hidden exercise by name, and refuses a modality its assisted sets cannot take', async () => {
      const hidden = await addExercise(userId, `${word} Ring Dip`, {
        quick: true,
        modality: 'bodyweight_reps',
      });
      const presetId = await addPreset(userId, [hidden]);
      await db.query(
        `INSERT INTO public.workout_preset_exercise_sets (workout_preset_exercise_id, set_number, reps, weight)
         SELECT id, 1, 8, -10 FROM public.workout_preset_exercises WHERE workout_preset_id = $1`,
        [presetId]
      );
      const tools = buildExerciseTools(userId, 'UTC');
      const updated = await tools.sparky_manage_exercise.execute!(
        {
          action: 'update_exercise',
          exercise_name: `${word} ring dip`,
          primary_muscles: ['triceps'],
        },
        toolOpts
      );
      expect(updated).toContain('updated');
      const refused = await tools.sparky_manage_exercise.execute!(
        {
          action: 'update_exercise',
          exercise_id: hidden,
          modality: 'weight_reps',
        },
        toolOpts
      );
      expect(refused).toContain('negative (assisted) weight');
      const row = await db.query(
        'SELECT modality, primary_muscles FROM public.exercises WHERE id = $1',
        [hidden]
      );
      expect(row.rows[0]).toEqual({
        modality: 'bodyweight_reps',
        primary_muscles: '["triceps"]',
      });
    });

    it('finds an own hidden exercise by name for the rename check', async () => {
      const visible = await addExercise(userId, `${word} Machine Row`);
      const hidden = await addExercise(userId, `${word} Cable Row`, {
        quick: true,
      });
      const tools = buildExerciseTools(userId, 'UTC');
      const result = await tools.sparky_manage_exercise.execute!(
        {
          action: 'update_exercise',
          exercise_id: visible,
          name: `${word} cable row`,
        },
        toolOpts
      );
      expect(result).toContain(
        `a hidden exercise named "${word} Cable Row" (ID: ${hidden})`
      );
    });

    it('waits for an entry being logged for the kept exercise instead of deadlocking', async () => {
      const keep = await addExercise(userId, `${word} Dip`);
      const dup = await addExercise(userId, `${word} Dips`);
      await logEntry(userId, dup, `${word} Dips`, '2026-04-04', 0);
      // A diary insert for the kept exercise: the shared lock first, then
      // the entry, whose foreign key needs the exercise row.
      const key = exerciseLockKey(keep);
      await db.query('BEGIN');
      let merge: ReturnType<typeof mergeExercises> | undefined;
      let committed = false;
      try {
        await db.query(
          'SELECT pg_advisory_xact_lock_shared(hashtextextended($1::text, 0))',
          [key]
        );
        merge = mergeExercises(userId, keep, [dup]);
        // It may fail before it is awaited below.
        merge.catch(() => {});
        // Wait until the merge is queued on that key, before any row lock.
        let waiting = false;
        for (let i = 0; i < 60 && !waiting; i++) {
          waiting =
            (
              await db.query(
                `SELECT 1 FROM pg_locks l,
                   (SELECT hashtextextended($1::text, 0) AS h) k
                 WHERE l.locktype = 'advisory' AND NOT l.granted
                   AND l.objsubid = 1
                   AND l.classid = ((k.h >> 32) & 4294967295)::oid
                   AND l.objid = (k.h & 4294967295)::oid`,
                [key]
              )
            ).rows.length > 0;
          if (!waiting) await new Promise((resolve) => setTimeout(resolve, 50));
        }
        expect(waiting).toBe(true);
        await db.query(
          `INSERT INTO public.exercise_entries
             (user_id, exercise_id, exercise_name, entry_date, duration_minutes, calories_burned)
           VALUES ($1, $2, $3, '2026-04-05', 30, 100)`,
          [userId, keep, `${word} Dip`]
        );
        await db.query('COMMIT');
        committed = true;
        const result = await merge;
        expect(result.moved_diary_entries).toBe(1);
      } finally {
        if (!committed) {
          await db.query('ROLLBACK').catch(() => {});
          await merge?.catch(() => {});
        }
      }
    });

    it('keeps the modality a moved entry was read with', async () => {
      const keep = await addExercise(userId, `${word} Pull-Up (Weighted)`);
      const dup = await addExercise(userId, `${word} Pull-Up`, {
        modality: 'bodyweight_reps',
      });
      const same = await addExercise(userId, `${word} Pullup`);
      // No modality of its own: read with its exercise's.
      const entry = await logEntry(
        userId,
        dup,
        `${word} Pull-Up`,
        '2026-04-02',
        0
      );
      const plain = await logEntry(
        userId,
        same,
        `${word} Pullup`,
        '2026-04-03',
        0
      );

      const result = await mergeExercises(userId, keep, [dup, same]);
      expect(result.other_modality_entries).toBe(1);
      const rows = await db.query(
        'SELECT id, modality FROM public.exercise_entries WHERE id = ANY($1::uuid[]) ORDER BY entry_date',
        [[entry, plain]]
      );
      expect(rows.rows).toEqual([
        { id: entry, modality: 'bodyweight_reps' },
        // Same modality as the kept exercise: still keeps its own, so a
        // later change of the kept exercise's doesn't change how it reads.
        { id: plain, modality: 'weight_reps' },
      ]);
    });
  });

  describe('update_exercise', () => {
    it("sets muscles and equipment on an own exercise and fills its entries' empty muscles", async () => {
      const id = await addExercise(userId, `${word} Chin`);
      const empty = await logEntry(userId, id, `${word} Chin`, '2026-03-01', 0);
      const set = await logEntry(userId, id, `${word} Chin`, '2026-03-02', 0, [
        'biceps',
      ]);
      const tools = buildExerciseTools(userId, 'UTC');

      const result = await tools.sparky_manage_exercise.execute!(
        {
          action: 'update_exercise',
          exercise_id: id,
          primary_muscles: ['Lats', 'biceps'],
          secondary_muscles: 'middle back, forearms',
          equipment: ['Pull-up bar'],
        },
        toolOpts
      );
      expect(result).toContain('updated');

      const row = await db.query(
        'SELECT name, category, primary_muscles, secondary_muscles, equipment FROM public.exercises WHERE id = $1',
        [id]
      );
      expect(row.rows[0]).toEqual({
        name: `${word} Chin`,
        category: 'custom',
        primary_muscles: '["lats","biceps"]',
        secondary_muscles: '["middle back","forearms"]',
        equipment: '["body only"]',
      });
      const entries = await db.query(
        'SELECT id, primary_muscles FROM public.exercise_entries WHERE id = ANY($1::uuid[]) ORDER BY entry_date',
        [[empty, set]]
      );
      expect(entries.rows).toEqual([
        { id: empty, primary_muscles: '["lats","biceps"]' },
        { id: set, primary_muscles: '["biceps"]' },
      ]);

      // An empty list clears a field; the entries keep their muscles.
      await tools.sparky_manage_exercise.execute!(
        { action: 'update_exercise', exercise_id: id, equipment: [] },
        toolOpts
      );
      const cleared = await db.query(
        'SELECT equipment, primary_muscles FROM public.exercises WHERE id = $1',
        [id]
      );
      expect(cleared.rows[0]).toEqual({
        equipment: '[]',
        primary_muscles: '["lats","biceps"]',
      });
    });

    it('fills secondary muscles alone on entries that have none', async () => {
      const id = await addExercise(userId, `${word} Farmer Carry`);
      const empty = await logEntry(
        userId,
        id,
        `${word} Farmer Carry`,
        '2026-03-05',
        0
      );
      const tagged = await logEntry(
        userId,
        id,
        `${word} Farmer Carry`,
        '2026-03-06',
        0,
        ['traps']
      );
      const tools = buildExerciseTools(userId, 'UTC');
      await tools.sparky_manage_exercise.execute!(
        {
          action: 'update_exercise',
          exercise_id: id,
          secondary_muscles: ['forearms'],
        },
        toolOpts
      );
      const entries = await db.query(
        'SELECT id, primary_muscles, secondary_muscles FROM public.exercise_entries WHERE id = ANY($1::uuid[]) ORDER BY entry_date',
        [[empty, tagged]]
      );
      expect(entries.rows).toEqual([
        { id: empty, primary_muscles: null, secondary_muscles: '["forearms"]' },
        // An entry with muscles of its own is left as logged.
        { id: tagged, primary_muscles: '["traps"]', secondary_muscles: null },
      ]);
    });

    it('fills a legacy [null] muscle list and leaves planned entries unstarted', async () => {
      const id = await addExercise(userId, `${word} Ring Row`);
      const dupe = await addExercise(userId, `${word} Ring Rows`);
      const legacy = await logEntry(
        userId,
        id,
        `${word} Ring Row`,
        '2026-03-07',
        0
      );
      const planned = await logEntry(
        userId,
        dupe,
        `${word} Ring Rows`,
        '2026-03-08',
        0
      );
      // A planned entry nobody started reads as unedited: same timestamps.
      await db.query(
        `UPDATE public.exercise_entries
         SET primary_muscles = CASE WHEN id = $1 THEN '[null]' ELSE primary_muscles END,
             created_at = '2026-03-01T00:00:00Z', updated_at = '2026-03-01T00:00:00Z'
         WHERE id = ANY($2::uuid[])`,
        [legacy, [legacy, planned]]
      );
      const tools = buildExerciseTools(userId, 'UTC');
      await tools.sparky_manage_exercise.execute!(
        {
          action: 'update_exercise',
          exercise_id: id,
          primary_muscles: ['lats'],
        },
        toolOpts
      );
      // Filled by update_exercise itself, before the merge runs.
      const afterUpdate = await db.query(
        `SELECT primary_muscles, updated_at = created_at AS unedited
         FROM public.exercise_entries WHERE id = $1`,
        [legacy]
      );
      expect(afterUpdate.rows).toEqual([
        { primary_muscles: '["lats"]', unedited: true },
      ]);
      await mergeExercises(userId, id, [dupe]);
      const entries = await db.query(
        `SELECT id, exercise_id, primary_muscles, updated_at = created_at AS unedited
         FROM public.exercise_entries WHERE id = ANY($1::uuid[]) ORDER BY entry_date`,
        [[legacy, planned]]
      );
      expect(entries.rows).toEqual([
        {
          id: legacy,
          exercise_id: id,
          primary_muscles: '["lats"]',
          unedited: true,
        },
        {
          id: planned,
          exercise_id: id,
          primary_muscles: '["lats"]',
          unedited: true,
        },
      ]);
    });

    it('fills an entry whose muscle list holds only blanks', async () => {
      const id = await addExercise(userId, `${word} Face Pull`);
      const blank = await logEntry(
        userId,
        id,
        `${word} Face Pull`,
        '2026-03-09',
        0
      );
      await db.query(
        'UPDATE public.exercise_entries SET primary_muscles = \'[""]\' WHERE id = $1',
        [blank]
      );
      const tools = buildExerciseTools(userId, 'UTC');
      await tools.sparky_manage_exercise.execute!(
        {
          action: 'update_exercise',
          exercise_id: id,
          primary_muscles: ['shoulders'],
        },
        toolOpts
      );
      const entry = await db.query(
        'SELECT primary_muscles FROM public.exercise_entries WHERE id = $1',
        [blank]
      );
      expect(entry.rows).toEqual([{ primary_muscles: '["shoulders"]' }]);
    });

    it('does not count blank kept muscles as a fill', async () => {
      const keep = await addExercise(userId, `${word} Hip Thrust`, {
        primary: [''],
      });
      const dup = await addExercise(userId, `${word} Hip Thrusts`);
      const entry = await logEntry(
        userId,
        dup,
        `${word} Hip Thrusts`,
        '2026-03-10',
        0
      );
      const result = await mergeExercises(userId, keep, [dup]);
      expect(result.filled_entry_muscles).toBe(0);
      const rows = await db.query(
        'SELECT primary_muscles FROM public.exercise_entries WHERE id = $1',
        [entry]
      );
      expect(rows.rows).toEqual([{ primary_muscles: null }]);
    });

    it('refuses to edit a library exercise', async () => {
      const library = await addExercise(null, `${word} Library Squat`);
      const tools = buildExerciseTools(userId, 'UTC');
      const result = await tools.sparky_manage_exercise.execute!(
        {
          action: 'update_exercise',
          exercise_id: library,
          primary_muscles: ['quadriceps'],
        },
        toolOpts
      );
      expect(result).toContain('FORBIDDEN');
      const row = await db.query(
        'SELECT primary_muscles FROM public.exercises WHERE id = $1',
        [library]
      );
      expect(row.rows[0].primary_muscles).toBeNull();
    });
  });
});
