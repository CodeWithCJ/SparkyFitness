/**
 * A note the person writes on a synced workout must survive the next sync of
 * that workout (#3467). The edit goes through the diary update, which marks
 * `notes` in `manual_fields`; a re-sent workout is then updated in place by
 * its source_id and that field is left alone. Workouts nobody edited keep
 * following the source, and a workout removed at the source is still deleted.
 *
 * Drives the real Apple Health / Health Connect path (`processHealthData`),
 * the Oura processor and the Garmin processor against a test database. Skipped unless a `*test*`
 * database is reachable.
 */

import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { endPool } from '../db/poolManager.js';
import measurementService from '../services/measurementService.js';
import { updateExerciseEntry } from '../services/exerciseService.js';
import { processOuraWorkouts } from '../integrations/oura/ouraDataProcessor.js';
import { processActivitiesAndWorkouts } from '../services/garmin/garminActivityProcessor.js';
import type { OuraWorkout } from '../integrations/oura/ouraService.js';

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
  if (process.env.SKIP_RLS_MATRIX === '1') return false;
  if (!process.env.SPARKY_FITNESS_DB_HOST) return false;
  // Only run against a test database.
  if (!/(^|[_-])test([_-]|$)/i.test(process.env.SPARKY_FITNESS_DB_NAME ?? ''))
    return false;
  const probe = ownerClient();
  try {
    await probe.connect();
    await probe.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    await probe.end().catch(() => {});
  }
}

const RUN = await isDbReachable();

interface EntryRow {
  id: string;
  source_id: string | null;
  notes: string | null;
  calories_burned: number;
  manual_fields: string[] | null;
}

