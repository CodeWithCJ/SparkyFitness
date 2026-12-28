/**
 * The aggregates behind sparky_get_health_summary, sparky_get_30_day_trends,
 * sparky_get_daily_exercise_totals and sparky_get_daily_report, run against
 * real rows: nutrition averages are per logged day and agree with
 * sparky_get_nutrition_summary, a device's daily "Active Calories" row is not a
 * workout, and the daily steps total comes back as a number.
 *
 * The trailing windows behind sparky_analyze_trends and sparky_detect_patterns
 * cover exactly `days` days ending on the caller's today, so planned
 * (future-dated) food and weight do not count.
 *
 * The coach signals for steps, mood and symptoms read only the person's own
 * manual entries up to today.
 *
 * Two "did not help" on different questions that overlap both mute theirs, and
 * the direction a question last reported goes by send time, not local day.
 *
 * Marking a coach's thread read up to a message leaves later ones unread.
 *
 * Skipped unless a test database is reachable.
 */

import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { endPool } from '../db/poolManager.js';
import { buildCoachTools } from '../ai/tools/coachTools.js';
import aiCoachRepository from '../models/aiCoachRepository.js';
import coachRepository from '../models/coachRepository.js';
import coachSignalRepository from '../models/coachSignalRepository.js';
import compareRepository from '../models/compareRepository.js';
import exerciseEntryDb from '../models/exerciseEntry.js';
import reportRepository from '../models/reportRepository.js';
import { reactToNudge } from '../services/coachService.js';
import { raceWrites } from './helpers/raceGate.js';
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

