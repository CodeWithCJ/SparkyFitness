/**
 * Caffeine samples synced from Apple Health on their own are stored as food
 * entries. Run against real rows, through the real sync ingest: they leave every
 * "what did I eat" read and stay in the caffeine estimate, the day's totals and
 * the export.
 *
 * Skipped unless a test database is reachable; REQUIRE_TEST_DB=1 makes that a failure.
 */

import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { copyFingerprintFor } from '@workspace/shared';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildCoachTools } from '../ai/tools/coachTools.js';
import { dayString } from '../ai/tools/formatting.js';
import { endPool } from '../db/poolManager.js';
import coachRepository from '../models/coachRepository.js';
import compareRepository from '../models/compareRepository.js';
import dailyCompletenessRepository from '../models/dailyCompletenessRepository.js';
import engagementRepository from '../models/engagementRepository.js';
import foodEntryRepository from '../models/foodEntry.js';
import { getNutrientDosesForWindow } from '../models/foodMisc.js';
import reportRepository from '../models/reportRepository.js';
import symptomContextRepository from '../models/symptomContextRepository.js';
import yearInReviewRepository from '../models/yearInReviewRepository.js';
import { getActiveCaffeineKinetics } from '../services/caffeineKineticsService.js';
import { loadFoodNutrientDays } from '../services/compareService.js';
import { getDailySummary } from '../services/dailySummaryService.js';
import { createOrReplayMealCopy } from '../services/mealCopyService.js';
import { processHealthData } from '../services/measurementService.js';
import { standaloneCaffeineSql } from '../utils/standaloneCaffeineSql.js';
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

const DAY = '2026-11-25';
const PREVIOUS_DAY = '2026-11-24';

const sample = (at: string, mg: number, extra: object = {}) => ({
  type: 'Nutrition',
  source: 'HealthKit',
  source_id: `com.example.coffee:${at}`,
  timestamp: at,
  record_timezone: 'UTC',
  caffeine_mg: mg,
  ...extra,
});

const RECORDS = [
  sample(`${PREVIOUS_DAY}T20:00:00.000Z`, 100),
  // Two real doses seconds apart, both kept.
  sample(`${DAY}T08:00:00.000Z`, 166),
  sample(`${DAY}T08:00:07.000Z`, 166),
  // A food correlation: UUID source_id, so it is food.
  sample(`${DAY}T09:00:00.000Z`, 80, {
    source_id: randomUUID(),
    food_name: 'Cappuccino',
    calories: 60,
  }),
];

