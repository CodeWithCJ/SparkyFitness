/**
 * Workout counts and run totals count sessions, not exercise rows (#4062): a
 * lifting session's exercises are one workout, a run logged by hand and
 * linked to the same run synced from a watch counts once (distance from the
 * synced side), and a 3-minute walk a phone recorded is not a workout.
 *
 * Skipped unless a test database is reachable.
 */

import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { endPool } from '../db/poolManager.js';
import coachRepository from '../models/coachRepository.js';
import exerciseEntryDb from '../models/exerciseEntry.js';
import reportRepository from '../models/reportRepository.js';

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

const DAY1 = '2026-06-10';
const DAY2 = '2026-06-11';
const DAY3 = '2026-06-12';
const DAY4 = '2026-06-13';
const DAY5 = '2026-06-14';
const DAY6 = '2026-06-15';
const DAY7 = '2026-06-16';

describe.runIf(RUN)('workout session counts', () => {
  const db = ownerClient();
  const userId = randomUUID();
  const linkId = randomUUID();
  const otherLinkId = randomUUID();
  const walkLinkId = randomUUID();
  const liftLinkId = randomUUID();
  const laterRunLinkId = randomUUID();
  const presetLinkId = randomUUID();
  const presetRunLinkId = randomUUID();
  const otherUserId = randomUUID();

  const addPreset = async (day: string, source: string) =>
    (
      await db.query(
        `INSERT INTO public.exercise_preset_entries
           (user_id, name, entry_date, source, created_by_user_id)
         VALUES ($1, 'Session', $2, $3, $1) RETURNING id`,
        [userId, day, source]
      )
    ).rows[0].id as string;

  const addEntry = async (
    name: string,
    day: string,
    values: {
      source: string;
      duration: number;
      distance?: number;
      presetId?: string;
      linkId?: string;
      steps?: number;
      excludeFromVo2?: boolean;
      userId?: string;
      notes?: string;
      caloriesApplied?: number;
      avgHeartRate?: number;
    }
  ) => {
    await db.query(
      `INSERT INTO public.exercise_entries
         (user_id, exercise_name, entry_date, source, duration_minutes,
          calories_burned, distance, exercise_preset_entry_id, calorie_link_id,
          steps, exclude_from_vo2_estimate, notes, calories_applied,
          avg_heart_rate)
       VALUES ($1, $2, $3, $4, $5, 100, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        values.userId ?? userId,
        name,
        day,
        values.source,
        values.duration,
        values.distance ?? null,
        values.presetId ?? null,
        values.linkId ?? null,
        values.steps ?? null,
        values.excludeFromVo2 ?? false,
        values.notes ?? null,
        values.caloriesApplied ?? null,
        values.avgHeartRate ?? null,
      ]
    );
  };

  const cleanUp = async () => {
    await db.query('DELETE FROM public.exercise_entries WHERE user_id = $1', [
      userId,
    ]);
    await db.query(
      'DELETE FROM public.exercise_preset_entries WHERE user_id = $1',
      [userId]
    );
    await db.query('DELETE FROM public.exercise_entries WHERE user_id = $1', [
      otherUserId,
    ]);
    await db.query('DELETE FROM public."user" WHERE id = ANY($1)', [
      [userId, otherUserId],
    ]);
  };

  beforeAll(async () => {
    await db.connect();
    await db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [userId, `session-counts-${userId}@example.test`]
    );
    await db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [otherUserId, `session-counts-${otherUserId}@example.test`]
    );
    try {
      // Day 1: a lifting session of three exercises logged by hand, a run
      // logged by hand and linked to the same run synced from the phone, a
      // 3-minute walk the phone recorded, and the daily Active Calories row.
      const lift = await addPreset(DAY1, 'manual');
      for (const name of ['Bench Press', 'Row', 'Squat']) {
        await addEntry(name, DAY1, {
          source: 'manual',
          duration: 20,
          presetId: lift,
        });
      }
      await addEntry('Running', DAY1, {
        source: 'manual',
        duration: 25,
        distance: 2.82,
        linkId,
        steps: 3000,
        excludeFromVo2: true,
        notes: 'Week 3, easy pace',
        avgHeartRate: 160,
        // The link counted the synced side's calories.
        caloriesApplied: 0,
      });
      await addEntry('Running', DAY1, {
        source: 'HealthKit',
        duration: 24,
        distance: 2.85,
        linkId,
        steps: 3100,
        caloriesApplied: 100,
        // A strap that dropped out reports 0, which counts as none.
        avgHeartRate: 0,
      });
      await addEntry('Walking', DAY1, {
        source: 'HealthKit',
        duration: 3,
        distance: 0.08,
      });
      await addEntry('Active Calories', DAY1, {
        source: 'HealthKit',
        duration: 0,
      });
      // Day 2: a synced run, and a synced strength session stored as one
      // short entry per exercise.
      await addEntry('Running', DAY2, {
        source: 'HealthKit',
        duration: 30,
        distance: 5,
      });
      const garmin = await addPreset(DAY2, 'garmin');
      for (const name of ['Curl', 'Press', 'Lunge']) {
        await addEntry(name, DAY2, {
          source: 'garmin',
          duration: 3,
          presetId: garmin,
        });
      }
      // Day 3: a short exercise logged by hand (source in another case), a
      // synced session with no length, one of exactly 5 minutes, a 4-minute
      // synced walk, and a logged run linked to a synced entry that has a
      // distance but no duration, so it is no run candidate itself.
      await addEntry('Plank', DAY3, { source: 'Manual ', duration: 3 });
      // Also logged in the app: a tab after the source, a plan exercise, and a workout started
      // from a stored preset (source 'Workout Preset').
      await addEntry('Side Plank', DAY3, { source: 'manual\t', duration: 3 });
      await addEntry('Bird Dog', DAY3, { source: 'Workout Plan', duration: 3 });
      const fromPreset = await addPreset(DAY3, 'manual');
      await addEntry('Hollow Hold', DAY3, {
        source: 'Workout Preset',
        duration: 3,
        presetId: fromPreset,
      });
      await addEntry('Yoga', DAY3, { source: 'garmin', duration: 0 });
      await addEntry('Rowing', DAY3, { source: 'garmin', duration: 5 });
      await addEntry('Walking', DAY3, { source: 'HealthKit', duration: 4 });
      // A synced session with one entry of no length and one of 3 minutes.
      const mixed = await addPreset(DAY3, 'garmin');
      await addEntry('Stretch', DAY3, {
        source: 'garmin',
        duration: 0,
        presetId: mixed,
      });
      await addEntry('Mobility', DAY3, {
        source: 'garmin',
        duration: 3,
        presetId: mixed,
      });
      await addEntry('Running', DAY3, {
        source: 'manual',
        duration: 22,
        distance: 4.1,
        linkId: otherLinkId,
      });
      await addEntry('Running', DAY3, {
        source: 'HealthKit',
        duration: 0,
        distance: 4,
        linkId: otherLinkId,
      });
      // Day 4: a run logged by hand linked to a synced walk; a walk is no
      // run, so the logged run must not be dropped for it.
      await addEntry('Running', DAY4, {
        source: 'manual',
        duration: 20,
        distance: 3.3,
        linkId: walkLinkId,
      });
      await addEntry('Walking', DAY4, {
        source: 'HealthKit',
        duration: 15,
        distance: 1,
        linkId: walkLinkId,
      });
      // Day 4 also: a logged lifting session linked to the watch recording,
      // with an exercise added to it after the link was made (no link on it).
      const linkedLift = await addPreset(DAY4, 'manual');
      await addEntry('Deadlift', DAY4, {
        source: 'manual',
        duration: 15,
        presetId: linkedLift,
        linkId: liftLinkId,
      });
      await addEntry('Strength', DAY4, {
        source: 'HealthKit',
        duration: 40,
        linkId: liftLinkId,
      });
      await addEntry('Pull-up', DAY4, {
        source: 'manual',
        duration: 10,
        presetId: linkedLift,
      });
      await addEntry('Row', DAY4, {
        source: 'Workout Preset',
        duration: 5,
        presetId: linkedLift,
      });
      // Day 5: a logged session linked to a synced run, and the run itself
      // added to the logged session after the link was made (no link on it).
      const laterRun = await addPreset(DAY5, 'manual');
      await addEntry('Warm-up', DAY5, {
        source: 'manual',
        duration: 5,
        presetId: laterRun,
        linkId: laterRunLinkId,
      });
      await addEntry('Running', DAY5, {
        source: 'HealthKit',
        duration: 20,
        distance: 3.1,
        linkId: laterRunLinkId,
        avgHeartRate: 150,
      });
      await addEntry('Running', DAY5, {
        source: 'manual',
        duration: 20,
        distance: 3,
        presetId: laterRun,
        avgHeartRate: 170,
      });
      // The same run once more as a plan exercise: logged in the app too.
      await addEntry('Running', DAY5, {
        source: 'Workout Plan',
        duration: 20,
        distance: 3.05,
        presetId: laterRun,
      });
      // Day 6: a logged exercise linked to a synced recording with no
      // duration, and an exercise from a stored preset in the same session.
      // The preset exercise is logged in the app, so it must not stand in
      // for the synced side and hide the logged exercise's minutes.
      const presetSession = await addPreset(DAY6, 'manual');
      await addEntry('Squat', DAY6, {
        source: 'manual',
        duration: 20,
        presetId: presetSession,
        linkId: presetLinkId,
      });
      await addEntry('Strength', DAY6, {
        source: 'HealthKit',
        duration: 0,
        linkId: presetLinkId,
      });
      await addEntry('Lunge', DAY6, {
        source: 'Workout Preset',
        duration: 10,
        presetId: presetSession,
      });
      // Day 7: a logged run linked to a run started from a stored preset.
      // The link service takes a preset entry with a source_id (it gets the
      // library exercise's on an exercise swap) as the synced side, so the
      // pair must still count once.
      await addEntry('Running', DAY7, {
        source: 'manual',
        duration: 30,
        distance: 5,
        steps: 5000,
        linkId: presetRunLinkId,
      });
      await addEntry('Running', DAY7, {
        source: 'Workout Preset',
        duration: 31,
        distance: 5.1,
        steps: 5100,
        linkId: presetRunLinkId,
      });
      // Another user's session on day 1 must not count.
      await addEntry('Running', DAY1, {
        source: 'HealthKit',
        duration: 30,
        distance: 6,
        userId: otherUserId,
      });
    } catch (error) {
      await cleanUp();
      throw error;
    }
  });

  afterAll(async () => {
    await cleanUp();
    await db.end();
    await endPool();
  });

  it('counts each session once in workout_count and total_workouts', async () => {
    const range = await coachRepository.getExerciseAggregates(
      userId,
      DAY1,
      DAY2
    );
    expect(range.workout_count).toBe(4);
    // Eleven entries of 100 kcal, but the link counts the run's calories once.
    expect(Number(range.total_calories_burned)).toBe(1000);
    const trends = await coachRepository.get30DayExerciseAggregates(
      userId,
      DAY2
    );
    expect(trends.total_workouts).toBe(4);
    expect(trends.active_days).toBe(2);
  });

  it('counts sessions per day and the linked run once in the daily totals', async () => {
    const rows = await exerciseEntryDb.getDailyExerciseTotalsRange(
      userId,
      DAY1,
      DAY2
    );
    const byDate = Object.fromEntries(
      rows.map((r: { entry_date: string }) => [r.entry_date, r])
    );
    expect(byDate[DAY1].entry_count).toBe(2);
    expect(byDate[DAY1].distance).toBeCloseTo(2.93, 5);
    expect(byDate[DAY1].duration_minutes).toBe(87);
    expect(byDate[DAY1].steps).toBe(3100);
    expect(byDate[DAY2].entry_count).toBe(2);
    expect(byDate[DAY2].distance).toBe(5);
  });

  it('counts short logged, unlengthed and 5-minute synced sessions, not a 4-minute walk', async () => {
    const rows = await exerciseEntryDb.getDailyExerciseTotalsRange(
      userId,
      DAY3,
      DAY3
    );
    expect(rows[0].entry_count).toBe(8);
    const range = await coachRepository.getExerciseAggregates(
      userId,
      DAY3,
      DAY3
    );
    expect(range.workout_count).toBe(8);
  });

  it('keeps an exercise added after linking in the linked session', async () => {
    const rows = await exerciseEntryDb.getDailyExerciseTotalsRange(
      userId,
      DAY4,
      DAY4
    );
    // The run linked to a walk, and the linked lifting session.
    expect(rows[0].entry_count).toBe(2);
    // The walk's 15 minutes stand for the run linked to it; the synced 40
    // minutes stand for the whole lifting session, the added exercises too
    // (one logged by hand, one from a stored preset).
    expect(rows[0].duration_minutes).toBe(55);
  });

  it('does not let a preset exercise stand in for the synced side', async () => {
    const rows = await exerciseEntryDb.getDailyExerciseTotalsRange(
      userId,
      DAY6,
      DAY6
    );
    expect(rows[0].entry_count).toBe(1);
    expect(rows[0].duration_minutes).toBe(30);
  });

  it('keeps the link roles when a preset run is the synced side', async () => {
    const rows = await exerciseEntryDb.getDailyExerciseTotalsRange(
      userId,
      DAY7,
      DAY7
    );
    expect(rows[0].entry_count).toBe(1);
    expect(rows[0].duration_minutes).toBe(31);
    expect(rows[0].distance).toBeCloseTo(5.1);
    expect(rows[0].steps).toBe(5100);
    const runs = await reportRepository.getRunCandidates(userId, DAY7, DAY7);
    expect(runs.map((run: { distanceKm: number }) => run.distanceKm)).toEqual([
      5.1,
    ]);
  });

  it('lists the linked run once for run_review, with the synced distance', async () => {
    const runs = (
      await reportRepository.getRunCandidates(userId, DAY1, DAY5)
    ).filter(
      (run: { exerciseName: string | null }) => run.exerciseName === 'Running'
    );
    expect(
      runs.map((run: { day: string; distanceKm: number }) => [
        run.day,
        run.distanceKm,
      ])
    ).toEqual([
      [DAY1, 2.85],
      [DAY2, 5],
      // The synced side has no duration, so the logged run stays.
      [DAY3, 4.1],
      // Linked to a walk, not to a run: the logged run stays.
      [DAY4, 3.3],
      // Added to the linked session later: the synced run stands for it.
      [DAY5, 3.1],
    ]);
    // The synced run keeps the VO2 exclusion set on the logged one, but not
    // its notes, which could change the sport it is read as.
    expect(runs[0].excludeFromVo2).toBe(true);
    expect(runs[0].notes).toBeNull();
    // The synced run has no heart rate, so it takes the logged run's; one
    // that has its own keeps it.
    expect(runs[0].avgHeartRate).toBe(160);
    expect(runs[4].avgHeartRate).toBe(150);
  });
});