describe.runIf(RUN)('chatbot coach and exercise aggregates', () => {
  const db = ownerClient();
  const userId = randomUUID();
  let mealTypeId: string;

  const addFood = async (
    entryDate: string,
    per100: { calories: number; protein: number; carbs: number; fat: number },
    quantity = 100
  ) => {
    await db.query(
      `INSERT INTO public.food_entries
         (user_id, meal_type_id, entry_date, food_name, quantity, unit,
          serving_size, serving_unit, calories, protein, carbs, fat)
       VALUES ($1, $2, $3, 'Test food', $4, 'g', 100, 'g', $5, $6, $7, $8)`,
      [
        userId,
        mealTypeId,
        entryDate,
        quantity,
        per100.calories,
        per100.protein,
        per100.carbs,
        per100.fat,
      ]
    );
  };

  const addExercise = async (name: string) =>
    (
      await db.query(
        `INSERT INTO public.exercises (user_id, name, source, category)
         VALUES ($1, $2, 'custom', 'custom') RETURNING id`,
        [userId, name]
      )
    ).rows[0].id as string;

  const addExerciseEntry = async (
    exerciseId: string | null,
    name: string | null,
    entryDate: string,
    values: {
      duration: number;
      calories: number;
      distance?: number;
      steps?: number;
    }
  ) => {
    await db.query(
      `INSERT INTO public.exercise_entries
         (user_id, exercise_id, exercise_name, entry_date, duration_minutes,
          calories_burned, distance, steps)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        userId,
        exerciseId,
        name,
        entryDate,
        values.duration,
        values.calories,
        values.distance ?? null,
        values.steps ?? null,
      ]
    );
  };

  const cleanUp = async () => {
    await db.query('DELETE FROM public.exercise_entries WHERE user_id = $1', [
      userId,
    ]);
    await db.query('DELETE FROM public.exercises WHERE user_id = $1', [userId]);
    await db.query('DELETE FROM public.food_entries WHERE user_id = $1', [
      userId,
    ]);
    await db.query('DELETE FROM public."user" WHERE id = $1', [userId]);
  };

  beforeAll(async () => {
    await db.connect();
    const mealType = await db.query(
      'SELECT id FROM public.meal_types WHERE user_id IS NULL ORDER BY name LIMIT 1'
    );
    if (!mealType.rows[0]) {
      throw new Error('No default meal type seeded; run the migrations first.');
    }
    mealTypeId = mealType.rows[0].id;
    await db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [userId, `coach-aggregates-${userId}@example.test`]
    );

    try {
      // Day 1: three entries, 100 g protein in total. Day 2: one entry of
      // 150 g of a food with 40 g protein per 100 g, so 60 g protein.
      await addFood('2026-06-01', {
        calories: 300,
        protein: 30,
        carbs: 10,
        fat: 5,
      });
      await addFood('2026-06-01', {
        calories: 300,
        protein: 30,
        carbs: 10,
        fat: 5,
      });
      await addFood('2026-06-01', {
        calories: 400,
        protein: 40,
        carbs: 10,
        fat: 5,
      });
      await addFood(
        '2026-06-02',
        { calories: 400, protein: 40, carbs: 20, fat: 10 },
        150
      );

      // Day 1: the device's daily Active Calories row plus a lifting session.
      // Day 2: a run, and a workout with no name (still a workout).
      // Day 3: only the Active Calories row, a rest day.
      const activeCalories = await addExercise('Active Calories');
      const bench = await addExercise('Bench Press');
      const running = await addExercise('Running');
      await addExerciseEntry(activeCalories, 'Active Calories', '2026-06-01', {
        duration: 0,
        calories: 500,
      });
      await addExerciseEntry(bench, 'Bench Press', '2026-06-01', {
        duration: 45,
        calories: 200,
      });
      await addExerciseEntry(running, 'Running', '2026-06-02', {
        duration: 25.5,
        calories: 250,
        distance: 3.01,
        steps: 3500,
      });
      await addExerciseEntry(null, null, '2026-06-02', {
        duration: 10,
        calories: 50,
      });
      await addExerciseEntry(activeCalories, 'Active Calories', '2026-06-03', {
        duration: 0,
        calories: 400,
      });
    } catch (error) {
      await cleanUp();
      throw error;
    }
  });

  afterAll(async () => {
    try {
      await cleanUp();
    } finally {
      await db.end();
      await endPool();
    }
  });

  it('averages nutrition per logged day and agrees with the nutrition summary', async () => {
    const tools = buildCoachTools(userId, 'UTC');
    const text = (await tools.sparky_get_health_summary.execute!(
      { start_date: '2026-06-01', end_date: '2026-06-07' },
      toolOpts
    )) as string;
    const summary = JSON.parse(text.slice(text.indexOf('{')));

    expect(summary.nutrition).toEqual({
      total_calories: 1600,
      days_logged: 2,
      avg_daily_calories: 800,
      avg_daily_protein: 80,
      avg_daily_carbs: 30,
      avg_daily_fat: 15,
      entry_count: 4,
    });

    const days = await reportRepository.getDailyNutritionTotalsRange(
      userId,
      '2026-06-01',
      '2026-06-07'
    );
    const protein = days.reduce(
      (sum: number, day: { protein: number }) => sum + Number(day.protein),
      0
    );
    expect(
      summary.nutrition.avg_daily_protein * summary.nutrition.days_logged
    ).toBeCloseTo(protein, 1);
    // Lets callers tell food days from supplement-only days.
    expect(
      days.reduce(
        (sum: number, day: { food_entry_count: unknown }) =>
          sum + Number(day.food_entry_count),
        0
      )
    ).toBe(summary.nutrition.entry_count);
    expect(summary.fitness.workout_count).toBe(3);
  });

  it('does not count Active Calories rows as workouts in the health summary', async () => {
    const row = await coachRepository.getExerciseAggregates(
      userId,
      '2026-06-01',
      '2026-06-03'
    );
    expect(row.workout_count).toBe(3);
  });

  it('does not count Active Calories rows as workouts or active days over 30 days', async () => {
    const row = await coachRepository.get30DayExerciseAggregates(
      userId,
      '2026-06-03'
    );
    expect(row.total_workouts).toBe(3);
    expect(row.active_days).toBe(2);
  });

  it('counts only workouts per day and returns the daily totals as numbers', async () => {
    const rows = await exerciseEntryDb.getDailyExerciseTotalsRange(
      userId,
      '2026-06-01',
      '2026-06-03'
    );
    const byDate = Object.fromEntries(
      rows.map((r: { entry_date: string }) => [r.entry_date, r])
    );

    expect(byDate['2026-06-01'].entry_count).toBe(1);
    expect(byDate['2026-06-02'].entry_count).toBe(2);
    // A rest day keeps its row, so the device's calories stay visible.
    expect(byDate['2026-06-03'].entry_count).toBe(0);
    expect(byDate['2026-06-03'].calories_burned).toBe(400);

    const runDay = byDate['2026-06-02'];
    expect(runDay.steps).toBe(3500);
    expect(runDay.distance).toBe(3.01);
    expect(runDay.duration_minutes).toBe(35.5);
    expect(runDay.calories_burned).toBe(300);
  });
});

describe.runIf(RUN)('coach trailing windows end on today', () => {
  const db = ownerClient();
  const userId = randomUUID();
  const today = '2026-06-10';

  const cleanUp = async () => {
    await db.query('DELETE FROM public.food_entries WHERE user_id = $1', [
      userId,
    ]);
    await db.query(
      'DELETE FROM public.check_in_measurements WHERE user_id = $1',
      [userId]
    );
    await db.query('DELETE FROM public."user" WHERE id = $1', [userId]);
  };

  beforeAll(async () => {
    await db.connect();
    const mealType = await db.query(
      'SELECT id FROM public.meal_types WHERE user_id IS NULL ORDER BY name LIMIT 1'
    );
    if (!mealType.rows[0]) {
      throw new Error('No default meal type seeded; run the migrations first.');
    }
    await db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [userId, `coach-windows-${userId}@example.test`]
    );

    try {
      // A 7-day window ending on 2026-06-10 starts on 2026-06-04, so
      // 2026-06-03 is one day too early. Tomorrow is a planned meal.
      for (const entryDate of [
        '2026-06-03',
        '2026-06-04',
        '2026-06-09',
        today,
        '2026-06-11',
      ]) {
        await db.query(
          `INSERT INTO public.food_entries
             (user_id, meal_type_id, entry_date, food_name, quantity, unit,
              serving_size, serving_unit, calories, protein, carbs, fat)
           VALUES ($1, $2, $3, 'Test food', 100, 'g', 100, 'g', 500, 20, 60, 10)`,
          [userId, mealType.rows[0].id, entryDate]
        );
      }
      for (const [entryDate, weight] of [
        ['2026-06-03', 82],
        ['2026-06-09', 80],
        ['2026-06-11', 75],
      ] as const) {
        await db.query(
          `INSERT INTO public.check_in_measurements (user_id, entry_date, weight)
           VALUES ($1, $2, $3)`,
          [userId, entryDate, weight]
        );
      }
    } catch (error) {
      await cleanUp();
      throw error;
    }
  });

  afterAll(async () => {
    try {
      await cleanUp();
    } finally {
      await db.end();
      await endPool();
    }
  });

  const dates = (rows: { entry_date: string }[]) =>
    rows.map((r) => r.entry_date).sort();

  it('keeps the trend series to the last 7 days, without future-dated food and weight', async () => {
    const calories = await coachRepository.getDailyCalorieSeries(
      userId,
      7,
      today
    );
    expect(dates(calories)).toEqual(['2026-06-04', '2026-06-09', today]);

    const weights = await coachRepository.getWeightSeries(userId, 7, today);
    expect(weights).toHaveLength(1);
    expect(Number(weights[0].weight)).toBe(80);
  });

  it('keeps the pattern detection rows to the last 7 days, without future-dated food', async () => {
    const rows = await coachRepository.getDailyCorrelationRows(
      userId,
      7,
      today
    );
    expect(dates(rows)).toEqual(['2026-06-04', '2026-06-09', today]);
  });
});

describe.runIf(RUN)('coach signals for steps, mood and symptoms', () => {
  const db = ownerClient();
  const userId = randomUUID();
  const today = '2026-06-10';

  const cleanUp = async () => {
    for (const table of [
      'symptom_entries',
      'mood_entries',
      'check_in_measurements',
    ]) {
      await db.query(`DELETE FROM public.${table} WHERE user_id = $1`, [
        userId,
      ]);
    }
    await db.query('DELETE FROM public."user" WHERE id = $1', [userId]);
  };

  beforeAll(async () => {
    await db.connect();
    await db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [userId, `coach-signals-${userId}@example.test`]
    );
    try {
      await db.query(
        `INSERT INTO public.check_in_measurements (user_id, entry_date, weight, steps)
         VALUES ($1, '2026-06-08', 80, NULL), ($1, '2026-06-10', NULL, 4200)`,
        [userId]
      );
      for (const [entryDate, mood, source] of [
        ['2026-06-09', 60, 'manual'],
        ['2026-06-09', 80, 'manual'],
        ['2026-06-09', 10, 'garmin'],
        ['2026-06-08', 10, 'garmin'],
        [today, 40, 'manual'],
        ['2026-06-11', 90, 'manual'],
      ] as const) {
        await db.query(
          `INSERT INTO public.mood_entries
             (user_id, mood_value, entry_date, entry_timestamp, source)
           VALUES ($1, $2, $3::date, $3::date + INTERVAL '12 hours', $4)`,
          [userId, mood, entryDate, source]
        );
      }
      for (const [entryDate, source] of [
        ['2026-06-03', 'manual'],
        ['2026-06-04', 'manual'],
        ['2026-06-07', 'manual'],
        ['2026-06-07', 'manual'],
        ['2026-06-08', 'cycle'],
        [today, 'manual'],
        ['2026-06-11', 'manual'],
      ] as const) {
        await db.query(
          `INSERT INTO public.symptom_entries
             (user_id, symptom_name_snapshot, entry_date, source)
           VALUES ($1, 'headache', $2, $3)`,
          [userId, entryDate, source]
        );
      }
    } catch (error) {
      await cleanUp();
      throw error;
    }
  });

  afterAll(async () => {
    try {
      await cleanUp();
    } finally {
      await db.end();
      await endPool();
    }
  });

  it('reads the day’s steps, and null when the day has none', async () => {
    const steps = (day: string) =>
      coachSignalRepository.getStepsForDay(userId, day);
    expect(await steps(today)).toBe(4200);
    expect(await steps('2026-06-08')).toBeNull();
    expect(await steps('2026-06-09')).toBeNull();
  });

  it('averages a day’s manual moods and leaves out a device’s', async () => {
    const rows = await compareRepository.getManualMoodDays(
      userId,
      '2026-05-27',
      today
    );
    expect(rows.map((row) => [row.day, row.mood])).toEqual([
      ['2026-06-09', 70],
      [today, 40],
    ]);
  });

  it('counts each symptom day once, without cycle entries and other weeks', async () => {
    expect(
      await coachSignalRepository.countSymptomDays(userId, '2026-06-04', today)
    ).toBe(3);
  });
});

describe.runIf(RUN)('Patterns coach feedback and history', () => {
  let db: pg.Client;
  let gate: pg.Client;
  const userId = randomUUID();
  let coachId: string;

  beforeAll(async () => {
    db = ownerClient();
    await db.connect();
    gate = ownerClient();
    await gate.connect();
    await db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [userId, `coach-mute-${userId}@example.test`]
    );
    coachId = (
      await db.query(
        `INSERT INTO public.user_coaches (user_id, builtin_key, enabled)
         VALUES ($1, 'patterns', true) RETURNING id`,
        [userId]
      )
    ).rows[0].id as string;
  });

  afterAll(async () => {
    try {
      await db.query('DELETE FROM public."user" WHERE id = $1', [userId]);
    } finally {
      await db.end();
      await gate.end();
      await endPool();
    }
  });

  it('keeps both mutes when they overlap', async () => {
    const addNudge = async (ruleKey: string) =>
      (
        await db.query(
          `INSERT INTO public.coach_nudges
             (user_id, coach_id, local_day, checkin_slot, rule_key, source,
              chat_message_id)
           VALUES ($1, $2, CURRENT_DATE, '08:00', $3, 'template', $4)
           RETURNING id`,
          [userId, coachId, ruleKey, randomUUID()]
        )
      ).rows[0].id as string;
    const first = await addNudge('steps_sleep');
    const second = await addNudge('steps_mood');

    await raceWrites(gate, db, 'user_coaches', [
      () => reactToNudge(userId, first, -1),
      () => reactToNudge(userId, second, -1),
    ]);

    const { rules } = (
      await db.query('SELECT rules FROM public.user_coaches WHERE id = $1', [
        coachId,
      ])
    ).rows[0] as { rules: { rules: { id: string; enabled: boolean }[] } };
    expect(rules.rules.map((rule) => [rule.id, rule.enabled]).sort()).toEqual([
      ['steps_mood', false],
      ['steps_sleep', false],
    ]);
  });

  it('takes the direction sent last, not the one with the latest local day', async () => {
    // Sent in Tokyo, then in Los Angeles, where it was still the day before.
    for (const [localDay, sentAt, sign] of [
      ['2026-11-26', '2026-11-25T23:00:00Z', 'positive'],
      ['2026-11-25', '2026-11-26T02:00:00Z', 'negative'],
    ]) {
      await db.query(
        `INSERT INTO public.coach_nudges
           (user_id, coach_id, local_day, checkin_slot, rule_key, source,
            chat_message_id, template_params, created_at)
         VALUES ($1, $2, $3, '08:00', 'sleep_mood', 'template', $4, $5, $6)`,
        [userId, coachId, localDay, randomUUID(), { sign }, sentAt]
      );
    }
    const signs = await aiCoachRepository.getLastSignsByRule(
      userId,
      coachId,
      '2026-09-01'
    );
    expect(signs).toEqual(new Map([['sleep_mood', 'negative']]));
  });
});

describe.runIf(RUN)('marking a coach thread read', () => {
  const userId = randomUUID();
  let db: pg.Client;
  let coachId: string;

  beforeAll(async () => {
    db = ownerClient();
    await db.connect();
    await db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [userId, `coach-read-${userId}@example.test`]
    );
    coachId = (
      await db.query(
        `INSERT INTO public.user_coaches (user_id, builtin_key, enabled)
         VALUES ($1, 'hydration', true) RETURNING id`,
        [userId]
      )
    ).rows[0].id as string;
  });

  afterAll(async () => {
    try {
      await db.query('DELETE FROM public."user" WHERE id = $1', [userId]);
    } finally {
      await db.end();
      await endPool();
    }
  });

  const addMessage = async (ruleKey: string, minutesAgo: number) => {
    const messageId = randomUUID();
    await db.query(
      `INSERT INTO public.sparky_chat_history
         (id, user_id, content, message_type, metadata, created_at)
       VALUES ($1, $2, $3, 'assistant', jsonb_build_object('coach_id', $4::text),
               date_trunc('minute', now()) - make_interval(mins => $5))`,
      [messageId, userId, ruleKey, coachId, minutesAgo]
    );
    await db.query(
      `INSERT INTO public.coach_nudges
         (user_id, coach_id, local_day, checkin_slot, rule_key, source,
          chat_message_id, created_at)
       SELECT $1, $2, CURRENT_DATE, '08:00', $3, 'template', id, created_at
       FROM public.sparky_chat_history WHERE id = $4`,
      [userId, coachId, ruleKey, messageId]
    );
    return messageId;
  };
  const unread = async () =>
    (await aiCoachRepository.getUnreadCounts(userId))[0]?.count ?? 0;

  it('keeps a message unread that arrived after the newest one shown', async () => {
    await addMessage('first', 30);
    const shown = await addMessage('second', 20);
    await addMessage('later', 10);
    expect(await unread()).toBe(3);

    await aiCoachRepository.markRead(userId, coachId, randomUUID());
    expect(await unread()).toBe(3);

    await aiCoachRepository.markRead(userId, coachId, shown);
    expect(await unread()).toBe(1);

    await aiCoachRepository.markRead(userId, coachId);
    expect(await unread()).toBe(0);
  });
});