describe.runIf(RUN)('standalone synced caffeine', () => {
  const db = ownerClient();
  const userId = randomUUID();

  const sync = async () => {
    const result = await processHealthData(RECORDS, userId, userId);
    expect(result.errors ?? []).toEqual([]);
  };
  const names = (rows: Array<{ food_name: string }>) =>
    rows.map((row) => row.food_name);

  beforeAll(async () => {
    await db.connect();
    await db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [userId, `standalone-caffeine-${userId}@example.test`]
    );
    await sync();
    await sync();
  });

  afterAll(async () => {
    try {
      await db.query('DELETE FROM public."user" WHERE id = $1', [userId]);
    } finally {
      await db.end();
      await endPool();
    }
  });

  it('updates the same rows when the records sync again', async () => {
    const { rows } = await db.query(
      'SELECT COUNT(*)::int AS count FROM public.food_entries WHERE user_id = $1',
      [userId]
    );
    expect(rows[0].count).toBe(4);
  });

  it('classifies only the loose samples', async () => {
    const { rows } = await db.query(
      `SELECT fe.caffeine_mg::float AS mg
         FROM public.food_entries fe
        WHERE fe.user_id = $1 AND ${standaloneCaffeineSql('fe')}
        ORDER BY mg`,
      [userId]
    );
    expect(rows.map((row) => row.mg)).toEqual([100, 166, 166]);
  });

  it.each([
    ['an explicit zero', 'calories', '0'],
    ['water', 'water_ml', '200'],
    ['alcohol', 'alcohol_g', '1'],
    ['a custom nutrient', 'custom_nutrients', '\'{"Taurine": 5}\''],
    ['a manual source', 'source', "'manual'"],
    ['no source', 'source', 'NULL'],
    ['no caffeine', 'caffeine_mg', '0'],
  ])('keeps a row with %s in the diary', async (_label, column, value) => {
    await db.query('BEGIN');
    try {
      await db.query(
        `UPDATE public.food_entries SET ${column} = ${value}
          WHERE user_id = $1 AND entry_date = $2`,
        [userId, PREVIOUS_DAY]
      );
      const { rows } = await db.query(
        `SELECT ${standaloneCaffeineSql('fe')} AS standalone
           FROM public.food_entries fe
          WHERE fe.user_id = $1 AND fe.entry_date = $2`,
        [userId, PREVIOUS_DAY]
      );
      expect(rows).toEqual([{ standalone: false }]);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('leaves them out of the diary reads', async () => {
    expect(
      names(await foodEntryRepository.getFoodEntriesByDate(userId, DAY))
    ).toEqual(['Cappuccino']);
    expect(
      names(
        await foodEntryRepository.getFoodEntriesByDateRange(
          userId,
          PREVIOUS_DAY,
          DAY
        )
      )
    ).toEqual(['Cappuccino']);
    expect(
      names(
        await foodEntryRepository.getFoodEntriesByDateAndMealType(
          userId,
          DAY,
          'snacks'
        )
      )
    ).toEqual(['Cappuccino']);
    const latest = await foodEntryRepository.getLatestFoodDiaryPage(userId, {
      limit: 10,
      offset: 0,
    });
    expect(latest.rows.map(({ entry }) => entry.food_name)).toEqual([
      'Cappuccino',
    ]);
    expect(latest.totalCount).toBe(1);
  });

  it('keeps a caffeine-only day in the caffeine series only', async () => {
    const caffeine = await loadFoodNutrientDays(
      userId,
      'caffeine_mg',
      PREVIOUS_DAY,
      DAY
    );
    expect(caffeine).toEqual({ [PREVIOUS_DAY]: 100, [DAY]: 412 });
    const calories = await loadFoodNutrientDays(
      userId,
      'calories',
      PREVIOUS_DAY,
      DAY
    );
    expect(Object.keys(calories)).toEqual([DAY]);
  });

  it('leaves them out of the food log signals', async () => {
    await expect(
      compareRepository.getFoodLoggedDays(userId, PREVIOUS_DAY, DAY)
    ).resolves.toEqual([DAY]);
    const presence = await dailyCompletenessRepository.getDerivedEntryPresence(
      userId,
      userId,
      PREVIOUS_DAY,
      DAY
    );
    expect([...presence.food]).toEqual([DAY]);
    const counts = await engagementRepository.getTodayActivityCounts(
      userId,
      PREVIOUS_DAY,
      'UTC'
    );
    expect(counts.food_count).toBe(0);
    expect(
      names(
        await symptomContextRepository.getFoodNames(userId, PREVIOUS_DAY, DAY)
      )
    ).toEqual(['Cappuccino']);
    const year = await yearInReviewRepository.getYearInReviewRows(
      userId,
      '2026-01-01',
      '2026-12-31'
    );
    expect(year.foodDays).toBe(1);
    expect(year.topFoods).toEqual([{ name: 'Cappuccino', days: 1 }]);
  });

  it('leaves them out of the coach and meal aggregates', async () => {
    const meals = await reportRepository.getMealNutritionTotals(userId, DAY);
    expect(meals).toHaveLength(1);
    expect(Number(meals[0].entries)).toBe(1);
    const aggregates = await coachRepository.getNutritionAggregates(
      userId,
      PREVIOUS_DAY,
      DAY
    );
    expect(Number(aggregates.entry_count)).toBe(1);
    await expect(
      coachRepository.getDailyCalorieSeries(userId, 2, DAY)
    ).resolves.toHaveLength(1);
    const month = await coachRepository.get30DayFoodAggregates(userId, DAY);
    expect(Number(month.days_logged)).toBe(1);
    expect(Number(month.avg_daily_calories)).toBe(60);
    const correlation = await coachRepository.getDailyCorrelationRows(
      userId,
      2,
      DAY
    );
    expect(
      correlation.map((row: Record<string, unknown>) => [
        dayString(row.entry_date),
        Number(row.calories),
      ])
    ).toEqual([[DAY, 60]]);
    // The caffeine-only day must not halve the daily averages.
    const summary = await buildCoachTools(userId, 'UTC')
      .sparky_get_health_summary.execute!(
      { start_date: PREVIOUS_DAY, end_date: DAY },
      toolOpts
    );
    expect(String(summary)).toMatch(/"days_logged":\s*1\b/);
    expect(String(summary)).toMatch(/"avg_daily_calories":\s*60\b/);
  });

  it('copies a reviewed meal without them', async () => {
    const reviewed: Array<
      { id: string } & Parameters<ReturnType<typeof copyFingerprintFor>>[0]
    > = await foodEntryRepository.getFoodEntriesByDateAndMealType(
      userId,
      DAY,
      'snacks'
    );
    const { rows: mealTypes } = await db.query(
      `SELECT id FROM public.meal_types
        WHERE user_id IS NULL AND LOWER(name) = 'snacks'`
    );
    // The source snapshot must be the reviewed one: a standalone row in it
    // would reject the copy as changed since the review.
    await foodEntryRepository.copyReviewedFoodEntriesFromUser({
      targetUserId: userId,
      actingUserId: userId,
      sourceUserId: userId,
      sourceDate: DAY,
      sourceMealTypeId: mealTypes[0].id,
      targetDate: '2026-11-28',
      targetMealTypeId: mealTypes[0].id,
      reviewedEntries: reviewed.map((entry) => ({
        entryId: entry.id,
        sourceFingerprint: copyFingerprintFor(undefined)(entry),
      })),
    });
    const { rows } = await db.query(
      `SELECT food_name FROM public.food_entries
        WHERE user_id = $1 AND entry_date = '2026-11-28'`,
      [userId]
    );
    expect(names(rows)).toEqual(['Cappuccino']);
    await db.query(
      `DELETE FROM public.food_entries
        WHERE user_id = $1 AND entry_date = '2026-11-28'`,
      [userId]
    );
  });

  it('does not count a caffeine-only day as a logged food day', async () => {
    const days = await reportRepository.getDailyNutritionTotalsRange(
      userId,
      PREVIOUS_DAY,
      DAY
    );
    expect(
      days.map((day: Record<string, unknown>) => [
        Number(day.caffeine_mg),
        Number(day.food_entry_count),
      ])
    ).toEqual([
      [100, 0],
      [412, 1],
    ]);
    // A supplement's calories on that day: the zero food count, not zero
    // calories, is what keeps it out of adherence.
    const medication = await db.query(
      `INSERT INTO public.medications (user_id, name)
       VALUES ($1, 'Test supplement') RETURNING id`,
      [userId]
    );
    await db.query(
      `INSERT INTO public.medication_entries
         (user_id, medication_id, entry_date, status, nutrients_snapshot)
       VALUES ($1, $2, $3, 'taken', '{"calories": 500}')`,
      [userId, medication.rows[0].id, PREVIOUS_DAY]
    );
    try {
      const [day] = await reportRepository.getDailyNutritionTotalsRange(
        userId,
        PREVIOUS_DAY,
        PREVIOUS_DAY
      );
      expect(Number(day.calories)).toBe(500);
      expect(day.food_entry_count).toBe(0);
      const trends = await buildCoachTools(userId, 'UTC')
        .sparky_get_30_day_trends.execute!(
        { end_date: PREVIOUS_DAY },
        toolOpts
      );
      expect(String(trends)).toMatch(/"days_compared":\s*0\b/);
      expect(String(trends)).not.toMatch(/"days_compared":\s*[1-9]/);
    } finally {
      await db.query('DELETE FROM public.medications WHERE id = $1', [
        medication.rows[0].id,
      ]);
    }
  });

  it('keeps them in the totals, the export and the estimate', async () => {
    const tabular = await reportRepository.getTabularFoodData(userId, DAY, DAY);
    expect(tabular).toHaveLength(3);
    expect(
      tabular.filter(
        (row: { is_standalone_caffeine: boolean }) => row.is_standalone_caffeine
      )
    ).toHaveLength(2);

    const [totals] = await reportRepository.getDailyNutritionTotalsRange(
      userId,
      DAY,
      DAY
    );
    expect(Number(totals.caffeine_mg)).toBe(412);

    await expect(
      foodEntryRepository.getFoodEntriesBatch(userId, 50, 0)
    ).resolves.toHaveLength(4);
    await expect(
      getNutrientDosesForWindow(userId, PREVIOUS_DAY, DAY, 'caffeine_mg')
    ).resolves.toHaveLength(4);
  });

  it('adds them to the daily summary caffeine only', async () => {
    const summary = await getDailySummary({
      actorUserId: userId,
      targetUserId: userId,
      date: DAY,
      includeCheckin: false,
    });
    expect(summary.foodEntries).toHaveLength(1);
    expect(summary.supplementTotals.caffeine_mg).toBe(332);
    expect(summary.supplementTotals.calories).toBe(0);
    expect(summary.calorieBalance.eaten).toBe(60);
  });

  it('copies only the food of a day', async () => {
    await expect(
      createOrReplayMealCopy(userId, userId, {
        client_id: randomUUID(),
        expectedOwnerId: userId,
        kind: 'day',
        sourceDate: DAY,
        targetDate: '2026-11-27',
      })
    ).resolves.toMatchObject({ copied: 1 });
    const { rows } = await db.query(
      `SELECT food_name FROM public.food_entries
        WHERE user_id = $1 AND entry_date = '2026-11-27'`,
      [userId]
    );
    expect(names(rows)).toEqual(['Cappuccino']);
    await db.query(
      `DELETE FROM public.food_entries
        WHERE user_id = $1 AND entry_date = '2026-11-27'`,
      [userId]
    );
  });

  it('keeps every dose in the active caffeine estimate', async () => {
    const result = await getActiveCaffeineKinetics(userId, {
      date: DAY,
      now: new Date(`${DAY}T12:00:00.000Z`),
    });
    expect(result.doses.map((dose) => dose.mg)).toEqual([100, 166, 166, 80]);
  });
});
