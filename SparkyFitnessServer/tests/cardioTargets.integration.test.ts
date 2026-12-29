/**
 * Cardio targets (#4344) against a real database: a preset keeps its pace and
 * RPE targets, a workout logged from it carries them as the plan of each set,
 * and later saves and template edits leave that plan alone.
 *
 * Skipped unless a test database is reachable.
 */

import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { endPool } from '../db/poolManager.js';
import exerciseEntryDb from '../models/exerciseEntry.js';
import workoutPresetRepository from '../models/workoutPresetRepository.js';
import exerciseService from '../services/exerciseService.js';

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
const DAY = '2026-11-12';
const PLAN = { duration: 720, distance: 2.414016, pace: 298.26, rpe: 8 };

describe.runIf(RUN)('cardio targets', () => {
  let db: pg.Client;
  const userId = randomUUID();
  const exerciseId = randomUUID();
  let presetId: number;

  const presetExercises = (targetPace: number) => [
    {
      exercise_id: exerciseId,
      sort_order: 0,
      sets: [
        {
          set_number: 1,
          set_type: 'normal',
          duration: 720,
          distance: 2.414016,
          target_pace: targetPace,
          target_rpe: 8,
        },
        { set_number: 2, set_type: 'normal' },
      ],
    },
  ];

  beforeAll(async () => {
    db = ownerClient();
    await db.connect();
    await db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [userId, `cardio-targets-${userId}@example.test`]
    );
    await db.query(
      `INSERT INTO public.exercises (id, user_id, name, category, calories_per_hour, modality, source)
       VALUES ($1, $2, 'Easy Run', 'cardio', 600, 'duration_distance', 'custom')`,
      [exerciseId, userId]
    );
    const preset = await workoutPresetRepository.createWorkoutPreset({
      user_id: userId,
      name: 'Tempo run',
      exercises: presetExercises(298.26),
    } as never);
    presetId = preset.id;
  });

  afterAll(async () => {
    try {
      for (const table of [
        'exercise_preset_entries',
        'exercise_entries',
        'workout_presets',
        'exercises',
      ]) {
        await db.query(`DELETE FROM public.${table} WHERE user_id = $1`, [
          userId,
        ]);
      }
      await db.query('DELETE FROM public."user" WHERE id = $1', [userId]);
    } finally {
      // Close the connections even when a cleanup statement fails.
      await db.end();
      await endPool();
    }
  });

  it('keeps the plan of a logged set through saves and template edits', async () => {
    const preset = await workoutPresetRepository.getWorkoutPresetById(
      presetId,
      userId
    );
    expect(preset.exercises[0].sets[0]).toMatchObject({
      target_pace: 298.26,
      target_rpe: 8,
    });

    const session = await exerciseService.logWorkoutPresetGrouped(
      userId,
      userId,
      presetId,
      DAY,
      { source: 'manual' }
    );
    const entry = session!.exercises[0]!;
    expect(entry.sets.map((set) => set.planned)).toEqual([PLAN, null]);

    await workoutPresetRepository.updateWorkoutPreset(presetId, userId, {
      exercises: presetExercises(400),
    } as never);

    // A live save from an app that does not know the field.
    const sent = {
      id: entry.sets[0]!.id,
      set_number: 1,
      set_type: 'normal',
      duration: 700,
      distance: 2.414016,
    };
    await db.query('BEGIN');
    await exerciseEntryDb._reconcileExerciseEntrySetsWithClient(db, entry.id, [
      sent,
      { ...sent, id: undefined, set_number: 2, planned: { pace: 300 } },
    ]);
    await db.query('COMMIT');
    let stored = await exerciseEntryDb.getExerciseEntryById(entry.id, userId);
    expect(stored.sets.map((set: { planned: unknown }) => set.planned)).toEqual(
      [PLAN, { pace: 300 }]
    );

    // The diary editor replaces the rows.
    await db.query('BEGIN');
    await exerciseEntryDb._updateExerciseEntryWithClient(
      db as never,
      entry.id,
      userId,
      {
        sets: [
          { ...sent, id: stored.sets[0].id },
          { ...sent, id: stored.sets[1].id, set_number: 2, planned: null },
        ],
      },
      userId,
      undefined
    );
    await db.query('COMMIT');
    stored = await exerciseEntryDb.getExerciseEntryById(entry.id, userId);
    expect(stored.sets.map((set: { planned: unknown }) => set.planned)).toEqual(
      [PLAN, null]
    );
  });
});