describe.runIf(RUN)('a note on a synced workout survives a re-sync', () => {
  let db: pg.Client;
  const userId = randomUUID();

  const entryBySourceId = async (
    source: string,
    sourceId: string
  ): Promise<EntryRow | undefined> =>
    (
      await db.query<EntryRow>(
        `SELECT id, source_id, notes, manual_fields,
                calories_burned::float AS calories_burned
         FROM public.exercise_entries
         WHERE user_id = $1 AND source = $2 AND source_id = $3`,
        [userId, source, sourceId]
      )
    ).rows[0];

  const detailCount = async (entryId: string): Promise<number> =>
    Number(
      (
        await db.query<{ count: string }>(
          `SELECT count(*) FROM public.exercise_entry_activity_details
           WHERE exercise_entry_id = $1`,
          [entryId]
        )
      ).rows[0]?.count ?? 0
    );

  const writeNote = (entryId: string, notes: string) =>
    updateExerciseEntry(userId, userId, entryId, { notes });

  beforeAll(async () => {
    db = ownerClient();
    await db.connect();
    await db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [userId, `synced-workout-notes-${userId}@example.test`]
    );
  });

  afterAll(async () => {
    await db.query(
      `DELETE FROM public.exercise_entry_activity_details
       WHERE exercise_entry_id IN (
         SELECT id FROM public.exercise_entries WHERE user_id = $1
       )`,
      [userId]
    );
    await db.query(
      `DELETE FROM public.exercise_entry_activity_details
       WHERE exercise_preset_entry_id IN (
         SELECT id FROM public.exercise_preset_entries WHERE user_id = $1
       )`,
      [userId]
    );
    await db.query('DELETE FROM public.exercise_entries WHERE user_id = $1', [
      userId,
    ]);
    await db.query(
      'DELETE FROM public.exercise_preset_entries WHERE user_id = $1',
      [userId]
    );
    await db.query('DELETE FROM public.workout_presets WHERE user_id = $1', [
      userId,
    ]);
    await db.query('DELETE FROM public.exercises WHERE user_id = $1', [userId]);
    await db.query('DELETE FROM public."user" WHERE id = $1', [userId]);
    await db.end();
    await endPool();
  });

  describe.each([
    ['HealthKit', '2026-02-02'],
    ['Health Connect', '2026-02-03'],
  ])('%s workouts', (source, date) => {
    const run = (sourceId: string, caloriesBurned: number) => ({
      type: 'Workout',
      source,
      source_id: sourceId,
      activityType: 'Running',
      caloriesBurned,
      duration: 1800,
      date,
    });
    const sync = async (payload: Record<string, unknown>[]) => {
      const result = await measurementService.processHealthData(
        payload,
        userId,
        userId
      );
      expect(result.errors).toEqual([]);
    };

    it('keeps the edited note and entry, and still updates the rest', async () => {
      const edited = `${source}-run-edited`;
      const untouched = `${source}-run-untouched`;
      await sync([run(edited, 300), run(untouched, 200)]);

      const before = await entryBySourceId(source, edited);
      expect(before).toBeDefined();
      await writeNote(before!.id, 'Easy pace, new shoes');

      // The phone sends the same workouts again, with new calories.
      await sync([run(edited, 320), run(untouched, 210)]);

      const after = await entryBySourceId(source, edited);
      expect(after?.id).toBe(before!.id);
      expect(after?.notes).toBe('Easy pace, new shoes');
      expect(after?.manual_fields).toContain('notes');
      // Fields the person did not edit keep following the source.
      expect(after?.calories_burned).toBe(320);

      const other = await entryBySourceId(source, untouched);
      expect(other?.notes).toMatch(/^Source: /);
      expect(other?.calories_burned).toBe(210);
    });

    it('still deletes a workout removed at the source', async () => {
      const kept = `${source}-run-kept`;
      const removed = `${source}-run-removed`;
      await sync([run(kept, 300), run(removed, 250)]);
      const removedEntry = await entryBySourceId(source, removed);
      await writeNote(removedEntry!.id, 'Will be gone');

      // The next sync of that day no longer carries the removed workout.
      await sync([run(kept, 300)]);

      expect(await entryBySourceId(source, kept)).toBeDefined();
      expect(await entryBySourceId(source, removed)).toBeUndefined();
    });
  });

  describe('Oura workouts', () => {
    const ouraWorkout = (
      id: string,
      calories: number,
      start = '2026-02-05T07:00:00+00:00'
    ): OuraWorkout =>
      ({
        id,
        activity: 'running',
        calories,
        day: '2026-02-05',
        distance: 5000,
        start_datetime: start,
        end_datetime: start.replace('07:00', '07:40'),
        intensity: 'moderate',
        label: null,
        source: 'manual',
      }) as unknown as OuraWorkout;

    it('keeps the edited note, the entry and a single detail row', async () => {
      await processOuraWorkouts(
        userId,
        userId,
        [ouraWorkout('oura-1', 300), ouraWorkout('oura-gone', 100)],
        'UTC'
      );
      const before = await entryBySourceId('Oura', 'oura-1');
      expect(before).toBeDefined();
      expect(await detailCount(before!.id)).toBe(1);
      await writeNote(before!.id, 'Felt heavy, poor sleep');

      await processOuraWorkouts(
        userId,
        userId,
        [ouraWorkout('oura-1', 330)],
        'UTC'
      );

      const after = await entryBySourceId('Oura', 'oura-1');
      expect(after?.id).toBe(before!.id);
      expect(after?.notes).toBe('Felt heavy, poor sleep');
      expect(after?.calories_burned).toBe(330);
      // The detail row is replaced, not added again.
      expect(await detailCount(after!.id)).toBe(1);
      // The workout no longer sent for that day is removed.
      expect(await entryBySourceId('Oura', 'oura-gone')).toBeUndefined();
    });
  });
  describe('Garmin activities', () => {
    const day = '2026-02-07';
    const run = (activityId: number, calories: number) => ({
      activity: {
        activityId,
        activityName: 'Morning Run',
        startTimeLocal: `${day}T07:00:00.0`,
        duration: 1800,
        calories,
        activityType: { typeKey: 'running' },
      },
    });
    const strength = (activityId: number, exercises: string[]) => ({
      activity: {
        activityId,
        activityName: 'Gym',
        startTimeLocal: `${day}T18:00:00.0`,
        active_calories: 200,
        summarizedExerciseSets: exercises.map((category) => ({
          category,
          sets: 2,
          reps: 20,
          duration: 300,
        })),
      },
      exercise_sets: { exerciseSets: [] },
    });
    const sync = (activities: unknown[]) =>
      processActivitiesAndWorkouts(userId, { activities }, day, day, 'UTC');

    const sessionRow = async (activityId: number) =>
      (
        await db.query<{ id: string; notes: string | null }>(
          `SELECT id, notes FROM public.exercise_preset_entries
           WHERE user_id = $1 AND source = 'garmin' AND source_id = $2`,
          [userId, String(activityId)]
        )
      ).rows[0];

    it('keeps an edited run note and its single detail row, and removes deleted activities', async () => {
      await sync([run(9001, 400), run(9002, 100)]);
      const before = await entryBySourceId('garmin', '9001');
      expect(before).toBeDefined();
      await writeNote(before!.id, 'Tempo, felt strong');

      await sync([run(9001, 420)]);

      const after = await entryBySourceId('garmin', '9001');
      expect(after?.id).toBe(before!.id);
      expect(after?.notes).toBe('Tempo, felt strong');
      expect(after?.calories_burned).toBe(420);
      expect(await detailCount(after!.id)).toBe(1);
      expect(await entryBySourceId('garmin', '9002')).toBeUndefined();
    });

    it('keeps a strength session, its notes and its entries, and drops an exercise Garmin no longer sends', async () => {
      await sync([strength(9100, ['BENCH_PRESS', 'SQUAT'])]);
      const session = await sessionRow(9100);
      expect(session).toBeDefined();
      await db.query(
        `UPDATE public.exercise_preset_entries SET notes = 'Deload week'
         WHERE id = $1`,
        [session!.id]
      );
      const bench = await entryBySourceId('garmin', '9100_0');
      await writeNote(bench!.id, 'Left shoulder tight');

      await sync([strength(9100, ['BENCH_PRESS'])]);

      const sessionAfter = await sessionRow(9100);
      expect(sessionAfter?.id).toBe(session!.id);
      expect(sessionAfter?.notes).toBe('Deload week');
      const benchAfter = await entryBySourceId('garmin', '9100_0');
      expect(benchAfter?.id).toBe(bench!.id);
      expect(benchAfter?.notes).toBe('Left shoulder tight');
      expect(await entryBySourceId('garmin', '9100_1')).toBeUndefined();
    });
  });
});
